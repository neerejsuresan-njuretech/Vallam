// The web API, the same on a computer and on Cloudflare. A host passes in:
//   directory(method, ...args)     reaches the sign-in database
//   company(id, method, args)      reaches one company's books
import * as own from '../core/directory.js';
import * as service from '../core/cloud.js';
import { AppError } from '../core/util.js';

export const SECURITY = {
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; worker-src 'self'; manifest-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY', 'permissions-policy': 'camera=(), microphone=(), geolocation=()', 'cross-origin-opener-policy': 'same-origin',
};
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body ?? { ok: true }), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY, ...headers } });

async function readBytes(req, max) {
  if (+(req.headers.get('content-length') || 0) > max) throw new AppError('That is too large.', 413);
  const reader = req.body?.getReader(), parts = [];
  let size = 0;
  if (reader) for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > max) { reader.cancel(); throw new AppError('That is too large.', 413); }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.length; }
  return all;
}
async function readBody(req, max) {
  if (!(req.headers.get('content-type') || '').startsWith('application/json')) throw new AppError('Send JSON.', 415);
  const all = await readBytes(req, max);
  try { return JSON.parse(new TextDecoder().decode(all) || '{}') || {}; } catch { throw new AppError('That isn’t valid JSON.'); }
}

export async function handleApi(req, { directory, company, cloud = false, ip = '', log = console.error }) {
  const { PUBLIC, PRIVATE } = cloud ? service : own;
  const url = new URL(req.url), https = url.protocol === 'https:', cookie = https ? '__Host-erp' : 'erp';
  try {
    if (url.pathname === '/api/health') return json(url.searchParams.has('full') ? await directory('health') : { ok: true });
    if (cloud && url.pathname === '/api/plans' && req.method === 'GET') return json(await directory('plans'), 200, { 'cache-control': 'public, max-age=60' });
    if (cloud && url.pathname === '/api/razorpay' && req.method === 'POST') { // signed by Razorpay, so it is read as it came
      const b = await readBytes(req, 1e6);
      return json(await directory('razorpay', new TextDecoder().decode(b), req.headers.get('x-razorpay-signature') || ''));
    }
    if (req.method !== 'POST') throw new AppError('Not found.', 404);
    const origin = req.headers.get('origin');
    if (origin && new URL(origin).host !== url.host) throw new AppError('This request came from another site.', 403);
    const bearer = /^Bearer (erp_[0-9a-f]+)$/.exec(req.headers.get('authorization') || '')?.[1], sid = bearer || new RegExp(`(?:^|; )${cookie}=([0-9a-f]+)`).exec(req.headers.get('cookie') || '')?.[1];
    const set = (token, age) => ({ 'set-cookie': `${cookie}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${https ? '; Secure' : ''}` });
    const auth = /^\/api\/auth\/(\w+)$/.exec(url.pathname)?.[1];
    const body = await readBody(req, auth === 'createCompany' ? 60e6 : 4e6);
    if (auth && PUBLIC.includes(auth)) {
      const r = await directory(auth, { ...body, ip });
      if (!r?.token) return json(r);
      const { token, ...rest } = r;
      return json({ ok: true, ...rest }, 200, set(token, 14 * 86400));
    }
    const user = await directory('resolve', sid || '');
    if (!user?.id) throw new AppError('Sign in first.', 401);
    if (auth) {
      if (!PRIVATE.includes(auth) || bearer) throw new AppError('Not found.', 404);
      const r = await directory(auth, user, { ...body, origin: url.origin });
      return json(r, 200, auth === 'logout' ? set('', 0) : {});
    }
    if (url.pathname === '/api/op') {
      const cid = String(body.company || user.company_id || '');
      const { as, ...plan } = (await directory('checkAccess', user, cid, String(body.op || ''))) || {};
      const r = await company(cid, 'run', { user: { id: user.id, name: user.name, email: user.email, ...as, ...(plan.key ? { plan } : {}) }, op: String(body.op || ''), args: body.args || {} });
      if (body.op === 'settings.save' && body.args?.name) await directory('renamed', cid, String(body.args.name));
      return json(r);
    }
    throw new AppError('Not found.', 404);
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) log(e);
    const { message, stack, status: _s, ...extra } = e;
    return json({ error: status === 500 ? 'Something went wrong on the server. Nothing was saved.' : e.message, ...(status === 500 ? {} : Object.fromEntries(Object.entries(extra).filter(([k]) => ['confirm', 'errors', 'short', 'need_code'].includes(k)))) }, status);
  }
}
