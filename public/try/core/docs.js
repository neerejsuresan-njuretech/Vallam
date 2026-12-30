// Every paper a business trades with: quotations, orders, deliveries, invoices, credit notes,
// purchase orders, goods receipts, bills and debit notes. They share one shape, so a quotation
// can become an order, an order a delivery, and a delivery an invoice, line by line.
import { op, view } from './engine.js';
import { post, reverse, stockIn, stockOut, unmove, stockDiffLines, openPeriod, onHand } from './post.js';
import { partyBalance, saveParty } from './parties.js';
import { match, unmatchAll } from './payments.js';
import { fail, need, dayText, str, int, id, optId, bool, date, money, oneOf, sum, mulDiv, lineAmounts, addDays, STATES, amountInWords, rupees, qtyText } from './util.js';

export const TYPES = {
  quote: { mod: 'sales', side: 'customer', name: 'Quotation', early: true }, so: { mod: 'sales', side: 'customer', name: 'Sales order', early: true, from: ['quote'] },
  dn: { mod: 'sales', side: 'customer', name: 'Delivery', goods: true, from: ['so'] }, inv: { mod: 'sales', side: 'customer', name: 'Invoice', from: ['so', 'dn', 'quote'] },
  cn: { mod: 'sales', side: 'customer', name: 'Credit note', from: ['inv'] }, po: { mod: 'purchases', side: 'supplier', name: 'Purchase order', early: true },
  grn: { mod: 'purchases', side: 'supplier', name: 'Goods receipt', goods: true, from: ['po'] }, bill: { mod: 'purchases', side: 'supplier', name: 'Bill', from: ['po', 'grn'] },
  dbn: { mod: 'purchases', side: 'supplier', name: 'Debit note', from: ['bill'] },
};
const typeOf = (ctx, v, mod) => { const t = TYPES[v]; if (!t || t.mod !== mod) fail('That kind of document isn’t handled here.'); return t; };
function allow(ctx, type, level) {
  const t = TYPES[type];
  if (ctx.can(t.mod, level) || (t.goods && ctx.can('stock', level))) return;
  if (level === 1 && (ctx.can('accounts', 1) || ctx.can('reports', 1))) return;
  ctx.must(t.mod, level);
}

/** How much of a line is still free to go into the next document. */
function remaining(line, srcType, target) {
  if (srcType === 'quote') return line.qty;
  if (target === 'dn' || target === 'grn') return line.qty - Math.max(line.moved, line.billed);
  if (target === 'cn' || target === 'dbn') return line.qty - line.returned;
  if (srcType === 'dn' || srcType === 'grn') return line.qty - line.billed;
  return line.qty - Math.max(line.moved, line.billed);
}
const READY = { quote: ['draft', 'sent', 'accepted'], so: ['confirmed'], dn: ['posted'], inv: ['posted'], po: ['approved'], grn: ['posted'], bill: ['posted'] };

function sourceLines(ctx, src, target) {
  const list = ctx.all('SELECT l.*, i.kind FROM doc_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.doc_id = ? ORDER BY l.pos', [src.id]).map((l) => ({ ...l, srcType: src.type }));
  // An invoice made from a delivery also picks up services on the order behind it, which are never delivered.
  if ((src.type === 'dn' || src.type === 'grn') && src.source_id) for (const l of ctx.all("SELECT l.*, i.kind, d.type AS srcType FROM doc_lines l JOIN docs d ON d.id = l.doc_id LEFT JOIN items i ON i.id = l.item_id WHERE l.doc_id = ? AND (l.item_id IS NULL OR i.kind = 'service') ORDER BY l.pos", [src.source_id])) list.push(l);
  return TYPES[target].goods ? list.filter((l) => l.kind === 'stock') : list;
}

const readJson = (v) => { if (!v) return {}; if (typeof v === 'object') return v; try { return JSON.parse(v) || {}; } catch { return {}; } };
export const VEHICLE = /^[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}$|^(DF|AF|BP|NP|TM|TR)[A-Z0-9]{4,13}$|^\d{2}BH\d{4}[A-Z]{1,2}$/;
/** How the goods travel: kept with the paper, used for the e-way bill. */
export function transport(v) {
  v = readJson(v);
  const r = { mode: oneOf(String(v.mode || ''), 'Travels by', ['', '1', '2', '3', '4'], ''), km: int(v.km, 'Distance', { min: 0, max: 4000, def: 0 }), vehicle: str(v.vehicle, 'Vehicle number', { max: 20 }).toUpperCase().replace(/[\s-]/g, ''), odc: bool(v.odc), id: str(v.id, 'Transporter ID', { max: 15 }).toUpperCase(), name: str(v.name, 'Transporter', { max: 100 }), doc: str(v.doc, 'Transport document', { max: 15 }), doc_date: date(v.doc_date, 'Transport document date', { req: false }) || '' };
  if (r.vehicle && !VEHICLE.test(r.vehicle)) fail('The vehicle number should look like KL07AB1234.');
  if (r.id && !/^[0-9A-Z]{15}$/.test(r.id)) fail('A transporter ID has 15 letters and digits.');
  return Object.values(r).some(Boolean) ? JSON.stringify(r) : '';
}
function shipping(v) {
  v = readJson(v);
  const r = { bill: str(v.bill, 'Shipping bill number', { max: 20 }), date: date(v.date, 'Shipping bill date', { req: false }) || '', port: str(v.port, 'Port code', { max: 10 }).toUpperCase() };
  return Object.values(r).some(Boolean) ? JSON.stringify(r) : '';
}

function build(ctx, type, a, old) {
  const t = TYPES[type], cfg = ctx.cfg, sales = t.side === 'customer';
  const party = ctx.row('parties', id(a.party_id, sales ? 'Customer' : 'Supplier'), sales ? 'Customer' : 'Supplier');
  need(party.active, `${party.name} is no longer active.`);
  need(sales ? party.is_customer : party.is_supplier, `${party.name} isn’t marked as a ${t.side}.`);
  const d = date(a.date, 'Date', { def: ctx.today });
  const src = optId(a.source_id, 'Source') ? ctx.row('docs', a.source_id, 'The document this comes from') : null;
  if (src) {
    need(t.from?.includes(src.type), `A ${t.name.toLowerCase()} can’t be made from a ${TYPES[src.type].name.toLowerCase()}.`);
    need(src.party_id === party.id, `${TYPES[src.type].name} ${src.no} belongs to someone else.`);
    need(READY[src.type].includes(src.status), `${TYPES[src.type].name} ${src.no || ''} isn’t open any more.`);
    need(d >= src.date || src.type === 'quote', `The date can’t be before ${src.no} (${dayText(src.date)}).`);
  }
  const h = {
    date: d, party_id: party.id, ref: str(a.ref, 'Reference', { max: 60 }), notes: str(a.notes, 'Notes', { max: 1500 }), terms: str(a.terms, 'Terms', { max: 1500, def: type === 'inv' || type === 'quote' ? cfg.invoice_terms : '' }),
    pos_state: str(a.pos_state, 'State', { max: 2 }) || (src && src.pos_state) || party.state || cfg.state, warehouse_id: optId(a.warehouse_id, 'Warehouse') || (src && src.warehouse_id) || ctx.val('SELECT id FROM warehouses WHERE active = 1 ORDER BY id LIMIT 1'),
    project_id: optId(a.project_id, 'Project') || (src && src.project_id) || null, inclusive: bool(a.inclusive, src ? !!src.inclusive : false), itc: !sales && cfg.gst_registered && bool(a.itc, src ? !!src.itc : true),
    source_id: src?.id ?? null, lead_id: optId(a.lead_id, 'Lead') ?? src?.lead_id ?? null, restock: bool(a.restock, true),
  };
  if (!STATES[h.pos_state]) fail('Choose a state from the list.');
  ctx.row('warehouses', h.warehouse_id, 'Warehouse');
  if (h.project_id) ctx.row('projects', h.project_id, 'Project');
  h.due_date = date(a.due_date, 'Due date', { def: type === 'inv' || type === 'bill' ? addDays(d, party.terms_days) : type === 'quote' ? addDays(d, cfg.quote_days) : null });
  if (h.due_date && h.due_date < d) fail(type === 'quote' ? 'A quotation can’t expire before its date.' : 'The due date can’t be before the date.');
  if (type === 'bill') {
    need(h.ref, 'Enter the supplier’s bill number.');
    const dup = ctx.get("SELECT no, id FROM docs WHERE type = 'bill' AND party_id = ? AND ref = ? COLLATE NOCASE AND status <> 'cancelled' AND id <> ?", [party.id, h.ref, old?.id || 0]);
    if (dup) fail(`Bill ${h.ref} from ${party.name} is already entered${dup.no ? ` as ${dup.no}` : ''}.`, 409);
  }
  // Sales to a special economic zone or abroad: always IGST, or none at all under a letter of undertaking.
  const zero = sales && ['sez', 'overseas'].includes(party.gst_kind);
  if (party.gst_kind === 'overseas' && sales) h.pos_state = '96';
  h.lut = zero && bool(a.lut, src ? !!src.lut : true);
  h.transport = transport(a.transport ?? (old ? old.transport : src?.transport)); h.export = zero ? shipping(a.export ?? (old ? old.export : '')) : '';
  const interstate = zero || h.pos_state !== String(cfg.state), pool = src ? new Map(sourceLines(ctx, src, type).map((l) => [l.id, l])) : null, taken = new Map();
  need(Array.isArray(a.lines) && a.lines.length, 'Add at least one line.');
  need(a.lines.length <= 300, 'One document can hold 300 lines at most.');
  const lines = a.lines.map((l, i) => {
    const n = `line ${i + 1}`, from = optId(l.source_line_id, 'Source line') ? pool?.get(l.source_line_id) || fail(`On ${n}, the source line doesn’t belong to ${src ? src.no : 'a source document'}.`) : null;
    const itemId = from ? from.item_id : optId(l.item_id, `Item on ${n}`), item = itemId ? ctx.row('items', itemId, `Item on ${n}`) : null;
    if (item && !item.active && !from) fail(`${item.name} is no longer active.`);
    if (t.goods) need(item?.kind === 'stock', `On ${n}: a ${t.name.toLowerCase()} is for goods only.`);
    const qty = int(l.qty, `Quantity on ${n}`, { min: 1 });
    if (from) {
      const used = (taken.get(from.id) || 0) + qty, left = remaining(from, from.srcType, type);
      if (used > left) fail(`On ${n}, only ${qtyText(Math.max(0, left))} ${from.unit} of ${from.description || item?.name} is left on ${src.no}.`, 409);
      taken.set(from.id, used);
    }
    const rate = money(l.rate, `Rate on ${n}`, { def: from ? from.rate : item ? (sales ? item.sale_price : item.buy_price) : undefined });
    const disc = int(l.disc, `Discount on ${n}`, { min: 0, max: 10000, def: from ? from.disc : 0 });
    let gst = int(l.gst, `GST on ${n}`, { min: 0, max: 10000, def: from ? from.gst : item?.gst ?? 0 });
    if (sales && (!cfg.gst_registered || h.lut)) gst = 0;
    let accountId = optId(l.account_id, `Account on ${n}`) ?? from?.account_id ?? null;
    if (accountId) {
      const acc = ctx.row('accounts', accountId, `Account on ${n}`);
      if (acc.control && !(acc.role === 'fa' && !sales)) fail(`${acc.name} can’t be used on ${n}.`);
      if (sales ? acc.type !== 'income' : !['expense', 'asset'].includes(acc.type) || acc.money) fail(`${acc.name} isn’t the right kind of account for ${n}.`);
      if (item?.kind === 'stock') accountId = null;
    }
    const description = str(l.description, `Description on ${n}`, { max: 500 }) || from?.description || item?.name || '';
    need(description, `Choose an item or write a description on ${n}.`);
    const x = lineAmounts({ qty, rate, disc, gst }, { inclusive: h.inclusive, interstate });
    return { pos: i + 1, item_id: item?.id ?? null, account_id: accountId, description, hsn: str(l.hsn, 'HSN', { max: 8 }) || from?.hsn || item?.hsn || '', unit: str(l.unit, 'Unit', { max: 10 }) || from?.unit || item?.unit || '', qty, rate, disc, gst,
      gross: x.gross, taxable: x.taxable, cgst: x.cgst, sgst: x.sgst, igst: x.igst, amount: x.amount, source_line_id: from?.id ?? null };
  });
  for (const k of ['taxable', 'cgst', 'sgst', 'igst']) h[k] = sum(lines, k);
  h.subtotal = sum(lines, 'gross');
  h.discount = sum(lines, (l) => mulDiv(l.gross, l.disc, 10000));
  const exact = h.taxable + h.cgst + h.sgst + h.igst;
  if (sales) h.round_off = cfg.round_total ? mulDiv(exact, 1, 100) * 100 - exact : 0;
  else h.round_off = int(a.round_off, 'Rounding', { min: -999, max: 999, def: 0 });
  h.total = exact + h.round_off;
  need(h.total >= 0, 'The total can’t be negative.');
  return { h, lines, party, src };
}

const FIRST = { quote: 'draft', so: 'draft', po: 'draft' };
export function saveDoc(ctx, type, a) {
  allow(ctx, type, 2);
  const t = TYPES[type], old = a.id ? ctx.row('docs', id(a.id, t.name), t.name) : null;
  if (old) {
    need(old.type === type, 'That is a different kind of document.');
    need(old.status === 'draft' || (type === 'quote' && old.status === 'sent') || (type === 'po' && old.status === 'pending'), `${t.name} ${old.no || ''} can’t be edited any more. Cancel it and make a new one.`);
    if (a.version !== undefined && a.version !== null && +a.version !== old.version) fail('Someone else changed this while you were editing. Open it again to see their version.', 409);
  }
  const { h, lines } = build(ctx, type, a, old);
  let docId;
  if (old) {
    docId = old.id;
    ctx.update('docs', docId, { ...h, version: old.version + 1, ...(old.status === 'pending' ? { status: 'draft' } : {}) });
    ctx.run('DELETE FROM doc_lines WHERE doc_id = ?', [docId]);
  } else docId = ctx.insert('docs', { type, no: t.early ? ctx.number(type, h.date) : null, status: 'draft', ...h, counter: bool(a.counter), created_by: ctx.who, created_by_id: ctx.user?.id ?? null, created_at: ctx.now });
  for (const l of lines) ctx.insert('doc_lines', { doc_id: docId, ...l });
  ctx.log(`${t.mod}.save`, type, docId, `${t.name} ${old?.no || ctx.val('SELECT no FROM docs WHERE id = ?', [docId]) || 'draft'} ${old ? 'changed' : 'made'}: ${rupees(h.total)}`);
  if (bool(a.post)) postDoc(ctx, docId, a);
  return { id: docId, ...ctx.get('SELECT no, status, total, version FROM docs WHERE id = ?', [docId]) };
}

/** The share of a source line's cost that qty units carry, always adding up exactly over all its uses. */
function costShare(ctx, srcLine, usedQty, qty, types) {
  const taken = ctx.val(`SELECT coalesce(sum(l.cost), 0) FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE l.source_line_id = ? AND d.status = 'posted' AND d.type IN (${types.map((x) => `'${x}'`).join(',')})`, [srcLine.id]);
  const leftQty = srcLine.qty - usedQty, left = srcLine.cost - taken;
  return qty >= leftQty ? left : mulDiv(left, qty, leftQty);
}
const bump = (ctx, lineId, col, by) => ctx.run(`UPDATE doc_lines SET ${col} = ${col} + ? WHERE id = ?`, [by, lineId]);
/** Move the counters on the lines behind this one. sign is 1 when posting and -1 when cancelling. */
function carry(ctx, type, l, isStock, sign) {
  if (!l.source_line_id) return;
  const s = ctx.get('SELECT l.*, d.type FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE l.id = ?', [l.source_line_id]), q = sign * l.qty;
  if (type === 'dn' || type === 'grn') bump(ctx, s.id, 'moved', q);
  else if (type === 'cn' || type === 'dbn') bump(ctx, s.id, 'returned', q);
  else if (s.type !== 'quote') {
    bump(ctx, s.id, 'billed', q);
    if (s.type === 'so' || s.type === 'po') { if (isStock) bump(ctx, s.id, 'moved', q); } else if (s.source_line_id) bump(ctx, s.source_line_id, 'billed', q);
  }
}
/** An order closes by itself once everything on it is delivered and billed, and opens again if that is undone. */
function refreshOrder(ctx, docId) {
  let d = docId && ctx.get('SELECT * FROM docs WHERE id = ?', [docId]);
  if (d && (d.type === 'dn' || d.type === 'grn')) d = d.source_id && ctx.get('SELECT * FROM docs WHERE id = ?', [d.source_id]);
  if (!d || !['so', 'po'].includes(d.type) || !['confirmed', 'approved', 'closed'].includes(d.status)) return;
  const open = ctx.val("SELECT count(*) FROM doc_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.doc_id = ? AND (l.billed < l.qty OR (i.kind = 'stock' AND l.moved < l.qty))", [d.id]);
  ctx.update('docs', d.id, { status: open ? (d.type === 'so' ? 'confirmed' : 'approved') : 'closed' });
}

export function postDoc(ctx, docId, a = {}) {
  const d = ctx.row('docs', docId, 'Document'), t = TYPES[d.type], sales = t.side === 'customer';
  need(['dn', 'inv', 'cn', 'grn', 'bill', 'dbn'].includes(d.type), `A ${t.name.toLowerCase()} isn’t posted.`);
  allow(ctx, d.type, 3);
  need(d.status === 'draft', `${t.name} ${d.no || ''} is already ${d.status}.`);
  openPeriod(ctx, d.date, t.name);
  // Check again against the source, which may have moved on since the draft was saved.
  const raw = ctx.all('SELECT * FROM doc_lines WHERE doc_id = ? ORDER BY pos', [d.id]);
  build(ctx, d.type, { ...d, lines: raw }, d);
  const party = ctx.row('parties', d.party_id, 'Party'), lines = raw.map((l) => ({ ...l, item: l.item_id ? ctx.row('items', l.item_id, 'Item') : null }));
  if (d.type === 'inv' && party.credit_limit && !d.counter) {
    const after = partyBalance(ctx, party.id).receivable + d.total;
    if (after > party.credit_limit && (ctx.cfg.block_credit || !bool(a.over_limit))) fail(`${party.name} would owe ${rupees(after)}, over their credit limit of ${rupees(party.credit_limit)}.`, 409, ctx.cfg.block_credit ? {} : { confirm: 'over_limit' });
  }
  if (d.type === 'inv' && ctx.plan) { // counted by the day it is posted, so an old date doesn't get around it
    const used = ctx.db.get("INSERT INTO counters (name, fy, last) VALUES ('plan:invoices', ?, 1) ON CONFLICT (name, fy) DO UPDATE SET last = last + 1 RETURNING last", [ctx.today.slice(0, 7)]).last;
    if (ctx.plan.invoices && used > ctx.plan.invoices) fail(`The ${ctx.plan.name} plan has ${ctx.plan.invoices} invoices a month, and this month’s are used. Choose a bigger plan to post more now.`, 402);
  }
  const no = d.no || ctx.number(d.type, d.date), P = d.project_id, mv = (l) => ({ date: d.date, type: d.type, id: d.id, line: l.id });
  const J = [], add = (key, dr, extra = {}) => { const x = J.find((y) => y.key === key); if (x) x.dr += dr; else J.push({ key, dr, project: P, ...extra }); };
  const role = (r, dr) => add('r:' + r, dr, { role: r }), acc = (n, dr) => add('a:' + n, dr, { account: n });
  const cost = (l, v) => { l.cost = v; ctx.update('doc_lines', l.id, { cost: v }); };
  const srcOf = (l) => (l.source_line_id ? ctx.get('SELECT l.*, d.type AS dtype FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE l.id = ?', [l.source_line_id]) : null);
  const wh = d.warehouse_id, paid = (l) => (d.itc ? l.taxable : l.amount);
  const tax = (dir, s) => { for (const [k, c] of [['c', 'cgst'], ['s', 'sgst'], ['i', 'igst']]) if (d[c]) role(`gst_${dir}_${k}`, s * d[c]); };

  for (const l of lines) {
    const goods = l.item?.kind === 'stock', src = srcOf(l);
    if (d.type === 'dn') { cost(l, stockOut(ctx, l.item_id, wh, l.qty, mv(l))); role('cogs', l.cost); role('inventory', -l.cost); }
    if (d.type === 'grn') { cost(l, stockIn(ctx, l.item_id, wh, l.qty, paid(l), mv(l))); role('inventory', l.cost); role('grni', -l.cost); }
    if (d.type === 'inv') {
      const inc = l.account_id || l.item?.income_account;
      inc ? acc(inc, -l.taxable) : role(goods ? 'sales' : 'services', -l.taxable);
      if (goods && src?.dtype === 'dn') cost(l, costShare(ctx, src, src.billed, l.qty, ['inv']));
      else if (goods) { cost(l, stockOut(ctx, l.item_id, wh, l.qty, mv(l))); role('cogs', l.cost); role('inventory', -l.cost); }
    }
    if (d.type === 'cn') {
      role('returns', l.taxable);
      if (goods && d.restock) {
        const v = src ? costShare(ctx, src, src.returned, l.qty, ['cn']) : averageCost(ctx, l.item_id, wh, l.qty);
        cost(l, stockIn(ctx, l.item_id, wh, l.qty, v, mv(l)));
        role('inventory', v); role('cogs', -v);
      }
    }
    if (d.type === 'bill') {
      const v = paid(l);
      if (goods && src?.dtype === 'grn') { cost(l, costShare(ctx, src, src.billed, l.qty, ['bill'])); role('grni', l.cost); role('ppv', v - l.cost); }
      else if (goods) { cost(l, stockIn(ctx, l.item_id, wh, l.qty, v, mv(l))); role('inventory', v); }
      else { cost(l, v); const e = l.account_id || l.item?.expense_account; e ? acc(e, v) : role('purchases', v); }
    }
    if (d.type === 'dbn') {
      const v = paid(l);
      if (goods) { cost(l, stockOut(ctx, l.item_id, wh, l.qty, mv(l))); role('inventory', -l.cost); role('ppv', l.cost - v); }
      else { cost(l, v); const e = l.account_id || l.item?.expense_account; e ? acc(e, -v) : role('purchases', -v); }
    }
    carry(ctx, d.type, l, goods, 1);
  }
  if (d.type === 'inv') { role('ar', d.total); tax('out', -1); role('round', -d.round_off); }
  if (d.type === 'cn') { role('ar', -d.total); tax('out', 1); role('round', d.round_off); }
  if (d.type === 'bill') { role('ap', -d.total); if (d.itc) tax('in', 1); role('round', d.round_off); }
  if (d.type === 'dbn') { role('ap', d.total); if (d.itc) tax('in', -1); role('round', -d.round_off); }
  for (const x of J) if (x.role === 'ar' || x.role === 'ap') { x.party = d.party_id; x.project = null; }
  post(ctx, { date: d.date, kind: d.type, docType: d.type, docId: d.id, narration: `${t.name} ${no}, ${party.name}${d.ref ? ` (${d.ref})` : ''}`, lines: J });
  ctx.update('docs', d.id, { no, status: 'posted', approved_by: ctx.who, approved_at: ctx.now, version: d.version + 1 });
  if (d.source_id) refreshOrder(ctx, d.source_id);
  if (d.source_id && ctx.val('SELECT type FROM docs WHERE id = ?', [d.source_id]) === 'quote') ctx.update('docs', d.source_id, { status: 'accepted' });
  if ((d.type === 'cn' || d.type === 'dbn') && d.source_id) {
    const o = ctx.row('docs', d.source_id, 'Invoice'), amt = Math.min(o.total - o.settled, d.total);
    if (amt > 0) match(ctx, t.side, d.type === 'cn' ? { dr: ['doc', o.id], cr: ['doc', d.id] } : { dr: ['doc', d.id], cr: ['doc', o.id] }, amt, d.date);
  }
  ctx.log(`${t.mod}.post`, d.type, d.id, `${t.name} ${no} posted: ${rupees(d.total)}, ${party.name}`);
  return { id: d.id, no };
}
function averageCost(ctx, item, wh, qty) {
  const s = onHand(ctx, item, wh);
  return s.qty ? mulDiv(s.value, qty, s.qty) : mulDiv(ctx.val('SELECT buy_price FROM items WHERE id = ?', [item]), qty, 1000);
}

export function cancelDoc(ctx, docId, reason) {
  const d = ctx.row('docs', docId, 'Document'), t = TYPES[d.type];
  allow(ctx, d.type, d.status === 'draft' ? 2 : 3);
  need(d.status !== 'cancelled', `${t.name} ${d.no} is already cancelled.`);
  const lines = ctx.all('SELECT l.*, i.kind FROM doc_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.doc_id = ?', [d.id]);
  if (d.status === 'draft' && !d.no) { // never had a number, so it can go without leaving a gap
    ctx.run('DELETE FROM doc_lines WHERE doc_id = ?', [d.id]);
    ctx.run('DELETE FROM docs WHERE id = ?', [d.id]);
    ctx.log(`${t.mod}.cancel`, d.type, d.id, `${t.name} draft thrown away`);
    return { deleted: true };
  }
  const why = str(reason, 'Reason', { max: 300 });
  if (d.status === 'posted') {
    need(why, 'Say why it is being cancelled.');
    if (lines.some((l) => l.billed && ['dn', 'grn'].includes(d.type))) fail(`${d.no} is already billed. Cancel that ${d.type === 'dn' ? 'invoice' : 'bill'} first.`, 409);
    if (ctx.val("SELECT 1 FROM einvoices WHERE doc_id = ? AND status = 'done'", [d.id])) fail(`${d.no} has an e-invoice. Cancel that on the government’s portal first, within 24 hours of making it, and record it here. After that, make a credit note instead.`, 409);
    if (ctx.val("SELECT 1 FROM ewaybills WHERE doc_id = ? AND status = 'active'", [d.id])) fail(`${d.no} has an e-way bill. Cancel that on the government’s portal first, and record it here.`, 409);
    if (lines.some((l) => l.returned)) fail(`${d.no} has a ${d.type === 'inv' ? 'credit' : 'debit'} note against it. Cancel that first.`, 409);
    if (ctx.val("SELECT count(*) FROM timesheets WHERE invoice_id = ?", [d.id])) ctx.run("UPDATE timesheets SET invoice_id = NULL, status = 'approved' WHERE invoice_id = ?", [d.id]);
    if (d.type === 'cn' || d.type === 'dbn') unmatchAll(ctx, 'doc', d.id);
    else if (d.settled) fail(`${d.no} has ${rupees(d.settled)} settled against it. Cancel or unmatch that payment first.`, 409);
    const when = ctx.today < d.date ? d.date : ctx.today;
    openPeriod(ctx, when, 'The cancellation');
    reverse(ctx, d.type, d.id, when, why, stockDiffLines(unmove(ctx, d.type, d.id, when)));
    for (const l of lines) carry(ctx, d.type, l, l.kind === 'stock', -1);
  } else if (['confirmed', 'approved'].includes(d.status) && lines.some((l) => l.moved || l.billed)) fail(`Part of ${d.no} is already ${d.type === 'so' ? 'delivered or invoiced' : 'received or billed'}. Close it instead.`, 409);
  else if (d.type === 'quote' && ctx.val("SELECT count(*) FROM docs WHERE source_id = ? AND status <> 'cancelled'", [d.id])) fail(`${d.no} has already become an order or invoice.`, 409);
  ctx.update('docs', d.id, { status: 'cancelled', cancelled_by: ctx.who, cancelled_at: ctx.now, cancel_reason: why, version: d.version + 1 });
  if (d.source_id) refreshOrder(ctx, d.source_id);
  ctx.log(`${t.mod}.cancel`, d.type, d.id, `${t.name} ${d.no} cancelled${why ? `: ${why}` : ''}`);
  return { ok: true };
}

// The steps a quotation or an order goes through before anything is posted.
function step(ctx, d, to) {
  const t = TYPES[d.type], go = (from, extra = {}) => { need(from.includes(d.status), `${t.name} ${d.no} is ${d.status}, so that can’t be done.`); ctx.update('docs', d.id, { status: to, version: d.version + 1, ...extra }); };
  if (d.type === 'quote') { allow(ctx, 'quote', 2); if (to === 'sent') go(['draft']); else if (to === 'accepted') go(['draft', 'sent', 'rejected']); else if (to === 'rejected') go(['draft', 'sent', 'accepted']); else if (to === 'draft') go(['rejected']); else fail('That step isn’t possible.'); return; }
  if (d.type === 'so') {
    allow(ctx, 'so', 2);
    if (to === 'confirmed') { go(['draft', 'closed'], { approved_by: ctx.who, approved_at: ctx.now }); if (d.status === 'closed') refreshOrder(ctx, d.id); if (d.source_id) ctx.update('docs', d.source_id, { status: 'accepted' }); }
    else if (to === 'closed') go(['confirmed']); else fail('That step isn’t possible.');
    return;
  }
  if (d.type === 'po') {
    allow(ctx, 'po', 2);
    if (to === 'submit') {
      need(d.status === 'draft', `${d.no} is ${d.status}.`);
      const free = d.total <= ctx.cfg.po_limit || (ctx.can('purchases', 3) && ctx.cfg.own_approval);
      ctx.update('docs', d.id, free ? { status: 'approved', approved_by: ctx.who, approved_at: ctx.now, version: d.version + 1 } : { status: 'pending', version: d.version + 1 });
      return;
    }
    if (to === 'approved') {
      if (d.status === 'closed') { go(['closed']); refreshOrder(ctx, d.id); return; }
      allow(ctx, 'po', 3);
      if (!ctx.cfg.own_approval) need(d.created_by_id !== ctx.user.id, 'Someone else has to approve an order you made yourself.', 403);
      go(['pending', 'draft'], { approved_by: ctx.who, approved_at: ctx.now });
    } else if (to === 'draft') { allow(ctx, 'po', 3); go(['pending']); } else if (to === 'closed') go(['approved']); else fail('That step isn’t possible.');
    return;
  }
  fail('That step isn’t possible.');
}

export function stateOf(d, today) {
  if (d.type === 'quote' && ['draft', 'sent'].includes(d.status) && d.due_date && d.due_date < today) return 'expired';
  if (['inv', 'bill'].includes(d.type) && d.status === 'posted') return d.settled >= d.total ? 'paid' : d.due_date && d.due_date < today ? 'overdue' : d.settled ? 'part paid' : 'unpaid';
  if (['cn', 'dbn'].includes(d.type) && d.status === 'posted') return d.settled >= d.total ? 'used' : 'open';
  return d.status;
}

for (const mod of ['sales', 'purchases']) {
  const see = [`${mod}:1`, 'stock:1', 'accounts:1', 'reports:1'], edit = [`${mod}:2`, 'stock:2'], own = Object.keys(TYPES).filter((k) => TYPES[k].mod === mod);
  view(`${mod}.list`, see, (ctx, a) => {
    typeOf(ctx, a.type, mod); allow(ctx, a.type, 1);
    const where = ['d.type = ?'], p = [a.type], w = (s, ...v) => { where.push(s); p.push(...v); };
    if (a.party_id) w('d.party_id = ?', id(a.party_id, 'Party'));
    if (a.project_id) w('d.project_id = ?', id(a.project_id, 'Project'));
    if (a.source_id) w('d.source_id = ?', id(a.source_id, 'Source'));
    if (a.from) w('d.date >= ?', date(a.from, 'From'));
    if (a.to) w('d.date <= ?', date(a.to, 'To'));
    if (a.q) { const q = `%${str(a.q, 'Search')}%`; w('(d.no LIKE ? OR d.ref LIKE ? OR p.name LIKE ?)', q, q, q); }
    const st = str(a.state, 'State');
    if (st === 'open') w(['inv', 'bill', 'cn', 'dbn'].includes(a.type) ? "d.status = 'posted' AND d.settled < d.total" : "d.status IN ('draft', 'sent', 'confirmed', 'approved', 'pending')");
    else if (st === 'overdue') w("d.status = 'posted' AND d.settled < d.total AND d.due_date < ?", ctx.today);
    else if (st === 'paid') w("d.status = 'posted' AND d.settled >= d.total");
    else if (st === 'to_bill') w("d.status = 'posted' AND EXISTS (SELECT 1 FROM doc_lines l WHERE l.doc_id = d.id AND l.billed < l.qty)");
    else if (st) w('d.status = ?', st);
    const limit = int(a.limit, 'Limit', { min: 1, max: 5000, def: 100 }), off = int(a.offset, 'Offset', { min: 0, def: 0 }), W = where.join(' AND ');
    const rows = ctx.all(`SELECT d.id, d.type, d.no, d.date, d.due_date, d.party_id, p.name AS party, d.ref, d.status, d.emailed_at, p.email AS party_email, d.taxable, d.cgst + d.sgst + d.igst AS tax, d.total, d.settled, d.counter, d.opening, d.created_by,
      (SELECT CASE WHEN sum(x.qty) > 0 THEN sum(x.moved) * 100 / sum(x.qty) END FROM doc_lines x JOIN items i ON i.id = x.item_id WHERE x.doc_id = d.id AND i.kind = 'stock') AS moved_pc, (SELECT CASE WHEN sum(qty) > 0 THEN sum(billed) * 100 / sum(qty) END FROM doc_lines WHERE doc_id = d.id) AS billed_pc
      FROM docs d JOIN parties p ON p.id = d.party_id WHERE ${W} ORDER BY d.date DESC, d.id DESC LIMIT ? OFFSET ?`, [...p, limit, off]);
    const s = ctx.get(`SELECT count(*) AS count, coalesce(sum(CASE WHEN d.status <> 'cancelled' THEN d.total END), 0) AS total, coalesce(sum(CASE WHEN d.status = 'posted' THEN d.total - d.settled END), 0) AS open FROM docs d JOIN parties p ON p.id = d.party_id WHERE ${W}`, p);
    return { rows: rows.map((r) => ({ ...r, state: stateOf(r, ctx.today) })), ...s };
  });
  view(`${mod}.get`, see, (ctx, a) => {
    const d = ctx.row('docs', id(a.id, 'Document'), 'Document');
    typeOf(ctx, d.type, mod); allow(ctx, d.type, 1);
    const lines = ctx.all('SELECT l.*, i.sku, i.name AS item, i.kind FROM doc_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.doc_id = ? ORDER BY l.pos', [d.id]);
    if (!ctx.can('accounts', 1) && !ctx.can('reports', 1)) for (const l of lines) if (TYPES[d.type].mod === 'sales') delete l.cost;
    return { ...d, transport: readJson(d.transport), export: readJson(d.export), einvoice: ctx.get('SELECT * FROM einvoices WHERE doc_id = ?', [d.id]) || null, eway: ctx.get('SELECT * FROM ewaybills WHERE doc_id = ? ORDER BY id DESC', [d.id]) || null, state: stateOf(d, ctx.today), type_name: TYPES[d.type].name, words: amountInWords(d.total), lines, party: ctx.row('parties', d.party_id, 'Party'), warehouse: ctx.val('SELECT name FROM warehouses WHERE id = ?', [d.warehouse_id]),
      project: ctx.val('SELECT name FROM projects WHERE id = ?', [d.project_id]), source: d.source_id ? ctx.get('SELECT id, type, no FROM docs WHERE id = ?', [d.source_id]) : null, next: ctx.all('SELECT id, type, no, status, total FROM docs WHERE source_id = ? ORDER BY id', [d.id]),
      matches: ctx.all(`SELECT m.id, m.amount, m.date, CASE WHEN m.dr_kind = 'doc' AND m.dr_id = ?1 THEN m.cr_kind ELSE m.dr_kind END AS kind, CASE WHEN m.dr_kind = 'doc' AND m.dr_id = ?1 THEN m.cr_id ELSE m.dr_id END AS other FROM matches m WHERE (m.dr_kind = 'doc' AND m.dr_id = ?1) OR (m.cr_kind = 'doc' AND m.cr_id = ?1) ORDER BY m.id`, [d.id])
        .map((m) => ({ ...m, ...(m.kind === 'pay' ? ctx.get('SELECT no, mode, ref FROM payments WHERE id = ?', [m.other]) : ctx.get('SELECT no, type FROM docs WHERE id = ?', [m.other])) })),
      journals: ctx.can('accounts', 1) ? ctx.all('SELECT id, no, date, kind FROM journals WHERE doc_type = ? AND doc_id = ? ORDER BY id', [d.type, d.id]) : [], history: ctx.all('SELECT at, user_name, summary FROM audit WHERE entity = ? AND entity_id = ? ORDER BY id', [d.type, d.id]) };
  });
  /** A new document filled in from the one before it, with only what is still left. */
  view(`${mod}.prefill`, edit, (ctx, a) => {
    const t = typeOf(ctx, a.type, mod), s = ctx.row('docs', id(a.source_id, 'Source'), 'Document');
    need(t.from?.includes(s.type), `A ${t.name.toLowerCase()} can’t be made from a ${TYPES[s.type].name.toLowerCase()}.`);
    need(READY[s.type].includes(s.status), `${s.no} is ${s.status}, so nothing can be made from it.`);
    const lines = sourceLines(ctx, s, a.type).map((l) => ({ ...l, left: remaining(l, l.srcType, a.type) })).filter((l) => l.left > 0)
      .map((l) => ({ source_line_id: l.id, item_id: l.item_id, account_id: l.account_id, description: l.description, hsn: l.hsn, unit: l.unit, qty: l.left, max: l.left, rate: l.rate, disc: l.disc, gst: l.gst }));
    need(lines.length, `Nothing is left on ${s.no} for that.`);
    return { type: a.type, source_id: s.id, source_no: s.no, party_id: s.party_id, party: ctx.val('SELECT name FROM parties WHERE id = ?', [s.party_id]), pos_state: s.pos_state, warehouse_id: s.warehouse_id, project_id: s.project_id, inclusive: s.inclusive, itc: s.itc, ref: a.type === 'bill' || a.type === 'dbn' ? '' : s.ref, terms: s.terms, notes: '', lines };
  });
  /** Vehicle and distance often come after the paper is posted, so they can be added then. */
  op(`${mod}.transport`, edit, (ctx, a) => { const d = ctx.row('docs', id(a.id, 'Document'), 'Document'); typeOf(ctx, d.type, mod); need(d.status !== 'cancelled', `${d.no} is cancelled.`); const now = readJson(d.transport), t = transport({ ...now, ...a.transport }); ctx.update('docs', d.id, { transport: t }); ctx.log(`${mod}.transport`, d.type, d.id, `${TYPES[d.type].name} ${d.no || 'draft'}: transport details changed`); });
  op(`${mod}.save`, edit, (ctx, a) => { typeOf(ctx, a.type, mod); return saveDoc(ctx, a.type, a); });
  /** A new draft with the same lines, dated today. */
  op(`${mod}.copy`, edit, (ctx, a) => {
    const d = ctx.row('docs', id(a.id, 'Document'), 'Document'); typeOf(ctx, d.type, mod);
    need(['quote', 'so', 'inv', 'po'].includes(d.type), `A ${TYPES[d.type].name.toLowerCase()} can’t be copied.`);
    return saveDoc(ctx, d.type, { party_id: d.party_id, pos_state: d.pos_state, warehouse_id: d.warehouse_id, project_id: d.project_id, inclusive: d.inclusive, notes: d.notes, terms: d.terms, lut: d.lut, lines: ctx.all('SELECT item_id, account_id, description, hsn, unit, qty, rate, disc, gst FROM doc_lines WHERE doc_id = ? ORDER BY pos', [d.id]) });
  });
  op(`${mod}.post`, [`${mod}:3`, 'stock:3'], (ctx, a) => { need(own.includes(ctx.row('docs', id(a.id, 'Document'), 'Document').type), 'Not handled here.'); return postDoc(ctx, a.id, a); });
  op(`${mod}.cancel`, edit, (ctx, a) => { need(own.includes(ctx.row('docs', id(a.id, 'Document'), 'Document').type), 'Not handled here.'); return cancelDoc(ctx, a.id, a.reason); });
  op(`${mod}.step`, `${mod}:2`, (ctx, a) => {
    const d = ctx.row('docs', id(a.id, 'Document'), 'Document');
    typeOf(ctx, d.type, mod);
    step(ctx, d, str(a.to, 'Step'));
    const now = ctx.val('SELECT status FROM docs WHERE id = ?', [d.id]);
    ctx.log(`${mod}.step`, d.type, d.id, `${TYPES[d.type].name} ${d.no} is now ${now}${a.note ? `: ${str(a.note, 'Note', { max: 200 })}` : ''}`);
    return { status: now };
  });
  /** What a customer owed, or a supplier was owed, before this system. Can be paid off like any invoice. */
  op(`${mod}.opening`, `${mod}:3`, (ctx, a) => {
    const sales = mod === 'sales', party = ctx.row('parties', id(a.party_id, 'Party'), sales ? 'Customer' : 'Supplier'), amt = money(a.amount, 'Amount', { min: 1 }), d = date(a.date, 'Date'), credit = bool(a.credit);
    need(sales ? party.is_customer : party.is_supplier, `${party.name} isn’t marked as a ${sales ? 'customer' : 'supplier'}.`);
    const type = sales ? (credit ? 'cn' : 'inv') : credit ? 'dbn' : 'bill', no = ctx.number(type, d);
    const n = ctx.insert('docs', { type, no, date: d, due_date: credit ? null : date(a.due_date, 'Due date', { def: d }), party_id: party.id, status: 'posted', ref: str(a.ref, 'Old number', { max: 60 }), pos_state: party.state || ctx.cfg.state, opening: 1, total: amt, notes: 'Opening balance', created_by: ctx.who, created_by_id: ctx.user?.id ?? null, created_at: ctx.now });
    const s = sales !== credit ? 1 : -1;
    post(ctx, { date: d, kind: 'opening', docType: type, docId: n, narration: `Opening balance, ${party.name}`, lines: [{ role: sales ? 'ar' : 'ap', dr: s * amt, party: party.id }, { role: 'opening', cr: s * amt }] });
    ctx.log(`${mod}.opening`, type, n, `Opening balance ${rupees(amt)}, ${party.name}`);
    return { id: n, no };
  });
}

export function walkIn(ctx) {
  return ctx.val("SELECT id FROM parties WHERE code = 'WALKIN'") || saveParty(ctx, { code: 'WALKIN', name: 'Walk-in customer', is_customer: 1, state: ctx.cfg.state }).id;
}
/** Counter sale: bill, take the money and hand over the goods in one step. */
op('sales.counter', ['sales:2', 'stock:3'], (ctx, a) => {
  const inside = Object.create(ctx, { can: { value: () => true }, must: { value: () => {} } }); // the counter may post its own sales, and nothing else
  const party = optId(a.party_id, 'Customer') || walkIn(ctx);
  const r = saveDoc(inside, 'inv', { party_id: party, warehouse_id: a.warehouse_id, date: ctx.today, due_date: ctx.today, pos_state: ctx.cfg.state, inclusive: true, notes: a.notes, lines: a.lines, counter: true, post: true });
  const paid = money(a.paid, 'Amount received', { def: r.total });
  if (paid < r.total) need(party !== walkIn(ctx), 'A walk-in customer has to pay in full. Choose a customer to leave part of it on credit.');
  if (paid) inside.call('payments.save', { side: 'customer', dir: 'in', party_id: party, account_id: a.account_id, amount: Math.min(paid, r.total), mode: a.mode, ref: a.ref, date: ctx.today, matches: [{ kind: 'doc', id: r.id, amount: Math.min(paid, r.total) }] });
  return { id: r.id, no: ctx.val('SELECT no FROM docs WHERE id = ?', [r.id]), total: r.total, change: Math.max(0, int(a.tendered, 'Cash given', { min: 0, def: paid }) - r.total) };
});
