// Thousands of random actions, valid and not. After each batch the books must still agree with every ledger.
import test from 'node:test';
import assert from 'node:assert/strict';
import { company, R, Q } from './helpers.mjs';

for (const seed of [11, 222, 3333, 44444]) test(`random trading, seed ${seed}`, () => {
  let s = seed;
  const rnd = (n) => (s = (s * 48271) % 2147483647) % n, pick = (a) => a[rnd(a.length)];
  const { go, sound, customer, supplier, item, acc, bal } = company({ po_limit: 1e12, round_total: seed % 2 === 0 });
  const cs = [customer(), customer({ state: '29' })], ss = [supplier(), supplier({ state: '33' })], goods = [0, 500, 1800].map((g) => item({ gst: g, sale_price: 1 + rnd(99999), buy_price: 1 + rnd(60000) })), svc = item({ kind: 'service' }), wh = [1, go('warehouses.save', { code: 'x', name: 'x' }).id], made = item();
  const bom = go('boms.save', { item_id: made, qty: 3 * Q, labour: 1001, lines: [{ item_id: goods[0], qty: 1700 }, { item_id: goods[1], qty: 333 }] }).id;
  const qty = () => 1 + rnd(9000), any = (type, st) => { const mod = ['quote', 'so', 'dn', 'inv', 'cn'].includes(type) ? 'sales' : 'purchases', r = go(`${mod}.list`, { type, limit: 500 }).rows.filter((x) => !st || x.status === st); return r.length ? pick(r).id : 0; };
  const lines = (n) => Array.from({ length: 1 + rnd(3) }, () => ({ item_id: pick([...goods, n]), qty: qty(), disc: rnd(3) ? 0 : rnd(3000), rate: 1 + rnd(90000) }));
  const chain = (mod, type, from, st) => { const p = go(`${mod}.prefill`, { type, source_id: any(from, st) }); p.lines = p.lines.filter(() => rnd(5)).map((l) => ({ ...l, qty: rnd(2) ? l.qty : 1 + rnd(l.qty) })); return go(`${mod}.save`, { ...p, ref: `r${rnd(1e9)}`, post: true, restock: !!rnd(3), over_limit: true, warehouse_id: rnd(4) ? p.warehouse_id : pick(wh) }); };
  const acts = [
    () => go('purchases.step', { id: go('purchases.save', { type: 'po', party_id: pick(ss), lines: lines(svc), itc: !!rnd(4), inclusive: !rnd(4), warehouse_id: pick(wh) }).id, to: 'submit' }), () => chain('purchases', 'grn', 'po', 'approved'), () => chain('purchases', 'bill', 'grn', 'posted'), () => chain('purchases', 'bill', 'po', 'approved'), () => chain('purchases', 'dbn', 'bill', 'posted'),
    () => go('purchases.save', { type: 'bill', party_id: pick(ss), ref: `d${rnd(1e9)}`, lines: lines(svc), post: true, round_off: rnd(99) - 49, warehouse_id: pick(wh) }),
    () => go('sales.step', { id: go('sales.save', { type: 'so', party_id: pick(cs), lines: lines(svc), inclusive: !rnd(4), warehouse_id: pick(wh) }).id, to: 'confirmed' }), () => chain('sales', 'dn', 'so', 'confirmed'), () => chain('sales', 'inv', 'dn', 'posted'), () => chain('sales', 'inv', 'so', 'confirmed'), () => chain('sales', 'cn', 'inv', 'posted'),
    () => go('sales.save', { type: 'inv', party_id: pick(cs), lines: lines(svc), post: true, warehouse_id: pick(wh) }), () => go('sales.counter', { account_id: acc.cash, lines: lines(svc), warehouse_id: pick(wh) }),
    () => go('sales.cancel', { id: any(pick(['dn', 'inv', 'cn'])), reason: 'x' }), () => go('purchases.cancel', { id: any(pick(['grn', 'bill', 'dbn'])), reason: 'x' }),
    () => go('payments.save', { side: 'customer', party_id: pick(cs), account_id: acc.bank, amount: 1 + rnd(900000), tds: rnd(3) ? 0 : rnd(5000), auto: !!rnd(3) }), () => go('payments.save', { side: 'supplier', party_id: pick(ss), account_id: acc.bank, amount: 1 + rnd(900000), auto: !!rnd(3) }),
    () => go('payments.cancel', { id: pick(go('payments.list')).id, reason: 'x' }),
    () => { const side = pick(['customer', 'supplier']), o = go('payments.open', { side, party_id: pick(side === 'customer' ? cs : ss) }), d = pick(o.debits), c = pick(o.credits); go('payments.match', { side, dr_kind: d.kind, dr_id: d.id, cr_kind: c.kind, cr_id: c.id, amount: 1 + rnd(Math.min(d.open, c.open)) }); },
    () => go('stock.entry', { type: pick(['adjust', 'count', 'transfer']), warehouse_id: wh[0], to_warehouse_id: wh[1], reason: 'r', lines: [{ item_id: pick(goods), qty: rnd(5000) - 1500, counted: rnd(9000) }] }), () => go('stock.cancel', { id: pick(go('stock.entries')).id, reason: 'x' }),
    () => go('work.issue', { id: go('work.save', { bom_id: bom, qty: qty(), warehouse_id: pick(wh) }).id }), () => { const w = pick(go('work.list', { state: 'started' })); go('work.finish', { id: w.id, qty: rnd(2) ? undefined : 1 + rnd(w.qty - w.done) }); }, () => go('work.cancel', { id: pick(go('work.list', { state: 'open' })).id }),
  ];
  let ok = 0, refused = 0;
  for (let n = 0; n < 1500; n++) {
    try { pick(acts)(); ok++; } catch (e) { if (!e.status || e.status >= 500) { if (e instanceof TypeError && /undefined/.test(e.message) && !/src\/core/.test(e.stack.split('\n')[1])) { refused++; continue; } throw e; } refused++; }
    if (n % 100 === 99) sound();
  }
  sound();
  assert.ok(ok > 400, `only ${ok} worked`);
  const b = go('report.balance'); assert.equal(b.total_assets, b.total_liabilities + b.total_equity);
  // Undo every posted paper, newest first where needed: tax, sales and balances must come back to nothing.
  for (const p of go('payments.list', { limit: 5000 })) if (p.status === 'posted') go('payments.cancel', { id: p.id, reason: 'undo' });
  // Goods that came back may have been sold again, so put enough in the stores for the undo to take them out.
  for (const w of wh) go('stock.entry', { type: 'adjust', warehouse_id: w, reason: 'undo', lines: [...goods, made].map((i) => ({ item_id: i, qty: 5000 * Q, rate: 100 })) });
  for (const type of ['cn', 'inv', 'dn']) for (const d of go('sales.list', { type, limit: 5000 }).rows) if (d.status === 'posted') go('sales.cancel', { id: d.id, reason: 'undo' });
  sound();
  for (const a of ['ar', 'sales', 'services', 'returns', 'gst_out_c', 'gst_out_s', 'gst_out_i', 'bank', 'cash', 'tds_in']) assert.equal(bal(a), 0, a);
});
