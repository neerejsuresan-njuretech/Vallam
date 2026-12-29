// The two ledgers everything else writes to: money (journals) and stock.
import { fail, need, dayText, mulDiv, sum, qtyText, rupees } from './util.js';

export function account(ctx, role) {
  ctx._roles ??= new Map();
  let a = ctx._roles.get(role);
  if (!a) {
    a = ctx.get('SELECT * FROM accounts WHERE role = ?', [role]) || fail(`The chart of accounts has no "${role}" account.`, 500);
    ctx._roles.set(role, a);
  }
  return a.id;
}

export function openPeriod(ctx, date, what = 'This') {
  if (ctx.cfg.lock_date && date <= ctx.cfg.lock_date) fail(`${what} is dated ${dayText(date)}, but the books are closed up to ${dayText(ctx.cfg.lock_date)}. Use a later date, or reopen the period in Settings.`, 409);
  if (date > ctx.today.slice(0, 4) * 1 + 1 + ctx.today.slice(4)) fail(`${date} is more than a year ahead.`);
}

/**
 * Post a balanced entry. lines: [{ role | account, dr, cr, party, project, memo }]. Zero lines are dropped,
 * and a negative amount moves to the other side.
 */
export function post(ctx, { date, kind, docType = null, docId = null, narration = '', lines, reversalOf = null, no }) {
  openPeriod(ctx, date, 'This entry');
  const rows = [];
  for (const l of lines) {
    const net = (l.dr || 0) - (l.cr || 0);
    if (!net) continue;
    rows.push({ account_id: l.account || account(ctx, l.role), debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0, party_id: l.party || null, project_id: l.project || null, memo: l.memo || '' });
  }
  const dr = sum(rows, 'debit'), cr = sum(rows, 'credit');
  if (dr !== cr) fail(`The entry doesn't balance: debits ${rupees(dr)}, credits ${rupees(cr)}.`, 500);
  if (!rows.length) return null;
  const id = ctx.insert('journals', { no: no || ctx.number('journal', date), date, kind, doc_type: docType, doc_id: docId, narration, reversal_of: reversalOf, created_by: ctx.who, created_at: ctx.now });
  for (const r of rows) ctx.insert('journal_lines', { journal_id: id, ...r });
  return id;
}

/** Undo a document's entries with equal and opposite ones. extra lines let stock differences be booked. */
export function reverse(ctx, docType, docId, date, reason, extra = []) {
  const list = ctx.all('SELECT * FROM journals WHERE doc_type = ? AND doc_id = ? AND reversal_of IS NULL AND reversed_by IS NULL', [docType, docId]);
  for (const j of list) reverseJournal(ctx, j, date, reason, extra.splice(0));
  if (extra.length) post(ctx, { date, kind: 'reversal', docType, docId, narration: reason, lines: extra });
}
export function reverseJournal(ctx, j, date, reason, extra = []) {
  const when = date < j.date ? j.date : date;
  const lines = ctx.all('SELECT * FROM journal_lines WHERE journal_id = ?', [j.id]);
  const id = post(ctx, {
    date: when, kind: 'reversal', docType: j.doc_type, docId: j.doc_id, narration: `Reversal of ${j.no}${reason ? `: ${reason}` : ''}`, reversalOf: j.id,
    lines: [...lines.map((l) => ({ account: l.account_id, dr: l.credit, cr: l.debit, party: l.party_id, project: l.project_id, memo: l.memo })), ...extra],
  });
  ctx.run('UPDATE journals SET reversed_by = ? WHERE id = ?', [id, j.id]);
  return id;
}

// ---- stock -----------------------------------------------------------------
export const onHand = (ctx, item, wh) => ctx.get('SELECT qty, value FROM stock WHERE item_id = ? AND warehouse_id = ?', [item, wh]) || { qty: 0, value: 0 };

function move(ctx, item, wh, qty, value, d) {
  ctx.run('INSERT INTO stock (item_id, warehouse_id, qty, value) VALUES (?, ?, 0, 0) ON CONFLICT DO NOTHING', [item, wh]);
  ctx.run('UPDATE stock SET qty = qty + ?, value = value + ? WHERE item_id = ? AND warehouse_id = ?', [qty, value, item, wh]);
  ctx.insert('stock_moves', { date: d.date, item_id: item, warehouse_id: wh, qty, value, doc_type: d.type, doc_id: d.id, line_id: d.line ?? null, note: d.note || '', created_at: ctx.now });
}
export function stockIn(ctx, item, wh, qty, value, d) {
  need(qty > 0 && value >= 0, 'Stock coming in needs a quantity.');
  move(ctx, item, wh, qty, value, d);
  return value;
}
/** Take stock out at its running average cost. Returns the cost. */
export function stockOut(ctx, item, wh, qty, d) {
  need(qty > 0, 'Stock going out needs a quantity.');
  const s = onHand(ctx, item, wh);
  if (s.qty < qty) {
    const i = ctx.get('SELECT name, unit FROM items WHERE id = ?', [item]);
    const w = ctx.get('SELECT name FROM warehouses WHERE id = ?', [wh]);
    fail(`Not enough stock of ${i.name} at ${w.name}: ${qtyText(qty)} ${i.unit} needed, ${qtyText(s.qty)} there.`, 409, { short: { item, qty, have: s.qty } });
  }
  const value = s.qty === qty ? s.value : Math.min(s.value, mulDiv(s.value, qty, s.qty));
  move(ctx, item, wh, -qty, -value, d);
  return value;
}
/**
 * Undo a document's stock movements. Goods that went out come back at the cost they left with. Goods that
 * came in leave at today's average, since some may have been used, and the difference is returned to be booked.
 */
export function unmove(ctx, type, id, date) {
  const net = ctx.all('SELECT item_id, warehouse_id, sum(qty) AS qty, sum(value) AS value FROM stock_moves WHERE doc_type = ? AND doc_id = ? GROUP BY item_id, warehouse_id HAVING sum(qty) <> 0 OR sum(value) <> 0', [type, id]);
  let diff = 0;
  for (const m of net.sort((a, b) => a.qty - b.qty)) {
    const d = { type, id, date, note: 'Cancelled' };
    if (m.qty < 0) stockIn(ctx, m.item_id, m.warehouse_id, -m.qty, -m.value, d);
    else diff += m.value - stockOut(ctx, m.item_id, m.warehouse_id, m.qty, d);
  }
  return diff; // the stock account was credited this much too much by the plain reversal
}
export const stockDiffLines = (diff) => (diff ? [{ role: 'inventory', dr: diff }, { role: 'ppv', cr: diff }] : []);
