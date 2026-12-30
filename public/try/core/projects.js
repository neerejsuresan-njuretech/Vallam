// Projects, tasks, hours, leads and the asset register.
import { op, view } from './engine.js';
import { post, reverseJournal, account } from './post.js';
import { saveDoc } from './docs.js';
import { saveParty } from './parties.js';
import { moneyAccount } from './accounts.js';
import { fail, need, str, int, id, optId, bool, date, email, money, month, oneOf, sum, mulDiv, monthEnd, monthOf, monthText, addMonths, rupees } from './util.js';

const mine = (ctx) => ctx.val('SELECT id FROM employees WHERE user_id = ?', [ctx.user?.id ?? -1]);

// ---- projects ------------------------------------------------------------------
const moneyIn = `coalesce((SELECT sum(l.credit - l.debit) FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.project_id = p.id AND a.type = 'income'), 0)`;
const moneyOut = `coalesce((SELECT sum(l.debit - l.credit) FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.project_id = p.id AND a.type = 'expense'), 0)`;
view('projects.list', ['projects:1', 'self:1'], (ctx, a) => {
  const full = ctx.can('projects', 1), st = str(a.state, 'State');
  const rows = ctx.all(`SELECT p.*, c.name AS customer, e.name AS manager, ${moneyIn} AS income, ${moneyOut} AS spent, coalesce((SELECT sum(minutes) FROM timesheets WHERE project_id = p.id AND status <> 'rejected'), 0) AS minutes,
    coalesce((SELECT sum(cost) FROM timesheets WHERE project_id = p.id AND status <> 'rejected'), 0) AS time_cost, (SELECT count(*) FROM tasks WHERE project_id = p.id) AS tasks, (SELECT count(*) FROM tasks WHERE project_id = p.id AND status = 'done') AS tasks_done
    FROM projects p LEFT JOIN parties c ON c.id = p.customer_id LEFT JOIN employees e ON e.id = p.manager_id WHERE (? = '' OR p.status = ?) AND (p.name LIKE ? OR p.code LIKE ?) ORDER BY p.status, p.id DESC`, [st, st, ...Array(2).fill(`%${str(a.q, 'Search')}%`)]);
  return full ? rows : rows.filter((r) => r.status === 'active').map(({ id, code, name, status, customer, tasks, tasks_done }) => ({ id, code, name, status, customer, tasks, tasks_done }));
});
view('projects.get', 'projects:1', (ctx, a) => {
  const p = ctx.get(`SELECT p.*, c.name AS customer, e.name AS manager, ${moneyIn} AS income, ${moneyOut} AS spent FROM projects p LEFT JOIN parties c ON c.id = p.customer_id LEFT JOIN employees e ON e.id = p.manager_id WHERE p.id = ?`, [id(a.id, 'Project')]) || fail('Project not found.', 404);
  return { ...p, tasks: ctx.all('SELECT t.*, e.name AS assignee, coalesce((SELECT sum(minutes) FROM timesheets WHERE task_id = t.id), 0) AS minutes FROM tasks t LEFT JOIN employees e ON e.id = t.assignee_id WHERE t.project_id = ? ORDER BY t.id', [p.id]),
    hours: ctx.all('SELECT t.*, e.name AS employee, k.title AS task, d.no AS invoice FROM timesheets t JOIN employees e ON e.id = t.employee_id LEFT JOIN tasks k ON k.id = t.task_id LEFT JOIN docs d ON d.id = t.invoice_id WHERE t.project_id = ? ORDER BY t.date DESC, t.id DESC LIMIT 500', [p.id]),
    docs: ctx.all("SELECT id, type, no, date, status, total, settled FROM docs WHERE project_id = ? AND status <> 'draft' ORDER BY date DESC, id DESC LIMIT 200", [p.id]) };
});
op('projects.save', 'projects:2', (ctx, a) => {
  const old = a.id ? ctx.row('projects', id(a.id, 'Project'), 'Project') : null, v = { ...old, ...a };
  const r = { name: str(v.name, 'Project name', { req: true, max: 120 }), customer_id: optId(v.customer_id, 'Customer'), manager_id: optId(v.manager_id, 'Manager'), start_date: date(v.start_date, 'Start', { req: false }), end_date: date(v.end_date, 'End', { req: false }),
    status: oneOf(v.status, 'Status', ['active', 'on hold', 'closed'], 'active'), billing: oneOf(v.billing, 'Billing', ['time', 'fixed', 'none'], 'time'), rate: money(v.rate, 'Hourly rate', { def: 0 }), budget: money(v.budget, 'Budget', { def: 0 }), description: str(v.description, 'Description', { max: 2000 }) };
  if (r.start_date && r.end_date) need(r.end_date >= r.start_date, 'The end can’t be before the start.');
  if (old) ctx.update('projects', old.id, r);
  const n = old?.id || ctx.insert('projects', { code: str(a.code, 'Code', { max: 20 }) || ctx.number('project', ctx.today), ...r, created_at: ctx.now });
  ctx.log('projects.save', 'project', n, `Project ${r.name} ${old ? 'changed' : 'added'}`);
  return { id: n };
});
op('tasks.save', ['projects:2', 'self:2'], (ctx, a) => {
  const old = a.id ? ctx.row('tasks', id(a.id, 'Task'), 'Task') : null;
  if (!ctx.can('projects', 2)) { // staff without project rights can only move their own tasks along
    need(old && old.assignee_id && old.assignee_id === mine(ctx), 'You can only update tasks given to you.', 403);
    const status = oneOf(a.status, 'Status', ['todo', 'doing', 'review', 'done'], old.status);
    ctx.update('tasks', old.id, { status, done_at: status === 'done' ? ctx.now : null });
    return { id: old.id };
  }
  const v = { ...old, ...a }, status = oneOf(v.status, 'Status', ['todo', 'doing', 'review', 'done'], 'todo');
  const r = { project_id: id(v.project_id, 'Project'), title: str(v.title, 'Task', { req: true, max: 200 }), description: str(v.description, 'Details', { max: 2000 }), assignee_id: optId(v.assignee_id, 'Person'), status, priority: oneOf(v.priority, 'Priority', ['low', 'normal', 'high'], 'normal'), due_date: date(v.due_date, 'Due date', { req: false }), estimate: int(v.estimate, 'Estimate', { min: 0, max: 600000, def: 0 }), done_at: status === 'done' ? old?.done_at || ctx.now : null };
  ctx.row('projects', r.project_id, 'Project');
  if (old) { ctx.update('tasks', old.id, r); return { id: old.id }; }
  const n = ctx.insert('tasks', { ...r, created_at: ctx.now });
  ctx.log('tasks.save', 'project', r.project_id, `Task added: ${r.title}`);
  return { id: n };
});
op('tasks.delete', 'projects:2', (ctx, a) => {
  const t = ctx.row('tasks', id(a.id, 'Task'), 'Task');
  need(!ctx.val('SELECT count(*) FROM timesheets WHERE task_id = ?', [t.id]), 'Hours are recorded on this task, so it stays.');
  ctx.run('DELETE FROM tasks WHERE id = ?', [t.id]);
  ctx.log('tasks.delete', 'project', t.project_id, `Task removed: ${t.title}`);
});
view('tasks.list', 'projects:1', (ctx, a) => { const st = oneOf(str(a.state, 'Show') || 'open', 'Show', ['open', 'late', 'done', 'all']), q = `%${str(a.q, 'Search')}%`; return ctx.all(`SELECT t.*, p.name AS project, e.name AS assignee FROM tasks t JOIN projects p ON p.id = t.project_id LEFT JOIN employees e ON e.id = t.assignee_id WHERE (t.title LIKE ? OR p.name LIKE ? OR e.name LIKE ?) AND ${{ open: "t.status <> 'done' AND p.status <> 'closed'", late: "t.status <> 'done' AND t.due_date < ?4", done: "t.status = 'done'", all: '1 = 1' }[st].replace('?4', '?')} ORDER BY t.due_date IS NULL, t.due_date, t.id LIMIT 2000`, [q, q, q, ...(st === 'late' ? [ctx.today] : [])]); });
view('tasks.mine', 'self:1', (ctx) => ctx.all("SELECT t.*, p.name AS project FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.assignee_id = ? AND p.status = 'active' AND (t.status <> 'done' OR t.done_at > ?) ORDER BY t.due_date IS NULL, t.due_date, t.id", [mine(ctx) || -1, new Date(Date.parse(ctx.now) - 14 * 864e5).toISOString()]));

op('hours.save', ['self:2', 'projects:3'], (ctx, a) => {
  const own = mine(ctx), emp = optId(a.employee_id, 'Staff member') || own || fail('Your sign-in isn’t linked to a staff record yet. Ask HR to link it.', 409);
  if (emp !== own) ctx.must('projects', 3);
  const e = ctx.row('employees', emp, 'Staff member'), p = ctx.row('projects', id(a.project_id, 'Project'), 'Project'), d = date(a.date, 'Date', { def: ctx.today }), minutes = int(a.minutes, 'Time', { min: 1, max: 1440 });
  need(p.status !== 'closed', 'That project is closed.');
  need(d <= ctx.today, 'Hours can’t be in the future.');
  const task = optId(a.task_id, 'Task');
  if (task) need(ctx.row('tasks', task, 'Task').project_id === p.id, 'That task belongs to another project.');
  const old = a.id ? ctx.row('timesheets', id(a.id, 'Hours'), 'Hours') : null;
  if (old) { need(old.employee_id === emp || ctx.can('projects', 3), 'Those aren’t your hours.', 403); need(['pending', 'rejected'].includes(old.status), `Those hours are already ${old.status}.`); }
  const day = ctx.val('SELECT coalesce(sum(minutes), 0) FROM timesheets WHERE employee_id = ? AND date = ? AND id <> ?', [emp, d, old?.id || 0]);
  need(day + minutes <= 1440, 'That adds up to more than 24 hours in the day.');
  const r = { employee_id: emp, project_id: p.id, task_id: task, date: d, minutes, note: str(a.note, 'Note', { max: 300 }), billable: bool(a.billable, p.billing === 'time'), status: 'pending', cost: mulDiv(e.hour_cost, minutes, 60) };
  if (old) { ctx.update('timesheets', old.id, r); return { id: old.id }; }
  return { id: ctx.insert('timesheets', { ...r, created_at: ctx.now }) };
});
op('hours.delete', ['self:2', 'projects:3'], (ctx, a) => {
  const t = ctx.row('timesheets', id(a.id, 'Hours'), 'Hours');
  need(t.employee_id === mine(ctx) || ctx.can('projects', 3), 'Those aren’t your hours.', 403);
  need(['pending', 'rejected'].includes(t.status), `Those hours are already ${t.status}.`);
  ctx.run('DELETE FROM timesheets WHERE id = ?', [t.id]);
});
view('hours.list', ['projects:1', 'self:1'], (ctx, a) => {
  const every = ctx.can('projects', 1), me = mine(ctx) || -1, st = str(a.state, 'State'), only = bool(a.mine) || !every;
  return ctx.all(`SELECT t.*, e.name AS employee, p.name AS project, k.title AS task, d.no AS invoice FROM timesheets t JOIN employees e ON e.id = t.employee_id JOIN projects p ON p.id = t.project_id LEFT JOIN tasks k ON k.id = t.task_id LEFT JOIN docs d ON d.id = t.invoice_id
    WHERE (? = 0 OR t.employee_id = ?) AND (? = '' OR t.status = ?) ORDER BY t.date DESC, t.id DESC LIMIT 1000`, [only, me, st, st]).map((t) => { if (!every) delete t.cost; return t; });
});
op('hours.decide', 'projects:3', (ctx, a) => {
  const to = oneOf(a.to, 'Decision', ['approved', 'rejected', 'pending']), ids = [].concat(a.ids).map((x) => id(x, 'Hours'));
  for (const n of ids) { const t = ctx.row('timesheets', n, 'Hours'); need(!t.invoice_id, 'Some of those hours are already invoiced.'); ctx.update('timesheets', n, { status: to, decided_by: ctx.who }); }
  ctx.log('hours.decide', 'project', null, `${ids.length} entr${ids.length > 1 ? 'ies' : 'y'} of hours ${to}`);
});
/** Turn approved, billable hours into a draft invoice: one line for each task. */
op('projects.invoice', 'projects:3', (ctx, a) => {
  const p = ctx.row('projects', id(a.id, 'Project'), 'Project');
  need(p.customer_id, 'Choose the customer on the project first.');
  const inside = Object.create(ctx, { can: { value: () => true }, must: { value: () => {} } }), gst = int(a.gst, 'GST rate', { min: 0, max: 10000, def: 1800 });
  let lines, hours = [];
  if (p.billing === 'fixed') lines = [{ description: str(a.description, 'What is being billed', { max: 300 }) || p.name, hsn: str(a.hsn, 'SAC', { max: 8 }) || '998314', unit: 'NOS', qty: 1000, rate: money(a.amount, 'Amount', { min: 1 }), gst }];
  else {
    need(p.rate, 'Set an hourly rate on the project first.');
    hours = ctx.all("SELECT t.*, k.title FROM timesheets t LEFT JOIN tasks k ON k.id = t.task_id WHERE t.project_id = ? AND t.billable = 1 AND t.status = 'approved' AND t.invoice_id IS NULL", [p.id]);
    need(hours.length, 'There are no approved hours waiting to be billed.');
    const by = new Map();
    for (const h of hours) { const k = h.title || 'General work'; by.set(k, (by.get(k) || 0) + h.minutes); }
    lines = [...by].map(([k, m]) => ({ description: `${p.name}: ${k}`, hsn: '998314', unit: 'HRS', qty: mulDiv(m, 1000, 60), rate: p.rate, gst }));
  }
  const r = saveDoc(inside, 'inv', { party_id: p.customer_id, project_id: p.id, lines });
  for (const h of hours) ctx.update('timesheets', h.id, { invoice_id: r.id, status: 'billed' });
  ctx.log('projects.invoice', 'project', p.id, `Draft invoice of ${rupees(r.total)} made for ${p.name}`);
  return r;
});

// ---- leads -------------------------------------------------------------------------
const STAGES = ['new', 'contacted', 'quoted', 'negotiating', 'won', 'lost'];
view('leads.list', 'crm:1', (ctx, a) => ctx.all(`SELECT l.*, p.name AS party FROM leads l LEFT JOIN parties p ON p.id = l.party_id WHERE (l.name LIKE ? OR l.company LIKE ? OR l.phone LIKE ? OR l.email LIKE ?) AND (? = 1 OR l.stage NOT IN ('won', 'lost') OR l.closed_at > ?) ORDER BY l.id DESC LIMIT 1000`, [...Array(4).fill(`%${str(a.q, 'Search')}%`), bool(a.all), new Date(Date.parse(ctx.now) - 60 * 864e5).toISOString()]));
view('leads.get', 'crm:1', (ctx, a) => {
  const l = ctx.row('leads', id(a.id, 'Lead'), 'Lead');
  return { ...l, party: ctx.val('SELECT name FROM parties WHERE id = ?', [l.party_id]), activities: ctx.all('SELECT * FROM activities WHERE lead_id = ? ORDER BY id DESC', [l.id]), docs: ctx.all('SELECT id, type, no, date, status, total FROM docs WHERE lead_id = ? ORDER BY id DESC', [l.id]) };
});
op('leads.save', 'crm:2', (ctx, a) => {
  const old = a.id ? ctx.row('leads', id(a.id, 'Lead'), 'Lead') : null, v = { ...old, ...a }, stage = oneOf(v.stage, 'Stage', STAGES, 'new'), closed = stage === 'won' || stage === 'lost';
  const chance = { new: 20, contacted: 35, quoted: 50, negotiating: 70, won: 100, lost: 0 }[stage];
  const r = { name: str(v.name, 'Name', { req: true, max: 120 }), company: str(v.company, 'Company', { max: 160 }), phone: str(v.phone, 'Phone', { max: 40 }), email: email(v.email), source: str(v.source, 'Where they came from', { max: 60 }), stage, value: money(v.value, 'Likely value', { def: 0 }),
    chance: closed || (old && old.stage !== stage && a.chance === undefined) || !old && a.chance === undefined ? chance : int(v.chance, 'Chance', { min: 0, max: 100, def: chance }), owner: str(v.owner, 'Owner', { max: 100, def: ctx.who }), next_action: str(v.next_action, 'Next step', { max: 200 }), next_date: date(v.next_date, 'Next step date', { req: false }), notes: str(v.notes, 'Notes', { max: 2000 }), lost_reason: str(v.lost_reason, 'Why it was lost', { max: 200 }), closed_at: closed ? old?.closed_at || ctx.now : null };
  if (stage === 'lost' && old?.stage !== 'lost') need(r.lost_reason, 'Say why it was lost. It helps later.');
  if (old) ctx.update('leads', old.id, r);
  const n = old?.id || ctx.insert('leads', { ...r, created_at: ctx.now });
  if (old && old.stage !== stage) ctx.insert('activities', { lead_id: n, at: ctx.now, kind: 'stage', text: `Moved from ${old.stage} to ${stage}${stage === 'lost' ? `: ${r.lost_reason}` : ''}`, user_name: ctx.who });
  ctx.log('leads.save', 'lead', n, `Lead ${r.name} ${old ? 'changed' : 'added'}`);
  return { id: n };
});
op('activities.add', ['crm:2', 'sales:2', 'purchases:2'], (ctx, a) => ({ id: ctx.insert('activities', { lead_id: optId(a.lead_id, 'Lead'), party_id: optId(a.party_id, 'Party'), at: ctx.now, kind: oneOf(a.kind, 'Kind', ['call', 'meeting', 'email', 'note'], 'note'), text: str(a.text, 'Note', { req: true, max: 1000 }), user_name: ctx.who }) }));
op('leads.convert', 'crm:2', (ctx, a) => {
  const l = ctx.row('leads', id(a.id, 'Lead'), 'Lead');
  if (l.party_id) return { party_id: l.party_id };
  const p = saveParty(ctx, { name: l.company || l.name, contact: l.company ? l.name : '', phone: l.phone, email: l.email, state: ctx.cfg.state, is_customer: 1 }).id;
  ctx.update('leads', l.id, { party_id: p });
  ctx.log('leads.convert', 'lead', l.id, `Lead ${l.name} is now a customer`);
  return { party_id: p };
});

// ---- assets --------------------------------------------------------------------------
view('assets.list', 'assets:1', (ctx, a) => ctx.all('SELECT a.*, e.name AS custodian FROM assets a LEFT JOIN employees e ON e.id = a.custodian_id WHERE a.name LIKE ? OR a.code LIKE ? OR a.serial LIKE ? ORDER BY a.status, a.id DESC', Array(3).fill(`%${str(a.q, 'Search')}%`)));
view('assets.get', 'assets:1', (ctx, a) => {
  const x = ctx.row('assets', id(a.id, 'Asset'), 'Asset');
  return { ...x, custodian: ctx.val('SELECT name FROM employees WHERE id = ?', [x.custodian_id]), depreciation: ctx.all('SELECT d.*, j.no FROM depreciation d JOIN journals j ON j.id = d.journal_id WHERE d.asset_id = ? ORDER BY d.month', [x.id]) };
});
op('assets.save', 'assets:2', (ctx, a) => {
  const old = a.id ? ctx.row('assets', id(a.id, 'Asset'), 'Asset') : null, v = { ...old, ...a };
  const soft = { name: str(v.name, 'Name', { req: true, max: 120 }), category: str(v.category, 'Category', { max: 60 }), location: str(v.location, 'Where it is', { max: 120 }), custodian_id: optId(v.custodian_id, 'Who has it'), serial: str(v.serial, 'Serial number', { max: 80 }) };
  const hard = { bought: date(v.bought, 'Date bought'), cost: money(v.cost, 'Cost', { min: 1 }), salvage: money(v.salvage, 'Value at the end', { def: 0 }), method: oneOf(v.method, 'Method', ['slm', 'wdv'], 'slm'), life_months: int(v.life_months, 'Life in months', { min: 1, max: 1200, def: 60 }), wdv_rate: int(v.wdv_rate, 'Yearly rate', { min: 0, max: 10000, def: 0 }) };
  need(hard.salvage < hard.cost, 'The value at the end has to be less than the cost.');
  if (hard.method === 'wdv') need(hard.wdv_rate > 0, 'Enter the yearly rate.');
  if (old) {
    if (old.accumulated || old.status !== 'active') { ctx.update('assets', old.id, soft); } else { need(hard.cost === old.cost && hard.bought === old.bought, 'The cost and date are already in the books, so they can’t change.'); ctx.update('assets', old.id, { ...soft, ...hard }); }
    ctx.log('assets.save', 'asset', old.id, `${soft.name} changed`);
    return { id: old.id };
  }
  const from = oneOf(a.from, 'How it was bought', ['bank', 'bill', 'opening']), before = from === 'opening' ? money(a.accumulated, 'Depreciation so far', { def: 0 }) : 0;
  need(before <= hard.cost - hard.salvage, 'Depreciation so far is more than the asset can lose.');
  const n = ctx.insert('assets', { code: str(a.code, 'Asset code', { max: 20 }) || ctx.number('asset', ctx.today), ...soft, ...hard, accumulated: before, last_dep: from === 'opening' ? addMonths(monthOf(date(a.as_of, 'Balance date')), 0) : null, created_at: ctx.now });
  if (from === 'bank') post(ctx, { date: hard.bought, kind: 'asset', docType: 'asset', docId: n, narration: `Bought ${soft.name}`, lines: [{ role: 'fa', dr: hard.cost }, { account: moneyAccount(ctx, a.account_id).id, cr: hard.cost }] });
  if (from === 'opening') post(ctx, { date: a.as_of, kind: 'asset', docType: 'asset', docId: n, narration: `Opening value of ${soft.name}`, lines: [{ role: 'fa', dr: hard.cost }, { role: 'acc_dep', cr: before }, { role: 'opening', cr: hard.cost - before }] });
  if (from === 'bill') { // the bill already put the cost in Fixed assets; make sure it is really there
    const free = ctx.val('SELECT coalesce(sum(debit - credit), 0) FROM journal_lines WHERE account_id = ?', [account(ctx, 'fa')]) - ctx.val("SELECT coalesce(sum(cost), 0) FROM assets WHERE status = 'active' AND id <> ?", [n]);
    need(free >= hard.cost, `Only ${rupees(Math.max(0, free))} of assets bought on bills is not yet in the register. Post the supplier’s bill to "Fixed assets" first.`);
  }
  ctx.log('assets.save', 'asset', n, `${soft.name} added at ${rupees(hard.cost)}`);
  return { id: n };
});
export function monthDepreciation(x) {
  const left = x.cost - x.salvage - x.accumulated;
  if (left <= 0) return 0;
  const v = x.method === 'slm' ? mulDiv(x.cost - x.salvage, 1, x.life_months) : mulDiv(x.cost - x.accumulated, x.wdv_rate, 120000);
  return Math.min(left, Math.max(v, 1));
}
/** Book depreciation month by month up to the month given, for every asset that hasn't had it yet. */
op('assets.depreciate', 'assets:3', (ctx, a) => {
  const m = month(a.month, 'Month');
  need(monthEnd(m) <= ctx.today || m === monthOf(ctx.today), 'That month hasn’t started yet.');
  let all = 0, count = 0;
  const assets = ctx.all("SELECT * FROM assets WHERE status = 'active'");
  const first = assets.map((x) => (x.last_dep ? addMonths(x.last_dep, 1) : monthOf(x.bought))).filter((x) => x <= m).sort()[0];
  for (let k = first; k && k <= m; k = addMonths(k, 1)) {
    const due = assets.filter((x) => (x.last_dep ? addMonths(x.last_dep, 1) : monthOf(x.bought)) <= k).map((x) => ({ x, v: monthDepreciation(x) })), t = sum(due, 'v');
    for (const { x } of due) { x.last_dep = k; ctx.update('assets', x.id, { last_dep: k }); }
    if (!t) continue;
    const d = monthEnd(k) > ctx.today ? ctx.today : monthEnd(k);
    const j = post(ctx, { date: d, kind: 'depreciation', docType: 'dep', narration: `Depreciation for ${monthText(k)}`, lines: [{ role: 'dep', dr: t }, { role: 'acc_dep', cr: t }] });
    for (const { x, v } of due) if (v) { x.accumulated += v; ctx.update('assets', x.id, { accumulated: x.accumulated }); ctx.insert('depreciation', { asset_id: x.id, month: k, amount: v, journal_id: j }); count++; }
    all += t;
  }
  need(count, 'Depreciation is already booked up to that month.');
  ctx.log('assets.depreciate', 'asset', null, `Depreciation up to ${monthText(m)} booked: ${rupees(all)}`);
  return { total: all, entries: count };
});
op('assets.dispose', 'assets:3', (ctx, a) => {
  const x = ctx.row('assets', id(a.id, 'Asset'), 'Asset'), d = date(a.date, 'Date', { def: ctx.today }), got = money(a.proceeds, 'Amount received', { def: 0 });
  need(x.status === 'active', 'That asset is already gone.');
  need(d >= x.bought, 'It can’t be sold before it was bought.');
  const lines = [{ role: 'acc_dep', dr: x.accumulated }, { role: 'fa', cr: x.cost }, { role: 'asset_gain', cr: got - (x.cost - x.accumulated) }];
  if (got) lines.push({ account: moneyAccount(ctx, a.account_id).id, dr: got });
  post(ctx, { date: d, kind: 'asset', docType: 'asset', docId: x.id, narration: `${got ? 'Sold' : 'Scrapped'} ${x.name}`, lines });
  ctx.update('assets', x.id, { status: got ? 'sold' : 'scrapped', disposed_on: d, proceeds: got });
  ctx.log('assets.dispose', 'asset', x.id, `${x.name} ${got ? `sold for ${rupees(got)}` : 'scrapped'}`);
});
