// Vallam as a service: sign-up, plans and their limits, payments from Razorpay, the console, and leaving.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../src/server/node.js';
import { openDb } from '../src/server/node-db.js';
import { sha } from '../src/core/directory.js';
import * as site from '../tools/site.mjs';
import { readFileSync } from 'node:fs';
import { Cloud, monthsOn } from '../src/core/cloud.js';

const data = mkdtempSync(join(tmpdir(), 'vallam-cloud-')), code = 'c0de'.repeat(8), secret = 'whisper', letters = [], pass = 'tall green coconut', boss = 'runs@example.com', DAY = 864e5;
const s = await serve({ data, port: 0, setup: await sha(code), cloud: { operator: boss, razorpay: secret, site: 'https://v.example', post: async (to, subject, body, html) => { letters.push({ to, subject, body, html }); } } }), base = `http://127.0.0.1:${s.port}`, dir = s.host.directory;
test.after(() => { s.server.close(); s.server.closeAllConnections(); s.host.close(); rmSync(data, { recursive: true, force: true }); });
function person() {
  let cookie = '';
  const post = async (path, body = {}) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }), set = r.headers.get('set-cookie'); if (set) cookie = set.split(';')[0]; return { status: r.status, body: await r.json() }; };
  return { auth: (m, b) => post(`/api/auth/${m}`, b), op: (company, op, args) => post('/api/op', { company, op, args }) };
}
const ok = (r) => { assert.equal(r.status, 200, r.body.error); return r.body; };
const join1 = async (email, name) => { const p = person(); ok(await p.auth('register', { email, name, password: pass })); ok(await p.auth('confirmSend')); ok(await p.auth('confirm', { code: /\d{6}/.exec(letters.at(-1).subject)[0] })); return p; };
let n = 0;
const paid = async (vallam, amount, { id = `pay_${++n}`, back = 0, event = 'payment.captured', key = secret, notes = { vallam_code: vallam } } = {}) => { const body = JSON.stringify({ event, payload: { payment: { entity: { id, amount, currency: 'INR', status: back === amount ? 'refunded' : 'captured', amount_refunded: back, notes } } } }), r = await fetch(`${base}/api/razorpay`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-razorpay-signature': createHmac('sha256', key).update(body).digest('hex') }, body }); return { status: r.status, body: await r.json(), id }; };
const op = person(); let asha, cid;
const until = (d) => dir.db.run('UPDATE subs SET until = ? WHERE company_id = ?', [d, cid]), sub = () => dir.db.get('SELECT * FROM subs WHERE company_id = ?', [cid]);

test('only the holder of the set-up code gets the console', async () => {
  assert.equal((await person().auth('register', { email: boss, name: 'Thief', password: pass })).status, 403);
  assert.equal(ok(await op.auth('claim', { code })).email, boss);
  ok(await op.auth('register', { email: boss, name: 'Boss', password: pass, setup: code })); assert.equal(ok(await op.auth('me')).operator, true); ok(await op.auth('consoleHome'));
  assert.equal((await person().auth('claim', { code })).status, 410);
});
test('anyone can sign up, confirms their email, and starts on Free', async () => {
  asha = person(); ok(await asha.auth('register', { email: 'asha@example.com', name: 'Asha', password: pass }));
  assert.equal((await asha.auth('createCompany', { company: { name: 'One' } })).status, 403);
  ok(await asha.auth('confirmSend')); assert.equal(letters.at(-1).to, 'asha@example.com'); assert.equal((await asha.auth('confirm', { code: 'x' })).status, 400); ok(await asha.auth('confirm', { code: /\d{6}/.exec(letters.at(-1).body)[0] }));
  assert.equal((await asha.auth('createCompany', { company: { name: 'One', upi_id: 'no bank' } })).status, 400); cid = ok(await asha.auth('createCompany', { company: { name: 'One', upi_id: 'asha.shop@examplebank' } })).id; assert.equal(ok(await asha.op(cid, 'session')).cfg.upi_id, 'asha.shop@examplebank');
  assert.equal(ok(await asha.op(cid, 'session')).plan.key, 'free'); assert.equal((await asha.auth('createCompany', { demo: true, company: { name: 'x' } })).status, 400);
  for (const m of ['consoleHome', 'consoleList', 'consolePlan', 'consoleReset', 'consoleHook', 'consoleSettings', 'consoleMatch', 'consolePause', 'consoleCompany']) assert.equal((await asha.auth(m, { id: cid, plan: 'business' })).status, 404, m);
  assert.equal((await asha.auth('razorpay', {})).status, 404); assert.equal((await asha.auth('daily', {})).status, 404); assert.equal((await op.op(cid, 'session')).status, 403, 'the console doesn’t open anybody’s books');
});
test('Free is for one person, and a plan’s places count invitations', async () => {
  const no = await asha.auth('invite', { company: cid, email: 'biju@example.com', role_id: 3 }); assert.equal(no.status, 402); assert.match(no.body.error, /for one person\./); ok(await op.auth('consoleSettings', { plans: { free: { users: 2 } } }));
  ok(await asha.auth('invite', { company: cid, email: 'biju@example.com', role_id: 3 })); assert.equal((await asha.auth('invite', { company: cid, email: 'c@example.com', role_id: 3 })).status, 402);
  const i = ok(await asha.auth('invite', { company: cid, email: 'biju@example.com', role_id: 3 })), b = person(); ok(await b.auth('register', { invite: i.token, name: 'Biju', password: pass }));
  assert.equal((await b.auth('billing', { company: cid })).status, 403); assert.equal((await b.auth('closeCompany', { company: cid, password: pass, name: 'One' })).status, 403);
  // a place freed and filled can't be taken back by switching the first person on again
  const id = ok(await asha.op(cid, 'members.list')).find((m) => m.name === 'Biju').id; ok(await asha.op(cid, 'members.save', { id, active: false })); const j = ok(await asha.auth('invite', { company: cid, email: 'd@example.com', role_id: 3 })); ok(await person().auth('register', { invite: j.token, name: 'Devi', password: pass }));
  assert.equal((await asha.op(cid, 'members.save', { id, active: true })).status, 402);
});
test('Free stops at its invoices for the month, many at once included', async () => {
  ok(await op.auth('consoleSettings', { plans: { free: { invoices: 3 } } }));
  const c = ok(await asha.op(cid, 'parties.save', { name: 'Buyer', is_customer: 1, state: '32' })).id, i = ok(await asha.op(cid, 'items.save', { name: 'Fit', kind: 'service', hsn: '9987', gst: 1800, sale_price: 100 })).id, ids = [];
  for (let k = 0; k < 5; k++) ids.push(ok(await asha.op(cid, 'sales.save', { type: 'inv', party_id: c, date: new Date().toISOString().slice(0, 10), lines: [{ item_id: i, qty: 1000, rate: 1000 }] })).id);
  assert.deepEqual(ok(await asha.op(cid, 'bulk.run', { op: 'sales.post', rows: ids.map((id) => ({ id })) })).results.map((r) => !!r.error), [false, false, false, true, true]);
  assert.equal((await asha.op(cid, 'sales.post', { id: ids[3] })).status, 402); assert.equal(ok(await asha.auth('billing', { company: cid })).use.invoices, 3); assert.equal(ok(await asha.op(cid, 'books.check')).ok, true);
});
test('paying opens the plan once, and only when Razorpay signed it', async () => {
  ok(await op.auth('consoleSettings', { page: '' })); assert.equal((await asha.auth('order', { company: cid, plan: 'growth', months: 1 })).status, 409, 'no payment page');
  ok(await op.auth('consoleSettings', { page: 'https://pages.razorpay.com/vallam' })); assert.equal((await op.auth('consoleSettings', { page: 'https://evil.example/x' })).status, 400);
  const o = ok(await asha.auth('order', { company: cid, plan: 'growth', months: 3 })), u = new URL(o.url); assert.equal(u.searchParams.get('amount'), '1497'); assert.equal(u.searchParams.get('vallam_code'), o.code);
  assert.equal((await paid(o.code, 149700, { key: 'wrong' })).status, 401); assert.equal(sub().plan, 'free'); assert.equal((await paid('x', 100, { notes: { kurukku_code: 'x' } })).body.ok, 'not Vallam');
  await paid(o.code, 149700, { id: 'pay_a' }); await paid(o.code, 149700, { id: 'pay_a' });
  assert.equal(sub().plan, 'growth'); assert.ok(Math.abs(sub().until - monthsOn(Date.now(), 3)) < 60e3); assert.equal(ok(await asha.auth('billing', { company: cid })).payments.length, 1);
  const o2 = ok(await asha.auth('order', { company: cid, plan: 'growth', months: 12 })), was = sub().until; await paid(o2.code, 49900, { id: 'pay_b' }); assert.equal(sub().until, monthsOn(was, 1), 'paying for one month of twelve gives one');
});
test('changing plan keeps the value of what is left, and refunds take time back', async () => {
  until(Date.now() + 30 * DAY); const o = ok(await asha.auth('order', { company: cid, plan: 'business', months: 1 })); await paid(o.code, 149900, { id: 'pay_c' });
  assert.equal(sub().plan, 'business'); const want = monthsOn(Date.now() + 30 * DAY * 499 / 1499, 1); assert.ok(Math.abs(sub().until - want) < 60e3);
  const was = sub().until; await paid(o.code, 149900, { id: 'pay_c', back: 74950, event: 'refund.processed' }); const half = was - sub().until; assert.ok(half > 13 * DAY && half < 16 * DAY); await paid(o.code, 149900, { id: 'pay_c', back: 74950, event: 'refund.processed' }); assert.equal(was - sub().until, half, 'told twice, taken once');
  await paid(o.code, 149900, { id: 'pay_c', back: 149900, event: 'refund.processed' }); assert.ok(sub().until > Date.now());
});
test('a payment with a wrong code waits in the console', async () => {
  const p = await paid('VNOPE', 49900), h = ok(await op.auth('consoleHome')); assert.equal(h.check.length, 1); const was = sub(); ok(await op.auth('consoleMatch', { payment: p.id, id: cid, plan: was.plan, months: 1 }));
  assert.equal(sub().until, monthsOn(was.until, 1)); assert.equal((await op.auth('consoleMatch', { payment: p.id, id: cid, plan: was.plan, months: 1 })).status, 409); assert.ok(h.settings.plans.free.invoices === 3 && ok(await op.auth('consoleHome')).taken > 0);
});
test('when paid time runs out the company is locked, except for its backup and paying', async () => {
  until(Date.now() + 5 * DAY); letters.length = 0; await dir.daily(); await dir.daily(); assert.equal(letters.length, 1); assert.match(letters[0].subject, /ends on/);
  until(Date.now() - 1000); await dir.daily(); assert.equal(letters.length, 2);
  assert.equal((await asha.op(cid, 'items.list')).status, 402); assert.equal((await asha.op(cid, 'sales.save', {})).status, 402); assert.equal((await asha.auth('createKey', { company: cid, name: 'k' })).status, 402); assert.equal((await asha.auth('invite', { company: cid, email: 'z@example.com', role_id: 3 })).status, 402);
  assert.equal(ok(await asha.op(cid, 'session')).plan.state, 'locked'); assert.equal(ok(await asha.op(cid, 'backup.export')).app, 'vallam');
  const o = ok(await asha.auth('order', { company: cid, plan: 'growth', months: 1 })); await paid(o.code, 49900); ok(await asha.op(cid, 'items.list')); assert.ok(Math.abs(sub().until - monthsOn(Date.now(), 1)) < 60e3);
});
test('the console sets plans and pauses', async () => {
  ok(await op.auth('consolePause', { id: cid, why: 'Checking a report' })); const r = await asha.op(cid, 'items.list'); assert.equal(r.status, 402); assert.match(r.body.error, /Checking a report/); ok(await asha.op(cid, 'backup.export')); assert.equal(ok(await op.auth('consoleList', { show: 'paused' })).rows.length, 1); ok(await op.auth('consolePause', { id: cid, why: '' }));
  ok(await op.auth('consolePlan', { id: cid, plan: 'business', until: '' })); assert.equal(ok(await asha.op(cid, 'session')).plan.until, null); assert.equal((await asha.auth('order', { company: cid, plan: 'growth', months: 1 })).status, 409);
  ok(await op.auth('consoleSettings', { plans: { growth: { price: 59900 } }, signup: false })); const p = await (await fetch(`${base}/api/plans`)).json(); assert.equal(p.plans.growth.price, 59900); assert.equal(p.plans.free.invoices, 3); assert.equal((await person().auth('register', { email: 'late@example.com', name: 'Late', password: pass })).status, 403); ok(await op.auth('consoleSettings', { signup: true }));
});
test('a forgotten password: the same answer for everyone, and two-step stays on', async () => {
  letters.length = 0; assert.deepEqual(ok(await person().auth('forgot', { email: 'nobody@example.com' })), ok(await person().auth('forgot', { email: 'asha@example.com' }))); assert.equal(letters.length, 1);
  const u = dir.db.get("SELECT id FROM users WHERE email = 'asha@example.com'"); dir.db.run('UPDATE users SET totp = ? WHERE id = ?', ['A'.repeat(32), u.id]);
  ok(await person().auth('reset', { token: /reset\/(\w+)/.exec(letters[0].body)[1], password: 'seven yellow kites' })); assert.equal(ok(await person().auth('login', { email: 'asha@example.com', password: 'seven yellow kites' })).need_code, true);
  dir.db.run('UPDATE users SET totp = NULL WHERE id = ?', [u.id]); ok(await asha.auth('login', { email: 'asha@example.com', password: 'seven yellow kites' }));
});
test('leaving erases what it says', async () => {
  const pw = 'seven yellow kites', r = await asha.auth('closeAccount', { password: pw }); assert.equal(r.status, 409); assert.equal((await asha.auth('closeCompany', { company: cid, password: 'no', name: 'One' })).status, 403); assert.equal((await asha.auth('closeCompany', { company: cid, password: pw, name: 'Two' })).status, 400);
  ok(await asha.auth('closeCompany', { company: cid, password: pw, name: 'one' })); assert.equal((await asha.op(cid, 'session')).status, 403); assert.equal(readdirSync(join(data, 'companies')).length, 0);
  ok(await asha.auth('closeAccount', { password: pw })); assert.equal((await asha.auth('me')).status, 401); assert.equal((await person().auth('login', { email: 'asha@example.com', password: pw })).status, 401); assert.equal(dir.db.get("SELECT count(*) AS n FROM users WHERE email = 'asha@example.com'").n, 0); assert.equal((await op.auth('closeAccount', { password: pass })).status, 400);
});
test('the sample at /try has the same rules as Vallam', () => {
  const at = (f) => readFileSync(new URL(`../public/try/${f}`, import.meta.url), 'utf8'), why = 'run: node tools/site.mjs';
  assert.equal(at('start.js'), site.start(), why); assert.equal(at('index.html'), site.page(), why); for (const [f, t] of Object.entries(site.core())) assert.equal(at(`core/${f}`), t, `${f}: ${why}`);
});
test('the console can make the Razorpay secret, and nothing is on sale before that', async () => {
  const d = new Cloud(openDb(':memory:'), { operator: boss, setup: await sha(code), site: 'https://v.example', company: async () => ({}) }), t = (await d.register({ email: boss, name: 'B', password: pass, setup: code })).token, u = await d.resolve(t);
  assert.equal(d.plans().pay, false); await assert.rejects(d.razorpay('{}', 'a'.repeat(64)), /Not set up/); await assert.rejects(d.consoleHook(u, { password: 'no' }), /password/); await assert.rejects(d.consoleHook({ ...u, id: 99 }, { password: pass }), /Not found/);
  const h = await d.consoleHook(u, { password: pass }), body = JSON.stringify({ event: 'x' }); assert.equal(h.url, 'https://v.example/api/razorpay'); assert.equal(d.plans().pay, true); assert.equal((await d.consoleHome(u)).ready.heard, 0); assert.doesNotMatch(JSON.stringify(await d.consoleHome(u)), new RegExp(h.secret));
  await d.razorpay(body, createHmac('sha256', h.secret).update(body).digest('hex')); assert.ok((await d.consoleHome(u)).ready.heard > 0); await assert.rejects(d.razorpay(body, createHmac('sha256', 'old').update(body).digest('hex')), /Not from/);
});

test('Vallam’s own emails: the same words with and without pictures, and nobody can slip code into them', async () => {
  letters.length = 0; const p = await join1('mina@example.com', '<b>Mina</b>'), [c, w] = letters; await assert.doesNotReject(async () => ok(await p.auth('me')));
  assert.match(c.html, new RegExp(/\d{6}/.exec(c.subject)[0])); assert.match(w.subject, /Welcome aboard/); assert.match(w.body, /2 people and 3 invoices a month/);
  for (const l of [c, w]) { assert.doesNotMatch(l.html, /<b>Mina|undefined|NaN/); assert.doesNotMatch(l.body, /undefined|NaN/); for (const [, f] of l.html.matchAll(/v\.example\/((?:mail|icons)\/[\w.-]+)/g)) readFileSync(new URL(`../public/${f}`, import.meta.url)); }
  const id = ok(await p.auth('createCompany', { company: { name: 'Mina & Co', state: '32' } })).id, o = ok(await p.auth('order', { company: id, plan: 'business', months: 3 }));
  letters.length = 0; await paid(o.code, o.amount, { id: 'pay_m' }); await paid(o.code, o.amount, { id: 'pay_m' }); assert.equal(letters.length, 1); assert.match(letters[0].subject, /^Mina & Co: payment received, Business until/); assert.match(letters[0].body, /₹4,497/); assert.match(letters[0].html, /Mina &amp; Co/);
});

test('support opens a company only with the code its owner was sent, for a while, under its own name', async () => {
  const p = await join1('ravi@example.com', 'Ravi'), id = ok(await p.auth('createCompany', { company: { name: 'Ravi Stores', state: '32' } })).id, shut = async () => { for (const o of ['session', 'items.list', 'backup.export']) assert.equal((await op.op(id, o)).status, 403); assert.equal((await op.auth('closeCompany', { company: id, password: pass, name: 'Ravi Stores' })).status, 403); };
  await shut(); assert.equal((await p.auth('supportAsk', { id, why: 'x' })).status, 404); assert.equal((await op.auth('supportAsk', { id, why: '' })).status, 400);
  letters.length = 0; const a = ok(await op.auth('supportAsk', { id, why: 'GST total looks wrong', hours: 2 })); assert.doesNotMatch(JSON.stringify(a), /ravi@/); assert.equal(letters.length, 1); assert.equal(letters[0].to, 'ravi@example.com');
  const code = /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(letters[0].body)[0]; assert.match(letters[0].body, /GST total looks wrong/); assert.match(letters[0].body, /delete everything/); await shut();
  assert.doesNotMatch(JSON.stringify(dir.db.all('SELECT * FROM support')) + JSON.stringify(ok(await op.auth('consoleCompany', { id }))), new RegExp(code.slice(0, 4)));
  assert.equal((await op.auth('supportOpen', { id, code: 'AAAA-AAAA' })).status, 400); assert.equal((await p.auth('supportOpen', { id, code })).status, 404); await shut();
  ok(await op.auth('supportOpen', { id, code: code.toLowerCase().replace('-', ' ') })); assert.match(letters.at(-1).subject, /support session has started/); assert.equal((await op.auth('supportOpen', { id, code })).status, 410);
  const s1 = ok(await op.op(id, 'session')); assert.equal(s1.me.name, 'Vallam support'); assert.equal(s1.me.perms.payroll, 3); assert.equal(s1.plan.support.mine, true); assert.ok(ok(await op.auth('me')).companies.some((c) => c.id === id && c.support)); assert.ok(ok(await p.op(id, 'session')).plan.support.until > Date.now());
  assert.equal((await op.op(cid ?? 'x', 'session')).status, 403); assert.equal((await op.auth('createKey', { company: id, name: 'k' })).status, 403);
  dir.db.run("UPDATE subs SET plan = 'growth', until = ? WHERE company_id = ?", [Date.now() - 1000, id]); assert.equal((await p.op(id, 'items.list')).status, 402); ok(await op.op(id, 'items.list')); dir.db.run("UPDATE subs SET plan = 'free', until = NULL WHERE company_id = ?", [id]);
  const party = ok(await op.op(id, 'parties.save', { name: 'Fixed Customer', is_customer: 1, state: '32' })); assert.ok(party.id); const seen = ok(await p.op(id, 'audit.list')); assert.ok(seen.some((x) => x.user_name === 'Vallam support' && /Fixed Customer/.test(x.summary))); assert.ok(seen.some((x) => /opened with the owner’s code/.test(x.summary)));
  ok(await p.auth('supportEnd', { company: id })); await shut(); assert.match(letters.at(-1).subject, /support session has ended/); assert.match(letters.at(-1).body, /Fixed Customer/); assert.match(letters.at(-1).body, /Ended by: Ravi/); assert.ok(!ok(await op.auth('me')).companies.some((c) => c.id === id));
  // five wrong tries end a code, and time ends a session
  ok(await op.auth('supportAsk', { id, why: 'Again', hours: 1 })); const two = /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(letters.at(-1).body)[0]; for (let i = 0; i < 5; i++) await op.auth('supportOpen', { id, code: 'BBBB-BBBB' }); assert.equal((await op.auth('supportOpen', { id, code: two })).status, 410);
  ok(await op.auth('supportAsk', { id, why: 'Again', hours: 1 })); const three = /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(letters.at(-1).body)[0]; ok(await op.auth('supportOpen', { id, code: three })); ok(await op.op(id, 'items.list')); dir.db.run('UPDATE support SET until = ? WHERE company_id = ? AND ended IS NULL', [Date.now() - 1, id]); await shut(); await dir.daily(); assert.match(letters.at(-1).body, /Time ran out/); assert.match(letters.at(-1).body, /changed nothing/);
  // with the owner's code, even deleting the company
  ok(await op.auth('supportAsk', { id, why: 'Owner asked to delete', hours: 1 })); const four = /[A-Z2-9]{4}-[A-Z2-9]{4}/.exec(letters.at(-1).body)[0]; ok(await op.auth('supportOpen', { id, code: four })); assert.equal((await op.auth('closeCompany', { company: id, password: 'no', name: 'Ravi Stores' })).status, 403); ok(await op.auth('closeCompany', { company: id, password: pass, name: 'Ravi Stores' })); assert.match(letters.at(-1).body, /Ravi Stores and everything in it was deleted/); assert.equal((await p.op(id, 'session')).status, 403);
});
