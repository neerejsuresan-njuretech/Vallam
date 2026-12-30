// Staff, attendance, leave, payroll and expense claims.
import { op, view } from './engine.js';
import { post, reverse, account } from './post.js';
import { moneyAccount } from './accounts.js';
import { fail, need, dayText, str, int, id, optId, bool, date, email, money, month, oneOf, sum, mulDiv, monthDays, monthText, monthStart, monthEnd, addDays, daysBetween, weekday, rupees, fyStart, pan } from './util.js';
import { monthTax } from './tax.js';

const mine = (ctx) => ctx.val('SELECT id FROM employees WHERE user_id = ?', [ctx.user?.id ?? -1]);
/** The employee a request is about: anyone for HR, otherwise only the person asking. */
function whose(ctx, wanted, level, module = 'staff') {
  const own = mine(ctx), n = optId(wanted, 'Staff member');
  if (n && n !== own) ctx.must(module, level);
  return ctx.row('employees', n || own || fail('Your sign-in isn’t linked to a staff record yet. Ask HR to link it.', 409), 'Staff member');
}

const PAY = ['basic', 'hra', 'allowance', 'pf', 'esi', 'pt', 'tds', 'tax_auto', 'hour_cost'], IDS = ['pan', 'uan', 'esic'];
view('staff.list', 'staff:1', (ctx, a) => {
  const rows = ctx.all(`SELECT e.*, d.name AS department, m.name AS manager FROM employees e LEFT JOIN departments d ON d.id = e.department_id LEFT JOIN employees m ON m.id = e.manager_id
    WHERE (? = 1 OR e.active = 1) AND (e.name LIKE ? OR e.code LIKE ? OR e.designation LIKE ?) ORDER BY e.name COLLATE NOCASE`, [bool(a.inactive), ...Array(3).fill(`%${str(a.q, 'Search')}%`)]);
  if (!ctx.can('payroll', 1)) for (const r of rows) for (const k of [...PAY, ...IDS]) delete r[k];
  return rows;
});
view('staff.get', ['staff:1', 'self:1'], (ctx, a) => {
  const e = whose(ctx, a.id, 1), own = e.user_id === ctx.user?.id;
  if (!ctx.can('payroll', 1) && !own) for (const k of [...PAY, ...IDS]) delete e[k];
  return { ...e, department: ctx.val('SELECT name FROM departments WHERE id = ?', [e.department_id]), manager: ctx.val('SELECT name FROM employees WHERE id = ?', [e.manager_id]), balances: leaveBalances(ctx, e.id, ctx.today),
    leaves: ctx.all('SELECT l.*, t.name AS type FROM leaves l JOIN leave_types t ON t.id = l.type_id WHERE l.employee_id = ? ORDER BY l.from_date DESC LIMIT 30', [e.id]),
    payslips: own || ctx.can('payroll', 1) ? ctx.all("SELECT s.id, r.month, s.gross, s.net, r.status FROM payslips s JOIN payruns r ON r.id = s.payrun_id WHERE s.employee_id = ? AND r.status IN ('approved', 'paid') ORDER BY r.month DESC LIMIT 24", [e.id]) : [] };
});
op('staff.save', 'staff:2', (ctx, a) => {
  const old = a.id ? ctx.row('employees', id(a.id, 'Staff member'), 'Staff member') : null, v = { ...old, ...a };
  const r = { name: str(v.name, 'Name', { req: true, max: 120 }), email: email(v.email), phone: str(v.phone, 'Phone', { max: 40 }), department_id: optId(v.department_id, 'Department'), designation: str(v.designation, 'Job title', { max: 80 }), manager_id: optId(v.manager_id, 'Manager'),
    joined: date(v.joined, 'Joining date', { def: ctx.today }), left_on: date(v.left_on, 'Leaving date', { req: false }), active: bool(v.active, true), user_id: optId(v.user_id, 'Sign-in') };
  if (IDS.some((k) => a[k] !== undefined && a[k] !== (old?.[k] ?? ''))) { ctx.must('payroll', 2); r.pan = pan(v.pan); r.uan = str(v.uan, 'UAN', { max: 12 }).replace(/\s/g, ''); r.esic = str(v.esic, 'ESI number', { max: 17 }); if (r.uan && !/^\d{12}$/.test(r.uan)) fail('A UAN has 12 digits.'); }
  if (r.left_on) need(r.left_on >= r.joined, 'The leaving date can’t be before the joining date.');
  if (old && r.manager_id === old.id) fail('Someone can’t be their own manager.');
  if (r.user_id) need(ctx.get('SELECT 1 FROM members WHERE user_id = ?', [r.user_id]), 'That sign-in isn’t part of this company.');
  const touches = PAY.some((k) => a[k] !== undefined && String(+a[k]) !== String(old?.[k] ?? 0));
  if (touches) {
    ctx.must('payroll', 2);
    if (old && old.user_id === ctx.user?.id && ctx.member?.role_id !== 1) fail('Someone else has to change your own pay.', 403);
    Object.assign(r, { basic: money(v.basic, 'Basic pay', { def: 0 }), hra: money(v.hra, 'House rent allowance', { def: 0 }), allowance: money(v.allowance, 'Other allowances', { def: 0 }), pf: bool(v.pf), esi: bool(v.esi), pt: money(v.pt, 'Professional tax', { def: 0 }), tds: money(v.tds, 'Income tax', { def: 0 }), tax_auto: bool(v.tax_auto), hour_cost: money(v.hour_cost, 'Cost of an hour', { def: 0 }) });
  }
  if (old) ctx.update('employees', old.id, r);
  const n = old?.id || ctx.insert('employees', { code: str(a.code, 'Staff code', { max: 20 }) || ctx.number('employee', ctx.today), ...r, created_at: ctx.now });
  ctx.log('staff.save', 'staff', n, `${r.name} ${old ? 'changed' : 'added'}${touches ? ', pay included' : ''}`);
  return { id: n };
});
op('leave_types.save', 'staff:3', (ctx, a) => {
  const r = { name: str(a.name, 'Name', { req: true, max: 60 }), days: int(a.days, 'Days a year', { min: 0, max: 366, def: 0 }), paid: bool(a.paid, true), active: bool(a.active, true) };
  if (a.id) { ctx.row('leave_types', id(a.id, 'Leave type'), 'Leave type'); ctx.update('leave_types', a.id, r); return { id: a.id }; }
  return { id: ctx.insert('leave_types', r) };
});
view('holidays.list', 'any', (ctx, a) => ctx.all('SELECT * FROM holidays WHERE date LIKE ? ORDER BY date', [`${str(a.year, 'Year', { max: 4 }) || ctx.today.slice(0, 4)}%`]));
op('holidays.save', 'staff:2', (ctx, a) => { const d = date(a.date, 'Date'), name = str(a.name, 'Name', { max: 80 }); name ? ctx.run('INSERT INTO holidays (date, name) VALUES (?, ?) ON CONFLICT (date) DO UPDATE SET name = excluded.name', [d, name]) : ctx.run('DELETE FROM holidays WHERE date = ?', [d]); });

// ---- leave (days are kept in halves: 3 means a day and a half) -----------------------
export function workingDays(ctx, from, to) {
  const off = ctx.cfg.week_off, hol = new Set(ctx.all('SELECT date FROM holidays WHERE date BETWEEN ? AND ?', [from, to]).map((h) => h.date)), out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) if (!off.includes(weekday(d)) && !hol.has(d)) out.push(d);
  return out;
}
function leaveBalances(ctx, emp, d) {
  const y = d.slice(0, 4); // leave runs by calendar year
  return ctx.all(`SELECT t.id, t.name, t.paid, t.days * 2 AS allowed, coalesce((SELECT sum(l.days) FROM leaves l WHERE l.type_id = t.id AND l.employee_id = ? AND l.status = 'approved' AND l.from_date LIKE ?), 0) AS taken,
    coalesce((SELECT sum(l.days) FROM leaves l WHERE l.type_id = t.id AND l.employee_id = ? AND l.status = 'pending' AND l.from_date LIKE ?), 0) AS waiting FROM leave_types t WHERE t.active = 1 ORDER BY t.id`, [emp, y + '%', emp, y + '%']);
}
op('leave.ask', ['self:2', 'staff:2'], (ctx, a) => {
  const e = whose(ctx, a.employee_id, 2), t = ctx.row('leave_types', id(a.type_id, 'Kind of leave'), 'Kind of leave'), from = date(a.from_date, 'First day'), half = bool(a.half), to = half ? from : date(a.to_date, 'Last day', { def: from });
  need(to >= from, 'The last day can’t be before the first.');
  need(from.slice(0, 4) === to.slice(0, 4), 'Ask separately for the days in each calendar year.');
  need(daysBetween(from, to) < 200, 'That is too long for one request.');
  const days = workingDays(ctx, from, to).length * (half ? 1 : 2);
  need(days, 'Those are all days off already.');
  if (ctx.get("SELECT 1 FROM leaves WHERE employee_id = ? AND status IN ('pending', 'approved') AND from_date <= ? AND to_date >= ?", [e.id, to, from])) fail('There is already leave on some of those days.', 409);
  const b = leaveBalances(ctx, e.id, from).find((x) => x.id === t.id);
  if (t.paid && t.days && days > b.allowed - b.taken - b.waiting) fail(`Only ${(b.allowed - b.taken - b.waiting) / 2} days of ${t.name.toLowerCase()} are left. Use unpaid leave for the rest.`, 409);
  const n = ctx.insert('leaves', { employee_id: e.id, type_id: t.id, from_date: from, to_date: to, half, days, reason: str(a.reason, 'Reason', { max: 300 }), created_at: ctx.now });
  ctx.log('leave.ask', 'leave', n, `${e.name} asked for ${days / 2} ${days > 2 ? 'days' : 'day'} of ${t.name.toLowerCase()} from ${dayText(from)}`);
  return { id: n, days };
});
const manages = (ctx, emp) => { const me = mine(ctx); return me && emp.manager_id === me; };
op('leave.decide', ['self:2', 'staff:3'], (ctx, a) => {
  const l = ctx.row('leaves', id(a.id, 'Leave'), 'Leave'), e = ctx.row('employees', l.employee_id, 'Staff member'), to = oneOf(a.to, 'Decision', ['approved', 'rejected', 'cancelled']), own = e.user_id === ctx.user?.id;
  if (to === 'cancelled') {
    need(own || ctx.can('staff', 3), 'Only the person or HR can cancel this.', 403);
    need(l.status === 'pending' || (l.status === 'approved' && (ctx.can('staff', 3) || l.from_date > ctx.today)), 'This leave can’t be cancelled any more.');
  } else {
    need(ctx.can('staff', 3) || manages(ctx, e), 'Only their manager or HR can decide this.', 403);
    need(!own || ctx.member?.role_id === 1, 'Someone else has to decide your own leave.', 403);
    need(l.status === 'pending', `This leave is already ${l.status}.`);
  }
  const wasOn = l.status === 'approved';
  if (wasOn && ctx.get("SELECT 1 FROM payruns WHERE month BETWEEN ? AND ? AND status IN ('approved', 'paid')", [l.from_date.slice(0, 7), l.to_date.slice(0, 7)])) fail('Pay for that month is already approved, so this leave stays as it is.');
  ctx.update('leaves', l.id, { status: to, decided_by: ctx.who, decided_at: ctx.now });
  for (const d of workingDays(ctx, l.from_date, l.to_date)) {
    if (to === 'approved') ctx.run('INSERT INTO attendance (employee_id, date, status) VALUES (?, ?, ?) ON CONFLICT (employee_id, date) DO UPDATE SET status = excluded.status', [e.id, d, l.half ? 'H' : 'L']);
    else if (wasOn) ctx.run("DELETE FROM attendance WHERE employee_id = ? AND date = ? AND status IN ('L', 'H')", [e.id, d]);
  }
  ctx.log('leave.decide', 'leave', l.id, `${e.name}’s leave from ${dayText(l.from_date)} ${to}`);
});
view('leave.list', ['staff:1', 'self:1'], (ctx, a) => {
  const hr = ctx.can('staff', 1), me = mine(ctx) || -1, st = str(a.state, 'State');
  return ctx.all(`SELECT l.*, e.name AS employee, e.manager_id, t.name AS type, t.paid FROM leaves l JOIN employees e ON e.id = l.employee_id JOIN leave_types t ON t.id = l.type_id WHERE (? = 1 OR l.employee_id = ? OR e.manager_id = ?) AND (? = '' OR l.status = ?) ORDER BY l.from_date DESC, l.id DESC LIMIT 500`, [hr, me, me, st, st])
    .map((l) => ({ ...l, mine: l.employee_id === me, can_decide: l.status === 'pending' && (ctx.can('staff', 3) || l.manager_id === me) && (l.employee_id !== me || ctx.member?.role_id === 1) }));
});

// ---- attendance: P present, A absent, H half day, L leave, W worked on a day off -------------
view('attendance.month', 'staff:1', (ctx, a) => {
  const m = month(a.month, 'Month');
  return { month: m, days: monthDays(m), off: ctx.cfg.week_off, holidays: ctx.all('SELECT * FROM holidays WHERE date LIKE ?', [m + '%']), staff: ctx.all('SELECT id, code, name, joined, left_on FROM employees WHERE joined <= ? AND (left_on IS NULL OR left_on >= ?) AND (active = 1 OR left_on IS NOT NULL) ORDER BY name COLLATE NOCASE', [monthEnd(m), monthStart(m)]),
    marks: ctx.all('SELECT employee_id, date, status FROM attendance WHERE date LIKE ?', [m + '%']) };
});
op('attendance.mark', 'staff:2', (ctx, a) => {
  const rows = a.rows || [];
  need(rows.length && rows.length <= 5000, 'Nothing to mark.');
  for (const r of rows) {
    const e = ctx.row('employees', id(r.employee_id, 'Staff member'), 'Staff member'), d = date(r.date, 'Date');
    need(d >= e.joined && (!e.left_on || d <= e.left_on), `${e.name} wasn’t working here on ${dayText(d)}.`);
    if (ctx.get("SELECT 1 FROM payruns WHERE month = ? AND status IN ('approved', 'paid')", [d.slice(0, 7)])) fail(`Pay for ${monthText(d.slice(0, 7))} is already approved, so its attendance is closed.`);
    if (!r.status) ctx.run('DELETE FROM attendance WHERE employee_id = ? AND date = ?', [e.id, d]);
    else ctx.run('INSERT INTO attendance (employee_id, date, status) VALUES (?, ?, ?) ON CONFLICT (employee_id, date) DO UPDATE SET status = excluded.status', [e.id, d, oneOf(r.status, 'Mark', ['P', 'A', 'H', 'L', 'W'])]);
  }
  ctx.log('attendance.mark', 'attendance', null, `Attendance marked: ${rows.length} entr${rows.length > 1 ? 'ies' : 'y'}`);
});

// ---- payroll -----------------------------------------------------------------------------
/** Days lost to absence and unpaid leave, in halves. Days nobody marked count as worked. */
function lostDays(ctx, e, m) {
  const from = monthStart(m), to = monthEnd(m), work = new Set(workingDays(ctx, from, to));
  const unpaid = ctx.all("SELECT l.from_date, l.to_date, l.half FROM leaves l JOIN leave_types t ON t.id = l.type_id WHERE l.employee_id = ? AND l.status = 'approved' AND t.paid = 0 AND l.from_date <= ? AND l.to_date >= ?", [e.id, to, from]);
  const halfLeave = new Set(ctx.all("SELECT from_date FROM leaves WHERE employee_id = ? AND status = 'approved' AND half = 1 AND from_date BETWEEN ? AND ?", [e.id, from, to]).map((l) => l.from_date));
  const lost = new Map(), add = (d, n) => lost.set(d, Math.min(2, (lost.get(d) || 0) + n));
  for (const x of ctx.all('SELECT date, status FROM attendance WHERE employee_id = ? AND date BETWEEN ? AND ?', [e.id, from, to])) {
    if (!work.has(x.date)) continue;
    if (x.status === 'A') add(x.date, 2);
    else if (x.status === 'H' && !halfLeave.has(x.date)) add(x.date, 1);
  }
  for (const l of unpaid) for (const d of work) if (d >= l.from_date && d <= l.to_date) add(d, l.half ? 1 : 2);
  return sum([...lost.values()], (n) => n);
}
export function payFor(cfg, e, { days, lop, bonus = 0, other = 0, gone = 0 }) {
  const part = (v) => mulDiv(v, days * 2 - lop - gone, days * 2), rupee = (v) => mulDiv(v, 1, 100) * 100;
  const basic = part(e.basic), hra = part(e.hra), allowance = part(e.allowance), gross = basic + hra + allowance + bonus;
  // Pay that counts for PF is the basic, but never less than the set share of the whole (half, under the labour codes).
  const wage = Math.min(Math.max(basic, mulDiv(gross, cfg.pf_min_wage, 10000)), cfg.pf_ceiling);
  const pf = e.pf ? rupee(mulDiv(wage, cfg.pf_rate, 10000)) : 0, er_pf = e.pf ? rupee(mulDiv(wage, cfg.pf_rate, 10000)) + rupee(mulDiv(wage, cfg.pf_admin, 10000)) + rupee(mulDiv(wage, cfg.pf_edli, 10000)) : 0;
  const inEsi = e.esi && e.basic + e.hra + e.allowance <= cfg.esi_ceiling, up = (v) => Math.ceil(v / 100) * 100;
  const esi = inEsi ? up(mulDiv(gross, cfg.esi_rate, 10000)) : 0, er_esi = inEsi ? up(mulDiv(gross, cfg.esi_er_rate, 10000)) : 0;
  const pt = gross ? e.pt : 0, tds = gross ? e.tds : 0;
  return { basic, hra, allowance, bonus, gross, pf, esi, pt, tds, other, net: gross - pf - esi - pt - tds - other, er_pf, er_esi };
}
function total(ctx, runId) {
  const s = ctx.get('SELECT coalesce(sum(gross), 0) AS gross, coalesce(sum(pf + esi + pt + tds + other), 0) AS deductions, coalesce(sum(er_pf + er_esi), 0) AS employer, coalesce(sum(net), 0) AS net FROM payslips WHERE payrun_id = ?', [runId]);
  ctx.update('payruns', runId, s);
  return s;
}
function slip(ctx, e, m, extra) {
  const days = monthDays(m), start = monthStart(m), end = monthEnd(m);
  const gone = 2 * ((e.joined > start ? daysBetween(start, e.joined) : 0) + (e.left_on && e.left_on < end ? daysBetween(e.left_on, end) : 0));
  const lop = Math.min(days * 2 - gone, extra?.lop ?? lostDays(ctx, e, m));
  const p = payFor(ctx.cfg, e, { days, lop, gone, bonus: extra?.bonus || 0, other: extra?.other || 0 });
  // Income tax: a figure typed on the slip, or the one worked out from the year, or the fixed amount on the staff record.
  const own = extra?.tds !== undefined && extra.tds !== null;
  if (p.gross && (own || e.tax_auto)) { const t = own ? extra.tds : Math.min(monthTax(ctx, e, m, { ...p, tds: 0 }), Math.max(0, p.net + p.tds)); p.net += p.tds - t; p.tds = t; }
  need(p.net >= 0, `${e.name}’s deductions are more than the pay for ${monthText(m)}.`);
  return { days, lop, ...p, tax_own: own, note: extra?.note || '' };
}
op('payroll.start', 'payroll:2', (ctx, a) => {
  const m = month(a.month, 'Month');
  need(m <= ctx.today.slice(0, 7), 'That month hasn’t started yet.');
  need(!ctx.get("SELECT 1 FROM payruns WHERE month = ? AND status <> 'cancelled'", [m]), `Pay for ${monthText(m)} is already started.`);
  const staff = ctx.all('SELECT * FROM employees WHERE joined <= ? AND (left_on IS NULL OR left_on >= ?) AND basic + hra + allowance > 0 AND (active = 1 OR left_on IS NOT NULL) ORDER BY name COLLATE NOCASE', [monthEnd(m), monthStart(m)]);
  need(staff.length, 'Nobody has pay set for that month. Add pay on each staff record first.');
  const n = ctx.insert('payruns', { month: m, created_by: ctx.who, created_at: ctx.now });
  for (const e of staff) ctx.insert('payslips', { payrun_id: n, employee_id: e.id, ...slip(ctx, e, m) });
  const s = total(ctx, n);
  ctx.log('payroll.start', 'payrun', n, `Pay for ${monthText(m)} worked out for ${staff.length} people: ${rupees(s.net)}`);
  return { id: n };
});
op('payroll.edit', 'payroll:2', (ctx, a) => {
  const s = ctx.row('payslips', id(a.id, 'Payslip'), 'Payslip'), r = ctx.row('payruns', s.payrun_id, 'Pay run'), e = ctx.row('employees', s.employee_id, 'Staff member');
  need(r.status === 'draft', 'This pay run is already approved.');
  const x = slip(ctx, e, r.month, { lop: int(a.lop, 'Days lost', { min: 0, max: 62, def: s.lop }), bonus: money(a.bonus, 'Bonus', { def: s.bonus }), other: money(a.other, 'Other deduction', { def: s.other }), note: str(a.note ?? s.note, 'Note', { max: 200 }), tds: a.tds === null || a.tds === '' ? null : a.tds !== undefined && +a.tds !== s.tds ? money(a.tds, 'Income tax') : s.tax_own ? s.tds : null });
  ctx.update('payslips', s.id, x);
  total(ctx, r.id);
  ctx.log('payroll.edit', 'payrun', r.id, `${e.name}’s pay for ${monthText(r.month)} changed to ${rupees(x.net)}`);
});
op('payroll.approve', 'payroll:3', (ctx, a) => {
  const r = ctx.row('payruns', id(a.id, 'Pay run'), 'Pay run');
  need(r.status === 'draft', `This pay run is already ${r.status}.`);
  const s = ctx.get('SELECT sum(gross) AS gross, sum(pf) AS pf, sum(er_pf) AS er_pf, sum(esi) AS esi, sum(er_esi) AS er_esi, sum(pt) AS pt, sum(tds) AS tds, sum(other) AS other, sum(net) AS net FROM payslips WHERE payrun_id = ?', [r.id]), d = monthEnd(r.month) > ctx.today ? ctx.today : monthEnd(r.month);
  // "Other" deductions reduce what the company spends on pay, such as recovering an advance or a loss.
  post(ctx, { date: d, kind: 'payroll', docType: 'payrun', docId: r.id, narration: `Salaries for ${monthText(r.month)}`, lines: [{ role: 'salaries', dr: s.gross - s.other }, { role: 'employer', dr: s.er_pf + s.er_esi }, { role: 'pf_due', cr: s.pf + s.er_pf }, { role: 'esi_due', cr: s.esi + s.er_esi }, { role: 'pt_due', cr: s.pt }, { role: 'tds_out', cr: s.tds }, { role: 'salary_due', cr: s.net }] });
  ctx.update('payruns', r.id, { status: 'approved', approved_by: ctx.who });
  ctx.log('payroll.approve', 'payrun', r.id, `Pay for ${monthText(r.month)} approved: ${rupees(s.net)}`);
});
op('payroll.pay', ['payroll:3', 'accounts:3'], (ctx, a) => {
  const r = ctx.row('payruns', id(a.id, 'Pay run'), 'Pay run'), acc = moneyAccount(ctx, a.account_id), d = date(a.date, 'Date', { def: ctx.today });
  need(r.status === 'approved', r.status === 'draft' ? 'Approve the pay run first.' : `This pay run is already ${r.status}.`);
  post(ctx, { date: d, kind: 'payroll', docType: 'payrun', docId: r.id, narration: `Salaries paid for ${monthText(r.month)}`, lines: [{ role: 'salary_due', dr: r.net }, { account: acc.id, cr: r.net }] });
  ctx.update('payruns', r.id, { status: 'paid', paid_on: d });
  ctx.log('payroll.pay', 'payrun', r.id, `Pay for ${monthText(r.month)} recorded as paid from ${acc.name}: ${rupees(r.net)}`);
});
op('payroll.cancel', 'payroll:3', (ctx, a) => {
  const r = ctx.row('payruns', id(a.id, 'Pay run'), 'Pay run');
  need(r.status !== 'cancelled', 'This pay run is already cancelled.');
  need(r.status !== 'paid' || str(a.reason, 'Reason'), 'Say why a paid run is being undone.');
  reverse(ctx, 'payrun', r.id, ctx.today, str(a.reason, 'Reason', { max: 200 }) || `Pay for ${monthText(r.month)} cancelled`);
  ctx.update('payruns', r.id, { status: 'cancelled' });
  ctx.log('payroll.cancel', 'payrun', r.id, `Pay for ${monthText(r.month)} cancelled`);
});
view('payroll.list', 'payroll:1', (ctx) => ctx.all('SELECT r.*, (SELECT count(*) FROM payslips WHERE payrun_id = r.id) AS people FROM payruns r ORDER BY r.month DESC, r.id DESC LIMIT 200'));
view('payroll.get', 'payroll:1', (ctx, a) => {
  const r = ctx.row('payruns', id(a.id, 'Pay run'), 'Pay run');
  return { ...r, slips: ctx.all('SELECT s.*, e.name, e.code, e.designation FROM payslips s JOIN employees e ON e.id = s.employee_id WHERE s.payrun_id = ? ORDER BY e.name COLLATE NOCASE', [r.id]), journals: ctx.all("SELECT id, no, date, narration FROM journals WHERE doc_type = 'payrun' AND doc_id = ? ORDER BY id", [r.id]) };
});
view('payroll.slip', ['payroll:1', 'self:1'], (ctx, a) => {
  const s = ctx.row('payslips', id(a.id, 'Payslip'), 'Payslip'), r = ctx.row('payruns', s.payrun_id, 'Pay run');
  if (s.employee_id !== mine(ctx)) ctx.must('payroll', 1); else if (!ctx.can('payroll', 1)) need(['approved', 'paid'].includes(r.status), 'That payslip isn’t ready yet.', 403);
  return { ...s, month: r.month, status: r.status, paid_on: r.paid_on, employee: ctx.get('SELECT e.code, e.name, e.designation, e.joined, e.pan, e.uan, e.email, d.name AS department FROM employees e LEFT JOIN departments d ON d.id = e.department_id WHERE e.id = ?', [s.employee_id]) };
});

// ---- expense claims ---------------------------------------------------------------------------
op('claims.save', ['self:2', 'staff:2'], (ctx, a) => {
  const e = whose(ctx, a.employee_id, 2), d = date(a.date, 'Date', { def: ctx.today });
  need(Array.isArray(a.lines) && a.lines.length, 'Add at least one expense.');
  const lines = a.lines.map((l, i) => {
    const acc = ctx.row('accounts', id(l.account_id, `Kind of expense on line ${i + 1}`), 'Account');
    need(acc.type === 'expense' && !acc.control, `${acc.name} isn’t an expense.`);
    return { date: date(l.date, `Date on line ${i + 1}`, { def: d }), account_id: acc.id, description: str(l.description, `What line ${i + 1} was for`, { max: 200 }) || acc.name, amount: money(l.amount, `Amount on line ${i + 1}`, { min: 1 }), project_id: optId(l.project_id, 'Project') };
  });
  const n = ctx.insert('claims', { no: ctx.number('claim', d), employee_id: e.id, date: d, title: str(a.title, 'Title', { req: true, max: 120 }), total: sum(lines, 'amount'), created_at: ctx.now });
  for (const l of lines) ctx.insert('claim_lines', { claim_id: n, ...l });
  ctx.log('claims.save', 'claim', n, `${e.name} claimed ${rupees(sum(lines, 'amount'))}`);
  return { id: n };
});
view('claims.list', ['staff:1', 'accounts:1', 'self:1'], (ctx, a) => {
  const all = ctx.can('staff', 1) || ctx.can('accounts', 1), me = mine(ctx) || -1, st = str(a.state, 'State');
  return ctx.all(`SELECT c.*, e.name AS employee FROM claims c JOIN employees e ON e.id = c.employee_id WHERE (? = 1 OR c.employee_id = ? OR e.manager_id = ?) AND (? = '' OR c.status = ?) ORDER BY c.id DESC LIMIT 500`, [all, me, me, st, st]);
});
view('claims.get', ['staff:1', 'accounts:1', 'self:1'], (ctx, a) => {
  const c = ctx.row('claims', id(a.id, 'Claim'), 'Claim'), e = ctx.row('employees', c.employee_id, 'Staff member'), me = mine(ctx);
  need(ctx.can('staff', 1) || ctx.can('accounts', 1) || c.employee_id === me || manages(ctx, e), 'That claim isn’t yours.', 403);
  return { ...c, employee: e.name, mine: c.employee_id === me, can_decide: c.status === 'pending' && (ctx.can('accounts', 3) || ctx.can('staff', 3) || manages(ctx, e)) && (c.employee_id !== me || ctx.member?.role_id === 1), lines: ctx.all('SELECT l.*, a.name AS account, p.name AS project FROM claim_lines l JOIN accounts a ON a.id = l.account_id LEFT JOIN projects p ON p.id = l.project_id WHERE l.claim_id = ?', [c.id]) };
});
op('claims.decide', ['self:2', 'staff:3', 'accounts:3'], (ctx, a) => {
  const c = ctx.row('claims', id(a.id, 'Claim'), 'Claim'), e = ctx.row('employees', c.employee_id, 'Staff member'), to = oneOf(a.to, 'Decision', ['approved', 'rejected', 'cancelled']), own = e.user_id === ctx.user?.id;
  need(c.status === 'pending', `This claim is already ${c.status}.`);
  if (to === 'cancelled') need(own || ctx.can('staff', 3), 'Only the person can take this back.', 403);
  else {
    need(ctx.can('accounts', 3) || ctx.can('staff', 3) || manages(ctx, e), 'Only their manager, HR or accounts can decide this.', 403);
    need(!own || ctx.member?.role_id === 1, 'Someone else has to decide your own claim.', 403);
  }
  if (to === 'approved') post(ctx, { date: c.date > ctx.today ? c.date : ctx.today, kind: 'claim', docType: 'claim', docId: c.id, narration: `${c.no}, ${e.name}: ${c.title}`, lines: [...ctx.all('SELECT * FROM claim_lines WHERE claim_id = ?', [c.id]).map((l) => ({ account: l.account_id, dr: l.amount, memo: l.description, project: l.project_id })), { role: 'claims_due', cr: c.total }] });
  ctx.update('claims', c.id, { status: to, decided_by: ctx.who, decided_at: ctx.now, note: str(a.note, 'Note', { max: 200 }) });
  ctx.log('claims.decide', 'claim', c.id, `${c.no} ${to}`);
});
op('claims.pay', 'accounts:2', (ctx, a) => {
  const c = ctx.row('claims', id(a.id, 'Claim'), 'Claim'), acc = moneyAccount(ctx, a.account_id), d = date(a.date, 'Date', { def: ctx.today });
  need(c.status === 'approved', `This claim is ${c.status}.`);
  post(ctx, { date: d, kind: 'claim', docType: 'claim', docId: c.id, narration: `${c.no} repaid`, lines: [{ role: 'claims_due', dr: c.total }, { account: acc.id, cr: c.total }] });
  ctx.update('claims', c.id, { status: 'paid', paid_on: d });
  ctx.log('claims.pay', 'claim', c.id, `${c.no} repaid: ${rupees(c.total)}`);
});
