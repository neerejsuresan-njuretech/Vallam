// Money from customers and to suppliers, and which invoice or bill each rupee settles.
import { op, view } from './engine.js';
import { post, reverse, openPeriod } from './post.js';
import { fail, need, str, int, id, bool, date, money, oneOf, sum, rupees } from './util.js';

const table = (kind) => (kind === 'doc' ? 'docs' : 'payments');
// Which side of the customer's or supplier's account an item sits on.
function sideOf(ctx, side, kind, r) {
  if (kind === 'pay') { need(r.side === side, 'That payment is on the other side of the books.'); return r.dir === 'in' ? 'cr' : 'dr'; }
  const map = side === 'customer' ? { inv: 'dr', cn: 'cr' } : { dbn: 'dr', bill: 'cr' };
  return map[r.type] || fail('That document can’t be settled.');
}
/** Set one debit item (invoice, refund, supplier payment) against one credit item (receipt, credit note, bill). */
export function match(ctx, side, { dr, cr }, amount, d) {
  const get = ([kind, n]) => ctx.row(table(kind), n, kind === 'doc' ? 'Document' : 'Payment'), D = get(dr), C = get(cr);
  need(D.party_id === C.party_id, 'Those belong to different people.');
  need(D.status === 'posted' && C.status === 'posted', 'Both have to be posted.');
  need(sideOf(ctx, side, dr[0], D) === 'dr' && sideOf(ctx, side, cr[0], C) === 'cr', 'Those two can’t be set against each other.');
  for (const [x, k] of [[D, dr], [C, cr]]) if (amount > x.total - x.settled) fail(`Only ${rupees(x.total - x.settled)} is still open on ${x.no}.`, 409);
  ctx.insert('matches', { side, dr_kind: dr[0], dr_id: dr[1], cr_kind: cr[0], cr_id: cr[1], amount, date: d });
  for (const [k, n] of [dr, cr]) ctx.run(`UPDATE ${table(k)} SET settled = settled + ? WHERE id = ?`, [amount, n]);
}
function drop(ctx, m) {
  ctx.run('DELETE FROM matches WHERE id = ?', [m.id]);
  ctx.run(`UPDATE ${table(m.dr_kind)} SET settled = settled - ? WHERE id = ?`, [m.amount, m.dr_id]);
  ctx.run(`UPDATE ${table(m.cr_kind)} SET settled = settled - ? WHERE id = ?`, [m.amount, m.cr_id]);
}
export function unmatchAll(ctx, kind, n) {
  for (const m of ctx.all('SELECT * FROM matches WHERE (dr_kind = ?1 AND dr_id = ?2) OR (cr_kind = ?1 AND cr_id = ?2)', [kind, n])) drop(ctx, m);
}

const perm = (ctx, side, level) => { if (!ctx.can('accounts', level) && !ctx.can(side === 'customer' ? 'sales' : 'purchases', Math.max(level, level > 1 ? 3 : 1))) ctx.must('accounts', level); };
const P = (n) => [`accounts:${n}`, `sales:${n > 1 ? 3 : 1}`, `purchases:${n > 1 ? 3 : 1}`];

export function openItems(ctx, side, party) {
  const [d, c] = side === 'customer' ? ['inv', 'cn'] : ['dbn', 'bill'], [pd, pc] = ['out', 'in'];
  const docs = (type) => ctx.all("SELECT 'doc' AS kind, id, type, no, ref, date, due_date, total, total - settled AS open FROM docs WHERE party_id = ? AND type = ? AND status = 'posted' AND settled < total ORDER BY coalesce(due_date, date), id", [party, type]);
  const pays = (dir) => ctx.all("SELECT 'pay' AS kind, id, 'pay' AS type, no, ref, date, NULL AS due_date, total, total - settled AS open FROM payments WHERE party_id = ? AND side = ? AND dir = ? AND status = 'posted' AND settled < total ORDER BY date, id", [party, side, dir]);
  return { debits: [...docs(d), ...pays(pd)], credits: [...docs(c), ...pays(pc)] };
}
view('payments.open', P(1), (ctx, a) => { const side = oneOf(a.side, 'Side', ['customer', 'supplier']); perm(ctx, side, 1); return openItems(ctx, side, id(a.party_id, 'Party')); });

op('payments.save', P(2), (ctx, a) => {
  const side = oneOf(a.side, 'Side', ['customer', 'supplier']), dir = oneOf(a.dir, 'Direction', ['in', 'out'], side === 'customer' ? 'in' : 'out');
  perm(ctx, side, 2);
  const party = ctx.row('parties', id(a.party_id, side === 'customer' ? 'Customer' : 'Supplier'), 'Party'), d = date(a.date, 'Date', { def: ctx.today });
  const acc = ctx.row('accounts', id(a.account_id, 'Cash or bank account'), 'Account');
  need(acc.money && acc.active, `${acc.name} isn’t a cash or bank account.`);
  const amount = money(a.amount, 'Amount', { def: 0 }), tds = money(a.tds, 'TDS', { def: 0 }), total = amount + tds;
  need(total > 0, 'Enter the amount.');
  need(!tds || dir === (side === 'customer' ? 'in' : 'out'), 'TDS doesn’t apply to a refund.');
  const no = ctx.number(dir === 'in' ? 'receipt' : 'payment', d);
  const n = ctx.insert('payments', { no, date: d, side, dir, party_id: party.id, account_id: acc.id, amount, tds, total, mode: str(a.mode, 'How it was paid', { max: 30 }), ref: str(a.ref, 'Reference', { max: 80 }), notes: str(a.notes, 'Notes', { max: 500 }), created_by: ctx.who, created_at: ctx.now });
  const s = dir === 'in' ? 1 : -1;
  post(ctx, { date: d, kind: dir === 'in' ? 'receipt' : 'payment', docType: 'pay', docId: n, narration: `${dir === 'in' ? 'Received from' : 'Paid to'} ${party.name}, ${no}${a.ref ? ` (${str(a.ref, 'Reference', { max: 80 })})` : ''}`,
    lines: [{ account: acc.id, dr: s * amount }, { role: side === 'customer' ? 'tds_in' : 'tds_out', dr: s * tds }, { role: side === 'customer' ? 'ar' : 'ap', cr: s * total, party: party.id }] });
  let left = total;
  const mine = ['pay', n], pair = (other) => (dir === 'in' ? { dr: other, cr: mine } : { dr: mine, cr: other });
  for (const m of a.matches || []) {
    const amt = money(m.amount, 'Amount to settle', { min: 1 });
    need(amt <= left, `You are settling more than the ${rupees(total)} paid.`);
    match(ctx, side, pair([oneOf(m.kind, 'Kind', ['doc', 'pay'], 'doc'), id(m.id, 'Invoice or bill')]), amt, d);
    left -= amt;
  }
  if (bool(a.auto)) for (const o of openItems(ctx, side, party.id)[dir === 'in' ? 'debits' : 'credits']) { // oldest first
    if (!left) break;
    if (o.kind === 'pay') continue;
    const amt = Math.min(left, o.open);
    match(ctx, side, pair([o.kind, o.id]), amt, d);
    left -= amt;
  }
  ctx.log('payments.save', 'pay', n, `${dir === 'in' ? 'Received' : 'Paid'} ${rupees(total)} ${dir === 'in' ? 'from' : 'to'} ${party.name}`);
  return { id: n, no, unmatched: left };
});
op('payments.match', P(2), (ctx, a) => {
  const side = oneOf(a.side, 'Side', ['customer', 'supplier']);
  perm(ctx, side, 2);
  match(ctx, side, { dr: [oneOf(a.dr_kind, 'Kind', ['doc', 'pay']), id(a.dr_id, 'Item')], cr: [oneOf(a.cr_kind, 'Kind', ['doc', 'pay']), id(a.cr_id, 'Item')] }, money(a.amount, 'Amount', { min: 1 }), date(a.date, 'Date', { def: ctx.today }));
  ctx.log('payments.match', a.dr_kind === 'pay' ? 'pay' : 'doc', a.dr_id, `${rupees(a.amount)} settled`);
});
op('payments.unmatch', P(2), (ctx, a) => {
  const m = ctx.row('matches', id(a.id, 'Match'), 'Match');
  perm(ctx, m.side, 2);
  drop(ctx, m);
  ctx.log('payments.unmatch', m.dr_kind === 'pay' ? 'pay' : 'doc', m.dr_id, `${rupees(m.amount)} unmatched`);
});
op('payments.cancel', P(3), (ctx, a) => {
  const p = ctx.row('payments', id(a.id, 'Payment'), 'Payment'), why = str(a.reason, 'Reason', { req: true, max: 300 });
  perm(ctx, p.side, 3);
  need(p.status === 'posted', `${p.no} is already cancelled.`);
  need(!ctx.val("SELECT count(*) FROM journal_lines l JOIN journals j ON j.id = l.journal_id WHERE j.doc_type = 'pay' AND j.doc_id = ? AND l.cleared_on IS NOT NULL", [p.id]), `${p.no} is matched to a bank statement. Unmatch it first.`);
  const when = ctx.today < p.date ? p.date : ctx.today;
  openPeriod(ctx, when, 'The cancellation');
  unmatchAll(ctx, 'pay', p.id);
  reverse(ctx, 'pay', p.id, when, why);
  ctx.update('payments', p.id, { status: 'cancelled', cancelled_by: ctx.who, cancelled_at: ctx.now, cancel_reason: why });
  ctx.log('payments.cancel', 'pay', p.id, `${p.no} cancelled: ${why}`);
});
view('payments.list', P(1), (ctx, a) => {
  const where = ['1 = 1'], p = [];
  if (a.side) { where.push('x.side = ?'); p.push(oneOf(a.side, 'Side', ['customer', 'supplier'])); perm(ctx, a.side, 1); } else ctx.must('accounts', 1);
  if (a.party_id) { where.push('x.party_id = ?'); p.push(id(a.party_id, 'Party')); }
  if (a.from) { where.push('x.date >= ?'); p.push(date(a.from, 'From')); }
  if (a.to) { where.push('x.date <= ?'); p.push(date(a.to, 'To')); }
  if (a.state === 'open') where.push("x.status = 'posted' AND x.settled < x.total");
  if (a.q) { where.push('(x.no LIKE ? OR x.ref LIKE ? OR p.name LIKE ?)'); p.push(...Array(3).fill(`%${str(a.q, 'Search')}%`)); }
  return ctx.all(`SELECT x.*, p.name AS party, a.name AS account FROM payments x JOIN parties p ON p.id = x.party_id JOIN accounts a ON a.id = x.account_id WHERE ${where.join(' AND ')} ORDER BY x.date DESC, x.id DESC LIMIT ?`, [...p, int(a.limit, 'Limit', { min: 1, max: 5000, def: 300 })]);
});
view('payments.get', P(1), (ctx, a) => {
  const x = ctx.row('payments', id(a.id, 'Payment'), 'Payment');
  perm(ctx, x.side, 1);
  return { ...x, party: ctx.row('parties', x.party_id, 'Party'), account: ctx.val('SELECT name FROM accounts WHERE id = ?', [x.account_id]),
    matches: ctx.all("SELECT m.id, m.amount, m.date, CASE WHEN m.dr_kind = 'pay' AND m.dr_id = ?1 THEN m.cr_kind ELSE m.dr_kind END AS kind, CASE WHEN m.dr_kind = 'pay' AND m.dr_id = ?1 THEN m.cr_id ELSE m.dr_id END AS other FROM matches m WHERE (m.dr_kind = 'pay' AND m.dr_id = ?1) OR (m.cr_kind = 'pay' AND m.cr_id = ?1)", [x.id])
      .map((m) => ({ ...m, ...(m.kind === 'pay' ? ctx.get("SELECT no, 'pay' AS type, total FROM payments WHERE id = ?", [m.other]) : ctx.get('SELECT no, type, total, ref FROM docs WHERE id = ?', [m.other])) })),
    journals: ctx.all("SELECT id, no, date, kind FROM journals WHERE doc_type = 'pay' AND doc_id = ? ORDER BY id", [x.id]), history: ctx.all("SELECT at, user_name, summary FROM audit WHERE entity = 'pay' AND entity_id = ? ORDER BY id", [x.id]) };
});
