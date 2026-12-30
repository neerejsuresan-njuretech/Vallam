// Vallam as a service: open sign-up, plans, payments, limits, and the console of whoever runs it.
// Everything here sits on top of the sign-in service in directory.js. A copy that somebody runs for
// their own business doesn't use this file's rules at all.
import { Directory, PUBLIC as BASE_PUBLIC, PRIVATE as BASE_PRIVATE, sha, randomToken, hashPassword } from './directory.js';
import * as letters from './letters.js';
import { AppError, fail, need, str, int, bool } from './util.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS cloud (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS subs (company_id TEXT PRIMARY KEY, owner_id INTEGER, plan TEXT NOT NULL DEFAULT 'free', until INTEGER, paused TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', seen INTEGER NOT NULL DEFAULT 0, told INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS subs_owner ON subs(owner_id);
CREATE TABLE IF NOT EXISTS orders (code TEXT PRIMARY KEY, company_id TEXT NOT NULL, user_id INTEGER NOT NULL, plan TEXT NOT NULL, months INTEGER NOT NULL, amount INTEGER NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS payments (id TEXT PRIMARY KEY, code TEXT NOT NULL, company_id TEXT, company TEXT NOT NULL DEFAULT '', plan TEXT, months INTEGER NOT NULL DEFAULT 0, added INTEGER NOT NULL DEFAULT 0, amount INTEGER NOT NULL, refunded INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS payments_company ON payments(company_id, at);
CREATE TABLE IF NOT EXISTS confirmed (user_id INTEGER PRIMARY KEY, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS codes (user_id INTEGER PRIMARY KEY, hash TEXT NOT NULL, tries INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS console_log (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, company_id TEXT, what TEXT NOT NULL);
`;
const DAY = 864e5, HOUR = 36e5;
/** Prices are paise a month for one company. 0 people or invoices means no limit. The console can change all of these. */
export const START = {
  plans: { free: { name: 'Free', price: 0, users: 1, invoices: 50 }, growth: { name: 'Growth', price: 49900, users: 10, invoices: 0 }, business: { name: 'Business', price: 149900, users: 0, invoices: 0 } },
  gst: 0, page: 'https://pages.razorpay.com/vallam', signup: true,
};
const PAID = ['growth', 'business'], TERMS = [1, 3, 6, 12], UNPAID_MOST = 3;
/** What still works in a company whose plan has run out: looking at who you are, and taking a full copy of the books. */
const ALWAYS = new Set(['session', 'lists', 'backup.export']);
/** The same day some months later, or the last day of a shorter month. */
export function monthsOn(t, n) { const d = new Date(t), day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); return d.getTime(); }
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const payCode = () => 'V' + [...crypto.getRandomValues(new Uint8Array(9))].map((b) => LETTERS[b & 31]).join('');
const rupees = (p) => `₹${(p / 100).toLocaleString('en-IN', { minimumFractionDigits: p % 100 ? 2 : 0 })}`;
const dateText = (t) => new Date(t).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

const timeText = (t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

export class Cloud extends Directory {
  /**
   * operator: the email of whoever runs the service. Only the holder of the set-up code can open that account.
   * razorpay: the secret Razorpay signs its messages with. Without one here, the console can make one. post(to, subject, text, html): sends an email, or missing when none is set up.
   * later(promise): keeps work going after the answer has been sent.
   */
  constructor(db, { operator, razorpay = '', post = null, later = (p) => p, site = '', ...rest }) {
    super(db, { ...rest, signup: 'open' });
    db.exec(SCHEMA);
    Object.assign(this, { operator: String(operator).trim().toLowerCase(), givenSecret: razorpay, post, later, site });
  }
  // ---- settings -------------------------------------------------------------------------------------------
  get set() {
    const kept = Object.fromEntries(this.db.all('SELECT key, value FROM cloud').map((r) => [r.key, JSON.parse(r.value)]));
    return { ...START, ...kept, plans: Object.fromEntries(Object.entries(START.plans).map(([k, p]) => [k, { ...p, ...kept.plans?.[k] }])) };
  }
  get razorpaySecret() { return this.givenSecret || this.db.get("SELECT value FROM secrets WHERE name = 'razorpay'")?.value || ''; }
  #canPay(s = this.set) { return !!(s.page && this.razorpaySecret); }
  /** What anybody may know: shown on the front page. */
  plans() { const s = this.set; return { plans: s.plans, gst: s.gst, pay: this.#canPay(s), signup: s.signup }; }
  #boss() { return +(this.db.get("SELECT value FROM secrets WHERE name = 'operator'")?.value || 0); }
  #confirmed(id) { return !!this.db.get('SELECT 1 FROM confirmed WHERE user_id = ?', [id]); }
  #log(company, what) { this.db.run('INSERT INTO console_log (at, company_id, what) VALUES (?, ?, ?)', [this.now(), company, what]); }

  // ---- signing up ---------------------------------------------------------------------------------------------
  status() { return { signup: this.set.signup, empty: false, cloud: true, mail: !!this.post, operator: !!this.#boss() }; }
  async claim({ code, ip = '' }) {
    await this.setupCode(code, ip);
    if (!this.#boss()) return { first: true, email: this.operator };
    need(this.db.get("SELECT value FROM secrets WHERE name = 'setup'")?.value !== this.setup, 'This set-up link has been used. Sign in instead.', 410);
    this.setupUsed();
    return { reset: await this.makeReset(this.operator) };
  }
  async register(v) {
    const mine = String(v.email || '').trim().toLowerCase() === this.operator;
    if (v.invite) { if ((await this.inviteInfo({ token: v.invite })).email === this.operator && !this.#boss()) fail('This email runs Vallam. Open its set-up link first, then this invitation.', 403); } else {
      if (mine && !this.#boss()) await this.setupCode(v.setup, v.ip);
      this.limit('signups', 300, 1440, 'Vallam has had a lot of sign-ups today. Try again tomorrow.');
    }
    const r = await super.register(v), u = mine && this.db.get('SELECT id FROM users WHERE email = ?', [this.operator]);
    if (!v.invite) this.note('signups');
    if (mine && !v.invite && !this.#boss()) { this.db.run("INSERT INTO secrets (name, value) VALUES ('operator', ?)", [String(u.id)]); this.setupUsed(); this.db.run('INSERT INTO confirmed (user_id, at) VALUES (?, ?)', [u.id, this.now()]); }
    return r;
  }
  async me(user) {
    const m = await super.me(user), boss = this.#boss() === user.id;
    return { ...m, companies: m.companies.map((c) => ({ ...c })), can_create: true, cloud: true, operator: boss, confirm: !!this.post && !this.#confirmed(user.id) };
  }
  /** Emails a six-figure code that proves the address is theirs. */
  async confirmSend(user) {
    need(this.post, 'Email isn’t set up here yet.', 409);
    if (this.#confirmed(user.id)) return { done: true };
    this.limit(`code:${user.id}`, 5, 60, 'Five codes have been sent already. Wait an hour, then try again.');
    this.#mailRoom(); this.note(`code:${user.id}`);
    const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1e6).padStart(6, '0');
    this.db.run('INSERT INTO codes (user_id, hash, tries, expires) VALUES (?, ?, 0, ?) ON CONFLICT (user_id) DO UPDATE SET hash = excluded.hash, tries = 0, expires = excluded.expires', [user.id, await sha(`${user.id}:${code}`), this.now() + 15 * 60e3]);
    try { await this.#send(user.email, letters.signIn({ site: this.site, name: user.name, code, email: user.email, at: timeText(this.now()) })); } catch (e) { console.error('Code email:', e.message); fail('The email couldn’t be sent just now. Try again in a few minutes.', 502); }
    return { sent: true };
  }
  async confirm(user, { code }) {
    const c = this.db.get('SELECT * FROM codes WHERE user_id = ?', [user.id]);
    need(c && c.expires > this.now() && c.tries < 6, 'That code has run out. Ask for a new one.', 410);
    this.db.run('UPDATE codes SET tries = tries + 1 WHERE user_id = ?', [user.id]);
    need(await sha(`${user.id}:${String(code || '').replace(/\D/g, '')}`) === c.hash, 'That code isn’t right.');
    this.db.run('DELETE FROM codes WHERE user_id = ?', [user.id]);
    this.db.run('INSERT INTO confirmed (user_id, at) VALUES (?, ?) ON CONFLICT DO NOTHING', [user.id, this.now()]);
    const { users: u, invoices: i } = this.set.plans.free, free = [u ? (u === 1 ? 'one person' : `${u} people`) : 'any number of people', i ? `${i} invoices a month` : 'unlimited invoices'].join(' and ');
    this.#tell(user.email, letters.welcome({ site: this.site, name: user.name, free }));
  }
  /** Says the same whether or not anybody has that email. */
  async forgot({ email, ip = '' }) {
    email = String(email || '').trim().toLowerCase();
    need(this.post, 'Password emails aren’t set up yet. Ask an owner of your company for a password link, or write to us.', 409);
    this.limit(`forgot:${ip}`, 10, 60, 'Too many tries. Wait an hour, then try again.'); this.note(`forgot:${ip}`);
    const u = this.db.get('SELECT id, name, email FROM users WHERE email = ?', [email]), n = this.db.get('SELECT count(*) AS n FROM attempts WHERE key = ? AND at > ?', [`mailto:${email}`, this.now() - HOUR]).n;
    if (u && n < 3) {
      this.note(`mailto:${email}`); this.#mailRoom();
      const token = await this.makeReset(u.email, 'Vallam', 'forgot');
      this.later(this.#send(u.email, letters.password({ site: this.site, name: u.name, link: `${this.site}/#/reset/${token}`, email: u.email, at: timeText(this.now()) })).catch((e) => console.error('Password email:', e.message)));
    }
    return { sent: true };
  }
  async reset(v) {
    const h = await sha(String(v.token || '')), own = this.db.get("SELECT 1 FROM invites WHERE hash = ? AND kind = 'forgot'", [h]), r = await super.reset(v);
    if (own) this.db.run('INSERT INTO confirmed (user_id, at) SELECT id, ? FROM users WHERE email = ? ON CONFLICT DO NOTHING', [this.now(), r.email]); // the link only went to that address
    return r;
  }
  #send(to, l) { return this.post(to, l.subject, l.text, l.html); }
  /** A letter that nothing waits for: if it can’t go, the work it tells about still stands. */
  #tell(to, l) { if (!this.post || !to) return; try { this.#mailRoom(); this.later(this.#send(to, l).catch((e) => console.error('Email:', e.message))); } catch (e) { console.error('Email:', e.message); } }
  #mailRoom() { this.limit('mails', 300, 1440, 'Vallam has sent all the emails it can today. Try again tomorrow.'); this.note('mails'); }

  // ---- companies and their plans --------------------------------------------------------------------------------
  #sub(id) {
    const s = this.db.get('SELECT * FROM subs WHERE company_id = ?', [id]);
    if (s) return s;
    need(this.db.get('SELECT 1 FROM companies WHERE id = ?', [id]), 'That company doesn’t exist.', 404);
    this.db.run('INSERT INTO subs (company_id, owner_id, created) VALUES (?, (SELECT min(user_id) FROM links WHERE company_id = ?), ?)', [id, id, this.now()]);
    return this.#sub(id);
  }
  /** What a company has now. state is ok, locked (the paid time has run out) or paused (by the console). */
  planOf(id, s = this.#sub(id), set = this.set) {
    const p = set.plans[s.plan] || set.plans.free, t = this.now(), over = s.plan !== 'free' && s.until !== null && s.until <= t;
    return { key: s.plan, name: p.name, users: p.users, invoices: p.invoices, until: s.until, left: s.until === null ? null : Math.max(0, Math.ceil((s.until - t) / DAY)), state: s.paused ? 'paused' : over ? 'locked' : 'ok', ...(s.paused ? { why: s.paused } : {}) };
  }
  #open(plan) {
    if (plan.state === 'paused') throw new AppError(`This company is paused: ${plan.why}`, 402);
    if (plan.state === 'locked') throw new AppError(`The ${plan.name} plan has run out. Renew it to carry on. Your books are safe.`, 402);
  }
  /** Called before every action. Returns the plan, which travels with the action into the company's books. */
  checkAccess(user, company, op = '') {
    super.checkAccess(user, company);
    const s = this.#sub(company), plan = this.planOf(company, s), t = this.now();
    if (t - s.seen > HOUR * 6) this.db.run('UPDATE subs SET seen = ? WHERE company_id = ?', [t, company]);
    if (!ALWAYS.has(op)) this.#open(plan);
    return plan;
  }
  live(company) { this.#open(this.planOf(company)); }
  /** Is there a place for one more person? except: an email that already holds one of the places by invitation. */
  async room(company, except = '', waiting = true) {
    const plan = this.planOf(company); this.#open(plan);
    if (!plan.users) return;
    const people = (await this.company(company, 'run', { user: { system: true, name: 'Vallam' }, op: 'members.list' })).filter((m) => m.active && m.email !== except).length;
    const asked = waiting ? this.db.get("SELECT count(*) AS n FROM invites WHERE kind = 'join' AND company_id = ? AND expires > ? AND email <> ?", [company, this.now(), except]).n : 0;
    if (people + asked >= plan.users) throw new AppError(`The ${plan.name} plan is for ${plan.users === 1 ? 'one person' : `${plan.users} people`}${asked ? `, and ${asked === 1 ? 'one invitation is' : `${asked} invitations are`} still waiting` : ''}. Choose a bigger plan to add more.`, 402);
  }
  async createCompany(user, v = {}) {
    need(!v.demo, 'The sample company opens at /try, without an account.');
    need(!this.post || this.#confirmed(user.id), 'Confirm your email first.', 403);
    need(this.db.get("SELECT count(*) AS n FROM subs WHERE owner_id = ? AND plan = 'free'", [user.id]).n < UNPAID_MOST, `You can have ${UNPAID_MOST} companies on the Free plan. Move one to a paid plan to add another.`, 402);
    this.limit(`make:${user.id}`, 5, 1440, 'You’ve added five companies today. Try again tomorrow.');
    this.limit('makes', 200, 1440, 'Vallam has opened a lot of companies today. Try again tomorrow.');
    this.note(`make:${user.id}`); this.note('makes');
    const r = await super.createCompany(user, v);
    this.db.run('INSERT INTO subs (company_id, owner_id, created) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', [r.id, user.id, this.now()]);
    return r;
  }
  async #owner(user, company) {
    super.checkAccess(user, company);
    const s = await this.company(company, 'run', { user, op: 'session' });
    need((s.me.perms.admin || 0) >= 3, 'Your role doesn’t allow this. Ask an owner.', 403);
    return s;
  }

  // ---- paying ---------------------------------------------------------------------------------------------------
  async billing(user, { company }) {
    await this.#owner(user, company);
    const set = this.set, use = await this.company(company, 'run', { user: { system: true, name: 'Vallam' }, op: 'plan.use' });
    return { plan: this.planOf(company), use, plans: set.plans, gst: set.gst, pay: this.#canPay(set), terms: TERMS, payments: this.db.all("SELECT id, plan, months, amount, refunded, at FROM payments WHERE company_id = ? AND state = 'done' ORDER BY at DESC LIMIT 50", [company]) };
  }
  /** Writes down what is being bought, and gives the payment page's address with the amount and code filled in. */
  async order(user, { company, plan, months }) {
    await this.#owner(user, company);
    const set = this.set, s = this.#sub(company); months = int(months, 'Months');
    need(PAID.includes(plan), 'Choose a plan.'); need(TERMS.includes(months), 'Choose how many months.');
    need(this.#canPay(set), 'Online payment isn’t open yet. Write to us and we’ll set up your plan.', 409);
    need(!s.paused, 'This company is paused. Write to us first.', 402);
    need(s.plan === 'free' || s.until !== null, 'This company’s plan has no end date, so there is nothing to pay.', 409);
    this.limit(`order:${user.id}`, 30, 1440, 'Too many tries today. Try again tomorrow.'); this.note(`order:${user.id}`);
    const net = set.plans[plan].price * months, amount = net + Math.round(net * set.gst / 100), code = payCode(), url = new URL(set.page);
    this.db.run('DELETE FROM orders WHERE at < ? AND code NOT IN (SELECT code FROM payments)', [this.now() - 60 * DAY]);
    this.db.run('INSERT INTO orders (code, company_id, user_id, plan, months, amount, at) VALUES (?, ?, ?, ?, ?, ?, ?)', [code, company, user.id, plan, months, amount, this.now()]);
    url.searchParams.set('amount', String(amount / 100)); url.searchParams.set('vallam_code', code);
    return { code, amount, url: url.href };
  }
  /** Adds paid months. Time left on another paid plan is turned into time on the new one, worth the same money. */
  #extend(company, plan, months) {
    const s = this.#sub(company), t = this.now(), P = this.set.plans, left = s.plan !== 'free' && s.until > t ? s.until - t : 0;
    const from = t + (s.plan === plan ? left : P[plan].price ? Math.round(left * ((P[s.plan]?.price || 0) / P[plan].price)) : 0), until = monthsOn(from, months);
    this.db.run('UPDATE subs SET plan = ?, until = ?, told = 0 WHERE company_id = ?', [plan, until, company]);
    return until - from;
  }
  /** What Razorpay tells after a payment or refund. Payments for the group's other products are ignored, and each one counts once. */
  async razorpay(body, sign) {
    need(this.razorpaySecret, 'Not set up.', 503);
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(this.razorpaySecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    need(/^[0-9a-f]{64}$/i.test(sign || '') && await crypto.subtle.verify('HMAC', key, Uint8Array.from(sign.match(/../g), (x) => parseInt(x, 16)), new TextEncoder().encode(body)), 'Not from Razorpay.', 401);
    let e; try { e = JSON.parse(body); } catch { fail('Not readable.'); }
    this.db.run("INSERT INTO secrets (name, value) VALUES ('razorpay_heard', ?) ON CONFLICT DO UPDATE SET value = excluded.value", [String(this.now())]);
    const p = e?.payload?.payment?.entity;
    if (!p?.id || !/^(payment\.captured|refund\.(created|processed))$/.test(e.event)) return { ok: 'ignored' };
    const notes = Object.fromEntries(Object.entries(p.notes || {}).map(([k, v]) => [k.toLowerCase().replace(/[^a-z]/g, ''), String(v)]));
    if (!('vallamcode' in notes)) return { ok: 'not Vallam' };
    if (p.currency !== 'INR' || !['captured', 'refunded'].includes(p.status)) return { ok: 'not paid' };
    let fresh = false;
    const r = this.db.tx(() => {
      const code = notes.vallamcode.trim().toUpperCase().slice(0, 40), amount = Math.round(+p.amount) || 0, back = Math.min(amount, Math.round(+p.amount_refunded) || 0);
      if (!this.db.get('SELECT 1 FROM payments WHERE id = ?', [p.id])) {
        this.db.run("INSERT INTO payments (id, code, amount, state, at) VALUES (?, ?, ?, 'check', ?)", [p.id, code, amount, this.now()]);
        const o = this.db.get('SELECT * FROM orders WHERE code = ?', [code]);
        if (o && this.db.get('SELECT 1 FROM companies WHERE id = ?', [o.company_id])) this.#credit(p.id, o.company_id, o.plan, Math.min(120, Math.floor(amount * o.months / o.amount + 1e-6))), fresh = !back;
        else console.error(JSON.stringify({ message: 'Paid with an unknown Vallam code', payment: p.id }));
      }
      this.#refunded(p.id, back);
      return { ok: 'counted' };
    });
    if (fresh) this.#thank(p.id);
    return r;
  }
  #credit(id, company, plan, months) {
    if (months < 1) return; // too little for even one month: it waits in the console
    const added = this.#extend(company, plan, months);
    this.db.run("UPDATE payments SET company_id = ?, company = (SELECT name FROM companies WHERE id = ?), plan = ?, months = ?, added = ?, state = 'done' WHERE id = ?", [company, company, plan, months, added, id]);
  }
  #thank(id) {
    const x = this.db.get("SELECT p.*, u.email, u.name, s.until FROM payments p JOIN subs s ON s.company_id = p.company_id JOIN users u ON u.id = s.owner_id WHERE p.id = ? AND p.state = 'done'", [id]);
    if (x?.until) this.#tell(x.email, letters.paid({ site: this.site, name: x.name, company: x.company, plan: this.set.plans[x.plan].name, months: x.months, amount: rupees(x.amount), until: dateText(x.until), id: x.id, at: dateText(x.at) }));
  }
  #refunded(id, total) {
    const p = this.db.get('SELECT * FROM payments WHERE id = ?', [id]);
    if (total <= p.refunded) return;
    this.db.run("UPDATE payments SET refunded = ?, state = CASE WHEN state = 'check' AND ? >= amount THEN 'closed' ELSE state END WHERE id = ?", [total, total, id]);
    const s = p.state === 'done' && this.db.get('SELECT * FROM subs WHERE company_id = ?', [p.company_id]);
    if (!s || s.until === null) return;
    const until = s.until - Math.round(p.added * (total - p.refunded) / p.amount);
    // Money given back is not a bill left unpaid, so the company goes back to Free instead of being locked.
    if (until <= this.now()) this.db.run("UPDATE subs SET plan = 'free', until = NULL WHERE company_id = ?", [p.company_id]); else this.db.run('UPDATE subs SET until = ? WHERE company_id = ?', [until, p.company_id]);
  }
  /** Once a day: tells owners a week before, a day before, and when their plan has run out. */
  async daily() {
    if (!this.post) return;
    const t = this.now();
    for (const s of this.db.all("SELECT s.*, u.email, u.name, c.name AS company FROM subs s JOIN users u ON u.id = s.owner_id JOIN companies c ON c.id = s.company_id WHERE s.plan <> 'free' AND s.until IS NOT NULL AND s.until < ? AND s.told < 3 AND s.paused = '' LIMIT 200", [t + 7 * DAY])) {
      const stage = s.until <= t ? 3 : s.until <= t + DAY ? 2 : 1;
      if (stage <= s.told) continue;
      const plan = this.set.plans[s.plan].name;
      try {
        this.#mailRoom();
        await this.#send(s.email, letters.renewal({ site: this.site, name: s.name, company: s.company, plan, price: rupees(this.set.plans[s.plan].price), until: dateText(s.until), days: Math.max(1, Math.ceil((s.until - t) / DAY)), stage }));
        this.db.run('UPDATE subs SET told = ? WHERE company_id = ?', [stage, s.company_id]);
      } catch (e) { console.error('Plan email:', e.message); break; }
    }
  }

  // ---- leaving -------------------------------------------------------------------------------------------------
  async closeCompany(user, { company, password, name }) {
    const s = await this.#owner(user, company);
    need(s.me.role === 'Owner', 'Only an owner can delete the company.', 403);
    await this.checkPassword(user, password);
    need(str(name, 'Company name').toLowerCase() === s.cfg.name.toLowerCase(), 'Type the company’s name exactly as it is shown.');
    await this.company(company, 'erase', {});
    for (const q of ['DELETE FROM links WHERE company_id = ?', 'DELETE FROM invites WHERE company_id = ?', 'DELETE FROM sessions WHERE company_id = ?', 'DELETE FROM subs WHERE company_id = ?', 'DELETE FROM orders WHERE company_id = ?', 'DELETE FROM companies WHERE id = ?']) this.db.run(q, [company]);
    this.#log(null, 'A company was deleted by its owner');
  }
  async closeAccount(user, { password }) {
    need(this.#boss() !== user.id, 'This account runs Vallam, so it can’t be deleted here.');
    await this.checkPassword(user, password);
    const mine = this.db.all('SELECT l.company_id AS id, c.name FROM links l JOIN companies c ON c.id = l.company_id WHERE l.user_id = ?', [user.id]);
    for (const c of mine) {
      const m = (await this.company(c.id, 'run', { user: { system: true, name: 'Vallam' }, op: 'members.list' })).filter((x) => x.active);
      need(m.some((x) => x.role_id === 1 && x.id !== user.id) || !m.some((x) => x.id === user.id && x.role_id === 1), `You are the only owner of ${c.name}. Delete that company, or make somebody else an owner, first.`, 409);
    }
    for (const c of mine) await this.company(c.id, 'run', { user: { system: true, name: 'Vallam' }, op: 'members.save', args: { id: user.id, active: false } });
    for (const q of ['DELETE FROM links WHERE user_id = ?', 'DELETE FROM sessions WHERE user_id = ?', 'DELETE FROM recovery WHERE user_id = ?', 'DELETE FROM confirmed WHERE user_id = ?', 'DELETE FROM codes WHERE user_id = ?', 'UPDATE subs SET owner_id = NULL WHERE owner_id = ?']) this.db.run(q, [user.id]);
    this.db.run("DELETE FROM invites WHERE email = ? AND kind <> 'join'", [user.email]);
    // The number stays taken, so nobody new ever gets this person's place in an old history.
    this.db.run("UPDATE users SET email = ?, name = 'Deleted account', pass = ?, totp = NULL WHERE id = ?", [`deleted-${user.id}`, await hashPassword(randomToken()), user.id]);
  }

  // ---- the console: only for the person who runs the service. It never opens a company's books. ------------------
  #op(user) { need(user.kind === 'web' && this.#boss() === user.id, 'Not found.', 404); }
  consoleHome(user) {
    this.#op(user);
    const t = this.now(), n = (q, p = []) => this.db.get(q, p).n, set = this.set, by = Object.fromEntries(this.db.all("SELECT plan, count(*) AS n FROM subs WHERE plan <> 'free' AND paused = '' AND until > ? GROUP BY plan", [t]).map((r) => [r.plan, r.n]));
    return {
      companies: n('SELECT count(*) AS n FROM companies'), people: n("SELECT count(*) AS n FROM users WHERE email NOT LIKE 'deleted-%'"), active: n('SELECT count(*) AS n FROM subs WHERE seen > ?', [t - 7 * DAY]), fresh: n('SELECT count(*) AS n FROM subs WHERE created > ?', [t - 30 * DAY]),
      paying: PAID.reduce((s, k) => s + (by[k] || 0), 0), monthly: PAID.reduce((s, k) => s + (by[k] || 0) * set.plans[k].price, 0), taken: n('SELECT coalesce(sum(amount - refunded), 0) AS n FROM payments WHERE at > ?', [t - 30 * DAY]),
      locked: n("SELECT count(*) AS n FROM subs WHERE plan <> 'free' AND until <= ?", [t]), check: this.db.all("SELECT id, code, amount, refunded, at FROM payments WHERE state = 'check' ORDER BY at DESC LIMIT 50"),
      settings: { plans: set.plans, gst: set.gst, page: set.page, signup: set.signup }, ready: { mail: !!this.post, razorpay: !!this.razorpaySecret, heard: +(this.db.get("SELECT value FROM secrets WHERE name = 'razorpay_heard'")?.value || 0), page: !!set.page }, webhook: `${this.site}/api/razorpay`,
      log: this.db.all('SELECT l.at, l.what, c.name AS company FROM console_log l LEFT JOIN companies c ON c.id = l.company_id ORDER BY l.id DESC LIMIT 30'),
    };
  }
  consoleList(user, { q, show = 'all', from = 0 } = {}) {
    this.#op(user);
    const w = [], p = [], t = this.now(); q = str(q, 'Search', { max: 100 });
    if (q) { w.push("(c.name LIKE ? OR u.email LIKE ? OR u.name LIKE ? OR c.id = ?)"); p.push(`%${q}%`, `%${q}%`, `%${q}%`, q); }
    const F = { all: null, free: ["s.plan = 'free'"], paid: ["s.plan <> 'free' AND (s.until IS NULL OR s.until > ?)", t], locked: ["s.plan <> 'free' AND s.until <= ?", t], paused: ["s.paused <> ''"] }[show];
    if (F) { w.push(F[0]); p.push(...F.slice(1)); }
    const set = this.set, rows = this.db.all(`SELECT c.id, c.name, u.email, u.name AS owner, s.*, (SELECT count(*) FROM links WHERE company_id = c.id) AS people FROM companies c JOIN subs s ON s.company_id = c.id LEFT JOIN users u ON u.id = s.owner_id ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY s.created DESC LIMIT 51 OFFSET ?`, [...p, int(from, 'Position', { min: 0, def: 0 })]);
    return { more: rows.length > 50, rows: rows.slice(0, 50).map((r) => ({ id: r.id, name: r.name, email: r.email, owner: r.owner, people: r.people, seen: r.seen, created: r.created, note: r.note, plan: this.planOf(r.id, r, set) })) };
  }
  consoleCompany(user, { id }) { this.#op(user); this.#sub(id); return { payments: this.db.all('SELECT id, plan, months, amount, refunded, at FROM payments WHERE company_id = ? ORDER BY at DESC', [id]), log: this.db.all('SELECT at, what FROM console_log WHERE company_id = ? ORDER BY id DESC LIMIT 50', [id]) }; }
  /** until: a day such as 2027-03-31, the last day it works, or empty for no end. */
  consolePlan(user, { id, plan, until, note }) {
    this.#op(user); this.#sub(id);
    const P = this.set.plans[plan] || fail('Choose a plan.');
    let end = null;
    if (plan !== 'free' && until) { need(/^\d{4}-\d\d-\d\d$/.test(until), 'Choose the last day.'); end = Date.parse(`${until}T23:59:59+05:30`); need(end > 0, 'Choose the last day.'); }
    this.db.run('UPDATE subs SET plan = ?, until = ?, note = ?, told = 0 WHERE company_id = ?', [plan, end, str(note, 'Note', { max: 300 }), id]);
    this.#log(id, `Plan set to ${P.name}${plan === 'free' ? '' : end ? ` until ${dateText(end)}` : ' with no end date'}`);
  }
  consolePause(user, { id, why }) {
    this.#op(user); this.#sub(id); why = str(why, 'Reason', { max: 200 });
    this.db.run('UPDATE subs SET paused = ? WHERE company_id = ?', [why, id]);
    this.#log(id, why ? `Paused: ${why}` : 'Opened again');
  }
  /** A one-time password link, for someone who is locked out and has written in. */
  async consoleReset(user, { email }) { this.#op(user); email = String(email || '').trim().toLowerCase(); const token = await this.makeReset(email); this.#log(null, `Password link made for ${email}`); return { token, email }; }
  /** Makes the secret that Razorpay signs its messages with. It is shown once, to be pasted into Razorpay's webhook. */
  async consoleHook(user, { password }) {
    this.#op(user); await this.checkPassword(user, password);
    need(!this.givenSecret, 'A secret is already set in the server’s own settings.', 409);
    const secret = randomToken(24);
    this.db.run("INSERT INTO secrets (name, value) VALUES ('razorpay', ?) ON CONFLICT DO UPDATE SET value = excluded.value", [secret]); this.db.run("DELETE FROM secrets WHERE name = 'razorpay_heard'");
    this.#log(null, 'New Razorpay webhook secret made');
    return { secret, url: `${this.site}/api/razorpay` };
  }
  /** Puts a payment that couldn't be matched where it belongs. */
  consoleMatch(user, { payment, id, plan, months }) {
    this.#op(user); this.#sub(id); need(PAID.includes(plan), 'Choose a plan.');
    return this.db.tx(() => { need(this.db.get("SELECT 1 FROM payments WHERE id = ? AND state = 'check'", [payment]), 'That payment is already dealt with.', 409); this.#credit(payment, id, plan, int(months, 'Months', { min: 1, max: 120 })); this.#log(id, `Payment ${payment} matched by hand`); });
  }
  consoleSettings(user, v) {
    this.#op(user);
    const put = (k, x) => this.db.run('INSERT INTO cloud (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [k, JSON.stringify(x)]), now = this.set;
    if (v.plans) put('plans', Object.fromEntries(Object.keys(START.plans).map((k) => [k, { price: k === 'free' ? 0 : int(v.plans[k]?.price ?? now.plans[k].price, 'Price', { min: 100, max: 1e8 }), users: int(v.plans[k]?.users ?? now.plans[k].users, 'People', { min: 0, max: 100000 }), invoices: int(v.plans[k]?.invoices ?? now.plans[k].invoices, 'Invoices', { min: 0, max: 1e7 }) }])));
    if (v.gst !== undefined) put('gst', int(v.gst, 'GST', { min: 0, max: 28 }));
    if (v.page !== undefined) { const u = str(v.page, 'Payment page', { max: 200 }); need(!u || /^https:\/\/(pages\.razorpay\.com|rzp\.io)\/[\w\-/]+$/.test(u), 'The payment page’s address starts with https://pages.razorpay.com/.'); put('page', u); }
    if (v.signup !== undefined) put('signup', bool(v.signup));
    this.#log(null, 'Console settings changed');
  }
}
export const PUBLIC = [...BASE_PUBLIC, 'forgot'];
export const PRIVATE = [...BASE_PRIVATE, 'confirmSend', 'confirm', 'billing', 'order', 'closeCompany', 'closeAccount', 'consoleHome', 'consoleList', 'consoleCompany', 'consolePlan', 'consolePause', 'consoleReset', 'consoleHook', 'consoleMatch', 'consoleSettings'];
