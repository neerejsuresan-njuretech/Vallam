// Starts the screens: the menu, search, company switcher, and which page goes with which address.
import { html, render, useState, useEffect, useRef, app, useApp, redraw, can, cfg, go, startRoutes, op, Icon, Btn, Link, Menu, Layers, Page, Panel } from './ui.js';
import { api } from './api.js';
import { Logo, SignIn, Join, Reset, NewCompany, Stuck, enter, openCompany } from './pages/auth.js';
import { Home } from './pages/home.js';
import * as T from './pages/trade.js';
import * as R from './pages/records.js';
import * as S from './pages/stock.js';
import * as A from './pages/accounts.js';
import * as P from './pages/staff.js';
import * as W from './pages/work.js';
import * as Q from './pages/reports.js';
import * as G from './pages/settings.js';

const doc = (type) => ({ '': () => html`<${T.DocList} type=${type}/>`, new: () => html`<${T.DocEdit} type=${type}/>`, ':id': (id) => html`<${T.DocView} type=${type} id=${id}/>`, ':id/edit': (id) => html`<${T.DocEdit} type=${type} id=${id}/>` });
const one = (list, item) => ({ '': () => html`<${list}/>`, ':id': (id) => html`<${item} id=${id}/>` });
const trade = (side) => ({ party: { '': () => html`<${R.PartyList} side=${side}/>`, ':id': (id) => html`<${R.PartyView} side=${side} id=${id}/>` }, pay: { '': () => html`<${T.PaymentList} side=${side}/>`, ':id': (id) => html`<${T.PaymentView} side=${side} id=${id}/>` } });
const any = (...m) => () => m.some((x) => can(x));
// key, name, icon, who sees it, then its pages: [address, name in the menu, screens, who sees it]
const MENU = [
  ['', 'Home', 'home', () => true, [['', null, { '': () => html`<${Home}/>` }]]],
  ['sales', 'Sales', 'sales', any('sales', 'accounts'), [['inv', 'Invoices', doc('inv')], ['counter', 'Counter sale', { '': () => html`<${T.Counter}/>` }, () => can('sales', 2)], ['quote', 'Quotations', doc('quote')], ['so', 'Orders', doc('so')], ['dn', 'Deliveries', doc('dn')], ['payments', 'Money received', trade('customer').pay], ['cn', 'Credit notes', doc('cn')], ['customers', 'Customers', trade('customer').party]]],
  ['purchases', 'Purchases', 'purchases', any('purchases', 'accounts'), [['bill', 'Bills', doc('bill')], ['po', 'Orders', doc('po')], ['grn', 'Goods receipts', doc('grn')], ['payments', 'Money paid', trade('supplier').pay], ['dbn', 'Debit notes', doc('dbn')], ['suppliers', 'Suppliers', trade('supplier').party]]],
  ['stock', 'Stock', 'stock', any('stock', 'sales', 'purchases', 'making'), [['items', 'Items', one(R.ItemList, R.ItemView)], ['entries', 'Stock entries', { ...one(S.Entries, S.EntryView), new: () => html`<${S.EntryNew}/>` }, () => can('stock')], ['reorder', 'Reorder', { '': () => html`<${S.Reorder}/>` }, () => can('stock')], ['warehouses', 'Warehouses', { '': () => html`<${S.Warehouses}/>` }, () => can('stock')]]],
  ['making', 'Manufacturing', 'making', any('making'), [['work', 'Work orders', one(S.WorkList, S.WorkView)], ['boms', 'Recipes', { ...one(S.Boms, S.BomEdit), new: () => html`<${S.BomEdit}/>` }]]],
  ['accounts', 'Accounts', 'accounts', any('accounts'), [['money', 'Cash and bank', { '': () => html`<${A.MoneyPage}/>` }], ['bank', 'Bank matching', { '': () => html`<${A.Bank}/>` }], ['daybook', 'Day book', { '': () => html`<${A.JournalList}/>` }], ['chart', 'Chart of accounts', { '': () => html`<${A.Chart}/>` }], ['gst', 'GST', { '': () => html`<${A.Gst}/>` }], ['budget', 'Budget', { '': () => html`<${A.Budget}/>` }]]],
  ['crm', 'Leads', 'crm', any('crm'), [['leads', null, one(W.Leads, W.Lead)]]],
  ['projects', 'Projects', 'projects', any('projects'), [['list', 'Projects', one(W.Projects, W.Project)], ['hours', 'Hours', { '': () => html`<${W.Hours}/>` }]]],
  ['staff', 'Staff', 'staff', () => can('staff') || can('payroll') || can('accounts', 3) || !!app.session?.me.employee_id, [['people', 'People', one(P.People, P.Person), () => can('staff') || can('payroll')], ['leave', 'Leave', { '': () => html`<${P.LeaveList}/>` }], ['attendance', 'Attendance', { '': () => html`<${P.Attendance}/>` }, () => can('staff')], ['payroll', 'Payroll', one(P.Payroll, P.PayRun), () => can('payroll')], ['claims', 'Expense claims', { '': () => html`<${P.Claims}/>` }]]],
  ['assets', 'Assets', 'assets', any('assets'), [['list', null, one(W.Assets, W.Asset)]]],
  ['reports', 'Reports', 'reports', any('reports', 'accounts', 'sales', 'purchases', 'stock'), [['', null, { '': () => html`<${Q.ReportHome}/>` }], ...[['profit', Q.Profit], ['balance', Q.Balance], ['cash', Q.Cash], ['trial', Q.Trial], ['ledger', Q.Ledger], ['budget', Q.BudgetReport], ['trade', Q.Trade], ['ageing', Q.Ageing], ['statement', Q.Statement], ['stock', Q.StockValue], ['moves', Q.Moves]].map(([k, C]) => [k, null, { '': () => html`<${C}/>` }])]],
  ['self', 'My work', 'self', any('self'), [['tasks', null, { '': () => html`<${P.Own}/>` }]]],
  ['admin', 'Settings', 'admin', any('admin'), [['company', null, { '': () => html`<${G.Company}/>` }], ['people', null, { '': () => html`<${G.PeopleTab}/>` }], ['roles', null, { '': () => html`<${G.Roles}/>` }], ['lists', null, { '': () => html`<${G.Lists}/>` }], ['import', null, { '': () => html`<${G.ImportTab}/>` }], ['backup', null, { '': () => html`<${G.Backup}/>` }], ['history', null, { '': () => html`<${G.HistoryTab}/>` }]]],
  ['account', null, null, () => true, [['', null, { '': () => html`<${G.Account}/>` }]]],
];
const pages = (m) => m[4].filter((p) => !p[3] || p[3]()), first = (m) => { const p = pages(m)[0]; return p?.[0] ? `${m[0]}/${p[0]}` : m[0]; };
function Screen() {
  const [a = '', b = '', c, d] = app.route.parts, m = MENU.find((x) => x[0] === a);
  if (m && !b && !m[4].some((p) => p[0] === '')) { const to = first(m); if (to !== a) { setTimeout(() => go(to, { replace: true })); return null; } }
  const p = m?.[4].find((x) => x[0] === b), s = p?.[2], view = s && (c === undefined ? s[''] : s[d ? `${c}/${d}` : c] || (/^\d+$/.test(c) && s[d ? `:id/${d}` : ':id']));
  if (!view) return html`<${Page} title="There’s nothing at this address"><${Link} to="">Go to the home page<//><//>`;
  if (!m[3]() || (p[3] && !p[3]())) return html`<${Page} title="Your role doesn’t open this page"><p>Your role here is ${app.session.me.role}. Someone who manages Settings can change it.</p><${Link} to="">Go to the home page<//><//>`;
  return html`<${Hold} key=${app.route.path + app.company}>${view(+c)}<//>`;
}
const Hold = ({ children }) => children;

function Side() {
  const at = app.route.parts[0] || '', [open, set] = useState(at);
  useEffect(() => set(at), [at]);
  return html`<div class=${`veil-side ${app.sideOpen ? 'show' : ''}`} onClick=${() => { app.sideOpen = false; redraw(); }}/><aside class=${`side ${app.sideOpen ? 'show' : ''}`}><div class="brand"><${Logo}/><div>Njure ERP<small>by Njure Tech</small></div></div><nav aria-label="Main">${MENU.filter((m) => m[1] && m[3]()).map((m) => {
    const subs = pages(m).filter((p) => p[1]);
    return html`<div key=${m[0]} class=${open === m[0] ? 'open' : ''}>${subs.length ? html`<button type="button" class=${at === m[0] ? 'on' : ''} aria-expanded=${open === m[0]} onClick=${() => set(open === m[0] ? null : m[0])}><${Icon} n=${m[2]}/>${m[1]}<span class="chev"><${Icon} n="right" size="15"/></span></button>${open === m[0] && html`<div class="sub">${subs.map((p) => html`<a href=${`#/${m[0]}/${p[0]}`} class=${at === m[0] && app.route.parts[1] === p[0] ? 'on' : ''} aria-current=${at === m[0] && app.route.parts[1] === p[0] ? 'page' : null}>${p[1]}</a>`)}</div>`}` : html`<a href=${`#/${m[0] ? first(m) : ''}`} class=${at === m[0] ? 'on' : ''} aria-current=${at === m[0] ? 'page' : null}><${Icon} n=${m[2]}/>${m[1]}</a>`}</div>`;
  })}</nav></aside>`;
}
function Find() {
  const [q, type] = useState(''), [list, set] = useState(null), [at, move] = useState(0), box = useRef(), n = useRef(0), clear = () => { type(''); set(null); };
  useEffect(() => { if (q.trim().length < 2) { set(null); return; } const k = ++n.current, t = setTimeout(() => op('search', { q: q.trim() }).then((r) => { if (k === n.current) { set(r); move(0); } }, () => {}), 200); return () => clearTimeout(t); }, [q]);
  useEffect(() => { const f = (e) => { if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))) { e.preventDefault(); box.current.querySelector('input').focus(); } }, g = (e) => { if (!box.current?.contains(e.target)) set(null); }; addEventListener('keydown', f); addEventListener('pointerdown', g); return () => { removeEventListener('keydown', f); removeEventListener('pointerdown', g); }; }, []);
  const key = (e) => { if (!list) return; if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); move((x) => Math.max(0, Math.min(list.length - 1, x + (e.key === 'ArrowDown' ? 1 : -1)))); } else if (e.key === 'Enter' && list[at]) { go(list[at].link); clear(); e.target.blur(); } else if (e.key === 'Escape') clear(); };
  return html`<div class="find" ref=${box}><${Icon} n="search"/><input type="search" placeholder="Find an invoice, customer, item…" aria-label="Find anything" value=${q} onInput=${(e) => type(e.target.value)} onKeyDown=${key}/>${list && html`<div class="drop">${list.map((x, i) => html`<a href=${'#/' + x.link} class=${i === at ? 'on' : ''} onClick=${clear}>${x.text}<small>${[x.kind, x.sub].filter(Boolean).join(', ')}</small></a>`)}${!list.length && html`<div class="none">Nothing found.</div>`}</div>`}</div>`;
}
const theme = (t) => { document.documentElement.dataset.theme = t; try { localStorage.setItem('erp-theme', t); } catch {} redraw(); };
const dark = () => (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
function Top() {
  const L = globalThis.NJURE_LOCAL, out = async () => { await api.auth('logout').catch(() => {}); app.me = null; app.session = null; app.company = null; redraw(); };
  return html`<header class="top"><button class="ic only-phone" aria-label="Menu" onClick=${() => { app.sideOpen = !app.sideOpen; redraw(); }}><${Icon} n="menu"/></button><${Find}/><span class="grow"/>${L?.tools && html`<${L.tools}/>`}
    ${!L && html`<div class="only-wide"><${Menu} icon="building" label="Company" text=${cfg().name.length > 26 ? cfg().name.slice(0, 25) + '…' : cfg().name}><${Companies}/><//></div>`}
    <button class="ic" aria-label=${dark() ? 'Light colours' : 'Dark colours'} onClick=${() => theme(dark() ? 'light' : 'dark')}><${Icon} n=${dark() ? 'sun' : 'moon'}/></button>
    ${!L && html`<${Menu} icon="self" label="You"><div class="t"><b style="color:var(--ink)">${app.session.me.name}</b><br/>${app.session.me.role}, ${cfg().name}</div><hr/><div class="only-phone"><${Companies}/><hr/></div><${Link} to="account"><${Icon} n="shield"/>Your account<//><button onClick=${out}><${Icon} n="out"/>Sign out</button><//>`}</header>`;
}
const Companies = () => html`${app.companies.map((c) => html`<button onClick=${() => { if (c.id !== app.company) { go('', { replace: true }); openCompany(c.id); } }}><${Icon} n=${c.id === app.company ? 'check' : 'building'}/>${c.name}</button>`)}${app.me.can_create && html`<button onClick=${() => { app.adding = true; redraw(); }}><${Icon} n="plus"/>Add a company</button>`}`;

function Shell() {
  return html`<div class="shell"><${Side}/><div class="main"><${Top}/>${(globalThis.NJURE_LOCAL || cfg().demo) && html`<div class="demo">${globalThis.NJURE_LOCAL?.note || 'This is a sample company. Everyone and everything in it is made up.'}</div>`}<main><${Screen}/></main></div></div>`;
}
let status = null, down = null;
function App() {
  useApp();
  const [a, token] = app.route.parts;
  if (down) return html`<div class="empty"><h2>The ERP can’t be reached</h2><p>${down.message}</p><${Btn} onClick=${boot}>Try again<//></div>`;
  if (!status) return html`<div class="load"/>`;
  return html`${app.busy > 0 && html`<div class="load"/>`}${a === 'reset' && token ? html`<${Reset} token=${token}/>` : a === 'join' && token ? html`<${Join} token=${token}/>` : !app.me ? html`<${SignIn} status=${status}/>` : app.adding || !app.companies.length ? html`<${NewCompany} cancel=${app.companies.length ? () => { app.adding = false; redraw(); } : null}/>` : app.stuck ? html`<${Stuck}/>` : app.session && app.lists ? html`<${Shell}/>` : html`<div class="load"/>`}<${Layers}/>`;
}
async function boot() {
  down = null;
  try { status = await api.auth('status'); await enter().catch((e) => { if (e.status !== 401) throw e; app.me = null; }); } catch (e) { down = e; }
  redraw();
}
try { const t = localStorage.getItem('erp-theme'); if (t === 'dark' || t === 'light') document.documentElement.dataset.theme = t; } catch {}
const at = document.getElementById('app');
at.textContent = '';
render(html`<${App}/>`, at);
startRoutes();
boot();
