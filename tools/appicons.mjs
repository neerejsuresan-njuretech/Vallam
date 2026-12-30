// Draws every icon file from one drawing: node tools/appicons.mjs (needs playwright and CHROMIUM, the path of a browser)
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const BOAT = `<path d="M41 8c3.400 11-1 20.500-10.500 23.500C21.500 34.300 10 33 4.500 27c8 2.600 18 2.600 25 0C36.500 24.300 40 17 41 8z" fill="#fff"/><path d="M14 31l-4.500 9M21.500 32l-4.500 9M29 31l-4.500 9" stroke="#fff" stroke-width="2.600" stroke-linecap="round"/>`, SUN = '<circle cx="17" cy="16" r="6" fill="#ffb52e"/>';
const WAVE = (x0, x1) => { let d = `M${x0} 38`; for (let x = x0; x < x1; x += 13.5) d += 'c5-2.4 8.500-2.4 13.500 0'.replace(/c(.*)/, (x - x0) / 13.5 % 2 ? 'c5 2.4 8.500 2.4 13.500 0' : 'c$1'); return `<path d="${d}V90H${x0}z" fill="#0fa3a3" opacity=".55"/>`; };
const round = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><defs><clipPath id="c"><rect width="48" height="48" rx="12"/></clipPath></defs><g clip-path="url(#c)"><rect width="48" height="48" fill="#0a5c63"/>${SUN}${WAVE(-9.5, 60)}${BOAT}</g></svg>`;
// The full square, for phones that cut their own shape: the drawing stays inside the middle.
const full = (k, back = true) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">${back ? '<rect width="48" height="48" fill="#0a5c63"/>' : ''}<g transform="translate(24 24) scale(${k}) translate(-23.500 -24.500)">${SUN}${WAVE(-63.5, 110)}${BOAT}</g></svg>`;
const one = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><g transform="translate(24 24) scale(.56) translate(-23.500 -24.500)">${SUN.replace('#ffb52e', '#fff')}${BOAT}</g></svg>`;
writeFileSync(join(root, 'public/icon.svg'), round + '\n');
const b = await chromium.launch({ executablePath: process.env.CHROMIUM }), g = await b.newPage();
const draw = async (svg, size, file) => { mkdirSync(dirname(join(root, file)), { recursive: true }); await g.setViewportSize({ width: size, height: size }); await g.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`); await g.screenshot({ path: join(root, file), omitBackground: true }); };
await draw(round, 192, 'public/icons/192.png'); await draw(round, 512, 'public/icons/512.png'); await draw(full(.7), 512, 'public/icons/mask-512.png'); await draw(full(.86), 180, 'public/icons/apple-180.png');
for (const [d, s] of [['mdpi', 1], ['hdpi', 1.5], ['xhdpi', 2], ['xxhdpi', 3], ['xxxhdpi', 4]]) { const at = `android/res/mipmap-${d}`; await draw(round, 48 * s, `${at}/icon.png`); await draw(full(.56, false), 108 * s, `${at}/icon_front.png`); await draw(one, 108 * s, `${at}/icon_one.png`); }
await b.close();
