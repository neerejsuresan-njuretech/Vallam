// Papers as PDF files: invoices and the other trade papers, statements, payslips and receipts.
import { view } from './engine.js';
import { TYPES } from './docs.js';
import { Pdf, covers } from './pdf.js';
import { need, fail, id, date, rupees, dayText, monthText, amountInWords, qtyText, STATES } from './util.js';

const L = 40, R = 555.28, WIDE = R - L, INK = '#17252a', SOFT = '#5b6f73', TEAL = '#0f766e', PALE = '#eaf4f3', LINE = '#d5dfe0', END = 800;
const cash = (p) => rupees(p).replace('₹', '').trim(), pct = (b) => `${b / 100}%`;
const title = (ctx, type) => ({ quote: 'Quotation', so: 'Order confirmation', dn: 'Delivery challan', inv: ctx.cfg.gst_registered ? 'Tax invoice' : 'Invoice', cn: 'Credit note', po: 'Purchase order', grn: 'Goods received', bill: 'Supplier bill', dbn: 'Debit note' })[type];
export const fileName = (s) => String(s || 'draft').replace(/[^\w.-]+/g, '-');
/** The address a phone's UPI apps open, with the amount filled in. */
export const upiLink = (cfg, no, amount) => (cfg.upi_id && amount > 0 && amount <= 10000000 ? `upi://pay?pa=${encodeURIComponent(cfg.upi_id).replace('%40', '@')}&pn=${encodeURIComponent((cfg.legal_name || cfg.name).slice(0, 40))}&am=${(amount / 100).toFixed(2)}&cu=INR&tn=${encodeURIComponent(no)}` : '');

/** Name, address and logo at the top. Returns where the page goes on. */
function head(ctx, pdf, name, right) {
  const c = ctx.cfg; pdf.page(); pdf.rect(0, 0, 595.28, 5, TEAL);
  let y = 28;
  if (c.logo_pdf) y += pdf.jpeg(c.logo_pdf.split(',')[1], L, y, 150, 44) + 8;
  y = pdf.block(c.legal_name || c.name, L, y, 290, { size: 13, bold: true }) + 2;
  y = pdf.block([c.address, [c.city, c.pin].filter((x) => x && !c.address.includes(x)).join(' '), [c.phone, c.email].filter(Boolean).join(', '), c.gstin && `GSTIN ${c.gstin}`].filter(Boolean).join('\n'), L, y, 290, { size: 8.5, color: SOFT });
  let z = 28; pdf.text(name, L, z, { size: 19, bold: true, color: TEAL, align: 'r', width: WIDE }); z += 28;
  for (const [k, v, strong] of right.filter((r) => r && r[1])) { const w = pdf.text(v, L, z, { size: 9, bold: !!strong, align: 'r', width: WIDE }); if (k) pdf.text(k, L, z, { size: 9, color: SOFT, align: 'r', width: WIDE - w - 5 }); z += 13.5; }
  return Math.max(y, z) + 12;
}
/** A table that carries on over as many pages as it needs. cols: [heading, width, align, row => text, { bold }] */
function table(pdf, y, cols, rows, again) {
  const total = cols.reduce((t, c) => t + (c[1] || 0), 0), flex = cols.find((c) => !c[1]); if (flex) flex[1] = WIDE - total;
  const top = () => { pdf.rect(L, y, WIDE, 19, PALE); let x = L; for (const [t, w, a] of cols) { pdf.text(t, x + 5, y + 5.5, { size: 8, bold: true, color: SOFT, align: a, width: w - 10 }); x += w; } y += 19; };
  top();
  for (const r of rows) {
    const cells = cols.map(([, w, , f]) => String(f(r) ?? '').split('\n').flatMap((p, i) => pdf.wrap(p, w - 10, i ? 8 : 9).map((l) => [l, i]))), h = Math.max(...cells.map((c) => c.length)) * 12 + 8;
    if (y + h > END) { pdf.page(); y = again ? again() : 40; top(); }
    let x = L; cols.forEach(([, w, a, , o], i) => { cells[i].forEach(([l, small], j) => pdf.text(l, x + 5, y + 5 + j * 12, { size: small ? 8 : 9, color: small ? SOFT : INK, align: a, width: w - 10, bold: o?.bold && !small })); x += w; });
    y += h; pdf.line(L, y, R, y, LINE);
  }
  return y;
}
const foot = (pdf, i, n, of, note) => pdf.on(i, () => { pdf.text(note, L, 818, { size: 7.5, color: SOFT }); pdf.text(`Page ${n} of ${of}`, L, 818, { size: 7.5, color: SOFT, align: 'r', width: WIDE }); });
const feet = (ctx, pdf, note) => pdf.pages.forEach((_, i, all) => foot(pdf, i, i + 1, all.length, note));

export function docPages(ctx, pdf, docId) {
  const d = ctx.row('docs', id(docId, 'Document'), 'Document'), t = TYPES[d.type], c = ctx.cfg, p = ctx.row('parties', d.party_id, 'Party'), sales = t.side === 'customer';
  ctx.allowed(`${t.mod}.get`);
  const ls = ctx.all('SELECT l.*, i.name AS item FROM doc_lines l LEFT JOIN items i ON i.id = l.item_id WHERE l.doc_id = ? ORDER BY l.pos', [d.id]), tax = d.cgst + d.sgst + d.igst > 0, prices = !['dn', 'grn'].includes(d.type), e = ctx.get("SELECT * FROM einvoices WHERE doc_id = ? AND status = 'done'", [d.id]), w = ctx.get("SELECT * FROM ewaybills WHERE doc_id = ? AND status = 'active'", [d.id]), ship = (() => { try { return JSON.parse(d.transport || '{}'); } catch { return {}; } })(), src = d.source_id && ['cn', 'dbn'].includes(d.type) ? ctx.get('SELECT no, date FROM docs WHERE id = ?', [d.source_id]) : null;

  let y = head(ctx, pdf, title(ctx, d.type), [['', d.no || 'Draft', true], ['Date', dayText(d.date)], d.due_date && prices && [d.type === 'quote' ? 'Valid until' : 'Due', dayText(d.due_date)], d.ref && [d.type === 'bill' ? 'Their number' : 'Your reference', d.ref], src && ['Against', `${src.no}, ${dayText(src.date)}`], w && ['E-way bill', w.no], ship.vehicle && ['Vehicle', ship.vehicle], d.status === 'cancelled' && ['', 'CANCELLED', true]]);
  pdf.line(L, y, R, y); y += 10;
  const mid = L + WIDE / 2 + 8, half = WIDE / 2 - 12;
  pdf.text(sales ? 'To' : 'Supplier', L, y, { size: 8, color: SOFT });
  let a = pdf.block(p.name, L, y + 12, half, { bold: true, size: 10 });
  a = pdf.block([p.address, [p.city, p.pin].filter((x) => x && !p.address.includes(x)).join(' '), p.phone, p.gstin && `GSTIN ${p.gstin}`].filter(Boolean).join('\n'), L, a, half, { size: 8.5 });
  let b = y;
  if (sales && p.ship_address) { pdf.text('Deliver to', mid, b, { size: 8, color: SOFT }); b = pdf.block([p.ship_name, p.ship_address, [p.ship_city, p.ship_pin].filter((x) => x && !p.ship_address.includes(x)).join(' ')].filter(Boolean).join('\n'), mid, b + 12, half, { size: 8.5 }) + 4; }
  if (c.gst_registered) { const k = 'Place of supply: ', kw = pdf.text(k, mid, b, { size: 8.5, color: SOFT }); pdf.text(STATES[d.pos_state] || d.pos_state, mid + kw + 2, b, { size: 8.5 }); b += 13; }
  if (d.lut) b = pdf.block('Supply under a letter of undertaking, without payment of integrated tax.', mid, b, half, { size: 8, color: SOFT });
  if (e) { // the government's signed code has to be on the printed invoice
    if (e.qr) { pdf.qr(e.qr, R - 92, b + 2, 92); }
    const tw = e.qr ? half - 104 : half; let q = pdf.block('E-invoice', mid, b + 2, tw, { size: 8, color: SOFT }); q = pdf.block(`IRN ${e.irn}`, mid, q, tw, { size: 7, lead: 9 }); q = pdf.block(`Ack ${e.ack_no}${e.ack_at ? `\n${e.ack_at}` : ''}`, mid, q + 2, tw, { size: 7.5 }); b = Math.max(q, e.qr ? b + 98 : q);
  }
  y = Math.max(a, b) + 10;
  if (d.opening) { pdf.text(`Balance brought in from before: ${rupees(d.total)}`, L, y, { size: 10 }); return; }
  y = table(pdf, y, [['#', 24, 'l', (l) => l.pos], ['Item', 0, 'l', (l) => (l.item && l.item !== l.description ? `${l.item}\n${l.description}` : l.description)], ['HSN/SAC', 54, 'l', (l) => l.hsn], ['Quantity', 64, 'r', (l) => `${qtyText(l.qty)} ${l.unit}`], ...(prices ? [[d.inclusive && tax ? 'Rate with GST' : 'Rate', 70, 'r', (l) => cash(l.rate)], ...(d.discount ? [['Disc.', 40, 'r', (l) => (l.disc ? pct(l.disc) : '')]] : []), ...(tax ? [['GST', 38, 'r', (l) => pct(l.gst)]] : []), [tax ? 'Taxable' : 'Amount', 78, 'r', (l) => cash(l.taxable)]] : [])], ls);
  if (prices) {
    const rates = new Map(); for (const l of ls) if (l.gst) { const r = rates.get(l.gst) || { cgst: 0, sgst: 0, igst: 0 }; for (const k of Object.keys(r)) r[k] += l[k]; rates.set(l.gst, r); }
    const rows = [[tax ? 'Taxable value' : 'Subtotal', d.taxable], ...[...rates].sort((x, z) => x[0] - z[0]).flatMap(([g, r]) => (r.igst ? [[`IGST ${pct(g)}`, r.igst]] : [[`CGST ${pct(g / 2)}`, r.cgst], [`SGST ${pct(g / 2)}`, r.sgst]])), ...(d.round_off ? [['Rounding', d.round_off]] : [])], bank = sales && d.type === 'inv' ? c.bank_details : '', upi = d.type === 'inv' && d.status === 'posted' ? upiLink(c, d.no, d.total - d.settled) : '', high = rows.length * 15 + 80;
    if (y + Math.max(high, upi ? 110 : 0) > END) { pdf.page(); y = 40; }
    let z = y + 10; const x = R - 220;
    for (const [k, v] of rows) { pdf.text(k, x, z, { color: SOFT }); pdf.text(cash(v), x, z, { align: 'r', width: 215 }); z += 15; }
    pdf.rect(x - 6, z, 226, 24, TEAL); pdf.text('Total', x, z + 7, { bold: true, size: 11, color: '#ffffff' }); pdf.text(rupees(d.total), x, z + 7, { bold: true, size: 11, color: '#ffffff', align: 'r', width: 215 }); z += 32;
    if (d.type === 'inv' && d.settled > 0 && d.status === 'posted') for (const [k, v] of [['Paid so far', d.settled], ['Still to pay', d.total - d.settled]]) { pdf.text(k, x, z, { color: SOFT }); pdf.text(cash(v), x, z, { align: 'r', width: 215 }); z += 15; }
    let u = pdf.block(amountInWords(d.total), L, y + 10, 270, { size: 8.5 }) + 8;
    if (upi) { pdf.qr(upi, L, u, 72); pdf.text('Scan to pay with any UPI app', L + 82, u + 4, { size: 8.5, bold: true }); pdf.block(c.upi_id, L + 82, u + 18, 190, { size: 8, color: SOFT }); u += 82; }
    if (bank) { pdf.text('Pay to', L, u, { size: 8, color: SOFT }); u = pdf.block(bank, L, u + 12, 270, { size: 8.5 }); }
    y = Math.max(z, u) + 10;
  } else y += 14;
  if (y + 50 > END) { pdf.page(); y = 40; }
  pdf.text(`For ${c.legal_name || c.name}`, L, y + 30, { size: 8.5, color: SOFT, align: 'r', width: WIDE });
  for (const s of [d.notes, d.terms].filter(Boolean)) for (const l of pdf.wrap(s, 330, 8)) { if (y > END) { pdf.page(); y = 40; } pdf.text(l, L, y, { size: 8, color: s === d.terms ? SOFT : INK }); y += 11; }

}
const out = (pdf, name) => ({ name: `${fileName(name)}.pdf`, pdf: pdf.base64(), pages: pdf.pages.length });
export function docsPdf(ctx, ids, name) {
  const pdf = new Pdf({ title: name });
  for (const n of ids) { const from = pdf.pages.length; docPages(ctx, pdf, n); const no = ctx.val('SELECT no FROM docs WHERE id = ?', [n]) || 'Draft', of = pdf.pages.length - from; for (let i = 0; i < of; i++) foot(pdf, from + i, i + 1, of, `${no}, made with Vallam`); }
  return pdf;
}
const list = (v, most = 200) => { const l = [].concat(v ?? []).map((x) => id(x, 'Paper')); need(l.length && l.length <= most, `Choose between 1 and ${most}.`); return l; };
view('paper.docs', ['sales:1', 'purchases:1', 'accounts:1', 'stock:1'], (ctx, a) => {
  const ids = list(a.ids ?? a.id), one = ctx.get('SELECT no, type FROM docs WHERE id = ?', [ids[0]]) || fail('Document not found.', 404), name = ids.length === 1 ? one.no || 'Draft' : `${ids.length}-papers-${ctx.today}`;
  return { ...out(docsPdf(ctx, ids, name), name), plain: ids.every((n) => covers(ctx.val('SELECT p.name || p.address FROM docs d JOIN parties p ON p.id = d.party_id WHERE d.id = ?', [n]))) };
});

export function statementPdf(ctx, partyIds, from, to, side) {
  const pdf = new Pdf({ title: 'Statement' });
  for (const n of partyIds) {
    const s = ctx.call('report.statement', { party_id: n, from, to, side }), p = ctx.row('parties', n, 'Party');
    let y = head(ctx, pdf, 'Statement', [['', p.name, true], ['From', dayText(s.from)], ['To', dayText(s.to)]]);
    y = pdf.block([p.address, p.gstin && `GSTIN ${p.gstin}`].filter(Boolean).join('\n'), L, y, 300, { size: 8.5 }) + 8;
    const rows = [{ date: s.from, what: 'Balance at the start', bal: s.open }, ...s.rows.map((r) => ({ date: r.date, what: [r.no, r.narration || r.ref].filter(Boolean).join('\n'), dr: s.side === 'customer' ? r.debit : r.credit, cr: s.side === 'customer' ? r.credit : r.debit, bal: r.balance }))];
    y = table(pdf, y, [['Date', 74, 'l', (r) => dayText(r.date)], ['Paper', 0, 'l', (r) => r.what], ['Billed', 80, 'r', (r) => (r.dr ? cash(r.dr) : '')], ['Paid', 80, 'r', (r) => (r.cr ? cash(r.cr) : '')], ['Balance', 86, 'r', (r) => cash(r.bal)]], rows);
    if (y + 50 > END) { pdf.page(); y = 40; }
    const last = rows.at(-1).bal; pdf.rect(R - 246, y + 10, 246, 24, TEAL); pdf.text(last >= 0 ? 'Balance due' : 'In advance', R - 240, y + 17, { bold: true, size: 11, color: '#ffffff' }); pdf.text(rupees(Math.abs(last)), R - 240, y + 17, { bold: true, size: 11, color: '#ffffff', align: 'r', width: 235 });
  }
  feet(ctx, pdf, `${ctx.cfg.name}, made with Vallam`);
  return pdf;
}
view('paper.statements', ['sales:1', 'purchases:1', 'accounts:1'], (ctx, a) => { const ids = list(a.ids ?? a.id), to = date(a.to, 'To', { def: ctx.today }), from = date(a.from, 'From', { def: ctx.fy }); return out(statementPdf(ctx, ids, from, to, a.side), ids.length === 1 ? `Statement-${ctx.row('parties', ids[0], 'Party').name}` : `Statements-${to}`); });

export function slipsPdf(ctx, ids) {
  const pdf = new Pdf({ title: 'Payslip' });
  for (const n of ids) {
    const s = ctx.call('payroll.slip', { id: n }), e = s.employee; ctx.allowed('payroll.slip');
    let y = head(ctx, pdf, 'Payslip', [['', monthText(s.month), true], s.paid_on && ['Paid on', dayText(s.paid_on)], !['approved', 'paid'].includes(s.status) && ['', 'NOT APPROVED YET', true]]);
    pdf.line(L, y, R, y); y += 10;
    const left = [['Name', e.name], ['Staff code', e.code], ['Job title', e.designation], ['Department', e.department]], right = [['PAN', e.pan], ['UAN', e.uan], ['Days in the month', String(s.days)], ['Days lost', s.lop ? String(s.lop / 2) : 'None']];
    for (let i = 0; i < 4; i++) { [[left, L], [right, L + WIDE / 2]].forEach(([g, x]) => { if (!g[i][1]) return; pdf.text(g[i][0], x, y, { size: 8.5, color: SOFT }); pdf.text(g[i][1], x + 90, y, { size: 9 }); }); y += 15; }
    y += 8;
    const earn = [['Basic pay', s.basic], ['House rent allowance', s.hra], ['Other allowances', s.allowance], ['Bonus', s.bonus]].filter((r) => r[1]), cut = [['Provident fund', s.pf], ['ESI', s.esi], ['Professional tax', s.pt], ['Income tax', s.tds], ['Other deductions', s.other]].filter((r) => r[1]), half = WIDE / 2 - 8;
    [['Earnings', earn, L, s.gross, 'Gross pay'], ['Deductions', cut, L + WIDE / 2 + 8, s.gross - s.net, 'Total deductions']].forEach(([t, g, x, tot, tl]) => { let z = y; pdf.rect(x, z, half, 19, PALE); pdf.text(t, x + 5, z + 5.5, { size: 8, bold: true, color: SOFT }); z += 24; for (const [k, v] of g) { pdf.text(k, x + 5, z); pdf.text(cash(v), x, z, { align: 'r', width: half - 5 }); z += 16; } if (!g.length) pdf.text('None', x + 5, z, { color: SOFT }); });
    y += 24 + Math.max(earn.length, cut.length, 1) * 16 + 4; pdf.line(L, y, L + half, y); pdf.line(L + WIDE / 2 + 8, y, R, y); y += 7;
    pdf.text('Gross pay', L + 5, y, { bold: true }); pdf.text(cash(s.gross), L, y, { bold: true, align: 'r', width: half - 5 }); pdf.text('Total deductions', L + WIDE / 2 + 13, y, { bold: true }); pdf.text(cash(s.gross - s.net), L + WIDE / 2 + 8, y, { bold: true, align: 'r', width: half - 5 }); y += 26;
    pdf.rect(L, y, WIDE, 30, TEAL); pdf.text('Take-home pay', L + 10, y + 9.5, { bold: true, size: 12, color: '#ffffff' }); pdf.text(rupees(s.net), L, y + 9.5, { bold: true, size: 12, color: '#ffffff', align: 'r', width: WIDE - 10 }); y += 40;
    y = pdf.block(amountInWords(s.net), L, y, WIDE, { size: 8.5, color: SOFT }) + 6;
    if (s.er_pf + s.er_esi) y = pdf.block(`${ctx.cfg.name} also paid ${rupees(s.er_pf + s.er_esi)} into PF and ESI for this month.`, L, y, WIDE, { size: 8.5 });
    if (s.note) pdf.block(s.note, L, y + 4, WIDE, { size: 8.5 });
  }
  feet(ctx, pdf, `${ctx.cfg.name}, made with Vallam`);
  return pdf;
}
view('paper.slips', ['payroll:1', 'self:1'], (ctx, a) => { const ids = list(a.ids ?? a.id), one = ctx.call('payroll.slip', { id: ids[0] }); return out(slipsPdf(ctx, ids), ids.length === 1 ? `Payslip-${one.employee.name}-${one.month}` : `Payslips-${one.month}`); });

export function receiptPdf(ctx, ids) {
  const pdf = new Pdf({ title: 'Receipt' });
  for (const n of ids) {
    const x = ctx.call('payments.get', { id: n }), got = x.dir === 'in';
    let y = head(ctx, pdf, got ? 'Receipt' : 'Payment advice', [['', x.no, true], ['Date', dayText(x.date)], x.ref && ['Reference', x.ref], x.status === 'cancelled' && ['', 'CANCELLED', true]]);
    pdf.line(L, y, R, y); y += 12; pdf.text(got ? 'Received with thanks from' : 'Paid to', L, y, { size: 8, color: SOFT }); y = pdf.block(x.party.name, L, y + 12, WIDE, { size: 11, bold: true }); y = pdf.block([x.party.address, x.party.gstin && `GSTIN ${x.party.gstin}`].filter(Boolean).join('\n'), L, y, 300, { size: 8.5 }) + 10;
    pdf.rect(L, y, WIDE, 30, TEAL); pdf.text([x.mode, x.tds ? `with ${rupees(x.tds)} TDS held back` : ''].filter(Boolean).join(', ') || 'Amount', L + 10, y + 9.5, { bold: true, size: 11, color: '#ffffff' }); pdf.text(rupees(x.total), L, y + 9.5, { bold: true, size: 12, color: '#ffffff', align: 'r', width: WIDE - 10 }); y += 40;
    y = pdf.block(amountInWords(x.total), L, y, WIDE, { size: 8.5, color: SOFT }) + 10;
    if (x.matches.length) y = table(pdf, y, [['For', 0, 'l', (m) => m.ref && x.side === 'supplier' ? `${m.ref} (${m.no})` : m.no], ['Its total', 100, 'r', (m) => cash(m.total)], ['Settled now', 100, 'r', (m) => cash(m.amount)]], x.matches);
    if (x.total > x.settled && x.status !== 'cancelled') y = pdf.block(`${rupees(x.total - x.settled)} is kept as an advance.`, L, y + 8, WIDE, { size: 9 });
    pdf.text(`For ${ctx.cfg.legal_name || ctx.cfg.name}`, L, y + 40, { size: 8.5, color: SOFT, align: 'r', width: WIDE });
  }
  feet(ctx, pdf, `${ctx.cfg.name}, made with Vallam`);
  return pdf;
}
view('paper.receipts', ['sales:1', 'purchases:1', 'accounts:1'], (ctx, a) => { const ids = list(a.ids ?? a.id); return out(receiptPdf(ctx, ids), ids.length === 1 ? ctx.val('SELECT no FROM payments WHERE id = ?', [ids[0]]) : `Receipts-${ctx.today}`); });
