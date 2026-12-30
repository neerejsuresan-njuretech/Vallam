// The phone app's first screen: open the company's own Vallam, or look around the sample company.
import { html, render, useState, useEffect, Icon, Btn, Note } from '../sample/public/js/ui.js';
import { Frame } from '../sample/public/js/pages/auth.js';

const A = globalThis.VallamApp;
function Start() {
  const [say, set] = useState(location.hash === '#offline' ? 'Your company’s Vallam can’t be reached. Check the phone’s internet, then try again.' : ''), [busy, wait] = useState(false), [at, type] = useState(() => { try { return localStorage.getItem('address') || ''; } catch { return ''; } });
  useEffect(() => { globalThis.vallamSays = (t) => { wait(false); set(t); }; }, []);
  const open = (e) => { e.preventDefault(); if (!at.trim()) { set('Type the address first.'); return; } set(''); wait(true); try { localStorage.setItem('address', at.trim()); } catch { /* it is typed again next time */ } A.open(at.trim()); };
  return html`<${Frame} title="Welcome aboard"><form onSubmit=${open} novalidate><div class="f"><label for="a">Your company’s Vallam address</label><input id="a" type="url" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="vallam.example.com" value=${at} onInput=${(e) => type(e.target.value)}/><p class="hint">Whoever set Vallam up can tell you.</p></div>${say && html`<${Note} kind="bad">${say}<//>`}<div class="foot"><button class="btn p" disabled=${busy}>${busy ? 'Looking for it…' : 'Open my company'}</button></div></form>
    <hr style="margin:20px 0;border:0;border-top:1px solid var(--line)"/><p class="mute" style="margin:0 0 12px">No address yet? Look around a made-up shop. It works without internet, and what you do stays on this phone.</p><${Btn} icon="play" onClick=${() => A.sample()}>Try the sample company<//><//>`;
}
document.getElementById('app').textContent = '';
render(html`<${Start}/>`, document.getElementById('app'));
