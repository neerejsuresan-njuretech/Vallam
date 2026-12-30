// E-invoices, e-way bills, GST returns and GSTR-2B, income tax on pay, PDFs, bulk actions, and books from the first version.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync, inflateSync } from 'node:zlib';
import { company, throws, R, Q, NOW } from './helpers.mjs';
import { openDb } from '../src/server/node-db.js';
import { openCompany, restoreCompany, run } from '../src/core/index.js';
import { yearTax, BASE } from '../src/core/tax-rules.js';

const HERE = { gst_registered: 1, gstin: '32AAAAA0000A1ZB', address: '12 Ferry Road\nMattancherry', city: 'Kochi', pin: '682002', phone: '0484 200 0000', einv_on: 1 };
const JULY = '2026-07-08T06:00:00.000Z';
/** A shop with one invoice of each kind in June 2026. */
function june() {
  const c = company(), { go } = c; go('settings.save', HERE);
  const a = { address: '4 Beach Road', city: 'Kannur', pin: '670001' };
  const near = c.customer({ name: 'Near Co', gstin: '32JJJJJ8888J1ZN', ...a }), far = c.customer({ name: 'Far Co', gstin: '33KKKKK9999K1Z6', state: '33', address: '9 Mount Road', city: 'Chennai', pin: '600002' });
  const walk = c.customer({ name: 'Walk in' }), farWalk = c.customer({ name: 'Bengaluru buyer', state: '29', address: '1 MG Road', city: 'Bengaluru', pin: '560001' }), out = c.customer({ name: 'Harbour GmbH', gst_kind: 'overseas', country: 'DE', address: 'Hafenstr. 3', city: 'Hamburg' });
  const chair = c.item({ name: 'Chair', hsn: '9401', gst: 1800, unit: 'NOS' }), rice = c.item({ name: 'Rice', hsn: '1006', gst: 0, unit: 'KGS' }), work = c.item({ name: 'Fitting', kind: 'service', hsn: '9987', gst: 1800 });
  c.stockUp(chair, 1000, 60); c.stockUp(rice, 1000, 10);
  const sell = (party_id, date, lines, o = {}) => { const { id } = go('sales.save', { type: 'inv', party_id, date, lines: lines.map(([item_id, qty, rate]) => ({ item_id, qty: qty * Q, rate: rate * R })), ...o }); go('sales.post', { id }); return id; };
  const ids = { near: sell(near, '2026-06-02', [[chair, 10, 1000], [work, 1, 500]]), far: sell(far, '2026-06-03', [[chair, 100, 1000]]), walk: sell(walk, '2026-06-04', [[chair, 1, 1000], [rice, 10, 50]]), farBig: sell(farWalk, '2026-06-05', [[chair, 200, 1000]]), farSmall: sell(farWalk, '2026-06-06', [[chair, 1, 1000]]), out: sell(out, '2026-06-07', [[chair, 5, 2000]], { lut: 1, export: { port: 'INCOK1', bill: '1234567', date: '2026-06-08' } }) };
  const cn = go('sales.save', { ...go('sales.prefill', { type: 'cn', source_id: ids.near }), date: '2026-06-13', lines: [{ item_id: chair, qty: 2 * Q, rate: 1000 * R }] }); go('sales.post', { id: cn.id }); ids.cn = cn.id;
  return { ...c, ids, near, far, chair, sell };
}

test('GSTR-1 puts every kind of sale in its own table, and the tables add up to the books', () => {
  const { go, ids, sound } = june(), r = go('returns.get', { kind: 'gstr1', period: '2026-06' }, JULY), j = r.json;
  assert.deepEqual(r.errors, []); assert.equal(j.gstin, HERE.gstin); assert.equal(j.fp, '062026'); assert.equal(r.due, '2026-07-11'); assert.equal(r.name, 'GSTR1_32AAAAA0000A1ZB_062026.json');
  assert.deepEqual(j.b2b.map((x) => [x.ctin, x.inv.length]), [['32JJJJJ8888J1ZN', 1], ['33KKKKK9999K1Z6', 1]]);
  assert.deepEqual(j.b2b[0].inv[0], { inum: go('sales.get', { id: ids.near }).no, idt: '02-06-2026', val: 12390, pos: '32', rchrg: 'N', inv_typ: 'R', itms: [{ num: 1, itm_det: { rt: 18, txval: 10500, camt: 945, samt: 945, csamt: 0 } }] });
  assert.equal(j.b2b[1].inv[0].itms[0].itm_det.iamt, 18000);
  assert.deepEqual(j.b2cl.map((x) => [x.pos, x.inv[0].val]), [['29', 236000]], 'above ₹1 lakh to another state is listed by itself');
  assert.deepEqual(j.b2cs, [{ sply_ty: 'INTRA', typ: 'OE', pos: '32', rt: 18, txval: 1000, camt: 90, samt: 90, csamt: 0 }, { sply_ty: 'INTER', typ: 'OE', pos: '29', rt: 18, txval: 1000, iamt: 180, csamt: 0 }]);
  assert.deepEqual(j.nil.inv, [{ sply_ty: 'INTRAB2C', nil_amt: 500, expt_amt: 0, ngsup_amt: 0 }]);
  assert.equal(j.exp[0].exp_typ, 'WOPAY'); assert.deepEqual([j.exp[0].inv[0].sbpcode, j.exp[0].inv[0].sbnum, j.exp[0].inv[0].sbdt, j.exp[0].inv[0].itms[0].txval, j.exp[0].inv[0].itms[0].iamt], ['INCOK1', '1234567', '08-06-2026', 10000, 0]);
  assert.equal(j.cdnr[0].nt[0].val, 2360); assert.equal(j.cdnr[0].nt[0].ntty, 'C');
  const h = [...j.hsn.hsn_b2b, ...j.hsn.hsn_b2c], tax = (l, k) => Math.round(l.reduce((t, x) => t + (x[k] || 0), 0) * 100);
  assert.deepEqual(h.find((x) => x.hsn_sc === '9987').uqc, 'NA'); assert.equal(h.find((x) => x.hsn_sc === '1006').txval, 500);
  const books = go('report.gst', { month: '2026-06' }, JULY); assert.ok(books);
  const led = (role) => -go('accounts.list', { date: '2026-06-30' }).find((a) => a.role === role).balance; for (const [k, role] of [['iamt', 'gst_out_i'], ['camt', 'gst_out_c'], ['samt', 'gst_out_s']]) assert.equal(tax(h, k), Math.abs(led(role)), role);
  assert.deepEqual(j.doc_issue.doc_det.map((x) => [x.doc_num, x.docs[0].totnum, x.docs[0].cancel, x.docs[0].net_issue]), [[1, 6, 0, 6], [5, 1, 0, 1]]);
  assert.doesNotMatch(JSON.stringify(j), /undefined|null|NaN/); sound();
});
test('GSTR-3B: tax, credit, what is left to pay, and closing the month once it is filed', () => {
  const c = june(), { go } = c, sup = c.supplier({ name: 'Mill', gstin: '32FFFFF5555F1Z8' });
  const b = go('purchases.save', { type: 'bill', party_id: sup, date: '2026-06-12', ref: 'M-0042', lines: [{ item_id: c.chair, qty: 10 * Q, rate: 600 * R }] }); go('purchases.post', { id: b.id });
  let r = go('returns.get', { kind: 'gstr3b', period: '2026-06' }, JULY), s = r.json.sup_details;
  assert.deepEqual(s.osup_det, { txval: 310500, iamt: 54180, camt: 855, samt: 855, csamt: 0 }); assert.equal(s.osup_zero.txval, 10000); assert.equal(s.osup_nil_exmp.txval, 500);
  assert.deepEqual(r.json.inter_sup.unreg_details, [{ pos: '29', txval: 201000, iamt: 36180 }]);
  assert.deepEqual(r.json.itc_elg.itc_net, { iamt: 0, camt: 540, samt: 540, csamt: 0 }); assert.deepEqual(r.pay.cash, { i: 5418000, c: 31500, s: 31500 }); assert.ok(r.warn.some((w) => /GSTR-2B/.test(w)));
  go('returns.extra', { period: '2026-06', rcm: 1000 * R, rcm_c: 25 * R, rcm_s: 25 * R, fee_c: 50 * R }, JULY); r = go('returns.get', { kind: 'gstr3b', period: '2026-06' }, JULY); assert.equal(r.pay.cash.c, 31500 - 2500 + 2500 + 5000, 'reverse charge is paid in cash and comes back as credit');
  throws(() => go('returns.file', { kind: 'gstr3b', period: '2026-06', arn: 'x' }, JULY), /ARN/); throws(() => go('returns.file', { kind: 'gstr3b', period: '2026-07', arn: 'AA320726000001A' }, JULY), /over/);
  go('returns.file', { kind: 'gstr3b', period: '2026-06', arn: 'AA3207260000011', filed_on: '2026-07-08', lock: 1 }, JULY);
  const row = go('returns.list', {}, JULY).rows.find((x) => x.kind === 'gstr3b' && x.period === '2026-06'); assert.equal(row.status, 'filed');
  throws(() => c.sell(c.near, '2026-06-29', [[c.chair, 1, 1000]]), /closed/i); throws(() => go('returns.extra', { period: '2026-06', rcm: 0 }, JULY), /already filed/);
  assert.equal(go('returns.list', {}, '2026-07-25T06:00:00.000Z').rows.find((x) => x.kind === 'gstr1' && x.period === '2026-06').status, 'late');
});
test('filing by the quarter covers three months', () => {
  const c = june(); c.go('settings.save', { gst_quarterly: 1 }); c.sell(c.near, '2026-05-10', [[c.chair, 1, 1000]]);
  const r = c.go('returns.get', { kind: 'gstr1', period: '2026-06' }, JULY); assert.equal(r.from, '2026-04-01'); assert.equal(r.due, '2026-07-13'); assert.equal(r.json.b2b[0].inv.length, 2); throws(() => c.go('returns.get', { kind: 'gstr1', period: '2026-05' }, JULY), /quarter/);
});
test('GSTR-2B: finds the bills, shows what is missing on either side, and keeps matches made by hand', () => {
  const c = june(), { go } = c, sup = c.supplier({ name: 'Mill', gstin: '32FFFFF5555F1Z8' }), bill = (ref, date, qty) => { const b = go('purchases.save', { type: 'bill', party_id: sup, date, ref, lines: [{ item_id: c.chair, qty: qty * Q, rate: 100 * R }] }); go('purchases.post', { id: b.id }); return b.id; };
  const one = bill('MILL/0042', '2026-06-10', 10), two = bill('77', '2026-06-11', 20), three = bill('88', '2026-06-12', 30);
  const inv = (inum, dt, txval, o = {}) => ({ inum, dt, typ: 'R', val: txval * 1.18, pos: '32', rev: 'N', itcavl: 'Y', rsn: '', txval, igst: 0, cgst: txval * 0.09, sgst: txval * 0.09, cess: 0, ...o });
  const file = { data: { gstin: HERE.gstin, rtnprd: '062026', docdata: { b2b: [{ ctin: '32FFFFF5555F1Z8', trdnm: 'MILL', inv: [inv('mill-42', '10-06-2026', 1000), inv('T-77', '11-06-2026', 2000), inv('999', '14-06-2026', 500)] }, { ctin: '32JJJJJ8888J1ZN', trdnm: 'NEAR', inv: [inv('5', '15-06-2026', 700, { itcavl: 'N', rsn: 'C' })] }] } } };
  throws(() => go('match.import', { data: { data: { ...file.data, gstin: '33KKKKK9999K1Z6' } } }, JULY), /not for your GSTIN/); throws(() => go('match.import', { data: 'zip' }, JULY), /JSON/);
  go('match.import', { data: JSON.stringify(file) }, JULY);
  let l = go('match.list', { period: '2026-06' }, JULY); const by = () => Object.fromEntries(l.rows.map((r) => [r.no || r.ref, r]));
  assert.equal(by()['mill-42'].doc_id, one, 'signs and leading zeros don’t matter'); assert.equal(by()['T-77'].doc_id, two, 'same day and amount'); assert.ok(!by()['999'].doc_id); assert.ok(l.rows.some((r) => !r.gid && r.doc_id === three), 'a bill the supplier hasn’t reported');
  go('match.link', { id: by()['999'].gid, doc_id: three }, JULY); go('match.import', { data: file }, JULY); l = go('match.list', { period: '2026-06' }, JULY); assert.equal(by()['999'].doc_id, three, 'kept when the file is brought in again');
  go('returns.extra', { period: '2026-06', itc_from: '2b' }, JULY); assert.equal(go('returns.get', { kind: 'gstr3b', period: '2026-06' }, JULY).json.itc_elg.itc_net.camt, 315, 'credit marked as not available stays out');
});
test('e-invoice: the file, what is missing, the portal’s answer, and what it then stops', () => {
  const c = june(), { go, ids } = c, all = go('einvoice.list', {}); assert.deepEqual(all.rows.map((r) => r.id).sort((a, b) => a - b), [ids.near, ids.far, ids.out, ids.cn].sort((a, b) => a - b), 'only registered buyers and exports');
  const f = go('einvoice.file', { ids: all.rows.map((r) => r.id) }); assert.deepEqual(f.errors, []); assert.equal(f.data.length, 4);
  const x = f.data.find((d) => d.BuyerDtls.Gstin === '32JJJJJ8888J1ZN' && d.DocDtls.Typ === 'INV'); assert.equal(x.Version, '1.1'); assert.deepEqual(x.DocDtls, { Typ: 'INV', No: go('sales.get', { id: ids.near }).no, Dt: '02/06/2026' }); assert.equal(x.ItemList[1].IsServc, 'Y');
  for (const d of f.data) { const s = (k) => Math.round(d.ItemList.reduce((t, i) => t + i[k], 0) * 100) / 100; assert.equal(s('AssAmt'), d.ValDtls.AssVal); assert.equal(Math.round((s('TotItemVal') + d.ValDtls.RndOffAmt) * 100), Math.round(d.ValDtls.TotInvVal * 100)); for (const i of d.ItemList) assert.ok(Math.abs(i.TotAmt - i.Discount - i.AssAmt) < 0.005 && Math.abs(i.Qty * i.UnitPrice - i.TotAmt) < 0.02); }
  const e = f.data.find((d) => d.TranDtls.SupTyp === 'EXPWOP'); assert.deepEqual([e.BuyerDtls.Gstin, e.BuyerDtls.Pos, e.BuyerDtls.Pin, e.ExpDtls.CntCode, e.ExpDtls.Port], ['URP', '96', 999999, 'DE', 'INCOK1']);
  assert.equal(f.data.find((d) => d.DocDtls.Typ === 'CRN').RefDtls.PrecDocDtls[0].InvNo, x.DocDtls.No);
  const irn = 'ab'.repeat(32), b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), qr = (d, more) => `${b64({ alg: 'RS256' })}.${b64({ data: JSON.stringify({ SellerGstin: HERE.gstin, DocNo: d.DocDtls.No, DocTyp: d.DocDtls.Typ, TotInvVal: d.ValDtls.TotInvVal, Irn: irn, ...more }), iss: 'NIC' })}.sig`;
  const got = go('einvoice.receive', { data: [{ Status: '1', Data: { AckNo: 112610000000001, AckDt: '2026-06-15 11:00:00', Irn: irn, SignedQRCode: qr(x) } }, { AckNo: 2, AckDt: '2026-06-15 11:00:00', Irn: 'cd'.repeat(32), SignedQRCode: qr(e, { TotInvVal: 5 }) }, { AckNo: 3, Irn: 'ef'.repeat(32), SignedQRCode: qr(e, { SellerGstin: '33KKKKK9999K1Z6' }) }] });
  assert.deepEqual(got.done, [x.DocDtls.No]); assert.equal(got.skipped.length, 2);
  const d = go('sales.get', { id: ids.near }); assert.equal(d.einvoice.irn, irn); throws(() => go('sales.cancel', { id: ids.near, reason: 'x' }), /e-invoice/i);
  assert.equal(go('einvoice.file', { ids: [ids.near] }).errors[0].problems[0], 'It already has an e-invoice.'); throws(() => go('einvoice.record', { id: ids.near, irn: 'cd'.repeat(32) }), /different/);
  go('einvoice.cancel', { id: ids.near, reason: 'Wrong item' }); assert.match(go('einvoice.file', { ids: [ids.near] }).errors[0].problems[0], /cancelled/);
  go('parties.save', { id: c.far, pin: '', city: '' }); go('einvoice.reset', { id: ids.far }); assert.equal(go('einvoice.file', { ids: [ids.far] }).errors[0].problems.length, 2);
});
test('e-way bill: who needs one, how it travels, the file and how long it lasts', () => {
  const c = june(), { go, ids } = c, l = go('eway.list', {}); assert.deepEqual(l.rows.map((r) => r.id).sort((a, b) => a - b), [ids.far, ids.farBig], 'goods above ₹50,000'); assert.match(l.rows[0].problems.join(), /vehicle/);
  throws(() => go('sales.transport', { id: ids.far, transport: { vehicle: 'KL' } }), /vehicle/i); go('sales.transport', { id: ids.far, transport: { vehicle: 'kl 07 ab 1234', km: 700 } });
  const f = go('eway.file', { ids: [ids.far, ids.farBig] }), b = f.data.billLists[0]; assert.equal(f.data.version, '1.0.0621'); assert.equal(f.errors.length, 1); assert.deepEqual([b.docNo, b.fromPincode, b.toPincode, b.vehicleNo, b.transDistance, b.itemList[0].igstRate, b.totInvValue, b.toStateCode, b.subSupplyType], [go('sales.get', { id: ids.far }).no, 682002, 600002, 'KL07AB1234', 700, 18, 118000, 33, 1]);
  throws(() => go('eway.record', { id: ids.far, no: '123' }), /12 digits/); go('eway.record', { id: ids.far, no: '3210 0000 0001', date: '2026-06-15' }); const e = go('sales.get', { id: ids.far }).eway; assert.equal(e.no, '321000000001'); assert.equal(e.valid_to, '2026-06-19', 'a day for each 200 km');
  throws(() => go('eway.record', { id: ids.farBig, no: '321000000001' }), /already recorded/); throws(() => go('sales.cancel', { id: ids.far, reason: 'x' }), /e-way/i); go('eway.cancel', { id: ids.far }); go('sales.cancel', { id: ids.far, reason: 'x' }); c.sound();
});
test('income tax: the steps, the rebate and its relief, surcharge, and the older regime', () => {
  const L = 1e7, t = (r, i, a) => yearTax(BASE, r, i, a).total;
  for (const [i, want] of [[12, 0], [12.1, 10400 * R], [12.25, 26000 * R], [16, 124800 * R], [24, 312000 * R], [50, 1123200 * R]]) assert.equal(t('new', Math.round(i * L)), want, `${i} lakh, new`);
  for (const [i, a, want] of [[5, '', 0], [6, '', 33800 * R], [10, '', 117000 * R], [15, '', 273000 * R], [10, '60', 114400 * R], [10, '80', 104000 * R]]) assert.equal(t('old', i * L, a), want, `${i} lakh, old ${a}`);
  let last = t('new', 39.5 * L); for (let i = 40; i < 520; i += 0.5) { const x = t('new', i * L); assert.ok(x >= last && x - last <= 0.5 * L * 1.05, `never more tax than extra income near ${i} lakh`); last = x; }
});
test('income tax comes out of pay a little each month and ends at the year’s tax', () => {
  const c = company(), { go } = c, e = go('staff.save', { name: 'Meera', joined: '2025-01-01', basic: 80000 * R, hra: 30000 * R, allowance: 20000 * R, tax_auto: 1, pan: 'ABCPM1234F' }).id;
  let y = go('tax.get', { id: e, fy: '2026' }, '2026-04-10T06:00:00.000Z'); assert.equal(y.pay.gross, 15.6 * 1e7); const want = y.due; assert.equal(want, yearTax(BASE, 'new', 15.6 * 1e7 - 75000 * R).total); let taken = 0;
  for (let m = 4; m <= 15; m++) { const month = `${m > 12 ? 2027 : 2026}-${String(((m - 1) % 12) + 1).padStart(2, '0')}`, at = `${month}-28T06:00:00.000Z`, { id } = go('payroll.start', { month }, at), s = go('payroll.get', { id }, at).slips[0]; taken += s.tds; go('payroll.approve', { id }, at); if (m === 9) go('staff.save', { id: e, allowance: 40000 * R }, at); }
  y = go('tax.get', { id: e, fy: '2026' }, '2027-03-31T06:00:00.000Z'); assert.ok(y.due > want, 'a raise is counted from the month it starts'); assert.ok(Math.abs(taken - y.due) <= 100, `${taken} and ${y.due}`); c.sound();
  go('staff.save', { id: e, pan: '' }); assert.ok(go('tax.get', { id: e, fy: '2026' }).due >= y.due, 'no PAN means at least 20%');
  const q = go('tax.quarter', { fy: '2026', q: 4 }, '2027-04-02T06:00:00.000Z'); assert.equal(q.due, '2027-05-31'); assert.equal(q.months[2].pay_by, '2027-04-30');
});
test('tax details: people fill in their own, only pay staff mark them checked', () => {
  const c = company(), { go } = c, asha = c.person('Employee', 'Asha'), hr = c.person('HR', 'Hari'), e = go('staff.save', { name: 'Asha', joined: '2025-01-01', basic: 100000 * R, hra: 40000 * R, user_id: asha.id }).id, o = go('staff.save', { name: 'Other', joined: '2025-01-01', basic: 1000 * R }).id;
  asha('tax.save', { regime: 'old', rent: 480000 * R, metro: 1, c80: 300000 * R, checked: 1, landlord: 'Ravi', landlord_pan: 'ABCPR1234K' }); let t = asha('tax.get'); assert.equal(t.plan.checked, false); assert.equal(t.plan.regime, 'old');
  throws(() => asha('tax.get', { id: o }), /role/, 403); throws(() => asha('tax.list'), /role/, 403); hr('tax.save', { id: e, checked: 1 }); assert.equal(asha('tax.get').plan.checked, true); asha('tax.save', { rent: 0 }); assert.equal(asha('tax.get').plan.checked, false, 'a change needs checking again');
});
test('bulk actions: each one stands alone, mistakes undo only themselves, and roles still count', () => {
  const c = june(), { go } = c, draft = (qty) => go('sales.save', { type: 'inv', party_id: c.near, date: '2026-06-14', lines: [{ item_id: c.chair, qty: qty * Q, rate: 1000 * R }] }).id, a = draft(1), big = draft(99999), b = draft(2);
  const r = go('bulk.run', { op: 'sales.post', rows: [{ id: a }, { id: big }, { id: b }, { id: a }] }).results || []; assert.deepEqual(r.map((x) => !!x.error), [false, true, false, true]); assert.match(r[1].error, /stock/i); assert.equal(go('sales.get', { id: big }).status, 'draft'); assert.equal(go('sales.get', { id: big }).no, null, 'no number is used up'); c.sound();
  throws(() => go('bulk.run', { op: 'backup.export', rows: [{}] }), /many/); throws(() => go('bulk.run', { op: 'sales.post', rows: [] }), /between/); throws(() => c.person('Employee')('bulk.run', { op: 'sales.post', rows: [{ id: b }] }), /role/, 403); throws(() => c.person('Sales')('bulk.run', { op: 'payments.cancel', rows: [{ id: 1 }] }), /role/, 403);
  go('items.reprice', { id: c.chair, field: 'sale_price', from: 'same', pct: 1050, round: 100 }); assert.equal(go('items.get', { id: c.chair }).sale_price % 100, 0);
});
test('PDFs: one paper, many, statements and payslips, in more than one page', () => {
  const c = june(), { go, ids } = c, bytes = (x) => Buffer.from(x.data || x.file || x.pdf, 'base64');
  const pages = (b) => { assert.equal(b.subarray(0, 5).toString(), '%PDF-'); const t = b.toString('latin1'), at = +/startxref\s+(\d+)\s+%%EOF\s*$/.exec(t)[1]; assert.equal(t.slice(at, at + 4), 'xref', 'the table is where it says'); return (t.match(/\/Type\s*\/Page\b/g) || []).length; };
  assert.equal(pages(bytes(go('paper.docs', { ids: [ids.near] }))), 1); assert.equal(pages(bytes(go('paper.docs', { ids: Object.values(ids) }))), 7);
  const long = c.sell(c.near, '2026-06-15', Array.from({ length: 70 }, () => [c.chair, 1, 1000])); assert.ok(pages(bytes(go('paper.docs', { ids: [long] }))) >= 2); assert.equal(pages(bytes(go('paper.statements', { ids: [c.near] }))), 1);
});
test('books made with the first version open in this one, from a file or a backup', () => {
  const owner = { id: 1, name: 'Asha Menon', email: 'asha@example.com' }, at = '2026-12-30T06:00:00.000Z', b = JSON.parse(gunzipSync(readFileSync(new URL('./data/first-version.json.gz', import.meta.url)))), db = openCompany(openDb(':memory:'));
  assert.equal(b.schema, 1); restoreCompany(db, b, owner, at); const go = (o, a = {}) => run(db, owner, o, a, at);
  assert.ok(go('books.check').ok); assert.equal(go('sales.list', { type: 'inv' }).length ?? go('sales.list', { type: 'inv' }).rows.length, b.data.docs.filter((d) => d.type === 'inv').length);
  assert.ok(go('returns.get', { kind: 'gstr1', period: '2026-11' }).json.b2b.length); assert.ok(go('einvoice.list', {}).rows.length); assert.equal(go('mail.list').rows.length, 0); assert.ok(go('tax.list').rows.length); assert.ok(go('home').tiles || go('home'));
});
