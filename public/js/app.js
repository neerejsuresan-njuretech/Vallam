// Starts the screens: the menu, search, company switcher, and which page goes with which address.
import { html, render, useState, useEffect, useRef, app, useApp, redraw, can, cfg, go, startRoutes, op, Icon, Btn, Link, open as openBox, Menu, Layers, Page, Panel, Chip, MODS, hue } from './ui.js';
import { api } from './api.js';
import { phone, bars } from './phone.js';
import { BRAND } from './brand.js';
import { Logo } from './scene.js';
import { SignIn, Join, Reset, Setup, NewCompany, Stuck, enter, openCompany } from './pages/auth.js';
import { Home, Overview, QUICK } from './pages/home.js';
import * as T from './pages/trade.js';
import * as R from './pages/records.js';
import * as S from './pages/stock.js';
import * as A from './pages/accounts.js';
import * as P from './pages/staff.js';
import * as W from './pages/work.js';
import * as Q from './pages/reports.js';
import * as G from './pages/settings.js';
import * as X from './pages/gst.js';
import * as M from './pages/mail.js';
import { Tax } from './pages/tax.js';
import { Console, Locked, Ending, Visit } from './pages/plan.js';

const doc = (type) => ({ '': () => html`<${T.DocList} type=${type}/>`, new: () => html`<${T.DocEdit} type=${type}/>`, ':id': (id) => html`<${T.DocView} type=${type} id=${id}/>`, ':id/edit': (id) => html`<${T.DocEdit} type=${type} id=${id}/>` });
const one = (list, item) => ({ '': () => html`<${list}/>`, ':id': (id) => html`<${item} id=${id}/>` });
const trade = (side) => ({ party: { '': () => html`<${R.PartyList} side=${side}/>`, ':id': (id) => html`<${R.PartyView} side=${side} id=${id}/>` }, pay: { '': () => html`<${T.PaymentList} side=${side}/>`, ':id': (id) => html`<${T.PaymentView} side=${side} id=${id}/>` } });
const any = (...m) => () => m.some((x) => can(x));
const over = (m) => ['', 'Overview', { '': () => html`<${Overview} m=${m}/>` }];
// key, who sees it, then its pages: [address, name in the menu, screens, who sees it]. Names, icons and colours are in mods.js.
export const MENU = [
  ['', () => true, [['', null, { '': () => html`<${Home}/>` }]]],
  ['sales', any('sales', 'accounts'), [over('sales'), ['inv', 'Invoices', doc('inv')], ['counter', 'Counter sale', { '': () => html`<${T.Counter}/>` }, () => can('sales', 2)], ['quote', 'Quotations', doc('quote')], ['so', 'Orders', doc('so')], ['dn', 'Deliveries', doc('dn')], ['payments', 'Money received', trade('customer').pay], ['cn', 'Credit notes', doc('cn')], ['customers', 'Customers', trade('customer').party]]],
  ['purchases', any('purchases', 'accounts'), [over('purchases'), ['bill', 'Bills', doc('bill')], ['po', 'Orders', doc('po')], ['grn', 'Goods receipts', doc('grn')], ['payments', 'Money paid', trade('supplier').pay], ['dbn', 'Debit notes', doc('dbn')], ['suppliers', 'Suppliers', trade('supplier').party]]],
  ['stock', any('stock', 'sales', 'purchases', 'making'), [[...over('stock'), () => can('stock')], ['items', 'Items', one(R.ItemList, R.ItemView)], ['entries', 'Stock entries', { ...one(S.Entries, S.EntryView), new: () => html`<${S.EntryNew}/>` }, () => can('stock')], ['reorder', 'Reorder', { '': () => html`<${S.Reorder}/>` }, () => can('stock')], ['warehouses', 'Warehouses', { '': () => html`<${S.Warehouses}/>` }, () => can('stock')]]],
  ['making', any('making'), [['work', 'Work orders', one(S.WorkList, S.WorkView)], ['boms', 'Recipes', { ...one(S.Boms, S.BomEdit), new: () => html`<${S.BomEdit}/>` }]]],
  ['accounts', any('accounts'), [over('accounts'), ['money', 'Cash and bank', { '': () => html`<${A.MoneyPage}/>` }], ['bank', 'Bank matching', { '': () => html`<${A.Bank}/>` }], ['daybook', 'Day book', { '': () => html`<${A.JournalList}/>` }], ['chart', 'Chart of accounts', { '': () => html`<${A.Chart}/>` }], ['gst', null, { '': () => { setTimeout(() => go('gst/figures', { replace: true })); return null; } }], ['budget', 'Budget', { '': () => html`<${A.Budget}/>` }]]],
  ['gst', any('accounts', 'sales', 'stock'), [['returns', 'Returns', { '': () => html`<${X.Returns}/>`, ':kind/:month': (k, m) => html`<${X.ReturnView} kind=${k} period=${m}/>` }, () => can('accounts')], ['einvoices', 'E-invoices', { '': () => html`<${X.EInvoices}/>` }], ['eway', 'E-way bills', { '': () => html`<${X.EWay}/>` }], ['match', 'Match with GSTR-2B', { '': () => html`<${X.Match2B}/>` }, () => can('accounts')], ['figures', 'Month’s figures', { '': () => html`<${A.Gst}/>` }, () => can('accounts')]]],
  ['crm', any('crm'), [['leads', null, one(W.Leads, W.Lead)]]],
  ['projects', any('projects'), [['list', 'Projects', one(W.Projects, W.Project)], ['tasks', 'All tasks', { '': () => html`<${W.AllTasks}/>` }], ['hours', 'Hours', { '': () => html`<${W.Hours}/>` }]]],
  ['staff', () => can('staff') || can('payroll') || can('accounts', 3) || !!app.session?.me.employee_id, [[...over('staff'), () => can('staff') || can('payroll')], ['people', 'People', one(P.People, P.Person), () => can('staff') || can('payroll')], ['leave', 'Leave', { '': () => html`<${P.LeaveList}/>` }], ['attendance', 'Attendance', { '': () => html`<${P.Attendance}/>` }, () => can('staff')], ['payroll', 'Payroll', one(P.Payroll, P.PayRun), () => can('payroll')], ['tax', 'Income tax', one(Tax, Tax), () => can('payroll')], ['claims', 'Expense claims', { '': () => html`<${P.Claims}/>` }]]],
  ['assets', any('assets'), [['list', null, one(W.Assets, W.Asset)]]],
  ['reports', any('reports', 'accounts', 'sales', 'purchases', 'stock'), [['', null, { '': () => html`<${Q.ReportHome}/>` }], ...[['profit', Q.Profit], ['balance', Q.Balance], ['cash', Q.Cash], ['trial', Q.Trial], ['ledger', Q.Ledger], ['budget', Q.BudgetReport], ['trade', Q.Trade], ['ageing', Q.Ageing], ['statement', Q.Statement], ['stock', Q.StockValue], ['moves', Q.Moves]].map(([k, C]) => [k, null, { '': () => html`<${C}/>` }])]],
  ['mail', () => ['sales', 'purchases', 'accounts', 'payroll', 'admin'].some((x) => can(x, 2)), [['sent', 'Outbox', { '': () => html`<${M.Outbox}/>` }], ['words', 'Wording', { '': () => html`<${M.Words}/>` }], ['setup', 'Set-up', { '': () => html`<${M.SetUp}/>` }, () => can('admin')]]],
  ['self', any('self'), [['tasks', null, { '': () => html`<${P.Own}/>` }], ['tax', null, { '': () => html`<${Tax} own=${true}/>` }]]],
  ['admin', any('admin'), [['company', null, { '': () => html`<${G.Company}/>` }], ['people', null, { '': () => html`<${G.PeopleTab}/>` }], ['roles', null, { '': () => html`<${G.Roles}/>` }], ['lists', null, { '': () => html`<${G.Lists}/>` }], ['import', null, { '': () => html`<${G.ImportTab}/>` }], ['backup', null, { '': () => html`<${G.Backup}/>` }], ['history', null, { '': () => html`<${G.HistoryTab}/>` }], ['plan', null, { '': () => html`<${G.Plan}/>` }, () => !!app.session?.plan && can('admin', 3)]]],
  ['account', () => true, [['', null, { '': () => html`<${G.Account}/>` }]]],
];
const title = (m) => MODS[m[0]][0];
const pages = (m) => m[2].filter((p) => !p[3] || p[3]()), first = (m) => { const p = pages(m)[0]; return p?.[0] ? `${m[0]}/${p[0]}` : m[0]; };
function Screen() {
  const [a = '', b = '', c, d] = app.route.parts, m = MENU.find((x) => x[0] === a);
  if (m && !b && !pages(m).some((p) => p[0] === '')) { const to = first(m); if (to !== a) { setTimeout(() => go(to, { replace: true })); return null; } }
  const p = m?.[2].find((x) => x[0] === b), s = p?.[2], view = s && (c === undefined ? s[''] : s[d ? `${c}/${d}` : c] || (/^\d+$/.test(c) && s[d ? `:id/${d}` : ':id']) || (!d ? s[':kind'] : s[':kind/:month']));
  if (!view) return html`<${Page} title="There’s nothing at this address"><${Link} to="">Go to the home page<//><//>`;
  if (!m[1]() || (p[3] && !p[3]())) return html`<${Page} title="Your role doesn’t open this page"><p>Your role here is ${app.session.me.role}. Someone who manages Settings can change it.</p><${Link} to="">Go to the home page<//><//>`;
  return html`<${Hold} key=${app.route.path + app.company}>${view(s[':kind'] || s[':kind/:month'] ? c : +c, d)}<//>`;
}
const Hold = ({ children }) => children;

function Side() {
  const at = app.route.parts[0] || '', [open, set] = useState(at);
  useEffect(() => set(at), [at]);
  return html`<div class=${`veil-side ${app.sideOpen ? 'show' : ''}`} onClick=${() => { app.sideOpen = false; redraw(); }}/><aside class=${`side ${app.sideOpen ? 'show' : ''}`}><div class="brand"><${Logo} size="40"/><div>${BRAND.name}<small>by ${BRAND.by}</small></div></div><nav aria-label="Main">${MENU.filter((m) => m[0] !== 'account' && m[1]()).map((m) => {
    const subs = pages(m).filter((p) => p[1]);
    return html`<div key=${m[0]} class=${open === m[0] ? 'open' : ''}>${subs.length ? html`<button type="button" class=${at === m[0] ? 'on' : ''} aria-expanded=${open === m[0]} onClick=${() => { if (open !== m[0]) go(first(m)); set(open === m[0] ? null : m[0]); }}><${Chip} m=${m[0]}/>${title(m)}<span class="chev"><${Icon} n="right" size="15"/></span></button>${open === m[0] && html`<div class="sub">${subs.map((p) => { const on = at === m[0] && (app.route.parts[1] || '') === p[0]; return html`<a href=${`#/${m[0]}${p[0] ? '/' + p[0] : ''}`} class=${on ? 'on' : ''} aria-current=${on ? 'page' : null}>${p[1]}</a>`; })}</div>`}` : html`<a href=${`#/${m[0] ? first(m) : ''}`} class=${at === m[0] ? 'on' : ''} aria-current=${at === m[0] ? 'page' : null}><${Chip} m=${m[0]}/>${title(m)}</a>`}</div>`;
  })}</nav></aside>`;
}
/** Pages and quick actions whose names fit what was typed. */
function places(q) {
  const w = q.toLowerCase().split(/\s+/).filter(Boolean), fits = (t) => w.every((x) => t.toLowerCase().includes(x)), out = [];
  for (const x of QUICK) if (x.ok() && fits(`${x.t} new add make`)) out.push({ link: x.to, text: x.t, kind: 'Do', sub: '', m: x.m });
  for (const m of MENU) if (m[1]()) for (const p of pages(m)) { const t = p[1] || (p[0] === '' || pages(m).filter((y) => y[1]).length === 0 ? title(m) : null); if (t && fits(`${title(m)} ${t}`)) out.push({ link: `${m[0]}${p[0] ? '/' + p[0] : ''}`, text: t === 'Overview' ? title(m) : t, kind: 'Go to', sub: t === title(m) || t === 'Overview' ? '' : title(m), m: m[0] }); }
  return out.filter((x, i) => out.findIndex((y) => y.link === x.link) === i).slice(0, 6);
}
function Find() {
  const [q, type] = useState(''), [list, set] = useState(null), [at, move] = useState(0), box = useRef(), n = useRef(0), clear = () => { type(''); set(null); };
  useEffect(() => { if (q.trim().length < 2) { set(null); return; } const k = ++n.current, t = setTimeout(() => op('search', { q: q.trim() }).then((r) => { if (k === n.current) { set([...places(q), ...r]); move(0); } }, () => {}), 200); return () => clearTimeout(t); }, [q]);
  useEffect(() => { const f = (e) => { if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))) { e.preventDefault(); box.current.querySelector('input').focus(); } }, g = (e) => { if (!box.current?.contains(e.target)) set(null); }; addEventListener('keydown', f); addEventListener('pointerdown', g); return () => { removeEventListener('keydown', f); removeEventListener('pointerdown', g); }; }, []);
  const key = (e) => { if (!list) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move((x) => Math.max(0, Math.min(list.length - 1, x + (e.key === 'ArrowDown' ? 1 : -1)))); } else if (e.key === 'Enter' && list[at]) { go(list[at].link); clear(); e.target.blur(); } else if (e.key === 'Escape') clear(); };
  return html`<div class="find" ref=${box}><${Icon} n="search"/><input type="search" placeholder="Find or do anything" aria-label="Find anything" value=${q} onInput=${(e) => type(e.target.value)} onKeyDown=${key}/>${list && html`<div class="drop">${list.map((x, i) => html`<a href=${'#/' + x.link} class=${i === at ? 'on' : ''} onClick=${clear}>${x.m !== undefined && html`<span style="float:left;margin:3px 11px 0 0"><${Chip} m=${x.m}/></span>`}${x.text}<small>${[x.kind, x.sub].filter(Boolean).join(', ')}</small></a>`)}${!list.length && html`<div class="none">Nothing found.</div>`}</div>`}</div>`;
}
const theme = (t) => { document.documentElement.dataset.theme = t; try { localStorage.setItem('erp-theme', t); } catch {} bars(dark()); redraw(); };
const dark = () => (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
function Top() {
  const L = globalThis.NJURE_LOCAL, out = async () => { await api.auth('logout').catch(() => {}); app.me = null; app.session = null; app.company = null; redraw(); };
  return html`<header class="top"><button class="ic only-phone" aria-label="Menu" onClick=${() => { app.sideOpen = !app.sideOpen; redraw(); }}><${Icon} n="menu"/></button><${Find}/><span class="grow"/>${L?.tools && html`<${L.tools}/>`}
    ${!L && html`<div class="only-wide"><${Menu} icon="building" label="Company" text=${cfg().name.length > 26 ? cfg().name.slice(0, 25) + '…' : cfg().name}><${Companies}/><//></div>`}
    <button class="ic" aria-label=${dark() ? 'Light colours' : 'Dark colours'} onClick=${() => theme(dark() ? 'light' : 'dark')}><${Icon} n=${dark() ? 'sun' : 'moon'}/></button>
    ${!L && html`<${Menu} icon="self" label="You"><div class="t"><b style="color:var(--ink)">${app.session.me.name}</b><br/>${app.session.me.role}, ${cfg().name}</div><hr/><div class="only-phone"><${Companies}/><hr/></div><${Link} to="account"><${Icon} n="shield"/>Your account<//>${app.me.operator && html`<${Link} to="console"><${Icon} n="eye"/>Console<//>`}${phone && html`<button onClick=${() => phone.home()}><${Icon} n="building"/>Change where this app connects</button>`}<button onClick=${out}><${Icon} n="out"/>Sign out</button><//>`}</header>`;
}
const Companies = () => html`${app.companies.map((c) => html`<button onClick=${() => { if (c.id !== app.company) { go('', { replace: true }); openCompany(c.id); } }}><${Icon} n=${c.id === app.company ? 'check' : 'building'}/>${c.name}</button>`)}${app.me.can_create && html`<button onClick=${() => { app.adding = true; redraw(); }}><${Icon} n="plus"/>Add a company</button>`}`;

/** The bar at the bottom of a phone: the two parts used most, the menu, and a button to add something. */
function Dock() {
  const at = app.route.parts[0] || '', mine = ['sales', 'stock', 'purchases', 'staff', 'projects', 'self'].map((k) => MENU.find((m) => m[0] === k)).filter((m) => m[1]()).slice(0, 2), can1 = QUICK.filter((q) => q.ok());
  const add = () => openBox('Make something new', (close) => html`<div class="launch">${can1.map((q) => html`<a href=${'#/' + q.to} style=${hue(q.m)} onClick=${() => close()}><${Chip} m=${q.m} n=${q.icon}/><b>${q.t}</b><small>${MODS[q.m][0]}</small></a>`)}</div>`);
  const b = (m) => html`<a href=${`#/${m[0] ? first(m) : ''}`} class=${at === m[0] ? 'on' : ''} aria-current=${at === m[0] ? 'page' : null}><${Icon} n=${MODS[m[0]][1]}/>${title(m)}</a>`;
  return html`<nav class="dock" aria-label="Quick">${b(MENU[0])}${mine[0] ? b(mine[0]) : html`<span/>`}${can1.length ? html`<button class="add" aria-label="Make something new" onClick=${add}><${Icon} n="plus"/></button>` : html`<span/>`}${mine[1] ? b(mine[1]) : html`<span/>`}<button onClick=${() => { app.sideOpen = !app.sideOpen; redraw(); }}><${Icon} n="menu"/>Menu</button></nav>`;
}
function Shell() {
  return html`<div class="shell"><${Side}/><div class="main" style=${hue(app.route.parts[0] || '')}><${Top}/>${(globalThis.NJURE_LOCAL || cfg().demo) && html`<div class="demo">${globalThis.NJURE_LOCAL?.note || 'This is a sample company. Everyone and everything in it is made up.'}</div>`}<${Visit}/><${Ending}/><main><${Screen}/></main></div></div><${Dock}/>`;
}
let status = null, down = null;
function App() {
  useApp();
  const [a, token] = app.route.parts;
  if (down) return html`<div class="empty"><h2>Vallam can’t be reached</h2><p>${down.message}</p><${Btn} onClick=${boot}>Try again<//></div>`;
  if (!status) return html`<div class="load"/>`;
  return html`${app.busy > 0 && html`<div class="load"/>`}${a === 'reset' && token ? html`<${Reset} token=${token}/>` : a === 'join' && token ? html`<${Join} token=${token}/>` : a === 'setup' && token && !app.me ? html`<${Setup} key=${token} code=${token} status=${status}/>` : !app.me ? html`<${SignIn} status=${status}/>` : a === 'console' && app.me.operator ? html`<${Console}/>` : app.adding || !app.companies.length ? html`<${NewCompany} cancel=${app.companies.length ? () => { app.adding = false; redraw(); } : null}/>` : app.stuck ? html`<${Stuck}/>` : app.session?.plan && app.session.plan.state !== 'ok' ? html`<${Locked}/>` : app.session && app.lists ? html`<${Shell}/>` : html`<div class="load"/>`}<${Layers}/>`;
}
async function boot() {
  down = null;
  try { status = await api.auth('status'); await enter().catch((e) => { if (e.status !== 401) throw e; app.me = null; }); } catch (e) { down = e; }
  redraw();
}
try { const t = localStorage.getItem('erp-theme'); if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t; } catch {}
bars(dark()); matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => bars(dark()));
if (!globalThis.NJURE_LOCAL && !phone && navigator.serviceWorker) navigator.serviceWorker.register('sw.js').catch(() => {}); // lets a phone or computer install it from the browser
const at = document.getElementById('app');
at.textContent = '';
render(html`<${App}/>`, at);
startRoutes();
addEventListener('online', () => { if (down) boot(); });
boot();
