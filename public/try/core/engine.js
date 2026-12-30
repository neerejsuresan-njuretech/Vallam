// The engine: every action in Vallam is a named operation ("sales.invoice.post").
// It checks who is asking, runs the work inside one database transaction, and
// writes the history line. The web server, the Cloudflare worker and the browser
// trial all go through run(), so the rules are the same everywhere.
import { AppError, fail, need, fyLabel, fyStart, str } from './util.js';
import { migrate } from './schema.js';

export const MODULES = {
  accounts: 'Accounts', sales: 'Sales', purchases: 'Purchases', stock: 'Stock', making: 'Manufacturing', crm: 'Leads', projects: 'Projects',
  staff: 'Staff', payroll: 'Payroll', assets: 'Assets', reports: 'Reports', admin: 'Settings and users', self: 'Own work (leave, hours, claims)',
};
// 0 none, 1 see, 2 add and edit, 3 post, approve and cancel
const all = (n) => Object.fromEntries(Object.keys(MODULES).map((k) => [k, n]));
export const BUILTIN_ROLES = [
  ['Owner', all(3)],
  ['Accountant', { accounts: 3, sales: 3, purchases: 3, stock: 1, making: 1, crm: 1, projects: 1, payroll: 1, assets: 3, reports: 1, self: 2 }],
  ['Sales', { sales: 2, stock: 1, crm: 3, projects: 1, self: 2 }],
  ['Sales manager', { sales: 3, stock: 1, crm: 3, projects: 1, reports: 1, self: 2 }],
  ['Purchasing', { purchases: 2, stock: 1, self: 2 }],
  ['Store keeper', { stock: 3, purchases: 1, sales: 1, making: 2, self: 2 }],
  ['Production', { making: 3, stock: 1, self: 2 }],
  ['HR', { staff: 3, payroll: 3, self: 2 }],
  ['Project manager', { projects: 3, crm: 1, sales: 1, staff: 1, self: 2 }],
  ['Employee', { self: 2 }],
  ['Auditor (view only)', { ...all(1), self: 0 }],
];

const ops = new Map();
/** Register an operation. perm is "module:level", a list where any one is enough, or "any" for every member. */
export function op(name, perm, fn, { write = true } = {}) {
  if (ops.has(name)) throw new Error(`Operation ${name} is defined twice`);
  ops.set(name, { fn, write, perm: perm === 'any' ? null : [].concat(perm).map((p) => { const [m, l] = p.split(':'); if (!MODULES[m]) throw new Error(`Unknown module ${m}`); return [m, +l]; }) });
}
export const view = (name, perm, fn) => op(name, perm, fn, { write: false });
export const opList = () => [...ops].map(([name, o]) => ({ name, write: o.write, perm: o.perm }));

export const DEFAULTS = {
  name: '', legal_name: '', address: '', state: '32', gstin: '', pan: '', phone: '', email: '', website: '', logo: '', gst_registered: true, fy_month: 4, timezone: 'Asia/Kolkata',
  round_total: true, lock_date: '', invoice_terms: '', quote_days: 15, bank_details: '', po_limit: 5000000, own_approval: true, block_credit: false,
  pf_rate: 1200, pf_ceiling: 2500000, pf_admin: 50, pf_edli: 50, pf_min_wage: 5000, esi_ceiling: 2100000, esi_rate: 75, esi_er_rate: 325, week_off: [0], demo: false,
  city: '', pin: '', upi_id: '', logo_pdf: '', sales_goal: 0, einv_on: false, eway_min: 5000000, gst_quarterly: false, tax_rules: {}, remind_on: false, remind_days: [3, 10, 20], mail_copy: false,
  gst_rates: [0, 300, 500, 1800, 4000], units: ['NOS', 'PCS', 'BOX', 'KGS', 'GMS', 'LTR', 'MLT', 'MTR', 'SQF', 'SET', 'PAC', 'BAG', 'ROL', 'HRS', 'DAY', 'MON'],
};

export class Ctx {
  constructor(db, user, now) {
    this.db = db;
    this.user = user;
    this.now = now || new Date().toISOString();
    this.system = !!user?.system;
    this.plan = user?.plan || null; // only on a service with plans: what this company may use
  }
  get cfg() {
    if (!this._cfg) {
      this._cfg = { ...DEFAULTS };
      for (const r of this.db.all('SELECT key, value FROM settings')) this._cfg[r.key] = JSON.parse(r.value);
    }
    return this._cfg;
  }
  get today() {
    return (this._today ??= new Intl.DateTimeFormat('en-CA', { timeZone: this.cfg.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(this.now)));
  }
  get who() { return this.user?.name || 'System'; }
  get fy() { return fyStart(this.today, this.cfg.fy_month); }
  level(module) { return this.system ? 3 : this.perms?.[module] || 0; }
  can(module, level) { return this.level(module) >= level; }
  must(module, level) { need(this.can(module, level), `Your role doesn't allow this (${MODULES[module]}).`, 403); }
  /** May this person run that operation? Throws the same message as asking for it directly. */
  allowed(name) {
    const o = ops.get(name) || fail(`There is no action called "${name}".`, 404);
    if (!this.system && o.perm && !o.perm.some(([mod, l]) => this.level(mod) >= l)) fail(`Your role doesn't allow this. Someone with ${o.perm.map(([mod]) => MODULES[mod]).join(' or ')} rights can do it.`, 403);
  }
  /** Runs another operation's work inside the same transaction, without checking permission again. */
  call(name, args) { return ops.get(name).fn(this, args); }

  all(sql, p) { return this.db.all(sql, p); }
  get(sql, p) { return this.db.get(sql, p); }
  val(sql, p) { const r = this.db.get(sql, p); return r ? Object.values(r)[0] : undefined; }
  run(sql, p) { return this.db.run(sql, p); }
  insert(table, row) {
    const k = Object.keys(row);
    return this.db.get(`INSERT INTO ${table} (${k.join(', ')}) VALUES (${k.map(() => '?').join(', ')}) RETURNING rowid AS id`, k.map((c) => row[c]))?.id;
  }
  update(table, id, row) {
    const k = Object.keys(row);
    if (k.length) this.db.run(`UPDATE ${table} SET ${k.map((c) => c + ' = ?').join(', ')} WHERE id = ?`, [...k.map((c) => row[c]), id]);
  }
  row(table, id, what) {
    const r = this.db.get(`SELECT * FROM ${table} WHERE id = ?`, [id]);
    return r || fail(`${what} not found.`, 404);
  }
  /** The next number in a series, such as INV/26-27/0001. No gaps: it is taken inside the transaction. */
  number(series, date) {
    const s = this.db.get('SELECT * FROM series WHERE name = ?', [series]) || fail(`No number series called ${series}.`);
    const fy = s.yearly ? fyLabel(date, this.cfg.fy_month) : '';
    const n = this.db.get('INSERT INTO counters (name, fy, last) VALUES (?, ?, 1) ON CONFLICT (name, fy) DO UPDATE SET last = last + 1 RETURNING last', [series, fy]).last;
    return `${s.prefix}${fy ? `/${fy}/` : '-'}${String(n).padStart(4, '0')}`;
  }
  log(op, entity, entityId, summary, detail) {
    this.db.run('INSERT INTO audit (at, user_id, user_name, op, entity, entity_id, summary, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [this.now, this.user?.id ?? null, this.who, op, entity, entityId ?? null, summary, detail ? JSON.stringify(detail) : null]);
  }
}

export function run(db, user, name, args = {}, now) {
  const o = ops.get(name);
  if (!o) fail(`There is no action called "${name}".`, 404);
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail('The request is not in the right form.');
  const ctx = new Ctx(db, user, now);
  if (user?.support) { // let in by the owner for a while, with an owner's rights and a name of its own in the history
    ctx.perms = Object.fromEntries(Object.keys(MODULES).map((k) => [k, 3])); ctx.member = { role_id: 1, role: 'Owner' };
  } else if (!ctx.system) {
    const m = db.get('SELECT m.*, r.perms, r.name AS role FROM members m JOIN roles r ON r.id = m.role_id WHERE m.user_id = ?', [user?.id ?? -1]);
    if (!m || !m.active) fail("You don't have access to this company.", 403);
    ctx.perms = JSON.parse(m.perms);
    ctx.member = m;
    ctx.user = { id: m.user_id, name: m.name, email: m.email };
    if (o.perm && !o.perm.some(([mod, l]) => (ctx.perms[mod] || 0) >= l)) fail(`Your role (${m.role}) doesn't allow this. Someone with ${o.perm.map(([mod]) => MODULES[mod]).join(' or ')} rights can do it.`, 403);
  }
  if (!o.write) return o.fn(ctx, args);
  return db.tx(() => {
    const rid = args.rid ? `${user?.id ?? 0}:${str(args.rid, 'Request id', { max: 80 })}` : null;
    if (rid) {
      const seen = db.get('SELECT result FROM requests WHERE rid = ?', [rid]);
      if (seen) return JSON.parse(seen.result);
    }
    const result = o.fn(ctx, args) ?? { ok: true };
    if (rid) db.run('INSERT INTO requests (rid, at, result) VALUES (?, ?, ?)', [rid, ctx.now, JSON.stringify(result)]);
    return result;
  });
}

export const openCompany = (db) => { migrate(db); return db; };

/** SQLite's own messages, turned into something a person can act on. */
export function friendly(e) {
  if (e instanceof AppError) return e;
  const m = String(e?.message || e);
  if (/stock\.qty|qty >= 0|CHECK constraint failed: (qty|value)/i.test(m)) return new AppError('There isn\'t enough stock for this.', 409);
  if (/UNIQUE constraint failed: (\w+)\.(\w+)/i.test(m)) {
    const f = /failed: \w+\.(\w+)/.exec(m)[1];
    const names = { sku: 'item code', code: 'code', name: 'name', user_id: 'person', date: 'date', no: 'number', month: 'month' };
    return new AppError(`That ${names[f] || f} is already used.`, 409);
  }
  if (/UNIQUE constraint failed/i.test(m)) return new AppError('That is already there.', 409);
  if (/FOREIGN KEY/i.test(m)) return new AppError("This is linked to something that doesn't exist or is still in use.", 409);
  if (/can not be (changed|deleted)/.test(m)) return new AppError(/(\w[\w ]* can not be \w+)/.exec(m)[1] + '.', 409);
  return null;
}
