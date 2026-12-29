// How the screens reach the ERP: over the web, or, in the trial copy, a small ERP inside the page itself.
const local = globalThis.NJURE_LOCAL;
async function post(path, body) {
  let r;
  try { r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}), credentials: 'same-origin' }); } catch { throw Object.assign(new Error('Can’t reach the ERP. Check your connection. If you were saving, it is safe to try again.'), { status: 0 }); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(d.error || 'Something went wrong.'), d, { status: r.status });
  return d;
}
export const api = {
  local: !!local,
  auth: local ? local.auth : (method, body) => post(`/api/auth/${method}`, body),
  op: local ? local.op : (company, op, args) => post('/api/op', { company, op, args }),
};
