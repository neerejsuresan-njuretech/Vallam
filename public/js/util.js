// Small helpers shared by every module. Money is whole paise, quantity is
// thousandths of a unit, and rates are hundredths of a percent, all integers,
// so sums never drift the way decimal fractions do.

export class AppError extends Error {
  constructor(message, status = 400, extra) {
    super(message);
    this.status = status;
    if (extra) Object.assign(this, extra);
  }
}
export const fail = (message, status, extra) => { throw new AppError(message, status, extra); };
export const need = (ok, message, status) => { if (!ok) fail(message, status); };

/** a × b ÷ c, rounded half away from zero, exact for any size. */
export function mulDiv(a, b, c) {
  let n = BigInt(a) * BigInt(b);
  const d = BigInt(c);
  const neg = n < 0n !== d < 0n;
  if (n < 0n) n = -n;
  const ad = d < 0n ? -d : d;
  const q = Number((n * 2n + ad) / (ad * 2n));
  if (!Number.isSafeInteger(q)) fail('That amount is too large.');
  return neg ? -q || 0 : q;
}

export const sum = (rows, f) => rows.reduce((t, r) => t + (typeof f === 'function' ? f(r) : r[f] || 0), 0);

// ---- reading input -------------------------------------------------------
export function int(v, name, { min = -1e15, max = 1e15, def } = {}) {
  if (v === undefined || v === null || v === '') {
    if (def !== undefined) return def;
    fail(`${name} is required.`);
  }
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isSafeInteger(n)) fail(`${name} must be a whole number.`);
  if (n < min) fail(min === 0 ? `${name} can't be negative.` : min === 1 ? `${name} must be more than zero.` : `${name} is too small.`);
  if (n > max) fail(`${name} is too large.`);
  return n;
}
export const money = (v, name, o = {}) => int(v, name, { min: 0, max: 1e14, ...o });
export const id = (v, name) => int(v, name, { min: 1 });
export const optId = (v, name) => (v === undefined || v === null || v === '' || v === 0 ? null : id(v, name));

export function str(v, name, { max = 200, req = false, def = '' } = {}) {
  if (v === undefined || v === null) v = def;
  if (typeof v !== 'string') v = String(v);
  v = v.trim();
  if (req && !v) fail(`${name} is required.`);
  if (v.length > max) fail(`${name} is too long (${max} characters at most).`);
  return v;
}
export function oneOf(v, name, list, def) {
  if ((v === undefined || v === null || v === '') && def !== undefined) return def;
  if (!list.includes(v)) fail(`${name} must be one of: ${list.join(', ')}.`);
  return v;
}
export const bool = (v, def = false) => (v === undefined || v === null || v === '' ? def : v === true || v === 1 || v === '1' || v === 'true' || v === 'yes');

export function date(v, name, { req = true, def } = {}) {
  if (v === undefined || v === null || v === '') {
    if (def !== undefined) return def;
    if (!req) return null;
    fail(`${name} is required.`);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) fail(`${name} isn't a valid date.`);
  const d = new Date(v + 'T00:00:00Z');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v) fail(`${name} isn't a valid date.`);
  if (v < '1990-01-01' || v > '2100-01-01') fail(`${name} is out of range.`);
  return v;
}
export function month(v, name) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(v || '')) fail(`${name} isn't a valid month.`);
  return v;
}
export function email(v, name = 'Email', req = false) {
  v = str(v, name, { max: 200, req }).toLowerCase();
  if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) fail(`${name} doesn't look right.`);
  return v;
}

// ---- dates ---------------------------------------------------------------
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5);
/** 2026-07-05 as 5 Jul 2026. */
export const dayText = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** 2026-07 as July 2026. */
export const monthText = (m) => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const monthOf = (d) => d.slice(0, 7);
export const monthDays = (m) => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
export const monthStart = (m) => m + '-01';
export const monthEnd = (m) => `${m}-${String(monthDays(m)).padStart(2, '0')}`;
export function addMonths(m, n) {
  const t = +m.slice(0, 4) * 12 + (+m.slice(5, 7) - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}
export const weekday = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
/** First day of the financial year that holds date d, when years start in month m (1 to 12). */
export function fyStart(d, m = 4) {
  const y = +d.slice(0, 4), mm = +d.slice(5, 7);
  return `${mm >= m ? y : y - 1}-${String(m).padStart(2, '0')}-01`;
}
export function fyLabel(d, m = 4) {
  const y = +fyStart(d, m).slice(0, 4);
  return m === 1 ? String(y) : `${String(y % 100).padStart(2, '0')}-${String((y + 1) % 100).padStart(2, '0')}`;
}

// ---- India ---------------------------------------------------------------
export const STATES = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana',
  '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', 10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland',
  14: 'Manipur', 15: 'Mizoram', 16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand', 21: 'Odisha',
  22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat', 26: 'Dadra and Nagar Haveli and Daman and Diu', 27: 'Maharashtra',
  29: 'Karnataka', 30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu', 34: 'Puducherry', 35: 'Andaman and Nicobar Islands',
  36: 'Telangana', 37: 'Andhra Pradesh', 38: 'Ladakh', 97: 'Other territory', 96: 'Outside India',
};
const B36 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export function gstinCheckChar(first14) {
  let t = 0;
  for (let i = 0; i < 14; i++) {
    const p = B36.indexOf(first14[i]) * (i % 2 ? 2 : 1);
    t += Math.floor(p / 36) + (p % 36);
  }
  return B36[(36 - (t % 36)) % 36];
}
export function gstin(v, name = 'GSTIN') {
  v = str(v, name, { max: 20 }).toUpperCase().replace(/\s/g, '');
  if (!v) return '';
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(v) || !STATES[v.slice(0, 2)]) fail(`${name} should be 15 characters, like 32ABCDE1234F1Z5.`);
  if (gstinCheckChar(v.slice(0, 14)) !== v[14]) fail(`${name} has a typing mistake: its last character doesn't match the rest.`);
  return v;
}

export function pin(v, name = 'PIN code') {
  v = str(v, name, { max: 10 }).replace(/\s/g, '');
  if (v && !/^[1-9]\d{5}$/.test(v)) fail(`${name} has 6 digits.`);
  return v;
}
export function pan(v, name = 'PAN') {
  v = str(v, name, { max: 12 }).toUpperCase().replace(/\s/g, '');
  if (v && !/^[A-Z]{5}\d{4}[A-Z]$/.test(v)) fail(`${name} should look like ABCDE1234F.`);
  return v;
}
/** 2026-07-05 as 05/07/2026, or with another sign between. */
export const dmy = (d, s = '/') => (d ? d.split('-').reverse().join(s) : '');
/** 05/07/2026, 05-07-2026 or 2026-07-05, with or without a time, as 2026-07-05. */
export function readDate(t) {
  t = String(t || '').trim();
  let m = /^(\d{4})-(\d\d)-(\d\d)/.exec(t);
  if (m) return m[0];
  m = /^(\d\d?)[/-](\d\d?)[/-](\d{4})/.exec(t);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen',
  'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const two = (n) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ' ' + ONES[n % 10] : ''}`);
function words(n) {
  if (n === 0) return 'Zero';
  const out = [];
  const crore = Math.floor(n / 1e7);
  if (crore) out.push(words(crore) + ' Crore');
  n %= 1e7;
  const lakh = Math.floor(n / 1e5); if (lakh) out.push(two(lakh) + ' Lakh'); n %= 1e5;
  const th = Math.floor(n / 1000); if (th) out.push(two(th) + ' Thousand'); n %= 1000;
  const h = Math.floor(n / 100); if (h) out.push(ONES[h] + ' Hundred'); n %= 100;
  if (n) out.push(two(n));
  return out.join(' ');
}
export function amountInWords(paise) {
  const p = Math.abs(paise), r = Math.floor(p / 100), c = p % 100;
  return `Rupees ${words(r)}${c ? ` and ${two(c)} Paise` : ''} Only`;
}

// ---- display, for messages and audit lines --------------------------------
export function rupees(p) {
  const neg = p < 0; p = Math.abs(p);
  const [r, d] = (p / 100).toFixed(2).split('.');
  const head = r.length > 3 ? r.slice(0, -3).replace(/\B(?=(\d\d)+$)/g, ',') + ',' + r.slice(-3) : r;
  return `${neg ? '-' : ''}₹${head}.${d}`;
}
export const qtyText = (q) => String(q / 1000);

/** One line of a sale or purchase: quantities, discount and GST worked out to the paisa. */
export function lineAmounts({ qty, rate, disc = 0, gst = 0 }, { inclusive = false, interstate = false } = {}) {
  const gross = mulDiv(qty, rate, 1000);
  const discount = mulDiv(gross, disc, 10000);
  const net = gross - discount;
  let taxable = net, cgst = 0, sgst = 0, igst = 0;
  if (gst) {
    if (interstate) {
      if (inclusive) { taxable = mulDiv(net, 10000, 10000 + gst); igst = net - taxable; } else igst = mulDiv(net, gst, 10000);
    } else if (inclusive) {
      const t = net - mulDiv(net, 10000, 10000 + gst);
      cgst = sgst = Math.floor(t / 2);
      taxable = net - cgst - sgst;
    } else cgst = sgst = mulDiv(net, gst, 20000);
  }
  return { gross, discount, taxable, cgst, sgst, igst, amount: taxable + cgst + sgst + igst };
}
