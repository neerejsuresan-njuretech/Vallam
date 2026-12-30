// Company set-up, users and roles, settings, history, backup.
import { op, view, BUILTIN_ROLES, DEFAULTS, MODULES, Ctx } from './engine.js';
import { TABLES, MIGRATIONS } from './schema.js';
import { fail, need, dayText, str, int, id, optId, bool, date, email, gstin, pin, oneOf, STATES, money } from './util.js';
import { taxRules } from './tax-rules.js';

// code, name, type, group, role, money account, control account
const CHART = [
  ['1110', 'Cash in hand', 'asset', 'Cash and bank', 'cash', 1, 0], ['1120', 'Bank account', 'asset', 'Cash and bank', 'bank', 1, 0],
  ['1200', 'Trade receivables', 'asset', 'Current assets', 'ar', 0, 1], ['1300', 'Stock', 'asset', 'Current assets', 'inventory', 0, 1],
  ['1310', 'Work in progress', 'asset', 'Current assets', 'wip', 0, 1],
  ['1410', 'GST input: CGST', 'asset', 'Current assets', 'gst_in_c', 0, 0], ['1420', 'GST input: SGST', 'asset', 'Current assets', 'gst_in_s', 0, 0], ['1430', 'GST input: IGST', 'asset', 'Current assets', 'gst_in_i', 0, 0],
  ['1450', 'TDS receivable', 'asset', 'Current assets', 'tds_in', 0, 0], ['1460', 'Deposits and advances', 'asset', 'Current assets', null, 0, 0],
  ['1510', 'Fixed assets', 'asset', 'Fixed assets', 'fa', 0, 1], ['1590', 'Accumulated depreciation', 'asset', 'Fixed assets', 'acc_dep', 0, 1],
  ['2100', 'Trade payables', 'liability', 'Current liabilities', 'ap', 0, 1], ['2110', 'Goods received, not billed', 'liability', 'Current liabilities', 'grni', 0, 1],
  ['2210', 'GST output: CGST', 'liability', 'Current liabilities', 'gst_out_c', 0, 0], ['2220', 'GST output: SGST', 'liability', 'Current liabilities', 'gst_out_s', 0, 0], ['2230', 'GST output: IGST', 'liability', 'Current liabilities', 'gst_out_i', 0, 0],
  ['2250', 'GST to pay', 'liability', 'Current liabilities', 'gst_due', 0, 0], ['2260', 'TDS to pay', 'liability', 'Current liabilities', 'tds_out', 0, 0],
  ['2310', 'Salaries to pay', 'liability', 'Current liabilities', 'salary_due', 0, 1], ['2320', 'PF to pay', 'liability', 'Current liabilities', 'pf_due', 0, 0], ['2330', 'ESI to pay', 'liability', 'Current liabilities', 'esi_due', 0, 0],
  ['2340', 'Professional tax to pay', 'liability', 'Current liabilities', 'pt_due', 0, 0], ['2350', 'Staff claims to pay', 'liability', 'Current liabilities', 'claims_due', 0, 1],
  ['2400', 'Loans', 'liability', 'Long-term liabilities', null, 0, 0],
  ['3100', 'Owner’s capital', 'equity', 'Equity', null, 0, 0], ['3200', 'Drawings', 'equity', 'Equity', null, 0, 0], ['3900', 'Opening balances', 'equity', 'Equity', 'opening', 0, 0],
  ['4100', 'Sales of goods', 'income', 'Sales', 'sales', 0, 0], ['4200', 'Sales of services', 'income', 'Sales', 'services', 0, 0], ['4300', 'Sales returns', 'income', 'Sales', 'returns', 0, 0],
  ['4900', 'Other income', 'income', 'Other income', null, 0, 0], ['4910', 'Gain or loss on asset sales', 'income', 'Other income', 'asset_gain', 0, 0],
  ['5100', 'Cost of goods sold', 'expense', 'Direct costs', 'cogs', 0, 0], ['5200', 'Services and direct costs bought', 'expense', 'Direct costs', 'purchases', 0, 0],
  ['5300', 'Stock gains and losses', 'expense', 'Direct costs', 'stock_adj', 0, 0], ['5310', 'Purchase price differences', 'expense', 'Direct costs', 'ppv', 0, 0], ['5400', 'Production costs recovered', 'expense', 'Direct costs', 'absorbed', 0, 0],
  ['6100', 'Salaries and wages', 'expense', 'Overheads', 'salaries', 0, 0], ['6110', 'Employer PF and ESI', 'expense', 'Overheads', 'employer', 0, 0], ['6200', 'Rent', 'expense', 'Overheads', null, 0, 0],
  ['6210', 'Electricity and water', 'expense', 'Overheads', null, 0, 0], ['6220', 'Phone and internet', 'expense', 'Overheads', null, 0, 0], ['6230', 'Travel', 'expense', 'Overheads', null, 0, 0],
  ['6240', 'Office supplies', 'expense', 'Overheads', null, 0, 0], ['6250', 'Repairs', 'expense', 'Overheads', null, 0, 0], ['6260', 'Advertising', 'expense', 'Overheads', null, 0, 0],
  ['6270', 'Professional fees', 'expense', 'Overheads', null, 0, 0], ['6280', 'Bank charges', 'expense', 'Overheads', null, 0, 0], ['6290', 'Freight and delivery', 'expense', 'Overheads', null, 0, 0],
  ['6300', 'Software', 'expense', 'Overheads', null, 0, 0], ['6400', 'Depreciation', 'expense', 'Overheads', 'dep', 0, 0], ['6900', 'Rounding', 'expense', 'Overheads', 'round', 0, 0], ['6990', 'Other expenses', 'expense', 'Overheads', null, 0, 0],
];
const SERIES = { quote: 'QT', so: 'SO', dn: 'DC', inv: 'INV', cn: 'CN', po: 'PO', grn: 'GRN', bill: 'BL', dbn: 'DN', receipt: 'RC', payment: 'PY', journal: 'JV', adjust: 'SA', transfer: 'ST', wo: 'WO', claim: 'EC' };
const PLAIN = { customer: 'C', supplier: 'S', item: 'ITM', employee: 'E', project: 'P', asset: 'A' };

function checkSettings(ctx, a) {
  const c = {};
  const set = (k, f) => { if (a[k] !== undefined) c[k] = f(a[k]); };
  set('name', (v) => str(v, 'Company name', { req: true, max: 120 }));
  for (const [k, n, max] of [['legal_name', 'Legal name', 160], ['address', 'Address', 500], ['pan', 'PAN', 20], ['phone', 'Phone', 40], ['website', 'Website', 120], ['city', 'Town or city', 50], ['invoice_terms', 'Invoice terms', 1500], ['bank_details', 'Bank details', 500]]) set(k, (v) => str(v, n, { max }));
  set('email', (v) => email(v));
  set('state', (v) => (STATES[v] ? String(v) : fail('Choose a state.')));
  set('gstin', (v) => gstin(v));
  set('pin', (v) => pin(v));
  set('upi_id', (v) => { v = str(v, 'UPI ID', { max: 80 }); if (v && !/^[\w.-]{2,}@[A-Za-z][A-Za-z0-9.-]+$/.test(v)) fail('A UPI ID looks like name@bank.'); return v; });
  for (const [k, n] of [['sales_goal', 'Sales goal'], ['eway_min', 'E-way bill limit']]) set(k, (v) => money(v, n));
  set('remind_days', (v) => (Array.isArray(v) && v.length <= 10 ? [...new Set(v.map((d) => int(d, 'Days after the due date', { min: 1, max: 365 })))].sort((x, y) => x - y) : fail('Write the days as numbers.')));
  set('tax_rules', (v) => taxRules(v));
  for (const k of ['gst_registered', 'round_total', 'own_approval', 'block_credit', 'einv_on', 'gst_quarterly', 'remind_on', 'mail_copy']) set(k, (v) => bool(v));
  set('fy_month', (v) => int(v, 'First month of the year', { min: 1, max: 12 }));
  set('timezone', (v) => { try { new Intl.DateTimeFormat('en', { timeZone: v }); return v; } catch { return fail('That time zone isn’t known.'); } });
  set('lock_date', (v) => date(v, 'Books closed up to', { req: false }) || '');
  set('quote_days', (v) => int(v, 'Days a quotation is valid', { min: 1, max: 365 }));
  set('po_limit', (v) => money(v, 'Purchase approval limit'));
  for (const [k, n] of [['pf_rate', 'PF rate'], ['pf_admin', 'PF admin charge'], ['pf_edli', 'EDLI rate'], ['pf_min_wage', 'Least share of pay that counts for PF'], ['esi_rate', 'ESI rate'], ['esi_er_rate', 'Employer ESI rate']]) set(k, (v) => int(v, n, { min: 0, max: 10000 }));
  for (const [k, n] of [['pf_ceiling', 'PF wage ceiling'], ['esi_ceiling', 'ESI wage limit']]) set(k, (v) => money(v, n));
  set('week_off', (v) => (Array.isArray(v) && v.every((d) => Number.isInteger(d) && d >= 0 && d < 7) ? [...new Set(v)] : fail('Weekly days off aren’t valid.')));
  set('gst_rates', (v) => (Array.isArray(v) && v.length ? [...new Set(v.map((r) => int(r, 'GST rate', { min: 0, max: 10000 })))].sort((x, y) => x - y) : fail('Keep at least one GST rate.')));
  set('units', (v) => (Array.isArray(v) && v.length ? [...new Set(v.map((u) => str(u, 'Unit', { max: 10, req: true }).toUpperCase()))] : fail('Keep at least one unit.')));
  set('logo', (v) => { v = str(v, 'Logo', { max: 200000 }); return !v || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(v) ? v : fail('The logo must be a PNG, JPEG or WebP picture.'); });
  set('logo_pdf', (v) => { v = str(v, 'Logo', { max: 200000 }); return !v || /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(v) ? v : fail('The logo for PDFs must be a JPEG.'); });
  const g = c.gstin ?? ctx.cfg.gstin, s = c.state ?? ctx.cfg.state;
  if (g && g.slice(0, 2) !== String(s)) fail(`The GSTIN starts with ${g.slice(0, 2)} (${STATES[g.slice(0, 2)]}), but the state chosen is ${STATES[s]}.`);
  return c;
}
function saveSettings(ctx, c) {
  for (const [k, v] of Object.entries(c)) ctx.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [k, JSON.stringify(v)]);
  ctx._cfg = null;
}

/** Fill an empty database with the chart of accounts, roles and number series, and make its first owner. */
export function createCompany(db, { company, owner }, now) {
  const ctx = new Ctx(db, { system: true, name: owner.name }, now);
  db.tx(() => {
    need(!ctx.val('SELECT count(*) FROM settings'), 'This company is already set up.');
    saveSettings(ctx, { ...checkSettings(ctx, { name: 'My company', ...company }), created: ctx.now });
    for (const [name, perms] of BUILTIN_ROLES) ctx.insert('roles', { name, perms: JSON.stringify(perms), builtin: 1 });
    ctx.run("UPDATE emails SET status = 'failed', error = 'It was still waiting when the backup was made, so it was not sent from here.' WHERE status IN ('queued', 'sending')");
    ctx.insert('members', { user_id: owner.id, name: owner.name, email: owner.email, role_id: 1, joined: ctx.now });
    for (const [code, name, type, grp, role, m, control] of CHART) ctx.insert('accounts', { code, name, type, grp, role, money: m, control });
    for (const [name, prefix] of Object.entries(SERIES)) ctx.run('INSERT INTO series (name, prefix, yearly) VALUES (?, ?, 1)', [name, prefix]);
    for (const [name, prefix] of Object.entries(PLAIN)) ctx.run('INSERT INTO series (name, prefix, yearly) VALUES (?, ?, 0)', [name, prefix]);
    ctx.insert('warehouses', { code: 'MAIN', name: 'Main store' });
    for (const [name, days, paid] of [['Casual leave', 12, 1], ['Sick leave', 12, 1], ['Earned leave', 12, 1], ['Unpaid leave', 0, 0]]) ctx.insert('leave_types', { name, days, paid });
    ctx.log('company.create', 'company', null, `Company ${ctx.cfg.name} created`);
  });
}

view('session', 'any', (ctx) => {
  const c = ctx.cfg;
  return {
    me: { id: ctx.user.id, name: ctx.user.name, email: ctx.user.email, role: ctx.member?.role || 'System', perms: ctx.perms || {}, employee_id: ctx.val('SELECT id FROM employees WHERE user_id = ?', [ctx.user.id ?? -1]) ?? null },
    today: ctx.today, fy: ctx.fy, modules: MODULES, states: Object.entries(STATES).sort((a, b) => a[1].localeCompare(b[1])),
    cfg: { ...c, logo_pdf: !!c.logo_pdf }, ...(ctx.plan ? { plan: ctx.plan } : {}),
  };
});
/** Short lists that forms choose from. */
view('lists', 'any', (ctx) => {
  const some = (...m) => m.some((x) => ctx.can(x, 1));
  return {
    accounts: some('accounts', 'sales', 'purchases', 'stock', 'assets', 'self', 'payroll') ? ctx.all('SELECT id, code, name, type, grp, role, money, control FROM accounts WHERE active = 1 ORDER BY code') : [],
    warehouses: ctx.all('SELECT id, code, name FROM warehouses WHERE active = 1 ORDER BY id'), categories: ctx.all('SELECT id, name FROM categories ORDER BY name COLLATE NOCASE'),
    departments: ctx.all('SELECT id, name FROM departments ORDER BY name COLLATE NOCASE'), employees: ctx.all('SELECT id, code, name FROM employees WHERE active = 1 ORDER BY name COLLATE NOCASE'),
    projects: ctx.all("SELECT id, code, name, customer_id FROM projects WHERE status <> 'closed' ORDER BY code"), leave_types: ctx.all('SELECT id, name, days, paid FROM leave_types WHERE active = 1 ORDER BY id'),
    members: ctx.all('SELECT user_id AS id, name FROM members WHERE active = 1 ORDER BY name COLLATE NOCASE'),
  };
});

op('settings.save', 'admin:3', (ctx, a) => {
  const before = ctx.cfg, c = checkSettings(ctx, a);
  const changed = Object.keys(c).filter((k) => JSON.stringify(c[k]) !== JSON.stringify(before[k]));
  if (changed.includes('state') && ctx.val("SELECT count(*) FROM docs WHERE type IN ('inv','bill') AND status = 'posted'")) fail('The state can’t change after invoices or bills are posted, because their GST depends on it.');
  saveSettings(ctx, c);
  if (changed.length) ctx.log('settings.save', 'settings', null, `Settings changed: ${changed.join(', ').replace(/_/g, ' ')}`, Object.fromEntries(changed.filter((k) => !k.startsWith('logo')).map((k) => [k, [before[k], c[k]]])));
  return { ok: true };
});
view('series.list', 'admin:1', (ctx) => ctx.all('SELECT * FROM series ORDER BY yearly DESC, name'));
op('series.save', 'admin:3', (ctx, a) => {
  const s = ctx.get('SELECT * FROM series WHERE name = ?', [a.name]) || fail('Number series not found.', 404);
  const prefix = str(a.prefix, 'Prefix', { req: true, max: s.yearly ? 6 : 6 }).toUpperCase();
  if (!/^[A-Z0-9-]+$/.test(prefix)) fail('A prefix can have letters, digits and hyphens only.');
  if (ctx.get('SELECT 1 FROM series WHERE prefix = ? AND name <> ?', [prefix, s.name])) fail('Another series already uses that prefix.');
  ctx.run('UPDATE series SET prefix = ? WHERE name = ?', [prefix, s.name]);
  ctx.log('series.save', 'series', null, `Number series ${s.name} now starts with ${prefix}`);
});

// ---- people and roles ------------------------------------------------------
view('members.list', 'admin:1', (ctx) => ctx.all('SELECT m.user_id AS id, m.name, m.email, m.role_id, r.name AS role, m.active, m.joined, e.name AS employee FROM members m JOIN roles r ON r.id = m.role_id LEFT JOIN employees e ON e.user_id = m.user_id ORDER BY m.name COLLATE NOCASE'));
view('roles.list', 'admin:1', (ctx) => ctx.all('SELECT r.*, (SELECT count(*) FROM members WHERE role_id = r.id AND active = 1) AS people FROM roles r ORDER BY id').map((r) => ({ ...r, perms: JSON.parse(r.perms) })));
const ownersLeft = (ctx, except) => ctx.val('SELECT count(*) FROM members WHERE role_id = 1 AND active = 1 AND user_id <> ?', [except]);
op('members.save', 'admin:3', (ctx, a) => {
  const m = ctx.get('SELECT * FROM members WHERE user_id = ?', [id(a.id, 'Person')]) || fail('That person isn’t in this company.', 404);
  const role = ctx.row('roles', id(a.role_id ?? m.role_id, 'Role'), 'Role'), active = bool(a.active, !!m.active);
  if (role.id === 1 || m.role_id === 1) need(ctx.system || ctx.member.role_id === 1, 'Only an owner can change who is an owner.', 403);
  if ((role.id !== 1 || !active) && m.role_id === 1 && !ownersLeft(ctx, m.user_id)) fail('A company needs at least one owner.');
  if (active && !m.active && ctx.plan?.users && ctx.val('SELECT count(*) FROM members WHERE active = 1') >= ctx.plan.users) fail(`The ${ctx.plan.name} plan is for ${ctx.plan.users === 1 ? 'one person' : `${ctx.plan.users} people`}. Choose a bigger plan to add more.`, 402);
  ctx.run('UPDATE members SET role_id = ?, active = ? WHERE user_id = ?', [role.id, active, m.user_id]);
  ctx.log('members.save', 'member', m.user_id, `${m.name}: ${active ? role.name : 'access removed'}`, { role: role.name, active });
});
/** How much of a plan is used. Only the service itself asks. */
view('plan.use', 'admin:1', (ctx) => ({ users: ctx.val('SELECT count(*) FROM members WHERE active = 1'), invoices: ctx.val("SELECT last FROM counters WHERE name = 'plan:invoices' AND fy = ?", [ctx.today.slice(0, 7)]) || 0 }));
/** Called by the sign-in service once somebody has accepted an invitation. */
op('members.join', 'admin:3', (ctx, a) => {
  need(ctx.system, 'Not allowed.', 403);
  const role = ctx.get('SELECT * FROM roles WHERE id = ?', [a.role_id]) || ctx.get("SELECT * FROM roles WHERE name = 'Employee'");
  ctx.run('INSERT INTO members (user_id, name, email, role_id, joined) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET active = 1, role_id = excluded.role_id, name = excluded.name', [a.user_id, a.name, a.email, role.id, ctx.now]);
  const e = ctx.get("SELECT id FROM employees WHERE user_id IS NULL AND email <> '' AND email = ?", [a.email]);
  if (e) ctx.update('employees', e.id, { user_id: a.user_id });
  ctx.log('members.join', 'member', a.user_id, `${a.name} joined as ${role.name}`);
});
op('roles.save', 'admin:3', (ctx, a) => {
  const name = str(a.name, 'Role name', { req: true, max: 60 }), perms = {};
  for (const k of Object.keys(MODULES)) perms[k] = int(a.perms?.[k], MODULES[k], { min: 0, max: 3, def: 0 });
  if (a.id) {
    const r = ctx.row('roles', id(a.id, 'Role'), 'Role');
    if (r.id === 1) fail('The Owner role always has every right.');
    ctx.update('roles', r.id, { name, perms: JSON.stringify(perms) });
    ctx.log('roles.save', 'role', r.id, `Role ${name} changed`, { before: JSON.parse(r.perms), after: perms });
    return { id: r.id };
  }
  const n = ctx.insert('roles', { name, perms: JSON.stringify(perms) });
  ctx.log('roles.save', 'role', n, `Role ${name} added`, perms);
  return { id: n };
});
op('roles.delete', 'admin:3', (ctx, a) => {
  const r = ctx.row('roles', id(a.id, 'Role'), 'Role');
  need(!r.builtin, 'Built-in roles stay. You can change what they allow.');
  need(!ctx.val('SELECT count(*) FROM members WHERE role_id = ?', [r.id]), 'People still have this role. Give them another one first.');
  ctx.run('DELETE FROM roles WHERE id = ?', [r.id]);
  ctx.log('roles.delete', 'role', r.id, `Role ${r.name} removed`);
});

// ---- small lists -----------------------------------------------------------
const small = (table, what, perm) => {
  op(`${table}.save`, perm, (ctx, a) => {
    const name = str(a.name, 'Name', { req: true, max: 80 });
    if (a.id) { ctx.row(table, id(a.id, what), what); ctx.update(table, a.id, { name }); return { id: a.id }; }
    return { id: ctx.insert(table, { name }) };
  });
  op(`${table}.delete`, perm, (ctx, a) => { ctx.run(`DELETE FROM ${table} WHERE id = ?`, [id(a.id, what)]); });
};
small('categories', 'Category', ['stock:2', 'sales:2', 'purchases:2']);
small('departments', 'Department', 'staff:2');

// ---- history and backup ----------------------------------------------------
view('audit.list', 'admin:1', (ctx, a) => {
  const where = [], p = [];
  if (a.entity) { where.push('entity = ?'); p.push(str(a.entity, 'Entity')); }
  if (a.entity_id) { where.push('entity_id = ?'); p.push(id(a.entity_id, 'Entity')); }
  if (a.user_id) { where.push('user_id = ?'); p.push(id(a.user_id, 'Person')); }
  if (a.q) { where.push('(summary LIKE ? OR user_name LIKE ?)'); p.push(`%${str(a.q, 'Search')}%`, `%${str(a.q, 'Search')}%`); }
  if (a.before) { where.push('id < ?'); p.push(id(a.before, 'Position')); }
  return ctx.all(`SELECT * FROM audit ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id DESC LIMIT 100`, p);
});
view('backup.export', 'admin:3', (ctx) => {
  const data = {};
  for (const t of TABLES) data[t] = ctx.all(`SELECT * FROM ${t}`);
  return { app: 'vallam', schema: MIGRATIONS.length, at: ctx.now, company: ctx.cfg.name, data };
});
/** Load a backup into a new, empty company. People are not carried over, so nobody gains access by a file. */
export function restoreCompany(db, backup, owner, now) {
  need(['vallam', 'njure-erp'].includes(backup?.app) && backup.data && typeof backup.data === 'object', 'That file isn’t a backup from Vallam.');
  need(backup.schema <= MIGRATIONS.length, 'That backup comes from a newer version. Update Vallam first.');
  const ctx = new Ctx(db, { system: true, name: owner.name }, now);
  db.tx(() => {
    need(!ctx.val('SELECT count(*) FROM settings'), 'A backup can only be loaded into a new company.');
    db.exec('PRAGMA defer_foreign_keys = ON');
    for (const t of TABLES) {
      if (t === 'members') continue;
      const cols = new Set(ctx.all(`SELECT name FROM pragma_table_info('${t}')`).map((c) => c.name));
      for (const row of backup.data[t] || []) {
        const r = { ...row };
        if (t === 'employees') r.user_id = null;
        const k = Object.keys(r).filter((c) => cols.has(c));
        ctx.run(`INSERT INTO ${t} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')})`, k.map((c) => r[c]));
      }
    }
    ctx.insert('members', { user_id: owner.id, name: owner.name, email: owner.email, role_id: 1, joined: ctx.now });
    ctx.log('company.restore', 'company', null, `Restored from a backup made ${dayText(String(backup.at).slice(0, 10))}`);
  });
}

// ---- a visit from Vallam's own support: only the service writes and reads these -----------------------------------------
op('support.note', 'admin:3', (ctx, a) => { need(ctx.system, 'Not allowed.', 403); ctx.log('support', 'settings', null, str(a.text, 'Note', { req: true, max: 400 })); });
view('support.done', 'admin:3', (ctx, a) => { need(ctx.system, 'Not allowed.', 403); const w = [String(a.name), String(a.from), String(a.to)], q = 'FROM audit WHERE user_name = ? AND at >= ? AND at <= ?'; return { n: ctx.val(`SELECT count(*) ${q}`, w), rows: ctx.all(`SELECT at, summary ${q} ORDER BY id LIMIT 15`, w) }; });
