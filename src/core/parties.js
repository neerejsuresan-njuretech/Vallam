// Customers and suppliers (one list, since many businesses are both), and items.
import { op, view } from './engine.js';
import { account } from './post.js';
import { fail, need, str, int, id, optId, bool, email, gstin, money, STATES, oneOf, date } from './util.js';

const balances = (ctx, ids) => {
  const ar = account(ctx, 'ar'), ap = account(ctx, 'ap'), m = new Map();
  const rows = ids ? ctx.all('SELECT party_id, account_id, sum(debit) - sum(credit) AS b FROM journal_lines WHERE party_id = ? AND account_id IN (?, ?) GROUP BY 1, 2', [ids, ar, ap])
    : ctx.all('SELECT party_id, account_id, sum(debit) - sum(credit) AS b FROM journal_lines WHERE party_id IS NOT NULL AND account_id IN (?, ?) GROUP BY 1, 2', [ar, ap]);
  for (const r of rows) { const x = m.get(r.party_id) || { receivable: 0, payable: 0 }; if (r.account_id === ar) x.receivable = r.b; else x.payable = -r.b; m.set(r.party_id, x); }
  return m;
};
export const partyBalance = (ctx, partyId) => balances(ctx, partyId).get(partyId) || { receivable: 0, payable: 0 };

/** What someone may know of a customer's or supplier's balance: buying staff don't see sales, and the other way round. */
const seen = (ctx, b) => { const all = ctx.can('accounts', 1) || ctx.can('reports', 1); return { receivable: all || ctx.can('sales', 1) ? b.receivable : null, payable: all || ctx.can('purchases', 1) ? b.payable : null }; };
const seePerm = ['sales:1', 'purchases:1', 'crm:1', 'accounts:1', 'projects:1', 'reports:1'];
view('parties.list', seePerm, (ctx, a) => {
  const where = ['1 = 1'], p = [];
  if (a.role === 'customer') where.push('is_customer = 1');
  if (a.role === 'supplier') where.push('is_supplier = 1');
  if (!bool(a.inactive)) where.push('active = 1');
  if (a.q) { where.push('(name LIKE ? OR code LIKE ? OR phone LIKE ? OR gstin LIKE ? OR contact LIKE ?)'); p.push(...Array(5).fill(`%${str(a.q, 'Search')}%`)); }
  const rows = ctx.all(`SELECT * FROM parties WHERE ${where.join(' AND ')} ORDER BY name COLLATE NOCASE LIMIT ?`, [...p, int(a.limit, 'Limit', { min: 1, max: 5000, def: 1000 })]), b = balances(ctx);
  return rows.map((r) => ({ ...r, ...seen(ctx, b.get(r.id) || { receivable: 0, payable: 0 }) }));
});
view('parties.get', seePerm, (ctx, a) => {
  const r = ctx.row('parties', id(a.id, 'Party'), 'Customer or supplier');
  const all = ctx.can('accounts', 1) || ctx.can('reports', 1), types = [...(all || ctx.can('sales', 1) ? ['quote', 'so', 'dn', 'inv', 'cn'] : []), ...(all || ctx.can('purchases', 1) ? ['po', 'grn', 'bill', 'dbn'] : [])];
  return { ...r, ...seen(ctx, partyBalance(ctx, r.id)), activities: ctx.all('SELECT * FROM activities WHERE party_id = ? ORDER BY id DESC LIMIT 50', [r.id]),
    recent: ctx.all("SELECT id, type, no, date, due_date, status, total, settled FROM docs WHERE party_id = ? AND status <> 'draft' AND type IN (SELECT value FROM json_each(?)) ORDER BY date DESC, id DESC LIMIT 30", [r.id, JSON.stringify(types)]) };
});
export function saveParty(ctx, a) {
  const old = a.id ? ctx.row('parties', id(a.id, 'Party'), 'Customer or supplier') : null, v = { ...old, ...a };
  const r = {
    name: str(v.name, 'Name', { req: true, max: 160 }), is_customer: bool(v.is_customer), is_supplier: bool(v.is_supplier), gstin: gstin(v.gstin), state: str(v.state, 'State', { max: 2 }),
    address: str(v.address, 'Address', { max: 500 }), ship_address: str(v.ship_address, 'Delivery address', { max: 500 }), contact: str(v.contact, 'Contact person', { max: 100 }), phone: str(v.phone, 'Phone', { max: 40 }),
    email: email(v.email), terms_days: int(v.terms_days, 'Days to pay', { min: 0, max: 365, def: 0 }), credit_limit: money(v.credit_limit, 'Credit limit', { def: 0 }), notes: str(v.notes, 'Notes', { max: 1000 }), active: bool(v.active, true),
  };
  need(r.is_customer || r.is_supplier, 'Tick customer, supplier or both.');
  if (r.gstin) { if (r.state && r.state !== r.gstin.slice(0, 2)) fail(`The GSTIN belongs to ${STATES[r.gstin.slice(0, 2)]}, but the state is ${STATES[r.state]}.`); r.state = r.gstin.slice(0, 2); }
  if (r.state && !STATES[r.state]) fail('Choose a state from the list.');
  const twin = r.gstin && ctx.get('SELECT name FROM parties WHERE gstin = ? AND id <> ?', [r.gstin, old?.id || 0]);
  if (twin) fail(`${twin.name} already has that GSTIN.`, 409);
  if (old) {
    if (!r.active) { const b = partyBalance(ctx, old.id); need(!b.receivable && !b.payable, 'There is still a balance with them, so they have to stay active.'); }
    ctx.update('parties', old.id, r);
    ctx.log('parties.save', 'party', old.id, `${r.name} changed`);
    return { id: old.id };
  }
  const code = str(a.code, 'Code', { max: 20 }) || ctx.number(r.is_customer ? 'customer' : 'supplier', ctx.today);
  const n = ctx.insert('parties', { code, ...r, created_at: ctx.now });
  ctx.log('parties.save', 'party', n, `${r.name} added`);
  return { id: n };
}
op('parties.save', ['sales:2', 'purchases:2', 'accounts:2', 'crm:2'], saveParty);

// ---- items -------------------------------------------------------------------
const itemSee = ['stock:1', 'sales:1', 'purchases:1', 'making:1', 'accounts:1', 'reports:1'];
view('items.list', itemSee, (ctx, a) => {
  const where = ['1 = 1'], p = [];
  if (a.kind) { where.push('i.kind = ?'); p.push(str(a.kind, 'Kind')); }
  if (a.category_id) { where.push('i.category_id = ?'); p.push(id(a.category_id, 'Category')); }
  if (!bool(a.inactive)) where.push('i.active = 1');
  if (bool(a.low)) where.push('i.reorder_level > 0 AND coalesce(s.qty, 0) <= i.reorder_level');
  if (a.q) { where.push('(i.name LIKE ? OR i.sku LIKE ? OR i.barcode = ? OR i.hsn LIKE ?)'); const q = str(a.q, 'Search'); p.push(`%${q}%`, `%${q}%`, q, `${q}%`); }
  return ctx.all(`SELECT i.*, c.name AS category, coalesce(s.qty, 0) AS qty, coalesce(s.value, 0) AS value FROM items i LEFT JOIN categories c ON c.id = i.category_id
    LEFT JOIN (SELECT item_id, sum(qty) AS qty, sum(value) AS value FROM stock GROUP BY item_id) s ON s.item_id = i.id WHERE ${where.join(' AND ')} ORDER BY i.name COLLATE NOCASE LIMIT ?`, [...p, int(a.limit, 'Limit', { min: 1, max: 5000, def: 2000 })]);
});
view('items.get', itemSee, (ctx, a) => {
  const i = ctx.row('items', id(a.id, 'Item'), 'Item');
  return { ...i, category: ctx.val('SELECT name FROM categories WHERE id = ?', [i.category_id]), supplier: ctx.val('SELECT name FROM parties WHERE id = ?', [i.supplier_id]),
    stock: ctx.all('SELECT s.*, w.name AS warehouse FROM stock s JOIN warehouses w ON w.id = s.warehouse_id WHERE s.item_id = ? AND (s.qty <> 0 OR s.value <> 0) ORDER BY w.id', [i.id]),
    on_order: ctx.val("SELECT coalesce(sum(l.qty - l.moved), 0) FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE d.type = 'po' AND d.status = 'approved' AND l.item_id = ? AND l.qty > l.moved", [i.id]),
    promised: ctx.val("SELECT coalesce(sum(l.qty - l.moved), 0) FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE d.type = 'so' AND d.status = 'confirmed' AND l.item_id = ? AND l.qty > l.moved", [i.id]),
    moves: ctx.all('SELECT m.*, w.name AS warehouse FROM stock_moves m JOIN warehouses w ON w.id = m.warehouse_id WHERE m.item_id = ? ORDER BY m.date DESC, m.id DESC LIMIT 100', [i.id]) };
});
export function saveItem(ctx, a) {
  const old = a.id ? ctx.row('items', id(a.id, 'Item'), 'Item') : null, v = { ...old, ...a };
  const acc = (x, type, what) => { const n = optId(x, what); if (!n) return null; const r = ctx.row('accounts', n, what); need(r.type === type && !r.control, `${what} has to be an ${type} account.`); return n; };
  const r = {
    name: str(v.name, 'Item name', { req: true, max: 160 }), kind: oneOf(v.kind, 'Kind', ['stock', 'service'], 'stock'), unit: str(v.unit, 'Unit', { max: 10, def: 'NOS' }).toUpperCase() || 'NOS', category_id: optId(v.category_id, 'Category'),
    hsn: str(v.hsn, 'HSN or SAC code', { max: 8 }), gst: int(v.gst, 'GST rate', { min: 0, max: 10000, def: 0 }), sale_price: money(v.sale_price, 'Selling price', { def: 0 }), buy_price: money(v.buy_price, 'Buying price', { def: 0 }),
    reorder_level: int(v.reorder_level, 'Reorder level', { min: 0, def: 0 }), reorder_qty: int(v.reorder_qty, 'Reorder quantity', { min: 0, def: 0 }), barcode: str(v.barcode, 'Barcode', { max: 40 }), supplier_id: optId(v.supplier_id, 'Usual supplier'),
    income_account: acc(v.income_account, 'income', 'Income account'), expense_account: acc(v.expense_account, 'expense', 'Expense account'), description: str(v.description, 'Description', { max: 1000 }), active: bool(v.active, true),
  };
  if (r.hsn && !/^\d{2,8}$/.test(r.hsn)) fail('An HSN or SAC code has 2 to 8 digits.');
  const same = r.barcode && ctx.get('SELECT name FROM items WHERE barcode = ? AND id <> ?', [r.barcode, old?.id || 0]);
  if (same) fail(`${same.name} already has that barcode.`, 409);
  if (old) {
    const moved = ctx.val('SELECT count(*) FROM stock_moves WHERE item_id = ?', [old.id]);
    if (moved && r.kind !== old.kind) fail('This item has stock entries, so it can’t change between goods and service.');
    if (moved && r.unit !== old.unit) fail('This item has stock entries, so its unit can’t change.');
    if (!r.active && ctx.val('SELECT coalesce(sum(qty), 0) FROM stock WHERE item_id = ?', [old.id])) fail('There is still stock of this item, so it has to stay active.');
    ctx.update('items', old.id, { sku: str(v.sku, 'Item code', { req: true, max: 40 }), ...r });
    ctx.log('items.save', 'item', old.id, `${r.name} changed`, old.sale_price !== r.sale_price ? { sale_price: [old.sale_price, r.sale_price] } : undefined);
    return { id: old.id };
  }
  const n = ctx.insert('items', { sku: str(a.sku, 'Item code', { max: 40 }) || ctx.number('item', ctx.today), ...r, created_at: ctx.now });
  ctx.log('items.save', 'item', n, `${r.name} added`);
  return { id: n };
}
op('items.save', ['stock:2', 'sales:2', 'purchases:2'], saveItem);

// ---- bringing lists in from a spreadsheet ---------------------------------------
op('import.rows', ['stock:3', 'sales:3', 'purchases:3'], (ctx, a) => {
  const what = oneOf(a.what, 'List', ['items', 'customers', 'suppliers']), rows = Array.isArray(a.rows) ? a.rows : [];
  need(rows.length && rows.length <= 5000, 'The file needs between 1 and 5,000 rows.');
  const errors = [];
  let added = 0, changed = 0;
  rows.forEach((r, i) => {
    try {
      if (what === 'items') {
        const old = r.sku && ctx.get('SELECT id FROM items WHERE sku = ?', [String(r.sku).trim()]);
        const c = str(r.category, 'Category', { max: 80 });
        const category_id = c ? ctx.val('SELECT id FROM categories WHERE name = ?', [c]) || ctx.insert('categories', { name: c }) : undefined;
        const { category, ...rest } = r;
        saveItem(ctx, { ...rest, ...(category_id ? { category_id } : {}), ...(old ? { id: old.id } : {}) });
        old ? changed++ : added++;
      } else {
        const old = r.code && ctx.get('SELECT id FROM parties WHERE code = ?', [String(r.code).trim()]);
        saveParty(ctx, { ...r, ...(what === 'customers' ? { is_customer: 1 } : { is_supplier: 1 }), ...(old ? { id: old.id } : {}) });
        old ? changed++ : added++;
      }
    } catch (e) { if (!e.status) throw e; errors.push({ row: i + 2, message: e.message }); }
  });
  if (errors.length) fail(`${errors.length} row${errors.length > 1 ? 's need' : ' needs'} fixing, so nothing was brought in.`, 400, { errors: errors.slice(0, 50) });
  ctx.log('import.rows', what, null, `${added} ${what} added and ${changed} changed from a file`);
  return { added, changed };
});
