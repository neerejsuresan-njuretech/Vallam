// Vallam on Cloudflare. Each company's books live in their own Durable Object with its own SQLite
// database, and one more object holds the sign-ins. Pages are served from the public folder.
import { DurableObject, WorkerEntrypoint } from 'cloudflare:workers';
import { handleApi } from './http.js';
import { Directory } from '../core/directory.js';
import { Cloud } from '../core/cloud.js';
import { run, friendly, openCompany, createCompany, restoreCompany } from '../core/index.js';
import { fillDemo } from '../core/demo.js';
import { emptyOutbox } from './smtp.js';
import { poster } from './post.js';
import { open } from './smtp-worker.js';

const clean = (p) => p.map((v) => (v === undefined ? null : v === true ? 1 : v === false ? 0 : v));
function adapt(ctx) {
  const sql = ctx.storage.sql;
  let depth = 0;
  return {
    all: (q, p = []) => sql.exec(q, ...clean(p)).toArray(),
    get: (q, p = []) => sql.exec(q, ...clean(p)).toArray()[0],
    run: (q, p = []) => { sql.exec(q, ...clean(p)).toArray(); },
    exec: (q) => { sql.exec(q).toArray(); },
    tx(fn) { if (depth) return fn(); depth = 1; try { return ctx.storage.transactionSync(fn); } finally { depth = 0; } },
    nest: (fn) => ctx.storage.transactionSync(fn),
  };
}
// An error loses its extra fields on the way between objects, so results travel in an envelope.
const wrap = async (fn) => {
  try { return { ok: (await fn()) ?? null }; } catch (raw) {
    const e = friendly(raw) || raw;
    if (!e.status) console.error(e);
    const { stack, ...extra } = e;
    return { fail: { ...extra, message: e.message, status: e.status || 500 } };
  }
};
const unwrap = (r) => { if (r.fail) throw Object.assign(new Error(r.fail.message), r.fail); return r.ok; };
const reach = (env) => async (id, method, args) => {
  if (!/^[0-9a-f]{24}$/.test(id)) throw Object.assign(new Error('That company doesn’t exist.'), { status: 404 });
  return unwrap(await env.COMPANY.get(env.COMPANY.idFromName(id)).call(method, args));
};

export class CompanyBooks extends DurableObject {
  #db;
  get db() { return (this.#db ??= openCompany(adapt(this.ctx))); }
  #system = { system: true, name: 'Vallam' };
  call(method, a = {}) {
    return wrap(async () => {
      if (method === 'erase') { this.#db = null; await this.ctx.storage.deleteAlarm(); await this.ctx.storage.deleteAll(); return; }
      if (method !== 'create') { const r = run(this.db, a.user, a.op, a.args); if (/^(mail|bulk|settings)\./.test(a.op)) await this.#plan(); return r; }
      if (a.backup) restoreCompany(this.db, a.backup, a.owner);
      else { createCompany(this.db, a); if (a.demo) fillDemo(this.db, a.owner); }
    });
  }
  /** Wakes this company up when an email is due, or tomorrow morning when reminders are on. */
  async #plan() {
    const d = run(this.db, this.#system, 'mail.due', {}), times = [d.at && Math.max(Date.now() + 500, Date.parse(d.at)), d.remind && Math.ceil((Date.now() - 4.5 * 36e5 + 1) / 864e5) * 864e5 + 4.5 * 36e5].filter(Boolean);
    if (!times.length) return;
    const at = Math.min(...times), set = await this.ctx.storage.getAlarm();
    if (set === null || at < set) await this.ctx.storage.setAlarm(at); // one that is already coming sooner stays, or busy screens would keep pushing it back
  }
  async alarm() {
    try {
      if (run(this.db, this.#system, 'mail.due', {}).remind) run(this.db, this.#system, 'mail.daily', {});
      const signIn = this.env.SIGNIN.get(this.env.SIGNIN.idFromName('main'));
      await emptyOutbox({ company: async (_, a) => run(this.db, a.user, a.op, a.args), unseal: async (x) => unwrap(await signIn.call('unseal', [x])), open });
    } catch (e) { console.error('Email:', e.message); }
    await this.#plan();
  }
}
export class SignIn extends DurableObject {
  #dir;
  get dir() {
    const e = this.env, base = { setup: e.SETUP, company: reach(e) };
    return (this.#dir ??= e.OPERATOR ? new Cloud(adapt(this.ctx), { ...base, operator: e.OPERATOR, site: e.SITE, razorpay: e.RAZORPAY_WEBHOOK_SECRET, passed: !!e.RAZORPAY_VIA, post: poster(open, e), later: (p) => this.ctx.waitUntil(p) }) : new Directory(adapt(this.ctx), { ...base, signup: e.SIGNUP || 'first' }));
  }
  async call(method, args) {
    const r = await wrap(() => this.dir[method](...args));
    if (this.env.OPERATOR && !this.#woken) { this.#woken = true; if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + 36e5); }
    return r;
  }
  #woken = false;
  /** Every six hours: tells owners whose plan is about to end. */
  async alarm() {
    try { await this.dir.daily?.(); } catch (e) { console.error('Plans:', e.message); }
    if (this.env.OPERATOR) await this.ctx.storage.setAlarm(Date.now() + 6 * 36e5);
  }
}

/** For the group's Worker that hears from Razorpay: it checks the signature, then hands Vallam's payments over here. Only a binding on the same Cloudflare account can reach this. */
export class Payments extends WorkerEntrypoint {
  async told(event) { return unwrap(await this.env.SIGNIN.get(this.env.SIGNIN.idFromName('main')).call('told', [event])); }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const directory = async (m, ...args) => unwrap(await env.SIGNIN.get(env.SIGNIN.idFromName('main')).call(m, args));
    return handleApi(req, { directory, company: reach(env), cloud: !!env.OPERATOR, ip: req.headers.get('cf-connecting-ip') || '' });
  },
};
