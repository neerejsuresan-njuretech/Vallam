// Warehouses, stock corrections, transfers and counts, and manufacturing.
import { op, view } from './engine.js';
import { post, reverse, stockIn, stockOut, unmove, stockDiffLines, onHand, openPeriod } from './post.js';
import { fail, need, str, int, id, optId, bool, date, money, oneOf, mulDiv, rupees, qtyText, sum, pin } from './util.js';

op('warehouses.save', 'stock:3', (ctx, a) => {
  const old = a.id ? ctx.row('warehouses', id(a.id, 'Warehouse'), 'Warehouse') : null;
  const v = { ...old, ...a };
  a = v;
  const r = { code: str(a.code, 'Code', { req: true, max: 12 }).toUpperCase(), name: str(a.name, 'Name', { req: true, max: 80 }), address: str(a.address, 'Address', { max: 300 }), city: str(a.city, 'Town or city', { max: 50 }), pin: pin(a.pin), active: bool(a.active, true) };
  if (old && !r.active) {
    need(!ctx.val('SELECT count(*) FROM stock WHERE warehouse_id = ? AND qty > 0', [old.id]), 'There is still stock there. Move it first.');
    need(ctx.val('SELECT count(*) FROM warehouses WHERE active = 1') > 1, 'Keep at least one warehouse.');
  }
  if (old) ctx.update('warehouses', old.id, r);
  const n = old?.id || ctx.insert('warehouses', r);
  ctx.log('warehouses.save', 'warehouse', n, `Warehouse ${r.name} saved`);
  return { id: n };
});
view('warehouses.list', 'stock:1', (ctx) => ctx.all('SELECT w.*, coalesce(sum(s.value), 0) AS value, count(CASE WHEN s.qty > 0 THEN 1 END) AS items FROM warehouses w LEFT JOIN stock s ON s.warehouse_id = w.id GROUP BY w.id ORDER BY w.id'));

op('stock.entry', 'stock:3', (ctx, a) => {
  const type = oneOf(a.type, 'Type', ['opening', 'adjust', 'transfer', 'count']), d = date(a.date, 'Date', { def: ctx.today }), wh = ctx.row('warehouses', id(a.warehouse_id, 'Warehouse'), 'Warehouse');
  const to = type === 'transfer' ? ctx.row('warehouses', id(a.to_warehouse_id, 'Warehouse to move to'), 'Warehouse') : null, reason = str(a.reason, 'Reason', { max: 300 });
  if (to) need(to.id !== wh.id, 'Choose two different warehouses.');
  if (type === 'adjust') need(reason, 'Say why the stock is being corrected.');
  need(Array.isArray(a.lines) && a.lines.length, 'Add at least one item.');
  openPeriod(ctx, d, 'This stock entry');
  const n = ctx.insert('stock_docs', { no: ctx.number(type === 'transfer' ? 'transfer' : 'adjust', d), type, date: d, warehouse_id: wh.id, to_warehouse_id: to?.id ?? null, reason, created_by: ctx.who, created_at: ctx.now });
  let change = 0, moved = 0;
  const seen = new Set();
  for (const [i, l] of a.lines.entries()) {
    const item = ctx.row('items', id(l.item_id, `Item on line ${i + 1}`), 'Item');
    need(item.kind === 'stock', `${item.name} is a service, so it has no stock.`);
    need(!seen.has(item.id), `${item.name} is there twice. Keep one line for each item.`);
    seen.add(item.id);
    const s = onHand(ctx, item.id, wh.id), mv = { date: d, type: 'stock', id: n, note: reason };
    let qty, value = 0, counted = null;
    if (type === 'count') { counted = int(l.counted, `Counted on line ${i + 1}`, { min: 0 }); qty = counted - s.qty; } else qty = int(l.qty, `Quantity on line ${i + 1}`, type === 'adjust' ? {} : { min: 1 });
    if (type === 'transfer') { value = stockOut(ctx, item.id, wh.id, qty, mv); stockIn(ctx, item.id, to.id, qty, value, mv); moved += value; }
    else if (qty < 0) { value = -stockOut(ctx, item.id, wh.id, -qty, mv); change += value; }
    else if (qty > 0) {
      const each = l.rate === undefined || l.rate === null || l.rate === '' ? null : money(l.rate, `Cost on line ${i + 1}`);
      if (type === 'opening') need(each !== null, `Enter what ${item.name} cost.`);
      value = each !== null ? mulDiv(each, qty, 1000) : s.qty ? mulDiv(s.value, qty, s.qty) : mulDiv(item.buy_price, qty, 1000);
      stockIn(ctx, item.id, wh.id, qty, value, mv); change += value;
    }
    ctx.insert('stock_doc_lines', { stock_doc_id: n, item_id: item.id, qty, value, counted, was: type === 'count' ? s.qty : null });
  }
  const names = { opening: 'Opening stock', adjust: 'Stock corrected', transfer: 'Stock moved', count: 'Stock counted' }, no = ctx.val('SELECT no FROM stock_docs WHERE id = ?', [n]);
  if (type !== 'transfer') post(ctx, { date: d, kind: 'stock', docType: 'stock', docId: n, narration: `${names[type]} at ${wh.name}, ${no}${reason ? `: ${reason}` : ''}`, lines: [{ role: 'inventory', dr: change }, { role: type === 'opening' ? 'opening' : 'stock_adj', cr: change }] });
  ctx.log('stock.entry', 'stock', n, `${names[type]}: ${no}, ${a.lines.length} item${a.lines.length > 1 ? 's' : ''}, ${rupees(type === 'transfer' ? moved : change)}`);
  return { id: n, no, change };
});
view('stock.entries', 'stock:1', (ctx, a) => ctx.all(`SELECT d.*, w.name AS warehouse, t.name AS to_warehouse, (SELECT count(*) FROM stock_doc_lines WHERE stock_doc_id = d.id) AS items, (SELECT sum(value) FROM stock_doc_lines WHERE stock_doc_id = d.id) AS value
  FROM stock_docs d JOIN warehouses w ON w.id = d.warehouse_id LEFT JOIN warehouses t ON t.id = d.to_warehouse_id WHERE d.no LIKE ? OR d.reason LIKE ? ORDER BY d.date DESC, d.id DESC LIMIT 500`, Array(2).fill(`%${str(a.q, 'Search')}%`)));
view('stock.entry_get', 'stock:1', (ctx, a) => {
  const d = ctx.row('stock_docs', id(a.id, 'Stock entry'), 'Stock entry');
  return { ...d, warehouse: ctx.val('SELECT name FROM warehouses WHERE id = ?', [d.warehouse_id]), to_warehouse: ctx.val('SELECT name FROM warehouses WHERE id = ?', [d.to_warehouse_id]),
    lines: ctx.all('SELECT l.*, i.name AS item, i.sku, i.unit FROM stock_doc_lines l JOIN items i ON i.id = l.item_id WHERE l.stock_doc_id = ? ORDER BY l.id', [d.id]), journals: ctx.all("SELECT id, no, date, kind FROM journals WHERE doc_type = 'stock' AND doc_id = ?", [d.id]) };
});
op('stock.cancel', 'stock:3', (ctx, a) => {
  const d = ctx.row('stock_docs', id(a.id, 'Stock entry'), 'Stock entry'), why = str(a.reason, 'Reason', { req: true, max: 300 });
  need(d.status === 'posted', `${d.no} is already cancelled.`);
  const when = ctx.today < d.date ? d.date : ctx.today;
  openPeriod(ctx, when, 'The cancellation');
  reverse(ctx, 'stock', d.id, when, why, stockDiffLines(unmove(ctx, 'stock', d.id, when)));
  ctx.update('stock_docs', d.id, { status: 'cancelled', cancelled_by: ctx.who, cancelled_at: ctx.now, cancel_reason: why });
  ctx.log('stock.cancel', 'stock', d.id, `${d.no} cancelled: ${why}`);
});
/** What to buy: items at or under their reorder level, after counting what is on order and promised. */
view('stock.reorder', ['stock:1', 'purchases:1'], (ctx) => ctx.all(`SELECT i.id, i.sku, i.name, i.unit, i.reorder_level, i.reorder_qty, i.buy_price, i.gst, i.supplier_id, p.name AS supplier, coalesce(s.qty, 0) AS qty,
    coalesce((SELECT sum(l.qty - l.moved) FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE d.type = 'po' AND d.status IN ('draft', 'pending', 'approved') AND l.item_id = i.id AND l.qty > l.moved), 0) AS on_order,
    coalesce((SELECT sum(l.qty - l.moved) FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE d.type = 'so' AND d.status = 'confirmed' AND l.item_id = i.id AND l.qty > l.moved), 0) AS promised
  FROM items i LEFT JOIN (SELECT item_id, sum(qty) AS qty FROM stock GROUP BY item_id) s ON s.item_id = i.id LEFT JOIN parties p ON p.id = i.supplier_id WHERE i.active = 1 AND i.kind = 'stock' ORDER BY i.name COLLATE NOCASE`)
  .map((r) => ({ ...r, free: r.qty + r.on_order - r.promised })).filter((r) => r.free <= r.reorder_level && (r.reorder_level > 0 || r.free < 0)).map((r) => ({ ...r, suggest: Math.max(r.reorder_qty, r.reorder_level - r.free, 1000) })));

// ---- manufacturing -------------------------------------------------------------
view('boms.list', 'making:1', (ctx) => ctx.all('SELECT b.*, i.name AS item, i.sku, i.unit, (SELECT count(*) FROM bom_lines WHERE bom_id = b.id) AS parts FROM boms b JOIN items i ON i.id = b.item_id ORDER BY i.name COLLATE NOCASE'));
view('boms.get', 'making:1', (ctx, a) => {
  const b = ctx.row('boms', id(a.id, 'Recipe'), 'Recipe');
  const lines = ctx.all('SELECT l.*, i.name AS item, i.sku, i.unit, i.buy_price, coalesce((SELECT sum(qty) FROM stock WHERE item_id = i.id), 0) AS have, coalesce((SELECT sum(value) FROM stock WHERE item_id = i.id), 0) AS have_value FROM bom_lines l JOIN items i ON i.id = l.item_id WHERE l.bom_id = ? ORDER BY l.id', [b.id])
    .map((l) => ({ ...l, cost: l.have ? mulDiv(l.have_value, l.qty, l.have) : mulDiv(l.buy_price, l.qty, 1000) }));
  return { ...b, item: ctx.val('SELECT name FROM items WHERE id = ?', [b.item_id]), unit: ctx.val('SELECT unit FROM items WHERE id = ?', [b.item_id]), lines, material: sum(lines, 'cost') };
});
op('boms.save', 'making:2', (ctx, a) => {
  const old = a.id ? ctx.row('boms', id(a.id, 'Recipe'), 'Recipe') : null, item = ctx.row('items', id(a.item_id, 'Item made'), 'Item');
  need(item.kind === 'stock', 'Only goods can be made.');
  const r = { item_id: item.id, name: str(a.name, 'Name', { max: 100 }) || item.name, qty: int(a.qty, 'Quantity made', { min: 1 }), labour: money(a.labour, 'Labour', { def: 0 }), overhead: money(a.overhead, 'Overhead', { def: 0 }), notes: str(a.notes, 'Notes', { max: 1000 }), active: bool(a.active, true) };
  need(Array.isArray(a.lines) && a.lines.length, 'Add at least one material.');
  const seen = new Set(), lines = a.lines.map((l, i) => {
    const m = ctx.row('items', id(l.item_id, `Material ${i + 1}`), 'Item');
    need(m.kind === 'stock', `${m.name} is a service. Put its cost under labour or overhead.`);
    need(m.id !== item.id, 'An item can’t be made from itself.');
    need(!seen.has(m.id), `${m.name} is there twice.`);
    seen.add(m.id);
    return { item_id: m.id, qty: int(l.qty, `Quantity of material ${i + 1}`, { min: 1 }) };
  });
  if (old) { ctx.update('boms', old.id, r); ctx.run('DELETE FROM bom_lines WHERE bom_id = ?', [old.id]); }
  const n = old?.id || ctx.insert('boms', r);
  for (const l of lines) ctx.insert('bom_lines', { bom_id: n, ...l });
  ctx.log('boms.save', 'bom', n, `Recipe for ${item.name} saved`);
  return { id: n };
});

view('work.list', 'making:1', (ctx, a) => {
  const st = str(a.state, 'State');
  return ctx.all(`SELECT w.*, i.name AS item, i.unit, h.name AS warehouse FROM work_orders w JOIN items i ON i.id = w.item_id JOIN warehouses h ON h.id = w.warehouse_id WHERE (? = '' OR (? = 'open' AND w.status IN ('planned', 'started')) OR w.status = ?) ORDER BY w.id DESC LIMIT 500`, [st, st, st]);
});
view('work.get', 'making:1', (ctx, a) => {
  const w = ctx.row('work_orders', id(a.id, 'Work order'), 'Work order');
  return { ...w, item: ctx.val('SELECT name FROM items WHERE id = ?', [w.item_id]), unit: ctx.val('SELECT unit FROM items WHERE id = ?', [w.item_id]), warehouse: ctx.val('SELECT name FROM warehouses WHERE id = ?', [w.warehouse_id]), bom: ctx.get('SELECT id, name, qty, labour, overhead FROM boms WHERE id = ?', [w.bom_id]),
    lines: ctx.all('SELECT l.*, i.name AS item, i.sku, i.unit, coalesce((SELECT qty FROM stock WHERE item_id = l.item_id AND warehouse_id = ?), 0) AS have FROM wo_lines l JOIN items i ON i.id = l.item_id WHERE l.wo_id = ? ORDER BY l.id', [w.warehouse_id, w.id]),
    journals: ctx.all("SELECT id, no, date, narration FROM journals WHERE doc_type = 'wo' AND doc_id = ? ORDER BY id", [w.id]), history: ctx.all("SELECT at, user_name, summary FROM audit WHERE entity = 'wo' AND entity_id = ? ORDER BY id", [w.id]) };
});
op('work.save', 'making:2', (ctx, a) => {
  const b = ctx.row('boms', id(a.bom_id, 'Recipe'), 'Recipe'), qty = int(a.qty, 'Quantity', { min: 1 }), d = date(a.date, 'Date', { def: ctx.today }), wh = ctx.row('warehouses', id(a.warehouse_id, 'Warehouse'), 'Warehouse');
  need(b.active, 'That recipe is no longer used.');
  const n = ctx.insert('work_orders', { no: ctx.number('wo', d), item_id: b.item_id, bom_id: b.id, qty, warehouse_id: wh.id, date: d, due_date: date(a.due_date, 'Due date', { req: false }), notes: str(a.notes, 'Notes', { max: 1000 }), so_id: optId(a.so_id, 'Sales order'), created_by: ctx.who, created_at: ctx.now });
  for (const l of ctx.all('SELECT * FROM bom_lines WHERE bom_id = ? ORDER BY id', [b.id])) ctx.insert('wo_lines', { wo_id: n, item_id: l.item_id, qty: Math.max(1, mulDiv(l.qty, qty, b.qty)) });
  ctx.log('work.save', 'wo', n, `Work order ${ctx.val('SELECT no FROM work_orders WHERE id = ?', [n])} made for ${qtyText(qty)} ${ctx.val('SELECT name FROM items WHERE id = ?', [b.item_id])}`);
  return { id: n };
});
/** Take materials out of the store and into the work. With no lines given, everything still needed is issued. */
op('work.issue', ['making:3', 'stock:3'], (ctx, a) => {
  const w = ctx.row('work_orders', id(a.id, 'Work order'), 'Work order'), d = date(a.date, 'Date', { def: ctx.today });
  need(['planned', 'started'].includes(w.status), `${w.no} is ${w.status}.`);
  need(d >= w.date, 'Materials can’t be issued before the work order’s date.');
  const asked = a.lines ? new Map(a.lines.map((l) => [id(l.id, 'Line'), int(l.qty, 'Quantity', { min: 0 })])) : null;
  let total = 0;
  for (const l of ctx.all('SELECT * FROM wo_lines WHERE wo_id = ?', [w.id])) {
    const q = asked ? asked.get(l.id) || 0 : Math.max(0, l.qty - l.issued);
    if (!q) continue;
    const v = stockOut(ctx, l.item_id, w.warehouse_id, q, { date: d, type: 'wo', id: w.id, line: l.id, note: `Issued to ${w.no}` });
    ctx.run('UPDATE wo_lines SET issued = issued + ?, cost = cost + ? WHERE id = ?', [q, v, l.id]);
    total += v;
  }
  if (!total && !asked) fail('All the materials are already issued.');
  post(ctx, { date: d, kind: 'making', docType: 'wo', docId: w.id, narration: `Materials issued to ${w.no}`, lines: [{ role: 'wip', dr: total }, { role: 'inventory', cr: total }] });
  ctx.update('work_orders', w.id, { status: 'started', wip: w.wip + total, spent: w.spent + total });
  ctx.log('work.issue', 'wo', w.id, `Materials worth ${rupees(total)} issued to ${w.no}`);
});
/** Finished goods go into stock at what they cost: materials used, plus labour and overhead from the recipe. */
op('work.finish', ['making:3', 'stock:3'], (ctx, a) => {
  const w = ctx.row('work_orders', id(a.id, 'Work order'), 'Work order'), b = ctx.row('boms', w.bom_id, 'Recipe'), qty = int(a.qty, 'Quantity finished', { min: 1, def: w.qty - w.done }), d = date(a.date, 'Date', { def: ctx.today });
  need(w.status === 'started', w.status === 'planned' ? 'Issue the materials first.' : `${w.no} is ${w.status}.`);
  need(qty <= w.qty - w.done, `Only ${qtyText(w.qty - w.done)} are left to make on ${w.no}.`);
  const last = qty === w.qty - w.done;
  const short = ctx.all('SELECT i.name FROM wo_lines l JOIN items i ON i.id = l.item_id WHERE l.wo_id = ? AND l.issued < ?', [w.id, 1]).map((x) => x.name);
  if (short.length && !bool(a.anyway)) fail(`Nothing was issued of ${short.join(', ')}. Issue it, or finish anyway.`, 409, { confirm: 'anyway' });
  const conv = money(a.conversion, 'Labour and overhead', { def: mulDiv(b.labour + b.overhead, qty, b.qty) }), material = last ? w.wip : mulDiv(w.wip, qty, w.qty - w.done), value = material + conv;
  stockIn(ctx, w.item_id, w.warehouse_id, qty, value, { date: d, type: 'wo', id: w.id, note: `Made on ${w.no}` });
  post(ctx, { date: d, kind: 'making', docType: 'wo', docId: w.id, narration: `${qtyText(qty)} finished on ${w.no}`, lines: [{ role: 'wip', dr: conv }, { role: 'absorbed', cr: conv }, { role: 'inventory', dr: value }, { role: 'wip', cr: value }] });
  ctx.update('work_orders', w.id, { done: w.done + qty, wip: w.wip - material, spent: w.spent + conv, status: last ? 'done' : 'started' });
  ctx.log('work.finish', 'wo', w.id, `${qtyText(qty)} finished on ${w.no}, costing ${rupees(value)}`);
  return { value, each: mulDiv(value, 1000, qty) };
});
op('work.cancel', 'making:3', (ctx, a) => {
  const w = ctx.row('work_orders', id(a.id, 'Work order'), 'Work order'), d = ctx.today < w.date ? w.date : ctx.today;
  need(['planned', 'started'].includes(w.status), `${w.no} is ${w.status}.`);
  need(!w.done, 'Some goods are already finished on it. Finish the rest, or make a stock correction.');
  let back = 0;
  for (const l of ctx.all('SELECT * FROM wo_lines WHERE wo_id = ? AND issued > 0', [w.id])) { stockIn(ctx, l.item_id, w.warehouse_id, l.issued, l.cost, { date: d, type: 'wo', id: w.id, line: l.id, note: `Returned from ${w.no}` }); back += l.cost; ctx.update('wo_lines', l.id, { issued: 0, cost: 0 }); }
  post(ctx, { date: d, kind: 'making', docType: 'wo', docId: w.id, narration: `${w.no} cancelled, materials returned`, lines: [{ role: 'inventory', dr: back }, { role: 'wip', cr: back }] });
  ctx.update('work_orders', w.id, { status: 'cancelled', wip: 0, spent: 0 });
  ctx.log('work.cancel', 'wo', w.id, `${w.no} cancelled`);
});
