#!/usr/bin/env node
// Runs Vallam on one computer: node src/server/node.js
// Settings come from the environment: PORT, HOST, DATA (folder for the databases), SIGNUP (first, open or closed), SETUP (the SHA-256 of a set-up code), TRUST_PROXY (1 when behind a proxy that sets x-forwarded-*).
import { createServer } from 'node:http';
import { readFile, stat, mkdir, readdir, rm, writeFile, rename } from 'node:fs/promises';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, extname, normalize, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { openDb } from './node-db.js';
import { handleApi, SECURITY } from './http.js';
import { Directory } from '../core/directory.js';
import { Cloud } from '../core/cloud.js';
import { run, friendly, openCompany, createCompany, restoreCompany, AppError } from '../core/index.js';
import { fillDemo } from '../core/demo.js';
import { emptyOutbox } from './smtp.js';
import { poster } from './post.js';
import { opener } from './smtp-node.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..'), PUBLIC = join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };

export function makeHost({ data, signup = 'first', setup, mailCa, cloud }) {
  mkdirSync(join(data, 'companies'), { recursive: true });
  const open = new Map(), waiting = new Set(), file = (id) => join(data, 'companies', `${id}.db`);
  const db = (id, create) => {
    if (!/^[0-9a-f]{24}$/.test(id)) throw new AppError('That company doesn’t exist.', 404);
    if (!open.has(id)) {
      if (!create && !existsSync(file(id))) throw new AppError('That company doesn’t exist.', 404);
      open.set(id, openCompany(openDb(file(id))));
    }
    return open.get(id);
  };
  const company = async (id, method, a = {}) => {
    try {
      if (method === 'erase') { open.get(id)?.close(); open.delete(id); for (const x of ['', '-wal', '-shm']) rmSync(file(id) + x, { force: true }); return { ok: true }; }
      if (method === 'create') {
        const d = db(id, true);
        try {
          if (a.backup) restoreCompany(d, a.backup, a.owner);
          else { createCompany(d, a); if (a.demo) fillDemo(d, a.owner); }
        } catch (e) { d.close(); open.delete(id); for (const x of ['', '-wal', '-shm']) rmSync(file(id) + x, { force: true }); throw e; }
        return { ok: true };
      }
      const r = run(db(id), a.user, a.op, a.args);
      if (/^(mail|bulk)\./.test(a.op)) waiting.add(id);
      return r;
    } catch (e) { throw friendly(e) || e; }
  };
  const dirDb = openDb(join(data, 'directory.db')), directory = cloud ? new Cloud(dirDb, { setup, company, ...cloud }) : new Directory(dirDb, { signup, setup, company });
  
  // Email goes out from here: at once for a company that has just written some, and every minute for the rest.
  const local = process.env.MAIL_ALLOW_LOCAL === '1', post = { going: false };
  const outbox = async (all) => {
    if (post.going) return; post.going = true;
    try {
      const list = all ? [...open.keys()] : [...waiting]; waiting.clear();
      for (const id of list) if (run(db(id), { system: true, name: 'Vallam' }, 'mail.due', {}).at) await emptyOutbox({ company: (m, a) => company(id, m, a), unseal: (x) => directory.unseal(x), open: opener({ local, ca: mailCa }), local });
    } catch (e) { console.error('Email:', e.message); } finally { post.going = false; }
  };
  const remind = () => { for (const [id, d] of open) try { const me = { system: true, name: 'Vallam' }; if (run(d, me, 'mail.due', {}).remind) { run(d, me, 'mail.daily', {}); waiting.add(id); } } catch (e) { console.error('Reminders:', e.message); } };
  return { company, directory, outbox, remind, waiting, call: async (m, ...a) => directory[m](...a), dbs: () => [['directory', dirDb], ...[...open].map(([k, v]) => [k, v])], close() { for (const d of open.values()) d.close(); dirDb.close(); }, openAll: async () => { for (const f of await readdir(join(data, 'companies'))) if (f.endsWith('.db')) db(f.slice(0, -3)); } };
}

/** A dated copy of every database each day, the last 14 kept. */
async function backup(host, data) {
  const day = new Date().toISOString().slice(0, 10), root = join(data, 'backups'), dir = join(root, day);
  if (existsSync(dir)) return;
  await host.openAll();
  await mkdir(dir + '.part', { recursive: true });
  for (const [name, d] of host.dbs()) { const f = join(dir + '.part', `${name}.db`); await rm(f, { force: true }); d.backupTo(f); }
  await rename(dir + '.part', dir);
  for (const old of (await readdir(root)).filter((x) => /^\d{4}-\d\d-\d\d$/.test(x)).sort().slice(0, -14)) await rm(join(root, old), { recursive: true });
}

// The sample at /try runs its database inside the page, which needs one more permission.
const TRY = { ...SECURITY, 'content-security-policy': SECURITY['content-security-policy'].replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'") };
async function asset(path, req, cloud) {
  let p = normalize(path === '/' ? (cloud ? '/index.html' : '/app.html') : decodeURIComponent(path));
  if (p.endsWith('/')) p += 'index.html'; else if (!extname(p) && existsSync(join(PUBLIC, `${p}.html`)) && !p.includes('..')) p += '.html';
  const f = join(PUBLIC, p);
  if (!f.startsWith(PUBLIC + '/') || p.includes('\0')) return new Response('Not found', { status: 404 });
  const s = await stat(f).catch(() => null);
  if (!s?.isFile()) return new Response('Not found', { status: 404, headers: SECURITY });
  const tag = `"${s.size.toString(36)}-${Math.floor(s.mtimeMs).toString(36)}"`, h = { ...(p.startsWith('/try/') ? TRY : SECURITY), etag: tag, 'content-type': MIME[extname(f)] || 'application/octet-stream', 'cache-control': 'no-cache' };
  if (req.headers.get('if-none-match') === tag) return new Response(null, { status: 304, headers: h });
  let body = await readFile(f);
  if (/\.(js|css|html|svg)$/.test(f) && /gzip/.test(req.headers.get('accept-encoding') || '')) { body = gzipSync(body); h['content-encoding'] = 'gzip'; }
  return new Response(req.method === 'HEAD' ? null : body, { headers: h });
}

export function serve({ data, port = 8080, hostName = '127.0.0.1', signup, setup, trustProxy = false, mailCa, cloud }) {
  const host = makeHost({ data, signup, setup, mailCa, cloud });
  const soon = setInterval(() => { if (host.waiting.size) host.outbox(); }, 1000), often = setInterval(() => host.outbox(true), 60e3);
  soon.unref(); often.unref();
  const server = createServer(async (q, s) => {
    try {
      const proto = trustProxy && q.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http', at = `${proto}://${q.headers.host || 'localhost'}${q.url}`, hasBody = !['GET', 'HEAD'].includes(q.method);
      const req = new Request(at, { method: q.method, headers: Object.entries(q.headers).flatMap(([k, v]) => [].concat(v).map((x) => [k, x])), ...(hasBody ? { body: q, duplex: 'half' } : {}) });
      const ip = (trustProxy && String(q.headers['x-forwarded-for'] || '').split(',').pop().trim()) || q.socket.remoteAddress || '', path = new URL(at).pathname;
      const r = path.startsWith('/api/') ? await handleApi(req, { directory: host.call, company: host.company, cloud: !!cloud, ip }) : ['GET', 'HEAD'].includes(q.method) ? await asset(path, req, !!cloud) : new Response('Not found', { status: 404 });
      s.writeHead(r.status, Object.fromEntries(r.headers));
      s.end(r.body ? Buffer.from(await r.arrayBuffer()) : undefined);
      if (hasBody && !q.readableEnded) q.resume();
    } catch (e) { console.error(e); if (!s.headersSent) s.writeHead(400); s.end(); }
  });
  server.requestTimeout = 60e3;
  server.on('close', () => { clearInterval(soon); clearInterval(often); });
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, hostName, () => ok({ server, host, port: server.address().port })); });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077); // the data folder is for this account only
  const data = resolve(process.env.DATA || join(ROOT, 'data')), [cmd, arg] = process.argv.slice(2);
  if (cmd === 'reset-password') {
    const h = makeHost({ data }), t = await h.directory.makeReset(String(arg || '').toLowerCase());
    console.log(`Open this address on Vallam within a day to set a new password:\n  /#/reset/${t}`);
    h.close();
  } else {
    const hostName = process.env.HOST || '127.0.0.1', { host, port, server } = await serve({ data, hostName, port: +(process.env.PORT ?? 8080), signup: process.env.SIGNUP || 'first', setup: process.env.SETUP, trustProxy: process.env.TRUST_PROXY === '1', cloud: process.env.OPERATOR ? { operator: process.env.OPERATOR, site: process.env.SITE || `http://localhost:${process.env.PORT ?? 8080}`, razorpay: process.env.RAZORPAY_WEBHOOK_SECRET, post: poster(opener(), process.env) } : undefined });
    console.log(`Vallam is running. Open http://${hostName === '0.0.0.0' ? 'localhost' : hostName}:${port}\nData is kept in ${data}`);
    const daily = () => backup(host, data).catch((e) => console.error('Daily copy failed:', e.message)).then(() => host.openAll());
    daily();
    setInterval(daily, 3600e3).unref();
    // Payment reminders go out in the morning, and once a day each at most.
    setInterval(async () => { await host.openAll().catch(() => {}); host.remind(); await host.directory.daily?.(); }, 1800e3).unref();
    for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => { host.close(); process.exit(0); }) && server.closeIdleConnections());
  }
}
