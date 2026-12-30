// The building blocks every screen is made of.
import { html, render, useState, useEffect, useRef, useMemo, useCallback, useLayoutEffect } from '../vendor/preact.js';
import { ICONS } from './icons.js';
import { rupees } from './util.js';
import { api } from './api.js';
import { MODS, hue } from './mods.js';
import { Pier } from './scene.js';
import { qrcode } from '../vendor/qrcode.js';
export { MODS, hue };
export { html, render, useState, useEffect, useRef, useMemo, useCallback, useLayoutEffect };

// ---- shared state ----------------------------------------------------------------
const listeners = new Set();
export const app = { session: null, lists: null, me: null, company: null, route: { parts: [], q: {} }, version: 0, busy: 0 };
export const redraw = () => listeners.forEach((f) => f({}));
export function useApp() { const [, set] = useState({}); useLayoutEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []); return app; }
export const can = (mod, level = 1) => (app.session?.me.perms[mod] || 0) >= level;
export const cfg = () => app.session?.cfg || {};
export const today = () => app.session?.today || new Date().toISOString().slice(0, 10);

// ---- moving between screens ----------------------------------------------------------
const parse = (h) => { const [path, qs] = h.replace(/^#?\/?/, '').split('?'); return { path, parts: path.split('/').filter(Boolean).map(decodeURIComponent), q: Object.fromEntries(new URLSearchParams(qs || '')) }; };
const memory = { on: false, list: [''], at: 0 };
export function useMemoryRoutes() { memory.on = true; }
const land = (h) => { app.route = parse(h); app.sideOpen = false; closeAll(); document.body.classList.remove('picking'); redraw(); scrollTo(0, 0); };
export function go(path, { replace = false } = {}) {
  if (!memory.on) { if (replace) { history.replaceState(null, '', '#/' + path); land(path); } else if (location.hash === '#/' + path) land(path); else location.hash = '#/' + path; return; }
  if (replace) memory.list[memory.at] = path; else { memory.list = memory.list.slice(0, memory.at + 1); memory.list.push(path); memory.at++; }
  land(path);
}
export function back(fallback = '') { if (!memory.on) { if (history.length > 1) history.back(); else go(fallback); } else if (memory.at > 0) land(memory.list[--memory.at]); else go(fallback); }
export function startRoutes() {
  if (memory.on) { document.addEventListener('click', (e) => { const a = e.target.closest?.('a[href^="#/"]'); if (a && !e.defaultPrevented) { e.preventDefault(); go(a.getAttribute('href').slice(2)); } }); land(''); return; }
  addEventListener('hashchange', () => land(location.hash));
  document.addEventListener('click', (e) => { const a = e.target.closest?.('a[href^="#/"]'); if (a && a.getAttribute('href') === location.hash) touch(); }); // the page they are on already: load it again
  let left = 0;
  document.addEventListener('visibilitychange', () => { if (document.hidden) left = Date.now(); else if (Date.now() - left > 30e3 && !modals.length) touch(); }); // somebody else may have changed things meanwhile
  land(location.hash);
}
export const setQuery = (q) => { const s = new URLSearchParams(Object.entries({ ...app.route.q, ...q }).filter(([, v]) => v !== '' && v !== null && v !== undefined)).toString(); go(app.route.path + (s ? '?' + s : ''), { replace: true }); };

// ---- talking to Vallam -----------------------------------------------------------------
export async function op(name, args) {
  app.busy++; redraw();
  try { return await api.op(app.company, name, args); } catch (e) { if (e.status === 401) { app.me = null; app.session = null; } if (e.status === 402 && app.session?.plan?.state === 'ok') api.op(app.company, 'session').then((s) => { if (s.plan?.state !== 'ok') { app.session = s; redraw(); } }, () => {}); throw e; } finally { app.busy--; redraw(); }
}
export const touch = () => { app.version++; redraw(); };
/** Load something and keep it fresh: it is asked for again after every change. */
export function useOp(name, args = {}, when = true) {
  const a = useApp(), key = JSON.stringify([name, args, a.version, a.company, !!when]), [s, set] = useState({ key: null, data: undefined, error: null }), last = useRef(key);
  last.current = key;
  useEffect(() => { if (!when) return; op(name, args).then((data) => last.current === key && set({ key, data, error: null }), (error) => last.current === key && set({ key, data: undefined, error })); }, [key]);
  const same = s.key && JSON.stringify(JSON.parse(s.key).slice(0, 2)) === JSON.stringify([name, args]);
  return { data: same || s.data === undefined ? s.data : s.data, error: s.error, loading: s.key !== key, stale: !same };
}
export const refreshLists = async () => { app.lists = await op('lists'); redraw(); };
/** Run a change: shows what went wrong, asks when Vallam wants a yes first, then refreshes the screen. */
export async function change(name, args = {}, { done, quiet } = {}) {
  const rid = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  for (let extra = {}; ;) {
    try {
      const r = await op(name, { ...args, ...extra, rid });
      if (done) toast(done);
      if (/^(accounts|warehouses|categories|departments|staff|projects|leave_types|members|settings|parties|items|import)\./.test(name)) refreshLists().catch(() => {});
      if (name === 'settings.save') { app.session = await op('session'); if (args.name) app.companies = app.companies.map((c) => (c.id === app.company ? { ...c, name: args.name } : c)); }
      touch();
      return r;
    } catch (e) {
      if (e.confirm && !extra[e.confirm]) { if (await ask({ title: 'Go ahead?', text: e.message, yes: 'Go ahead' })) { extra = { ...extra, [e.confirm]: true }; continue; } throw Object.assign(new Error(''), { silent: true }); }
      if (!quiet && !e.silent) toast(e.message, 'bad');
      throw e;
    }
  }
}
export const tried = (p) => p.catch(() => {}); // the message is already on the screen

// ---- small pieces -------------------------------------------------------------------------
export const Icon = ({ n, size }) => html`<svg class="i" viewBox="0 0 24 24" aria-hidden="true" style=${size ? `width:${size}px;height:${size}px` : ''} dangerouslySetInnerHTML=${{ __html: ICONS[n] || '' }}/>`;
export const Btn = ({ icon, children, kind = '', busy, ...p }) => html`<button type="button" class=${`btn ${kind}`} disabled=${busy || p.disabled} ...${p}>${icon && html`<${Icon} n=${icon}/>`}${children}</button>`;
export const Link = ({ to, children, ...p }) => html`<a href=${'#/' + to} ...${p}>${children}</a>`;
/** A QR code drawn as one shape. */
export function Qr({ text, label = 'QR code' }) {
  const { n, d } = useMemo(() => { const q = qrcode(0, text.length > 600 ? 'L' : 'M'); q.addData(text); q.make(); const n = q.getModuleCount(); let d = ''; for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) { let w = 1; while (c + w < n && q.isDark(r, c + w)) w++; d += `M${c} ${r}h${w}v1h-${w}z`; c += w; } return { n, d }; }, [text]);
  return html`<svg class="qr" viewBox=${`-2 -2 ${n + 4} ${n + 4}`} role="img" aria-label=${label} shape-rendering="crispEdges"><rect x="-2" y="-2" width=${n + 4} height=${n + 4} fill="#fff"/><path d=${d} fill="#000"/></svg>`;
}
export const Money = ({ v, zero = '₹0.00' }) => (v === undefined || v === null ? '' : v === 0 ? zero : html`<span class=${`num ${v < 0 ? 'neg' : ''}`}>${rupees(v)}</span>`);
export const money = (v) => html`<${Money} v=${v}/>`;
/** Short money for tiles and charts: ₹4.2 lakh, ₹1.3 crore. */
export const short = (p) => { const r = Math.abs(p) / 100, s = p < 0 ? '-' : ''; const n = (x) => x.toLocaleString('en-IN', { maximumFractionDigits: x < 10 ? 2 : 1 }); return r >= 1e7 ? `${s}₹${n(r / 1e7)} crore` : r >= 1e5 ? `${s}₹${n(r / 1e5)} lakh` : `${s}₹${Math.round(r).toLocaleString('en-IN')}`; };
export const qty = (q) => (q === null || q === undefined ? '' : (q / 1000).toLocaleString('en-IN', { maximumFractionDigits: 3 }));
export const pct = (b) => `${(b / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
export const day = (d) => (d ? new Date(d.slice(0, 10) + 'T00:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
export const monthName = (m, s = 'long') => new Date(m + '-01T00:00:00Z').toLocaleDateString('en-IN', { month: s, year: 'numeric', timeZone: 'UTC' });
export const when = (t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: cfg().timezone || undefined });
export const hours = (m) => `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
export const plural = (n, one, many = one + 's') => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;
const TONE = { paid: 'good', posted: 'good', approved: 'good', confirmed: 'info', closed: '', done: 'good', used: 'good', active: 'good', accepted: 'good', overdue: 'bad', cancelled: '', rejected: 'bad', lost: 'bad', expired: 'warn', pending: 'warn', 'part paid': 'warn', unpaid: 'info', open: 'info', draft: '', sent: 'info', started: 'info', planned: '', billed: 'good', won: 'good', 'on hold': 'warn', sold: '', scrapped: '' };
const WORD = { pending: 'waiting for a yes', used: 'used up', rejected: 'turned down' };
export const Tag = ({ s, text }) => html`<span class=${`tag ${TONE[s] ?? ''}`}>${text || (WORD[s] || s || '').replace(/^./, (c) => c.toUpperCase())}</span>`;
export const Note = ({ kind = '', children }) => html`<div class=${`note ${kind}`} role=${kind === 'bad' ? 'alert' : null}><${Icon} n=${kind === 'bad' || kind === 'warn' ? 'alert' : kind === 'good' ? 'check' : 'info'}/><div>${children}</div></div>`;
export const Chip = ({ m, n }) => html`<span class="chip" style=${m === undefined ? '' : hue(m)}><${Icon} n=${n || MODS[m]?.[1]}/></span>`;
export const Page = ({ title, sub, up, acts, children }) => html`<div class="page"><div class="head"><div class="ttl">${MODS[app.route.parts[0] || ''] && html`<${Chip} m=${app.route.parts[0] || ''}/>`}<div>${up && html`<div class="crumb"><${Link} to=${up[0]}>${up[1]}<//></div>`}<h1>${title}</h1>${sub && html`<div class="sub">${sub}</div>`}</div></div>${acts && html`<div class="row acts">${acts}</div>`}</div>${children}</div>`;
export const Panel = ({ title, acts, flush, children, ...p }) => html`<section class=${`panel ${flush ? 'flush' : ''}`} ...${p}>${(title || acts) && html`<div class="ph">${title && html`<h2>${title}</h2>`}<span class="grow"/>${acts}</div>`}${children}</section>`;
export const Failed = ({ e }) => html`<${Note} kind="bad">${e.message}<//>`;
/** Shows the content once it has loaded, or what went wrong. */
export const Wait = ({ r, children }) => (r.error ? html`<${Failed} e=${r.error}/>` : r.data === undefined ? html`<div class="empty">Loading…</div>` : children(r.data));
export function Menu({ icon = 'more', label = 'More', children, text }) {
  const [on, set] = useState(false), ref = useRef();
  useEffect(() => { if (!on) return; const f = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) set(false); }; addEventListener('pointerdown', f); addEventListener('keydown', f); return () => { removeEventListener('pointerdown', f); removeEventListener('keydown', f); }; }, [on]);
  return html`<div class="menu" ref=${ref}><button type="button" class=${text ? 'btn' : 'ic'} aria-label=${label} aria-expanded=${on} onClick=${() => set(!on)}><${Icon} n=${icon}/>${text}</button>${on && html`<div class="pop" onClick=${() => set(false)}>${children}</div>`}</div>`;
}
export const Seg = ({ value, onChange, options, label }) => html`<div class="seg" role="group" aria-label=${label}>${options.map(([v, t]) => html`<button type="button" class=${value === v ? 'on' : ''} aria-pressed=${value === v} onClick=${() => onChange(v)}>${t}</button>`)}</div>`;

// ---- messages and dialogs -----------------------------------------------------------------------
let toasts = [], modals = [], n = 0;
const paint = new Set();
const repaint = () => paint.forEach((f) => f({}));
export function toast(text, kind = 'ok') { const t = { id: ++n, text, kind }; toasts = [...toasts.slice(-3), t]; repaint(); setTimeout(() => { toasts = toasts.filter((x) => x !== t); repaint(); }, kind === 'bad' ? 9000 : 4000); }
/** The phone's own Back button: closes what is open, or goes one screen back. False when there is nowhere to go. */
export function stepBack() {
  if (modals.length) { const m = modals.at(-1); modals = modals.slice(0, -1); repaint(); m.end(undefined); m.from?.focus?.(); return true; }
  if (app.sideOpen) { app.sideOpen = false; redraw(); return true; }
  if (memory.on) { if (memory.at > 0) { land(memory.list[--memory.at]); return true; } if (app.route.path) { go('', { replace: true }); return true; } }
  return false;
}
function closeAll() { modals.forEach((m) => m.end(undefined)); modals = []; repaint(); }
/** Open a dialog. body(close) returns its content; close(value) shuts it. Resolves with that value. */
export const open = (title, body, { size = '' } = {}) => new Promise((end) => {
  const m = { id: ++n, title, size, end, from: document.activeElement }, close = (v) => { modals = modals.filter((x) => x !== m); repaint(); end(v); m.from?.focus?.(); };
  m.close = close; m.body = () => body(close);
  modals = [...modals, m]; repaint();
});
export const ask = ({ title, text, yes = 'Yes', no = 'Not now', danger, input, must }) => open(title, (close) => html`<${Ask} ...${{ text, yes, no, danger, input, must, close }}/>`, { size: 'slim' });
function Ask({ text, yes, no, danger, input, must, close }) {
  const [v, set] = useState('');
  return html`<form onSubmit=${(e) => { e.preventDefault(); close(input ? v.trim() : true); }}>${text && html`<p class="pre">${text}</p>`}${input && html`<label class="lbl" for="ask">${input}</label><input id="ask" value=${v} onInput=${(e) => set(e.target.value)} required=${must} maxlength="300"/>`}<div class="foot"><${Btn} onClick=${() => close(input ? null : false)}>${no}<//><button class=${`btn ${danger ? 'd' : 'p'}`}>${yes}</button></div></form>`;
}
export function Layers() {
  const [, set] = useState({});
  useEffect(() => { paint.add(set); return () => paint.delete(set); }, []);
  return html`${modals.map((m) => html`<${Modal} key=${m.id} m=${m}/>`)}<div class="toasts" role="status" aria-live="polite">${toasts.map((t) => html`<div key=${t.id} class=${`toast ${t.kind}`}><${Icon} n=${t.kind === 'bad' ? 'alert' : 'check'}/><div>${t.text}</div></div>`)}</div>`;
}
function Modal({ m }) {
  const ref = useRef();
  useEffect(() => { const el = ref.current; (el.querySelector('.body input:not([type=checkbox]), .body select, .body textarea, .body button') || el).focus({ preventScroll: true }); }, []);
  const key = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); m.close(undefined); }
    if (e.key === 'Tab') { const f = [...ref.current.querySelectorAll('a[href],button:not(:disabled),input:not(:disabled),select,textarea')].filter((x) => x.offsetParent); if (!f.length) return; const [a, z] = [f[0], f[f.length - 1]]; if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); } }
  };
  return html`<div class="veil" onKeyDown=${key}><div class=${`modal ${m.size}`} role="dialog" aria-modal="true" aria-label=${m.title} ref=${ref} tabindex="-1"><header><h2>${m.title}</h2><button class="ic" aria-label="Close" onClick=${() => m.close(undefined)}><${Icon} n="x"/></button></header><div class="body">${m.body()}</div></div></div>`;
}

// ---- inputs ------------------------------------------------------------------------------------------
/** A number box that shows a decimal but hands back a whole number (paise, thousandths, hundredths of a percent). */
export function Num({ value, onChange, scale = 100, places = 2, blank = true, neg = false, ...p }) {
  const show = (v) => (v === null || v === undefined || v === '' || (blank && !v) ? '' : String(+(v / scale).toFixed(places))), [text, set] = useState(show(value)), sent = useRef(value);
  useEffect(() => { if (value !== sent.current) { sent.current = value; set(show(value)); } }, [value]);
  const input = (e) => {
    const t = e.target.value.replace(/[,₹\s]/g, ''); set(e.target.value);
    if (t === '' || t === '-') { sent.current = null; onChange(null); return; }
    if (!/^-?\d*\.?\d*$/.test(t) || (!neg && t[0] === '-') || !Number.isFinite(+t)) return;
    const v = Math.round(+t * scale); sent.current = v; onChange(v);
  };
  return html`<input inputmode="decimal" autocomplete="off" value=${text} onInput=${input} onBlur=${() => set(show(sent.current))} class="num" ...${p}/>`;
}
/** Type to choose from a long list. */
export function Combo({ value, onChange, options, placeholder = 'Type to choose', create, id, disabled, label }) {
  const [on, set] = useState(false), [text, type] = useState(''), [at, move] = useState(0), ref = useRef(), chosen = options.find((o) => o.id === value);
  const words = text.toLowerCase().split(/\s+/).filter(Boolean), list = useMemo(() => (on ? options.filter((o) => { const s = `${o.label} ${o.sub || ''} ${o.find || ''}`.toLowerCase(); return words.every((w) => s.includes(w)); }).slice(0, 60) : []), [on, text, options]);
  useEffect(() => { if (!on) return; const f = (e) => { if (!ref.current?.contains(e.target)) set(false); }; addEventListener('pointerdown', f); return () => removeEventListener('pointerdown', f); }, [on]);
  useEffect(() => { ref.current?.querySelector('.drop .on')?.scrollIntoView({ block: 'nearest' }); }, [at]);
  const take = (o) => { onChange(o ? o.id : null, o); set(false); type(''); };
  const make = async () => { set(false); const r = await create(text); if (r) onChange(r.id, r); type(''); };
  const key = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!on) set(true); else move((x) => Math.max(0, Math.min(list.length - 1, x + (e.key === 'ArrowDown' ? 1 : -1)))); }
    else if (e.key === 'Enter' && on) { e.preventDefault(); if (list[at]) take(list[at]); else if (create && text) make(); }
    else if (e.key === 'Escape' && on) { e.stopPropagation(); set(false); }
  };
  return html`<div class="combo" ref=${ref} onFocusOut=${(e) => { if (e.relatedTarget && !ref.current.contains(e.relatedTarget)) set(false); }}>
    <input id=${id} role="combobox" aria-expanded=${on} aria-label=${label} autocomplete="off" disabled=${disabled} placeholder=${placeholder} value=${on ? text : chosen?.label || ''} onFocus=${() => { set(true); move(0); }} onClick=${() => set(true)} onInput=${(e) => { type(e.target.value); set(true); move(0); }} onKeyDown=${key}/>
    ${chosen && !on && !disabled && html`<button type="button" class="ic clear" aria-label="Clear" tabindex="-1" onClick=${() => take(null)}><${Icon} n="x" size="15"/></button>`}
    ${on && html`<div class="drop" role="listbox">${list.map((o, i) => html`<button type="button" role="option" aria-selected=${i === at} class=${i === at ? 'on' : ''} key=${o.id} tabindex="-1" onMouseDown=${(e) => e.preventDefault()} onClick=${() => take(o)}>${o.label}${o.sub && html`<small>${o.sub}</small>`}</button>`)}
      ${!list.length && html`<div class="none">Nothing matches.</div>`}${create && html`<button type="button" tabindex="-1" onMouseDown=${(e) => e.preventDefault()} onClick=${make}><b>+ Add ${text ? `“${text}”` : 'a new one'}</b></button>`}</div>`}</div>`;
}

let fid = 0;
export function Field({ f, v, set, all }) {
  const [auto] = useState(() => `f${++fid}`), id = f.id || auto, val = v ?? '', on = (x) => set(f.k, x);
  if (f.type === 'section') return html`<div class="f sec"><h2>${f.label}</h2>${f.hint && html`<div class="mute small">${f.hint}</div>`}</div>`;
  if (f.type === 'node') return html`<div class=${`f ${f.w || 'w12'}`}>${f.node}</div>`;
  const dis = f.disabled, base = { id, disabled: dis, 'aria-describedby': f.hint ? id + 'h' : null };
  if (f.type === 'check') return html`<div class=${`f ck ${f.w || ''}`}><label for=${id}><input type="checkbox" ...${base} checked=${!!v} onChange=${(e) => on(e.target.checked)}/>${f.label}</label>${f.hint && html`<div class="hint" id=${id + 'h'}>${f.hint}</div>`}</div>`;
  const opts = typeof f.options === 'function' ? f.options(all) : f.options;
  const box = {
    money: () => html`<${Num} ...${base} value=${v} onChange=${on} placeholder="0.00"/>`, qty: () => html`<${Num} ...${base} scale=${1000} places=${3} value=${v} onChange=${on} placeholder="0" neg=${f.neg}/>`, pct: () => html`<${Num} ...${base} value=${v} onChange=${on} placeholder="0" neg=${f.neg}/>`,
    int: () => html`<${Num} ...${base} scale=${1} places=${0} value=${v} onChange=${on} blank=${false}/>`, days: () => html`<${Num} ...${base} scale=${2} places=${1} value=${v} onChange=${on} placeholder="0"/>`, hours: () => html`<${Num} ...${base} scale=${60} places=${2} value=${v} onChange=${on} placeholder="1.5"/>`,
    area: () => html`<textarea ...${base} rows=${f.rows || 3} maxlength=${f.max} required=${f.req} onInput=${(e) => on(e.target.value)} value=${val}/>`,
    select: () => html`<select ...${base} required=${f.req} value=${String(val)} onChange=${(e) => { const o = opts.find((x) => String(x[0]) === e.target.value); on(o ? o[0] : null); }}>${(f.blank !== undefined || !opts.some((o) => String(o[0]) === String(val))) && html`<option value="">${f.blank ?? 'Choose'}</option>`}${opts.map(([k, t]) => html`<option value=${String(k)}>${t}</option>`)}</select>`,
    combo: () => html`<${Combo} id=${id} disabled=${dis} value=${v} onChange=${(x, o) => (f.onPick ? f.onPick(x, o, set) : on(x))} options=${opts} create=${f.create} placeholder=${f.placeholder}/>`,
  }[f.type];
  return html`<div class=${`f ${f.w || ''}`}><label for=${id}>${f.label}${f.req ? '' : f.opt === false ? '' : ''}</label>${box ? box() : html`<input ...${base} type=${f.type || 'text'} required=${f.req} maxlength=${f.max} minlength=${f.min} placeholder=${f.placeholder} autocomplete=${f.auto || 'off'} inputmode=${f.mode} value=${val} onInput=${(e) => on(e.target.value)}/>`}${f.hint && html`<div class="hint" id=${id + 'h'}>${f.hint}</div>`}</div>`;
}
/** A form from a list of fields. onSave gets the values and may throw; the message is shown above the buttons. */
export function Form({ fields, value = {}, onSave, submit = 'Save', cancel, children, extra }) {
  const [v, setAll] = useState(value), [err, fail] = useState(null), [busy, wait] = useState(false), box = useRef(), set = (k, x) => setAll((o) => (typeof k === 'object' ? { ...o, ...k } : { ...o, [k]: x }));
  const save = async (e) => { e.preventDefault(); if (busy) return; wait(true); fail(null); try { await onSave(v); } catch (x) { if (!x.silent) fail(x); wait(false); requestAnimationFrame(() => box.current?.scrollIntoView({ block: 'nearest' })); return; } wait(false); };
  return html`<form onSubmit=${save}><div class="fields">${(typeof fields === 'function' ? fields(v, set) : fields).filter((f) => f && (!f.show || f.show(v))).map((f, i) => html`<${Field} key=${f.k || f.label || i} f=${f} v=${v[f.k]} set=${set} all=${v}/>`)}</div>${children && children(v, set)}
    ${err && html`<div ref=${box} style="margin-top:14px"><${Note} kind="bad">${err.message}${err.errors && html`<ul style="margin:6px 0 0;padding-left:18px">${err.errors.map((x) => html`<li>Row ${x.row}: ${x.message}</li>`)}</ul>`}<//></div>`}
    <div class="foot">${extra}<span class="grow"/>${cancel && html`<${Btn} onClick=${cancel}>Cancel<//>`}<button class="btn p" disabled=${busy}>${busy ? 'Saving…' : submit}</button></div></form>`;
}
/** A form in a dialog that saves one thing. */
export const formBox = (title, fields, value, name, { size, submit, done = 'Saved', map = (x) => x, children } = {}) => open(title, (close) => html`<${Form} fields=${fields} value=${value} submit=${submit} cancel=${() => close()} children=${children} onSave=${async (v) => close({ ...v, ...(await change(name, map(v), { done, quiet: true })) })}/>`, { size });

// ---- lists -----------------------------------------------------------------------------------------------
/** cols: { k, t: heading, f: row => content, a: 'r' to align right, p: place on a phone (title, right, sub, badge, no), v: row => plain value for sorting and files, sum } */
export function Table({ cols, rows, link, onRow, empty, foot, sort: first, dim, limit = 200, pick }) {
  const [sort, setSort] = useState(first || null), [max, more] = useState(limit), val = (c, r) => (c.v ? c.v(r) : r[c.k]);
  cols = cols.filter(Boolean);
  const list = useMemo(() => { if (!sort) return rows; const c = cols[sort[0]]; return [...rows].sort((a, b) => { const x = val(c, a) ?? '', y = val(c, b) ?? ''; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'en', { numeric: true })) * sort[1]; }); }, [rows, sort]);
  if (!rows.length) return html`<div class="empty"><${Pier}/>${empty || 'Nothing here yet.'}</div>`;
  const every = pick && rows.every((r) => pick.has(r)), some = pick && !every && rows.some((r) => pick.has(r));
  const sums = cols.some((c) => c.sum), named = cols.some((c) => c.p === 'title'), place = (c, j) => `p-${c.p || (j === 0 && !named ? 'title' : 'sub')}`;
  return html`<div class="scroll"><table class=${`cardy ${pick?.on ? 'sel' : ''}`}><thead><tr>${pick && html`<th class="pick"><input type="checkbox" aria-label="Choose all of them" checked=${every} ref=${(el) => { if (el) el.indeterminate = !!some; }} onChange=${() => pick.set(rows, !every)}/></th>`}${cols.map((c, i) => html`<th class=${c.a || ''} aria-sort=${sort?.[0] === i ? (sort[1] > 0 ? 'ascending' : 'descending') : null}>${c.t ? html`<button type="button" onClick=${() => setSort(sort?.[0] === i ? [i, -sort[1]] : [i, c.a === 'r' ? -1 : 1])}>${c.t}${sort?.[0] === i && html`<${Icon} n=${sort[1] > 0 ? 'up' : 'arrowdown'}/>`}</button>` : ''}</th>`)}</tr></thead>
    <tbody>${list.slice(0, max).map((r, i) => { const to = link?.(r); return html`<tr key=${r.id ?? i} class=${`${to || onRow ? 'go' : ''} ${dim?.(r) ? 'dim' : ''} ${pick?.has(r) ? 'picked' : ''}`} onClick=${(e) => { if (e.target.closest('a,button,input,select,label')) return; if (pick?.on || (pick && (e.ctrlKey || e.metaKey))) pick.set([r], !pick.has(r)); else if (to) go(to); else onRow?.(r); }}>${pick && html`<td class="pick"><input type="checkbox" aria-label=${`Choose ${r.no || r.name || r.party || r.title || r.id}`} checked=${pick.has(r)} onClick=${(e) => { if (e.shiftKey && pick.last !== null) { const a = list.findIndex((x) => pick.key(x) === pick.last); if (a >= 0) pick.set(list.slice(Math.min(a, i), Math.max(a, i) + 1), true); } }} onChange=${(e) => pick.set([r], e.target.checked)}/></td>`}${cols.map((c, j) => { const x = c.f ? c.f(r) : r[c.k]; return html`<td class=${`${c.a || ''} ${/(^|_)(date|no|month)$|joined|expires|bought|^at$|^seen|^created$/.test(c.k) ? 'nowrap' : ''} ${place(c, j)}`}>${to && (c.p === 'title' || (!cols.some((q) => q.p === 'title') && j === 0)) ? html`<a href=${'#/' + to}>${x}</a>` : x}</td>`; })}</tr>`; })}</tbody>
    ${(foot || sums) && html`<tfoot>${foot || html`<tr>${pick && html`<td class="pick"></td>`}${cols.map((c, i) => html`<td class=${`${c.a || ''} ${c.sum && c.p !== 'right' ? 'only-table' : ''}`}>${c.sum ? money(rows.reduce((t, r) => t + (val(c, r) || 0), 0)) : i === 0 ? 'Total' : ''}</td>`)}</tr>`}</tfoot>`}</table>
    ${list.length > max && html`<div class="c" style="padding:12px"><${Btn} onClick=${() => more(max + 500)}>Show more (${list.length - max} left)<//></div>`}</div>`;
}
const cell = (v) => { v = v === null || v === undefined ? '' : String(v); if (/^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }; // a leading = would run as a formula in Excel
export const csv = (head, rows) => '\ufeff' + [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
/** Save the rows of a table as a file that Excel opens. Money becomes rupees. */
export const exportRows = (name, cols, rows) => { const c = cols.filter((x) => x && x.t); return saveFile(`${name}.csv`, 'text/csv', csv(c.map((x) => x.t), rows.map((r) => c.map((x) => { const v = x.v ? x.v(r) : r[x.k]; return x.m ? (v || 0) / 100 : x.q ? (v || 0) / 1000 : v; })))); };
export const host = { save: null, print: () => window.print() };
export async function saveFile(name, type, data) {
  if (host.save) return host.save(name, type, data);
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/** Papers made by the server as PDF files: paper.docs, paper.statements, paper.slips, paper.receipts. */
export async function savePdf(name, args) {
  try { const r = await op(name, args); await saveFile(r.name, 'application/pdf', Uint8Array.from(atob(r.pdf), (c) => c.charCodeAt(0))); if (r.plain === false) toast('Some letters in the customer’s name can’t be printed in the PDF. Use Print for those.', 'bad'); } catch (e) { toast(e.message, 'bad'); }
}
export const saveJson = (r) => saveFile(r.name, 'application/json', JSON.stringify(r.data ?? r.json));
/** Several at once as one PDF. */
export const pdfOf = (name, key = 'ids', extra = {}) => ({ t: 'PDF', icon: 'file', run: async (rows) => { for (let i = 0; i < rows.length; i += 200) await savePdf(name, { [key]: rows.slice(i, i + 200).map((r) => r.id), ...extra }); } });
export const Export = ({ name, cols, rows }) => html`<${Btn} icon="download" kind="s" disabled=${!rows?.length} onClick=${() => exportRows(name, cols, rows)}>Excel file<//>`;
export function Search({ value, onChange, placeholder = 'Search' }) {
  const [t, set] = useState(value || ''), timer = useRef();
  return html`<div class="q"><input type="search" aria-label=${placeholder} placeholder=${placeholder} value=${t} onInput=${(e) => { const x = e.target.value; set(x); clearTimeout(timer.current); timer.current = setTimeout(() => onChange(x), 250); }}/></div>`;
}
// ---- choosing many rows and doing one thing to all of them ----------------------------------------------------
export function usePick(rows, key = (r) => r.id) {
  const [got, set] = useState(() => new Set()), [on, turn] = useState(false), last = useRef(null), live = rows.filter((r) => got.has(key(r)));
  useEffect(() => { document.body.classList.toggle('picking', live.length > 0); return () => document.body.classList.remove('picking'); }, [live.length > 0]);
  return { on, turn: (x) => { turn(x); if (!x) set(new Set()); }, rows: live, key, get last() { return last.current; }, has: (r) => got.has(key(r)), clear: () => { set(new Set()); turn(false); }, set: (list, yes) => { set((o) => { const n = new Set(o); for (const r of list) yes ? n.add(key(r)) : n.delete(key(r)); return n; }); last.current = list.length === 1 ? key(list[0]) : null; } };
}
/** Runs one operation on each chosen record. Those that can't be done are listed with the reason; the rest go through. */
export async function bulk(name, rows, args = {}, { done = 'done', label = (r) => r.no || r.name || r.title || `#${r.id}`, id = (r) => r.id } = {}) {
  const failed = []; let ok = 0; const results = [];
  for (let i = 0; i < rows.length; i += 200) {
    const part = rows.slice(i, i + 200), r = await op('bulk.run', { op: name, rows: part.map((x) => ({ id: id(x), ...(typeof args === 'function' ? args(x) : args) })), rid: `${Date.now().toString(36)}${i}${Math.random().toString(36).slice(2, 8)}` });
    r.results.forEach((x, j) => { if (x.error) failed.push([label(part[j]), x.error]); else { ok++; results.push(x.result); } });
  }
  touch(); if (/^(accounts|warehouses|staff|projects|members|items|parties)\./.test(name)) refreshLists().catch(() => {});
  if (ok) toast(`${ok.toLocaleString('en-IN')} ${done}`);
  if (failed.length) open(ok ? `${failed.length} couldn’t be done` : 'None of them could be done', (close) => html`<p>${ok ? 'The others went through. These stay as they were:' : 'Nothing was changed:'}</p><ul class="hist">${failed.slice(0, 200).map(([n, m]) => html`<li><b>${n}</b><small>${m}</small></li>`)}</ul><div class="foot"><${Btn} kind="p" onClick=${() => close()}>Close<//></div>`);
  return { ok, failed, results };
}
/** An action for many rows: { t, icon, op, args, ok: row => may it be done, ask, form, value, danger, done, run }. */
async function act(a, rows, pick) {
  let v = {};
  if (a.form) { v = await open(`${a.t}: ${rows.length}`, (close) => html`${a.text && html`<p>${a.text}</p>`}<${Form} fields=${typeof a.form === 'function' ? a.form(rows) : a.form} value=${a.value || {}} submit=${a.yes || a.t} cancel=${() => close()} onSave=${(x) => close(x)}/>`, { size: 'slim' }); if (!v) return; }
  else if (a.ask || a.danger) { const x = await ask({ title: `${a.t}: ${rows.length}?`, text: a.text, input: a.ask?.input, must: a.ask?.must, yes: a.yes || a.t, no: a.danger ? 'Leave them' : 'Not now', danger: a.danger }); if (x === null || x === undefined || x === false) return; if (a.ask?.input) v = { [a.ask.k || 'reason']: x }; }
  try { if (a.run) await a.run(rows, v); else await bulk(a.op, rows, typeof a.args === 'function' ? (r) => a.args(r, v) : { ...a.args, ...v }, a); pick.clear(); } catch (e) { if (!e.silent) toast(e.message, 'bad'); }
}
export function Many({ pick, actions = [], sum }) {
  const [busy, wait] = useState(false), rows = pick.rows;
  if (!rows.length) return null;
  const list = (typeof actions === 'function' ? actions(rows) : actions).filter(Boolean), total = sum && rows.reduce((t, r) => t + (sum(r) || 0), 0);
  return html`<div class="many" role="region" aria-label="What to do with the chosen ones"><div class="n" aria-live="polite">${rows.length.toLocaleString('en-IN')} chosen${sum ? html`<small>${rupees(total)}</small>` : ''}</div><div class="do">${list.map((a) => { const fit = a.ok ? rows.filter(a.ok) : rows; return html`<button type="button" key=${a.t} class=${a.danger ? 'd' : ''} disabled=${busy || !fit.length} title=${fit.length ? '' : a.none || 'None of the chosen ones can have this done'} onClick=${async () => { wait(true); await act(a, fit, pick); wait(false); }}>${a.icon && html`<${Icon} n=${a.icon} size="17"/>`}${a.t}${fit.length && fit.length < rows.length ? html`<small>${fit.length} of ${rows.length}</small>` : ''}</button>`; })}</div><button class="ic" aria-label="Choose none" onClick=${pick.clear}><${Icon} n="x"/></button></div>`;
}
/** A table whose rows can be chosen, with the bar of actions. Every one can at least be saved as an Excel file. */
export function PickTable({ actions = [], name = 'Chosen', sum, rows, cols, k, file = true, ...p }) {
  const pick = usePick(rows, k), all = cols.filter(Boolean), extra = file ? [{ t: 'Excel file', icon: 'download', run: (list) => exportRows(name, all, list) }] : [];
  return html`<div class="row choose" style="padding:10px 14px 0;justify-content:flex-end">${rows.length > 0 && html`<${Btn} kind="s" icon="check" onClick=${() => pick.turn(!pick.on)}>${pick.on ? 'Done choosing' : 'Choose'}<//>`}</div><${Table} ...${p} cols=${cols} rows=${rows} pick=${pick}/><${Many} pick=${pick} sum=${sum} actions=${typeof actions === 'function' ? (r) => [...actions(r), ...extra] : [...actions, ...extra]}/>`;
}
/** The usual list screen: filters on top, the table, a button to add. */
export function ListPage({ title, sub, name, args = {}, cols, link, onRow, acts, filters, search = true, empty, pick = (d) => d, foot, dim, above, file, many = [], sum }) {
  const { q } = app.route, r = useOp(name, { ...args, ...(q.q ? { q: q.q } : {}) }), got = r.data ? (Array.isArray(r.data) ? r.data : r.data.rows || []) : [], rows = r.data ? pick(r.data) : [], all = cols.filter(Boolean);
  return html`<${Page} title=${title} sub=${sub} acts=${acts}>${above}<div class="bar">${filters}${search && html`<${Search} value=${q.q} onChange=${(x) => setQuery({ q: x })}/>`}<span class="grow"/>${file !== false && html`<${Export} name=${file || title} cols=${all} rows=${rows}/>`}</div>
    <${Panel} flush><${Wait} r=${r}>${(d) => html`<${PickTable} actions=${many} name=${file || title} sum=${sum} cols=${all} rows=${rows} link=${link} onRow=${onRow} dim=${dim} foot=${foot?.(d)} empty=${q.q ? 'Nothing matches that.' : empty}/>`}<//><//>${args.limit && got.length >= args.limit && html`<p class="mute small" style="margin-top:8px">These are the newest ${args.limit.toLocaleString('en-IN')}. Search or change the dates to see older ones.</p>`}<//>`;
}
/** Financial years since the company started, for narrowing a long list. */
export function Years() {
  const { q } = app.route, y = +app.session.fy.slice(0, 4), rest = app.session.fy.slice(4), from = +(cfg().created || app.session.fy).slice(0, 4) - 3;
  return html`<select style="width:auto" aria-label="Year" value=${q.fy || ''} onChange=${(e) => setQuery({ fy: e.target.value })}><option value="">Every year</option>${Array.from({ length: y - from + 1 }, (_, i) => y - i).map((n) => html`<option value=${n + rest}>${rest === '-01-01' ? n : `${n} to ${n + 1}`}</option>`)}</select>`;
}
export const yearRange = () => { const f = app.route.q.fy; return /^\d{4}-\d\d-01$/.test(f || '') ? { from: f, to: new Date(Date.parse(`${+f.slice(0, 4) + 1}${f.slice(4)}T00:00:00Z`) - 864e5).toISOString().slice(0, 10) } : {}; };
export const Journals = ({ list }) => list?.length ? html`<${Panel} title="In the books"><ul class="hist">${list.map((j) => html`<li><a href="#" onClick=${(e) => { e.preventDefault(); showJournal(j.id); }}>${j.no}</a> <span class="mute">${day(j.date)}${j.kind === 'reversal' ? ', reversal' : ''}</span></li>`)}</ul><//>` : null;
export const History = ({ list }) => list?.length ? html`<${Panel} title="History"><ul class="hist">${list.map((h) => html`<li>${h.summary}<small>${h.user_name}, ${when(h.at)}</small></li>`)}</ul><//>` : null;
export const showJournal = (id) => open('Entry in the books', () => html`<${JournalView} id=${id}/>`, { size: 'wide' });
function JournalView({ id }) {
  const r = useOp('journals.get', { id });
  return html`<${Wait} r=${r}>${(j) => html`<div class="stack"><dl class="kv"><dt>Number</dt><dd>${j.no}</dd><dt>Date</dt><dd>${day(j.date)}</dd><dt>For</dt><dd>${j.narration}</dd><dt>Made by</dt><dd>${j.created_by}, ${when(j.created_at)}</dd>${j.reversal && html`<dt>Reversed by</dt><dd>${j.reversal.no}, ${day(j.reversal.date)}</dd>`}</dl>
    <div class="scroll"><table><thead><tr><th>Account</th><th>Detail</th><th class="r">Debit</th><th class="r">Credit</th></tr></thead><tbody>${j.lines.map((l) => html`<tr><td>${l.code} ${l.account}</td><td class="mute">${[l.party, l.project, l.memo].filter(Boolean).join(', ')}</td><td class="r">${l.debit ? money(l.debit) : ''}</td><td class="r">${l.credit ? money(l.credit) : ''}</td></tr>`)}</tbody><tfoot><tr><td colspan="2">Total</td><td class="r">${money(j.lines.reduce((t, l) => t + l.debit, 0))}</td><td class="r">${money(j.lines.reduce((t, l) => t + l.credit, 0))}</td></tr></tfoot></table></div>
    ${['manual', 'spend', 'receive', 'transfer', 'gst', 'opening'].includes(j.kind) && !j.doc_type && !j.reversed_by && can('accounts', 3) && html`<div class="foot"><${Btn} kind="d" onClick=${async () => { const why = await ask({ title: 'Reverse this entry?', text: 'A new, opposite entry is made. Both stay in the books.', input: 'Reason', yes: 'Reverse it', danger: true }); if (why !== null && why !== undefined) tried(change('journals.reverse', { id, reason: why }, { done: 'Entry reversed' })); }}>Reverse<//></div>`}</div>`}<//>`;
}

// ---- choices used by many forms ------------------------------------------------------------------------------
export const accountOptions = (f = () => true) => (app.lists?.accounts || []).filter(f).map((a) => ({ id: a.id, label: a.name, sub: `${a.code}, ${a.grp}` }));
export const moneyAccounts = () => (app.lists?.accounts || []).filter((a) => a.money).map((a) => [a.id, a.name]);
export const listOf = (k, label = 'name') => (app.lists?.[k] || []).map((x) => [x.id, x[label]]);
export const asOptions = (k) => (app.lists?.[k] || []).map((x) => ({ id: x.id, label: x.name, sub: x.code }));
export const states = () => app.session?.states || [];
export const gstRates = () => (cfg().gst_rates || []).map((r) => [r, pct(r)]);
export const MODES = ['Bank transfer', 'UPI', 'Cash', 'Card', 'Cheque'].map((x) => [x, x]);
export const useParties = (role) => { const r = useOp('parties.list', { role, limit: 5000 }); return useMemo(() => (r.data || []).map((p) => ({ id: p.id, label: p.name, sub: [p.code, p.phone, p.gstin].filter(Boolean).join(', '), row: p })), [r.data]); };
export const useItems = (kind) => { const r = useOp('items.list', { limit: 5000, ...(kind ? { kind } : {}) }); return useMemo(() => (r.data || []).map((i) => ({ id: i.id, label: i.name, sub: `${i.sku}${i.kind === 'stock' ? `, ${qty(i.qty)} ${i.unit} in stock` : ', service'}`, find: i.barcode, row: i })), [r.data]); };
