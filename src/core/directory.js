// Sign-in: people, passwords, two-step codes, sessions, companies and invitations.
// This lives in its own small database, apart from every company's books.
import { AppError, fail, need, str, email, int } from './util.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, pass TEXT NOT NULL, totp TEXT, totp_last INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recovery (user_id INTEGER NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (user_id, hash)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', company_id TEXT, created INTEGER NOT NULL, seen INTEGER NOT NULL, expires INTEGER) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS companies (id TEXT PRIMARY KEY, name TEXT NOT NULL, created TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS links (user_id INTEGER NOT NULL, company_id TEXT NOT NULL, PRIMARY KEY (user_id, company_id)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, company_id TEXT, email TEXT NOT NULL, role_id INTEGER, by_name TEXT NOT NULL, expires INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS attempts (key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS attempts_key ON attempts(key, at);
CREATE TABLE IF NOT EXISTS secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
`;
const MIN = 60e3, DAY = 864e5, SESSION = 14 * DAY, ROUNDS = 6;
const enc = new TextEncoder(), hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s) => new Uint8Array(s.match(/../g).map((x) => parseInt(x, 16)));
export const randomToken = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
export const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));

/** PBKDF2-SHA256, 600,000 rounds, done as six passes of 100,000 because Cloudflare allows no more in one call. */
async function stretch(password, salt, rounds = ROUNDS) {
  let secret = enc.encode(password.normalize('NFKC'));
  for (let i = 0; i < rounds; i++) {
    const key = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveBits']);
    secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 100000 }, key, 256));
  }
  return hex(secret);
}
export async function hashPassword(p) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2-${ROUNDS}$${hex(salt)}$${await stretch(p, salt)}`;
}
function equal(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
async function checkPassword(p, stored) {
  const [k, salt, h] = stored.split('$');
  return equal(await stretch(p, unhex(salt), +k.split('-')[1]), h);
}
const COMMON = new Set(['password', 'password1', 'password12', 'password123', 'password1234', '1234567890', '12345678910', '123456789012', 'qwertyuiop', 'qwerty12345', 'iloveyou123', 'admin12345', 'welcome123', 'abcdefghij', '0123456789', 'changeme123', 'letmein1234']);
function goodPassword(p, mail) {
  need(typeof p === 'string' && p.length >= 10, 'Use a password of at least 10 characters.');
  need(p.length <= 200, 'That password is too long.');
  need(!COMMON.has(p.toLowerCase()) && new Set(p).size >= 4, 'That password is too easy to guess.');
  need(p.toLowerCase() !== mail && p.toLowerCase() !== mail.split('@')[0], 'Don’t use your email as the password.');
  return p;
}

// ---- two-step codes (RFC 6238, the kind authenticator apps make) -------------------
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32 = (bytes) => { let bits = '', out = ''; for (const b of bytes) bits += b.toString(2).padStart(8, '0'); for (let i = 0; i + 5 <= bits.length; i += 5) out += B32[parseInt(bits.slice(i, i + 5), 2)]; return out; };
const unb32 = (s) => { let bits = ''; for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, '0'); return new Uint8Array((bits.match(/.{8}/g) || []).map((x) => parseInt(x, 2))); };
export async function totp(secret, step) {
  const key = await crypto.subtle.importKey('raw', unb32(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']), msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(0, Math.floor(step / 2 ** 32)); msg.setUint32(4, step >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg.buffer)), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
}

export class Directory {
  /**
   * signup: "open" (anyone), "first" (only the first person, then by invitation) or "closed". company(id) reaches a company's books.
   * setup: the SHA-256 of a set-up code. With one, only whoever holds the code can be the first person, so a stranger who
   * finds the address can't claim it. A new one put in later lets the owner set a new password, once.
   */
  constructor(db, { signup = 'first', setup = '', company, now = () => Date.now() }) {
    Object.assign(this, { db, signup, setup: String(setup).trim().toLowerCase(), company, now });
    db.exec(SCHEMA);
  }
  limit(key, max, minutes, message) {
    const t = this.now();
    this.db.run('DELETE FROM attempts WHERE at < ?', [t - DAY]);
    const n = this.db.get('SELECT count(*) AS n FROM attempts WHERE key = ? AND at > ?', [key, t - minutes * MIN]).n;
    if (n >= max) throw new AppError(message, 429);
  }
  note(key) { this.db.run('INSERT INTO attempts (key, at) VALUES (?, ?)', [key, this.now()]); }
  async #session(userId, kind = 'web', name = '', companyId = null) {
    const token = (kind === 'key' ? 'erp_' : '') + randomToken(), t = this.now();
    this.db.run('DELETE FROM sessions WHERE expires < ?', [t]);
    this.db.run('INSERT INTO sessions (hash, user_id, kind, name, company_id, created, seen, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [await sha(token), userId, kind, name, companyId, t, t, kind === 'key' ? null : t + SESSION]);
    return token;
  }
  /** Asks for the password again before something that can't be undone. */
  checkPassword(user, password) { return this.#auth(password, this.#user(user.id)); }
  // What a service with plans adds: is the company open, and is there a place for one more person? See cloud.js.
  live() {}
  async room() {}
  async #auth(password, user) { need(await checkPassword(String(password || ''), user.pass), 'That password isn’t right.', 403); }
  #user(id) { return this.db.get('SELECT * FROM users WHERE id = ?', [id]) || fail('Sign in again.', 401); }

  status() { const any = !!this.db.get('SELECT 1 FROM users LIMIT 1'), signup = this.signup === 'open' || (this.signup === 'first' && !any); return { signup, empty: !any, ...(signup && !any && this.setup ? { setup: true } : {}) }; }
  /** Proves that this copy can save, read back and do the heavy sum behind a password, which some hosts cut short. Six times an hour at most. */
  async health() {
    this.limit('health', 6, 60, 'Checked often enough for now. Try again in an hour.');
    this.note('health');
    const t = Date.now(), sum = await stretch('a check, not a password', new Uint8Array(16));
    return { ok: !!this.db.get("SELECT 1 FROM attempts WHERE key = 'health'") && sum.length === 64, ms: Date.now() - t };
  }
  async setupCode(code, ip) {
    this.limit(`setup:${ip}`, 10, 60, 'Too many tries. Wait an hour, then try again.');
    if (this.setup && equal(await sha(String(code || '').trim()), this.setup)) return;
    this.note(`setup:${ip}`);
    fail('That set-up code isn’t right. Open the set-up link you were given, or copy the code from it.', 403);
  }
  setupUsed() { this.db.run("INSERT INTO secrets (name, value) VALUES ('setup', ?) ON CONFLICT DO UPDATE SET value = excluded.value", [this.setup]); }
  /** Opening a set-up link: the first person signs up with it; after that, only a code put in since then works, to set the owner's password. */
  async claim({ code, ip = '' }) {
    await this.setupCode(code, ip);
    const owner = this.db.get('SELECT email FROM users ORDER BY id LIMIT 1');
    if (!owner) return { first: true };
    need(this.db.get("SELECT value FROM secrets WHERE name = 'setup'")?.value !== this.setup, 'This set-up link has been used. Sign in instead.', 410);
    this.setupUsed();
    return { reset: await this.makeReset(owner.email) };
  }

  /** Who a token belongs to. Returns null when it is unknown or has run out. */
  async resolve(token) {
    if (!token || token.length > 200) return null;
    const h = await sha(token), t = this.now(), s = this.db.get('SELECT s.*, u.email, u.name AS user_name, u.totp IS NOT NULL AS two_step FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.hash = ?', [h]);
    if (!s || (s.expires && s.expires < t)) return null;
    if (t - s.seen > 10 * MIN) this.db.run('UPDATE sessions SET seen = ?, expires = CASE WHEN expires IS NULL THEN NULL ELSE ? END WHERE hash = ?', [t, t + SESSION, h]);
    return { id: s.user_id, email: s.email, name: s.user_name, kind: s.kind, company_id: s.company_id, two_step: !!s.two_step, hash: h };
  }
  async me(user) {
    return { user: { id: user.id, email: user.email, name: user.name, two_step: user.two_step }, companies: this.db.all('SELECT c.id, c.name FROM links l JOIN companies c ON c.id = l.company_id WHERE l.user_id = ? ORDER BY c.name COLLATE NOCASE', [user.id]), can_create: this.signup === 'open' || this.db.get('SELECT min(id) AS id FROM users').id === user.id };
  }

  async register({ email: e, name, password, invite, setup, ip = '' }) {
    this.limit(`reg:${ip}`, 10, 60, 'Too many new accounts from here. Try again in an hour.');
    let inv = null;
    if (invite) {
      inv = await this.#invite(invite, 'join');
      e = inv.email;
      await this.room(inv.company_id, e, false);
    } else need(this.status().signup, 'New accounts are by invitation here. Ask the person who runs Vallam.', 403);
    const claiming = !invite && !!this.status().setup;
    if (claiming) await this.setupCode(setup, ip);
    e = email(e, 'Email', true);
    name = str(name, 'Your name', { req: true, max: 100 });
    goodPassword(password, e);
    this.note(`reg:${ip}`);
    const pass = await hashPassword(password);
    if (this.db.get('SELECT 1 FROM users WHERE email = ?', [e])) fail(invite ? 'You already have an account with that email. Sign in, and open the invitation again.' : 'That email can’t be used for a new account. If it’s yours, sign in instead.', 409);
    if (claiming) { need(this.status().setup, 'Someone with the set-up code has just signed up. Sign in instead.', 409); this.setupUsed(); }
    const u = this.db.get('INSERT INTO users (email, name, pass, created) VALUES (?, ?, ?, ?) RETURNING id', [e, name, pass, new Date(this.now()).toISOString()]);
    if (inv) await this.#join(inv, { id: u.id, email: e, name });
    return { token: await this.#session(u.id) };
  }
  async login({ email: e, password, code, ip = '' }) {
    e = String(e || '').trim().toLowerCase();
    const keys = [`in:${e}`, `ip:${ip}`], wait = 'Too many tries. Wait 15 minutes, then try again.';
    this.limit(keys[0], 8, 15, wait);
    this.limit(keys[1], 40, 15, wait);
    const u = this.db.get('SELECT * FROM users WHERE email = ?', [e]);
    const ok = u ? await checkPassword(String(password || ''), u.pass) : (await stretch(String(password || ''), new Uint8Array(16)), false);
    if (!ok) { keys.forEach((k) => this.note(k)); fail('That email and password don’t match.', 401); }
    if (u.totp) {
      if (!code) return { need_code: true };
      if (!(await this.#code(u, code))) { keys.forEach((k) => this.note(k)); fail('That code isn’t right. Codes change every 30 seconds.', 401, { need_code: true }); }
    }
    this.db.run('DELETE FROM attempts WHERE key = ?', [keys[0]]);
    return { token: await this.#session(u.id) };
  }
  async #code(u, code) {
    code = String(code).replace(/[\s-]/g, '').toLowerCase();
    if (/^\d{6}$/.test(code)) {
      const now = Math.floor(this.now() / 30e3);
      for (const s of [now, now - 1, now + 1]) if (s > u.totp_last && equal(await totp(u.totp, s), code)) { this.db.run('UPDATE users SET totp_last = ? WHERE id = ?', [s, u.id]); return true; } // each code works once
      return false;
    }
    const h = await sha(`${u.id}:${code}`);
    if (!this.db.get('SELECT 1 FROM recovery WHERE user_id = ? AND hash = ?', [u.id, h])) return false;
    this.db.run('DELETE FROM recovery WHERE user_id = ? AND hash = ?', [u.id, h]);
    return true;
  }
  logout(user) { this.db.run('DELETE FROM sessions WHERE hash = ?', [user.hash]); }
  logoutAll(user) { this.db.run("DELETE FROM sessions WHERE user_id = ? AND kind = 'web' AND hash <> ?", [user.id, user.hash]); }
  sessions(user) { return this.db.all('SELECT substr(hash, 1, 12) AS id, kind, name, company_id, created, seen, hash = ? AS current FROM sessions WHERE user_id = ? ORDER BY seen DESC', [user.hash, user.id]); }
  endSession(user, { id }) { this.db.run('DELETE FROM sessions WHERE user_id = ? AND substr(hash, 1, 12) = ?', [user.id, str(id, 'Session', { req: true })]); }

  async profile(user, { name }) {
    name = str(name, 'Your name', { req: true, max: 100 });
    this.db.run('UPDATE users SET name = ? WHERE id = ?', [name, user.id]);
  }
  async changePassword(user, { current, password }) {
    const u = this.#user(user.id);
    await this.#auth(current, u);
    goodPassword(password, u.email);
    this.db.run('UPDATE users SET pass = ? WHERE id = ?', [await hashPassword(password), u.id]);
    this.logoutAll(user);
  }
  twoStepStart(user) { const secret = b32(crypto.getRandomValues(new Uint8Array(20))); return { secret, uri: `otpauth://totp/${encodeURIComponent(`Vallam:${user.email}`)}?secret=${secret}&issuer=${encodeURIComponent('Vallam')}` }; }
  async twoStepOn(user, { secret, code, password }) {
    const u = this.#user(user.id);
    await this.#auth(password, u);
    need(!u.totp, 'Two-step sign-in is already on.');
    need(/^[A-Z2-7]{32}$/.test(secret || ''), 'Start again.');
    const now = Math.floor(this.now() / 30e3);
    let ok = 0;
    for (const s of [now, now - 1, now + 1]) if (equal(await totp(secret, s), String(code || '').replace(/\s/g, ''))) ok = s;
    need(ok, 'That code isn’t right. Check that your phone’s clock is correct.');
    const codes = Array.from({ length: 8 }, () => randomToken(5));
    this.db.run('UPDATE users SET totp = ?, totp_last = ? WHERE id = ?', [secret, ok, u.id]);
    this.db.run('DELETE FROM recovery WHERE user_id = ?', [u.id]);
    for (const c of codes) this.db.run('INSERT INTO recovery (user_id, hash) VALUES (?, ?)', [u.id, await sha(`${u.id}:${c}`)]);
    this.logoutAll(user);
    return { codes: codes.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`) };
  }
  async twoStepOff(user, { password }) {
    const u = this.#user(user.id);
    await this.#auth(password, u);
    this.db.run('UPDATE users SET totp = NULL WHERE id = ?', [u.id]);
    this.db.run('DELETE FROM recovery WHERE user_id = ?', [u.id]);
  }

  // ---- companies ------------------------------------------------------------------
  /** Somebody let in without being one of the company's people. Only the service has such a way in: see support in cloud.js. */
  guest() { return null; }
  #belongs(user, company) { need(this.db.get('SELECT 1 FROM links WHERE user_id = ? AND company_id = ?', [user.id, String(company)]) || this.guest(user, String(company)), 'You don’t have access to that company.', 403); }
  checkAccess(user, company) { if (user.kind === 'key') need(user.company_id === company, 'This key is for another company.', 403); this.#belongs(user, company); }
  async createCompany(user, { company = {}, backup, demo } = {}) {
    need((await this.me(user)).can_create, 'Only the person who set up Vallam can add companies.', 403);
    need(this.db.get('SELECT count(*) AS n FROM links WHERE user_id = ?', [user.id]).n < 20, 'You already have 20 companies.');
    const cid = randomToken(12), name = str(backup ? backup.company : company.name, 'Company name', { req: true, max: 120 });
    await this.company(cid, 'create', { company, backup, demo, owner: { id: user.id, name: user.name, email: user.email } });
    this.db.run('INSERT INTO companies (id, name, created) VALUES (?, ?, ?)', [cid, name, new Date(this.now()).toISOString()]);
    this.db.run('INSERT INTO links (user_id, company_id) VALUES (?, ?)', [user.id, cid]);
    return { id: cid };
  }
  renamed(company, name) { this.db.run('UPDATE companies SET name = ? WHERE id = ?', [name, company]); }

  // ---- email: the password for a company's mail account is locked with a key kept here, apart from the books ----
  async #key() {
    this.db.run("INSERT INTO secrets (name, value) VALUES ('mail', ?) ON CONFLICT DO NOTHING", [randomToken()]);
    return crypto.subtle.importKey('raw', unhex(this.db.get("SELECT value FROM secrets WHERE name = 'mail'").value), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  async #seal(text) { const iv = crypto.getRandomValues(new Uint8Array(12)); return `${hex(iv)}.${hex(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await this.#key(), enc.encode(text)))}`; }
  /** Only the part of the host that sends email calls this. It isn't reachable over the web. */
  async unseal(sealed) { const [iv, box] = String(sealed).split('.'); try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unhex(iv) }, await this.#key(), unhex(box))); } catch { throw Object.assign(new Error('The saved mail password can’t be read any more. Type it again under Email, Set up.'), { final: true }); } }
  async #admin(user, company, why) { this.#belongs(user, company); const s = await this.company(company, 'run', { user, op: 'session' }); need((s.me.perms.admin || 0) >= 3, why, 403); return s; }
  #letter(user, company, args) { return this.company(company, 'run', { user: { system: true, name: user.name }, op: 'mail.system', args: { ...args, by: user.name } }); }
  async mailSetup(user, { company, password, off, ...v }) {
    this.live(company);
    await this.#admin(user, company, 'Your role doesn’t allow setting up email.');
    await this.company(company, 'run', { user: { system: true, name: user.name }, op: 'mail.setup_save', args: off ? { off: true } : { host: v.host, port: v.port, user: v.user, from: v.from, name: v.name, pass: password ? await this.#seal(str(password, 'Password', { max: 400 })) : undefined } });
  }
  async mailTest(user, { company }) { await this.#admin(user, company, 'Your role doesn’t allow this.'); return { ...(await this.#letter(user, company, { kind: 'test', to: user.email })), to: user.email }; }

  // ---- invitations and password resets: one-time links the company hands over itself --------
  async #invite(token, kind) {
    const h = await sha(String(token || '')), i = this.db.get('SELECT * FROM invites WHERE hash = ? AND kind = ?', [h, kind]);
    if (!i || i.expires < this.now()) fail('That link has run out or was already used. Ask for a new one.', 410);
    return i;
  }
  async invite(user, { company, email: e, role_id, send, origin }) {
    this.#belongs(user, company);
    e = email(e, 'Email', true);
    const roles = await this.company(company, 'run', { user, op: 'roles.list' }), role = roles.find((r) => r.id === int(role_id, 'Role')) || fail('Choose a role.');
    // Settings rights are needed to invite, and only an owner can make another owner.
    const s = await this.company(company, 'run', { user, op: 'session' });
    need((s.me.perms.admin || 0) >= 3, 'Your role doesn’t allow inviting people.', 403);
    need(role.id !== 1 || s.me.role === 'Owner', 'Only an owner can invite another owner.', 403);
    await this.room(company, e);
    const token = randomToken(24);
    this.db.run('DELETE FROM invites WHERE (company_id = ? AND email = ?) OR expires < ?', [company, e, this.now()]);
    this.db.run("INSERT INTO invites (hash, kind, company_id, email, role_id, by_name, expires) VALUES (?, 'join', ?, ?, ?, ?, ?)", [await sha(token), company, e, role.id, user.name, this.now() + 7 * DAY]);
    const sent = send ? await this.#letter(user, company, { kind: 'invite', to: e, role: role.name, link: `${origin}/#/join/${token}` }).then(() => true, () => false) : false;
    return { token, email: e, role: role.name, sent };
  }
  async invites(user, { company }) {
    this.#belongs(user, company);
    await this.company(company, 'run', { user, op: 'members.list' });
    return this.db.all("SELECT substr(hash, 1, 12) AS id, email, role_id, by_name, expires FROM invites WHERE company_id = ? AND kind = 'join' AND expires > ? ORDER BY expires DESC", [company, this.now()]);
  }
  async uninvite(user, { company, id }) {
    this.#belongs(user, company);
    const s = await this.company(company, 'run', { user, op: 'session' });
    need((s.me.perms.admin || 0) >= 3, 'Your role doesn’t allow this.', 403);
    this.db.run('DELETE FROM invites WHERE company_id = ? AND substr(hash, 1, 12) = ?', [company, String(id)]);
  }
  async inviteInfo({ token }) { const i = await this.#invite(token, 'join'); return { email: i.email, by: i.by_name, company: this.db.get('SELECT name FROM companies WHERE id = ?', [i.company_id])?.name, has_account: !!this.db.get('SELECT 1 FROM users WHERE email = ?', [i.email]), ...(this.plans ? { cloud: true } : {}) }; }
  async #join(inv, user) {
    this.db.run('DELETE FROM invites WHERE hash = ?', [inv.hash]);
    await this.company(inv.company_id, 'run', { user: { system: true, name: inv.by_name }, op: 'members.join', args: { user_id: user.id, name: user.name, email: user.email, role_id: inv.role_id } });
    this.db.run('INSERT INTO links (user_id, company_id) VALUES (?, ?) ON CONFLICT DO NOTHING', [user.id, inv.company_id]);
  }
  async accept(user, { token }) {
    const i = await this.#invite(token, 'join');
    need(i.email === user.email, `This invitation is for ${i.email}. Sign in with that email to use it.`, 403);
    await this.room(i.company_id, i.email, false);
    await this.#join(i, user);
    return { company: i.company_id };
  }
  async resetLink(user, { company, user_id, send, origin }) {
    this.#belongs(user, company);
    const s = await this.company(company, 'run', { user, op: 'session' });
    need((s.me.perms.admin || 0) >= 3, 'Your role doesn’t allow this.', 403);
    const target = this.#user(int(user_id, 'Person')), members = await this.company(company, 'run', { user, op: 'members.list' }), m = members.find((x) => x.id === target.id) || fail('That person isn’t in this company.', 404);
    need(m.role_id !== 1 || s.me.role === 'Owner', 'Only an owner can reset another owner.', 403);
    need(this.db.get('SELECT count(*) AS n FROM links WHERE user_id = ?', [target.id]).n === 1, 'They also belong to another company, so one company alone can’t reset their password.', 403);
    const token = await this.makeReset(target.email, user.name), sent = send ? await this.#letter(user, company, { kind: 'reset', to: target.email, link: `${origin}/#/reset/${token}` }).then(() => true, () => false) : false;
    return { token, sent, email: target.email };
  }
  /** Also used by the command line on a self-hosted copy, for an owner who is locked out. */
  async makeReset(mail, by = 'The server', kind = 'reset') {
    need(this.db.get('SELECT 1 FROM users WHERE email = ?', [mail]), 'Nobody has that email.', 404);
    const token = randomToken(24);
    this.db.run("DELETE FROM invites WHERE kind IN ('reset', 'forgot') AND email = ?", [mail]);
    this.db.run("INSERT INTO invites (hash, kind, email, by_name, expires) VALUES (?, ?, ?, ?, ?)", [await sha(token), kind, mail, by, this.now() + DAY]);
    return token;
  }
  async reset({ token, password }) {
    const own = !!this.db.get("SELECT 1 FROM invites WHERE hash = ? AND kind = 'forgot'", [await sha(String(token || ''))]), i = await this.#invite(token, own ? 'forgot' : 'reset'), u = this.db.get('SELECT * FROM users WHERE email = ?', [i.email]);
    goodPassword(password, u.email);
    const pass = await hashPassword(password);
    this.db.run('DELETE FROM invites WHERE hash = ?', [i.hash]);
    this.db.run('UPDATE users SET pass = ? WHERE id = ?', [pass, u.id]);
    // A link that somebody emailed to themselves leaves two-step sign-in on: reading their mail must not be enough to get in.
    if (!own) { this.db.run('UPDATE users SET totp = NULL WHERE id = ?', [u.id]); this.db.run('DELETE FROM recovery WHERE user_id = ?', [u.id]); }
    this.db.run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
    return { email: u.email };
  }
  async createKey(user, { company, name }) {
    this.#belongs(user, company);
    need(!this.guest(user, company), 'A key would outlast the support session, so support can’t make one.', 403);
    this.live(company);
    const s = await this.company(company, 'run', { user, op: 'session' });
    need((s.me.perms.admin || 0) >= 3, 'Your role doesn’t allow making keys.', 403);
    return { token: await this.#session(user.id, 'key', str(name, 'Name', { req: true, max: 60 }), company) };
  }
}
/** What a signed-out visitor may call, and what needs a session. Keys can call none of these. */
export const PUBLIC = ['status', 'register', 'login', 'inviteInfo', 'reset', 'claim'];
export const PRIVATE = ['me', 'logout', 'logoutAll', 'sessions', 'endSession', 'profile', 'changePassword', 'twoStepStart', 'twoStepOn', 'twoStepOff', 'createCompany', 'invite', 'invites', 'uninvite', 'accept', 'resetLink', 'createKey', 'mailSetup', 'mailTest'];
