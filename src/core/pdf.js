// A small PDF writer: A4 pages, two weights of Inter, lines, boxes, QR codes and a JPEG logo.
// Measurements are in points from the top left of the page.
import { FONTS } from './pdf-font.js';
import { qrcode } from '../../public/vendor/qrcode.js';

const W = 595.28, H = 841.89;
const glyphs = Object.fromEntries(Object.entries(FONTS).map(([k, f]) => [k, new Map(f.map.split(' ').map((x) => { const [cp, gid, w] = x.split(','); return [parseInt(cp, 16), [parseInt(gid, 16), +w]]; }))]));
const SWAP = { 0x2010: 0x2d, 0x2011: 0x2d, 0x00a0: 0x20, 0x202f: 0x20, 0x2009: 0x20, 0x2212: 0x2d, 0x09: 0x20 };
const bytesOf = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const n2 = (v) => String(Math.round(v * 100) / 100), hex4 = (v) => v.toString(16).padStart(4, '0');
/** Letters the font doesn't hold: an accent is dropped where that leaves a letter it does hold, anything else shows as a box. */
function each(font, s, f) {
  const g = glyphs[font];
  for (const ch of String(s ?? '').normalize('NFC')) {
    let cp = ch.codePointAt(0); cp = SWAP[cp] ?? cp;
    const got = g.get(cp) || g.get(ch.normalize('NFD').codePointAt(0)) || (/\p{M}|\p{Cf}/u.test(ch) ? null : g.get(0x25a1) || g.get(0x3f));
    if (got) f(got, cp);
  }
}
export const covers = (s) => { for (const ch of String(s ?? '')) { const cp = ch.codePointAt(0); if (cp >= 32 && !SWAP[cp] && !glyphs.regular.has(cp) && !glyphs.regular.has(ch.normalize('NFD').codePointAt(0)) && !/\p{Cf}/u.test(ch)) return false; } return true; };
export function widthOf(s, size = 9, bold = false) { let w = 0; each(bold ? 'bold' : 'regular', s, ([, x]) => { w += x; }); return (w * size) / 1000; }
const rgb = (c) => { const v = parseInt(c.slice(1), 16); return [v >> 16, (v >> 8) & 255, v & 255].map((x) => n2(x / 255)).join(' '); };

export class Pdf {
  constructor({ title = '' } = {}) { this.title = title; this.pages = []; this.images = []; this.used = { regular: new Map(), bold: new Map() }; }
  page() { this.pages.push([]); this.imgs = new Set(); this.pages.at(-1).imgs = this.imgs; return this; }
  get c() { return this.pages[this.at ?? this.pages.length - 1]; }
  /** Writes on a page that is already done, such as its number. */
  on(i, fn) { this.at = i; fn(); this.at = null; }
  text(s, x, y, { size = 9, bold = false, color = '#17252a', align = 'l', width = 0 } = {}) {
    const font = bold ? 'bold' : 'regular', w = widthOf(s, size, bold); let out = '';
    each(font, s, ([gid], cp) => { out += hex4(gid); this.used[font].set(gid, cp); });
    if (align === 'r') x += width - w; else if (align === 'c') x += (width - w) / 2;
    if (out) this.c.push(`BT /${bold ? 'B' : 'R'} ${n2(size)} Tf ${rgb(color)} rg ${n2(x)} ${n2(H - y - size * 0.8)} Td <${out}> Tj ET`);
    return w;
  }
  /** Breaks text into lines that fit a width. */
  wrap(s, width, size = 9, bold = false) {
    const out = [];
    for (const para of String(s ?? '').split('\n')) {
      let line = '';
      for (let word of para.split(/ +/)) {
        const t = line ? `${line} ${word}` : word;
        if (widthOf(t, size, bold) <= width) { line = t; continue; }
        if (line) out.push(line);
        while (widthOf(word, size, bold) > width) { let k = word.length - 1; while (k > 1 && widthOf(word.slice(0, k), size, bold) > width) k--; out.push(word.slice(0, k)); word = word.slice(k); }
        line = word;
      }
      out.push(line);
    }
    return out;
  }
  /** Writes wrapped text and gives back where the next line starts. */
  block(s, x, y, width, o = {}) { const size = o.size || 9, lead = o.lead || size * 1.38; for (const l of this.wrap(s, width, size, o.bold)) { this.text(l, x, y, { ...o, width }); y += lead; } return y; }
  rect(x, y, w, h, fill) { this.c.push(`${rgb(fill)} rg ${n2(x)} ${n2(H - y - h)} ${n2(w)} ${n2(h)} re f`); }
  line(x1, y1, x2, y2, color = '#d5dfe0', w = 0.6) { this.c.push(`${rgb(color)} RG ${n2(w)} w ${n2(x1)} ${n2(H - y1)} m ${n2(x2)} ${n2(H - y2)} l S`); }
  qr(data, x, y, size) {
    const q = qrcode(0, data.length > 600 ? 'L' : 'M'); q.addData(data); q.make();
    const n = q.getModuleCount(), s = size / n; let out = '0 0 0 rg';
    for (let r = 0; r < n; r++) for (let c = 0, from = -1; c <= n; c++) { const on = c < n && q.isDark(r, c); if (on && from < 0) from = c; if (!on && from >= 0) { out += ` ${n2(x + from * s)} ${n2(H - y - (r + 1) * s)} ${n2((c - from) * s)} ${n2(s + 0.02)} re`; from = -1; } }
    this.c.push(out + ' f');
  }
  /** A JPEG given as base64. It is drawn inside the box, keeping its shape. Returns the height used. */
  jpeg(b64, x, y, maxW, maxH, right = false) {
    let i = this.images.findIndex((m) => m.b64 === b64);
    if (i < 0) { const b = bytesOf(b64), d = jpegSize(b); if (!d) return 0; i = this.images.push({ b64, bytes: b, ...d }) - 1; }
    const m = this.images[i], s = Math.min(maxW / m.w, maxH / m.h), w = m.w * s, h = m.h * s;
    this.imgs.add(i);
    this.c.push(`q ${n2(w)} 0 0 ${n2(h)} ${n2(right ? x + maxW - w : x)} ${n2(H - y - h)} cm /I${i} Do Q`);
    return h;
  }
  /** The finished file. */
  bytes() {
    const enc = new TextEncoder(), parts = [], at = []; let size = 0;
    const put = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.length; };
    const obj = (n, body, stream) => { at[n] = size; put(`${n} 0 obj\n`); put(body); if (stream) { put('\nstream\n'); put(stream); put('\nendstream'); } put('\nendobj\n'); };
    put('%PDF-1.7\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
    const fonts = ['regular', 'bold'], F = 4, I = F + fonts.length * 5, P = I + this.images.length;
    const utf16 = (s) => `<FEFF${[...String(s)].flatMap((c) => c.split('').map((u) => hex4(u.charCodeAt(0)))).join('')}>`;
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, `<< /Type /Pages /Count ${this.pages.length} /Kids [${this.pages.map((_, i) => `${P + i * 2} 0 R`).join(' ')}] >>`);
    obj(3, `<< /Title ${utf16(this.title)} /Producer (Vallam) >>`);
    fonts.forEach((k, i) => {
      const f = FONTS[k], n = F + i * 5, name = `VALLAM+Inter-${k === 'bold' ? 'SemiBold' : 'Regular'}`, wid = new Map([...glyphs[k].values()]), gids = [...this.used[k].keys()].sort((a, b) => a - b), map = gids.map((g) => { const cp = this.used[k].get(g); return `<${hex4(g)}> <${cp > 0xffff ? hex4(0xd800 + ((cp - 0x10000) >> 10)) + hex4(0xdc00 + ((cp - 0x10000) & 1023)) : hex4(cp)}>`; });
      let cm = '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Vallam def /CMapType 2 def 1 begincodespacerange <0000> <ffff> endcodespacerange\n';
      for (let j = 0; j < map.length; j += 100) cm += `${Math.min(100, map.length - j)} beginbfchar\n${map.slice(j, j + 100).join('\n')}\nendbfchar\n`;
      cm += 'endcmap CMapName currentdict /CMap defineresource pop end end';
      const data = bytesOf(f.data);
      obj(n, `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${n + 1} 0 R] /ToUnicode ${n + 4} 0 R >>`);
      obj(n + 1, `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${n + 2} 0 R /CIDToGIDMap /Identity /DW 600 /W [${gids.map((g) => `${g} [${wid.get(g)}]`).join(' ')}] >>`);
      obj(n + 2, `<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [${[].concat(f.bbox).join(' ')}] /ItalicAngle 0 /Ascent ${f.ascent} /Descent ${f.descent} /CapHeight ${f.cap} /StemV ${k === 'bold' ? 120 : 80} /FontFile2 ${n + 3} 0 R >>`);
      obj(n + 3, `<< /Length ${data.length} /Length1 ${f.size} /Filter /FlateDecode >>`, data);
      const t = enc.encode(cm); obj(n + 4, `<< /Length ${t.length} >>`, t);
    });
    this.images.forEach((m, i) => obj(I + i, `<< /Type /XObject /Subtype /Image /Width ${m.w} /Height ${m.h} /ColorSpace /${m.n === 1 ? 'DeviceGray' : m.n === 4 ? 'DeviceCMYK' : 'DeviceRGB'} /BitsPerComponent 8 /Filter /DCTDecode /Length ${m.bytes.length} >>`, m.bytes));
    this.pages.forEach((p, i) => {
      const s = enc.encode(p.join('\n')), x = [...p.imgs].map((k) => `/I${k} ${I + k} 0 R`).join(' ');
      obj(P + i * 2, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Contents ${P + i * 2 + 1} 0 R /Resources << /Font << /R ${F} 0 R /B ${F + 5} 0 R >>${x ? ` /XObject << ${x} >>` : ''} >> >>`);
      obj(P + i * 2 + 1, `<< /Length ${s.length} >>`, s);
    });
    const n = P + this.pages.length * 2, xref = size;
    put(`xref\n0 ${n}\n0000000000 65535 f \n`);
    for (let i = 1; i < n; i++) put(`${String(at[i]).padStart(10, '0')} 00000 n \n`);
    put(`trailer\n<< /Size ${n} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(size); let o = 0; for (const b of parts) { out.set(b, o); o += b.length; }
    return out;
  }
  base64() { const b = this.bytes(); let s = ''; for (let i = 0; i < b.length; i += 0x6000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x6000)); return btoa(s); }
}
function jpegSize(b) {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length;) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], n: b[i + 9] }; if (m === 0xff) { i++; continue; } if (m >= 0xd0 && m <= 0xd9) { i += 2; continue; } i += 2 + ((b[i + 2] << 8) | b[i + 3]); }
  return null;
}
