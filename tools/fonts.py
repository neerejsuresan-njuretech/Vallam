# Makes src/core/pdf-font.js (Inter, cut down to the letters a PDF needs) and the Malayalam word in the logo.
# Usage: python3 tools/fonts.py <folder with inter-ui> <anek-malayalam woff2>
import sys, io, zlib, base64, json
from fontTools import subset
from fontTools.ttLib import TTFont
inter, anek = sys.argv[1], sys.argv[2]
chars = [*range(0x20, 0x7f), *range(0xa0, 0x180), 0x20b9, 0x2013, 0x2014, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2026, 0x20ac, 0x2212, 0x00d7, 0x2713]
out = {}
for key, name in (('regular', 'Inter-Regular'), ('bold', 'Inter-SemiBold')):
    f = TTFont(f'{inter}/web/{name}.woff2')
    o = subset.Options(); o.layout_features = []; o.hinting = False; o.name_IDs = []; o.notdef_outline = True; o.glyph_names = False; o.drop_tables += ['GSUB', 'GPOS', 'GDEF', 'STAT', 'avar', 'fvar', 'gvar', 'HVAR', 'MVAR', 'meta', 'DSIG', 'kern']
    s = subset.Subsetter(o); s.populate(unicodes=chars); s.subset(f)
    f.flavor = None
    b = io.BytesIO(); f.save(b); raw = b.getvalue()
    f = TTFont(io.BytesIO(raw)); order = f.getGlyphOrder(); cmap = f.getBestCmap(); upm = f['head'].unitsPerEm; hmtx = f['hmtx']
    gid = {g: i for i, g in enumerate(order)}
    m = {}
    for c, g in cmap.items(): m[c] = [gid[g], round(hmtx[g][0] * 1000 / upm)]
    hh = f['hhea']; hd = f['head']; os2 = f['OS/2']
    k = 1000 / upm
    out[key] = dict(size=len(raw), data=base64.b64encode(zlib.compress(raw, 9)).decode(), map=' '.join(f'{c:x},{g:x},{w}' for c, (g, w) in sorted(m.items())),
        bbox=[round(x * k) for x in (hd.xMin, hd.yMin, hd.xMax, hd.yMax)], ascent=round(hh.ascent * k), descent=round(hh.descent * k), cap=round(getattr(os2, 'sCapHeight', 1490) * k))
    print(key, len(raw), len(out[key]['data']), len(m), file=sys.stderr)
open('src/core/pdf-font.js', 'w').write('// Inter (rsms.me/inter, SIL Open Font Licence), cut down to the letters a PDF needs. Made by tools/fonts.py.\nexport const FONTS = ' + json.dumps(out) + ';\n')
import uharfbuzz as hb
from fontTools.varLib import instancer
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
f = instancer.instantiateVariableFont(TTFont(anek), {'wght': 700}); f.flavor = None
b = io.BytesIO(); f.save(b)
font = hb.Font(hb.Face(b.getvalue())); buf = hb.Buffer(); buf.add_str('വള്ളം'); buf.guess_segment_properties(); hb.shape(font, buf)
gs = f.getGlyphSet(); order = f.getGlyphOrder(); pen = SVGPathPen(gs, ntos=lambda v: str(round(v))); x = 0; s = 100 / f['head'].unitsPerEm
for i, p in zip(buf.glyph_infos, buf.glyph_positions):
    gs[order[i.codepoint]].draw(TransformPen(pen, (s, 0, 0, -s, (x + p.x_offset) * s, 100 - p.y_offset * s))); x += p.x_advance
print(round(x * s), pen.getCommands())
