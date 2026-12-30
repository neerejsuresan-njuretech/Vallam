// The web server: signing in, who can reach what, and the things people try that they shouldn't.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../src/server/node.js';
import { totp, sha, Directory } from '../src/core/directory.js';
import { openDb } from '../src/server/node-db.js';

const data = mkdtempSync(join(tmpdir(), 'erp-test-'));
// ERP_URL runs the same tests against an empty copy that is already up, such as "wrangler dev".
const mine = process.env.ERP_URL ? null : await serve({ data, port: 0, signup: 'first' }), base = process.env.ERP_URL || `http://127.0.0.1:${mine.port}`;
test.after(() => { mine?.server.close(); mine?.server.closeAllConnections(); mine?.host.close(); rmSync(data, { recursive: true, force: true }); });

function person() {
  let cookie = '';
  const post = async (path, body = {}, headers = {}) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) }), set = r.headers.get('set-cookie');
    if (set) { cookie = set.split(';')[0]; }
    return { status: r.status, body: await r.json(), set };
  };
  return { post, auth: (m, b) => post(`/api/auth/${m}`, b), op: (company, op, args) => post('/api/op', { company, op, args }), get cookie() { return cookie; }, set cookie(v) { cookie = v; } };
}
const own = person(), pass = 'tall green coconut';
let cid, other;

test('the first person can sign up, and after that it is by invitation', async () => {
  assert.deepEqual((await own.auth('status')).body, { signup: true, empty: true });
  assert.equal((await own.auth('register', { email: 'asha@example.com', name: 'Asha', password: 'short' })).status, 400);
  assert.equal((await own.auth('register', { email: 'asha@example.com', name: 'Asha', password: 'password123' })).status, 400);
  const r = await own.auth('register', { email: 'Asha@Example.com ', name: 'Asha', password: pass });
  assert.equal(r.status, 200); assert.equal(r.body.token, undefined, 'the session never shows in the page');
  assert.match(r.set, /HttpOnly; SameSite=Strict/);
  assert.equal((await person().auth('register', { email: 'x@example.com', name: 'X', password: pass })).status, 403);
  cid = (await own.auth('createCompany', { company: { name: 'One' } })).body.id;
  other = (await own.auth('createCompany', { company: { name: 'Two' } })).body.id;
  assert.equal((await own.auth('me')).body.companies.length, 2);
});
test('nothing works without signing in', async () => {
  const p = person();
  assert.equal((await p.op(cid, 'session')).status, 401); assert.equal((await p.auth('me')).status, 401); assert.equal((await p.auth('sessions')).status, 401);
  p.cookie = 'erp=' + 'a'.repeat(64); assert.equal((await p.op(cid, 'session')).status, 401);
  assert.equal((await p.auth('resolve', { token: 'x' })).status, 401); assert.equal((await own.auth('constructor')).status, 404); assert.equal((await own.auth('makeReset', { mail: 'asha@example.com' })).status, 404, 'inner methods are not on the web');
});
test('invitations, roles and one company not seeing another', async () => {
  const roles = (await own.op(cid, 'roles.list')).body, sales = roles.find((r) => r.name === 'Sales').id;
  const inv = (await own.auth('invite', { company: cid, email: 'biju@example.com', role_id: sales })).body, b = person();
  assert.equal((await b.auth('inviteInfo', { token: inv.token })).body.company, 'One');
  assert.equal((await b.auth('register', { invite: inv.token, email: 'someone@else.com', name: 'Biju', password: 'quiet river stones' })).status, 200);
  const me = (await b.auth('me')).body; assert.equal(me.user.email, 'biju@example.com', 'the invitation decides the email'); assert.equal(me.can_create, false);
  assert.equal((await b.auth('inviteInfo', { token: inv.token })).status, 410);
  assert.equal((await b.op(cid, 'session')).body.me.role, 'Sales');
  assert.equal((await b.op(other, 'session')).status, 403); assert.equal((await b.op('x', 'session')).status, 403); assert.equal((await b.op('../directory', 'session')).status, 403);
  for (const [op, args] of [['report.profit', {}], ['settings.save', { name: 'Mine' }], ['members.save', { id: me.user.id, role_id: 1 }], ['backup.export', {}], ['payroll.list', {}], ['journals.post', {}], ['members.join', {}]]) assert.equal((await b.op(cid, op, args)).status, 403, op);
  assert.equal((await b.auth('invite', { company: cid, email: 'c@example.com', role_id: 1 })).status, 403); assert.equal((await b.auth('createKey', { company: cid, name: 'k' })).status, 403); assert.equal((await b.auth('resetLink', { company: cid, user_id: 1 })).status, 403); assert.equal((await b.auth('createCompany', { company: { name: 'Mine' } })).status, 403);
  assert.equal((await b.op(cid, 'parties.save', { name: 'A buyer', is_customer: 1, state: '32' })).status, 200);
  const sup = (await own.op(cid, 'parties.save', { name: 'A seller', is_supplier: 1, state: '32' })).body.id; assert.equal((await b.op(cid, 'parties.get', { id: sup })).body.payable, null, 'sales staff don’t see what suppliers are owed');
  await own.op(cid, 'members.save', { id: me.user.id, active: false }); assert.equal((await b.op(cid, 'session')).status, 403, 'access ends at once');
  await own.op(cid, 'members.save', { id: me.user.id, active: true, role_id: sales });
  // an admin who isn't an owner can't make owners or take one over
  const adm = (await own.op(cid, 'roles.save', { name: 'Admin', perms: { admin: 3 } })).body.id; await own.op(cid, 'members.save', { id: me.user.id, role_id: adm });
  assert.equal((await b.auth('invite', { company: cid, email: 'c@example.com', role_id: 1 })).status, 403); assert.equal((await b.op(cid, 'members.save', { id: me.user.id, role_id: 1 })).status, 403); assert.equal((await b.auth('resetLink', { company: cid, user_id: 1 })).status, 403); assert.equal((await b.op(cid, 'members.save', { id: 1, role_id: sales })).status, 403);
  assert.equal((await own.op(cid, 'members.save', { id: 1, role_id: sales })).status, 400, 'the last owner stays');
});
test('requests from other sites, wrong types and oversized bodies are refused', async () => {
  assert.equal((await own.post('/api/op', { company: cid, op: 'session' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await own.post('/api/op', { company: cid, op: 'session' }, { origin: base })).status, 200);
  assert.equal((await own.post('/api/op', 'company=1', { 'content-type': 'application/x-www-form-urlencoded' })).status, 415); assert.equal((await own.post('/api/op', '{bad')).status, 400);
  assert.equal((await own.post('/api/op', JSON.stringify({ company: cid, op: 'session', args: { x: 'y'.repeat(5e6) } }))).status, 413);
  assert.equal((await fetch(`${base}/api/op`)).status, 404); assert.equal((await own.op(cid, 'no.such')).status, 404); assert.equal((await own.op(cid, 'items.save', [])).status, 400);
  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2f..%2fpackage.json', '/js/../../src/core/engine.js', '/.git/config']) assert.equal((await fetch(base + p)).status, 404, p);
  const full = await (await fetch(`${base}/api/health?full`)).json(); assert.equal(full.ok, true); assert.equal((await person().auth('health')).status, 401, 'only as a page of its own');
  const r = await fetch(base + '/'); assert.match(r.headers.get('content-security-policy'), /script-src 'self'/); assert.equal(r.headers.get('x-frame-options'), 'DENY');
});
test('text from people stays text', async () => {
  const evil = `<img src=x onerror=alert(1)>'"; DROP TABLE items; --`, r = await own.op(cid, 'parties.save', { name: evil, is_customer: 1, state: '32' });
  assert.equal((await own.op(cid, 'parties.get', { id: r.body.id })).body.name, evil); assert.equal((await own.op(cid, 'parties.list', { q: `' OR 1=1 --` })).body.length, 0); assert.equal((await own.op(cid, 'items.list')).status, 200);
});
test('two-step sign-in, recovery codes and changing a password', async () => {
  const s = (await own.auth('twoStepStart')).body, step = () => Math.floor(Date.now() / 30e3), code = await totp(s.secret, step());
  assert.equal((await own.auth('twoStepOn', { secret: s.secret, code: '000000', password: pass })).status, 400); assert.equal((await own.auth('twoStepOn', { secret: s.secret, code, password: 'wrong wrong wrong' })).status, 403);
  const on = (await own.auth('twoStepOn', { secret: s.secret, code, password: pass })).body; assert.equal(on.codes.length, 8);
  const p = person(); assert.deepEqual((await p.auth('login', { email: 'asha@example.com', password: pass })).body, { need_code: true }); assert.equal((await p.auth('me')).status, 401);
  assert.equal((await p.auth('login', { email: 'asha@example.com', password: pass, code })).status, 401, 'a code works once');
  assert.equal((await p.auth('login', { email: 'asha@example.com', password: pass, code: on.codes[0] })).status, 200); assert.equal((await p.auth('me')).status, 200);
  assert.equal((await person().auth('login', { email: 'asha@example.com', password: pass, code: on.codes[0] })).status, 401, 'so does a recovery code');
  assert.equal((await own.auth('changePassword', { current: pass, password: 'brown paper kites' })).status, 200); assert.equal((await p.auth('me')).status, 401, 'other devices are signed out'); assert.equal((await own.auth('me')).status, 200);
  assert.equal((await own.auth('twoStepOff', { password: 'brown paper kites' })).status, 200);
});
test('password links', async () => {
  const id = (await own.op(cid, 'members.list')).body.find((m) => m.email === 'biju@example.com').id, l = (await own.auth('resetLink', { company: cid, user_id: id })).body, p = person();
  assert.equal((await p.auth('reset', { token: l.token, password: 'tiny' })).status, 400); assert.equal((await p.auth('reset', { token: l.token, password: 'seven yellow kites' })).status, 200); assert.equal((await p.auth('reset', { token: l.token, password: 'seven yellow kites' })).status, 410);
  assert.equal((await p.auth('login', { email: 'biju@example.com', password: 'quiet river stones' })).status, 401); assert.equal((await p.auth('login', { email: 'biju@example.com', password: 'seven yellow kites' })).status, 200);
});
test('a key opens one company and nothing else', async () => {
  const k = (await own.auth('createKey', { company: cid, name: 'Shop' })).body.token, call = async (path, body) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify(body) })).status;
  assert.equal(await call('/api/op', { op: 'items.list' }), 200); assert.equal(await call('/api/op', { company: other, op: 'items.list' }), 403); assert.equal(await call('/api/auth/me', {}), 404); assert.equal(await call('/api/auth/createKey', { company: cid, name: 'x' }), 404);
  const s = (await own.auth('sessions')).body.find((x) => x.kind === 'key'); await own.auth('endSession', { id: s.id }); assert.equal(await call('/api/op', { op: 'items.list' }), 401);
});
test('a backup opens as a new company with the same books, and a bad file changes nothing', async () => {
  await own.op(cid, 'accounts.opening', { date: '2026-04-01', lines: [{ account_id: 2, debit: 500000 }] });
  const b = (await own.op(cid, 'backup.export')).body, n = (await own.auth('createCompany', { backup: b })).body.id;
  assert.deepEqual((await own.op(n, 'report.trial')).body.debit, (await own.op(cid, 'report.trial')).body.debit); assert.equal((await own.op(n, 'books.check')).body.ok, true); assert.equal((await own.op(n, 'members.list')).body.length, 1, 'people are not brought over');
  const had = (await own.auth('me')).body.companies.length; assert.notEqual((await own.auth('createCompany', { backup: { app: 'x' } })).status, 200); assert.equal((await own.auth('me')).body.companies.length, had);
});
test('the sample company opens and its books agree', async () => {
  const n = (await own.auth('createCompany', { company: { name: 'Sample' }, demo: true })).body.id, c = (await own.op(n, 'books.check')).body;
  assert.equal(c.ok, true, JSON.stringify(c.checks.filter((x) => !x.ok))); assert.equal((await own.op(n, 'session')).body.cfg.demo, true);
});
test('guessing passwords is stopped', async () => {
  const p = person(); let last;
  for (let i = 0; i < 9; i++) last = await p.auth('login', { email: 'asha@example.com', password: 'guess number ' + i });
  assert.equal(last.status, 429); assert.equal((await p.auth('login', { email: 'asha@example.com', password: 'brown paper kites' })).status, 429); assert.equal((await own.auth('me')).status, 200, 'people already signed in carry on');
});
test('the same request sent twice counts once', async () => {
  const a = { name: 'Twice', is_customer: 1, state: '32', rid: 'r1' }, [x, y] = await Promise.all([own.op(cid, 'parties.save', a), own.op(cid, 'parties.save', a)]);
  assert.equal(x.body.id, y.body.id); assert.equal((await own.op(cid, 'parties.list', { q: 'Twice' })).body.length, 1);
});
test('data is on disk', { skip: !mine }, () => { assert.equal(readdirSync(join(data, 'companies')).filter((f) => f.endsWith('.db')).length, 4, 'a backup that failed leaves nothing behind'); assert.ok(readdirSync(join(data, 'companies')).filter((f) => f.endsWith('.db')).every((f) => statSync(join(data, 'companies', f)).size > 0)); });
test('doing many at once, PDFs, tax files and the outbox, over the web', async () => {
  const mk = async (o, a) => { const r = await own.op(cid, o, a); assert.equal(r.status, 200, `${o}: ${r.body.error}`); return r.body; };
  const day = new Date().toISOString().slice(0, 10), buyer = (await mk('parties.save', { name: 'Bulk buyer', is_customer: 1, state: '32', email: 'buyer@example.com' })).id, thing = (await mk('items.save', { name: 'Bulk thing', kind: 'service', hsn: '9987', gst: 1800, sale_price: 50000 })).id, goods = (await mk('items.save', { name: 'None in stock', hsn: '9403', gst: 1800, sale_price: 50000 })).id;
  const draft = async (item_id) => (await mk('sales.save', { type: 'inv', party_id: buyer, date: day, lines: [{ item_id, qty: 1000, rate: 50000 }] })).id, ids = [await draft(thing), await draft(goods), await draft(thing)];
  const r = (await mk('bulk.run', { op: 'sales.post', rows: ids.map((id) => ({ id })), rid: 'many-1' })).results; assert.deepEqual(r.map((x) => !!x.error), [false, true, false]);
  assert.equal((await mk('sales.get', { id: ids[1] })).status, 'draft'); assert.equal((await mk('books.check')).ok, true);
  const pdf = await mk('paper.docs', { ids: [ids[0], ids[2]] }); assert.equal(Buffer.from(pdf.pdf, 'base64').subarray(0, 5).toString(), '%PDF-');
  assert.ok((await mk('returns.get', { kind: 'gstr1', period: day.slice(0, 7) })).json); assert.equal((await own.auth('mailTest', { company: cid })).status, 409);
  await mk('session'); assert.equal((await own.auth('mailSetup', { company: cid, host: 'mail.invalid', port: 587, user: 'a@example.com', from: 'a@example.com', name: 'One', password: 'x y z' })).status, 200);
  const m = await mk('mail.document', { id: ids[0], to: 'buyer@example.com' }); let l; for (let i = 0; i < 80; i++) { l = (await mk('mail.list')).rows.find((x) => x.id === m.id); if (l.error) break; await new Promise((ok) => setTimeout(ok, 100)); }
  assert.match(l.error, /can’t be found|doesn’t answer|connect|network|private/i); assert.ok(l.tries >= 1); assert.doesNotMatch(JSON.stringify(await mk('mail.setup')), /x y z/);
  await own.auth('mailSetup', { company: cid, off: 1 });
});

test('with a set-up code, only whoever holds it can be the first person, and each code works once', async () => {
  const db = openDb(':memory:'), code = 'a1b2c3d4e5f6a7b8c9d0a1b2c3d4e5f6', who = { email: 'asha@example.com', name: 'Asha', password: pass, ip: '1' };
  let d = new Directory(db, { setup: await sha(code) });
  assert.deepEqual(d.status(), { signup: true, empty: true, setup: true });
  await assert.rejects(d.register(who), /set-up code/); await assert.rejects(d.register({ ...who, setup: 'nope' }), /set-up code/); await assert.rejects(d.claim({ code: '', ip: '1' }), /set-up code/);
  assert.deepEqual(await d.claim({ code: ` ${code} `, ip: '1' }), { first: true });
  const race = await Promise.allSettled([d.register({ ...who, setup: code }), d.register({ ...who, email: 'biju@example.com', setup: code })]);
  assert.deepEqual(race.map((r) => r.status).sort(), ['fulfilled', 'rejected'], 'two at once make one owner');
  assert.deepEqual(d.status(), { signup: false, empty: false }); await assert.rejects(d.claim({ code, ip: '1' }), /has been used/); await assert.rejects(d.register({ ...who, email: 'c@example.com', setup: code }), /invitation/);
  // locked out: a new code put in the settings lets the owner choose a new password, once
  const next = 'ffffeeeeddddccccbbbbaaaa99998888', mail = db.get('SELECT email FROM users').email; d = new Directory(db, { setup: await sha(next) });
  await assert.rejects(d.claim({ code, ip: '2' }), /isn’t right/);
  const { reset } = await d.claim({ code: next, ip: '2' }); await d.reset({ token: reset, password: 'another long pass' }); assert.ok((await d.login({ email: mail, password: 'another long pass' })).token);
  await assert.rejects(d.claim({ code: next, ip: '2' }), /has been used/);
  for (let i = 0; i < 10; i++) await assert.rejects(d.claim({ code: 'x', ip: '3' })); await assert.rejects(d.claim({ code: next, ip: '3' }), /Too many/);
  d = new Directory(openDb(':memory:'), {}); await assert.rejects(d.claim({ code: '', ip: '1' }), /isn’t right/); assert.ok((await d.register(who)).token, 'without a code set, nothing changes');
});
