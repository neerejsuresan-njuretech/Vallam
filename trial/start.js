// The trial copy: the whole ERP running inside one page, with its own small database.
// Nothing is sent anywhere. What you do is kept in this browser only.
import { run, friendly, openCompany, createCompany } from '../src/core/index.js';
import { fillDemo } from '../src/core/demo.js';

const OWNER = { id: 1, name: 'Asha Menon', email: 'asha@example.com' }, say = document.getElementById('say');
// Who the sample staff sign in as, so each role can be looked at: name, role, and their own staff record.
const CAST = [[2, 'Fathima Rahman', 'Sales manager'], [3, 'Sneha Thomas', 'Accountant'], [4, 'Arjun Nair', 'Production'], [5, 'Biju Paul', 'Store keeper'], [6, 'Devika Menon', 'Project manager']];
let SQL, raw, db, who = OWNER, dirty = false, timer = null, older = false;

// ---- the database ----------------------------------------------------------------------------------
function wrap(bytes) {
  raw = new SQL.Database(bytes);
  let cache = new Map(), depth = 0, parts = 0;
  const pragma = () => raw.exec('PRAGMA foreign_keys = ON');
  pragma();
  const st = (q) => { let s = cache.get(q); if (!s) { s = raw.prepare(q); cache.set(q, s); } return s; }, clean = (p) => p.map((v) => (v === undefined ? null : v === true ? 1 : v === false ? 0 : v));
  const rows = (q, p, one) => { const s = st(q), out = []; try { s.bind(clean(p)); while (s.step()) { out.push(s.getAsObject()); if (one) break; } } finally { s.reset(); } return out; };
  return {
    all: (q, p = []) => rows(q, p), get: (q, p = []) => rows(q, p)[0], run: (q, p = []) => { rows(q, p); }, exec: (q) => { raw.exec(q); },
    tx(fn) { if (depth) return fn(); raw.exec('BEGIN'); depth = 1; try { const r = fn(); raw.exec('COMMIT'); return r; } catch (e) { raw.exec('ROLLBACK'); throw e; } finally { depth = 0; } },
    nest(fn) { const n = `part${++parts}`; raw.exec(`SAVEPOINT ${n}`); try { const r = fn(); raw.exec(`RELEASE ${n}`); return r; } catch (e) { raw.exec(`ROLLBACK TO ${n}`); raw.exec(`RELEASE ${n}`); throw e; } },
    bytes() { cache.forEach((s) => s.free()); cache = new Map(); const b = raw.export(); pragma(); return b; }, // saving closes every statement and forgets the pragma
  };
}
function fresh(kind) {
  db = openCompany(wrap());
  createCompany(db, { company: kind === 'empty' ? { name: 'My trial company', state: '32' } : { name: 'Sample' }, owner: OWNER });
  if (kind !== 'empty') {
    fillDemo(db, OWNER);
    for (const [id, name, role] of CAST) { db.run('INSERT INTO members (user_id, name, email, role_id, joined) SELECT ?, ?, ?, id, ? FROM roles WHERE name = ?', [id, name, `${name.split(' ')[0].toLowerCase()}@example.com`, new Date().toISOString(), role]); db.run('UPDATE employees SET user_id = ? WHERE name = ?', [id, name]); }
  }
}
// ---- keeping it in this browser ------------------------------------------------------------------------
const store = (mode, f) => new Promise((ok, no) => { const r = indexedDB.open('njure-erp-trial', 1); r.onupgradeneeded = () => r.result.createObjectStore('files'); r.onerror = () => no(r.error); r.onsuccess = () => { const t = r.result.transaction('files', mode), q = f(t.objectStore('files')); t.oncomplete = () => { ok(q?.result); r.result.close(); }; t.onerror = () => no(t.error); }; });
const save = async () => { timer = null; if (!dirty) return; dirty = false; try { const b = db.bytes(); await store('readwrite', (s) => s.put({ v: 1, b }, 'company')); } catch { /* a private window may refuse; the trial still works until it is closed */ } };
const later = () => { dirty = true; timer ??= setTimeout(save, 800); };
addEventListener('pagehide', save); document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });

// ---- what the screens talk to, in place of the web server --------------------------------------------------
const copy = (x) => JSON.parse(JSON.stringify(x ?? null));
const READS = /\.(list|get|prefill|open|lines|suggest|position|month|mine|export|check|reorder|slip|entries|entry_get|draft|setup|words|quarter|bills)$|^(session|lists|home|overview|search|report\..*|paper\..*)$/;
globalThis.NJURE_LOCAL = {
  async auth(method) {
    if (method === 'status') return { signup: false, empty: false };
    if (method === 'me') return { user: { ...who, two_step: false }, companies: [{ id: 'trial', name: 'Trial' }], can_create: false };
    throw Object.assign(new Error('That works in the full version, not in this trial.'), { status: 400 });
  },
  async op(company, name, args) {
    try { const r = copy(run(db, who, name, copy(args || {}))); if (!READS.test(name)) later(); return r; } catch (raw1) { const e = friendly(raw1) || raw1; if (!e.status) console.error(raw1); throw Object.assign(new Error(e.status ? e.message : 'Something went wrong in the trial. Nothing was saved.'), { ...e }); }
  },
};

async function start(kept) {
  try {
    SQL = await initSqlJs().catch(async () => { // where the page may not run WebAssembly, a slower build does the same
      await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'trial/sql-slow.js'; s.onload = ok; s.onerror = no; document.head.append(s); });
      return initSqlJs();
    });
    const old = await store('readonly', (s) => s.get('company')).catch(() => null);
    if (old?.v === 1) try { const w = wrap(old.b); older = !w.get("SELECT 1 AS x FROM sqlite_master WHERE name = 'einvoices'"); db = openCompany(w); older &&= !!run(db, OWNER, 'session', {}).cfg.demo; } catch { db = null; }
    if (!db) { await new Promise((r) => setTimeout(r, 30)); fresh(); later(); }
  } catch (e) { console.error(e); say.textContent = 'This browser can’t run the trial. Try a newer browser, or a computer.'; return; }
  const ui = await import('../public/js/ui.js'), { html, useState, app, go, redraw, ask, toast, host, Menu, Icon } = ui, { openCompany: reopen } = await import('../public/js/pages/auth.js'), { phone } = await import('../public/js/phone.js');
  ui.useMemoryRoutes();
  if (globalThis.claude?.use) host.print = null; // a page inside Claude can't print
  const files = globalThis.claude?.use?.('downloads'); // asked for early, never waited for
  if (globalThis.claude?.use) host.save = async (filename, type, data) => { // inside Claude, files go through its own save window
    try { const d = await files; if (!d) throw { code: 'unavailable' }; await d.save({ filename: filename.replace(/[/\\]/g, '-'), data }); } catch (e) { if (e?.code !== 'declined') toast('Files can’t be saved from this view.', 'bad'); }
  };
  const start = async (kind) => { if (!(await ask({ title: kind === 'empty' ? 'Start with an empty company?' : 'Bring back the sample company?', text: 'What you have done in this trial is cleared.', yes: 'Start again', danger: true }))) return; who = OWNER; fresh(kind); later(); go('', { replace: true }); app.me = await globalThis.NJURE_LOCAL.auth('me'); await reopen('trial'); };
  const be = async (id) => { const m = db.get('SELECT user_id AS id, name, email FROM members WHERE user_id = ?', [+id]); who = m; app.me = await globalThis.NJURE_LOCAL.auth('me'); go('', { replace: true }); await reopen('trial'); };
  const joinAt = document.documentElement.dataset.join; // on Vallam's own site, the way to an account
  globalThis.NJURE_LOCAL.tools = () => { const all = db.all('SELECT m.user_id AS id, m.name, r.name AS role FROM members m JOIN roles r ON r.id = m.role_id WHERE m.active = 1 ORDER BY m.user_id'); return html`${joinAt && html`<a class="btn p s" href=${joinAt}>Start free</a>`}${all.length > 1 && html`<label class="row small nowrap only-wide" style="flex-wrap:nowrap;gap:6px">View as<select aria-label="View as" style="width:auto;max-width:34vw" value=${who.id} onChange=${(e) => be(e.target.value)}>${all.map((m) => html`<option value=${m.id}>${m.role}: ${m.name}</option>`)}</select></label>`}<${Menu} icon="person" label="View as, or start again">${all.length > 1 && html`<div class="only-phone"><div class="t">View as</div>${all.map((m) => html`<button onClick=${() => be(m.id)}><${Icon} n=${m.id === who.id ? 'check' : 'self'}/>${m.role}</button>`)}<hr/></div>`}<button onClick=${() => start()}><${Icon} n="refresh"/>Bring back the sample company</button><button onClick=${() => start('empty')}><${Icon} n="building"/>Start with an empty company</button>${phone && html`<button onClick=${() => phone.home()}><${Icon} n="external"/>Open my own company</button>`}<//>`; };
  globalThis.NJURE_LOCAL.note = phone ? 'The sample company. What you do stays on this phone.' : 'A trial with a made-up company. What you do stays in this browser, so please don’t enter real business details.';
  await import('../public/js/app.js');
  if (older && await ask({ title: 'Open the new sample company?', text: 'It now has e-invoices, e-way bills, GST returns, income tax and emails to look at. What you did in the earlier sample is cleared.', yes: 'Open the new one', no: 'Keep mine' })) { fresh(); later(); await reopen('trial'); }
  if (kept?.route) go(kept.route, { replace: true });
  globalThis.claude?.hot?.snapshot?.(() => ({ route: app.route.path }));
}
if (globalThis.claude?.hot?.ready) globalThis.claude.hot.ready(start); else start(globalThis.claude?.hot?.data);
