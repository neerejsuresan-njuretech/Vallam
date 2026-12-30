// Email: from a saved invoice to a letter at a (pretend) mail server, and what happens when that server misbehaves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { smtpd } from './mailbox.mjs';
import { company, NOW, R, Q, throws } from './helpers.mjs';
import { run } from '../src/core/index.js';
import { emptyOutbox, sendMail, word, compose } from '../src/server/smtp.js';
import { opener, inside } from '../src/server/smtp-node.js';
import { serve } from '../src/server/node.js';

const dir = mkdtempSync(join(tmpdir(), 'erp-mail-'));
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
const key = readFileSync(join(dir, 'k.pem')), cert = readFileSync(join(dir, 'c.pem')), servers = [];
let count = 0;
const box = async (o = {}) => { const d = join(dir, `box${++count}`), s = smtpd({ port: 0, dir: d, key, cert, ...o }); servers.push(s); await new Promise((ok) => (s.listening ? ok() : s.once('listening', ok))); return { get port() { return s.address().port; }, log: s.log, read: () => readdirSync(d).sort((a, b) => parseInt(a.slice(1)) - parseInt(b.slice(1))).map((f) => readFileSync(join(d, f), 'latin1')) }; };
test.after(() => { servers.forEach((s) => s.close()); rmSync(dir, { recursive: true, force: true }); });

const parts = (m) => { const out = []; for (const x of m.split(/--[ab][0-9a-f]{24}(?:--)?\r\n/).slice(1)) { const i = x.indexOf('\r\n\r\n'); if (i > 0 && !/multipart/.test(x.slice(0, i))) out.push({ head: x.slice(0, i), body: Buffer.from(x.slice(i + 4), 'base64') }); } return out; };
/** A company with its mail account at the pretend server. */
function shop(port, settings) {
  const c = company({ name: 'Kayal Stores', ...settings }), sys = (op, a, at) => run(c.db, { system: true, name: 'Vallam' }, op, a, at || NOW);
  sys('mail.setup_save', { host: 'localhost', port: 587, user: 'me@shop.test', from: 'me@shop.test', name: 'Kayal Stores', pass: 'x', local: true });
  c.db.run("UPDATE private SET value = json_set(value, '$.port', ?) WHERE key = 'mail'", [port]);
  let at = NOW;
  return { ...c, sys, on: (t) => { at = t; }, empty: (o = {}) => emptyOutbox({ company: async (_, { user, op, args }) => run(c.db, user, op, args, at), unseal: async () => 's3cret pass', open: opener({ local: true, ca: cert }), ...o }) };
}
const invoice = (c, o = {}) => { const id = c.go('sales.save', { type: 'inv', party_id: c.customer({ email: 'buyer@example.com', name: 'Ranjan & Sons' }), date: '2026-06-10', lines: [{ item_id: c.item({ is_stock: 0, kind: 'service' }), qty: Q, rate: 100 * R, gst: 1800 }], ...o }).id; c.go('sales.post', { id }); return id; };

test('an invoice goes out with its PDF, over a connection that turns secure', async () => {
  const b = await box(), c = shop(b.port), id = invoice(c), d = c.go('mail.draft', { kind: 'inv', id });
  assert.equal(d.to, 'buyer@example.com'); assert.match(d.subject, /INV\//); assert.match(d.body, /118\.00/);
  c.go('mail.document', { id, to: 'buyer@example.com, second@example.com', subject: 'നിങ്ങളുടെ invoice, with thanks — Kayal Stores', body: d.body + '\n.a line that starts with a dot\nതീർന്നു' });
  assert.equal(c.go('mail.list').rows[0].status, 'queued');
  assert.equal(await c.empty(), 1);
  const [m] = b.read(), [text, html, pdf] = parts(m);
  assert.ok(b.log.includes('C STARTTLS')); assert.ok(b.log.indexOf('C STARTTLS') < b.log.findIndex((x) => /^C AUTH/.test(x)), 'no password before the connection is secure');
  assert.deepEqual(b.log.filter((x) => /RCPT/.test(x)), ['C RCPT TO:<buyer@example.com>', 'C RCPT TO:<second@example.com>']);
  assert.match(m, /^From: "Kayal Stores" <me@shop\.test>\r\n/); assert.ok(m.split('\r\n').every((l) => l.length < 200 && /^[\x00-\x7f]*$/.test(l)));
  const subject = /Subject: ((?:.|\r\n )*)\r\n/.exec(m)[1].split(/\r\n /).map((x) => Buffer.from(/\?B\?(.*)\?=/.exec(x)[1], 'base64').toString()).join(''); assert.equal(subject, 'നിങ്ങളുടെ invoice, with thanks — Kayal Stores');
  assert.match(text.body.toString(), /\n\.a line that starts with a dot\r?\nതീർന്നു/); assert.match(html.body.toString(), /Ranjan &amp; Sons|തീർന്നു/);
  assert.match(pdf.head, /application\/pdf; name="INV-.*\.pdf"/); assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-'); assert.match(pdf.body.subarray(-8).toString(), /%%EOF/);
  assert.equal(c.go('mail.list').rows[0].status, 'sent'); assert.equal(c.go('sales.get', { id }).emailed_at, NOW);
});
test('port 465 is secure from the start, and the older kind of sign-in works', async () => {
  const b = await box({ secure: true, mode: 'login' });
  await sendMail(async (h, _, s) => opener({ local: true, ca: cert })(h, b.port, s), { host: 'localhost', port: 465, user: 'me@shop.test', from: 'me@shop.test', name: 'A "Shop"\r\nBcc: x@evil.test' }, 's3cret pass', { to: ['a@example.com'], cc: [], bcc: ['me@shop.test'], subject: 'Hi\r\nBcc: y@evil.test', body: 'Hello', files: [] });
  const [m] = b.read(); assert.doesNotMatch(m, /^Bcc/m, 'a hidden copy stays hidden, and a name can’t add a header'); assert.ok(b.log.includes('C RCPT TO:<me@shop.test>')); assert.equal(parts(m)[0].body.toString(), 'Hello');
});
test('a server without a secure connection, a wrong certificate and a private address are refused', async () => {
  const letter = { to: ['a@example.com'], cc: [], bcc: [], subject: 'x', body: 'x', files: [] }, s = (port) => ({ host: 'localhost', port, user: 'me@shop.test', from: 'me@shop.test', name: 'x' }), b = await box({ starttls: false }), d = await box();
  await assert.rejects(sendMail(opener({ local: true, ca: cert }), s(b.port), 's3cret pass', letter), /secure/i); assert.ok(!b.log.some((x) => /^C AUTH/.test(x)), 'the password never leaves');
  await assert.rejects(sendMail(opener({ local: true }), s(d.port), 's3cret pass', letter)); assert.ok(!d.log.some((x) => /^C AUTH/.test(x)));
  await assert.rejects(sendMail(opener({ ca: cert }), s(d.port), 's3cret pass', letter), /private network/);
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '0.0.0.0']) assert.ok(inside(ip), ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2607:f8b0::1', '192.169.0.1']) assert.ok(!inside(ip), ip);
});
test('trouble is tried again when that is safe, and told plainly when it isn’t', async () => {
  const busy = await box({ mode: 'busy' }), c = shop(busy.port), id = invoice(c); c.go('mail.document', { id, to: 'buyer@example.com' });
  const row = () => c.go('mail.list').rows[0];
  await c.empty(); assert.equal(row().status, 'queued'); assert.match(row().error, /try later/);
  await c.empty(); assert.equal(busy.log.filter((x) => /MAIL FROM/.test(x)).length, 1, 'not again until it is time');
  for (const t of ['2026-06-15T06:03:00.000Z', '2026-06-15T06:19:00.000Z', '2026-06-15T08:20:00.000Z']) { c.on(t); await c.empty(); }
  assert.equal(row().status, 'failed'); assert.equal(busy.log.filter((x) => /MAIL FROM/.test(x)).length, 4);
  const gone = await box({ mode: 'drop-after-data' }), g = shop(gone.port); g.go('mail.document', { id: invoice(g), to: 'buyer@example.com' }); await g.empty();
  assert.equal(g.go('mail.list').rows[0].status, 'failed', 'never sent twice by itself'); assert.match(g.go('mail.list').rows[0].error, /Check whether it arrived/);
  const no = await box(), n = shop(no.port); n.go('mail.document', { id: invoice(n), to: 'nobody@example.com' }); await n.empty(); assert.equal(n.go('mail.list').rows[0].status, 'failed'); assert.match(n.go('mail.list').rows[0].error, /no such user/);
  n.go('mail.again', { id: n.go('mail.list').rows[0].id }); assert.equal(n.go('mail.list').rows[0].status, 'queued'); n.go('mail.drop', { id: n.go('mail.list').rows[0].id });
  const bad = await box({ pass: 'other' }), w = shop(bad.port); w.go('mail.document', { id: invoice(w), to: 'buyer@example.com' }); await w.empty(); assert.match(w.go('mail.list').rows[0].error, /sign-in name and password/);
  const off = shop(1); off.go('mail.document', { id: invoice(off), to: 'buyer@example.com' }); await off.empty(); assert.equal(off.go('mail.list').rows[0].status, 'queued'); assert.match(off.go('mail.list').rows[0].error, /doesn’t answer/);
});
test('reminders go out by themselves on the chosen days, once each', async () => {
  const b = await box(), c = shop(b.port); c.go('settings.save', { remind_on: 1, remind_days: [3, 10] });
  invoice(c, { date: '2026-06-01', due_date: '2026-06-05' }); invoice(c, { date: '2026-06-01', due_date: '2026-06-14' });
  const day = async (d) => { const at = `${d}T06:00:00.000Z`; c.on(at); c.sys('mail.daily', {}, at); await c.empty(); return b.read().length; };
  assert.equal(await day('2026-06-06'), 0); assert.equal(await day('2026-06-08'), 1); assert.equal(await day('2026-06-08'), 1); assert.equal(await day('2026-06-09'), 1);
  assert.equal(await day('2026-06-15'), 2); assert.equal(await day('2026-06-17'), 3); assert.equal(await day('2026-06-30'), 4);
  assert.match(b.read()[0], /filename="INV-/);
});
test('who may send what, and where the password isn’t', () => {
  const c = shop(1), id = invoice(c), sales = c.person('Sales'), staff = c.person('Staff'), hr = c.person('HR');
  throws(() => staff('mail.document', { id, to: 'x@example.com' }), /role/, 403); sales('mail.document', { id, to: 'x@example.com' });
  throws(() => hr('mail.document', { id, to: 'x@example.com' }), /role/, 403); assert.equal(hr('mail.list').rows.length, 0);
  throws(() => c.go('mail.take'), /Not allowed/, 403); throws(() => c.go('mail.setup_save', { host: 'smtp.example.com' }), /Not allowed/, 403);
  assert.equal(c.go('mail.setup').pass, undefined); const kept = c.go('backup.export'); assert.equal(kept.data.private, undefined, 'the mail account stays out of backups'); assert.doesNotMatch(JSON.stringify(kept), /"pass|localhost/);
  throws(() => c.go('mail.document', { id, to: 'a@example.com\r\nRCPT TO:<b@evil.test>' }), /look right/); throws(() => c.go('mail.document', { id: c.go('sales.save', { type: 'inv', party_id: 1, date: '2026-06-10', lines: [{ item_id: 1, qty: Q, rate: R }] }).id, to: 'a@example.com' }), /post/i);
});
test('long words and splitting letters', () => {
  for (const s of ['വള്ളം '.repeat(20).trim(), '🚣'.repeat(40), 'plain']) { const w = word(s); assert.ok(w.split('\r\n').every((l) => l.length <= 78)); assert.equal(s === w ? s : w.split('\r\n ').map((x) => Buffer.from(/\?B\?(.*)\?=/.exec(x)[1], 'base64').toString()).join(''), s); }
  assert.match(compose({ from: 'a@b.in', name: 'വള്ളം' }, { to: ['x@y.in'], cc: ['c@y.in'], subject: 's', body: 'b', files: [] }), /Cc: c@y\.in/);
});
test('through the web server: setting up, testing, an invitation and a password link by email', async () => {
  const data = join(dir, 'data'), b = await box(); process.env.MAIL_ALLOW_LOCAL = '1';
  const web = await serve({ data, port: 0, signup: 'first', mailCa: cert }), base = `http://127.0.0.1:${web.port}`; delete process.env.MAIL_ALLOW_LOCAL;
  try {
    let cookie = ''; const post = async (path, body, own = true) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...(cookie && own ? { cookie } : {}) }, body: JSON.stringify(body) }); if (r.headers.get('set-cookie') && own) cookie = r.headers.get('set-cookie').split(';')[0]; return { status: r.status, body: await r.json() }; };
    await post('/api/auth/register', { email: 'asha@example.com', name: 'Asha', password: 'tall green coconut' });
    const cid = (await post('/api/auth/createCompany', { company: { name: 'One' } })).body.id, op = (o, args) => post('/api/op', { company: cid, op: o, args });
    assert.equal((await post('/api/auth/mailTest', { company: cid })).status, 409);
    assert.equal((await op('mail.setup_save', { host: 'smtp.example.com' })).status, 403);
    assert.equal((await post('/api/auth/mailSetup', { company: cid, host: 'smtp.example.com', port: 587, user: 'me@shop.test', from: 'me@shop.test', name: 'One', password: 's3cret pass' })).status, 200);
    const saved = web.host.dbs().find(([n]) => n === cid)[1]; assert.doesNotMatch(saved.get("SELECT value FROM private WHERE key = 'mail'").value, /s3cret/, 'locked, not written out');
    saved.run("UPDATE private SET value = json_set(value, '$.host', 'localhost', '$.port', ?) WHERE key = 'mail'", [b.port]);
    assert.equal((await post('/api/auth/mailTest', { company: cid })).body.to, 'asha@example.com');
    const until = async (n) => { for (let i = 0; i < 60 && b.read().length < n; i++) await new Promise((ok) => setTimeout(ok, 100)); assert.equal(b.read().length, n); return parts(b.read()[n - 1])[0].body.toString(); };
    assert.match(await until(1), /can now send its papers/);
    const sales = (await op('roles.list')).body.find((r) => r.name === 'Sales').id, inv = await post('/api/auth/invite', { company: cid, email: 'biju@example.com', role_id: sales, send: true }); assert.equal(inv.body.sent, true);
    const link = /(http\S+)/.exec(await until(2))[1]; assert.ok(link.startsWith(`${base}/#/join/`), link);
    assert.equal((await post('/api/auth/register', { invite: link.split('/').at(-1), name: 'Biju', password: 'quiet river stones' }, false)).status, 200);
    const uid = (await op('members.list')).body.members?.find?.((m) => m.email === 'biju@example.com')?.id ?? (await op('members.list')).body.find((m) => m.email === 'biju@example.com').id;
    assert.equal((await post('/api/auth/resetLink', { company: cid, user_id: uid, send: true })).body.sent, true); assert.match(await until(3), /#\/reset\//);
    const list = JSON.stringify((await op('mail.list')).body); assert.doesNotMatch(list, /#\/(join|reset)\/[0-9a-f]/, 'one-time links aren’t kept in the outbox');
    assert.equal(saved.get("SELECT count(*) AS n FROM private WHERE key LIKE 'mail:%'").n, 0);
  } finally { web.server.close(); web.server.closeAllConnections(); web.host.close(); }
});
