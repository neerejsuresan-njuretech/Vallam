// The public pages: sends old links on to the app, draws the boat, and keeps the prices up to date.
const onward = () => { if (location.pathname === '/' && (location.hash.startsWith('#/') || globalThis.VallamApp)) location.replace('/app' + location.hash); };
onward(); addEventListener('hashchange', onward);
const $ = (s) => document.querySelectorAll(s);
let known = false; try { const c = localStorage.getItem('erp-company'); known = !!c && c !== 'trial'; } catch { /* storage is off */ }
if (known) $('[data-in]').forEach((a) => { a.textContent = 'Open Vallam'; });
if (document.querySelector('.front')) {
  import('/js/scene.js').then(async ({ Scene, partOfDay }) => {
    const { html, render } = await import('/vendor/preact.js'), box = document.getElementById('sky'), part = partOfDay();
    render(html`<${Scene} part=${part} share=${innerWidth < 700 ? 0.5 : 0.74} tall=${innerWidth < 700}/>`, box); document.querySelector('.front').classList.toggle('dim', part === 'night');
  }).catch(() => {});
  fetch('/api/plans').then((r) => r.json()).then((d) => {
    const n = (x) => x.toLocaleString('en-IN');
    for (const [k, p] of Object.entries(d.plans)) {
      const put = (w, t) => $(`[data-${w}="${k}"]`).forEach((e) => { e.textContent = t; });
      put('price', `₹${n(p.price / 100)}`); put('users', p.users === 1 ? '1 person' : p.users ? `Up to ${n(p.users)} people` : 'Any number of people'); put('invoices', p.invoices ? `${n(p.invoices)} invoices a month` : 'Any number of invoices');
    }
    if (d.gst) $('[data-gst]').forEach((e) => { e.textContent = `Prices are for one company, before ${d.gst}% GST.`; });
  }).catch(() => {});
}
