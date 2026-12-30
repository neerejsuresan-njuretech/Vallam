// Reports, the home page figures and search. Everything is worked out from the ledgers when asked for.
import { view, Ctx } from './engine.js';
import { account } from './post.js';
import { dueReturns } from './gst.js';
import { openItems } from './payments.js';
import { gstPosition } from './accounts.js';
import { TYPES, stateOf } from './docs.js';
import { fail, need, str, int, id, optId, date, month, sum, addDays, addMonths, monthEnd, monthStart, monthOf, daysBetween, fyStart, oneOf, STATES } from './util.js';

const range = (ctx, a) => { const from = date(a.from, 'From', { def: ctx.fy }), to = date(a.to, 'To', { def: ctx.today }); need(to >= from, 'The end date is before the start date.'); return [from, to]; };
const R = ['reports:1', 'accounts:1'];

/** Net debit of every account between two dates (from may be null for "since the beginning"). */
export function movement(ctx, from, to, extra = '', p = []) {
  return ctx.all(`SELECT a.id, a.code, a.name, a.type, a.grp, a.role, a.money, coalesce(sum(l.debit), 0) AS dr, coalesce(sum(l.credit), 0) AS cr FROM accounts a JOIN journal_lines l ON l.account_id = a.id JOIN journals j ON j.id = l.journal_id
    WHERE j.date <= ? ${from ? 'AND j.date >= ?' : ''} ${extra} GROUP BY a.id ORDER BY a.code`, [to, ...(from ? [from] : []), ...p]).map((r) => ({ ...r, net: r.dr - r.cr }));
}
view('report.trial', R, (ctx, a) => {
  const to = date(a.to, 'To', { def: ctx.today }), rows = movement(ctx, null, to).filter((r) => r.net || r.dr);
  return { to, rows, debit: sum(rows, (r) => Math.max(0, r.net)), credit: sum(rows, (r) => Math.max(0, -r.net)) };
});
function profit(ctx, from, to, project) {
  const rows = movement(ctx, from, to, project ? 'AND l.project_id = ?' : '', project ? [project] : []).filter((r) => ['income', 'expense'].includes(r.type)).map((r) => ({ id: r.id, code: r.code, name: r.name, type: r.type, grp: r.grp, amount: r.type === 'income' ? -r.net : r.net }));
  const t = (f) => sum(rows.filter(f), 'amount'), sales = t((r) => r.grp === 'Sales'), direct = t((r) => r.grp === 'Direct costs'), income = t((r) => r.type === 'income'), expense = t((r) => r.type === 'expense');
  return { rows, sales, direct, gross: sales - direct, other_income: income - sales, overheads: expense - direct, net: income - expense };
}
view('report.profit', R, (ctx, a) => {
  const [from, to] = range(ctx, a), project = optId(a.project_id, 'Project'), len = daysBetween(from, to), pTo = addDays(from, -1), wholeYear = a.compare === 'year';
  const pFrom = wholeYear ? `${+from.slice(0, 4) - 1}${from.slice(4)}` : addDays(pTo, -len), pEnd = wholeYear ? `${+to.slice(0, 4) - 1}${to.slice(4)}`.replace('02-29', '02-28') : pTo;
  return { from, to, ...profit(ctx, from, to, project), before: { from: pFrom, to: pEnd, ...profit(ctx, pFrom, pEnd, project) } };
});
view('report.balance', R, (ctx, a) => {
  const to = date(a.to, 'To', { def: ctx.today }), all = movement(ctx, null, to), fy = fyStart(to, ctx.cfg.fy_month);
  const pl = (rows) => -sum(rows.filter((r) => ['income', 'expense'].includes(r.type)), 'net'), now = pl(movement(ctx, fy, to)), past = pl(all) - now;
  const side = (type, s) => all.filter((r) => r.type === type && r.net).map((r) => ({ id: r.id, code: r.code, name: r.name, grp: r.grp, amount: s * r.net }));
  const assets = side('asset', 1), liabilities = side('liability', -1), equity = side('equity', -1);
  equity.push({ name: 'Profit kept from earlier years', grp: 'Equity', amount: past }, { name: 'Profit this year', grp: 'Equity', amount: now });
  return { to, assets, liabilities, equity: equity.filter((r) => r.amount), total_assets: sum(assets, 'amount'), total_liabilities: sum(liabilities, 'amount'), total_equity: sum(equity, 'amount') };
});
view('report.ledger', R, (ctx, a) => {
  const [from, to] = range(ctx, a), acc = ctx.row('accounts', id(a.account_id, 'Account'), 'Account');
  const open = ctx.val('SELECT coalesce(sum(l.debit - l.credit), 0) FROM journal_lines l JOIN journals j ON j.id = l.journal_id WHERE l.account_id = ? AND j.date < ?', [acc.id, from]);
  let run = open;
  const rows = ctx.all('SELECT l.id, j.id AS journal_id, j.no, j.date, j.kind, j.narration, j.doc_type, j.doc_id, l.debit, l.credit, l.memo, p.name AS party, pr.name AS project FROM journal_lines l JOIN journals j ON j.id = l.journal_id LEFT JOIN parties p ON p.id = l.party_id LEFT JOIN projects pr ON pr.id = l.project_id WHERE l.account_id = ? AND j.date BETWEEN ? AND ? ORDER BY j.date, j.id, l.id', [acc.id, from, to])
    .map((r) => ({ ...r, balance: (run += r.debit - r.credit) }));
  return { account: acc, from, to, open, rows, debit: sum(rows, 'debit'), credit: sum(rows, 'credit'), close: run };
});
view('report.statement', [...R, 'sales:1', 'purchases:1'], (ctx, a) => {
  const [from, to] = range(ctx, a), p = ctx.row('parties', id(a.party_id, 'Customer or supplier'), 'Customer or supplier'), side = oneOf(a.side, 'Side', ['customer', 'supplier'], p.is_customer ? 'customer' : 'supplier');
  if (!ctx.can('reports', 1) && !ctx.can('accounts', 1)) ctx.must(side === 'customer' ? 'sales' : 'purchases', 1);
  const acc = account(ctx, side === 'customer' ? 'ar' : 'ap'), s = side === 'customer' ? 1 : -1;
  const open = s * ctx.val('SELECT coalesce(sum(l.debit - l.credit), 0) FROM journal_lines l JOIN journals j ON j.id = l.journal_id WHERE l.account_id = ? AND l.party_id = ? AND j.date < ?', [acc, p.id, from]);
  let run = open;
  const rows = ctx.all('SELECT j.id AS journal_id, j.no, j.date, j.narration, j.doc_type, j.doc_id, l.debit, l.credit FROM journal_lines l JOIN journals j ON j.id = l.journal_id WHERE l.account_id = ? AND l.party_id = ? AND j.date BETWEEN ? AND ? ORDER BY j.date, j.id', [acc, p.id, from, to]).map((r) => ({ ...r, balance: (run += s * (r.debit - r.credit)) }));
  return { party: p, side, from, to, open, rows, close: run, items: openItems(ctx, side, p.id) };
});
export function ageing(ctx, side) {
  const [type, back, dir] = side === 'customer' ? ['inv', 'cn', 'in'] : ['bill', 'dbn', 'out'], t = ctx.today, m = new Map();
  const at = (p, name) => { if (!m.has(p)) m.set(p, { party_id: p, party: name, due: 0, d30: 0, d60: 0, d90: 0, older: 0, credit: 0, total: 0 }); return m.get(p); };
  for (const d of ctx.all("SELECT d.party_id, p.name, d.due_date, d.date, d.total - d.settled AS open FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type = ? AND d.status = 'posted' AND d.settled < d.total", [type])) {
    const late = daysBetween(d.due_date || d.date, t), r = at(d.party_id, d.name);
    r[late <= 0 ? 'due' : late <= 30 ? 'd30' : late <= 60 ? 'd60' : late <= 90 ? 'd90' : 'older'] += d.open;
    r.total += d.open;
  }
  for (const d of ctx.all("SELECT d.party_id, p.name, d.total - d.settled AS open FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type = ? AND d.status = 'posted' AND d.settled < d.total UNION ALL SELECT x.party_id, p.name, CASE WHEN x.dir = ? THEN x.total - x.settled ELSE x.settled - x.total END FROM payments x JOIN parties p ON p.id = x.party_id WHERE x.side = ? AND x.status = 'posted' AND x.settled < x.total", [back, dir, side])) { const r = at(d.party_id, d.name); r.credit += d.open; r.total -= d.open; }
  const rows = [...m.values()].sort((a, b) => b.total - a.total);
  return { rows, totals: Object.fromEntries(['due', 'd30', 'd60', 'd90', 'older', 'credit', 'total'].map((k) => [k, sum(rows, k)])) };
}
view('report.ageing', [...R, 'sales:1', 'purchases:1'], (ctx, a) => {
  const side = oneOf(a.side, 'Side', ['customer', 'supplier']);
  if (!ctx.can('reports', 1) && !ctx.can('accounts', 1)) ctx.must(side === 'customer' ? 'sales' : 'purchases', 1);
  return ageing(ctx, side);
});
/** Money in and out of cash and bank, by what it was for. Transfers between own accounts cancel out. */
view('report.cash', R, (ctx, a) => {
  const [from, to] = range(ctx, a), open = ctx.val('SELECT coalesce(sum(l.debit - l.credit), 0) FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journals j ON j.id = l.journal_id WHERE a.money = 1 AND j.date < ?', [from]);
  const rows = ctx.all(`SELECT a.id, a.code, a.name, a.type, a.grp, sum(l.credit - l.debit) AS amount FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journals j ON j.id = l.journal_id
    WHERE a.money = 0 AND j.date BETWEEN ? AND ? AND EXISTS (SELECT 1 FROM journal_lines x JOIN accounts b ON b.id = x.account_id WHERE x.journal_id = j.id AND b.money = 1) GROUP BY a.id HAVING amount <> 0 ORDER BY a.code`, [from, to]);
  const kind = (r) => (r.grp === 'Fixed assets' ? 'Buying and selling assets' : r.type === 'equity' || r.grp === 'Long-term liabilities' ? 'Owners and loans' : 'Running the business');
  const out = rows.map((r) => ({ ...r, kind: kind(r) }));
  return { from, to, open, rows: out, change: sum(out, 'amount'), close: open + sum(out, 'amount') };
});
/** Sales or purchases, added up by customer, item, month or person. */
view('report.trade', [...R, 'sales:1', 'purchases:1'], (ctx, a) => {
  const side = oneOf(a.side, 'Side', ['sales', 'purchases']), by = oneOf(a.by, 'Group', ['party', 'item', 'month', 'category', 'person']), [from, to] = range(ctx, a);
  if (!ctx.can('reports', 1) && !ctx.can('accounts', 1)) ctx.must(side, 1);
  const [plus, minus] = side === 'sales' ? ['inv', 'cn'] : ['bill', 'dbn'], key = { party: 'p.name', item: "coalesce(i.name, l.description)", month: 'substr(d.date, 1, 7)', category: "coalesce(c.name, 'No category')", person: 'd.created_by' }[by];
  const s = `CASE WHEN d.type = '${plus}' THEN 1 ELSE -1 END`;
  const rows = ctx.all(`SELECT ${key} AS name, ${by === 'party' ? 'p.id' : by === 'item' ? 'i.id' : 'NULL'} AS ref, count(DISTINCT CASE WHEN d.type = '${plus}' THEN d.id END) AS docs, sum(${s} * l.qty) AS qty, sum(${s} * l.taxable) AS taxable, sum(${s} * (l.cgst + l.sgst + l.igst)) AS tax,
    sum(CASE WHEN d.type = 'cn' AND d.restock = 0 THEN 0 ELSE ${s} * l.cost END) AS cost FROM doc_lines l JOIN docs d ON d.id = l.doc_id JOIN parties p ON p.id = d.party_id LEFT JOIN items i ON i.id = l.item_id LEFT JOIN categories c ON c.id = i.category_id
    WHERE d.type IN ('${plus}', '${minus}') AND d.status = 'posted' AND d.opening = 0 AND d.date BETWEEN ? AND ? GROUP BY 1, 2 ORDER BY ${by === 'month' ? '1' : 'taxable DESC'}`, [from, to]);
  return { side, by, from, to, rows, taxable: sum(rows, 'taxable'), tax: sum(rows, 'tax'), cost: sum(rows, 'cost') };
});
view('report.stock', [...R, 'stock:1'], (ctx, a) => {
  const to = date(a.to, 'To', { def: ctx.today }), wh = optId(a.warehouse_id, 'Warehouse');
  const rows = ctx.all(`SELECT i.id, i.sku, i.name, i.unit, coalesce(c.name, '') AS category, sum(m.qty) AS qty, sum(m.value) AS value, i.sale_price, i.reorder_level, max(CASE WHEN m.qty < 0 THEN m.date END) AS last_out FROM stock_moves m JOIN items i ON i.id = m.item_id LEFT JOIN categories c ON c.id = i.category_id WHERE m.date <= ? ${wh ? 'AND m.warehouse_id = ?' : ''} GROUP BY i.id HAVING sum(m.qty) <> 0 OR sum(m.value) <> 0 ORDER BY i.name COLLATE NOCASE`, [to, ...(wh ? [wh] : [])]);
  return { to, rows, value: sum(rows, 'value') };
});
view('report.moves', [...R, 'stock:1'], (ctx, a) => {
  const [from, to] = range(ctx, a), item = ctx.row('items', id(a.item_id, 'Item'), 'Item'), o = ctx.get('SELECT coalesce(sum(qty), 0) AS qty, coalesce(sum(value), 0) AS value FROM stock_moves WHERE item_id = ? AND date < ?', [item.id, from]);
  let q = o.qty, v = o.value;
  const rows = ctx.all('SELECT m.*, w.name AS warehouse FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id WHERE m.item_id = ? AND m.date BETWEEN ? AND ? ORDER BY m.date, m.id', [item.id, from, to]).map((r) => ({ ...r, balance: (q += r.qty), balance_value: (v += r.value) }));
  return { item, from, to, open: o, rows, close: { qty: q, value: v } };
});
view('report.gst', R, (ctx, a) => {
  const m = month(a.month, 'Month'), from = monthStart(m), to = monthEnd(m), home = String(ctx.cfg.state);
  const docs = ctx.all("SELECT d.*, p.name AS party, p.gstin FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type IN ('inv', 'cn', 'bill', 'dbn') AND d.status = 'posted' AND d.opening = 0 AND d.date BETWEEN ? AND ? ORDER BY d.date, d.id", [from, to]);
  const small = (d) => ({ id: d.id, type: d.type, no: d.no, ref: d.ref, date: d.date, party: d.party, gstin: d.gstin, state: STATES[d.pos_state], taxable: d.taxable, cgst: d.cgst, sgst: d.sgst, igst: d.igst, total: d.total });
  const pick = (f) => { const rows = docs.filter(f).map(small); return { rows, ...Object.fromEntries(['taxable', 'cgst', 'sgst', 'igst', 'total'].map((k) => [k, sum(rows, k)])) }; };
  const large = (d) => d.pos_state !== home && d.total > 10000000; // unregistered buyer in another state, invoice above ₹1 lakh
  const b2cs = new Map();
  for (const l of ctx.all("SELECT d.pos_state, l.gst, d.total, d.type, sum(l.taxable) AS taxable, sum(l.cgst) AS cgst, sum(l.sgst) AS sgst, sum(l.igst) AS igst FROM doc_lines l JOIN docs d ON d.id = l.doc_id JOIN parties p ON p.id = d.party_id WHERE d.type IN ('inv', 'cn') AND p.gstin = '' AND d.status = 'posted' AND d.opening = 0 AND d.date BETWEEN ? AND ? GROUP BY d.id, l.gst", [from, to])) {
    if (l.type === 'inv' && large(l)) continue;
    const k = `${l.pos_state}|${l.gst}`, r = b2cs.get(k) || { state: STATES[l.pos_state], gst: l.gst, taxable: 0, cgst: 0, sgst: 0, igst: 0 }, s = l.type === 'inv' ? 1 : -1;
    for (const c of ['taxable', 'cgst', 'sgst', 'igst']) r[c] += s * l[c];
    b2cs.set(k, r);
  }
  const s = "CASE WHEN d.type = 'inv' THEN 1 ELSE -1 END";
  const hsn = ctx.all(`SELECT l.hsn, l.unit, l.gst, sum(${s} * l.qty) AS qty, sum(${s} * l.taxable) AS taxable, sum(${s} * l.cgst) AS cgst, sum(${s} * l.sgst) AS sgst, sum(${s} * l.igst) AS igst FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE d.type IN ('inv', 'cn') AND d.status = 'posted' AND d.opening = 0 AND d.date BETWEEN ? AND ? GROUP BY l.hsn, l.unit, l.gst ORDER BY l.hsn, l.gst`, [from, to]);
  const series = ctx.all("SELECT type, min(no) AS first, max(no) AS last, count(*) AS made, sum(status = 'cancelled') AS cancelled FROM docs WHERE type IN ('inv', 'cn') AND no IS NOT NULL AND status <> 'draft' AND opening = 0 AND date BETWEEN ? AND ? GROUP BY type", [from, to]);
  const net = (x, y) => Object.fromEntries(['taxable', 'cgst', 'sgst', 'igst'].map((k) => [k, x[k] - y[k]])), out = net(pick((d) => d.type === 'inv'), pick((d) => d.type === 'cn')), inp = net(pick((d) => d.type === 'bill' && d.itc), pick((d) => d.type === 'dbn' && d.itc));
  return { month: m, b2b: pick((d) => d.type === 'inv' && d.gstin), b2cl: pick((d) => d.type === 'inv' && !d.gstin && large(d)), b2cs: [...b2cs.values()], cdnr: pick((d) => d.type === 'cn' && d.gstin), hsn, series, purchases: pick((d) => d.type === 'bill' && d.itc), out, inp, position: gstPosition(ctx, to),
    settled: ctx.get("SELECT id, no FROM journals WHERE kind = 'gst' AND reversed_by IS NULL AND reversal_of IS NULL AND date = ?", [to]) || null, missing_hsn: hsn.filter((h) => !h.hsn).length };
});
view('report.budget', R, (ctx, a) => {
  const from = month(a.from, 'From'), to = month(a.to, 'To'), act = new Map(movement(ctx, monthStart(from), monthEnd(to)).map((r) => [r.id, r]));
  const rows = ctx.all("SELECT a.id, a.code, a.name, a.type, a.grp, coalesce(sum(b.amount), 0) AS budget FROM accounts a LEFT JOIN budgets b ON b.account_id = a.id AND b.month BETWEEN ? AND ? WHERE a.type IN ('income', 'expense') GROUP BY a.id ORDER BY a.code", [from, to]).map((r) => ({ ...r, actual: (r.type === 'income' ? -1 : 1) * (act.get(r.id)?.net || 0) }));
  return { from, to, rows: rows.filter((r) => r.budget || r.actual) };
});

// ---- home ------------------------------------------------------------------------------
view('home', 'any', (ctx) => {
  const t = ctx.today, m = monthOf(t), out = { today: t, todo: [], badges: {} }, books = ctx.can('accounts', 1) || ctx.can('reports', 1), n = (sql, p) => ctx.val(sql, p) || 0;
  const todo = (count, text, link, tone) => { if (!count) return; out.todo.push({ count, text, link, tone }); const k = link.split('/')[0]; out.badges[k] ??= { count, text, tone }; };
  if (books) {
    const months = Array.from({ length: 12 }, (_, i) => addMonths(m, i - 11));
    const by = new Map(ctx.all("SELECT substr(j.date, 1, 7) AS m, a.type, sum(l.credit - l.debit) AS v FROM journal_lines l JOIN journals j ON j.id = l.journal_id JOIN accounts a ON a.id = l.account_id WHERE a.type IN ('income', 'expense') AND j.date >= ? AND j.date <= ? GROUP BY 1, 2", [monthStart(months[0]), monthEnd(m)]).map((r) => [r.m + r.type, r.v]));
    out.months = months.map((k) => ({ month: k, income: by.get(k + 'income') || 0, expense: -(by.get(k + 'expense') || 0) }));
    out.money = ctx.all('SELECT a.id, a.name, coalesce(sum(l.debit - l.credit), 0) AS balance FROM accounts a LEFT JOIN journal_lines l ON l.account_id = a.id WHERE a.money = 1 AND a.active = 1 GROUP BY a.id ORDER BY a.code');
    out.stock_value = n('SELECT sum(value) FROM stock');
    out.profit = profit(ctx, ctx.fy, t).net;
  }
  if (ctx.can('sales', 1) || books) {
    const sales = (from, to) => n("SELECT coalesce(sum(CASE WHEN type = 'inv' THEN taxable ELSE -taxable END), 0) FROM docs WHERE type IN ('inv', 'cn') AND status = 'posted' AND opening = 0 AND date BETWEEN ? AND ?", [from, to]);
    const lastSame = addMonths(m, -1) + t.slice(7);
    out.sales = { month: sales(monthStart(m), t), before: sales(monthStart(addMonths(m, -1)), lastSame > monthEnd(addMonths(m, -1)) ? monthEnd(addMonths(m, -1)) : lastSame), today: sales(t, t) };
    out.goal = { sold: out.sales.month, target: ctx.cfg.sales_goal || sales(monthStart(addMonths(m, -1)), monthEnd(addMonths(m, -1))), own: !!ctx.cfg.sales_goal };
    out.receivable = ageing(ctx, 'customer').totals;
    todo(n("SELECT count(*) FROM docs WHERE type = 'inv' AND status = 'posted' AND settled < total AND due_date < ?", [t]), 'overdue invoice', 'sales/inv?state=overdue', 'bad');
    todo(n("SELECT count(*) FROM docs WHERE type = 'so' AND status = 'confirmed'"), 'sales order to deliver or invoice', 'sales/so?state=confirmed');
    if (ctx.can('sales', 2)) todo(n("SELECT count(*) FROM docs WHERE type = 'inv' AND status = 'draft'"), 'draft invoice to post', 'sales/inv?state=draft');
    if (ctx.can('sales', 2)) todo(n("SELECT count(*) FROM docs WHERE type = 'dn' AND status = 'posted' AND EXISTS (SELECT 1 FROM doc_lines l WHERE l.doc_id = docs.id AND l.billed < l.qty)"), 'delivery to invoice', 'sales/dn?state=to_bill');
  }
  if (ctx.can('purchases', 1) || books) {
    out.payable = ageing(ctx, 'supplier').totals;
    todo(n("SELECT count(*) FROM docs WHERE type = 'bill' AND status = 'posted' AND settled < total AND due_date <= ?", [addDays(t, 7)]), 'bill due within a week', 'purchases/bill?state=open', 'warn');
    if (ctx.can('purchases', 3)) todo(n("SELECT count(*) FROM docs WHERE type = 'po' AND status = 'pending'"), 'purchase order to approve', 'purchases/po?state=pending', 'warn');
    todo(n("SELECT count(*) FROM docs WHERE type = 'grn' AND status = 'posted' AND EXISTS (SELECT 1 FROM doc_lines l WHERE l.doc_id = docs.id AND l.billed < l.qty)"), 'goods receipt without a bill', 'purchases/grn?state=to_bill');
  }
  if (ctx.can('accounts', 1)) { const due = dueReturns(ctx); todo(due.length, due.some((r) => r.due < t) ? 'GST return to file, past its due date' : 'GST return to file', 'gst/returns', due.some((r) => r.due < t) ? 'bad' : 'warn'); }
  if (ctx.cfg.gstin && (ctx.can('accounts', 2) || ctx.can('sales', 3))) {
    if (ctx.cfg.einv_on) todo(n("SELECT count(*) FROM docs d JOIN parties p ON p.id = d.party_id LEFT JOIN einvoices e ON e.doc_id = d.id WHERE d.type IN ('inv', 'cn') AND d.status = 'posted' AND d.opening = 0 AND (p.gstin <> '' OR p.gst_kind = 'overseas') AND coalesce(e.status, '') NOT IN ('done', 'cancelled') AND d.date >= ?", [addDays(t, -60)]), 'e-invoice to make', 'gst/einvoices', 'warn');
    todo(ctx.call('eway.list', { from: addDays(t, -14), state: 'todo' }).counts.todo, 'e-way bill to make', 'gst/eway', 'warn');
  }
  if (ctx.can('sales', 2) || ctx.can('accounts', 2)) todo(n("SELECT count(*) FROM emails WHERE status = 'failed' AND kind <> 'payslip' AND at > ?", [new Date(Date.parse(ctx.now) - 14 * 864e5).toISOString()]), 'email that didn’t go out', 'mail/sent?state=failed', 'bad');
  if (ctx.can('stock', 1)) todo(n('SELECT count(*) FROM items i LEFT JOIN (SELECT item_id, sum(qty) AS q FROM stock GROUP BY item_id) s ON s.item_id = i.id WHERE i.active = 1 AND i.reorder_level > 0 AND coalesce(s.q, 0) <= i.reorder_level'), 'item running low', 'stock/reorder', 'warn');
  if (ctx.can('making', 1)) todo(n("SELECT count(*) FROM work_orders WHERE status IN ('planned', 'started')"), 'work order in progress', 'making/work');
  if (ctx.can('crm', 1)) {
    todo(n("SELECT count(*) FROM leads WHERE stage NOT IN ('won', 'lost') AND next_date <= ?", [t]), 'lead to follow up today', 'crm/leads', 'warn');
    out.pipeline = ctx.all("SELECT stage, count(*) AS count, sum(value) AS value FROM leads WHERE stage NOT IN ('won', 'lost') GROUP BY stage");
  }
  const me = ctx.val('SELECT id FROM employees WHERE user_id = ?', [ctx.user?.id ?? -1]) || -1;
  todo(ctx.can('staff', 3) ? n("SELECT count(*) FROM leaves WHERE status = 'pending'") : n("SELECT count(*) FROM leaves l JOIN employees e ON e.id = l.employee_id WHERE l.status = 'pending' AND e.manager_id = ?", [me]), 'leave request to decide', 'staff/leave?state=pending', 'warn');
  todo(ctx.can('staff', 3) || ctx.can('accounts', 3) ? n("SELECT count(*) FROM claims WHERE status = 'pending'") : n("SELECT count(*) FROM claims c JOIN employees e ON e.id = c.employee_id WHERE c.status = 'pending' AND e.manager_id = ?", [me]), 'expense claim to decide', 'staff/claims?state=pending', 'warn');
  if (ctx.can('projects', 3)) todo(n("SELECT count(*) FROM timesheets WHERE status = 'pending'"), 'entry of hours to approve', 'projects/hours?state=pending');
  todo(n("SELECT count(*) FROM tasks WHERE assignee_id = ? AND status <> 'done'", [me]), 'task given to you', 'self/tasks');
  if (ctx.can('sales', 1) || books) out.recent = ctx.all("SELECT d.id, d.type, d.no, d.date, d.due_date, d.status, d.total, d.settled, p.name AS party FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type = 'inv' AND d.status = 'posted' ORDER BY d.id DESC LIMIT 6").map((d) => ({ ...d, state: stateOf(d, t) }));
  out.setup = ctx.can('admin', 3) ? { company: !!ctx.cfg.address, items: !!n('SELECT count(*) FROM items'), customers: !!n("SELECT count(*) FROM parties WHERE is_customer = 1 AND code <> 'WALKIN'"), invoice: !!n("SELECT count(*) FROM docs WHERE type = 'inv' AND status = 'posted'"), people: n('SELECT count(*) FROM members') > 1 } : null;
  return out;
});
view('search', 'any', (ctx, a) => {
  const q = str(a.q, 'Search', { max: 80 });
  if (q.length < 2) return [];
  const like = `%${q}%`, out = [], add = (rows, kind, link, text, sub) => rows.forEach((r) => out.push({ kind, link: link(r), text: text(r), sub: sub(r) }));
  const docs = Object.keys(TYPES).filter((k) => ctx.can(TYPES[k].mod, 1) || ctx.can('accounts', 1));
  if (docs.length) add(ctx.all(`SELECT d.id, d.type, d.no, d.date, d.ref, p.name AS party FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type IN (${docs.map((x) => `'${x}'`).join(',')}) AND (d.no LIKE ? OR d.ref LIKE ?) ORDER BY d.id DESC LIMIT 8`, [like, like]), 'Document', (r) => `${TYPES[r.type].mod}/${r.type}/${r.id}`, (r) => r.no, (r) => `${TYPES[r.type].name}, ${r.party}`);
  if (['sales', 'purchases', 'crm', 'accounts'].some((x) => ctx.can(x, 1))) add(ctx.all('SELECT id, name, code, is_customer, is_supplier FROM parties WHERE name LIKE ? OR code LIKE ? OR phone LIKE ? OR gstin LIKE ? ORDER BY name LIMIT 8', Array(4).fill(like)), 'Contact', (r) => `${r.is_customer ? 'sales/customers' : 'purchases/suppliers'}/${r.id}`, (r) => r.name, (r) => [r.is_customer && 'Customer', r.is_supplier && 'Supplier'].filter(Boolean).join(' and '));
  if (['stock', 'sales', 'purchases', 'making'].some((x) => ctx.can(x, 1))) add(ctx.all('SELECT id, name, sku FROM items WHERE name LIKE ? OR sku LIKE ? OR barcode = ? ORDER BY name LIMIT 8', [like, like, q]), 'Item', (r) => `stock/items/${r.id}`, (r) => r.name, (r) => r.sku);
  if (ctx.can('staff', 1)) add(ctx.all('SELECT id, name, designation FROM employees WHERE name LIKE ? OR code LIKE ? LIMIT 6', [like, like]), 'Staff', (r) => `staff/people/${r.id}`, (r) => r.name, (r) => r.designation);
  if (ctx.can('projects', 1)) add(ctx.all('SELECT id, name, code FROM projects WHERE name LIKE ? OR code LIKE ? LIMIT 6', [like, like]), 'Project', (r) => `projects/list/${r.id}`, (r) => r.name, (r) => r.code);
  if (ctx.can('crm', 1)) add(ctx.all('SELECT id, name, company, stage FROM leads WHERE name LIKE ? OR company LIKE ? LIMIT 6', [like, like]), 'Lead', (r) => `crm/leads/${r.id}`, (r) => r.name, (r) => [r.company, r.stage].filter(Boolean).join(', '));
  if (ctx.can('accounts', 1)) add(ctx.all('SELECT id, name, code FROM accounts WHERE name LIKE ? OR code LIKE ? LIMIT 5', [like, like]), 'Account', (r) => `reports/ledger?account_id=${r.id}`, (r) => r.name, (r) => r.code);
  return out;
});

/** Checks that should always hold. Used by the tests and by "Check the books" in Settings. */
view('books.check', ['accounts:3', 'admin:3'], (ctx) => {
  const v = (sql, p) => ctx.val(sql, p) || 0, bal = (role) => v('SELECT sum(debit - credit) FROM journal_lines WHERE account_id = ?', [account(ctx, role)]), out = [];
  const same = (name, a, b) => out.push({ name, ok: a === b, a: a + 0, b: b + 0 });
  same('Debits equal credits', v('SELECT sum(debit) FROM journal_lines'), v('SELECT sum(credit) FROM journal_lines'));
  same('Every entry balances', v('SELECT count(*) FROM (SELECT journal_id FROM journal_lines GROUP BY journal_id HAVING sum(debit) <> sum(credit))'), 0);
  same('Stock account equals stock in the stores', bal('inventory'), v('SELECT sum(value) FROM stock'));
  same('Stock movements add up to stock in hand', v('SELECT count(*) FROM (SELECT item_id, warehouse_id, sum(qty) AS q, sum(value) AS x FROM stock_moves GROUP BY 1, 2) m JOIN stock s USING (item_id, warehouse_id) WHERE m.q <> s.qty OR m.x <> s.value'), 0);
  same('Customers’ balances equal their open invoices', bal('ar'), v("SELECT sum(CASE type WHEN 'inv' THEN total - settled ELSE settled - total END) FROM docs WHERE type IN ('inv', 'cn') AND status = 'posted'") + v("SELECT sum(CASE dir WHEN 'out' THEN total - settled ELSE settled - total END) FROM payments WHERE side = 'customer' AND status = 'posted'"));
  same('Suppliers’ balances equal their open bills', -bal('ap'), v("SELECT sum(CASE type WHEN 'bill' THEN total - settled ELSE settled - total END) FROM docs WHERE type IN ('bill', 'dbn') AND status = 'posted'") + v("SELECT sum(CASE dir WHEN 'in' THEN total - settled ELSE settled - total END) FROM payments WHERE side = 'supplier' AND status = 'posted'"));
  same('Settled amounts match their payments', v("SELECT count(*) FROM docs d WHERE settled <> coalesce((SELECT sum(amount) FROM matches WHERE (dr_kind = 'doc' AND dr_id = d.id) OR (cr_kind = 'doc' AND cr_id = d.id)), 0)") + v("SELECT count(*) FROM payments d WHERE settled <> coalesce((SELECT sum(amount) FROM matches WHERE (dr_kind = 'pay' AND dr_id = d.id) OR (cr_kind = 'pay' AND cr_id = d.id)), 0)"), 0);
  same('Goods received but not billed', -bal('grni'), v("SELECT sum(l.cost - coalesce((SELECT sum(b.cost) FROM doc_lines b JOIN docs x ON x.id = b.doc_id WHERE b.source_line_id = l.id AND x.type = 'bill' AND x.status = 'posted'), 0)) FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE d.type = 'grn' AND d.status = 'posted'"));
  same('Work in progress equals open work orders', bal('wip'), v("SELECT sum(wip) FROM work_orders WHERE status = 'started'"));
  same('Accumulated depreciation equals the asset register', -bal('acc_dep'), v("SELECT sum(accumulated) FROM assets WHERE status = 'active'"));
  same('Salaries to pay equal approved pay runs', -bal('salary_due'), v("SELECT sum(net) FROM payruns WHERE status = 'approved'"));
  same('Claims to pay equal approved claims', -bal('claims_due'), v("SELECT sum(total) FROM claims WHERE status = 'approved'"));
  return { ok: out.every((x) => x.ok), checks: out };
});
