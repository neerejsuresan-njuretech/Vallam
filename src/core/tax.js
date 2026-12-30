// Income tax on each person's salary, spread over the months that are left in the tax year (April to March).
import { op, view } from './engine.js';
import { payFor } from './people.js';
import { rulesOf, wholeYear, REGIMES, KNOWN } from './tax-rules.js';
import { fail, need, id, str, bool, money, oneOf, mulDiv, monthDays, monthOf, addMonths, sum, rupees, pan } from './util.js';

export const taxYear = (m) => (+m.slice(5, 7) >= 4 ? +m.slice(0, 4) : +m.slice(0, 4) - 1);
const label = (y) => `${y}-${String(y + 1).slice(2)}`, months = (y) => Array.from({ length: 12 }, (_, i) => addMonths(`${y}-04`, i));
const yearOf = (ctx, v) => { const y = v === undefined || v === null || v === '' ? taxYear(monthOf(ctx.today)) : +String(v).slice(0, 4); need(Number.isInteger(y) && y > 2000 && y < 2100, 'Choose a year.'); return y; };
export const plan = (ctx, emp, y) => { const p = ctx.get('SELECT * FROM tax_plans WHERE employee_id = ? AND fy = ?', [emp, label(y)]); return { regime: p?.regime || 'new', checked: !!p?.checked, by: p?.by || '', at: p?.at || '', data: p ? JSON.parse(p.data) : {} }; };

/** The year's pay: what was really paid in months already done, this month as worked out, and full pay for the months left. */
function yearPay(ctx, e, y, upto, thisMonth) {
  const slips = new Map(ctx.all("SELECT r.month, s.* FROM payslips s JOIN payruns r ON r.id = s.payrun_id WHERE s.employee_id = ? AND r.status IN ('approved', 'paid') AND r.month BETWEEN ? AND ?", [e.id, `${y}-04`, `${y + 1}-03`]).map((s) => [s.month, s]));
  const rows = months(y).map((m) => {
    const s = slips.get(m);
    if (s) return { month: m, kind: 'paid', ...s };
    if (m === upto && thisMonth) return { month: m, kind: 'now', ...thisMonth };
    const here = m >= monthOf(e.joined) && (!e.left_on || m <= monthOf(e.left_on));
    if (!here || m < upto || (!e.active && !e.left_on)) return { month: m, kind: here && m < upto ? 'missing' : 'out', gross: 0, basic: 0, hra: 0, pf: 0, pt: 0, tds: 0 };
    return { month: m, kind: 'ahead', ...payFor(ctx.cfg, { ...e, tds: 0 }, { days: monthDays(m), lop: 0 }) };
  });
  return rows;
}
function work(ctx, e, y, upto, thisMonth) {
  const p = plan(ctx, e.id, y), d = p.data, rows = yearPay(ctx, e, y, upto, thisMonth), t = (k) => sum(rows, (r) => r[k] || 0), pay = { gross: t('gross') + (d.prev_gross || 0), basic: t('basic'), hra: t('hra'), pf: t('pf') + (d.prev_pf || 0), pt: t('pt') + (d.prev_pt || 0) }, rules = rulesOf(ctx.cfg);
  const both = { new: wholeYear(rules, 'new', pay, d), old: wholeYear(rules, 'old', pay, d) }, x = both[p.regime], paid = sum(rows.filter((r) => r.kind === 'paid'), 'tds') + (d.prev_tds || 0) + (d.other_tds || 0), left = rows.filter((r) => r.kind === 'now' || r.kind === 'ahead').length;
  // Without a PAN the law asks for at least 20% wherever there is tax to take.
  const due = !e.pan && x.total ? Math.max(x.total, mulDiv(x.income, 2000, 10000)) : x.total;
  return { plan: p, rows, pay, both, chosen: x, due, paid, left, each: left ? Math.max(0, mulDiv(Math.max(0, due - paid), 1, left * 100) * 100) : 0 };
}
/** The tax to take this month. Called while a payslip is being worked out. */
export function monthTax(ctx, e, m, slip) { return work(ctx, e, taxYear(m), m, slip).each; }

const FIELDS = ['rent', 'c80', 'nps', 'health', 'health_parents', 'home', 'education', 'other_ded', 'other_income', 'prev_gross', 'prev_tds', 'prev_pf', 'prev_pt', 'other_tds'];
const self = (ctx) => ctx.val('SELECT id FROM employees WHERE user_id = ?', [ctx.user?.id ?? -1]);
function who(ctx, wanted, level) {
  const own = self(ctx), n = wanted ? id(wanted, 'Staff member') : own;
  if (!n) fail('Your sign-in isn’t linked to a staff record yet. Ask HR to link it.', 409);
  if (n !== own) ctx.must('payroll', level);
  return ctx.row('employees', n, 'Staff member');
}
/** The month the sum starts from: the first one with no approved pay yet. */
const from = (ctx, y) => { const last = ctx.val("SELECT max(month) FROM payruns WHERE status IN ('approved', 'paid') AND month BETWEEN ? AND ?", [`${y}-04`, `${y + 1}-03`]), now = monthOf(ctx.today), first = `${y}-04`; const m = last ? addMonths(last, 1) : now; return m < first ? first : m > now && y === taxYear(now) ? m : last ? m : now < first ? first : now; };
view('tax.list', 'payroll:1', (ctx, a) => {
  const y = yearOf(ctx, a.fy), start = from(ctx, y);
  const rows = ctx.all('SELECT * FROM employees WHERE joined <= ? AND (left_on IS NULL OR left_on >= ?) AND (active = 1 OR left_on IS NOT NULL) AND basic + hra + allowance > 0 ORDER BY name COLLATE NOCASE', [`${y + 1}-03-31`, `${y}-04-01`]).map((e) => {
    const w = work(ctx, e, y, start), other = w.plan.regime === 'new' ? 'old' : 'new';
    return { id: e.id, code: e.code, name: e.name, pan: e.pan, auto: !!e.tax_auto, fixed: e.tds, regime: w.plan.regime, checked: w.plan.checked, declared: Object.keys(w.plan.data).length > 0, gross: w.pay.gross, income: w.chosen.income, tax: w.due, paid: w.paid, each: w.each, other_tax: w.both[other].total, saves: Math.max(0, w.chosen.total - w.both[other].total) };
  });
  return { fy: y, label: label(y), rows, known: KNOWN.includes(y) || !!ctx.cfg.tax_rules?.new };
});
view('tax.get', ['payroll:1', 'self:1'], (ctx, a) => {
  const e = who(ctx, a.id, 1), y = yearOf(ctx, a.fy), w = work(ctx, e, y, from(ctx, y));
  return { fy: y, label: label(y), employee: { id: e.id, code: e.code, name: e.name, designation: e.designation, pan: e.pan, joined: e.joined, auto: !!e.tax_auto, fixed: e.tds }, own: e.user_id === ctx.user?.id, can_check: ctx.can('payroll', 2), ...w, known: KNOWN.includes(y) || !!ctx.cfg.tax_rules?.new };
});
op('tax.save', ['payroll:2', 'self:2'], (ctx, a) => {
  const e = who(ctx, a.id, 2), y = yearOf(ctx, a.fy), old = plan(ctx, e.id, y), hr = ctx.can('payroll', 2) && (e.user_id !== ctx.user?.id || ctx.member?.role_id === 1), d = { ...old.data };
  for (const k of FIELDS) if (a[k] !== undefined) { const v = money(a[k], 'Amount', { def: 0 }); if (v) d[k] = v; else delete d[k]; }
  for (const k of ['metro', 'parents_senior']) if (a[k] !== undefined) { if (bool(a[k])) d[k] = 1; else delete d[k]; }
  if (a.age !== undefined) { const g = oneOf(String(a.age || ''), 'Age', ['', '60', '80'], ''); if (g) d.age = g; else delete d.age; }
  if (a.landlord !== undefined) { const v = str(a.landlord, 'Landlord', { max: 120 }); if (v) d.landlord = v; else delete d.landlord; }
  if (a.landlord_pan !== undefined) { const v = pan(a.landlord_pan, 'The landlord’s PAN'); if (v) d.landlord_pan = v; else delete d.landlord_pan; }
  const regime = oneOf(a.regime, 'Regime', Object.keys(REGIMES), old.regime), checked = hr ? bool(a.checked, old.checked) : false;
  if (checked && regime === 'old' && (d.rent || 0) > 10000000) need(d.landlord_pan, 'For rent above ₹1 lakh a year, the landlord’s PAN is needed.');
  ctx.run('INSERT INTO tax_plans (employee_id, fy, regime, data, checked, by, at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (employee_id, fy) DO UPDATE SET regime = excluded.regime, data = excluded.data, checked = excluded.checked, by = excluded.by, at = excluded.at', [e.id, label(y), regime, JSON.stringify(d), checked, ctx.who, ctx.now]);
  ctx.log('tax.save', 'staff', e.id, `${e.name}: tax details for ${label(y)} ${checked && !old.checked ? 'checked' : 'changed'}, ${REGIMES[regime].toLowerCase()}`);
});
/** Turns the working-out on or off for a person. Off means the fixed amount on their staff record is taken. */
op('tax.auto', 'payroll:2', (ctx, a) => {
  const e = ctx.row('employees', id(a.id, 'Staff member'), 'Staff member'), on = bool(a.on);
  if (e.user_id && e.user_id === ctx.user?.id && ctx.member?.role_id !== 1) fail('Someone else has to change your own pay.', 403);
  ctx.update('employees', e.id, { tax_auto: on });
  ctx.log('tax.auto', 'staff', e.id, `${e.name}: income tax ${on ? 'worked out from the year’s pay' : `fixed at ${rupees(e.tds)} a month`}`);
});
/** What the quarterly salary TDS statement (Form 138) needs. */
view('tax.quarter', 'payroll:1', (ctx, a) => {
  const y = yearOf(ctx, a.fy), q = oneOf(+(a.q || Math.floor(((+ctx.today.slice(5, 7) + 8) % 12) / 3) + 1), 'Quarter', [1, 2, 3, 4]), ms = months(y).slice(q * 3 - 3, q * 3);
  const rows = ctx.all("SELECT e.id, e.code, e.name, e.pan, r.month, s.gross, s.tds FROM payslips s JOIN payruns r ON r.id = s.payrun_id JOIN employees e ON e.id = s.employee_id WHERE r.status IN ('approved', 'paid') AND r.month IN (?, ?, ?) ORDER BY e.name COLLATE NOCASE, r.month", ms), by = new Map();
  for (const r of rows) { const x = by.get(r.id) || { id: r.id, code: r.code, name: r.name, pan: r.pan, gross: 0, tds: 0, m: [0, 0, 0] }; x.gross += r.gross; x.tds += r.tds; x.m[ms.indexOf(r.month)] += r.tds; by.set(r.id, x); }
  return { fy: y, label: label(y), q, months: ms.map((m, i) => ({ month: m, tds: sum([...by.values()], (x) => x.m[i]), gross: sum(rows.filter((r) => r.month === m), 'gross'), pay_by: m.endsWith('-03') ? `${m.slice(0, 4)}-04-30` : `${addMonths(m, 1)}-07` })), due: [`${y}-07-31`, `${y}-10-31`, `${y + 1}-01-31`, `${y + 1}-05-31`][q - 1], rows: [...by.values()], owed: -(ctx.val("SELECT coalesce(sum(l.debit - l.credit), 0) FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE a.role = 'tds_out'") || 0) };
});
