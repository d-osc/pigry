/** PowerPoint (.pptx) → Slides deck: reads the presentation, theme (colours, fonts and format scheme), slide masters
 * and layouts (backgrounds, colour-map overrides, decorative shapes and placeholder inheritance), text boxes, shapes,
 * lines/connectors, pictures, tables (with table styles, column widths and row heights), charts, SmartArt drawings,
 * groups, transitions, hidden slides, speaker notes and comments. Pure TypeScript — node tests import it directly. */
import {
  Package, XEl, all, attr, colorTheme, dataUrl, drawColor, emuPx, flag, imageKind, kid, kids, mimeOf, num, path,
  type ColorTheme,
} from '../../lib/ooxml.ts';
import { wordLine } from '../docs/docsFonts.ts';
import {
  PT, THEMES, emptyDeck, luminance, newId, normalizeDeck, roleLook, round1,
  type Align, type Background, type Cell, type ChartEl, type ChartKind, type ChartSeries, type Comment, type Deck,
  type El, type FillGrad, type ImageEl, type LayoutId, type LineEl, type Para, type Run, type ShadowLook, type ShapeEl, type ShapeKind,
  type Slide, type TableEl, type TextEl, type TextRole, type Theme, type TransitionKind, type VAlign,
} from './slides.ts';

export interface PptxImport { deck: Deck; warnings: string[] }
export interface PptxImportOptions { hasFont?: (name: string) => boolean }

/* ---------------- colour & theme helpers ---------------- */

type ClrMap = Record<string, string>;
const DEFAULT_CLRMAP: ClrMap = {
  bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2',
  accent1: 'accent1', accent2: 'accent2', accent3: 'accent3', accent4: 'accent4', accent5: 'accent5', accent6: 'accent6',
  hlink: 'hlink', folHlink: 'folHlink',
};
const COLOR_TAGS = new Set(['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr']);

function readClrMap(el: XEl | null | undefined, base: ClrMap = DEFAULT_CLRMAP): ClrMap {
  if (!el) return base;
  const out: ClrMap = { ...base };
  for (const k of Object.keys(DEFAULT_CLRMAP)) {
    const v = attr(el, k);
    if (v) out[k] = v;
  }
  return out;
}
function clrMapOf(root: XEl | null | undefined, inherited: ClrMap): ClrMap {
  const ovr = kid(root, 'clrMapOvr');
  const override = kid(ovr, 'overrideClrMapping');
  return override ? readClrMap(override, inherited) : inherited;
}
function findColorNode(el: XEl | null | undefined): XEl | null {
  if (!el) return null;
  if (COLOR_TAGS.has(el.n)) return el;
  return el.c.find((x) => COLOR_TAGS.has(x.n)) ?? null;
}
function colorAlpha(node: XEl): number {
  const a = kid(node, 'alpha');
  if (a) return Math.max(0, Math.min(1, num(a, 'val', 100_000) / 100_000));
  const am = kid(node, 'alphaMod');
  if (am) return Math.max(0, Math.min(1, num(am, 'val', 100_000) / 100_000));
  return 1;
}
function hexToRgba(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r},${g},${b},${Math.round(alpha * 100) / 100})`;
}
/** Resolves a DrawingML colour node or container through the slide's colour map, optional placeholder colour (`phClr`),
 * and any luminance/tint/shade/alpha transforms. */
function pptColor(el: XEl | null | undefined, theme: ColorTheme | null, clrMap: ClrMap, phClr?: string | null): string | null {
  const node = findColorNode(el);
  if (!node) return null;
  let target = node;
  if (node.n === 'schemeClr') {
    const val = attr(node, 'val');
    if (val === 'phClr') {
      if (!phClr || phClr === 'none' || !phClr.startsWith('#')) return phClr && phClr !== 'none' ? phClr : null;
      const synthetic = new XEl('srgbClr');
      synthetic.a = { val: phClr.slice(1) };
      synthetic.c = node.c;
      target = synthetic;
    } else if (clrMap[val] && clrMap[val] !== val) {
      const synthetic = new XEl('schemeClr');
      synthetic.a = { val: clrMap[val] };
      synthetic.c = node.c;
      target = synthetic;
    }
  }
  const hex = drawColor(target, theme);
  if (!hex) return null;
  const alpha = colorAlpha(node);
  if (alpha <= 0.005) return 'none';
  return alpha < 0.995 ? hexToRgba(hex, alpha) : hex;
}

interface FontGroup { latin: string; ea: string; cs: string; scripts: Record<string, string> }
interface ThemeData {
  name: string;
  colors: ColorTheme | null;
  major: FontGroup;
  minor: FontGroup;
  fillStyles: XEl[];
  bgFillStyles: XEl[];
  lnStyles: XEl[];
  effectStyles: XEl[];
}
const cleanFont = (name: string): string => name.trim().replace(/^['"]+|['"]+$/g, '').slice(0, 80);

function readFontGroup(el: XEl | null | undefined, fallback: string): FontGroup {
  const scripts: Record<string, string> = {};
  for (const f of kids(el, 'font')) {
    const s = attr(f, 'script'), face = cleanFont(attr(f, 'typeface'));
    if (s && face) scripts[s] = face;
  }
  return {
    latin: cleanFont(attr(kid(el, 'latin'), 'typeface')) || fallback,
    ea: cleanFont(attr(kid(el, 'ea'), 'typeface')),
    cs: cleanFont(attr(kid(el, 'cs'), 'typeface')),
    scripts,
  };
}
function loadTheme(pkg: Package, part: string | null): ThemeData {
  const root = part ? pkg.xml(part) : null;
  const elems = kid(root, 'themeElements');
  const fs = kid(elems, 'fontScheme');
  const fmt = kid(elems, 'fmtScheme');
  return {
    name: attr(root, 'name') || 'Imported Theme',
    colors: colorTheme(root),
    major: readFontGroup(kid(fs, 'majorFont'), 'Calibri'),
    minor: readFontGroup(kid(fs, 'minorFont'), 'Calibri'),
    fillStyles: kid(fmt, 'fillStyleLst')?.c ?? [],
    bgFillStyles: kid(fmt, 'bgFillStyleLst')?.c ?? [],
    lnStyles: kid(fmt, 'lnStyleLst')?.c ?? [],
    effectStyles: kid(fmt, 'effectStyleLst')?.c ?? [],
  };
}

function scriptCode(ch: string): string {
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 0x0E00 && c <= 0x0E7F) return 'Thai';
  if ((c >= 0x0600 && c <= 0x06FF) || (c >= 0x0750 && c <= 0x077F) || (c >= 0xFB50 && c <= 0xFDFF) || (c >= 0xFE70 && c <= 0xFEFF)) return 'Arab';
  if ((c >= 0x0590 && c <= 0x05FF) || (c >= 0xFB1D && c <= 0xFB4F)) return 'Hebr';
  if (c >= 0x0E80 && c <= 0x0EFF) return 'Laoo';
  if (c >= 0x1780 && c <= 0x17FF) return 'Khmr';
  if (c >= 0x0900 && c <= 0x097F) return 'Deva';
  return '';
}
function charScript(ch: string): 'latin' | 'ea' | 'cs' {
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 0x0590 && c <= 0x0EFF) return 'cs';
  if ((c >= 0x1780 && c <= 0x17FF) || (c >= 0xFB1D && c <= 0xFEFF)) return 'cs';
  if ((c >= 0x3000 && c <= 0x9FFF) || (c >= 0xAC00 && c <= 0xD7AF) || (c >= 0xF900 && c <= 0xFAFF) || (c >= 0xFF00 && c <= 0xFFEF)) return 'ea';
  return 'latin';
}
/** What a missing font is shown in: the font Office itself falls back to for its own fonts, then the nearest Windows font
 * of the same kind. */
const FONT_FALLBACK: Record<string, string> = {
  'aptos': 'Calibri', 'aptos display': 'Calibri', 'aptos narrow': 'Calibri', 'calibri light': 'Calibri',
  'helvetica neue': 'Arial', 'helvetica': 'Arial', 'sf pro': 'Segoe UI', 'sf pro display': 'Segoe UI', 'sf pro text': 'Segoe UI',
  'avenir': 'Segoe UI', 'avenir next': 'Segoe UI', 'futura': 'Century Gothic', 'gill sans': 'Trebuchet MS', 'gill sans mt': 'Trebuchet MS',
  'franklin gothic book': 'Arial', 'franklin gothic medium': 'Arial', 'century gothic': 'Arial', 'perpetua': 'Georgia', 'rockwell': 'Arial Black',
  'brush script mt': 'Segoe Script', 'lucida console': 'Consolas', 'menlo': 'Consolas', 'monaco': 'Consolas', 'andale mono': 'Consolas',
};
function installed(hasFont: PptxImportOptions['hasFont'], name: string): boolean { return !!name && (!hasFont || hasFont(name)); }
function resolveThemeFont(face: string | undefined, theme: ThemeData, hasFont?: (name: string) => boolean, code = ''): string | undefined {
  if (!face) return undefined;
  let f = cleanFont(face);
  if (f === '+mj-lt') f = theme.major.latin;
  else if (f === '+mn-lt') f = theme.minor.latin;
  else if (f === '+mj-ea') f = theme.major.ea || theme.major.latin;
  else if (f === '+mn-ea') f = theme.minor.ea || theme.minor.latin;
  else if (f === '+mj-cs') f = theme.major.cs || (code && theme.major.scripts[code]) || theme.major.latin;
  else if (f === '+mn-cs') f = theme.minor.cs || (code && theme.minor.scripts[code]) || theme.minor.latin;
  if (!f) return undefined;
  if (installed(hasFont, f)) return f;
  const alt = FONT_FALLBACK[f.toLowerCase()];
  if (alt && installed(hasFont, alt)) return alt;
  // A font without the glyphs of the script: the theme's font for that script (PowerPoint's font linking).
  const scriptFont = code ? theme.minor.scripts[code] : undefined;
  if (scriptFont && installed(hasFont, scriptFont)) return scriptFont;
  return installed(hasFont, 'Arial') ? 'Arial' : f;
}

/* ---------------- fills, lines & effects ---------------- */

interface FillResult { fill?: string; grad?: FillGrad; image?: { src: string; fit: ImageEl['fit'] }; none?: boolean }

function mediaUrl(pkg: Package, ownerPart: string, blip: XEl | null | undefined, warn: (m: string) => void): string | null {
  if (!blip) return null;
  // Prefer an embedded raster or SVG blip.
  const rid = attr(blip, 'r:embed') || attr(blip, 'embed') || attr(blip, 'r:link') || attr(blip, 'link');
  if (!rid) return null;
  const part = pkg.target(ownerPart, rid);
  if (!part) return null;
  const kind = imageKind(part);
  if (kind === 'metafile') {
    // Check if an SVG blip extension accompanies the metafile.
    const svgBlip = all(blip, 'svgBlip')[0];
    const svgId = attr(svgBlip, 'r:embed') || attr(svgBlip, 'embed');
    const svgPart = svgId ? pkg.target(ownerPart, svgId) : null;
    if (svgPart) {
      const sb = pkg.bytes(svgPart);
      if (sb?.length) return dataUrl('image/svg+xml', sb);
    }
    warn('Windows metafile (.emf/.wmf) pictures cannot be drawn in the browser and were replaced by placeholders');
    return null;
  }
  const bytes = pkg.bytes(part);
  if (!bytes?.length) return null;
  return dataUrl(mimeOf(part), bytes);
}

function gradOf(gradEl: XEl, theme: ColorTheme | null, clrMap: ClrMap, phClr?: string | null): FillGrad | null {
  const stops = kids(kid(gradEl, 'gsLst'), 'gs')
    .map((gs) => ({ pos: num(gs, 'pos', 0), color: pptColor(gs, theme, clrMap, phClr) }))
    .filter((s): s is { pos: number; color: string } => !!s.color && s.color !== 'none')
    .sort((a, b) => a.pos - b.pos);
  if (!stops.length) return null;
  const from = stops[0].color;
  const to = stops[stops.length - 1].color;
  const lin = kid(gradEl, 'lin');
  const angle = lin ? Math.round(((num(lin, 'ang', 0) / 60_000) + 90) % 360) : 180;
  return { from, to, angle };
}

function fillOf(container: XEl | null | undefined, pkg: Package, ownerPart: string, theme: ColorTheme | null, clrMap: ClrMap, warn: (m: string) => void, phClr?: string | null): FillResult | null {
  if (!container) return null;
  if (kid(container, 'noFill')) return { none: true };
  const solid = kid(container, 'solidFill');
  if (solid) {
    const c = pptColor(solid, theme, clrMap, phClr);
    if (c === 'none') return { none: true };
    if (c) return { fill: c };
  }
  const gf = kid(container, 'gradFill');
  if (gf) {
    const g = gradOf(gf, theme, clrMap, phClr);
    if (g) return { grad: g };
  }
  const bf = kid(container, 'blipFill');
  if (bf) {
    const src = mediaUrl(pkg, ownerPart, kid(bf, 'blip'), warn);
    if (src) return { image: { src, fit: kid(bf, 'tile') ? 'cover' : 'cover' } };
  }
  const pf = kid(container, 'pattFill');
  if (pf) {
    const c = pptColor(kid(pf, 'fgClr'), theme, clrMap, phClr) ?? pptColor(kid(pf, 'bgClr'), theme, clrMap, phClr);
    if (c && c !== 'none') return { fill: c };
  }
  return null;
}

interface LineResult { stroke?: string; strokeW?: number; dash?: boolean; start?: LineEl['start']; end?: LineEl['end']; none?: boolean }
const arrowKind = (el: XEl | null): LineEl['start'] => {
  const t = attr(el, 'type');
  if (!t || t === 'none') return 'none';
  if (t === 'oval' || t === 'diamond') return 'dot';
  return 'arrow';
};
function lineOf(ln: XEl | null | undefined, theme: ColorTheme | null, clrMap: ClrMap, phClr?: string | null): LineResult | null {
  if (!ln) return null;
  if (kid(ln, 'noFill')) return { none: true };
  let stroke: string | undefined;
  const solid = kid(ln, 'solidFill');
  if (solid) {
    const c = pptColor(solid, theme, clrMap, phClr);
    if (c === 'none') return { none: true };
    if (c) stroke = c;
  } else {
    const gf = kid(ln, 'gradFill');
    if (gf) stroke = gradOf(gf, theme, clrMap, phClr)?.from;
  }
  const wEmu = attr(ln, 'w') ? num(ln, 'w', 0) : undefined;
  const strokeW = wEmu !== undefined ? Math.max(0.5, round1(emuPx(wEmu))) : undefined;
  const dashEl = kid(ln, 'prstDash');
  const dash = dashEl ? attr(dashEl, 'val', 'solid') !== 'solid' : kid(ln, 'custDash') ? true : undefined;
  const head = kid(ln, 'headEnd');
  const tail = kid(ln, 'tailEnd');
  if (!stroke && strokeW === undefined && dash === undefined && !head && !tail) return null;
  return {
    ...(stroke ? { stroke } : {}),
    ...(strokeW !== undefined ? { strokeW } : {}),
    ...(dash !== undefined ? { dash } : {}),
    ...(head ? { start: arrowKind(head) } : {}),
    ...(tail ? { end: arrowKind(tail) } : {}),
  };
}
function mergeLine(base: LineResult | null, over: LineResult | null): LineResult | null {
  if (over?.none) return { none: true };
  if (!over) return base;
  if (!base || base.none) return over;
  return { ...base, ...over };
}
/** The drop shadow of an effect list (offset, blur and opacity), as PowerPoint's own theme styles and Shadow buttons write it. */
function shadowLookOf(effectLst: XEl | null | undefined): ShadowLook | undefined {
  const sh = kid(effectLst, 'outerShdw');
  if (!sh) return undefined;
  const dist = emuPx(num(sh, 'dist', 0)), dir = (num(sh, 'dir', 5_400_000) / 60_000) * (Math.PI / 180);
  const color = kid(sh, 'srgbClr') ?? kid(sh, 'schemeClr') ?? kid(sh, 'prstClr');
  const alpha = color ? colorAlpha(color) : 0.4;
  return { x: round1(dist * Math.cos(dir)), y: round1(dist * Math.sin(dir)), blur: round1(emuPx(num(sh, 'blurRad', 0)) * 0.5), alpha: Math.round(alpha * 100) / 100 };
}

function styleResolve(styleEl: XEl | null | undefined, pkg: Package, ownerPart: string, th: ThemeData, clrMap: ClrMap, warn: (m: string) => void): {
  fill: FillResult | null; line: LineResult | null; shadow: boolean; shadowLook?: ShadowLook; fontColor?: string; fontKind?: 'major' | 'minor';
} {
  if (!styleEl) return { fill: null, line: null, shadow: false };
  let fill: FillResult | null = null;
  const fillRef = kid(styleEl, 'fillRef');
  if (fillRef) {
    const idx = num(fillRef, 'idx', 0);
    if (idx === 0) fill = { none: true };
    else {
      const phClr = pptColor(fillRef, th.colors, clrMap);
      const list = idx >= 1001 ? th.bgFillStyles : th.fillStyles;
      const def = list[idx >= 1001 ? idx - 1001 : idx - 1];
      if (def) {
        const wrap = new XEl('wrap');
        wrap.c = [def];
        fill = fillOf(wrap, pkg, ownerPart, th.colors, clrMap, warn, phClr);
      } else if (phClr && phClr !== 'none') fill = { fill: phClr };
    }
  }
  let line: LineResult | null = null;
  const lnRef = kid(styleEl, 'lnRef');
  if (lnRef) {
    const idx = num(lnRef, 'idx', 0);
    if (idx === 0) line = { none: true };
    else {
      const phClr = pptColor(lnRef, th.colors, clrMap);
      const def = th.lnStyles[idx - 1];
      line = def ? lineOf(def, th.colors, clrMap, phClr) : phClr && phClr !== 'none' ? { stroke: phClr, strokeW: 1 } : null;
    }
  }
  let shadow: ShadowLook | undefined;
  const effRef = kid(styleEl, 'effectRef');
  if (effRef) {
    const idx = num(effRef, 'idx', 0);
    if (idx > 0) shadow = shadowLookOf(kid(th.effectStyles[idx - 1], 'effectLst'));
  }
  const fontRef = kid(styleEl, 'fontRef');
  const fColor = fontRef ? pptColor(fontRef, th.colors, clrMap) : null;
  const fIdx = attr(fontRef, 'idx');
  return {
    fill, line, shadow: !!shadow, ...(shadow ? { shadowLook: shadow } : {}),
    ...(fColor && fColor !== 'none' ? { fontColor: fColor } : {}),
    ...(fIdx === 'major' || fIdx === 'minor' ? { fontKind: fIdx } : {}),
  };
}

/* ---------------- text style cascade ---------------- */

interface RunFmt {
  size?: number; b?: boolean; i?: boolean; u?: boolean; s?: boolean; sup?: boolean; sub?: boolean;
  color?: string; hl?: string; latin?: string; ea?: string; cs?: string; link?: string;
}
interface LvlFmt {
  align?: Align; marL?: number; indent?: number;
  lnSpcPct?: number; lnSpcPts?: number;
  spcBefPts?: number; spcBefPct?: number; spcAftPts?: number; spcAftPct?: number;
  bulletMode?: 'none' | 'char' | 'num'; bulletChar?: string; bulletFont?: string; bulletColor?: string; bulletStart?: number;
  rPr: RunFmt;
}
type LstStyle = (LvlFmt | undefined)[]; // 0 = defPPr, 1..9 = lvl1..lvl9

function readRunFmt(el: XEl | null | undefined, pkg: Package, ownerPart: string, th: ThemeData, clrMap: ClrMap): RunFmt {
  if (!el) return {};
  const out: RunFmt = {};
  if (attr(el, 'sz')) { const sz = num(el, 'sz', 0); if (sz > 0) out.size = round1(sz / 100); }
  if (attr(el, 'b') !== '') out.b = flag(el, 'b');
  if (attr(el, 'i') !== '') out.i = flag(el, 'i');
  const u = attr(el, 'u');
  if (u) out.u = u !== 'none';
  const strike = attr(el, 'strike');
  if (strike) out.s = strike !== 'noStrike';
  if (attr(el, 'baseline')) {
    const bl = num(el, 'baseline', 0);
    if (bl > 0) { out.sup = true; out.sub = false; }
    else if (bl < 0) { out.sub = true; out.sup = false; }
    else { out.sup = false; out.sub = false; }
  }
  const solid = kid(el, 'solidFill');
  if (solid) {
    const c = pptColor(solid, th.colors, clrMap);
    if (c && c !== 'none') out.color = c;
  } else {
    const gf = kid(el, 'gradFill');
    if (gf) { const c = gradOf(gf, th.colors, clrMap)?.from; if (c) out.color = c; }
  }
  const hl = kid(el, 'highlight');
  if (hl) { const c = pptColor(hl, th.colors, clrMap); if (c && c !== 'none') out.hl = c; }
  const latin = attr(kid(el, 'latin'), 'typeface'); if (latin) out.latin = latin;
  const ea = attr(kid(el, 'ea'), 'typeface'); if (ea) out.ea = ea;
  const cs = attr(kid(el, 'cs'), 'typeface'); if (cs) out.cs = cs;
  const hlink = kid(el, 'hlinkClick');
  if (hlink) {
    const rid = attr(hlink, 'r:id') || attr(hlink, 'id');
    const rel = rid ? pkg.rels(ownerPart).find((r) => r.id === rid) : undefined;
    if (rel?.external && rel.target) out.link = rel.target;
  }
  return out;
}
function mergeRunFmt(base: RunFmt, over: RunFmt | undefined): RunFmt {
  if (!over) return base;
  const out: RunFmt = { ...base };
  for (const [k, v] of Object.entries(over) as [keyof RunFmt, unknown][]) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

const ALGN_MAP: Record<string, Align> = { l: 'left', ctr: 'center', r: 'right', just: 'justify', justLow: 'justify', dist: 'justify', thaiDist: 'justify' };

/** Wingdings / Symbol Private Use Area (and ASCII-encoded Wingdings) bullets → standard Unicode glyphs. */
const PUA_BULLET: Record<number, string> = {
  0xF0B7: '•', 0xF0A7: '▪', 0xF0A8: '▫', 0xF0D8: '➢', 0xF0FC: '✓', 0xF076: '❖', 0xF075: '◆',
  0xF071: '❏', 0xF06E: '■', 0xF06C: '●', 0xF0A1: '○', 0xF0E0: '➔', 0xF0D0: '◆', 0xF02D: '–', 0xF02A: '✱',
};
const WINGDING_ASCII: Record<string, string> = { l: '•', n: '▪', q: '▫', v: '❖', u: '◆', '§': '▪', '¨': '▫', 'ü': '✓', 'Ø': '➢', 'à': '➔' };
function cleanBullet(ch: string, font?: string): string {
  if (!ch) return '•';
  const cp = ch.codePointAt(0) ?? 0;
  if (PUA_BULLET[cp]) return PUA_BULLET[cp];
  if (cp >= 0xF000 && cp <= 0xF0FF) return '•';
  if (font && /wingdings|webdings|symbol/i.test(font) && WINGDING_ASCII[ch]) return WINGDING_ASCII[ch];
  return ch;
}

function readLvlFmt(el: XEl | null | undefined, pkg: Package, ownerPart: string, th: ThemeData, clrMap: ClrMap): LvlFmt {
  if (!el) return { rPr: {} };
  const out: LvlFmt = { rPr: readRunFmt(kid(el, 'defRPr'), pkg, ownerPart, th, clrMap) };
  const algn = attr(el, 'algn');
  if (ALGN_MAP[algn]) out.align = ALGN_MAP[algn];
  if (attr(el, 'marL') !== '') out.marL = round1(emuPx(num(el, 'marL', 0)));
  if (attr(el, 'indent') !== '') out.indent = round1(emuPx(num(el, 'indent', 0)));
  const lnSpc = kid(el, 'lnSpc');
  if (lnSpc) {
    const pct = kid(lnSpc, 'spcPct'); if (pct) out.lnSpcPct = num(pct, 'val', 100_000) / 100_000;
    const pts = kid(lnSpc, 'spcPts'); if (pts) out.lnSpcPts = num(pts, 'val', 0) / 100;
  }
  const spcBef = kid(el, 'spcBef');
  if (spcBef) {
    const pts = kid(spcBef, 'spcPts'); if (pts) out.spcBefPts = num(pts, 'val', 0) / 100;
    const pct = kid(spcBef, 'spcPct'); if (pct) out.spcBefPct = num(pct, 'val', 0) / 100_000;
  }
  const spcAft = kid(el, 'spcAft');
  if (spcAft) {
    const pts = kid(spcAft, 'spcPts'); if (pts) out.spcAftPts = num(pts, 'val', 0) / 100;
    const pct = kid(spcAft, 'spcPct'); if (pct) out.spcAftPct = num(pct, 'val', 0) / 100_000;
  }
  const buFont = attr(kid(el, 'buFont'), 'typeface');
  if (buFont) out.bulletFont = buFont;
  const buClr = kid(el, 'buClr');
  if (buClr) { const c = pptColor(buClr, th.colors, clrMap); if (c && c !== 'none') out.bulletColor = c; }
  if (kid(el, 'buNone')) out.bulletMode = 'none';
  else if (kid(el, 'buAutoNum')) {
    out.bulletMode = 'num';
    const sa = num(kid(el, 'buAutoNum'), 'startAt', 0);
    if (sa >= 1) out.bulletStart = sa;
  } else if (kid(el, 'buChar')) {
    out.bulletMode = 'char';
    out.bulletChar = attr(kid(el, 'buChar'), 'char', '•');
  } else if (kid(el, 'buBlip')) {
    out.bulletMode = 'char';
    out.bulletChar = '•';
  }
  return out;
}
function mergeLvlFmt(base: LvlFmt, over: LvlFmt | undefined): LvlFmt {
  if (!over) return base;
  const out: LvlFmt = { ...base, rPr: mergeRunFmt(base.rPr, over.rPr) };
  for (const [k, v] of Object.entries(over) as [keyof LvlFmt, unknown][]) {
    if (k === 'rPr' || v === undefined) continue;
    (out as unknown as Record<string, unknown>)[k] = v;
  }
  if (over.lnSpcPct !== undefined) delete out.lnSpcPts;
  if (over.lnSpcPts !== undefined) delete out.lnSpcPct;
  if (over.spcBefPts !== undefined) delete out.spcBefPct;
  if (over.spcBefPct !== undefined) delete out.spcBefPts;
  if (over.spcAftPts !== undefined) delete out.spcAftPct;
  if (over.spcAftPct !== undefined) delete out.spcAftPts;
  return out;
}
function readLstStyle(el: XEl | null | undefined, pkg: Package, ownerPart: string, th: ThemeData, clrMap: ClrMap): LstStyle {
  const out: LstStyle = [];
  if (!el) return out;
  const def = kid(el, 'defPPr');
  if (def) out[0] = readLvlFmt(def, pkg, ownerPart, th, clrMap);
  for (let i = 1; i <= 9; i++) {
    const lv = kid(el, `lvl${i}pPr`);
    if (lv) out[i] = readLvlFmt(lv, pkg, ownerPart, th, clrMap);
  }
  return out;
}

/* ---------------- geometry, transforms & placeholders ---------------- */

interface BoxXfrm { x: number; y: number; w: number; h: number; rot: number; flipH: boolean; flipV: boolean }
interface GrpScale { ox: number; oy: number; sx: number; sy: number; rot: number; flipH: boolean; flipV: boolean }
const IDENTITY_GRP: GrpScale = { ox: 0, oy: 0, sx: 1, sy: 1, rot: 0, flipH: false, flipV: false };

function rawXfrm(el: XEl | null | undefined): BoxXfrm | null {
  if (!el) return null;
  const off = kid(el, 'off'), ext = kid(el, 'ext');
  if (!off || !ext) return null;
  return {
    x: emuPx(num(off, 'x', 0)), y: emuPx(num(off, 'y', 0)),
    w: emuPx(num(ext, 'cx', 0)), h: emuPx(num(ext, 'cy', 0)),
    rot: num(el, 'rot', 0) / 60_000,
    flipH: flag(el, 'flipH'), flipV: flag(el, 'flipV'),
  };
}
function applyGrp(b: BoxXfrm, g: GrpScale): BoxXfrm {
  const x = g.ox + b.x * g.sx, y = g.oy + b.y * g.sy, w = b.w * g.sx, h = b.h * g.sy;
  return { x: round1(x), y: round1(y), w: round1(w), h: round1(h), rot: round1((b.rot + g.rot) % 360), flipH: b.flipH !== g.flipH, flipV: b.flipV !== g.flipV };
}
function composeGrp(parent: GrpScale, grpXfrm: XEl | null | undefined): GrpScale {
  if (!grpXfrm) return parent;
  const off = kid(grpXfrm, 'off'), ext = kid(grpXfrm, 'ext'), chOff = kid(grpXfrm, 'chOff'), chExt = kid(grpXfrm, 'chExt');
  if (!off || !ext) return parent;
  const gx = emuPx(num(off, 'x', 0)), gy = emuPx(num(off, 'y', 0)), gw = emuPx(num(ext, 'cx', 0)), gh = emuPx(num(ext, 'cy', 0));
  const cx = chOff ? emuPx(num(chOff, 'x', 0)) : 0, cy = chOff ? emuPx(num(chOff, 'y', 0)) : 0;
  const cw = chExt ? emuPx(num(chExt, 'cx', 0)) : gw, ch = chExt ? emuPx(num(chExt, 'cy', 0)) : gh;
  const lsx = cw > 0 ? gw / cw : 1, lsy = ch > 0 ? gh / ch : 1;
  const sx = parent.sx * lsx, sy = parent.sy * lsy;
  return {
    ox: parent.ox + gx * parent.sx - cx * sx,
    oy: parent.oy + gy * parent.sy - cy * sy,
    sx, sy,
    rot: (parent.rot + num(grpXfrm, 'rot', 0) / 60_000) % 360,
    flipH: parent.flipH !== flag(grpXfrm, 'flipH'),
    flipV: parent.flipV !== flag(grpXfrm, 'flipV'),
  };
}

const PRST_MAP: Record<string, ShapeKind> = {
  rect: 'rect', roundRect: 'roundRect', snip1Rect: 'roundRect', snip2SameRect: 'roundRect', snip2DiagRect: 'roundRect',
  round1Rect: 'roundRect', round2SameRect: 'roundRect', round2DiagRect: 'roundRect', snipRoundRect: 'roundRect',
  ellipse: 'ellipse', donut: 'ellipse', chord: 'ellipse', pie: 'ellipse',
  triangle: 'triangle', isoscelesTriangle: 'triangle', rtTriangle: 'rightTriangle',
  diamond: 'diamond', pentagon: 'pentagon', homePlate: 'pentagon', hexagon: 'hexagon', octagon: 'octagon',
  star4: 'star', star5: 'star', star6: 'star', star7: 'star', star8: 'star', star10: 'star', star12: 'star', star16: 'star', star24: 'star', star32: 'star',
  plus: 'plus', mathPlus: 'plus', chevron: 'chevron', parallelogram: 'parallelogram', trapezoid: 'trapezoid',
  rightArrow: 'arrowRight', stripedRightArrow: 'arrowRight', notchedRightArrow: 'arrowRight', bentArrow: 'arrowRight', curvedRightArrow: 'arrowRight',
  leftArrow: 'arrowLeft', curvedLeftArrow: 'arrowLeft',
  upArrow: 'arrowUp', curvedUpArrow: 'arrowUp', downArrow: 'arrowDown', curvedDownArrow: 'arrowDown',
  leftRightArrow: 'arrowLeftRight', upDownArrow: 'arrowUp', quadArrow: 'plus',
  wedgeRectCallout: 'callout', wedgeRoundRectCallout: 'callout', wedgeEllipseCallout: 'callout',
  accentCallout1: 'callout', accentCallout2: 'callout', accentCallout3: 'callout',
  borderCallout1: 'callout', borderCallout2: 'callout', borderCallout3: 'callout',
  callout1: 'callout', callout2: 'callout', callout3: 'callout',
  cloudCallout: 'cloudCallout', heart: 'heart', cloud: 'cloud',
};
function roundRadius(geom: XEl | null | undefined, w: number, h: number): number | undefined {
  if (!geom) return undefined;
  const prst = attr(geom, 'prst');
  if (prst === 'ellipse') return Math.round(Math.max(w, h) / 2);
  if (prst !== 'roundRect') return undefined;
  const gd = kids(kid(geom, 'avLst'), 'gd').find((g) => attr(g, 'name') === 'adj' || attr(g, 'name') === 'adj1');
  if (!gd) return round1(Math.min(w, h) * 0.16667);
  const m = /val\s+(\d+)/.exec(attr(gd, 'fmla'));
  if (!m) return undefined;
  return round1((Number(m[1]) / 100_000) * Math.min(w, h));
}
/** Where text may sit inside a preset shape (PowerPoint keeps it out of the tips): insets as fractions of the width and height. */
function textRectOf(prst: string | undefined, w: number, h: number): { l: number; r: number; t: number; b: number } {
  const ss = Math.min(w, h);
  const f = (l: number, t: number, r: number, b: number) => ({ l: l * w, r: r * w, t: t * h, b: b * h });
  switch (prst) {
    case 'ellipse': case 'donut': case 'flowChartConnector': case 'flowChartDelay': case 'flowChartTerminator': case 'flowChartMagneticDisk': return f(0.14645, 0.14645, 0.14645, 0.14645);
    case 'diamond': return f(0.25, 0.25, 0.25, 0.25);
    case 'triangle': case 'isoscelesTriangle': return f(0.2, 0.5, 0.2, 0);
    case 'rtTriangle': return f(0, 0.5, 0.5, 0);
    case 'hexagon': return f(ss / 4 / w, 0, ss / 4 / w, 0);
    case 'octagon': return f(0.14645 * (ss / w), 0.14645 * (ss / h), 0.14645 * (ss / w), 0.14645 * (ss / h));
    case 'chevron': { const a = ss / 2 / w; return f(a, 0, a, 0); }
    case 'homePlate': case 'pentagon': return f(ss / 2 / w, 0, 0, 0);
    case 'parallelogram': { const a = ss * 0.25 / w; return f(a, 0, a, 0); }
    case 'trapezoid': { const a = ss * 0.25 / w; return f(a, 0, a, 0); }
    case 'star5': case 'star4': return f(0.25, 0.25, 0.25, 0.25);
    case 'plus': return f(1 / 3, 1 / 3, 1 / 3, 1 / 3);
    case 'rightArrow': case 'stripedRightArrow': { const a = ss * 0.5 / w; return f(0, 0.25 * (ss / h), a, 0.25 * (ss / h)); }
    case 'leftArrow': case 'notchedLeftArrow': { const a = ss * 0.5 / w; return f(a, 0.25 * (ss / h), 0, 0.25 * (ss / h)); }
    case 'downArrow': case 'notchedRightArrow': return f(0.25 * (ss / w), 0, 0.25 * (ss / w), ss * 0.5 / h);
    case 'upArrow': return f(0.25 * (ss / w), ss * 0.5 / h, 0.25 * (ss / w), 0);
    case 'leftRightArrow': { const a = ss * 0.5 / w; return f(a, 0.25 * (ss / h), a, 0.25 * (ss / h)); }
    case 'heart': case 'cloud': case 'sun': case 'moon': return f(0.2, 0.2, 0.2, 0.2);
    case 'wedgeRectCallout': case 'wedgeRoundRectCallout': case 'wedgeEllipseCallout': case 'cloudCallout': return f(0.1, 0.1, 0.1, 0.25);
    default: return f(0, 0, 0, 0);
  }
}

const LAYOUT_MAP: Record<string, LayoutId> = {
  title: 'title', obj: 'title-body', tx: 'title-body', secHead: 'section',
  twoObj: 'two-columns', twoTxTwoObj: 'two-columns', objTx: 'two-columns', txAndObj: 'two-columns', twoColTx: 'two-columns',
  titleOnly: 'title-only', blank: 'blank',
};
const PH_ROLE: Record<string, TextRole> = {
  title: 'title', ctrTitle: 'title', subTitle: 'subtitle', body: 'body', obj: 'body', dt: 'caption', ftr: 'caption', sldNum: 'caption',
};

interface PhInfo { type: string; idx: string }
function phOf(el: XEl): PhInfo | null {
  const nv = kid(el, 'nvSpPr') ?? kid(el, 'nvPicPr') ?? kid(el, 'nvGraphicFramePr') ?? kid(el, 'nvCxnSpPr');
  const ph = kid(kid(nv, 'nvPr'), 'ph');
  if (!ph) return null;
  return { type: attr(ph, 'type'), idx: attr(ph, 'idx') };
}
function phFallbackType(type: string): string {
  if (type === 'ctrTitle') return 'title';
  if (type === 'subTitle' || type === 'obj' || type === 'tbl' || type === 'chart' || type === 'pic' || type === 'dgm' || type === 'media' || type === 'clipArt' || !type) return 'body';
  return type;
}

interface PhTemplate { sp: XEl; part: string; xfrm: BoxXfrm | null; spPr: XEl | null; style: XEl | null; bodyPr: XEl | null; lstStyleXml: XEl | null }
interface MasterData {
  part: string; theme: ThemeData; clrMap: ClrMap; bgEl: XEl | null;
  titleStyle: LstStyle; bodyStyle: LstStyle; otherStyle: LstStyle;
  titleStyleXml: XEl | null; bodyStyleXml: XEl | null; otherStyleXml: XEl | null;
  phByIdx: Map<string, PhTemplate>; phByType: Map<string, PhTemplate>;
  decor: XEl[];
}
interface LayoutData {
  part: string; master: MasterData; type: string; clrMap: ClrMap; bgEl: XEl | null; showMasterSp: boolean;
  phByIdx: Map<string, PhTemplate>; phByType: Map<string, PhTemplate>;
  decor: XEl[];
}

function unwrapTree(spTree: XEl | null | undefined): XEl[] {
  const out: XEl[] = [];
  if (!spTree) return out;
  for (const child of spTree.c) {
    if (child.n === 'AlternateContent') {
      const choice = kid(child, 'Choice');
      const fb = kid(child, 'Fallback');
      const pick = choice?.c.some((x) => ['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame'].includes(x.n)) ? choice : fb;
      if (pick) out.push(...unwrapTree(pick));
    } else if (['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame'].includes(child.n)) {
      out.push(child);
    }
  }
  return out;
}

function collectPlaceholders(spTree: XEl | null | undefined, part: string): {
  phByIdx: Map<string, PhTemplate>; phByType: Map<string, PhTemplate>; decor: XEl[];
} {
  const phByIdx = new Map<string, PhTemplate>();
  const phByType = new Map<string, PhTemplate>();
  const decor: XEl[] = [];
  for (const el of unwrapTree(spTree)) {
    const ph = phOf(el);
    if (ph) {
      const spPr = kid(el, 'spPr');
      const txBody = kid(el, 'txBody');
      const tpl: PhTemplate = {
        sp: el, part,
        xfrm: rawXfrm(kid(spPr, 'xfrm') ?? kid(el, 'xfrm')),
        spPr, style: kid(el, 'style'), bodyPr: kid(txBody, 'bodyPr'),
        lstStyleXml: kid(txBody, 'lstStyle'),
      };
      if (ph.idx) phByIdx.set(ph.idx, tpl);
      if (ph.type && !phByType.has(ph.type)) phByType.set(ph.type, tpl);
      if (!ph.type && !ph.idx && !phByType.has('body')) phByType.set('body', tpl);
    } else {
      decor.push(el);
    }
  }
  return { phByIdx, phByType, decor };
}

function lookupPh(mapIdx: Map<string, PhTemplate>, mapType: Map<string, PhTemplate>, ph: PhInfo): PhTemplate | null {
  if (ph.idx && mapIdx.has(ph.idx)) return mapIdx.get(ph.idx)!;
  if (ph.type && mapType.has(ph.type)) return mapType.get(ph.type)!;
  const fb = phFallbackType(ph.type);
  if (mapType.has(fb)) return mapType.get(fb)!;
  return null;
}

/* ---------------- table styles ---------------- */

interface TblPartStyle { fill?: string; textColor?: string; bold?: boolean; border?: string }
interface TblStyleDef { whole?: TblPartStyle; firstRow?: TblPartStyle; lastRow?: TblPartStyle; band1H?: TblPartStyle; band2H?: TblPartStyle }

function readTblPart(el: XEl | null | undefined, th: ColorTheme | null, clrMap: ClrMap): TblPartStyle | undefined {
  if (!el) return undefined;
  const out: TblPartStyle = {};
  const tx = kid(el, 'tcTxStyle');
  if (tx) {
    if (attr(tx, 'b') === 'on') out.bold = true;
    const c = pptColor(tx, th, clrMap);
    if (c && c !== 'none') out.textColor = c;
  }
  const tc = kid(el, 'tcStyle');
  if (tc) {
    const fill = kid(tc, 'fill');
    const c = fill ? pptColor(kid(fill, 'solidFill'), th, clrMap) : null;
    if (c && c !== 'none') out.fill = c;
    const bdr = kid(tc, 'tcBdr');
    const ln = kid(kid(bdr, 'bottom'), 'ln') ?? kid(kid(bdr, 'insideH'), 'ln') ?? kid(kid(bdr, 'top'), 'ln');
    if (ln) {
      if (kid(ln, 'noFill')) out.border = 'none';
      else { const bc = pptColor(kid(ln, 'solidFill'), th, clrMap); if (bc && bc !== 'none') out.border = bc; }
    }
  }
  return Object.keys(out).length ? out : undefined;
}
function loadTableStyles(pkg: Package, th: ColorTheme | null, clrMap: ClrMap): Map<string, TblStyleDef> {
  const out = new Map<string, TblStyleDef>();
  const root = pkg.xml('ppt/tableStyles.xml');
  if (!root) return out;
  for (const ts of kids(root, 'tblStyle')) {
    const id = attr(ts, 'styleId').toUpperCase();
    if (!id) continue;
    out.set(id, {
      whole: readTblPart(kid(ts, 'wholeTbl'), th, clrMap),
      firstRow: readTblPart(kid(ts, 'firstRow'), th, clrMap),
      lastRow: readTblPart(kid(ts, 'lastRow'), th, clrMap),
      band1H: readTblPart(kid(ts, 'band1H'), th, clrMap),
      band2H: readTblPart(kid(ts, 'band2H'), th, clrMap),
    });
  }
  return out;
}
/** Built-in PowerPoint Medium Style 2 Accent 1–6 (used when ppt/tableStyles.xml omits standard Office definitions). */
const BUILTIN_TBL_ACCENT: Record<string, number> = {
  '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}': 0, // Medium Style 2 - Accent 1
  '{21E4AEA4-8DFA-4A89-87EB-49C32662AFE0}': 1, // Medium Style 2 - Accent 2
  '{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}': 2, // Medium Style 2 - Accent 3
  '{00A15C55-8517-42AA-B614-E9B94910E393}': 3, // Medium Style 2 - Accent 4
  '{7DF18680-E054-41AD-8BC1-D1AEF772440D}': 4, // Medium Style 2 - Accent 5
  '{93296810-A885-4BE3-A3E7-6D5BEEA58F35}': 5, // Medium Style 2 - Accent 6
};
function tintHex(hex: string, amount: number): string {
  const r = parseInt(hex.slice(1, 3), 16), g = parseInt(hex.slice(3, 5), 16), b = parseInt(hex.slice(5, 7), 16);
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v + (255 - v) * amount))).toString(16).padStart(2, '0');
  return `#${f(r)}${f(g)}${f(b)}`;
}
function builtinTableStyle(id: string, th: ColorTheme | null): TblStyleDef | undefined {
  const idx = BUILTIN_TBL_ACCENT[id.toUpperCase()];
  if (idx === undefined || !th) return undefined;
  const accent = th.accent[idx] ?? th.accent[0] ?? '#4472c4';
  return {
    whole: { fill: tintHex(accent, 0.88), textColor: th.dk1, border: '#ffffff' },
    firstRow: { fill: accent, textColor: '#ffffff', bold: true },
    band1H: { fill: tintHex(accent, 0.72) },
    band2H: { fill: tintHex(accent, 0.88) },
  };
}

/* ---------------- background & transitions ---------------- */

function backgroundOf(bgEl: XEl | null | undefined, pkg: Package, ownerPart: string, th: ThemeData, clrMap: ClrMap, warn: (m: string) => void): Background | undefined {
  if (!bgEl) return undefined;
  const bgPr = kid(bgEl, 'bgPr');
  if (bgPr) {
    const f = fillOf(bgPr, pkg, ownerPart, th.colors, clrMap, warn);
    if (f?.image) return { type: 'image', src: f.image.src, fit: 'cover' };
    if (f?.grad) return { type: 'gradient', from: f.grad.from, to: f.grad.to, angle: f.grad.angle };
    if (f?.fill) return { type: 'color', color: f.fill };
  }
  const bgRef = kid(bgEl, 'bgRef');
  if (bgRef) {
    const idx = num(bgRef, 'idx', 0);
    const phClr = pptColor(bgRef, th.colors, clrMap);
    const def = idx >= 1001 ? th.bgFillStyles[idx - 1001] : th.fillStyles[idx - 1];
    if (def) {
      const wrap = new XEl('wrap');
      wrap.c = [def];
      const f = fillOf(wrap, pkg, ownerPart, th.colors, clrMap, warn, phClr);
      if (f?.image) return { type: 'image', src: f.image.src, fit: 'cover' };
      if (f?.grad) return { type: 'gradient', from: f.grad.from, to: f.grad.to, angle: f.grad.angle };
      if (f?.fill) return { type: 'color', color: f.fill };
    } else if (phClr && phClr !== 'none') {
      return { type: 'color', color: phClr };
    }
  }
  return undefined;
}

function transitionOf(sld: XEl): Slide['transition'] | undefined {
  let tr = kid(sld, 'transition');
  if (!tr) {
    for (const ac of kids(sld, 'AlternateContent')) {
      tr = kid(kid(ac, 'Choice'), 'transition') ?? kid(kid(ac, 'Fallback'), 'transition');
      if (tr) break;
    }
  }
  if (!tr) return undefined;
  const spd = attr(tr, 'spd', 'med');
  const durMs = num(tr, 'dur', 0);
  const duration = durMs > 0 ? round1(Math.max(0.1, Math.min(5, durMs / 1000))) : spd === 'fast' ? 0.3 : spd === 'slow' ? 1.2 : 0.6;
  const child = tr.c.find((c) => c.n !== 'sndAc' && c.n !== 'extLst');
  if (!child) return undefined;
  let type: TransitionKind = 'fade';
  if (child.n === 'fade' || child.n === 'dissolve') type = 'fade';
  else if (child.n === 'push' || child.n === 'wipe' || child.n === 'pull' || child.n === 'cover' || child.n === 'uncover') {
    const dir = attr(child, 'dir', 'l');
    type = dir === 'r' ? 'slide-right' : dir === 'u' || dir === 'd' ? 'slide-up' : 'slide-left';
  } else if (child.n === 'zoom' || child.n === 'warp') type = 'zoom';
  else if (child.n === 'flip' || child.n === 'cube' || child.n === 'switch') type = 'flip';
  return { type, duration };
}

/* ---------------- charts ---------------- */

function readChartCache(el: XEl | null | undefined): string[] {
  const cache = kid(kid(el, 'strRef'), 'strCache') ?? kid(kid(el, 'numRef'), 'numCache') ?? kid(el, 'strLit') ?? kid(el, 'numLit');
  if (!cache) {
    const ml = kid(kid(el, 'multiLvlStrRef'), 'multiLvlStrCache');
    if (ml) {
      const lvl = kid(ml, 'lvl');
      if (lvl) return kids(lvl, 'pt').sort((a, b) => num(a, 'idx') - num(b, 'idx')).map((pt) => kid(pt, 'v')?.t ?? '');
    }
    return [];
  }
  const pts = kids(cache, 'pt');
  const maxIdx = Math.max(-1, ...pts.map((pt) => num(pt, 'idx', 0)));
  const out = Array.from({ length: maxIdx + 1 }, () => '');
  for (const pt of pts) out[num(pt, 'idx', 0)] = kid(pt, 'v')?.t ?? '';
  return out;
}
function importChart(pkg: Package, chartPart: string, box: BoxXfrm, deck: Deck, th: ThemeData, clrMap: ClrMap, name: string): ChartEl | null {
  const root = pkg.xml(chartPart);
  const chart = kid(root, 'chart');
  const plot = kid(chart, 'plotArea');
  if (!plot) return null;
  const plotNode = plot.c.find((c) => /Chart$/.test(c.n));
  if (!plotNode) return null;
  let kind: ChartKind = 'column';
  if (plotNode.n === 'barChart' || plotNode.n === 'bar3DChart') kind = attr(kid(plotNode, 'barDir'), 'val') === 'bar' ? 'bar' : 'column';
  else if (plotNode.n === 'lineChart' || plotNode.n === 'line3DChart' || plotNode.n === 'areaChart' || plotNode.n === 'area3DChart' || plotNode.n === 'scatterChart') kind = 'line';
  else if (plotNode.n === 'pieChart' || plotNode.n === 'pie3DChart' || plotNode.n === 'ofPieChart') kind = 'pie';
  else if (plotNode.n === 'doughnutChart') kind = 'doughnut';

  let labels: string[] = [];
  const series: ChartSeries[] = [];
  for (const ser of kids(plotNode, 'ser')) {
    const tx = kid(ser, 'tx');
    const serName = kid(tx, 'v')?.t || readChartCache(tx)[0] || `Series ${series.length + 1}`;
    if (!labels.length) labels = readChartCache(kid(ser, 'cat') ?? kid(ser, 'xVal'));
    const vals = readChartCache(kid(ser, 'val') ?? kid(ser, 'yVal')).map((v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; });
    const spPr = kid(ser, 'spPr');
    const color = pptColor(kid(spPr, 'solidFill'), th.colors, clrMap) ?? pptColor(kid(kid(spPr, 'ln'), 'solidFill'), th.colors, clrMap);
    series.push({ name: serName, values: vals, ...(color && color !== 'none' ? { color } : {}) });
  }
  const titleEl = kid(chart, 'title');
  const title = titleEl ? (all(titleEl, 't').map((t) => t.t).join('') || all(titleEl, 'v').map((v) => v.t).join('')).trim() : '';
  const legend = !!kid(chart, 'legend');
  const dLbls = all(plotNode, 'dLbls');
  const values = dLbls.some((d) => attr(kid(d, 'showVal'), 'val') === '1');
  return {
    id: newId(deck, 'e'), type: 'chart', chart: kind,
    x: box.x, y: box.y, w: Math.max(10, box.w), h: Math.max(10, box.h),
    labels, series,
    ...(title ? { title } : {}),
    legend,
    ...(values ? { values: true } : {}),
    ...(name ? { name } : {}),
  };
}

/* ---------------- tables ---------------- */

function importTable(
  tbl: XEl, box: BoxXfrm, deck: Deck, pkg: Package, ownerPart: string, th: ThemeData, clrMap: ClrMap,
  tblStyles: Map<string, TblStyleDef>, defaultSize: number, hasFont: PptxImportOptions['hasFont'], name: string,
): TableEl | null {
  const tblPr = kid(tbl, 'tblPr');
  const firstRow = tblPr ? attr(tblPr, 'firstRow') !== '0' && attr(tblPr, 'firstRow') !== 'false' : true;
  const bandRow = tblPr ? flag(tblPr, 'bandRow') : false;
  const lastRow = tblPr ? flag(tblPr, 'lastRow') : false;
  const styleId = (kid(tblPr, 'tableStyleId')?.t ?? '').trim().toUpperCase();
  const tStyle = (styleId ? tblStyles.get(styleId) ?? builtinTableStyle(styleId, th.colors) : undefined) ?? {};

  const gridCols = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => Math.max(1, round1(emuPx(num(g, 'w', 0)))));
  const trs = kids(tbl, 'tr');
  if (!trs.length) return null;
  const rowH = trs.map((tr) => Math.max(1, round1(emuPx(num(tr, 'h', 0)))));
  const rows: Cell[][] = [];
  let commonSize: number | undefined;
  let commonBorder: string | undefined;
  let headerFill: string | undefined = tStyle.firstRow?.fill;
  let sawAnyBorder = false;
  let sawNoBorder = false;

  trs.forEach((tr, ri) => {
    const isFirst = firstRow && ri === 0;
    const isLast = lastRow && ri === trs.length - 1;
    const isBand1 = bandRow && !isFirst && !isLast && (firstRow ? ri % 2 === 1 : ri % 2 === 0);
    const isBand2 = bandRow && !isFirst && !isLast && !isBand1;
    const partFill = (isFirst ? tStyle.firstRow?.fill : isLast ? tStyle.lastRow?.fill : isBand1 ? tStyle.band1H?.fill : isBand2 ? tStyle.band2H?.fill : undefined) ?? tStyle.whole?.fill;
    const partText = (isFirst ? tStyle.firstRow?.textColor : isLast ? tStyle.lastRow?.textColor : undefined) ?? tStyle.whole?.textColor;
    const partBold = (isFirst ? tStyle.firstRow?.bold : isLast ? tStyle.lastRow?.bold : undefined) ?? tStyle.whole?.bold;

    const cells: Cell[] = [];
    for (const tc of kids(tr, 'tc')) {
      const hMerge = flag(tc, 'hMerge'), vMerge = flag(tc, 'vMerge');
      const tcPr = kid(tc, 'tcPr');
      const fillRes = fillOf(tcPr, pkg, ownerPart, th.colors, clrMap, () => undefined);
      let fill = fillRes?.none ? 'transparent' : fillRes?.fill ?? fillRes?.grad?.from ?? partFill;
      if (isFirst && fill && fill !== 'transparent' && !headerFill) headerFill = fill;

      // Borders
      for (const side of ['lnB', 'lnT', 'lnL', 'lnR']) {
        const ln = kid(tcPr, side);
        if (!ln) continue;
        if (kid(ln, 'noFill')) sawNoBorder = true;
        else {
          const bc = pptColor(kid(ln, 'solidFill'), th.colors, clrMap);
          if (bc && bc !== 'none') { sawAnyBorder = true; if (!commonBorder) commonBorder = bc; }
        }
      }

      const txBody = kid(tc, 'txBody');
      const pEls = kids(txBody, 'p');
      const text = hMerge || vMerge ? '' : pEls.map((p) => kids(p, 'r').map((r) => kid(r, 't')?.t ?? '').join('')).join('\n');
      const firstP = pEls.find((p) => kids(p, 'r').some((r) => (kid(r, 't')?.t ?? '').length > 0)) ?? pEls[0];
      const firstR = firstP ? kids(firstP, 'r').find((r) => (kid(r, 't')?.t ?? '').length > 0) ?? kids(firstP, 'r')[0] : undefined;
      const pPr = kid(firstP, 'pPr');
      const rPr = readRunFmt(kid(firstR, 'rPr') ?? kid(firstP, 'endParaRPr'), pkg, ownerPart, th, clrMap);
      const algn = ALGN_MAP[attr(pPr, 'algn')];
      const anchor = attr(tcPr, 'anchor');
      const valign: VAlign = anchor === 'b' ? 'bottom' : anchor === 'ctr' ? 'middle' : 'top';
      const font = resolveThemeFont(rPr.latin, th, hasFont);
      if (rPr.size && commonSize === undefined) commonSize = rPr.size;
      const color = rPr.color ?? partText;
      const b = rPr.b ?? partBold;
      if ((hMerge || vMerge) && !fill && cells.length > 0 && hMerge) fill = cells[cells.length - 1].fill;
      const cell: Cell = { text };
      if (b) cell.b = true;
      if (rPr.i) cell.i = true;
      if (algn && algn !== 'left') cell.align = algn;
      if (valign !== 'middle') cell.valign = valign;
      if (fill) cell.fill = fill;
      if (color) cell.color = color;
      if (font && font.toLowerCase() !== th.minor.latin.toLowerCase()) cell.font = font;
      if (rPr.size && commonSize !== undefined && Math.abs(rPr.size - commonSize) >= 0.5) cell.size = rPr.size;
      cells.push(cell);
    }
    rows.push(cells);
  });

  const border = commonBorder ?? tStyle.whole?.border ?? (!sawAnyBorder && sawNoBorder ? 'none' : undefined);
  const size = commonSize ?? defaultSize;
  return {
    id: newId(deck, 'e'), type: 'table',
    x: box.x, y: box.y, w: Math.max(20, box.w), h: Math.max(20, box.h),
    rows, header: firstRow, band: bandRow,
    ...(size ? { size } : {}),
    ...(border ? { border } : {}),
    ...(headerFill ? { headerFill } : {}),
    ...(gridCols.length === rows[0]?.length ? { colW: gridCols } : {}),
    ...(rowH.some((h) => h > 1) ? { rowH } : {}),
    ...(name ? { name } : {}),
  };
}

/* ---------------- paragraphs & runs ---------------- */

interface TextCtx {
  pkg: Package; ownerPart: string; th: ThemeData; clrMap: ClrMap;
  hasFont?: (name: string) => boolean;
  look: { font: string; size: number; color: string; b: boolean; align: Align };
  defaultAlign: Align;
  cascade: LstStyle[];
  styleColor?: string; styleFont?: string;
  fontScale: number; lnSpcReduction: number;
  slideNumber: number;
}

function readParas(txBody: XEl | null | undefined, tc: TextCtx): Para[] {
  const pEls = kids(txBody, 'p');
  if (!pEls.length) return [{ runs: [] }];
  const out: Para[] = [];

  for (let pi = 0; pi < pEls.length; pi++) {
    const pEl = pEls[pi];
    const pPr = kid(pEl, 'pPr');
    const lvlIdx = Math.max(0, Math.min(8, num(pPr, 'lvl', 0)));
    let lvl: LvlFmt = { rPr: {} };
    // Shape <p:style>/<a:fontRef> overrides inherited default/master styles, while the shape's own lstStyle/pPr/rPr win over it.
    for (let si = 0; si < tc.cascade.length; si++) {
      if (si === tc.cascade.length - 1) {
        if (tc.styleColor) lvl.rPr.color = tc.styleColor;
        if (tc.styleFont) lvl.rPr.latin = tc.styleFont;
      }
      const st = tc.cascade[si];
      if (st[0]) lvl = mergeLvlFmt(lvl, st[0]);
      if (st[lvlIdx + 1]) lvl = mergeLvlFmt(lvl, st[lvlIdx + 1]);
    }
    if (pPr) lvl = mergeLvlFmt(lvl, readLvlFmt(pPr, tc.pkg, tc.ownerPart, tc.th, tc.clrMap));

    const align = lvl.align ?? tc.defaultAlign;
    const level = Math.min(4, lvlIdx);
    const list: Para['list'] = lvl.bulletMode === 'char' ? 'bullet' : lvl.bulletMode === 'num' ? 'number' : undefined;
    const bullet = list === 'bullet' && lvl.bulletChar ? cleanBullet(lvl.bulletChar, lvl.bulletFont) : undefined;
    const bulletColor = list ? lvl.bulletColor : undefined;
    const listStart = list === 'number' && lvl.bulletStart && lvl.bulletStart > 1 ? lvl.bulletStart : undefined;
    const marL = lvl.marL !== undefined && lvl.marL > 0 ? lvl.marL : undefined;
    const hang = lvl.indent !== undefined && lvl.indent !== 0 ? round1(-lvl.indent) : undefined;

    // Collect runs (split on <a:br> into continuation paragraphs without a bullet so edits stay clean).
    const segments: Run[][] = [[]];
    let maxSize = 0;
    let domFont = tc.look.font;
    let domBold = tc.look.b;
    let domItalic = false;

    const pushRun = (text: string, rPrEl: XEl | null | undefined): void => {
      if (!text) return;
      const rf = mergeRunFmt(lvl.rPr, readRunFmt(rPrEl, tc.pkg, tc.ownerPart, tc.th, tc.clrMap));
      const baseSize = rf.size ?? tc.look.size;
      const size = round1(baseSize * tc.fontScale);
      if (size > maxSize) { maxSize = size; domBold = rf.b ?? tc.look.b; domItalic = !!rf.i; }

      // Split mixed-script runs only when ea/cs specifies a different font from latin.
      const latinFont = resolveThemeFont(rf.latin, tc.th, tc.hasFont) ?? tc.look.font;
      const eaFont = resolveThemeFont(rf.ea, tc.th, tc.hasFont) ?? latinFont;
      const csHint = [...text].map(scriptCode).find(Boolean) ?? '';
      const csFont = resolveThemeFont(rf.cs, tc.th, tc.hasFont, csHint) ?? (csHint ? resolveThemeFont('+mn-cs', tc.th, tc.hasFont, csHint) : undefined) ?? latinFont;
      domFont = latinFont;

      const emitPart = (chunk: string, script: 'latin' | 'ea' | 'cs'): void => {
        if (!chunk) return;
        const font = script === 'ea' ? eaFont : script === 'cs' ? csFont : latinFont;
        const run: Run = { t: chunk };
        const b = rf.b ?? false;
        if (b && !tc.look.b) run.b = true;
        else if (!b && tc.look.b) run.b = false;
        if (rf.i) run.i = true;
        if (rf.u) run.u = true;
        if (rf.s) run.s = true;
        if (rf.sup) run.sup = true;
        else if (rf.sub) run.sub = true;
        const col = rf.color;
        if (col && col.toLowerCase() !== tc.look.color.toLowerCase()) run.color = col;
        if (rf.hl) run.hl = rf.hl;
        if (font && font.toLowerCase() !== tc.look.font.toLowerCase()) run.font = font;
        if (Math.abs(size - tc.look.size) >= 0.1) run.size = size;
        if (rf.link) run.link = rf.link;
        segments[segments.length - 1].push(run);
      };

      if (eaFont === latinFont && csFont === latinFont) {
        emitPart(text, 'latin');
      } else {
        let curScript: 'latin' | 'ea' | 'cs' = 'latin', buf = '';
        for (const ch of text) {
          const s: 'latin' | 'ea' | 'cs' = /\s/.test(ch) ? curScript : charScript(ch);
          if (buf && s !== curScript) { emitPart(buf, curScript); buf = ''; }
          curScript = s;
          buf += ch;
        }
        emitPart(buf, curScript);
      }
    };

    for (const c of pEl.c) {
      if (c.n === 'r') pushRun(kid(c, 't')?.t ?? '', kid(c, 'rPr'));
      else if (c.n === 'fld') {
        let txt = kid(c, 't')?.t ?? '';
        if (!txt && attr(c, 'type') === 'slidenum') txt = String(tc.slideNumber);
        pushRun(txt, kid(c, 'rPr'));
      } else if (c.n === 'br') {
        segments.push([]);
      }
    }

    const effSize = maxSize || round1((lvl.rPr.size ?? tc.look.size) * tc.fontScale);
    const single = wordLine(domFont, domBold, domItalic);
    let lh: number | undefined;
    if (lvl.lnSpcPct !== undefined) {
      const pct = Math.max(0.5, lvl.lnSpcPct - tc.lnSpcReduction);
      lh = Math.round(pct * single * 100) / 100;
    } else if (lvl.lnSpcPts !== undefined && effSize > 0) {
      lh = Math.round((lvl.lnSpcPts / effSize) * 100) / 100;
    } else if (Math.abs(single - 1.2) > 0.04) {
      lh = Math.round(single * 100) / 100;
    }
    const sb = pi === 0 ? 0 : lvl.spcBefPts !== undefined ? round1(lvl.spcBefPts * PT) : lvl.spcBefPct !== undefined ? round1(lvl.spcBefPct * effSize * PT * single) : 0;
    const sa = pi === pEls.length - 1 ? 0 : lvl.spcAftPts !== undefined ? round1(lvl.spcAftPts * PT) : lvl.spcAftPct !== undefined ? round1(lvl.spcAftPct * effSize * PT * single) : 0;

    const resolvedBulletColor = bulletColor ?? (list ? segments[0]?.[0]?.color : undefined);
    segments.forEach((runs, si) => {
      const p: Para = { runs };
      if (align !== tc.defaultAlign) p.align = align;
      if (si === 0) {
        if (list) p.list = list;
        if (level > 0) p.level = level;
        if (bullet) p.bullet = bullet;
        if (resolvedBulletColor) p.bulletColor = resolvedBulletColor;
        if (listStart) p.listStart = listStart;
        if (marL !== undefined) p.indent = marL;
        if (hang !== undefined) p.hang = hang;
        if (sb > 0) p.sb = sb;
      } else if (marL !== undefined) {
        p.indent = marL;
      }
      if (si === segments.length - 1 && sa > 0) p.sa = sa;
      if (lh !== undefined && Math.abs(lh - 1.2) > 0.01) p.lh = lh;
      out.push(p);
    });
  }
  return out.length ? out : [{ runs: [] }];
}

/* ---------------- element importers ---------------- */

interface SlideImportCtx {
  pkg: Package; presPart: string; deck: Deck; defaultTextStyle: LstStyle; defaultTextStyleXml: XEl | null;
  tblStyles: Map<string, TblStyleDef>;
  hasFont?: (name: string) => boolean;
  warn: (m: string) => void;
}

function importElement(
  el: XEl, ownerPart: string, sc: SlideImportCtx, layout: LayoutData | null, master: MasterData,
  clrMap: ClrMap, slideLayout: LayoutId, slideNumber: number, grp: GrpScale, groupId: string | undefined,
): El[] {
  const th = master.theme;

  if (el.n === 'grpSp') {
    const childGrp = composeGrp(grp, kid(kid(el, 'grpSpPr'), 'xfrm'));
    const gid = groupId ?? newId(sc.deck, 'g');
    const out: El[] = [];
    for (const c of unwrapTree(el)) {
      out.push(...importElement(c, ownerPart, sc, layout, master, clrMap, slideLayout, slideNumber, childGrp, gid));
    }
    return out;
  }

  const nv = kid(el, 'nvSpPr') ?? kid(el, 'nvPicPr') ?? kid(el, 'nvCxnSpPr') ?? kid(el, 'nvGraphicFramePr');
  const cNvPr = kid(nv, 'cNvPr');
  if (flag(cNvPr, 'hidden')) return [];
  const name = attr(cNvPr, 'name');
  const alt = attr(cNvPr, 'descr') || attr(cNvPr, 'title') || undefined;
  let link: string | undefined;
  const hlink = kid(cNvPr, 'hlinkClick');
  if (hlink) {
    const rid = attr(hlink, 'r:id') || attr(hlink, 'id');
    const rel = rid ? sc.pkg.rels(ownerPart).find((r) => r.id === rid) : undefined;
    if (rel?.external && rel.target) link = rel.target;
  }

  const ph = phOf(el);
  const layPh = ph && layout ? lookupPh(layout.phByIdx, layout.phByType, ph) : null;
  const masPh = ph ? lookupPh(master.phByIdx, master.phByType, ph) : null;

  const spPr = kid(el, 'spPr');
  const rawBox = rawXfrm(kid(spPr, 'xfrm') ?? kid(el, 'xfrm')) ?? layPh?.xfrm ?? masPh?.xfrm;
  if (!rawBox) return [];
  const box = applyGrp(rawBox, grp);
  if (box.w <= 0 && box.h <= 0) return [];
  const common = {
    x: box.x, y: box.y, w: Math.max(1, box.w), h: Math.max(1, box.h),
    ...(Math.abs(box.rot) >= 0.1 ? { rot: box.rot } : {}),
    ...(groupId ? { group: groupId } : {}),
    ...(name ? { name } : {}),
    ...(alt ? { alt } : {}),
    ...(link ? { link } : {}),
  };

  /* ---- picture (<p:pic>) ---- */
  if (el.n === 'pic') {
    const blipFill = kid(el, 'blipFill');
    const src = mediaUrl(sc.pkg, ownerPart, kid(blipFill, 'blip'), sc.warn);
    const geom = kid(spPr, 'prstGeom');
    const radius = roundRadius(geom, common.w, common.h);
    if (!src) {
      return [{ id: newId(sc.deck, 'e'), type: 'text', ...common, fill: '$surface', stroke: '$muted', strokeW: 1, valign: 'middle', paras: [{ runs: [{ t: alt || 'Image (unsupported format)', size: 12, color: '$muted' }], align: 'center' }] }];
    }
    const srcRect = kid(blipFill, 'srcRect');
    const cropped = srcRect && ['l', 'r', 't', 'b'].some((k) => num(srcRect, k, 0) > 0);
    const img: ImageEl = { id: newId(sc.deck, 'e'), type: 'image', ...common, src, fit: cropped ? 'cover' : 'fill', ...(radius ? { radius } : {}) };
    return [img];
  }

  /* ---- line / connector (<p:cxnSp>) ---- */
  if (el.n === 'cxnSp') {
    const style = styleResolve(kid(el, 'style'), sc.pkg, ownerPart, th, clrMap, sc.warn);
    const ln = mergeLine(style.line, lineOf(kid(spPr, 'ln'), th.colors, clrMap));
    if (ln?.none) return [];
    const dir: LineEl['dir'] = box.flipV !== box.flipH ? 'up' : 'down';
    const start = box.flipH ? ln?.end : ln?.start;
    const end = box.flipH ? ln?.start : ln?.end;
    const line: LineEl = {
      id: newId(sc.deck, 'e'), type: 'line', ...common, dir,
      stroke: ln?.stroke ?? '$text',
      strokeW: ln?.strokeW ?? 1.5,
      ...(ln?.dash ? { dash: true } : {}),
      ...(start && start !== 'none' ? { start } : {}),
      ...(end && end !== 'none' ? { end } : {}),
    };
    return [line];
  }

  /* ---- graphicFrame (table, chart, SmartArt) ---- */
  if (el.n === 'graphicFrame') {
    const gData = path(el, 'graphic', 'graphicData');
    const uri = attr(gData, 'uri');
    const tbl = kid(gData, 'tbl');
    if (tbl || uri.includes('/table')) {
      const defTblSize = master.otherStyle[1]?.rPr.size ?? sc.defaultTextStyle[1]?.rPr.size ?? 14;
      const t = tbl ? importTable(tbl, box, sc.deck, sc.pkg, ownerPart, th, clrMap, sc.tblStyles, defTblSize, sc.hasFont, name) : null;
      return t ? [t] : [];
    }
    const chartRef = kid(gData, 'chart');
    if (chartRef || uri.includes('/chart')) {
      const rid = attr(chartRef, 'r:id') || attr(chartRef, 'id');
      const chartPart = rid ? sc.pkg.target(ownerPart, rid) : null;
      if (chartPart) {
        const ch = importChart(sc.pkg, chartPart, box, sc.deck, th, clrMap, name);
        if (ch) return [ch];
      }
      sc.warn('some charts could not be read and were left out');
      return [];
    }
    const relIds = kid(gData, 'relIds');
    if (relIds || uri.includes('/diagram')) {
      // Modern PowerPoint writes the pre-laid-out shapes of SmartArt in ppt/diagrams/drawingN.xml.
      const dmId = attr(relIds, 'r:dm') || attr(relIds, 'dm');
      const drawPart = sc.pkg.related(ownerPart, 'diagramDrawing')
        ?? (dmId ? (() => { const dm = sc.pkg.target(ownerPart, dmId); return dm ? dm.replace(/data(\d+)\.xml$/, 'drawing$1.xml') : null; })() : null);
      const drawXml = drawPart && sc.pkg.has(drawPart) ? sc.pkg.xml(drawPart) : null;
      const dTree = kid(drawXml, 'spTree');
      if (dTree && drawPart) {
        const gid = newId(sc.deck, 'g');
        const dGrp: GrpScale = { ...IDENTITY_GRP, ox: box.x, oy: box.y };
        const shapes: El[] = [];
        for (const c of unwrapTree(dTree)) shapes.push(...importElement(c, drawPart, sc, null, master, clrMap, slideLayout, slideNumber, dGrp, gid));
        if (shapes.length) return shapes;
      }
      // Fallback: extract text nodes from diagram data part.
      const dmPart = dmId ? sc.pkg.target(ownerPart, dmId) : null;
      const texts = dmPart ? all(sc.pkg.xml(dmPart), 't').map((t) => t.t).filter((t) => t.trim()) : [];
      sc.warn('SmartArt diagrams without cached drawing shapes were flattened to text');
      if (texts.length) {
        return [{ id: newId(sc.deck, 'e'), type: 'text', ...common, paras: texts.map((t) => ({ runs: [{ t }], list: 'bullet' as const })) }];
      }
      return [];
    }
    sc.warn('embedded objects (OLE / media frames) were left out');
    return [];
  }

  /* ---- shape / text box (<p:sp>) ---- */
  if (el.n !== 'sp') return [];

  // Resolve style, fill, line, shadow, geometry across slide → layout ph → master ph
  const styleEl = kid(el, 'style') ?? layPh?.style ?? masPh?.style;
  const stRes = styleResolve(styleEl, sc.pkg, ownerPart, th, clrMap, sc.warn);

  const ownFill = fillOf(spPr, sc.pkg, ownerPart, th.colors, clrMap, sc.warn);
  const layFill = !ownFill && layPh ? fillOf(layPh.spPr, sc.pkg, layPh.part, th.colors, clrMap, sc.warn) : null;
  const masFill = !ownFill && !layFill && masPh ? fillOf(masPh.spPr, sc.pkg, masPh.part, th.colors, clrMap, sc.warn) : null;
  const fill = ownFill ?? layFill ?? masFill ?? stRes.fill;

  const line = mergeLine(mergeLine(mergeLine(stRes.line, lineOf(kid(masPh?.spPr, 'ln'), th.colors, clrMap)), lineOf(kid(layPh?.spPr, 'ln'), th.colors, clrMap)), lineOf(kid(spPr, 'ln'), th.colors, clrMap));
  const shadow = shadowLookOf(kid(spPr, 'effectLst')) ?? shadowLookOf(kid(layPh?.spPr, 'effectLst')) ?? stRes.shadowLook;
  const alphaFix = kid(spPr, 'alphaModFix');
  const opacity = alphaFix ? Math.round(num(alphaFix, 'amt', 100_000) / 1000) / 100 : undefined;

  const geom = kid(spPr, 'prstGeom') ?? kid(layPh?.spPr, 'prstGeom') ?? kid(masPh?.spPr, 'prstGeom');
  const prst = attr(geom, 'prst');
  const custGeom = !geom && (!!kid(spPr, 'custGeom') || !!kid(layPh?.spPr, 'custGeom'));
  if (custGeom) sc.warn('custom freeform shapes are shown as rectangles');

  const txBox = flag(kid(nv, 'cNvSpPr'), 'txBox');
  const txBody = kid(el, 'txBody');
  const hasVisibleText = all(txBody, 't').some((t) => t.t.length > 0) || all(txBody, 'fld').length > 0;
  const hasVisibleFill = !!(fill && !fill.none && (fill.fill || fill.grad || fill.image));
  const hasVisibleLine = !!(line && !line.none && line.stroke);

  // Nothing to show: an unused placeholder, or an empty box without a fill or an outline.
  if (!hasVisibleText && !hasVisibleFill && !hasVisibleLine) return [];

  // Body properties (insets, vertical anchor, autofit)
  const bOwn = kid(txBody, 'bodyPr'), bLay = layPh?.bodyPr, bMas = masPh?.bodyPr;
  const bAttr = (k: string): string => attr(bOwn, k) || attr(bLay, k) || attr(bMas, k);
  const anchor = bAttr('anchor');
  const valign: VAlign | undefined = anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : anchor === 't' ? 'top' : undefined;
  const lIns = bAttr('lIns') !== '' ? emuPx(Number(bAttr('lIns'))) : 9.6;
  const rIns = bAttr('rIns') !== '' ? emuPx(Number(bAttr('rIns'))) : 9.6;
  const tIns = bAttr('tIns') !== '' ? emuPx(Number(bAttr('tIns'))) : 4.8;
  const bIns = bAttr('bIns') !== '' ? emuPx(Number(bAttr('bIns'))) : 4.8;
  const normAuto = kid(bOwn, 'normAutofit') ?? kid(bLay, 'normAutofit') ?? kid(bMas, 'normAutofit');
  const fontScale = normAuto && attr(normAuto, 'fontScale') ? num(normAuto, 'fontScale', 100_000) / 100_000 : 1;
  const lnSpcReduction = normAuto && attr(normAuto, 'lnSpcReduction') ? num(normAuto, 'lnSpcReduction', 0) / 100_000 : 0;
  const autofit: TextEl['autofit'] = normAuto ? 'shrink' : kid(bOwn, 'spAutoFit') || kid(bLay, 'spAutoFit') ? 'resize' : 'none';

  // Vertical text (rotated 90°): turn the box so the text reads the same way when it is rotated back.
  const vert = bAttr('vert');
  const vertical = vert === 'vert270' || vert === 'vert';
  const box2 = vertical ? { ...common, x: round1(common.x + common.w / 2 - common.h / 2), y: round1(common.y + common.h / 2 - common.w / 2), w: common.h, h: common.w, rot: round1((common.rot ?? 0) + (vert === 'vert270' ? -90 : 90)) } : common;

  // Picture-filled shape → ImageEl (+ transparent TextEl on top if it carries text).
  const radius = roundRadius(geom, box2.w, box2.h);
  if (fill?.image) {
    const img: ImageEl = { id: newId(sc.deck, 'e'), type: 'image', ...box2, ...(opacity !== undefined ? { opacity } : {}), src: fill.image.src, fit: fill.image.fit, ...(radius ? { radius } : {}) };
    if (!hasVisibleText) return [img];
    // Fall through to emit text box on top of the picture.
  }

  // Decide TextEl vs ShapeEl
  const shapeKind: ShapeKind = PRST_MAP[prst] ?? 'rect';
  const isText = txBox || (!!ph && (!prst || prst === 'rect') && !shadow && !line?.dash)
    || ((!prst || prst === 'rect') && !hasVisibleFill && !hasVisibleLine && !shadow);

  const role: TextRole | undefined = isText && ph ? PH_ROLE[ph.type] : undefined;
  const look = roleLook(sc.deck.theme, role, slideLayout);
  const defaultAlign: Align = isText ? look.align : 'center';

  // Assemble the list-style cascade using the slide's active clrMap so layout/slide clrMapOvr swaps (e.g. dark section
  // layouts on a light master) re-resolve tx1/bg1 colours cleanly.
  const phTypeNorm = ph ? (ph.type === 'title' || ph.type === 'ctrTitle' ? 'title' : (ph.type === 'body' || ph.type === 'subTitle' || ph.type === 'obj' || !ph.type) ? 'body' : 'other') : null;
  const masterStyleXml = phTypeNorm === 'title' ? master.titleStyleXml : phTypeNorm === 'body' ? master.bodyStyleXml : phTypeNorm === 'other' ? master.otherStyleXml : null;
  const cascade: LstStyle[] = [
    readLstStyle(sc.defaultTextStyleXml, sc.pkg, sc.presPart, th, clrMap),
    ...(masterStyleXml ? [readLstStyle(masterStyleXml, sc.pkg, master.part, th, clrMap)] : []),
    ...(masPh?.lstStyleXml ? [readLstStyle(masPh.lstStyleXml, sc.pkg, masPh.part, th, clrMap)] : []),
    ...(layPh?.lstStyleXml ? [readLstStyle(layPh.lstStyleXml, sc.pkg, layPh.part, th, clrMap)] : []),
    readLstStyle(kid(txBody, 'lstStyle'), sc.pkg, ownerPart, th, clrMap),
  ];
  const styleFont = stRes.fontKind === 'major' ? th.major.latin : stRes.fontKind === 'minor' ? th.minor.latin : undefined;
  const paras = hasVisibleText ? readParas(txBody, {
    pkg: sc.pkg, ownerPart, th, clrMap, hasFont: sc.hasFont, look, defaultAlign, cascade,
    styleColor: stRes.fontColor, styleFont, fontScale, lnSpcReduction, slideNumber,
  }) : [{ runs: [] }];

  // Text insets: the body's own plus the part of the shape its outline keeps clear.
  const tr = isText ? { l: 0, r: 0, t: 0, b: 0 } : textRectOf(prst, box2.w, box2.h);
  const padL = round1(lIns + tr.l), padR = round1(rIns + tr.r), padT = round1(tIns + tr.t), padB = round1(bIns + tr.b);
  const pads = {
    pad: round1((padL + padR) / 2), padV: round1((padT + padB) / 2),
    ...(padL !== padR ? { padL, padR } : {}),
    ...(padT !== padB ? { padT, padB } : {}),
  };
  const alpha = opacity !== undefined ? { opacity } : {};

  const out: El[] = [];
  if (fill?.image) out.push({ id: newId(sc.deck, 'e'), type: 'image', ...box2, ...alpha, src: fill.image.src, fit: fill.image.fit, ...(radius ? { radius } : {}) });

  if (isText || fill?.image) {
    const t: TextEl = {
      id: newId(sc.deck, 'e'), type: 'text', ...box2, ...alpha,
      ...(role ? { role } : {}),
      paras,
      ...(!fill?.image && fill?.fill ? { fill: fill.fill } : {}),
      ...(!fill?.image && fill?.grad ? { grad: fill.grad } : {}),
      ...(hasVisibleLine && line?.stroke ? { stroke: line.stroke, strokeW: line.strokeW ?? 1 } : {}),
      ...(radius && !fill?.image ? { radius } : {}),
      ...pads,
      ...(valign ? { valign } : {}),
      ...(autofit !== 'none' && !vertical ? { autofit } : {}),
    };
    out.push(t);
  } else {
    const s: ShapeEl = {
      id: newId(sc.deck, 'e'), type: 'shape', shape: shapeKind, ...box2, ...alpha,
      fill: fill?.fill ?? (fill?.grad ? fill.grad.from : 'none'),
      ...(fill?.grad ? { grad: fill.grad } : {}),
      ...(radius !== undefined && (shapeKind === 'roundRect' || fill?.image) ? { radius } : {}),
      ...(hasVisibleLine && line?.stroke ? { stroke: line.stroke, strokeW: line.strokeW ?? 1 } : {}),
      ...(line?.dash ? { dash: true } : {}),
      ...(shadow ? { shadow: true, shadowLook: shadow } : {}),
      paras, ...pads,
      ...(valign ? { valign } : {}),
    };
    out.push(s);
  }
  return out;
}

/* ---------------- main entry ---------------- */

export function importPptx(bytes: Uint8Array, title: string, opts: PptxImportOptions = {}): PptxImport {
  const pkg = Package.open(bytes);
  const presPart = pkg.related('', 'officeDocument') ?? (pkg.has('ppt/presentation.xml') ? 'ppt/presentation.xml' : null);
  const pres = presPart ? pkg.xml(presPart) : null;
  if (!presPart || !pres) throw new Error('this file is not a PowerPoint presentation (.pptx)');

  const warnSet = new Set<string>();
  const warn = (m: string) => warnSet.add(m);

  // Load slide masters (and their themes).
  const masters = new Map<string, MasterData>();
  const loadMaster = (part: string): MasterData => {
    const hit = masters.get(part);
    if (hit) return hit;
    const root = pkg.xml(part);
    const thPart = pkg.related(part, 'theme') ?? pkg.related(presPart, 'theme');
    const theme = loadTheme(pkg, thPart);
    const clrMap = readClrMap(kid(root, 'clrMap'));
    const cSld = kid(root, 'cSld');
    const txStyles = kid(root, 'txStyles');
    const titleStyleXml = kid(txStyles, 'titleStyle'), bodyStyleXml = kid(txStyles, 'bodyStyle'), otherStyleXml = kid(txStyles, 'otherStyle');
    const { phByIdx, phByType, decor } = collectPlaceholders(kid(cSld, 'spTree'), part);
    const data: MasterData = {
      part, theme, clrMap, bgEl: kid(cSld, 'bg'),
      titleStyle: readLstStyle(titleStyleXml, pkg, part, theme, clrMap),
      bodyStyle: readLstStyle(bodyStyleXml, pkg, part, theme, clrMap),
      otherStyle: readLstStyle(otherStyleXml, pkg, part, theme, clrMap),
      titleStyleXml, bodyStyleXml, otherStyleXml,
      phByIdx, phByType, decor,
    };
    masters.set(part, data);
    return data;
  };

  const masterIds = kids(kid(pres, 'sldMasterIdLst'), 'sldMasterId');
  const firstMasterPart = masterIds.map((m) => pkg.target(presPart, attr(m, 'r:id') || attr(m, 'id'))).find(Boolean)
    ?? pkg.related(presPart, 'slideMaster');
  const primaryMaster: MasterData = firstMasterPart ? loadMaster(firstMasterPart) : {
    part: '', theme: loadTheme(pkg, pkg.related(presPart, 'theme')), clrMap: DEFAULT_CLRMAP, bgEl: null,
    titleStyle: [], bodyStyle: [], otherStyle: [], titleStyleXml: null, bodyStyleXml: null, otherStyleXml: null,
    phByIdx: new Map(), phByType: new Map(), decor: [],
  };

  // Build deck theme from primary master.
  const th = primaryMaster.theme;
  const cm = primaryMaster.clrMap;
  const resolveSlot = (slot: string, fallback: string): string => {
    const s = new XEl('schemeClr'); s.a = { val: slot };
    const c = pptColor(s, th.colors, cm);
    return c && c.startsWith('#') ? c : fallback;
  };
  const bgColor = resolveSlot('bg1', '#ffffff');
  const isDark = (luminance(bgColor) ?? 1) < 0.4;
  const baseTheme = THEMES.find((t) => t.id === (isDark ? 'simple-dark' : 'simple-light')) ?? THEMES[0];
  const deckTheme: Theme = {
    id: baseTheme.id,
    name: th.name || baseTheme.name,
    colors: {
      background: bgColor,
      surface: resolveSlot('bg2', baseTheme.colors.surface),
      text: resolveSlot('tx1', baseTheme.colors.text),
      title: resolveSlot('tx1', baseTheme.colors.title),
      muted: resolveSlot('tx2', baseTheme.colors.muted),
      accent: resolveSlot('accent1', baseTheme.colors.accent),
      accent2: resolveSlot('accent2', baseTheme.colors.accent2),
      accent3: resolveSlot('accent3', baseTheme.colors.accent3),
      accent4: resolveSlot('accent4', baseTheme.colors.accent4),
    },
    fonts: {
      title: resolveThemeFont('+mj-lt', th, opts.hasFont) ?? baseTheme.fonts.title,
      body: resolveThemeFont('+mn-lt', th, opts.hasFont) ?? baseTheme.fonts.body,
    },
    ...(primaryMaster.titleStyle[1]?.rPr.size ? { titleSize: primaryMaster.titleStyle[1].rPr.size } : {}),
    ...(primaryMaster.bodyStyle[1]?.rPr.size ? { bodySize: primaryMaster.bodyStyle[1].rPr.size } : {}),
    ...(primaryMaster.titleStyle[1]?.rPr.b !== undefined ? { titleBold: primaryMaster.titleStyle[1].rPr.b } : {}),
  };

  const deck = emptyDeck(title, baseTheme.id);
  deck.theme = deckTheme;
  const sldSz = kid(pres, 'sldSz');
  if (sldSz) {
    const w = Math.round(emuPx(num(sldSz, 'cx', 0))), h = Math.round(emuPx(num(sldSz, 'cy', 0)));
    if (w >= 200 && h >= 100) deck.size = { w, h };
  }

  const defaultTextStyleXml = kid(pres, 'defaultTextStyle');
  const defaultTextStyle = readLstStyle(defaultTextStyleXml, pkg, presPart, th, cm);
  const tblStyles = loadTableStyles(pkg, th.colors, cm);

  // Comment authors
  const authors = new Map<string, string>();
  const authorsXml = pkg.xml(pkg.related(presPart, 'commentAuthors') ?? (pkg.has('ppt/commentAuthors.xml') ? 'ppt/commentAuthors.xml' : ''));
  for (const a of kids(authorsXml, 'cmAuthor')) authors.set(attr(a, 'id'), attr(a, 'name') || 'Author');

  // Load slide layouts lazily.
  const layouts = new Map<string, LayoutData>();
  const loadLayout = (part: string): LayoutData => {
    const hit = layouts.get(part);
    if (hit) return hit;
    const root = pkg.xml(part);
    const mPart = pkg.related(part, 'slideMaster');
    const master = mPart ? loadMaster(mPart) : primaryMaster;
    const clrMap = clrMapOf(root, master.clrMap);
    const cSld = kid(root, 'cSld');
    const { phByIdx, phByType, decor } = collectPlaceholders(kid(cSld, 'spTree'), part);
    const data: LayoutData = {
      part, master, type: attr(root, 'type'), clrMap, bgEl: kid(cSld, 'bg'),
      showMasterSp: attr(root, 'showMasterSp', '1') !== '0',
      phByIdx, phByType, decor,
    };
    layouts.set(part, data);
    return data;
  };

  const sc: SlideImportCtx = { pkg, presPart, deck, defaultTextStyle, defaultTextStyleXml, tblStyles, hasFont: opts.hasFont, warn };

  // Slides in presentation order.
  const slideParts = kids(kid(pres, 'sldIdLst'), 'sldId')
    .map((s) => pkg.target(presPart, attr(s, 'r:id') || attr(s, 'id')))
    .filter((p): p is string => !!p);

  slideParts.forEach((slidePart, si) => {
    const sld = pkg.xml(slidePart);
    if (!sld) return;
    const layoutPart = pkg.related(slidePart, 'slideLayout');
    const layout = layoutPart ? loadLayout(layoutPart) : null;
    const master = layout?.master ?? primaryMaster;
    const clrMap = clrMapOf(sld, layout?.clrMap ?? master.clrMap);
    const cSld = kid(sld, 'cSld');
    const slideLayout: LayoutId = LAYOUT_MAP[layout?.type ?? ''] ?? 'blank';
    const slideNumber = si + 1;

    // Background: slide → layout → master
    const bg = backgroundOf(kid(cSld, 'bg'), pkg, slidePart, master.theme, clrMap, warn)
      ?? (layout ? backgroundOf(layout.bgEl, pkg, layout.part, master.theme, clrMap, warn) : undefined)
      ?? backgroundOf(master.bgEl, pkg, master.part, master.theme, clrMap, warn);

    const elements: El[] = [];
    const showMasterOnSlide = attr(sld, 'showMasterSp', '1') !== '0';
    // What the master and the layout draw behind a slide's own shapes goes first, behind everything.
    if (showMasterOnSlide && (layout?.showMasterSp ?? true)) {
      for (const d of master.decor) elements.push(...importElement(d, master.part, sc, null, master, clrMap, slideLayout, slideNumber, IDENTITY_GRP, undefined));
    }
    if (showMasterOnSlide && layout) {
      for (const d of layout.decor) elements.push(...importElement(d, layout.part, sc, null, master, clrMap, slideLayout, slideNumber, IDENTITY_GRP, undefined));
    }
    for (const el of unwrapTree(kid(cSld, 'spTree'))) {
      elements.push(...importElement(el, slidePart, sc, layout, master, clrMap, slideLayout, slideNumber, IDENTITY_GRP, undefined));
    }

    // Speaker notes
    let notes = '';
    const notesPart = pkg.related(slidePart, 'notesSlide');
    if (notesPart) {
      const nXml = pkg.xml(notesPart);
      const nTree = path(nXml, 'cSld', 'spTree');
      const bodySp = unwrapTree(nTree).find((sp) => phOf(sp)?.type === 'body');
      if (bodySp) notes = kids(kid(bodySp, 'txBody'), 'p').map((p) => all(p, 't').map((t) => t.t).join('')).join('\n').trim();
    }

    // Comments
    const comments: Comment[] = [];
    const cmPart = pkg.related(slidePart, 'comments');
    if (cmPart) {
      const cmRoot = pkg.xml(cmPart);
      for (const cmEl of kids(cmRoot?.n === 'cmLst' ? cmRoot : kid(cmRoot, 'cmLst'), 'cm')) {
        const text = kid(cmEl, 'text')?.t?.trim() ?? '';
        if (!text) continue;
        comments.push({
          id: newId(deck, 'c'),
          author: authors.get(attr(cmEl, 'authorId')) ?? 'Author',
          at: attr(cmEl, 'dt'),
          text,
          replies: [],
        });
      }
    }

    const slide: Slide = {
      id: newId(deck, 's'),
      layout: slideLayout,
      elements,
      notes,
      ...(bg && !(bg.type === 'color' && bg.color.toLowerCase() === deck.theme.colors.background.toLowerCase()) ? { background: bg } : {}),
      ...(attr(sld, 'show', '1') === '0' ? { hidden: true } : {}),
      ...(transitionOf(sld) ? { transition: transitionOf(sld) } : {}),
      anims: [],
      comments,
    };
    deck.slides.push(slide);
  });

  if (!deck.slides.length) warn('the presentation had no slides');
  const norm = normalizeDeck(deck, title);
  return { deck: norm.deck, warnings: [...warnSet, ...norm.warnings] };
}
