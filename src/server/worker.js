// The ERP on Cloudflare. Each company's books live in their own Durable Object with its own SQLite
// database, and one more object holds the sign-ins. Pages are served from the public folder.
import { DurableObject } from 'cloudflare:workers';
import { handleApi } from './http.js';
import { Directory } from '../core/directory.js';
import { run, friendly, openCompany, createCompany, restoreCompany } from '../core/index.js';
import { fillDemo } from '../core/demo.js';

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
  };
}
// An error loses its extra fields on the way between objects, so results travel in an envelope.
const wrap = async (fn) => {
  try { return { ok: (await fn()) ?? { ok: true } }; } catch (raw) {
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
  call(method, a = {}) {
    return wrap(() => {
      if (method !== 'create') return run(this.db, a.user, a.op, a.args);
      if (a.backup) restoreCompany(this.db, a.backup, a.owner);
      else { createCompany(this.db, a); if (a.demo) fillDemo(this.db, a.owner); }
    });
  }
}
export class SignIn extends DurableObject {
  #dir;
  get dir() { return (this.#dir ??= new Directory(adapt(this.ctx), { signup: this.env.SIGNUP || 'first', company: reach(this.env) })); }
  call(method, args) { return wrap(() => this.dir[method](...args)); }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    const directory = async (m, ...args) => unwrap(await env.SIGNIN.get(env.SIGNIN.idFromName('main')).call(m, args));
    return handleApi(req, { directory, company: reach(env), ip: req.headers.get('cf-connecting-ip') || '' });
  },
};
