// E-invoices, e-way bills, and the GST returns. The files made here follow the government's published
// formats: e-invoice schema 1.1, e-way bill bulk file 1.0.0621, and the GSTR-1 and GSTR-3B offline files.
// Uploading them and filing the return happen on the government's own portals, signed in as the business.
import { op, view } from './engine.js';
import { fail, need, str, id, date, month, bool, oneOf, money, sum, mulDiv, dmy, readDate, rupees, dayText, monthText, monthStart, monthEnd, monthOf, addMonths, addDays } from './util.js';

const R = (p) => p / 100, up = (s, n) => String(s || '').replace(/["\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, n); // rupees, and text the portals take
const J = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const SEE = ['accounts:1', 'sales:1', 'stock:1'], DO = ['accounts:2', 'sales:3', 'stock:3'];
const lines = (ctx, d) => ctx.all('SELECT l.*, i.kind, i.name AS item FROM doc_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.doc_id = ? ORDER BY l.pos', [d.id]);
const service = (l) => (l.hsn ? l.hsn.startsWith('99') : l.kind !== 'stock');
/** Units as the GST portals name them. */
const UQC = new Set('BAG BAL BDL BKL BOU BOX BTL BUN CAN CBM CCM CMS CTN DOZ DRM GGK GMS GRS GYD KGS KLR KME LTR MLT MTR MTS NOS PAC PCS PRS QTL ROL SET SQF SQM SQY TBS TGM THD TON TUB UGS UNT YDS'.split(' '));
const uqc = (u) => (UQC.has(u) ? u : 'OTH');
const LARGE = 10000000; // an invoice above 1 lakh to an unregistered buyer in another state is listed by itself
const supplyKind = (d, p) => (p.gst_kind === 'overseas' ? (d.igst ? 'EXPWP' : 'EXPWOP') : p.gst_kind === 'sez' ? (d.igst ? 'SEZWP' : 'SEZWOP') : p.gst_kind === 'deemed' ? 'DEXP' : p.gstin ? 'B2B' : 'B2C');

function seller(ctx, bad) {
  const c = ctx.cfg, name = c.legal_name || c.name;
  if (!c.gst_registered || !c.gstin) bad.push('Your own GSTIN is missing. Add it in Settings.');
  if (!c.address) bad.push('Your address is missing in Settings.');
  if (!c.city) bad.push('Your town or city is missing in Settings.');
  if (!c.pin) bad.push('Your PIN code is missing in Settings.');
  if (name.length < 3) bad.push('Your company’s name needs at least 3 letters.');
  return { name, addr: c.address.replace(/\n+/g, ', '), city: c.city, pin: +c.pin, state: String(c.state) };
}
const halves = (a) => { a = up(a.replace(/\n+/g, ', '), 200); if (a.length <= 100) return [a, '']; const cut = Math.max(a.lastIndexOf(',', 99), a.lastIndexOf(' ', 99), 60); return [a.slice(0, cut).trim(), a.slice(cut).replace(/^[,\s]+/, '').slice(0, 100)]; };
const addr = (o, a) => { const [x, y] = halves(a); o.Addr1 = x; if (y.length >= 3) o.Addr2 = y; return o; };

// ---- e-invoices --------------------------------------------------------------------------------------
/** One invoice or credit note in the government's e-invoice format, and what is missing for it. */
export function einvoice(ctx, d) {
  const bad = [], c = ctx.cfg, p = ctx.row('parties', d.party_id, 'Customer'), me = seller(ctx, bad), kind = supplyKind(d, p), abroad = p.gst_kind === 'overseas', t = J(d.transport), ex = J(d.export);
  if (kind === 'B2C') bad.push('The customer has no GSTIN. E-invoices are only for registered customers and exports.');
  if (!p.address) bad.push('The customer’s address is missing.');
  if (!p.city) bad.push('The customer’s town or city is missing.');
  if (!abroad && !p.pin) bad.push('The customer’s PIN code is missing.');
  if (!/^[A-Z1-9][A-Z0-9/-]{0,15}$/i.test(d.no || '')) bad.push('The number can have 16 letters, digits, hyphens and slashes at most, and can’t start with 0.');
  const items = lines(ctx, d).map((l, i) => {
    if (!/^(\d{4}|\d{6}|\d{8})$/.test(l.hsn)) bad.push(`${l.description.slice(0, 40)}: the HSN or SAC code has to have 4, 6 or 8 digits.`);
    // Rates that include GST are turned back into rates before GST, since the format wants those.
    const gross = d.inclusive ? (l.disc < 10000 ? mulDiv(l.taxable, 10000, 10000 - l.disc) : l.taxable) : l.gross, svc = service(l);
    return { SlNo: String(i + 1), PrdDesc: up(l.description, 300), IsServc: svc ? 'Y' : 'N', HsnCd: l.hsn, Qty: l.qty / 1000, Unit: uqc(l.unit), UnitPrice: d.inclusive ? Math.round((gross * 1e4) / l.qty) / 1000 : R(l.rate), TotAmt: R(gross), Discount: R(gross - l.taxable), PreTaxVal: 0, AssAmt: R(l.taxable), GstRt: l.gst / 100,
      IgstAmt: R(l.igst), CgstAmt: R(l.cgst), SgstAmt: R(l.sgst), CesRt: 0, CesAmt: 0, CesNonAdvlAmt: 0, StateCesRt: 0, StateCesAmt: 0, StateCesNonAdvlAmt: 0, OthChrg: 0, TotItemVal: R(l.amount) };
  });
  const [Gstin, Stcd, Pin] = abroad ? ['URP', '96', 999999] : [p.gstin, p.gstin.slice(0, 2), +p.pin], name = up(p.name, 100);
  if (name.length < 3) bad.push('The customer’s name needs at least 3 letters.');
  const out = { Version: '1.1', TranDtls: { TaxSch: 'GST', SupTyp: kind, RegRev: 'N', EcmGstin: null, IgstOnIntra: 'N' }, DocDtls: { Typ: d.type === 'cn' ? 'CRN' : 'INV', No: d.no, Dt: dmy(d.date) },
    SellerDtls: addr({ Gstin: c.gstin, LglNm: up(me.name, 100), TrdNm: up(c.name, 100), Loc: up(me.city, 50), Pin: me.pin, Stcd: me.state }, me.addr), BuyerDtls: addr({ Gstin, LglNm: name, TrdNm: name, Pos: abroad ? '96' : d.pos_state, Loc: up(p.city, 100), Pin, Stcd }, p.address), ItemList: items,
    ValDtls: { AssVal: R(d.taxable), CgstVal: R(d.cgst), SgstVal: R(d.sgst), IgstVal: R(d.igst), CesVal: 0, StCesVal: 0, Discount: 0, OthChrg: 0, RndOffAmt: R(d.round_off), TotInvVal: R(d.total) } };
  const digits = (s) => s.replace(/\D/g, '').slice(-10);
  if (digits(p.phone).length >= 6 && !abroad) out.BuyerDtls.Ph = digits(p.phone);
  if (p.email.length >= 6) out.BuyerDtls.Em = p.email;
  if (digits(c.phone).length >= 6) out.SellerDtls.Ph = digits(c.phone);
  const w = d.warehouse_id && ctx.get('SELECT * FROM warehouses WHERE id = ?', [d.warehouse_id]);
  if (w?.address && w.city && w.pin && w.address !== c.address) out.DispDtls = addr({ Nm: up(me.name, 100), Loc: up(w.city, 100), Pin: +w.pin, Stcd: me.state }, w.address);
  if (p.ship_address && p.ship_city && p.ship_pin) out.ShipDtls = addr({ LglNm: up(p.ship_name || p.name, 100), Loc: up(p.ship_city, 100), Pin: +p.ship_pin, Stcd: p.ship_state || Stcd }, p.ship_address);
  if (d.type === 'cn' && d.source_id) { const o = ctx.get('SELECT no, date FROM docs WHERE id = ?', [d.source_id]); if (o) out.RefDtls = { PrecDocDtls: [{ InvNo: o.no, InvDt: dmy(o.date) }] }; }
  if (kind.startsWith('EXP') || kind.startsWith('SEZ')) out.ExpDtls = { ...(ex.bill ? { ShipBNo: ex.bill } : {}), ...(ex.date ? { ShipBDt: dmy(ex.date) } : {}), ...(ex.port ? { Port: ex.port } : {}), RefClm: 'N', ...(p.country ? { CntCode: p.country } : {}) };
  if (d.type === 'inv' && (t.vehicle || t.id) && items.some((i) => i.IsServc === 'N') && !ctx.get("SELECT 1 FROM ewaybills WHERE doc_id = ? AND status = 'active'", [d.id])) out.EwbDtls = { ...(t.id ? { TransId: t.id } : {}), ...(t.name?.length >= 3 ? { TransName: t.name } : {}), ...(t.vehicle || t.mode ? { TransMode: t.mode || '1' } : {}), Distance: t.km || 0, ...(t.doc ? { TransDocNo: t.doc, ...(t.doc_date ? { TransDocDt: dmy(t.doc_date) } : {}) } : {}), ...(t.vehicle ? { VehNo: t.vehicle, VehType: t.odc ? 'O' : 'R' } : {}) };
  return { json: out, problems: bad };
}
const NEEDS = "d.type IN ('inv', 'cn') AND d.status IN ('posted', 'cancelled') AND d.opening = 0 AND (p.gstin <> '' OR p.gst_kind = 'overseas')";
view('einvoice.list', SEE, (ctx, a) => {
  const from = date(a.from, 'From', { def: addDays(ctx.today, -60) }), to = date(a.to, 'To', { def: ctx.today }), st = oneOf(a.state, 'Show', ['todo', 'sent', 'done', 'cancelled', 'all'], 'all'), q = `%${str(a.q, 'Search')}%`;
  const rows = ctx.all(`SELECT d.*, p.name AS party, p.gstin, e.status AS estate, e.irn, e.ack_no, e.ack_at, e.cancelled_at AS ecancelled FROM docs d JOIN parties p ON p.id = d.party_id LEFT JOIN einvoices e ON e.doc_id = d.id WHERE ${NEEDS} AND d.date BETWEEN ? AND ? AND (d.no LIKE ? OR p.name LIKE ? OR p.gstin LIKE ?) AND (d.status = 'posted' OR e.doc_id IS NOT NULL) ORDER BY d.date DESC, d.id DESC LIMIT 3000`, [from, to, q, q, q]);
  const out = rows.map((d) => { const state = d.estate || 'todo', x = state === 'todo' || state === 'sent' ? einvoice(ctx, d) : null; return { id: d.id, type: d.type, no: d.no, date: d.date, party: d.party, gstin: d.gstin, total: d.total, state, irn: d.irn, ack_no: d.ack_no, ack_at: d.ack_at, problems: x?.problems || [], late: state !== 'done' && state !== 'cancelled' && addDays(d.date, 30) < ctx.today, age: ctx.today > d.date ? Math.round((Date.parse(ctx.today) - Date.parse(d.date)) / 864e5) : 0, can_cancel: state === 'done' && hoursSince(ctx, d.ack_at) < 24 }; });
  return { rows: st === 'all' ? out : out.filter((r) => r.state === st), counts: Object.fromEntries(['todo', 'sent', 'done', 'cancelled'].map((k) => [k, out.filter((r) => r.state === k).length])), ready: out.filter((r) => r.state === 'todo' && !r.problems.length).length, on: ctx.cfg.einv_on };
});
const hoursSince = (ctx, at) => { const d = readDate(at), tm = /(\d\d):(\d\d)/.exec(at || ''); if (!d) return 1e9; return (Date.parse(ctx.now) - Date.parse(`${d}T${tm ? tm[0] : '00:00'}:00+05:30`)) / 36e5; };
const many = (a) => { const l = [].concat(a.ids ?? a.id ?? []).map((x) => id(x, 'Document')); need(l.length && l.length <= 1000, 'Choose between 1 and 1,000.'); return [...new Set(l)]; };
/** The file to upload under "Bulk upload" on the e-invoice portal. Marks each as handed over. */
op('einvoice.file', DO, (ctx, a) => {
  const out = [], errors = [];
  for (const n of many(a)) {
    const d = ctx.row('docs', n, 'Document');
    need(['inv', 'cn'].includes(d.type) && d.status === 'posted' && !d.opening, `${d.no || 'That draft'} can’t have an e-invoice.`);
    const e = ctx.get('SELECT status FROM einvoices WHERE doc_id = ?', [d.id]);
    if (e?.status === 'done') { errors.push({ id: d.id, no: d.no, problems: ['It already has an e-invoice.'] }); continue; }
    if (e?.status === 'cancelled') { errors.push({ id: d.id, no: d.no, problems: ['Its e-invoice was cancelled, and the portal won’t take the same number again.'] }); continue; }
    const x = einvoice(ctx, d);
    if (x.problems.length) errors.push({ id: d.id, no: d.no, problems: x.problems });
    else { out.push(x.json); if (!bool(a.look)) ctx.run("INSERT INTO einvoices (doc_id, status, at, by) VALUES (?, 'sent', ?, ?) ON CONFLICT (doc_id) DO UPDATE SET at = excluded.at, by = excluded.by", [d.id, ctx.now, ctx.who]); }
  }
  if (out.length && !bool(a.look)) ctx.log('einvoice.file', 'einvoice', null, `E-invoice file made for ${out.length} ${out.length === 1 ? 'paper' : 'papers'}`);
  return { name: `einvoice-${ctx.cfg.gstin || 'draft'}-${ctx.today}.json`, data: out, errors };
});
function record(ctx, d, r) {
  const irn = str(r.irn, 'IRN', { max: 64 }).toLowerCase(), was = ctx.get('SELECT * FROM einvoices WHERE doc_id = ?', [d.id]);
  need(d.status === 'posted', `${d.no} isn’t posted.`);
  need(/^[0-9a-f]{64}$/.test(irn), 'An IRN has 64 letters and digits.');
  if (was?.status === 'done' && was.irn !== irn) fail(`${d.no} already has a different e-invoice.`, 409);
  const v = [d.id, irn, str(r.ack_no, 'Acknowledgement number', { max: 20 }), str(r.ack_at, 'Acknowledgement date', { max: 30 }), str(r.qr, 'QR code', { max: 6000 }) || was?.qr || '', ctx.now, ctx.who];
  ctx.run("INSERT INTO einvoices (doc_id, status, irn, ack_no, ack_at, qr, at, by) VALUES (?, 'done', ?, ?, ?, ?, ?, ?) ON CONFLICT (doc_id) DO UPDATE SET status = 'done', irn = excluded.irn, ack_no = excluded.ack_no, ack_at = excluded.ack_at, qr = excluded.qr, at = excluded.at, by = excluded.by", v);
  ctx.log('einvoice.record', d.type, d.id, `E-invoice recorded for ${d.no}`);
}
op('einvoice.record', DO, (ctx, a) => { const d = ctx.row('docs', id(a.id, 'Document'), 'Document'); need(['inv', 'cn'].includes(d.type), 'Only invoices and credit notes have e-invoices.'); record(ctx, d, a); });
/** The part of a signed QR code or invoice that says what it is about. */
export function unsign(jwt) {
  try {
    const b = String(jwt).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4)), t = new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))), o = JSON.parse(t);
    return typeof o.data === 'string' ? JSON.parse(o.data) : o.data || o;
  } catch { return null; }
}
/** Reads what the portal gives back after an upload, in any of the shapes it comes in. */
op('einvoice.receive', DO, (ctx, a) => {
  const list = [], walk = (o, depth = 0) => { if (!o || depth > 6) return; if (typeof o === 'string') { if (/^\s*[[{]/.test(o)) try { walk(JSON.parse(o), depth + 1); } catch { /* not JSON inside */ } return; } if (Array.isArray(o)) return o.forEach((x) => walk(x, depth + 1)); if (typeof o === 'object') { const k = Object.keys(o).find((x) => /^irn$/i.test(x)); if (k && typeof o[k] === 'string') list.push(o); else Object.values(o).forEach((x) => walk(x, depth + 1)); } };
  walk(a.data);
  need(list.length, 'No e-invoices were found in that file. Choose the JSON file the portal gives you after an upload.');
  const get = (o, ...n) => { for (const k of Object.keys(o)) if (n.includes(k.toLowerCase().replace(/[^a-z]/g, ''))) return o[k]; return undefined; }, done = [], skipped = [];
  for (const o of list) {
    const qr = String(get(o, 'signedqrcode', 'qrcode') || ''), s = unsign(qr) || unsign(get(o, 'signedinvoice')) || {}, dd = s.DocDtls || o.DocDtls || {}, no = String(s.DocNo || dd.No || get(o, 'docno', 'documentnumber', 'invoiceno') || ''), typ = String(s.DocTyp || dd.Typ || get(o, 'doctyp', 'doctype') || 'INV').toUpperCase(), mine = s.SellerGstin || s.SellerDtls?.Gstin;
    if (mine && mine !== ctx.cfg.gstin) { skipped.push(`${no || 'One'}: made for another GSTIN`); continue; }
    const d = no && ctx.get("SELECT * FROM docs WHERE no = ? AND type = ?", [no, typ === 'CRN' ? 'cn' : 'inv']);
    if (!d) { skipped.push(`${no || String(get(o, 'irn')).slice(0, 12)}: no such invoice here`); continue; }
    if (s.TotInvVal !== undefined && Math.abs(Math.round(s.TotInvVal * 100) - d.total) > 100) { skipped.push(`${no}: its total differs from the one here`); continue; }
    try { record(ctx, d, { irn: get(o, 'irn'), ack_no: String(get(o, 'ackno') ?? ''), ack_at: String(get(o, 'ackdt', 'ackdate') ?? s.IrnDt ?? ''), qr }); done.push(d.no); } catch (e) { if (!e.status) throw e; skipped.push(`${no}: ${e.message}`); continue; }
    const ewb = String(get(o, 'ewbno', 'ewaybillno') || '');
    if (/^\d{12}$/.test(ewb) && !ctx.get('SELECT 1 FROM ewaybills WHERE no = ?', [ewb])) saveEway(ctx, d, { no: ewb, date: readDate(get(o, 'ewbdt', 'ewaybilldate')) || ctx.today, valid_to: readDate(get(o, 'ewbvalidtill', 'validupto')) });
  }
  return { done, skipped };
});
op('einvoice.cancel', DO, (ctx, a) => {
  const d = ctx.row('docs', id(a.id, 'Document'), 'Document'), e = ctx.get("SELECT * FROM einvoices WHERE doc_id = ? AND status = 'done'", [d.id]) || fail(`${d.no} has no e-invoice to cancel.`, 409);
  need(hoursSince(ctx, e.ack_at) < 48 || bool(a.sure), `The portal only cancels an e-invoice within 24 hours, and ${d.no}’s is older. Make a credit note instead.`);
  ctx.run("UPDATE einvoices SET status = 'cancelled', cancelled_at = ?, cancel_reason = ? WHERE doc_id = ?", [ctx.now, str(a.reason, 'Reason', { req: true, max: 100 }), d.id]);
  ctx.log('einvoice.cancel', d.type, d.id, `E-invoice for ${d.no} recorded as cancelled: ${str(a.reason, 'Reason')}`);
});
/** Takes back "handed over", for a file that was never uploaded or was turned down. */
op('einvoice.reset', DO, (ctx, a) => { const d = ctx.row('docs', id(a.id, 'Document'), 'Document'); need(ctx.get("SELECT 1 FROM einvoices WHERE doc_id = ? AND status = 'sent'", [d.id]), `${d.no} isn’t waiting for an answer.`); ctx.run('DELETE FROM einvoices WHERE doc_id = ?', [d.id]); });

// ---- e-way bills -----------------------------------------------------------------------------------------
export const validFor = (km, odc) => Math.max(1, Math.ceil((km || 1) / (odc ? 20 : 200)));
export function eway(ctx, d) {
  const bad = [], c = ctx.cfg, p = ctx.row('parties', d.party_id, 'Customer'), me = seller(ctx, bad), t = J(d.transport), ls = lines(ctx, d).filter((l) => !service(l)), abroad = p.gst_kind === 'overseas', w = d.warehouse_id && ctx.get('SELECT * FROM warehouses WHERE id = ?', [d.warehouse_id]), own = w?.address && w.city && w.pin ? w : null, ship = p.ship_address && p.ship_city && p.ship_pin;
  if (!ls.length) bad.push('There are no goods on it.');
  for (const l of ls) if (!/^(\d{4}|\d{6}|\d{8})$/.test(l.hsn)) bad.push(`${l.description.slice(0, 40)}: the HSN code has to have 4, 6 or 8 digits.`);
  const to = ship ? { a: p.ship_address, city: p.ship_city, pin: p.ship_pin, state: p.ship_state || p.state } : { a: p.address, city: p.city, pin: p.pin, state: p.state || c.state };
  if (!abroad) { if (!to.a) bad.push('The customer’s address is missing.'); if (!to.city) bad.push('The customer’s town or city is missing.'); if (!to.pin) bad.push('The customer’s PIN code is missing.'); }
  const mode = +(t.mode || 1);
  if (mode === 1 && !t.vehicle && !t.id) bad.push('Add the vehicle number, or the transporter’s ID.');
  if (mode > 1 && !t.doc) bad.push('Add the railway receipt, airway bill or bill of lading number.');
  if (ls.length > 250) bad.push('An e-way bill can list 250 items at most.');
  const [f1, f2] = halves(own ? own.address : me.addr), [t1, t2] = halves(to.a || ''), s = (k) => R(sum(ls, k)), main = [...ls].sort((x, y) => y.taxable - x.taxable)[0];
  const json = { userGstin: c.gstin, supplyType: 'O', subSupplyType: abroad ? 3 : d.type === 'dn' ? 8 : 1, subSupplyDesc: d.type === 'dn' && !abroad ? 'Delivery before invoice' : '', docType: d.type === 'dn' ? 'CHL' : 'INV', docNo: d.no, docDate: dmy(d.date), transType: ship && own ? 4 : ship ? 2 : own ? 3 : 1,
    fromGstin: c.gstin, fromTrdName: up(me.name, 100), fromAddr1: f1, fromAddr2: f2, fromPlace: up(own ? own.city : me.city, 50), fromPincode: own ? +own.pin : me.pin, fromStateCode: +me.state, actualFromStateCode: +me.state,
    toGstin: p.gstin || 'URP', toTrdName: up(p.name, 100), toAddr1: t1, toAddr2: t2, toPlace: up(to.city, 50), toPincode: abroad ? 999999 : +to.pin, toStateCode: +(p.gstin ? p.gstin.slice(0, 2) : abroad ? 99 : p.state || c.state), actualToStateCode: abroad ? 99 : +to.state,
    totalValue: s('taxable'), cgstValue: s('cgst'), sgstValue: s('sgst'), igstValue: s('igst'), cessValue: 0, TotNonAdvolVal: 0, OthValue: R(d.round_off), totInvValue: R(sum(ls, 'amount') + d.round_off), transMode: t.vehicle || t.doc ? mode : '', transDistance: t.km || 0, transporterName: up(t.name, 100), transporterId: t.id || '', transDocNo: t.doc || '', transDocDate: t.doc_date ? dmy(t.doc_date) : '', vehicleNo: t.vehicle || '', vehicleType: t.vehicle ? (t.odc ? 'O' : 'R') : '',
    mainHsnCode: main?.hsn || '', itemList: ls.map((l, i) => ({ itemNo: i + 1, productName: up(l.item || l.description, 100), productDesc: up(l.description, 100), hsnCode: l.hsn, quantity: l.qty / 1000, qtyUnit: uqc(l.unit), taxableAmount: R(l.taxable), sgstRate: l.igst ? 0 : l.gst / 200, cgstRate: l.igst ? 0 : l.gst / 200, igstRate: l.igst ? l.gst / 100 : 0, cessRate: 0, cessNonAdvol: 0 })) };
  return { json, problems: bad };
}
const GOODS = "EXISTS (SELECT 1 FROM doc_lines l JOIN items i ON i.id = l.item_id WHERE l.doc_id = d.id AND i.kind = 'stock')";
view('eway.list', SEE, (ctx, a) => {
  const from = date(a.from, 'From', { def: addDays(ctx.today, -60) }), to = date(a.to, 'To', { def: ctx.today }), st = oneOf(a.state, 'Show', ['todo', 'active', 'ended', 'all'], 'all'), q = `%${str(a.q, 'Search')}%`;
  // An invoice made from a delivery that already travelled with an e-way bill doesn't need its own.
  const rows = ctx.all(`SELECT d.*, p.name AS party, p.gstin, e.no AS ewb, e.date AS ewb_date, e.valid_to, e.vehicle AS ewb_vehicle, e.status AS estate FROM docs d JOIN parties p ON p.id = d.party_id LEFT JOIN ewaybills e ON e.id = (SELECT max(id) FROM ewaybills WHERE doc_id = d.id)
    WHERE d.type IN ('inv', 'dn') AND d.status = 'posted' AND d.opening = 0 AND d.counter = 0 AND d.date BETWEEN ? AND ? AND ${GOODS} AND (d.no LIKE ? OR p.name LIKE ? OR e.no LIKE ?) AND (e.id IS NOT NULL OR (d.total > ? AND NOT (d.type = 'inv' AND d.source_id IS NOT NULL AND (SELECT type FROM docs WHERE id = d.source_id) = 'dn') )) ORDER BY d.date DESC, d.id DESC LIMIT 3000`, [from, to, q, q, q, ctx.cfg.eway_min]);
  const out = rows.map((d) => { const t = J(d.transport), state = d.estate === 'active' ? (d.valid_to && d.valid_to < ctx.today ? 'ended' : 'active') : 'todo'; return { id: d.id, type: d.type, no: d.no, date: d.date, party: d.party, total: d.total, km: t.km || 0, vehicle: d.ewb_vehicle || t.vehicle || '', transporter: t.name || t.id || '', state, ewb: d.estate === 'active' ? d.ewb : '', valid_to: d.estate === 'active' ? d.valid_to : null, was: d.estate === 'cancelled' ? d.ewb : '', problems: state === 'todo' ? eway(ctx, d).problems : [], transport: t }; });
  return { rows: st === 'all' ? out : out.filter((r) => r.state === st), counts: Object.fromEntries(['todo', 'active', 'ended'].map((k) => [k, out.filter((r) => r.state === k).length])), min: ctx.cfg.eway_min };
});
op('eway.file', DO, (ctx, a) => {
  const out = [], errors = [];
  for (const n of many(a)) {
    const d = ctx.row('docs', n, 'Document');
    need(['inv', 'dn'].includes(d.type) && d.status === 'posted', `${d.no || 'That draft'} can’t have an e-way bill.`);
    const x = eway(ctx, d);
    if (ctx.get("SELECT 1 FROM ewaybills WHERE doc_id = ? AND status = 'active'", [d.id])) x.problems.unshift('It already has an e-way bill.');
    if (x.problems.length) errors.push({ id: d.id, no: d.no, problems: x.problems }); else out.push(x.json);
  }
  if (out.length) ctx.log('eway.file', 'eway', null, `E-way bill file made for ${out.length} ${out.length === 1 ? 'paper' : 'papers'}`);
  return { name: `eway-${ctx.cfg.gstin || 'draft'}-${ctx.today}.json`, data: { version: '1.0.0621', billLists: out }, errors };
});
function saveEway(ctx, d, a) {
  const no = str(a.no, 'E-way bill number', { max: 15 }).replace(/\s/g, ''), t = J(d.transport), on = date(a.date, 'Date', { def: ctx.today });
  need(/^\d{12}$/.test(no), 'An e-way bill number has 12 digits.');
  if (ctx.get("SELECT 1 FROM ewaybills WHERE doc_id = ? AND status = 'active'", [d.id])) fail(`${d.no} already has an e-way bill.`, 409);
  if (ctx.get('SELECT 1 FROM ewaybills WHERE no = ?', [no])) fail(`E-way bill ${no} is already recorded.`, 409);
  const valid = date(a.valid_to, 'Valid until', { req: false }) || (t.vehicle || a.vehicle ? addDays(on, validFor(t.km, t.odc)) : null);
  ctx.insert('ewaybills', { doc_id: d.id, no, date: on, valid_to: valid, vehicle: str(a.vehicle, 'Vehicle number', { max: 20 }).toUpperCase() || t.vehicle || '', at: ctx.now, by: ctx.who });
  ctx.log('eway.record', d.type, d.id, `E-way bill ${no} recorded for ${d.no}`);
}
op('eway.record', DO, (ctx, a) => { const d = ctx.row('docs', id(a.id, 'Document'), 'Document'); need(['inv', 'dn'].includes(d.type) && d.status === 'posted', 'Only posted invoices and deliveries have e-way bills.'); saveEway(ctx, d, a); });
op('eway.cancel', DO, (ctx, a) => { const d = ctx.row('docs', id(a.id, 'Document'), 'Document'), e = ctx.get("SELECT * FROM ewaybills WHERE doc_id = ? AND status = 'active'", [d.id]) || fail(`${d.no} has no e-way bill.`, 409); ctx.run("UPDATE ewaybills SET status = 'cancelled', cancelled_at = ? WHERE id = ?", [ctx.now, e.id]); ctx.log('eway.cancel', d.type, d.id, `E-way bill ${e.no} for ${d.no} recorded as cancelled`); });

// ---- the returns -------------------------------------------------------------------------------------------
/** The months a return covers. Quarterly filers file for the quarter, named by its last month. */
const span = (ctx, period) => (ctx.cfg.gst_quarterly ? [addMonths(period, -2), period] : [period, period]);
const lastOf = (ctx, m) => (ctx.cfg.gst_quarterly ? addMonths(m, (3 - (+m.slice(5, 7) % 3)) % 3) : m);
export function dueDate(ctx, kind, period) { const next = addMonths(period, 1); return `${next}-${kind === 'gstr1' ? (ctx.cfg.gst_quarterly ? '13' : '11') : ctx.cfg.gst_quarterly ? '22' : '20'}`; }
const T4 = ['taxable', 'igst', 'cgst', 'sgst'], zero = () => ({ taxable: 0, igst: 0, cgst: 0, sgst: 0 }), plus = (o, l, s = 1) => { for (const k of T4) o[k] += s * l[k]; return o; };

/** Everything sold or bought in the period, sorted into the return's tables. Money stays in paise here. */
function gather(ctx, period) {
  const [a, b] = span(ctx, period), from = monthStart(a), to = monthEnd(b), home = String(ctx.cfg.state);
  const docs = ctx.all("SELECT d.*, p.name AS party, p.gstin, p.gst_kind FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type IN ('inv', 'cn') AND d.status = 'posted' AND d.opening = 0 AND d.date BETWEEN ? AND ? ORDER BY d.date, d.id", [from, to]);
  const all = new Map(); for (const l of ctx.all("SELECT l.*, i.kind, d.type FROM doc_lines l JOIN docs d ON d.id = l.doc_id LEFT JOIN items i ON i.id = l.item_id WHERE d.type IN ('inv', 'cn') AND d.status = 'posted' AND d.opening = 0 AND d.date BETWEEN ? AND ? ORDER BY l.doc_id, l.pos", [from, to])) { if (!all.has(l.doc_id)) all.set(l.doc_id, []); all.get(l.doc_id).push(l); }
  const g = { from, to, home, b2b: [], b2cl: [], b2cs: new Map(), exp: [], cdnr: [], cdnur: [], nil: new Map(), hsn: { b2b: new Map(), b2c: new Map() }, taxed: zero(), zeroRated: zero(), nilTotal: 0, unreg: new Map(), warn: [], errors: [], docs: docs.length };
  const rates = (ls) => { const m = new Map(); for (const l of ls) { const r = m.get(l.gst) || { rt: l.gst, ...zero() }; plus(r, l); m.set(l.gst, r); } return [...m.values()].sort((x, y) => x.rt - y.rt); };
  for (const d of docs) {
    const ls = all.get(d.id) || [], s = d.type === 'inv' ? 1 : -1, kind = supplyKind(d, d), away = d.pos_state !== home, zr = kind.startsWith('SEZ') || kind.startsWith('EXP'), taxed = zr ? ls : ls.filter((l) => l.gst > 0), nil = zr ? [] : ls.filter((l) => !l.gst), row = { id: d.id, type: d.type, no: d.no, date: d.date, party: d.party, gstin: d.gstin, pos: d.pos_state, val: d.total, kind, rows: rates(taxed), ...taxed.reduce((o, l) => plus(o, l), zero()) };
    if (nil.length) { const k = `${away ? 'INTR' : 'INTRA'}${d.gstin ? 'B2B' : 'B2C'}`, v = s * sum(nil, 'taxable'); g.nil.set(k, (g.nil.get(k) || 0) + v); g.nilTotal += v; }
    for (const l of ls) {
      const svc = service(l), side = d.gstin ? g.hsn.b2b : g.hsn.b2c, u = svc ? 'NA' : uqc(l.unit), k = `${l.hsn}|${u}|${l.gst}`, r = side.get(k) || { hsn: l.hsn, uqc: u, gst: l.gst, desc: l.description, qty: 0, ...zero() };
      if (!svc) r.qty += s * l.qty; plus(r, l, s); side.set(k, r);
      if (!l.hsn) g.errors.push(`${d.no}: ${l.description.slice(0, 40)} has no HSN or SAC code.`); else if (!/^(\d{4}|\d{6}|\d{8})$/.test(l.hsn)) g.errors.push(`${d.no}: the code ${l.hsn} has to have 4, 6 or 8 digits.`);
      if (u === 'OTH') g.warn.push(`The unit ${l.unit || 'left empty'} isn’t one of the GST units, so it goes in as OTH.`);
    }
    for (const l of taxed) { if (zr) plus(g.zeroRated, l, s); else plus(g.taxed, l, s); }
    if (!zr && !d.gstin && away) { const o = g.unreg.get(d.pos_state) || zero(); for (const l of taxed) plus(o, l, s); g.unreg.set(d.pos_state, o); }
    if (!taxed.length) continue;
    const src = d.type === 'cn' && d.source_id ? ctx.get('SELECT total, pos_state FROM docs WHERE id = ?', [d.source_id]) : null, large = (x) => x.pos_state !== home && x.total > LARGE;
    if (kind.startsWith('EXP')) (d.type === 'inv' ? g.exp : g.cdnur).push({ ...row, ship: J(d.export) });
    else if (d.gstin) (d.type === 'inv' ? g.b2b : g.cdnr).push(row);
    else if (d.type === 'inv' ? large(d) : src && large(src)) (d.type === 'inv' ? g.b2cl : g.cdnur).push(row);
    else for (const x of row.rows) { const k = `${d.pos_state}|${x.rt}`, r = g.b2cs.get(k) || { pos: d.pos_state, rt: x.rt, ...zero() }; plus(r, x, s); g.b2cs.set(k, r); }
    if (!/^[A-Z1-9][A-Z0-9/-]{0,15}$/i.test(d.no)) g.errors.push(`${d.no}: the number is longer than 16 characters, or has a sign the portal doesn’t take.`);
  }
  // Table 13: which numbers were given out, and how many of them were cancelled.
  g.series = ctx.all("SELECT type, substr(no, 1, length(no) - 4) AS stem, min(no) AS first, max(no) AS last, count(*) AS made, sum(status = 'cancelled') AS cancelled FROM docs WHERE type IN ('inv', 'cn') AND no IS NOT NULL AND status <> 'draft' AND opening = 0 AND date BETWEEN ? AND ? GROUP BY type, stem ORDER BY type DESC, first", [from, to]);
  g.warn = [...new Set(g.warn)]; g.errors = [...new Set(g.errors)];
  const bills = ctx.all("SELECT d.*, p.name AS party, p.gstin FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type IN ('bill', 'dbn') AND d.status = 'posted' AND d.opening = 0 AND d.date BETWEEN ? AND ?", [from, to]);
  g.itc = bills.filter((d) => d.itc).reduce((o, d) => plus(o, d, d.type === 'bill' ? 1 : -1), zero());
  // Money spent straight from the bank can carry GST too; the ledger has the whole of it.
  const led = Object.fromEntries(ctx.all("SELECT a.role, sum(l.debit - l.credit) AS v FROM journal_lines l JOIN journals j ON j.id = l.journal_id JOIN accounts a ON a.id = l.account_id WHERE a.role IN ('gst_in_i', 'gst_in_c', 'gst_in_s') AND j.kind <> 'gst' AND j.kind <> 'opening' AND j.date BETWEEN ? AND ? GROUP BY a.role", [from, to]).map((r) => [r.role, r.v]));
  g.other = { igst: (led.gst_in_i || 0) - g.itc.igst, cgst: (led.gst_in_c || 0) - g.itc.cgst, sgst: (led.gst_in_s || 0) - g.itc.sgst };
  const free = ctx.get("SELECT coalesce(sum(CASE WHEN d.pos_state <> ?1 THEN CASE d.type WHEN 'bill' THEN l.taxable ELSE -l.taxable END END), 0) AS inter, coalesce(sum(CASE WHEN d.pos_state = ?1 THEN CASE d.type WHEN 'bill' THEN l.taxable ELSE -l.taxable END END), 0) AS intra FROM doc_lines l JOIN docs d ON d.id = l.doc_id WHERE d.type IN ('bill', 'dbn') AND d.status = 'posted' AND d.opening = 0 AND l.gst = 0 AND d.date BETWEEN ?2 AND ?3", [home, from, to]);
  g.free = free;
  return g;
}
const itm = (r, i, away) => ({ num: i + 1, itm_det: { rt: r.rt / 100, txval: R(r.taxable), ...(away ? { iamt: R(r.igst) } : { camt: R(r.cgst), samt: R(r.sgst) }), csamt: 0 } });
const fp = (p) => p.slice(5) + p.slice(0, 4), D = (d) => dmy(d, '-');
function gstr1(ctx, period, g) {
  const out = { gstin: ctx.cfg.gstin, fp: fp(period), version: 'GST3.2.4', hash: 'hash' }, by = (rows, k, make) => { const m = new Map(); for (const r of rows) { if (!m.has(r[k])) m.set(r[k], []); m.get(r[k]).push(make(r)); } return [...m]; }, IT = { B2B: 'R', DEXP: 'DE', SEZWP: 'SEWP', SEZWOP: 'SEWOP' };
  const isI = (r) => r.pos !== g.home || r.kind.startsWith('SEZ');
  if (g.b2b.length) out.b2b = by(g.b2b, 'gstin', (r) => ({ inum: r.no, idt: D(r.date), val: R(r.val), pos: r.pos, rchrg: 'N', inv_typ: IT[r.kind], itms: r.rows.map((x, i) => itm(x, i, isI(r))) })).map(([ctin, inv]) => ({ ctin, inv }));
  if (g.b2cl.length) out.b2cl = by(g.b2cl, 'pos', (r) => ({ inum: r.no, idt: D(r.date), val: R(r.val), itms: r.rows.map((x, i) => itm(x, i, true)) })).map(([pos, inv]) => ({ pos, inv }));
  const cs = [...g.b2cs.values()].filter((r) => T4.some((k) => r[k])); if (cs.length) out.b2cs = cs.map((r) => ({ sply_ty: r.pos === g.home ? 'INTRA' : 'INTER', typ: 'OE', pos: r.pos, rt: r.rt / 100, txval: R(r.taxable), ...(r.pos === g.home ? { camt: R(r.cgst), samt: R(r.sgst) } : { iamt: R(r.igst) }), csamt: 0 }));
  if (g.exp.length) out.exp = by(g.exp.map((r) => ({ ...r, w: r.kind === 'EXPWP' ? 'WPAY' : 'WOPAY' })), 'w', (r) => ({ inum: r.no, idt: D(r.date), val: R(r.val), ...(r.ship.port ? { sbpcode: r.ship.port } : {}), ...(r.ship.bill ? { sbnum: r.ship.bill } : {}), ...(r.ship.date ? { sbdt: D(r.ship.date) } : {}), itms: r.rows.map((x) => ({ rt: x.rt / 100, txval: R(x.taxable), iamt: R(x.igst), csamt: 0 })) })).map(([exp_typ, inv]) => ({ exp_typ, inv }));
  if (g.cdnr.length) out.cdnr = by(g.cdnr, 'gstin', (r) => ({ ntty: 'C', nt_num: r.no, nt_dt: D(r.date), val: R(r.val), pos: r.pos, rchrg: 'N', inv_typ: IT[r.kind], itms: r.rows.map((x, i) => itm(x, i, isI(r))) })).map(([ctin, nt]) => ({ ctin, nt }));
  if (g.cdnur.length) out.cdnur = g.cdnur.map((r) => ({ typ: r.kind.startsWith('EXP') ? r.kind : 'B2CL', ntty: 'C', nt_num: r.no, nt_dt: D(r.date), val: R(r.val), ...(r.kind.startsWith('EXP') ? {} : { pos: r.pos }), itms: r.rows.map((x, i) => itm(x, i, true)) }));
  const nil = [...g.nil].filter(([, v]) => v); if (nil.length) out.nil = { inv: nil.map(([sply_ty, v]) => ({ sply_ty, nil_amt: R(v), expt_amt: 0, ngsup_amt: 0 })) };
  const H = (m) => [...m.values()].filter((r) => r.hsn && (r.qty || T4.some((k) => r[k]))).sort((x, y) => x.hsn.localeCompare(y.hsn) || x.gst - y.gst).map((r, i) => ({ num: i + 1, hsn_sc: r.hsn, desc: '', user_desc: up(r.desc, 30), uqc: r.uqc, qty: r.qty / 1000, rt: r.gst / 100, txval: R(r.taxable), iamt: R(r.igst), camt: R(r.cgst), samt: R(r.sgst), csamt: 0 })), hb = H(g.hsn.b2b), hc = H(g.hsn.b2c);
  if (hb.length || hc.length) out.hsn = { ...(hb.length ? { hsn_b2b: hb } : {}), ...(hc.length ? { hsn_b2c: hc } : {}) };
  if (g.series.length) out.doc_issue = { doc_det: ['inv', 'cn'].map((t) => [t, g.series.filter((s) => s.type === t)]).filter(([, l]) => l.length).map(([t, l]) => ({ doc_num: t === 'inv' ? 1 : 5, docs: l.map((s, i) => ({ num: i + 1, from: s.first, to: s.last, totnum: s.made, cancel: s.cancelled, net_issue: s.made - s.cancelled })) })) };
  return out;
}
const X0 = { rcm: 0, rcm_i: 0, rcm_c: 0, rcm_s: 0, imp_i: 0, rev_i: 0, rev_c: 0, rev_s: 0, itc_from: 'books', int_i: 0, int_c: 0, int_s: 0, fee_c: 0, fee_s: 0 };
function gstr3b(ctx, period, g, extra) {
  const x = { ...X0, ...extra }, n = (o) => ({ iamt: R(o.igst ?? o.i ?? 0), camt: R(o.cgst ?? o.c ?? 0), samt: R(o.sgst ?? o.s ?? 0), csamt: 0 }), two = two2b(ctx, period), base = x.itc_from === '2b' ? two.itc : { igst: g.itc.igst + g.other.igst, cgst: g.itc.cgst + g.other.cgst, sgst: g.itc.sgst + g.other.sgst };
  const rcm = { i: x.rcm_i, c: x.rcm_c, s: x.rcm_s }, rev = { i: x.rev_i, c: x.rev_c, s: x.rev_s }, net = { i: base.igst + x.rcm_i + x.imp_i - x.rev_i, c: base.cgst + x.rcm_c - x.rev_c, s: base.sgst + x.rcm_s - x.rev_s };
  const json = { gstin: ctx.cfg.gstin, ret_period: fp(period),
    sup_details: { osup_det: { txval: R(g.taxed.taxable), ...n(g.taxed) }, osup_zero: { txval: R(g.zeroRated.taxable), iamt: R(g.zeroRated.igst), csamt: 0 }, osup_nil_exmp: { txval: R(g.nilTotal) }, isup_rev: { txval: R(x.rcm), ...n(rcm) }, osup_nongst: { txval: 0 } },
    inter_sup: { unreg_details: [...g.unreg].filter(([, o]) => o.taxable).sort().map(([pos, o]) => ({ pos, txval: R(o.taxable), iamt: R(o.igst) })), comp_details: [], uin_details: [] },
    itc_elg: { itc_avl: [{ ty: 'IMPG', ...n({ i: x.imp_i }) }, { ty: 'IMPS', ...n({}) }, { ty: 'ISRC', ...n(rcm) }, { ty: 'ISD', ...n({}) }, { ty: 'OTH', ...n(base) }], itc_rev: [{ ty: 'RUL', ...n(rev) }, { ty: 'OTH', ...n({}) }], itc_net: n(net), itc_inelg: [{ ty: 'RUL', ...n({}) }, { ty: 'OTH', ...n({}) }] },
    inward_sup: { isup_details: [{ ty: 'GST', inter: R(g.free.inter), intra: R(g.free.intra) }, { ty: 'NONGST', inter: 0, intra: 0 }] }, intr_ltfee: { intr_details: n({ i: x.int_i, c: x.int_c, s: x.int_s }), ltfee_details: { iamt: 0, camt: R(x.fee_c), samt: R(x.fee_s), csamt: 0 } } };
  // What is left to pay once the credit is used: IGST credit first, then each tax's own, never CGST against SGST.
  const out = { i: g.taxed.igst + g.zeroRated.igst, c: g.taxed.cgst, s: g.taxed.sgst }, cr = { i: Math.max(0, net.i), c: Math.max(0, net.c), s: Math.max(0, net.s) }, due = { ...out }, use = (from, to) => { const v = Math.min(cr[from], due[to]); cr[from] -= v; due[to] -= v; };
  for (const [f, t] of [['i', 'i'], ['i', 'c'], ['i', 's'], ['c', 'c'], ['c', 'i'], ['s', 's'], ['s', 'i']]) use(f, t);
  return { json, pay: { out, credit: net, cash: { i: due.i + x.rcm_i + x.int_i, c: due.c + x.rcm_c + x.int_c + x.fee_c, s: due.s + x.rcm_s + x.int_s + x.fee_s }, left: cr }, books: { igst: g.itc.igst + g.other.igst, cgst: g.itc.cgst + g.other.cgst, sgst: g.itc.sgst + g.other.sgst }, two: two.any ? two.itc : null, extra: x };
}
function two2b(ctx, period) {
  const [a, b] = span(ctx, period), rows = ctx.all('SELECT * FROM gstr2b WHERE period BETWEEN ? AND ?', [a, b]);
  return { any: rows.length > 0, itc: rows.filter((r) => r.itc && !r.rcm).reduce((o, r) => plus(o, r, r.kind === 'cn' ? -1 : 1), zero()) };
}
function make(ctx, kind, period, extra) {
  const g = gather(ctx, period);
  if (!ctx.cfg.gstin) g.errors.unshift('Your GSTIN is missing. Add it in Settings.');
  return kind === 'gstr1' ? { g, json: gstr1(ctx, period, g) } : { g, ...gstr3b(ctx, period, g, extra) };
}
const period = (ctx, v) => { const p = month(v, 'Month'); need(lastOf(ctx, p) === p, 'You file by the quarter, so choose its last month.'); return p; };
const row = (ctx, kind, p) => ctx.get('SELECT * FROM gst_returns WHERE kind = ? AND period = ?', [kind, p]) || { kind, period: p, status: 'open', extra: '{}', arn: '', filed_on: null, by: '', filed: null };
view('returns.list', 'accounts:1', (ctx) => {
  const step = ctx.cfg.gst_quarterly ? 3 : 1, now = lastOf(ctx, monthOf(ctx.today)), first = ctx.val("SELECT min(date) FROM docs WHERE type IN ('inv', 'bill') AND status = 'posted' AND opening = 0"), out = [];
  for (let i = 0, p = now; i < 18 && first && monthEnd(p) >= first; i++, p = addMonths(p, -step)) for (const kind of ['gstr1', 'gstr3b']) {
    const r = row(ctx, kind, p), due = dueDate(ctx, kind, p), over = monthEnd(p) < ctx.today;
    out.push({ kind, period: p, due, status: r.status === 'filed' ? 'filed' : !over ? 'running' : due < ctx.today ? 'late' : 'due', arn: r.arn, filed_on: r.filed_on, by: r.by });
  }
  return { rows: out, quarterly: !!ctx.cfg.gst_quarterly, einv: ctx.cfg.einv_on };
});
view('returns.get', 'accounts:1', (ctx, a) => {
  const kind = oneOf(a.kind, 'Return', ['gstr1', 'gstr3b']), p = period(ctx, a.period), r = row(ctx, kind, p), m = make(ctx, kind, p, J(r.extra)), { g } = m, small = (l) => l.map(({ rows, ship, ...x }) => x), errors = [...g.errors], warn = [...g.warn];
  if (monthEnd(p) >= ctx.today) warn.push(`${monthText(p)} isn’t over yet, so these figures can still change.`);
  const drafts = ctx.val("SELECT count(*) FROM docs WHERE type IN ('inv', 'cn') AND status = 'draft' AND date BETWEEN ? AND ?", [g.from, g.to]);
  if (drafts) warn.push(`${drafts} draft ${drafts === 1 ? 'invoice or credit note is' : 'invoices or credit notes are'} left out until posted.`);
  if (ctx.cfg.einv_on && kind === 'gstr1') { const n = ctx.val(`SELECT count(*) FROM docs d JOIN parties p ON p.id = d.party_id LEFT JOIN einvoices e ON e.doc_id = d.id WHERE ${NEEDS} AND d.status = 'posted' AND coalesce(e.status, '') <> 'done' AND d.date BETWEEN ? AND ?`, [g.from, g.to]); if (n) warn.push(`${n} ${n === 1 ? 'paper has' : 'papers have'} no e-invoice yet.`); }
  if (kind === 'gstr3b' && !m.two) warn.push('GSTR-2B for this period isn’t in Vallam yet. The law only allows credit that shows there, so bring it in and compare first.');
  if (kind === 'gstr3b' && m.two && m.extra.itc_from === 'books') { const more = ['igst', 'cgst', 'sgst'].reduce((t, k) => t + Math.max(0, m.books[k] - m.two[k]), 0); if (more > 100) warn.push(`Your books claim ${rupees(more)} more credit than GSTR-2B shows.`); }
  const json = m.json, filed = r.filed ? J(r.filed) : null;
  return { kind, period: p, from: g.from, to: g.to, due: dueDate(ctx, kind, p), status: r.status, arn: r.arn, filed_on: r.filed_on, by: r.by, name: `${kind.toUpperCase()}_${ctx.cfg.gstin}_${fp(p)}.json`, json: filed && !bool(a.fresh) ? filed : json, changed: !!filed && JSON.stringify(filed) !== JSON.stringify(json), errors, warn,
    tables: kind === 'gstr1' ? { b2b: small(g.b2b), b2cl: small(g.b2cl), b2cs: [...g.b2cs.values()], exp: small(g.exp), cdnr: small(g.cdnr), cdnur: small(g.cdnur), nil: [...g.nil].map(([k, v]) => ({ k, taxable: v })), hsn: [...[...g.hsn.b2b.values()].map((x) => ({ ...x, side: 'Registered' })), ...[...g.hsn.b2c.values()].map((x) => ({ ...x, side: 'Others' }))], series: g.series } : null,
    totals: { taxed: g.taxed, zero: g.zeroRated, nil: g.nilTotal, docs: g.docs }, ...(kind === 'gstr3b' ? { pay: m.pay, books: m.books, two: m.two, extra: m.extra } : {}) };
});
op('returns.extra', 'accounts:2', (ctx, a) => {
  const p = period(ctx, a.period), r = row(ctx, 'gstr3b', p), x = { ...J(r.extra) };
  need(r.status !== 'filed', 'This return is already filed.');
  for (const k of Object.keys(X0)) if (a[k] !== undefined) x[k] = k === 'itc_from' ? oneOf(a[k], 'Credit from', ['books', '2b']) : money(a[k], 'Amount', { def: 0 });
  ctx.run("INSERT INTO gst_returns (kind, period, extra, by) VALUES ('gstr3b', ?, ?, ?) ON CONFLICT (kind, period) DO UPDATE SET extra = excluded.extra, by = excluded.by", [p, JSON.stringify(x), ctx.who]);
  ctx.log('returns.extra', 'gstr3b', null, `GSTR-3B for ${monthText(p)}: extra figures changed`);
});
/** After the return is filed on the portal: keep its number and exactly what was sent. */
op('returns.file', 'accounts:3', (ctx, a) => {
  const kind = oneOf(a.kind, 'Return', ['gstr1', 'gstr3b']), p = period(ctx, a.period), r = row(ctx, kind, p), arn = str(a.arn, 'Acknowledgement number (ARN)', { req: true, max: 20 }).toUpperCase(), on = date(a.filed_on, 'Filed on', { def: ctx.today });
  need(r.status !== 'filed', 'This return is already marked as filed.');
  need(monthEnd(p) < on, `${monthText(p)} has to be over before its return is filed.`);
  need(on <= ctx.today, 'The date can’t be in the future.');
  if (!/^[A-Z]{2}\d{6}[0-9A-Z]{6,9}$/.test(arn)) fail('An ARN has 15 letters and digits, like AA3212260000001.');
  const m = make(ctx, kind, p, J(r.extra));
  ctx.run("INSERT INTO gst_returns (kind, period, status, extra, filed, arn, filed_on, by) VALUES (?, ?, 'filed', ?, ?, ?, ?, ?) ON CONFLICT (kind, period) DO UPDATE SET status = 'filed', filed = excluded.filed, arn = excluded.arn, filed_on = excluded.filed_on, by = excluded.by", [kind, p, r.extra, JSON.stringify(m.json), arn, on, ctx.who]);
  ctx.log('returns.file', kind, null, `${kind === 'gstr1' ? 'GSTR-1' : 'GSTR-3B'} for ${monthText(p)} recorded as filed, ${arn}`);
  if (bool(a.lock) && (ctx.cfg.lock_date || '') < monthEnd(p)) { ctx.run("INSERT INTO settings (key, value) VALUES ('lock_date', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [JSON.stringify(monthEnd(p))]); ctx._cfg = null; ctx.log('settings.save', 'settings', null, `Books closed up to ${dayText(monthEnd(p))}`); }
});
op('returns.unfile', 'accounts:3', (ctx, a) => { const kind = oneOf(a.kind, 'Return', ['gstr1', 'gstr3b']), p = period(ctx, a.period), r = row(ctx, kind, p); need(r.status === 'filed', 'This return isn’t marked as filed.'); ctx.run("UPDATE gst_returns SET status = 'open', filed = NULL, arn = '', filed_on = NULL, by = ? WHERE kind = ? AND period = ?", [ctx.who, kind, p]); ctx.log('returns.unfile', kind, null, `${kind === 'gstr1' ? 'GSTR-1' : 'GSTR-3B'} for ${monthText(p)}: no longer marked as filed (was ${r.arn})`); });

// ---- GSTR-2B: what suppliers told the government they sold you ---------------------------------------------------
const plain = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
const P = (v) => Math.round((+v || 0) * 100);
/** Finds the bill for a line of GSTR-2B: same supplier, and the same number once signs and leading zeros are gone. */
function pair(ctx, period) {
  const rows = ctx.all('SELECT * FROM gstr2b WHERE period = ? AND own = 0', [period]), taken = new Set(ctx.all('SELECT doc_id FROM gstr2b WHERE doc_id IS NOT NULL AND (period <> ? OR own = 1)', [period]).map((r) => r.doc_id));
  const docs = ctx.all("SELECT d.id, d.type, d.ref, d.no, d.date, d.taxable, d.total, p.gstin FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type IN ('bill', 'dbn') AND d.status = 'posted' AND d.opening = 0 AND p.gstin <> '' AND d.date >= ?", [addDays(monthStart(period), -400)]);
  for (const r of rows) {
    const want = r.kind === 'cn' ? 'dbn' : 'bill', near = docs.filter((d) => d.gstin === r.ctin && d.type === want && !taken.has(d.id)), hit = near.find((d) => plain(d.ref) === plain(r.no)) || (want === 'dbn' ? near.find((d) => Math.abs(d.taxable - r.taxable) <= 100) : near.find((d) => d.date === r.date && Math.abs(d.taxable - r.taxable) <= 100 && Math.abs(d.total - r.value) <= 200));
    if (hit) taken.add(hit.id);
    if ((hit?.id ?? null) !== r.doc_id) ctx.run('UPDATE gstr2b SET doc_id = ? WHERE id = ?', [hit?.id ?? null, r.id]);
  }
}
op('match.import', 'accounts:2', (ctx, a) => {
  let j = a.data; if (typeof j === 'string') try { j = JSON.parse(j); } catch { fail('That file isn’t JSON. Download GSTR-2B as JSON from the GST portal, and unzip it if it is a zip file.'); }
  const d = j?.data?.docdata ? j.data : j?.data?.data?.docdata ? j.data.data : j?.docdata ? j : fail('That doesn’t look like a GSTR-2B file. On the GST portal, open GSTR-2B and choose “Download GSTR-2B JSON”.');
  if (d.gstin && ctx.cfg.gstin && d.gstin !== ctx.cfg.gstin) fail(`That GSTR-2B is for ${d.gstin}, not for your GSTIN.`);
  const p = /^\d{6}$/.test(d.rtnprd || '') ? `${d.rtnprd.slice(2)}-${d.rtnprd.slice(0, 2)}` : month(a.period, 'Month'), rows = [], tax = (x) => { const it = Array.isArray(x.items) && x.items.length ? x.items : [x], s = (k, k2) => it.reduce((t, i) => t + P(i[k] ?? i[k2]), 0); return { taxable: s('txval'), igst: s('igst', 'iamt'), cgst: s('cgst', 'camt'), sgst: s('sgst', 'samt') }; };
  for (const [key, list, num] of [['b2b', 'inv', 'inum'], ['cdnr', 'nt', 'ntnum']]) for (const s of d.docdata[key] || []) for (const x of s[list] || []) rows.push({ period: p, kind: key === 'b2b' ? 'inv' : /^D/i.test(x.typ || x.ntty || 'C') ? 'dn' : 'cn', ctin: String(s.ctin || ''), name: up(s.trdnm, 160), no: String(x[num] ?? x.inum ?? x.nt_num ?? ''), date: readDate(x.dt || x.idt), value: P(x.val), ...tax(x), itc: (x.itcavl ?? 'Y') === 'Y', rcm: (x.rev ?? x.rchrg ?? 'N') === 'Y', note: x.rsn === 'P' ? 'Place of supply differs from your state' : x.rsn === 'C' ? 'Filed too late' : '' });
  need(rows.length <= 20000, 'That file is too large.');
  const keep = new Map(ctx.all('SELECT * FROM gstr2b WHERE period = ? AND own = 1', [p]).map((r) => [`${r.kind}|${r.ctin}|${r.no}`, r]));
  ctx.run('DELETE FROM gstr2b WHERE period = ?', [p]);
  for (const r of rows) { if (!r.no || !r.ctin) continue; const k = keep.get(`${r.kind}|${r.ctin}|${r.no}`); ctx.run('INSERT INTO gstr2b (period, kind, ctin, name, no, date, value, taxable, igst, cgst, sgst, itc, rcm, note, doc_id, own) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', [r.period, r.kind, r.ctin, r.name, r.no, r.date, r.value, r.taxable, r.igst, r.cgst, r.sgst, r.itc, r.rcm, r.note, k?.doc_id ?? null, k ? 1 : 0]); }
  pair(ctx, p);
  ctx.log('match.import', 'gstr2b', null, `GSTR-2B for ${monthText(p)} brought in: ${rows.length} papers`);
  return { period: p, rows: rows.length };
});
view('match.list', 'accounts:1', (ctx, a) => {
  const p = month(a.period, 'Month'), rows = ctx.all('SELECT g.*, d.no AS doc_no, d.ref, d.type AS doc_type, d.date AS doc_date, d.taxable AS b_taxable, d.igst AS b_igst, d.cgst AS b_cgst, d.sgst AS b_sgst, d.status AS doc_status, d.itc AS b_itc FROM gstr2b g LEFT JOIN docs d ON d.id = g.doc_id WHERE g.period = ? ORDER BY g.name, g.no', [p]), near = (x, y) => Math.abs(x - y) <= 100;
  const out = rows.map((r) => ({ id: `g${r.id}`, gid: r.id, kind: r.kind, party: r.name, gstin: r.ctin, no: r.no, date: r.date, taxable: r.taxable, tax: r.igst + r.cgst + r.sgst, itc: !!r.itc, rcm: !!r.rcm, note: r.note, doc_id: r.doc_status === 'posted' ? r.doc_id : null, doc_no: r.doc_no, doc_type: r.doc_type, b_taxable: r.b_taxable, b_tax: r.b_igst + r.b_cgst + r.b_sgst, state: r.doc_id && r.doc_status === 'posted' ? (near(r.taxable, r.b_taxable) && near(r.igst, r.b_igst) && near(r.cgst, r.b_cgst) && near(r.sgst, r.b_sgst) ? 'matched' : 'differs') : 'only_2b', party_id: ctx.val('SELECT id FROM parties WHERE gstin = ? LIMIT 1', [r.ctin]) ?? null }));
  const mine = ctx.all("SELECT d.id, d.type, d.no, d.ref, d.date, d.taxable, d.igst + d.cgst + d.sgst AS tax, p.name AS party, p.gstin, p.id AS party_id, p.email FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.type IN ('bill', 'dbn') AND d.status = 'posted' AND d.opening = 0 AND d.itc = 1 AND d.igst + d.cgst + d.sgst > 0 AND d.date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM gstr2b g WHERE g.doc_id = d.id) ORDER BY p.name, d.date", [monthStart(p), monthEnd(p)]);
  if (rows.length) for (const d of mine) out.push({ id: `b${d.id}`, kind: d.type === 'bill' ? 'inv' : 'cn', party: d.party, gstin: d.gstin, no: d.ref || d.no, date: d.date, taxable: 0, tax: 0, doc_id: d.id, doc_no: d.no, doc_type: d.type, b_taxable: d.taxable, b_tax: d.tax, state: 'only_books', party_id: d.party_id, email: d.email });
  const c = (s) => out.filter((r) => r.state === s), t = (l, k) => sum(l, (r) => (r.kind === 'cn' ? -1 : 1) * (r[k] || 0));
  return { period: p, any: rows.length > 0, rows: out, counts: Object.fromEntries(['matched', 'differs', 'only_2b', 'only_books'].map((k) => [k, c(k).length])), tax: { two: t(out.filter((r) => r.itc && !r.rcm), 'tax'), books: t(out.filter((r) => r.gid && r.doc_id && r.itc && !r.rcm), 'tax'), missing: t(c('only_books'), 'b_tax') } };
});
op('match.link', 'accounts:2', (ctx, a) => {
  const r = ctx.row('gstr2b', id(a.id, 'Line'), 'Line');
  if (!a.doc_id) { ctx.run('UPDATE gstr2b SET doc_id = NULL, own = ? WHERE id = ?', [bool(a.keep), r.id]); return; }
  const d = ctx.row('docs', id(a.doc_id, 'Bill'), 'Bill');
  need(['bill', 'dbn'].includes(d.type) && d.status === 'posted', 'Choose a posted bill or debit note.');
  if (ctx.get('SELECT 1 FROM gstr2b WHERE doc_id = ? AND id <> ?', [d.id, r.id])) fail(`${d.no} is already matched to another line.`, 409);
  ctx.run('UPDATE gstr2b SET doc_id = ?, own = 1 WHERE id = ?', [d.id, r.id]);
});
op('match.again', 'accounts:2', (ctx, a) => pair(ctx, month(a.period, 'Month')));
view('match.bills', 'accounts:1', (ctx, a) => ctx.all("SELECT d.id, d.no, d.ref, d.date, d.total, p.name AS party FROM docs d JOIN parties p ON p.id = d.party_id WHERE p.gstin = ? AND d.type IN ('bill', 'dbn') AND d.status = 'posted' AND NOT EXISTS (SELECT 1 FROM gstr2b g WHERE g.doc_id = d.id) ORDER BY d.date DESC LIMIT 100", [str(a.gstin, 'GSTIN')]));
/** Counts for the home page: returns that are due or late. */
export function dueReturns(ctx) {
  if (!ctx.cfg.gst_registered || !ctx.cfg.gstin) return [];
  const p = lastOf(ctx, addMonths(monthOf(ctx.today), ctx.cfg.gst_quarterly ? -3 : -1));
  if (!ctx.val("SELECT count(*) FROM docs WHERE type IN ('inv', 'bill') AND status = 'posted' AND opening = 0 AND date <= ?", [monthEnd(p)])) return [];
  return ['gstr1', 'gstr3b'].map((kind) => ({ kind, period: p, due: dueDate(ctx, kind, p), status: row(ctx, kind, p).status })).filter((r) => r.status !== 'filed' && r.due <= addDays(ctx.today, 7));
}
