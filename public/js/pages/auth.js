// Signing in, joining by invitation, setting a new password, and choosing or making a company.
import { html, useState, useEffect, app, go, redraw, Icon, Btn, Form, Note, toast } from '../ui.js';
import { api } from '../api.js';
import { STATES } from '../util.js';
import { BRAND } from '../brand.js';
import { Logo, Scene, partOfDay } from '../scene.js';
import { Confirm, Forgot } from './plan.js';

export const Frame = ({ title, children }) => html`<main class="auth"><div class=${`art ${partOfDay() === 'night' ? 'dim' : ''}`}><${Scene} tall=${true}/><div class="say"><h2>${BRAND.line}</h2><p>Sales, stock, accounts, GST, staff and projects, all in one boat.</p></div></div><div class="in"><div class="panel"><div class="brand"><${Logo} size="46"/><div>${BRAND.name}<small>by ${BRAND.by}</small></div></div><h1 style="margin-bottom:14px">${title}</h1>${children}</div></div></main>`;
const T = (onClick, text) => html`<button type="button" class="btn t" style="padding-left:0" onClick=${onClick}>${text}</button>`;
/** After signing in: find out who this is, then open their company. */
export async function enter(company) {
  app.me = await api.auth('me'); app.companies = app.me.companies;
  let last; try { last = localStorage.getItem('erp-company'); } catch {}
  const pick = [company, last].find((c) => c && app.companies.some((x) => x.id === c)) || app.companies[0]?.id;
  if (pick) await openCompany(pick); else { app.company = null; app.session = null; redraw(); }
}
export async function openCompany(id) {
  app.company = id; app.session = null; app.lists = null; redraw();
  try { localStorage.setItem('erp-company', id); } catch {}
  try { [app.session, app.lists] = await Promise.all([api.op(id, 'session'), api.op(id, 'lists')]); app.stuck = null; } catch (e) { app.stuck = e; }
  app.version++; redraw();
}
const email = { k: 'email', label: 'Email', type: 'email', req: true, w: 'w12', auto: 'username' }, fresh = { k: 'password', label: 'Password', type: 'password', req: true, min: 10, w: 'w12', auto: 'new-password', hint: 'At least 10 characters. A few words together work well.' };
/** Opening a set-up link: sign up as the owner, or set the owner's password when the link was made for that. */
export function Setup({ code, status }) {
  const [ok, set] = useState(false), [err, fail] = useState(null);
  useEffect(() => { api.auth('claim', { code }).then((r) => (r.reset ? go(`reset/${r.reset}`, { replace: true }) : set(r)), fail); }, [code]);
  if (err) return html`<${Frame} title="Set-up link"><${Note} kind="bad">${err.message}<//><p style="margin-top:14px"><a href="#/">Go to Vallam</a></p><//>`;
  return ok ? html`<${SignIn} status=${status} setup=${code} mail=${ok.email}/>` : html`<${Frame} title="Set-up link"><p class="mute">Loading…</p><//>`;
}
const Rules = () => html`<p class="mute small" style="margin:14px 0 0">By creating an account you agree to the <a href="/terms">terms</a> and <a href="/privacy">privacy policy</a>.</p>`;
export function SignIn({ status, setup, mail }) {
  const [code, need] = useState(false), [mode, set] = useState((status.empty && status.signup) || setup || (status.signup && app.route.parts[0] === 'signup') ? 'new' : 'in');
  if (mode === 'forgot') return html`<${Forgot} back=${() => set('in')}/>`;
  if (mode === 'new') return html`<${Frame} title=${status.empty || setup ? 'Set up Vallam' : 'Create your account'}>${status.empty && html`<p class="mute">${status.setup && !setup ? 'Vallam is waiting for its owner. Open the set-up link you were given, or type the code from it below.' : 'You’re the first one here, so this account owns Vallam.'}</p>`}${setup && mail && html`<p class="mute">This account runs Vallam for everyone. Use a password you have nowhere else.</p>`}<${Form} key="new" value=${mail ? { email: mail } : {}} submit="Create account" fields=${[{ k: 'name', label: 'Your name', req: true, max: 100, w: 'w12', auto: 'name' }, mail ? { ...email, disabled: true } : email, fresh, status.setup && !setup && { k: 'setup', label: 'Set-up code', req: true, max: 100, w: 'w12', auto: 'off' }]} onSave=${async (v) => { await api.auth('register', { ...v, ...(setup ? { setup } : {}) }); delete status.setup; status.empty = false; if (setup || status.cloud) go(mail ? 'console' : '', { replace: true }); await enter(); }} extra=${!status.empty && T(() => set('in'), 'I have an account')}/>${status.cloud && html`<${Rules}/>`}<//>`;
  return html`<${Frame} title="Sign in"><${Form} key="in" submit="Sign in" fields=${[email, { k: 'password', label: 'Password', type: 'password', req: true, w: 'w12', auto: 'current-password' }, code && { k: 'code', label: 'Code from your authenticator app', req: true, w: 'w12', auto: 'one-time-code', mode: 'numeric', hint: 'Or one of your recovery codes.' }]} onSave=${async (v) => { const r = await api.auth('login', v); if (r.need_code) { need(true); setTimeout(() => document.querySelector('input[autocomplete=one-time-code]')?.focus()); return; } const w = app.route.path; await enter(); if (!/^(join|signup|signin)/.test(w)) go(w, { replace: true }); }} extra=${status.signup && T(() => set('new'), 'Create an account')}/>${status.mail ? html`<p style="margin:14px 0 0">${T(() => set('forgot'), 'Forgot your password?')}</p>` : html`<p class="mute small" style="margin:14px 0 0">Forgot your password? Ask someone who manages people in your company for a password link${status.cloud && html`, or write to <a href="mailto:info@njuregroup.in">info@njuregroup.in</a>`}.</p>`}<//>`;
}
export function Join({ token }) {
  const [i, set] = useState(null), [err, fail] = useState(null), [mode, turn] = useState(null);
  useEffect(() => { api.auth('inviteInfo', { token }).then(set, fail); }, [token]);
  const accept = async () => { const r = await api.auth('accept', { token }); go('', { replace: true }); await enter(r.company); toast(`Welcome to ${i.company}`); };
  if (err) return html`<${Frame} title="Invitation"><${Note} kind="bad">${err.message}<//><p style="margin-top:14px"><a href="#/">Go to Vallam</a></p><//>`;
  if (!i) return html`<${Frame} title="Invitation"><p class="mute">Loading…</p><//>`;
  const text = html`<p>${i.by} invited ${i.email}.</p>`;
  if (app.me) return html`<${Frame} title=${`Join ${i.company}`}>${text}${app.me.user.email === i.email ? html`<${Form} fields=${[]} submit="Join" onSave=${accept}/>` : html`<${Note} kind="warn">You’re signed in as ${app.me.user.email}. Sign out, then open this link again.<//><div class="foot"><${Btn} onClick=${async () => { await api.auth('logout'); app.me = null; redraw(); }}>Sign out<//></div>`}<//>`;
  if (i.has_account) return html`<${Frame} title=${`Join ${i.company}`}>${text}<${Form} key="in" value=${{ email: i.email }} submit="Sign in and join" fields=${[{ k: 'password', label: 'Your password', type: 'password', req: true, w: 'w12', auto: 'current-password' }, mode && { k: 'code', label: 'Code from your authenticator app', req: true, w: 'w12', auto: 'one-time-code' }]} onSave=${async (v) => { const r = await api.auth('login', v); if (r.need_code) return turn(true); await accept(); }}/><//>`;
  return html`<${Frame} title=${`Join ${i.company}`}>${text}<${Form} key="new" submit="Create account and join" fields=${[{ k: 'name', label: 'Your name', req: true, max: 100, w: 'w12', auto: 'name' }, fresh]} onSave=${async (v) => { await api.auth('register', { ...v, invite: token }); go('', { replace: true }); await enter(); }}/>${i.cloud && html`<${Rules}/>`}<//>`;
}
export const Reset = ({ token }) => html`<${Frame} title="Set a new password"><${Form} submit="Save password" fields=${[{ ...fresh, label: 'New password' }]} onSave=${async (v) => { await api.auth('reset', { ...v, token }); app.me = null; toast('Password saved. Sign in with it.'); go('', { replace: true }); }}/><//>`;

export function NewCompany({ cancel }) {
  const [how, set] = useState('new'), [file, read] = useState(null), make = async (body) => { const r = await api.auth('createCompany', body); app.adding = false; app.me = await api.auth('me'); app.companies = app.me.companies; go('', { replace: true }); await openCompany(r.id); };
  if (!app.me.can_create) return html`<${Frame} title="No company yet"><p>You don’t belong to a company here. Ask the person who runs Vallam for an invitation.</p><div class="foot"><${Btn} onClick=${async () => { await api.auth('logout'); app.me = null; redraw(); }}>Sign out<//></div><//>`;
  if (app.me.confirm) return html`<${Confirm}/>`;
  const leave = !cancel && html`<p style="margin:16px 0 0">${app.me.operator && html`<a class="btn" href="#/console">Console</a> `}${T(async () => { await api.auth('logout'); app.me = null; redraw(); }, 'Sign out')}</p>`;
  return html`<${Frame} title="Add a company"><div class="seg" style="margin-bottom:16px">${[['new', 'New'], !app.me.cloud && ['demo', 'Sample'], ['backup', 'From a backup']].filter(Boolean).map(([k, t]) => html`<button type="button" class=${how === k ? 'on' : ''} onClick=${() => set(k)}>${t}</button>`)}</div>
    ${how === 'new' && html`<${Form} key="new" submit="Create company" cancel=${cancel} value=${{ state: '32', gst_registered: true, fy_month: 4 }} fields=${[{ k: 'name', label: 'Company name', req: true, max: 120, w: 'w12' }, { k: 'state', label: 'State', type: 'select', w: 'w12', options: Object.entries(STATES).sort((a, b) => a[1].localeCompare(b[1])) }, { k: 'gst_registered', label: 'Registered for GST', type: 'check', w: 'w12' }, { k: 'gstin', label: 'GSTIN', max: 15, w: 'w12', show: (v) => v.gst_registered, hint: 'You can add it later.' }, { k: 'upi_id', label: 'UPI ID for payments', max: 80, w: 'w12', placeholder: 'yourshop@bank', auto: 'off', hint: 'Puts a payment QR code on every unpaid invoice. The money goes straight to you. You can add it later.' }]} onSave=${(company) => make({ company })}/>`}
    ${how === 'demo' && html`<p>A made-up homeware business with about six months of sales, stock, bills, payroll and projects, so you can try everything before you enter your own.</p><${Form} key="demo" submit="Create sample" cancel=${cancel} fields=${[]} onSave=${() => make({ company: { name: 'Kayal Home Works (sample)' }, demo: true })}/>`}
    ${how === 'backup' && html`<p>Opens a backup file as a new company. People aren’t brought over, so invite them again.</p><input type="file" accept=".json,application/json" aria-label="Backup file" onChange=${async (e) => { const f = e.target.files[0]; try { read(f ? JSON.parse(await f.text()) : null); } catch { toast('That file isn’t a backup from Vallam.', 'bad'); } }}/>${file && html`<p style="margin-top:10px">Backup of ${file.company}, made ${String(file.at).slice(0, 10)}.</p>`}<${Form} key="backup" submit="Load backup" cancel=${cancel} fields=${[]} onSave=${async () => { if (!file) throw new Error('Choose the file first.'); await make({ backup: file }); }}/>`}${leave}<//>`;
}
export const Stuck = () => html`<${Frame} title="This company can’t be opened"><${Note} kind="bad">${app.stuck.message}<//><div class="foot">${app.companies.filter((c) => c.id !== app.company).map((c) => html`<${Btn} onClick=${() => openCompany(c.id)}>${c.name}<//>`)}<${Btn} onClick=${async () => { await api.auth('logout'); app.me = null; app.stuck = null; redraw(); }}>Sign out<//></div><//>`;
