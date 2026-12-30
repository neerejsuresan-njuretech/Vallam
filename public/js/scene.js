// The picture behind the home page and the sign-in page: a snake boat on the backwaters. How far the
// boat has come shows how much of the month's sales goal is done. The sky follows the time of day.
import { html } from '../vendor/preact.js';
import { WORD } from './brand.js';

/** The boat in its square: the app's mark. */
export const Logo = ({ size = 34 }) => html`<svg viewBox="0 0 48 48" width=${size} height=${size} aria-hidden="true"><rect width="48" height="48" rx="12" fill="#0a5c63"/><circle cx="17" cy="16" r="6" fill="#ffb52e"/><path d="M4 38c5-2.4 8-2.4 13.500 0s8.500 2.400 13.500 0 8-2.400 13 0v10H4z" fill="#0fa3a3" opacity=".55"/><path d="M41 8c3.400 11-1 20.500-10.500 23.500C21.500 34.300 10 33 4.500 27c8 2.600 18 2.600 25 0C36.500 24.300 40 17 41 8z" fill="#fff"/><path d="M14 31l-4.500 9M21.500 32l-4.500 9M29 31l-4.500 9" stroke="#fff" stroke-width="2.600" stroke-linecap="round"/></svg>`;
export const Word = ({ h = 26 }) => html`<svg viewBox="-2 24 296 98" height=${h} aria-hidden="true"><path d=${WORD} fill="currentColor"/></svg>`;

const SKY = {
  morning: { sky: ['#8fd3e8', '#fde3b8'], sun: '#fff3cf', sunAt: [905, 100], far: '#5fa7a3', near: '#17665f', water: ['#5cb8bd', '#0c5f69'], ink: '#073b42', glow: '#fff6dd' },
  day: { sky: ['#4db6d6', '#c9f0ee'], sun: '#fff6c9', sunAt: [880, 86], far: '#57a69a', near: '#126355', water: ['#37a6b3', '#0a5964'], ink: '#05333b', glow: '#eafcff' },
  evening: { sky: ['#5a4b9b', '#ff9e5e'], sun: '#ffd27a', sunAt: [900, 104], far: '#7a5a86', near: '#2f2a55', water: ['#d9776a', '#2b3f72'], ink: '#fff', glow: '#ffc58a' },
  night: { sky: ['#0a1838', '#27406e'], sun: '#f3efd9', sunAt: [905, 92], far: '#1d3a5e', near: '#0a1f3a', water: ['#1f4a73', '#071a33'], ink: '#fff', glow: '#bcd3f5' },
};
export const partOfDay = (h = new Date().getHours()) => (h >= 5 && h < 11 ? 'morning' : h >= 11 && h < 16 ? 'day' : h >= 16 && h < 19 ? 'evening' : 'night');
export const inkOf = (p) => SKY[p].ink;

const Palm = ({ x, y, s = 1, lean = 1, fill }) => html`<g transform=${`translate(${x} ${y}) scale(${s * lean} ${s})`} fill=${fill}><path d="M-5 0C-3-50 8-100 34-140l7 4C20-98 9-50 8 0z"/>${[[-70, -8], [-52, -46], [-8, -66], [40, -52], [66, -10], [46, 26], [-44, 26]].map(([a, b]) => html`<path d=${`M37-138q${a * 0.45} ${b * 0.9 - 14} ${a} ${b + 12}q${-a * 0.36} ${-6} ${-a} ${-b - 12}z`}/>`)}</g>`;
/** The boat itself, 380 wide, its water line at y = 84. */
export function Boat({ still, colors = ['#2b1a12', '#f5b335'] }) {
  return html`<g class=${still ? '' : 'rowing'}>
    ${[[92, '#e4472f'], [226, '#f5a51e']].map(([x, c]) => html`<g transform=${`translate(${x} 66)`}><path d="M-1.500-62h3V0h-3z" fill="#6b4a2f"/><path d="M-27-46a27 23 0 0 1 54 0q-4.500 5-9 0-4.500 5-9 0-4.500 5-9 0-4.500 5-9 0-4.500 5-9 0-4.500 5-9 0z" fill=${c}/><path d="M-9-46C-9-56-5-66 0-69c5 3 9 13 9 23q-4.500 5-9 0-4.500 5-9 0z" fill="#fff" opacity=".3"/><circle cy="-70" r="2.600" fill="#f7d774"/></g>`)}
    ${Array.from({ length: 11 }, (_, i) => 62 + i * 25).map((x, i) => html`<g transform=${`translate(${x} 0)`}><path d="M-7 70c0-14 3-21 8-21s8 7 8 21z" fill="#fff"/><circle cx="2" cy="42" r="6" fill="#5b3a26"/><path d="M-4.200 39.500a6.300 6.300 0 0 1 12.400 0z" fill=${i % 2 ? '#e4472f' : '#f5a51e'}/><g class="oar"><path d="M6 56L-9 92" stroke="#c98d4f" stroke-width="3" stroke-linecap="round"/><path d="M-8 86l-7 15c-1 3 4 4 6 1l6-13z" fill="#e0a868"/></g></g>`)}
    <path d="M10 2C9 32 24 58 62 67c70 12 190 10 262-3 20-4 36-9 50-16-14 24-58 40-128 43C158 95 74 93 36 74 12 60 0 34 2 6z" fill=${colors[0]}/><path d="M10 2C9 32 24 58 62 67c70 12 190 10 262-3 20-4 36-9 50-16-3 5-7 9-12 13-90 20-226 22-304 11C22 64 6 36 6 4z" fill="#fff" opacity=".12"/>
    ${[[7, 10], [9, 20], [13, 30], [19, 40], [27, 49], [37, 57]].map(([x, y], i) => html`<circle cx=${x} cy=${y} r=${3 - i * 0.2} fill=${colors[1]}/>`)}<path d="M2 6C-1 0 4-5 9-1c3 3 1 7-1 6" fill="none" stroke=${colors[1]} stroke-width="3" stroke-linecap="round"/></g>`;
}
/** share is 0 to 1 along the course, or null for no course. */
/** tall is for a picture that is higher than it is wide, as beside the sign-in form. */
export function Scene({ part = partOfDay(), share = null, still, tall }) {
  const s = tall ? { ...SKY[part], sunAt: [600, 22] } : SKY[part], at = share === null ? 250 : 40 + Math.min(1, Math.max(0, share)) * 690, done = share !== null && share >= 1, k = `sc-${part}`;
  return html`<svg class="scene" viewBox=${tall ? '205 -180 470 480' : '0 0 1200 300'} preserveAspectRatio="xMidYMax slice" aria-hidden="true">
    <defs><linearGradient id=${k + 's'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color=${s.sky[0]}/><stop offset="1" stop-color=${s.sky[1]}/></linearGradient><linearGradient id=${k + 'w'} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color=${s.water[0]}/><stop offset="1" stop-color=${s.water[1]}/></linearGradient></defs>
    <path fill=${`url(#${k}s)`} d=${tall ? 'M0-900h1200v1090H0z' : 'M0 0h1200v190H0z'}/>${part === 'night' && html`<g fill="#fff" opacity=".8">${[[80, 30], [190, 62], [300, 22], [420, 54], [545, 26], [660, 70], [760, 30], [1010, 86], [1090, 34], [1150, 72]].map(([x, y], i) => html`<circle cx=${x} cy=${y} r=${i % 3 ? 1.4 : 2.2}/>`)}</g>`}
    <circle cx=${s.sunAt[0]} cy=${s.sunAt[1]} r="54" fill=${s.glow} opacity=".28"/><circle cx=${s.sunAt[0]} cy=${s.sunAt[1]} r="32" fill=${s.sun}/>${part === 'night' && html`<circle cx=${s.sunAt[0] + 13} cy=${s.sunAt[1] - 8} r="28" fill=${s.sky[0]} opacity=".55"/>`}
    <path fill=${s.far} d="M0 190v-22c60-14 96-34 150-28 44 5 70 20 118 14 60-8 84-34 146-30 52 3 72 26 130 26 62 0 92-30 156-26 48 3 78 24 128 20 60-5 90-30 150-24 74 7 128 34 222 26v44z" opacity=".75"/>
    ${[[330, 0.42, 1], [368, 0.34, -1], [610, 0.36, 1], [1010, 0.4, -1], [1044, 0.33, 1]].map(([x, z, l]) => html`<${Palm} x=${x} y=${172} s=${z} lean=${l} fill=${s.far}/>`)}
    <path fill=${`url(#${k}w)`} d="M0 186h1200v114H0z"/><g fill=${s.sun} opacity=".5">${[[192, 27], [203, 21], [216, 25], [230, 16], [246, 20], [264, 12]].map(([y, w], i) => html`<ellipse cx=${s.sunAt[0] + (i % 2 ? 5 : -4)} cy=${y} rx=${w} ry="2.600"/>`)}</g>
    <g stroke="#fff" stroke-width="2" stroke-linecap="round" opacity=".32">${[[70, 212, 60], [420, 204, 44], [590, 226, 70], [980, 214, 54], [240, 278, 80], [700, 284, 90], [1060, 270, 70]].map(([x, y, w]) => html`<path d=${`M${x} ${y}h${w}`}/>`)}</g>
    ${share !== null && html`<g>${Array.from({ length: 9 }, (_, i) => 90 + i * 118).map((x) => html`<ellipse cx=${x} cy="272" rx="5" ry="3" fill="#fff" opacity=".7"/>`)}<path d="M1104 128h4v112h-4z" fill="#fff"/><path d=${done ? 'M1108 130c22-9 34 9 58 0v34c-24 9-36-9-58 0z' : 'M1108 130c18-6 30 8 50 2v32c-20 6-32-8-50-2z'} fill="#e4472f"/><path d="M1096 240h20l-3 9h-14z" fill="#6b4a2f"/></g>`}
    <g class="boat" style=${`transform:translateX(${at}px)`}><ellipse cx="190" cy="250" rx="190" ry="9" fill=${s.water[1]} opacity=".45"/><g transform="translate(0 156)"><${Boat} still=${still}/></g><path d="M20 250q14-7 28 0t28 0 28 0 28 0 28 0 28 0 28 0 28 0 28 0 28 0 28 0 28 0v8H20z" fill=${s.water[1]} opacity=".5"/></g>
    <${Palm} x=${1172} y=${194} s=${0.92} lean=${-1} fill=${s.near}/><path fill=${s.near} d="M0 190c40-12 80-10 118 4 14 5 6 10-10 10H0zM1200 188c-34-10-70-8-104 5-12 5-6 9 8 9h96z"/></svg>`;
}
/** A small quiet boat for pages with nothing on them yet. */
export const Pier = () => html`<svg class="pier" viewBox="-10 -14 400 140" aria-hidden="true"><path d="M-10 92q20-9 40 0t40 0 40 0 40 0 40 0 40 0 40 0 40 0 40 0 40 0v34H-10z" fill="var(--tint)"/><g opacity=".9"><path d="M10 2C9 32 24 58 62 67c70 12 190 10 262-3 20-4 36-9 50-16-14 24-58 40-128 43C158 95 74 93 36 74 12 60 0 34 2 6z" fill="var(--m)"/>${[[7, 10], [9, 20], [13, 30], [19, 40], [27, 49], [37, 57]].map(([x, y]) => html`<circle cx=${x} cy=${y} r="2.600" fill="#ffc34d"/>`)}</g><path d="M0 104q20-9 40 0t40 0 40 0 40 0 40 0 40 0 40 0 40 0 40 0" fill="none" stroke="var(--m)" stroke-width="3" stroke-linecap="round" opacity=".4"/></svg>`;
