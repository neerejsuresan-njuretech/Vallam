import test from 'node:test';
import assert from 'node:assert/strict';
import { company, throws, R, Q, NOW } from './helpers.mjs';
import { mulDiv, lineAmounts, amountInWords, rupees, gstin, gstinCheckChar, fyLabel, fyStart, addMonths, monthDays } from '../src/core/util.js';

test('money helpers', () => {
  assert.equal(mulDiv(5, 1, 2), 3); assert.equal(mulDiv(-5, 1, 2), -3); assert.equal(mulDiv(99999999999, 9999999, 1000), 999999899990000); assert.throws(() => mulDiv(999999999999, 999999999, 1000), /too large/);
  assert.deepEqual(lineAmounts({ qty: 2500, rate: 19999, disc: 1000, gst: 1800 }), { gross: 49998, discount: 5000, taxable: 44998, cgst: 4050, sgst: 4050, igst: 0, amount: 53098 });
  const inc = lineAmounts({ qty: 1000, rate: 11800, gst: 1800 }, { inclusive: true });
  assert.deepEqual([inc.taxable, inc.cgst, inc.sgst, inc.amount], [10000, 900, 900, 11800]);
  for (let p = 1; p < 3000; p += 7) { const x = lineAmounts({ qty: 1000, rate: p, gst: 500 }, { inclusive: true }); assert.equal(x.amount, p); assert.equal(x.cgst, x.sgst); }
  assert.equal(rupees(1234567890), '₹1,23,45,678.90'); assert.equal(rupees(-50), '-₹0.50'); assert.equal(rupees(99999900), '₹9,99,999.00');
  assert.equal(amountInWords(12345678), 'Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Six and Seventy Eight Paise Only');
  assert.equal(amountInWords(1000000000000), 'Rupees One Thousand Crore Only');
  assert.equal(gstinCheckChar('27AAPFU0939F1Z'), 'V'); // published example 27AAPFU0939F1ZV
  assert.throws(() => gstin('27AAPFU0939F1ZA'), /typing mistake/);
  assert.equal(fyLabel('2026-03-31'), '25-26'); assert.equal(fyLabel('2026-04-01'), '26-27'); assert.equal(fyStart('2027-01-10'), '2026-04-01'); assert.equal(fyLabel('2026-05-01', 1), '2026');
  assert.equal(addMonths('2026-11', 3), '2027-02'); assert.equal(monthDays('2028-02'), 29);
});

test('sale from quotation to payment moves stock, tax and accounts', () => {
  const { go, bal, sound, customer, item, stockUp, acc } = company();
  const c = customer({ terms_days: 30 }), i = item(), s = item({ kind: 'service', gst: 1800, sale_price: 500 * R });
  stockUp(i, 10, 60);
  const q = go('sales.save', { type: 'quote', party_id: c, date: '2026-06-01', lines: [{ item_id: i, qty: 4 * Q }, { item_id: s, qty: Q }] });
  assert.match(q.no, /^QT\/26-27\/0001$/); assert.equal(q.total, (400 + 500) * 1.18 * R);
  const so = go('sales.save', go('sales.prefill', { type: 'so', source_id: q.id }));
  assert.equal(go('sales.get', { id: q.id }).status, 'draft');
  go('sales.step', { id: so.id, to: 'confirmed' });
  assert.equal(go('sales.get', { id: q.id }).status, 'accepted');
  // deliver 3 of 4
  const pre = go('sales.prefill', { type: 'dn', source_id: so.id });
  assert.equal(pre.lines.length, 1); pre.lines[0].qty = 3 * Q;
  const dn = go('sales.save', { ...pre, post: true });
  assert.equal(bal('cogs'), 180 * R); assert.equal(bal('inventory'), 420 * R);
  throws(() => go('sales.save', { ...pre, post: true }), /only 1 NOS/);
  // invoice the delivery, which also bills the service on the order
  const inv = go('sales.save', { ...go('sales.prefill', { type: 'inv', source_id: dn.id }), post: true });
  assert.equal(inv.no, 'INV/26-27/0001'); assert.equal(inv.total, Math.round((300 + 500) * 1.18) * R);
  assert.equal(bal('ar'), 944 * R); assert.equal(bal('sales'), -300 * R); assert.equal(bal('services'), -500 * R); assert.equal(bal('gst_out_c'), -72 * R); assert.equal(bal('gst_out_s'), -72 * R); assert.equal(bal('cogs'), 180 * R);
  assert.equal(go('sales.get', { id: inv.id }).lines[0].cost, 180 * R);
  // the last one straight from the order
  const inv2 = go('sales.save', { ...go('sales.prefill', { type: 'inv', source_id: so.id }), post: true });
  assert.equal(inv2.total, 118 * R); assert.equal(bal('inventory'), 360 * R);
  assert.equal(go('sales.get', { id: so.id }).status, 'closed');
  sound();
  const pay = go('payments.save', { side: 'customer', party_id: c, account_id: acc.bank, amount: 1000 * R, tds: 62 * R, auto: true });
  assert.equal(pay.unmatched, 0); assert.equal(bal('ar'), 0); assert.equal(bal('tds_in'), 62 * R); assert.equal(bal('bank'), 1000 * R);
  assert.equal(go('sales.get', { id: inv.id }).state, 'paid');
  sound();
  throws(() => go('sales.cancel', { id: inv.id, reason: 'x' }), /settled against it/);
  go('payments.cancel', { id: pay.id, reason: 'bounced' });
  assert.equal(bal('ar'), 1062 * R); assert.equal(bal('bank'), 0);
  throws(() => go('sales.cancel', { id: dn.id, reason: 'x' }), /already billed/);
  go('sales.cancel', { id: inv2.id, reason: 'wrong' });
  assert.equal(bal('inventory'), 420 * R); assert.equal(go('sales.get', { id: so.id }).status, 'confirmed');
  go('sales.cancel', { id: inv.id, reason: 'wrong' }); go('sales.cancel', { id: dn.id, reason: 'wrong' });
  for (const a of ['ar', 'sales', 'services', 'gst_out_c', 'cogs']) assert.equal(bal(a), 0, a);
  assert.equal(bal('inventory'), 600 * R);
  assert.equal(go('sales.prefill', { type: 'dn', source_id: so.id }).lines[0].qty, 4 * Q);
  sound();
});

test('buying: order, receipt, bill at a different price, return, payment', () => {
  const { go, bal, sound, supplier, item, acc } = company();
  const s = supplier({ state: '33' }), i = item(), v = item({ kind: 'service', buy_price: 200 * R });
  const po = go('purchases.save', { type: 'po', party_id: s, date: '2026-06-01', lines: [{ item_id: i, qty: 10 * Q, rate: 60 * R }, { item_id: v, qty: Q }] });
  throws(() => go('purchases.prefill', { type: 'grn', source_id: po.id }), /draft/);
  go('purchases.step', { id: po.id, to: 'submit' });
  const g = go('purchases.save', { ...go('purchases.prefill', { type: 'grn', source_id: po.id }), post: true });
  assert.equal(bal('grni'), -600 * R); assert.equal(bal('inventory'), 600 * R); sound();
  const b = go('purchases.prefill', { type: 'bill', source_id: g.id });
  assert.equal(b.lines.length, 2); b.lines[0].rate = 63 * R; b.ref = 'A1';
  const bill = go('purchases.save', { ...b, post: true });
  assert.equal(bill.total, (630 + 200) * 1.18 * R); assert.equal(bal('gst_in_i'), 149.4 * R); assert.equal(bal('grni'), 0); assert.equal(bal('ppv'), 30 * R); assert.equal(bal('purchases'), 200 * R); assert.equal(bal('ap'), -979.4 * R);
  assert.equal(go('purchases.get', { id: po.id }).status, 'closed');
  throws(() => go('purchases.save', { type: 'bill', party_id: s, ref: 'a1', lines: [{ item_id: v, qty: Q }] }), /already entered/);
  const d = go('purchases.prefill', { type: 'dbn', source_id: bill.id }); d.lines = [{ ...d.lines[0], qty: 2 * Q }];
  const dbn = go('purchases.save', { ...d, post: true });
  assert.equal(dbn.total, 14868); assert.equal(bal('inventory'), 480 * R); assert.equal(bal('ppv'), 24 * R); assert.equal(go('purchases.get', { id: bill.id }).settled, dbn.total);
  throws(() => go('purchases.cancel', { id: bill.id, reason: 'x' }), /debit note/);
  go('payments.save', { side: 'supplier', party_id: s, account_id: acc.bank, amount: 979.4 * R - dbn.total, auto: true });
  assert.equal(bal('ap'), 0); assert.equal(go('purchases.get', { id: bill.id }).state, 'paid');
  sound();
});

test('direct bill, no input credit, credit note with and without goods back', () => {
  const { go, bal, sound, supplier, customer, item } = company();
  const s = supplier(), c = customer({ state: '29' }), i = item();
  go('purchases.save', { type: 'bill', party_id: s, ref: '9', itc: false, lines: [{ item_id: i, qty: 3 * Q, rate: 100 * R }], round_off: 0, post: true });
  assert.equal(bal('inventory'), 354 * R); assert.equal(bal('gst_in_c'), 0);
  const inv = go('sales.save', { type: 'inv', party_id: c, lines: [{ item_id: i, qty: 3 * Q, rate: 200 * R }], post: true });
  assert.equal(bal('gst_out_i'), -108 * R); assert.equal(bal('inventory'), 0); assert.equal(bal('cogs'), 354 * R);
  const cn = go('sales.prefill', { type: 'cn', source_id: inv.id }); cn.lines[0].qty = Q;
  go('sales.save', { ...cn, post: true });
  assert.equal(bal('inventory'), 118 * R); assert.equal(bal('cogs'), 236 * R); assert.equal(bal('returns'), 200 * R); assert.equal(bal('ar'), 472 * R);
  go('sales.save', { ...cn, restock: false, post: true });
  assert.equal(bal('inventory'), 118 * R);
  throws(() => go('sales.save', { ...cn, lines: [{ ...cn.lines[0], qty: 2 * Q }], post: true }), /only 1/);
  sound();
  const cns = go('sales.list', { type: 'cn' }).rows;
  for (const n of cns) go('sales.cancel', { id: n.id, reason: 'undo' });
  assert.equal(bal('ar'), 708 * R); assert.equal(bal('inventory'), 0); sound();
});

test('stock can never go below nothing, and costs stay exact', () => {
  const { go, sound, item, stockUp, customer, bal, db } = company();
  const i = item(), c = customer();
  stockUp(i, 3, 33.33);
  throws(() => go('sales.save', { type: 'inv', party_id: c, lines: [{ item_id: i, qty: 4 * Q }], post: true }), /Not enough stock/, 409);
  assert.equal(go('sales.list', { type: 'inv' }).count, 0, 'the failed save left nothing behind');
  assert.equal(db.get("SELECT count(*) AS n FROM counters WHERE name = 'inv'").n, 0, 'and used no number');
  for (let k = 0; k < 3; k++) go('sales.save', { type: 'inv', party_id: c, lines: [{ item_id: i, qty: Q }], post: true });
  assert.equal(bal('inventory'), 0); assert.equal(bal('cogs'), 9999); sound();
  const w = go('warehouses.save', { code: 'b', name: 'B' }).id;
  go('stock.entry', { type: 'adjust', warehouse_id: 1, reason: 'found', lines: [{ item_id: i, qty: 7 * Q, rate: 10 * R }] });
  const t = go('stock.entry', { type: 'transfer', warehouse_id: 1, to_warehouse_id: w, lines: [{ item_id: i, qty: 2 * Q }] });
  go('stock.entry', { type: 'count', warehouse_id: 1, lines: [{ item_id: i, counted: 4 * Q }] });
  assert.equal(go('items.get', { id: i }).stock.map((s) => s.qty).join(), '4000,2000'); assert.equal(bal('stock_adj'), -60 * R); sound();
  go('stock.cancel', { id: t.id, reason: 'x' }); assert.equal(go('items.get', { id: i }).stock.length, 1); sound();
  throws(() => go('stock.entry', { type: 'adjust', warehouse_id: 1, reason: 'x', lines: [{ item_id: i, qty: -99 * Q }] }), /Not enough/);
});

test('cancelling a receipt after some was sold books the cost difference', () => {
  const { go, sound, item, supplier, customer, bal } = company();
  const i = item(), s = supplier(), c = customer();
  const a = go('purchases.save', { type: 'bill', party_id: s, ref: '1', lines: [{ item_id: i, qty: 10 * Q, rate: 10 * R }], post: true });
  go('purchases.save', { type: 'bill', party_id: s, ref: '2', lines: [{ item_id: i, qty: 10 * Q, rate: 20 * R }], post: true });
  go('sales.save', { type: 'inv', party_id: c, lines: [{ item_id: i, qty: 5 * Q }], post: true });
  go('purchases.cancel', { id: a.id, reason: 'never came' });
  assert.equal(bal('inventory'), 75 * R); assert.equal(bal('ppv'), 50 * R); sound();
});

test('making goods: materials, labour, part finish', () => {
  const { go, bal, sound, item, stockUp } = company();
  const a = item(), b = item(), f = item();
  stockUp(a, 20, 10); stockUp(b, 20, 5);
  const bom = go('boms.save', { item_id: f, qty: Q, labour: 7 * R, overhead: 3 * R, lines: [{ item_id: a, qty: 2 * Q }, { item_id: b, qty: Q }] }).id;
  const w = go('work.save', { bom_id: bom, qty: 4 * Q, warehouse_id: 1 }).id;
  throws(() => go('work.finish', { id: w }), /Issue the materials/);
  go('work.issue', { id: w }); assert.equal(bal('wip'), 100 * R);
  go('work.finish', { id: w, qty: Q }); assert.equal(bal('wip'), 75 * R); sound();
  go('work.finish', { id: w }); assert.equal(bal('wip'), 0); assert.equal(go('items.get', { id: f }).stock[0].value, 140 * R); assert.equal(bal('absorbed'), -40 * R); sound();
  const w2 = go('work.save', { bom_id: bom, qty: 2 * Q, warehouse_id: 1 }).id;
  go('work.issue', { id: w2 }); go('work.cancel', { id: w2 }); assert.equal(bal('wip'), 0); sound();
});

test('payroll: absence, PF, ESI, posting and paying', () => {
  const { go, bal, sound, acc } = company();
  const e1 = go('staff.save', { name: 'High', joined: '2026-01-01', basic: 40000 * R, hra: 10000 * R, pf: 1, esi: 1, pt: 200 * R, tds: 1000 * R }).id;
  const e2 = go('staff.save', { name: 'Low', joined: '2026-01-01', basic: 9000 * R, hra: 11000 * R, pf: 1, esi: 1 }).id;
  const e3 = go('staff.save', { name: 'Joined late', joined: '2026-05-17', basic: 31000 * R }).id;
  go('attendance.mark', { rows: [{ employee_id: e1, date: '2026-05-04', status: 'A' }, { employee_id: e1, date: '2026-05-05', status: 'H' }] });
  const run = go('payroll.start', { month: '2026-05' }).id, by = Object.fromEntries(go('payroll.get', { id: run }).slips.map((s) => [s.employee_id, s]));
  const h = by[e1];
  assert.equal(h.lop, 3); assert.equal(h.gross, mulDiv(4000000, 59, 62) + mulDiv(1000000, 59, 62));
  assert.equal(h.pf, 3000 * R, '12% of the 25,000 ceiling'); assert.equal(h.er_pf, 3250 * R); assert.equal(h.esi, 0, 'over the ESI limit');
  const l = by[e2];
  assert.equal(l.pf, 1200 * R, 'half of 20,000 counts, as basic is less than half'); assert.equal(l.esi, 150 * R); assert.equal(l.er_esi, 650 * R); assert.equal(l.net, (20000 - 1200 - 150) * R);
  assert.equal(by[e3].gross, 15000 * R, '15 of 31 days');
  go('payroll.edit', { id: l.id, bonus: 500 * R });
  go('payroll.approve', { id: run }); sound();
  throws(() => go('payroll.edit', { id: l.id, bonus: 0 }), /already approved/); throws(() => go('attendance.mark', { rows: [{ employee_id: e1, date: '2026-05-06', status: 'A' }] }), /closed/); throws(() => go('payroll.start', { month: '2026-05' }), /already started/);
  const net = -bal('salary_due');
  go('payroll.pay', { id: run, account_id: acc.bank }); assert.equal(bal('bank'), -net); assert.equal(bal('salary_due'), 0); sound();
  go('payroll.cancel', { id: run, reason: 'wrong month' }); assert.equal(bal('bank'), 0); assert.equal(bal('salaries'), 0); assert.equal(bal('pf_due'), 0); sound();
});

test('leave: balance, clash, approval marks attendance, unpaid leave cuts pay', () => {
  const { go, person } = company();
  const mgr = person('Employee', 'Manager'), emp = person('Employee', 'Worker'), other = person('Employee', 'Other');
  const m = go('staff.save', { name: 'Manager', joined: '2026-01-01', user_id: mgr.id }).id, e = go('staff.save', { name: 'Worker', joined: '2026-01-01', user_id: emp.id, manager_id: m, basic: 30000 * R }).id;
  const types = go('lists').leave_types, casual = types[0].id, unpaid = types[3].id;
  const a = emp('leave.ask', { type_id: casual, from_date: '2026-06-19', to_date: '2026-06-22' }); assert.equal(a.days, 6, 'Sunday is off');
  throws(() => emp('leave.ask', { type_id: casual, from_date: '2026-06-22' }), /already leave/); throws(() => emp('leave.decide', { id: a.id, to: 'approved' }), /manager or HR/); throws(() => other('leave.decide', { id: a.id, to: 'approved' }), /manager or HR/);
  mgr('leave.decide', { id: a.id, to: 'approved' });
  assert.equal(go('attendance.month', { month: '2026-06' }).marks.length, 3); assert.equal(emp('staff.get').balances[0].taken, 6);
  throws(() => emp('leave.ask', { type_id: casual, from_date: '2026-07-01', to_date: '2026-07-20' }), /Only 9 days/);
  const u = emp('leave.ask', { type_id: unpaid, from_date: '2026-05-06', to_date: '2026-05-07' }); go('leave.decide', { id: u.id, to: 'approved' });
  const s = go('payroll.get', { id: go('payroll.start', { month: '2026-05' }).id }).slips[0]; assert.equal(s.lop, 4); assert.equal(s.gross, mulDiv(3000000, 58, 62));
  throws(() => emp('payroll.slip', { id: s.id }), /isn’t ready/); throws(() => other('payroll.slip', { id: s.id }), /doesn't allow/, 403); throws(() => emp('staff.get', { id: m }), /doesn't allow/);
  assert.equal(e, s.employee_id);
});

test('expense claims, projects and hours', () => {
  const { go, person, bal, acc, customer, sound } = company();
  const u = person('Employee', 'Dev'), e = go('staff.save', { name: 'Dev', joined: '2026-01-01', user_id: u.id, basic: 50000 * R, hour_cost: 300 * R }).id, c = customer();
  const p = go('projects.save', { name: 'Site', customer_id: c, rate: 1000 * R }).id, t = go('tasks.save', { project_id: p, title: 'Build', assignee_id: e }).id;
  u('hours.save', { project_id: p, task_id: t, date: '2026-06-10', minutes: 90 }); u('hours.save', { project_id: p, date: '2026-06-11', minutes: 60 });
  throws(() => u('hours.save', { project_id: p, date: '2026-06-11', minutes: 1400 }), /24 hours/); throws(() => u('hours.save', { project_id: p, date: '2026-06-20', minutes: 60 }), /future/);
  throws(() => u('hours.decide', { ids: [1], to: 'approved' }), /doesn't allow/); u('tasks.save', { id: t, status: 'done' }); throws(() => u('tasks.save', { project_id: p, title: 'x' }), /given to you/);
  throws(() => go('projects.invoice', { id: p }), /no approved hours/);
  go('hours.decide', { ids: [1, 2], to: 'approved' });
  const inv = go('projects.invoice', { id: p }); assert.equal(inv.total, 2950 * R); go('sales.post', { id: inv.id });
  assert.equal(go('projects.get', { id: p }).income, 2500 * R); throws(() => go('projects.invoice', { id: p }), /no approved hours/);
  go('sales.cancel', { id: inv.id, reason: 'again' }); assert.equal(go('hours.list', { state: 'approved' }).length, 2);
  const cl = u('claims.save', { title: 'Trip', lines: [{ account_id: acc.Travel, description: 'Bus', amount: 340 * R, project_id: p }] });
  throws(() => u('claims.decide', { id: cl.id, to: 'approved' }), /manager, HR or accounts/); go('claims.decide', { id: cl.id, to: 'approved' }); assert.equal(bal('claims_due'), -340 * R); sound();
  go('claims.pay', { id: cl.id, account_id: acc.cash }); assert.equal(bal('cash'), -340 * R); assert.equal(go('projects.get', { id: p }).spent, 340 * R); sound();
});

test('assets: straight line, reducing balance, sale', () => {
  const { go, bal, acc, sound, supplier } = company();
  const a = go('assets.save', { name: 'Van', bought: '2026-04-10', cost: 120000 * R, salvage: 0, life_months: 60, from: 'bank', account_id: acc.bank }).id, b = go('assets.save', { name: 'Planer', bought: '2026-04-01', cost: 100000 * R, method: 'wdv', wdv_rate: 1200, from: 'bank', account_id: acc.bank }).id;
  go('assets.depreciate', { month: '2026-05' });
  assert.equal(go('assets.get', { id: a }).accumulated, 4000 * R); assert.equal(go('assets.get', { id: b }).accumulated, 1000 * R + 990 * R); sound();
  throws(() => go('assets.depreciate', { month: '2026-05' }), /already booked/);
  go('assets.dispose', { id: a, proceeds: 110000 * R, account_id: acc.bank }); assert.equal(bal('asset_gain'), 6000 * R); assert.equal(bal('fa'), 100000 * R); sound();
  throws(() => go('assets.save', { name: 'Desk', bought: '2026-06-01', cost: 5000 * R, from: 'bill' }), /Post the supplier/);
  go('purchases.save', { type: 'bill', party_id: supplier(), ref: 'f1', lines: [{ account_id: acc.fa, description: 'Desk', qty: Q, rate: 5000 * R, gst: 1800 }], post: true });
  go('assets.save', { name: 'Desk', bought: '2026-06-01', cost: 5000 * R, from: 'bill' }); sound();
  go('assets.save', { name: 'Old press', bought: '2024-04-01', cost: 50000 * R, life_months: 100, from: 'opening', accumulated: 12000 * R, as_of: '2026-04-01' }); sound();
});

test('GST: settling follows the order for credits', () => {
  const { go, bal, customer, supplier, item, sound } = company({}, '2026-07-05T06:00:00.000Z');
  const s = item({ kind: 'service' }), d = '2026-06-10';
  go('purchases.save', { type: 'bill', party_id: supplier({ state: '33' }), ref: '1', date: d, lines: [{ item_id: s, qty: Q, rate: 1000 * R }], post: true }); // IGST input 180
  go('purchases.save', { type: 'bill', party_id: supplier(), ref: '1', date: d, lines: [{ item_id: s, qty: Q, rate: 200 * R }], post: true }); // 18 + 18
  go('sales.save', { type: 'inv', party_id: customer({ state: '29' }), date: d, lines: [{ item_id: s, qty: Q, rate: 500 * R }], post: true }); // IGST 90
  go('sales.save', { type: 'inv', party_id: customer(), date: d, lines: [{ item_id: s, qty: Q, rate: 2000 * R }], post: true }); // 180 + 180
  const g = go('gst.settle', { month: '2026-06' });
  // IGST credit 180 pays IGST 90 and CGST 90; CGST credit 18 leaves CGST 72; SGST credit 18 leaves SGST 162
  assert.equal(g.due.i, 0); assert.equal(g.due.c, 72 * R); assert.equal(g.due.s, 162 * R); assert.equal(bal('gst_due'), -234 * R);
  for (const k of ['gst_in_i', 'gst_in_c', 'gst_out_c', 'gst_out_i']) assert.equal(bal(k), 0);
  throws(() => go('gst.settle', { month: '2026-06' }), /already settled/); sound();
  const r = go('report.gst', { month: '2026-06' }); assert.equal(r.out.taxable, 2500 * R); assert.equal(r.inp.igst, 180 * R); assert.equal(r.b2cs.length, 2);
});

test('company not registered for GST charges none', () => {
  const { go, customer, item, supplier, bal } = company({ gst_registered: false });
  const s = item({ kind: 'service' });
  assert.equal(go('sales.save', { type: 'inv', party_id: customer(), lines: [{ item_id: s, qty: Q, gst: 1800 }], post: true }).total, 100 * R);
  go('purchases.save', { type: 'bill', party_id: supplier(), ref: '1', lines: [{ item_id: s, qty: Q, rate: 100 * R }], post: true });
  assert.equal(bal('gst_in_c'), 0); assert.equal(bal('purchases'), 118 * R);
});

test('counter sale takes money, prices include GST', () => {
  const { go, item, stockUp, bal, acc, person, sound, customer } = company();
  const i = item({ gst: 1800 }); stockUp(i, 5, 60);
  const seller = person('Sales');
  const r = seller('sales.counter', { account_id: acc.cash, mode: 'Cash', tendered: 500 * R, lines: [{ item_id: i, qty: 2 * Q, rate: 118 * R }] });
  assert.equal(r.total, 236 * R); assert.equal(r.change, 264 * R); assert.equal(bal('sales'), -200 * R); assert.equal(bal('cash'), 236 * R); assert.equal(bal('ar'), 0); sound();
  throws(() => seller('sales.counter', { account_id: acc.cash, paid: 0, lines: [{ item_id: i, qty: Q }] }), /pay in full/);
  seller('sales.counter', { account_id: acc.cash, paid: 0, party_id: customer(), lines: [{ item_id: i, qty: Q, rate: 118 * R }] }); assert.equal(bal('ar'), 118 * R);
  throws(() => seller('sales.post', { id: 1 }), /doesn't allow/, 403);
});

test('roles: each person can do only what their role allows', () => {
  const { go, person, customer, item, supplier, role } = company({ po_limit: 1000 * R });
  const c = customer(), i = item({ kind: 'service' }), sup = supplier();
  const sales = person('Sales'), buyer = person('Purchasing'), store = person('Store keeper'), audit = person('Auditor (view only)'), staff = person('Employee');
  const d = sales('sales.save', { type: 'inv', party_id: c, lines: [{ item_id: i, qty: Q }] });
  throws(() => sales('sales.save', { type: 'inv', party_id: c, lines: [{ item_id: i, qty: Q }], post: true }), /doesn't allow/, 403);
  assert.equal(go('sales.list', { type: 'inv' }).count, 1);
  for (const [who, op, args] of [[sales, 'journals.list', {}], [sales, 'payroll.list', {}], [sales, 'purchases.list', { type: 'po' }], [buyer, 'sales.list', { type: 'inv' }], [audit, 'sales.save', { type: 'inv' }], [audit, 'settings.save', { name: 'x' }], [staff, 'parties.list', {}], [staff, 'sales.get', { id: d.id }], [store, 'accounts.list', {}], [staff, 'members.list', {}], [staff, 'backup.export', {}], [sales, 'import.rows', { what: 'items', rows: [{ name: 'x' }] }]]) throws(() => who(op, args), /doesn't allow/, 403);
  assert.equal(staff('search', { q: 'Cust' }).length, 0); assert.ok(audit('sales.get', { id: d.id }));
  assert.equal(sales('sales.get', { id: d.id }).lines[0].cost, undefined, 'cost is hidden from sales staff');
  // approval limit
  const small = buyer('purchases.save', { type: 'po', party_id: sup, lines: [{ item_id: i, qty: Q, rate: 500 * R }] }); assert.equal(buyer('purchases.step', { id: small.id, to: 'submit' }).status, 'approved');
  const big = buyer('purchases.save', { type: 'po', party_id: sup, lines: [{ item_id: i, qty: Q, rate: 5000 * R }] }); assert.equal(buyer('purchases.step', { id: big.id, to: 'submit' }).status, 'pending');
  throws(() => buyer('purchases.step', { id: big.id, to: 'approved' }), /doesn't allow/); assert.equal(go('purchases.step', { id: big.id, to: 'approved' }).status, 'approved');
  // owners
  throws(() => go('members.save', { id: 1, role_id: role.Employee }), /at least one owner/);
  const admin = go('roles.save', { name: 'Admin', perms: { admin: 3 } }).id; go('members.save', { id: staff.id, role_id: admin });
  throws(() => staff('members.save', { id: staff.id, role_id: 1 }), /Only an owner/); throws(() => staff('members.save', { id: 1, active: false }), /Only an owner/);
  go('members.save', { id: staff.id, active: false }); throws(() => staff('session'), /don't have access/, 403);
});

test('segregation: with own approval off, the maker can’t approve', () => {
  const { go, supplier, item, person } = company({ own_approval: false, po_limit: 0 });
  const po = go('purchases.save', { type: 'po', party_id: supplier(), lines: [{ item_id: item(), qty: Q }] });
  assert.equal(go('purchases.step', { id: po.id, to: 'submit' }).status, 'pending'); throws(() => go('purchases.step', { id: po.id, to: 'approved' }), /Someone else/);
  assert.equal(person('Owner', 'Second')('purchases.step', { id: po.id, to: 'approved' }).status, 'approved');
});

test('closed periods, posted entries and history can’t be changed', () => {
  const { go, db, acc, customer, item } = company();
  const s = item({ kind: 'service' }), c = customer(), inv = go('sales.save', { type: 'inv', party_id: c, date: '2026-05-20', lines: [{ item_id: s, qty: Q }], post: true });
  go('settings.save', { lock_date: '2026-05-31' });
  throws(() => go('journals.post', { date: '2026-05-31', narration: 'x', lines: [{ account_id: acc.Rent, debit: 1 }, { account_id: acc.bank, credit: 1 }] }), /closed up to/);
  throws(() => go('sales.save', { type: 'inv', party_id: c, date: '2026-05-20', lines: [{ item_id: s, qty: Q }], post: true }), /closed up to/);
  go('sales.cancel', { id: inv.id, reason: 'late' }); // allowed: the reversal lands in the open period
  assert.equal(go('journals.list', { from: '2026-06-01' }).length, 1); assert.equal(go('report.profit', { from: '2026-05-01', to: '2026-05-31' }).net, 100 * R);
  for (const q of ['UPDATE journal_lines SET debit = 5', 'DELETE FROM journal_lines', 'DELETE FROM journals', 'DELETE FROM audit', "UPDATE audit SET summary = 'x'"]) assert.throws(() => db.run(q), /can not be/);
  throws(() => go('journals.post', { narration: 'x', lines: [{ account_id: acc.ar, debit: 5 }, { account_id: acc.bank, credit: 5 }] }), /kept by the system/);
  throws(() => go('journals.post', { narration: 'x', lines: [{ account_id: acc.Rent, debit: 5 }, { account_id: acc.bank, credit: 6 }] }), /have to be equal/);
});

test('the same request sent twice is done once; stale edits are refused', () => {
  const { go, customer, item } = company();
  const c = customer(), s = item({ kind: 'service' }), args = { rid: 'abc', type: 'inv', party_id: c, lines: [{ item_id: s, qty: Q }], post: true };
  const a = go('sales.save', args), b = go('sales.save', args); assert.deepEqual(a, b); assert.equal(go('sales.list', { type: 'inv' }).count, 1);
  const d = go('sales.save', { ...args, rid: 'x', post: false }), edit = { type: 'inv', id: d.id, version: 1, party_id: c, lines: [{ item_id: s, qty: 2 * Q }] };
  go('sales.save', edit); throws(() => go('sales.save', edit), /Someone else changed/, 409);
  throws(() => go('sales.save', { ...edit, id: a.id, version: undefined }), /can’t be edited/);
  assert.equal(go('sales.cancel', { id: d.id }).deleted, true);
});

test('credit limit, advances and unmatching', () => {
  const { go, customer, item, acc, bal, sound } = company();
  const c = customer({ credit_limit: 150 * R }), s = item({ kind: 'service' }), mk = (o) => go('sales.save', { type: 'inv', party_id: c, lines: [{ item_id: s, qty: Q }], post: true, ...o });
  const a = mk(); assert.throws(() => mk(), (e) => e.confirm === 'over_limit'); mk({ over_limit: true });
  go('settings.save', { block_credit: true }); assert.throws(() => mk({ over_limit: true }), (e) => !e.confirm && /credit limit/.test(e.message));
  const p = go('payments.save', { side: 'customer', party_id: c, account_id: acc.cash, amount: 300 * R, auto: true }); assert.equal(p.unmatched, 64 * R); assert.equal(bal('ar'), -64 * R);
  const refund = go('payments.save', { side: 'customer', dir: 'out', party_id: c, account_id: acc.cash, amount: 64 * R, matches: [{ kind: 'pay', id: p.id, amount: 64 * R }] }); assert.equal(refund.unmatched, 0); assert.equal(bal('ar'), 0); sound();
  const m = go('sales.get', { id: a.id }).matches[0]; go('payments.unmatch', { id: m.id }); assert.equal(go('sales.get', { id: a.id }).state, 'unpaid'); sound();
  throws(() => go('payments.save', { side: 'customer', party_id: c, account_id: acc.cash, amount: 10 * R, matches: [{ id: a.id, amount: 11 * R }] }), /more than/);
  throws(() => go('payments.save', { side: 'customer', party_id: customer(), account_id: acc.cash, amount: 10 * R, matches: [{ id: a.id, amount: 5 * R }] }), /different people/);
});

test('reports agree with each other', () => {
  const { go, customer, supplier, item, stockUp, acc } = company();
  const i = item(), c = customer(), s = supplier(); stockUp(i, 50, 60);
  go('accounts.opening', { date: '2026-04-01', lines: [{ account_id: acc.bank, debit: 100000 * R }] });
  go('sales.save', { type: 'inv', party_id: c, date: '2026-05-02', lines: [{ item_id: i, qty: 5 * Q }], post: true }); go('sales.save', { type: 'inv', party_id: c, lines: [{ item_id: i, qty: 2 * Q }], post: true });
  go('purchases.save', { type: 'bill', party_id: s, ref: '4', lines: [{ item_id: i, qty: 9 * Q }], post: true }); go('money.entry', { type: 'spend', account_id: acc.bank, narration: 'Rent', lines: [{ account_id: acc.Rent, amount: 1180 * R, gst: 1800 }] });
  const t = go('report.trial'), p = go('report.profit'), b = go('report.balance'); assert.equal(t.debit, t.credit); assert.equal(b.total_assets, b.total_liabilities + b.total_equity);
  assert.equal(p.sales, 700 * R); assert.equal(p.direct, 420 * R); assert.equal(p.overheads, 1000 * R); assert.equal(p.net, -720 * R);
  const cash = go('report.cash'); assert.equal(cash.close, 98820 * R); assert.equal(go('report.ageing', { side: 'customer' }).totals.total, 826 * R); assert.equal(go('report.statement', { party_id: c }).close, 826 * R);
  const tr = go('report.trade', { side: 'sales', by: 'month' }); assert.deepEqual(tr.rows.map((r) => [r.name, r.taxable, r.cost]), [['2026-05', 500 * R, 300 * R], ['2026-06', 200 * R, 120 * R]]);
  assert.equal(go('report.stock').value, go('accounts.list').find((a) => a.role === 'inventory').balance); assert.equal(go('report.ledger', { account_id: acc.bank }).close, 98820 * R);
  const next = go('report.balance', { to: '2027-05-01' }); assert.equal(next.equity.find((x) => /earlier/.test(x.name)).amount, -720 * R); assert.equal(next.total_assets, next.total_liabilities + next.total_equity);
});

test('bank matching and statement suggestions', () => {
  const { go, acc } = company();
  for (const [d, a] of [['2026-06-01', 500], ['2026-06-03', 700], ['2026-06-04', 500]]) go('money.entry', { type: 'spend', account_id: acc.bank, date: d, narration: 'x', lines: [{ account_id: acc.Rent, amount: a * R }] });
  const s = go('bank.suggest', { account_id: acc.bank, rows: [{ date: '2026-06-05', amount: -500 * R }, { date: '2026-06-02', amount: -500 * R }, { date: '2026-06-04', amount: -999 * R }] });
  assert.equal(s[0].match.date, '2026-06-04'); assert.equal(s[1].match.date, '2026-06-01'); assert.equal(s[2].match, null);
  go('bank.match', { ids: [s[0].match.id, s[1].match.id], cleared: true, date: '2026-06-05' });
  const b = go('bank.lines', { account_id: acc.bank, date: '2026-06-10' }); assert.equal(b.book, -1700 * R); assert.equal(b.cleared, -1000 * R);
  const j = go('journals.list')[0]; throws(() => go('journals.reverse', { id: j.id }), /matched to a bank/);
});

test('bringing in a list is all or nothing', () => {
  const { go } = company();
  throws(() => go('import.rows', { what: 'items', rows: [{ name: 'A', sku: 'a' }, { name: '', sku: 'b' }] }), /1 row needs fixing/); assert.equal(go('items.list').length, 0);
  assert.deepEqual(go('import.rows', { what: 'items', rows: [{ name: 'A', sku: 'a', category: 'New' }, { name: 'B', sku: 'b', category: 'New' }] }), { added: 2, changed: 0 });
  assert.deepEqual(go('import.rows', { what: 'items', rows: [{ name: 'A2', sku: 'a' }] }), { added: 0, changed: 1 }); assert.equal(go('items.list', { q: 'A2' })[0].category, 'New');
  go('import.rows', { what: 'customers', rows: [{ name: 'C', gstin: '27AAPFU0939F1ZV' }] }); assert.equal(go('parties.list')[0].state, '27');
});
