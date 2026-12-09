/** Word (.docx) import that keeps the look of the file: fonts, sizes, colours and the other character formatting
 * (styles resolved the way Word resolves them, complex-script fonts, sizes and weights for Thai and the like), paragraph alignment,
 * indents, spacing, borders and shading, lists as Word defines them (numbering, bullets, checkboxes), tables with
 * their borders, widths, merged cells and shading, pictures, the page size and margins, headers and footers,
 * comments, tracked changes as suggested edits, footnotes and equations. Pure TypeScript. */
import { Package, XEl, kid, kids, all, path, attr, num, flag, onOff, dataUrl, imageKind, mimeOf, emuPx, twipsPt, twipsPx, hex6, colorTheme, schemeColor, type ColorTheme } from '../../lib/ooxml.ts';
import {
  STYLE_LOOK, emptyDoc, emptyPara, newId, normalizeDoc, normalizeRuns, pageInches, pageSizeFromTwips,
  type Block, type Cell, type Comment, type Doc, type HeaderFooter, type ListDef, type ListLevel, type Marks, type NumFmt, type Para, type ParaStyle, type Run,
  type StyleLook, type TabStop, type Table,
} from './docs.ts';
import { wordLine } from './docsFonts.ts';

export interface DocxImport { doc: Doc; warnings: string[] }
/** `hasFont` says whether a font is installed on this machine; without it every font counts as installed. */
export interface ImportOptions { hasFont?: (name: string) => boolean }
/** Whether this machine has a font, as a browser can tell; outside a browser every font counts as installed. */
export const hasLocalFont = (name: string): boolean => typeof document === 'undefined' || typeof document.fonts?.check !== 'function' ? true : document.fonts.check(`12px "${name.replace(/["\/]/g, '')}"`);

const MAX_BLOCKS = 15_000;
const MAX_COLS = 50;
const SIDES: [string, string][] = [['top', 'bt'], ['bottom', 'bb'], ['left', 'bl'], ['right', 'br']];

const S = (el: XEl | null | undefined, name: string): string | undefined => (el ? attr(el, name) || undefined : undefined);
const number = (v: string | undefined): number | undefined => (v !== undefined && Number.isFinite(Number(v)) ? Number(v) : undefined);
/** A font name without Word's menu suffixes ("Calibri (Body)"). */
const clean = (f: string): string => f.replace(/\s*\((?:body|headings)(?:\s+cs)?\)\s*$/i, '').trim();
const round1 = (n: number): number => Math.round(n * 10) / 10;
const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Line height of a line with single spacing as a multiple of the font size, as Word measures it (docsFonts.ts). */
const natural = (font: string | undefined, bold?: boolean, italic?: boolean): number => wordLine(font, bold, italic);

/* ---------------- formats: what a style, a numbering level or a run sets ---------------- */

interface RunFmt { latin?: string; cs?: string; ea?: string; cx?: boolean; size?: number; sizeCs?: number; b?: boolean; bCs?: boolean; i?: boolean; iCs?: boolean; s?: boolean; u?: string; color?: string; bg?: string; caps?: string; spacing?: number; vert?: string; hidden?: boolean }
interface TabDef { al: TabStop['al']; lead?: TabStop['lead']; clear?: boolean }
interface ParaFmt {
  align?: string; line?: number; rule?: string; before?: number; after?: number; beforeLines?: number; afterLines?: number;
  left?: number; right?: number; first?: number; hanging?: number; leftChars?: number; rightChars?: number; firstChars?: number; hangingChars?: number;
  tabs?: Record<number, TabDef>; keep?: boolean; pageBefore?: boolean; contextual?: boolean; bg?: string; bdr?: Record<string, string>; bpad?: number; numId?: number; ilvl?: number; outline?: number;
}
interface Level { start: number; fmt: string; text: string; jc?: string; suff?: string; run: RunFmt; para: ParaFmt; pStyle?: string; legal: boolean; bullet: boolean; font?: string; check?: boolean }
interface Field { instr: string; result: boolean; skip: boolean; link?: string; toc?: boolean; seen?: boolean; start?: number }
interface Env { run?: RunFmt; para?: ParaFmt }
type Script = 'latin' | 'cs' | 'ea';

function defined<A extends object>(o: A): A {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as A;
}
/** `base` with everything `over` sets written over it (a property set to false counts as set). */
function merge<A extends object>(base: A | undefined, over: A | undefined): A | undefined {
  if (!base) return over ? defined(over) : undefined;
  if (!over) return base;
  return { ...base, ...defined(over) };
}
/** Paragraph formats merged, tab stops position by position (a "clear" stop removes one). */
function mergePara(a: ParaFmt | undefined, b: ParaFmt | undefined): ParaFmt | undefined {
  const out = merge(a, b);
  if (out && (a?.tabs || b?.tabs)) {
    const tabs: Record<number, TabDef> = { ...(a?.tabs ?? {}) };
    for (const [pos, t] of Object.entries(b?.tabs ?? {})) { if (t.clear) delete tabs[Number(pos)]; else tabs[Number(pos)] = t; }
    return { ...out, tabs };
  }
  return out;
}

const HIGHLIGHT: Record<string, string> = { yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkblue: '#000080', darkcyan: '#008080', darkgreen: '#008000', darkmagenta: '#800080', darkred: '#800000', darkyellow: '#808000', darkgray: '#808080', lightgray: '#c0c0c0', black: '#000000', white: '#ffffff' };
const UNDERLINE: Record<string, string> = { words: 'single', thick: 'thick', dottedheavy: 'dotted', dashheavy: 'dashed', dashlong: 'dashed', dashlongheavy: 'dashed', dotdash: 'dashed', dotdashheavy: 'dashed', dotdotdash: 'dashed', dotdotdashheavy: 'dashed', wavyheavy: 'wavy', wavydouble: 'double' };
const NUM_FORMATS = new Set(['decimal', 'lowerLetter', 'upperLetter', 'lowerRoman', 'upperRoman', 'decimalZero', 'none']);

interface Theme { colors: ColorTheme | null; fonts: Record<string, string | undefined>; /** The theme's minor font per script ("Thai" → "Cordia New"). */ scripts: Record<string, string> }
interface FontInfo { alt?: string; family?: string }
function themeOf(pkg: Package): Theme {
  const part = pkg.related('word/styles.xml', 'theme') ?? (pkg.has('word/theme/theme1.xml') ? 'word/theme/theme1.xml' : null);
  const root = part ? pkg.xml(part) : null;
  const scheme = (major: boolean): Record<string, string | undefined> => {
    const f = path(root, 'themeElements', 'fontScheme', major ? 'majorFont' : 'minorFont');
    const one = (n: string): string | undefined => { const v = f ? S(kid(f, n), 'typeface') : undefined; return v ? clean(v) || undefined : undefined; };
    return { [`${major ? 'major' : 'minor'}Latin`]: one('latin'), [`${major ? 'major' : 'minor'}Cs`]: one('cs'), [`${major ? 'major' : 'minor'}Ea`]: one('ea') };
  };
  const scripts: Record<string, string> = {};
  for (const f of kids(path(root, 'themeElements', 'fontScheme', 'minorFont') ?? new XEl('none'), 'font')) { const name = S(f, 'script'), face = S(f, 'typeface'); if (name && face && clean(face)) scripts[name] = clean(face); }
  return { colors: colorTheme(root), fonts: { ...scheme(false), ...scheme(true) }, scripts };
}
const themeFont = (v: string | undefined, th: Theme): string | undefined => {
  const m = v ? /^(major|minor)(HAnsi|EastAsia|Bidi)$/.exec(v) : null;
  return m ? th.fonts[`${m[1]}${m[2] === 'HAnsi' ? 'Latin' : m[2] === 'Bidi' ? 'Cs' : 'Ea'}`] : undefined;
};
function fontOf(el: XEl, names: string[], themeAttr: string, th: Theme): string | undefined {
  for (const n of names) { const v = S(el, n); if (v && clean(v)) return clean(v); }
  return themeFont(S(el, themeAttr), th);
}
const lum = (hex: string, mod: number, off: number): string => {
  const ch = (i: number): string => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * mod + off * 255))).toString(16).padStart(2, '0');
  return `#${ch(1)}${ch(3)}${ch(5)}`;
};
/** The colour of a `w:color` (attribute `val`) or a `w:shd` (attribute `fill`), theme colour, tint and shade resolved. */
function wordColor(el: XEl | null | undefined, name: string, th: Theme): string | undefined {
  if (!el) return undefined;
  const raw = S(el, name);
  let out = raw && raw !== 'auto' ? hex6(raw) ?? undefined : undefined;
  const themeName = S(el, name === 'fill' ? 'themeFill' : 'themeColor');
  if (themeName && themeName !== 'none') {
    const key = themeName.replace(/^dark(\d)$/, 'dk$1').replace(/^light(\d)$/, 'lt$1');
    const themed = key === 'hyperlink' ? th.colors?.hlink : key === 'followedHyperlink' ? th.colors?.folHlink : schemeColor(th.colors, key);
    if (themed) out = themed;
  }
  if (!out) return undefined;
  const tint = number(S(el, name === 'fill' ? 'themeFillTint' : 'themeTint')), shade = number(S(el, name === 'fill' ? 'themeFillShade' : 'themeShade'));
  if (tint !== undefined) out = lum(out, 1 - tint / 255, tint / 255);
  else if (shade !== undefined) out = lum(out, 1 - shade / 255, 0);
  return out;
}
/** A border line as the model keeps it ("style weight colour", the weight in eighths of a point, rounded so the page
 * draws it at the same weight it is read back at). */
function borderLine(el: XEl | null | undefined, th: Theme): string | undefined {
  if (!el) return undefined;
  const style = S(el, 'val') ?? 'single';
  if (style === 'nil' || style === 'none') return 'none';
  const sz = Math.round(num(el, 'sz', 4) / 3) * 3;
  const weight = /^(double|triple|thinThick|thickThin)/.test(style) ? Math.max(15, sz) : Math.max(6, Math.min(96, sz));
  return `${style} ${weight} ${wordColor(el, 'color', th) ?? '#000000'}`;
}
function runFmt(rPr: XEl | null, th: Theme): RunFmt {
  const f: RunFmt = {};
  if (!rPr) return f;
  const fonts = kid(rPr, 'rFonts');
  if (fonts) {
    f.latin = fontOf(fonts, ['hAnsi', 'ascii'], 'hAnsiTheme', th);
    f.cs = fontOf(fonts, ['cs'], 'cstheme', th);
    f.ea = fontOf(fonts, ['eastAsia'], 'eastAsiaTheme', th);
  }
  const sz = number(S(kid(rPr, 'sz'), 'val')), szCs = number(S(kid(rPr, 'szCs'), 'val'));
  if (sz) f.size = sz / 2;
  if (szCs) f.sizeCs = szCs / 2;
  for (const key of ['b', 'bCs', 'i', 'iCs'] as const) { const el = kid(rPr, key); if (el) f[key] = onOff(el); }
  // Thai and the other complex scripts take the complex-script font, size and weight only in a run marked as such.
  const cs = kid(rPr, 'cs');
  if (cs) f.cx = onOff(cs);
  const rtl = kid(rPr, 'rtl');
  if (rtl && onOff(rtl)) f.cx = true;
  const strike = kid(rPr, 'strike') ?? kid(rPr, 'dstrike');
  if (strike) f.s = onOff(strike);
  const u = kid(rPr, 'u');
  if (u) {
    const kind = (S(u, 'val') ?? 'single').trim();
    f.u = kind === 'none' ? undefined : UNDERLINE[kind.toLowerCase()] ?? (kind === 'single' || kind === 'double' || kind === 'dotted' || kind === 'dashed' || kind === 'wavy' ? kind : 'single');
  }
  const color = wordColor(kid(rPr, 'color'), 'val', th);
  if (color) f.color = color;
  const hl = (S(kid(rPr, 'highlight'), 'val') ?? '').toLowerCase();
  if (hl && HIGHLIGHT[hl]) f.bg = HIGHLIGHT[hl];
  const shd = wordColor(kid(rPr, 'shd'), 'fill', th);
  if (shd) f.bg = shd;
  if (kid(rPr, 'smallCaps') && onOff(kid(rPr, 'smallCaps'))) f.caps = 'small';
  else if (kid(rPr, 'caps') && onOff(kid(rPr, 'caps'))) f.caps = 'all';
  const sp = num(kid(rPr, 'spacing'), 'val');
  if (sp) f.spacing = sp / 20;
  const va = S(kid(rPr, 'vertAlign'), 'val');
  if (va === 'superscript' || va === 'subscript') f.vert = va;
  if (kid(rPr, 'vanish') && onOff(kid(rPr, 'vanish'))) f.hidden = true;
  return f;
}
function paraFmt(pPr: XEl | null, th: Theme): ParaFmt {
  const p: ParaFmt = {};
  if (!pPr) return p;
  p.align = S(kid(pPr, 'jc'), 'val');
  const sp = kid(pPr, 'spacing');
  if (sp) {
    for (const [key, attrName] of [['before', 'before'], ['after', 'after'], ['beforeLines', 'beforeLines'], ['afterLines', 'afterLines'], ['line', 'line']] as const) { const v = number(S(sp, attrName)); if (v !== undefined) p[key] = v; }
    p.rule = S(sp, 'lineRule');
  }
  const ind = kid(pPr, 'ind');
  if (ind) {
    for (const [key, names] of [['left', ['start', 'left']], ['right', ['end', 'right']], ['first', ['firstLine']], ['hanging', ['hanging']], ['leftChars', ['leftChars', 'startChars']], ['rightChars', ['rightChars', 'endChars']], ['firstChars', ['firstLineChars']], ['hangingChars', ['hangingChars']]] as const) {
      for (const n of names) { const v = number(S(ind, n)); if (v !== undefined) { p[key] = v; break; } }
    }
  }
  const tabs = kid(pPr, 'tabs');
  if (tabs) {
    const out: Record<number, TabDef> = {};
    for (const t of kids(tabs, 'tab')) {
      const pos = number(S(t, 'pos'));
      if (pos === undefined || pos <= 0) continue;
      const al = S(t, 'val') ?? 'left';
      if (al === 'clear') { out[pos] = { al: 'left', clear: true }; continue; }
      if (al !== 'left' && al !== 'right' && al !== 'center' && al !== 'decimal' && al !== 'bar' && al !== 'num') continue;
      const leader = S(t, 'leader');
      out[pos] = { al: al === 'bar' || al === 'num' ? 'left' : al as TabStop['al'], ...(leader === 'dot' || leader === 'middleDot' ? { lead: 'dot' as const } : leader && leader !== 'none' ? { lead: 'line' as const } : {}) };
    }
    if (Object.keys(out).length) p.tabs = out;
  }
  if (kid(pPr, 'keepNext') && onOff(kid(pPr, 'keepNext'))) p.keep = true;
  if (kid(pPr, 'pageBreakBefore') && onOff(kid(pPr, 'pageBreakBefore'))) p.pageBefore = true;
  if (kid(pPr, 'contextualSpacing') && onOff(kid(pPr, 'contextualSpacing'))) p.contextual = true;
  const bg = wordColor(kid(pPr, 'shd'), 'fill', th);
  if (bg) p.bg = bg;
  const bdr = kid(pPr, 'pBdr');
  if (bdr) {
    const lines: Record<string, string> = {};
    for (const [side] of SIDES) { const l = borderLine(kid(bdr, side), th); if (l) lines[side] = l; }
    if (Object.keys(lines).length) {
      p.bdr = lines;
      // Word measures the border's distance from the text in points; a border without one sits a point away.
      const spaces = SIDES.map(([side]) => { const el = kid(bdr, side); return el && lines[side] ? num(el, 'space') : undefined; }).filter((v): v is number => v !== undefined);
      p.bpad = spaces.length ? Math.max(...spaces) : 1;
    }
  }
  const numPr = kid(pPr, 'numPr');
  if (numPr) { p.numId = number(S(kid(numPr, 'numId'), 'val')); p.ilvl = number(S(kid(numPr, 'ilvl'), 'val')); }
  const outline = number(S(kid(pPr, 'outlineLvl'), 'val'));
  if (outline !== undefined) p.outline = outline;
  return p;
}

/* ---------------- styles and numbering ---------------- */

interface StyleDef { id: string; type: string; name: string; basedOn?: string; run: RunFmt; para: ParaFmt; tblPr: XEl | null; tcPr: XEl | null; conds: { type: string; tcPr: XEl | null; run: RunFmt; para: ParaFmt }[] }
interface ResolvedStyle { run: RunFmt; para: ParaFmt; tblPr: XEl[]; tcPr: XEl[]; conds: Map<string, { tcPr: XEl | null; run: RunFmt; para: ParaFmt }[]> }
const NO_STYLE: ResolvedStyle = { run: {}, para: {}, tblPr: [], tcPr: [], conds: new Map() };

interface Ctx {
  pkg: Package; th: Theme; doc: Doc;
  warn: (m: string) => void;
  defaults: { run: RunFmt; para: ParaFmt };
  defs: Map<string, StyleDef>; styles: Map<string, ResolvedStyle>;
  nums: Map<number, { abstract: string; overrides: Map<number, { level: XEl | null; start?: number }>; }>;
  abstracts: XEl[]; styleNum: Map<string, { numId: number; ilvl: number }>;
  lists: Record<string, ListDef>; levelCache: Map<string, Level | undefined>;
  commentOf: Map<string, Comment>; comments: Comment[]; notes: Map<string, string>; noteIds: Map<string, string>;
  baseFont: string; baseSize: number; contentW: number;
  /** What complex-script text shows when nothing names a complex-script font or size. */
  baseCsFont: string; baseCsSize: number;
  /** The look of the Word style behind each of the model's named styles (the first one the document uses). */
  looks: Map<ParaStyle, StyleLook>;
  /** The Word style each imported paragraph came from. */
  wordStyle: WeakMap<Para, string>;
  /** What the file says about each font (its substitute and its kind), and which fonts this machine has. */
  fontInfo: Map<string, FontInfo>; hasFont?: (name: string) => boolean; shown: Map<string, string>;
  hf: boolean; part: string; fields: Field[]; blocks: number;
}

function resolveStyle(ctx: Ctx, id: string, seen: Set<string> = new Set()): ResolvedStyle {
  const hit = ctx.styles.get(id);
  if (hit) return hit;
  const d = ctx.defs.get(id);
  const base = d?.basedOn && d.basedOn !== id && !seen.has(d.basedOn) ? resolveStyle(ctx, d.basedOn, new Set([...seen, id])) : NO_STYLE;
  const conds = new Map(base.conds);
  const r: ResolvedStyle = {
    run: merge(base.run, d?.run) ?? {}, para: mergePara(base.para, d?.para) ?? {},
    tblPr: [...base.tblPr, ...(d?.tblPr ? [d.tblPr] : [])], tcPr: [...base.tcPr, ...(d?.tcPr ? [d.tcPr] : [])], conds,
  };
  for (const c of d?.conds ?? []) conds.set(c.type, [...(conds.get(c.type) ?? []), { tcPr: c.tcPr, run: c.run, para: c.para }]);
  ctx.styles.set(id, r);
  return r;
}
/** The paragraph style of the model a Word paragraph style maps to (headings keep their level, so the outline does). */
function paraKind(ctx: Ctx, id: string, depth = 0): ParaStyle {
  const d = ctx.defs.get(id);
  if (!d || depth > 6) return 'normal';
  const name = d.name.replace(/\s+/g, '');
  if (/^(toc|caption|footnote|endnote|header|footer|bibliography|index|balanced|average)/.test(name)) return 'normal';
  if (name === 'title') return 'title';
  if (name === 'subtitle') return 'subtitle';
  const h = /^heading([1-9])/.exec(name);
  if (h) return `h${Math.min(6, Number(h[1]))}` as ParaStyle;
  const outline = d.para.outline;
  if (outline !== undefined && outline < 9) return `h${Math.min(6, outline + 1)}` as ParaStyle;
  return d.basedOn && d.basedOn !== id ? paraKind(ctx, d.basedOn, depth + 1) : 'normal';
}

const CHECK_OFF = new Set(['\uF0A8', '\uF0FE', '\uF06F', '\uF071', '☐', '□', '◻', '❑', '▢', '▯', '○']);
const CHECK_ON = new Set(['\uF0FC', '\uF0FD', '\uF0FB', '\uF072', '\uF052', '☑', '☒', '✔']);
/** Wingdings characters as the characters they stand for (private-use codes), so bullets need no special font. */
const WINGDINGS: Record<string, string> = { '\uF06C': '●', '\uF06E': '■', '\uF0A7': '▪', '\uF075': '◆', '\uF06D': '❖', '\uF0D8': '◆', '\uF062': '➢', '\uF0E8': '✈', '\uF0A8': '☐', '\uF0FE': '☐', '\uF06F': '☐', '\uF071': '☐', '\uF0FC': '☑', '\uF0FD': '☑', '\uF0FB': '☑', '\uF072': '☑', '\uF052': '☑' };
/** The bullet of a list level: its character (translated when it comes from Symbol or Wingdings), the font to draw
 * it with when it has to keep one, and whether it is a checkbox. */
function bulletOf(text: string, font: string | undefined): { char: string; font?: string; check?: boolean } {
  const f = (font ?? '').toLowerCase();
  let ch = text.trim();
  if (!ch) return { char: '•' };
  if (ch.length > 1 && /^[\uE000-\uF8FF]/.test(ch[0]) && f === 'wingdings') ch = ch[0];
  if (CHECK_OFF.has(ch)) return { char: '☐', check: false };
  if (CHECK_ON.has(ch)) return { char: '☑', check: true };
  if (f === 'symbol') return { char: WINGDINGS[ch] ?? (ch === '\uF0B7' ? '•' : ch), ...(ch === '\uF0B7' || WINGDINGS[ch] ? {} : { font: 'Symbol' }) };
  if (f === 'wingdings' || f === 'webdings') return { char: WINGDINGS[ch] ?? ch, ...(WINGDINGS[ch] || !font ? {} : { font }) };
  if (/^[\uE000-\uF8FF]/.test(ch)) return { char: WINGDINGS[ch] ?? '•' };
  return { char: ch.slice(0, 8) };
}
function levelOf(ctx: Ctx, numId: number, ilvl: number): Level | undefined {
  const key = `${numId}:${ilvl}`;
  if (ctx.levelCache.has(key)) return ctx.levelCache.get(key);
  const n = ctx.nums.get(numId);
  let abs = n ? ctx.abstracts.find((a) => attr(a, 'abstractNumId') === n.abstract) : undefined;
  const link = S(kid(abs, 'numStyleLink'), 'val');
  if (link) abs = ctx.abstracts.find((a) => S(kid(a, 'styleLink'), 'val') === link) ?? abs;
  const ov = n?.overrides.get(ilvl);
  // A level the list does not define numbers on in the form of its first level, as Word does.
  const src = ov?.level ?? kids(abs, 'lvl').find((l) => num(l, 'ilvl') === ilvl) ?? kids(abs, 'lvl')[0];
  const run = runFmt(kid(src, 'rPr'), ctx.th), para = paraFmt(kid(src, 'pPr'), ctx.th);
  const raw = src ? S(kid(src, 'numFmt'), 'val') ?? 'decimal' : 'bullet';
  const bullet = raw === 'bullet';
  const b = bulletOf(src ? S(kid(src, 'lvlText'), 'val') ?? '' : '', run.latin ?? run.cs);
  const level: Level = {
    start: ov?.start ?? num(src, 'start', 1), fmt: raw, text: bullet ? b.char : (src ? S(kid(src, 'lvlText'), 'val') ?? '' : ''),
    jc: src ? S(kid(src, 'lvlJc'), 'val') : undefined, suff: src ? S(kid(src, 'suff'), 'val') : undefined, run, para,
    pStyle: src ? S(kid(src, 'pStyle'), 'val') : undefined, legal: !!src && !!kid(src, 'isLgl'), bullet,
    ...(bullet && b.check !== undefined ? { check: b.check } : {}), ...(bullet && b.font ? { font: b.font } : {}),
  };
  ctx.levelCache.set(key, level);
  return level;
}
/** The id of the model list for a Word numbering instance, defining it once. */
function listId(ctx: Ctx, numId: number): string {
  const id = `n${numId}`;
  if (!ctx.lists[id]) {
    const levels: ListLevel[] = [];
    const n = ctx.nums.get(numId);
    const abs = n ? ctx.abstracts.find((a) => attr(a, 'abstractNumId') === n.abstract) : undefined;
    for (let i = 0; i < Math.min(9, Math.max(1, kids(abs, 'lvl').length + [...(n?.overrides.keys() ?? [])].reduce((m, k) => Math.max(m, k + 1), 0))); i++) {
      const lv = levelOf(ctx, numId, i);
      if (!lv) break;
      levels.push(lv.bullet ? { fmt: 'bullet', text: lv.text.slice(0, 40), ...(lv.jc === 'right' || lv.jc === 'center' ? { jc: lv.jc } : {}), ...(lv.font ? { font: lv.font } : {}) }
        : { fmt: (NUM_FORMATS.has(lv.fmt) ? lv.fmt : 'decimal') as NumFmt, text: lv.text.slice(0, 40), start: Math.max(0, Math.min(9999, Math.round(lv.start))), ...(lv.jc === 'right' || lv.jc === 'center' ? { jc: lv.jc } : {}) });
    }
    ctx.lists[id] = { levels: levels.length ? levels : [{ fmt: 'decimal', text: '%1.' }], ...(levelOf(ctx, numId, 0)?.legal ? { legal: true } : {}) };
  }
  return id;
}

/* ---------------- scripts ---------------- */

const CS_RE = /[\u0591-\u07FF\u0900-\u109F\u1780-\u17FF\u1800-\u18AF\u1CD0-\u1CFF\u200C\u200D\u202A-\u202E\u2066-\u2069\uFB1D-\uFB4F\uFB50-\uFDFF\uFE70-\uFEFF]/u;
const EA_RE = /[\u1100-\u11FF\u2E80-\u2EFF\u3000-\u303F\u3040-\u30FF\u3100-\u318F\u31A0-\u31FF\u3200-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA960-\uA97F\uAC00-\uD7FF\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFFEF]/u;
const NEUTRAL_RE = /[\s\p{P}\p{S}\p{C}\p{Z}\p{M}]/u;
/** Which of Word's font slots a character is drawn from: complex script (Thai, Arabic …), East Asian, or Latin. Spaces
 * and punctuation (null) go with their neighbours. */
function scriptOf(ch: string): Script | null {
  if ((ch.codePointAt(0) ?? 0) >= 0x20000 || EA_RE.test(ch)) return 'ea';
  if (CS_RE.test(ch)) return 'cs';
  return NEUTRAL_RE.test(ch) ? null : 'latin';
}

/** The theme's name for the script of a character that takes a complex-script font. */
function scriptCode(ch: string): string {
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 0x0E00 && c <= 0x0E7F) return 'Thai';
  if (c >= 0x0600 && c <= 0x06FF || c >= 0x0750 && c <= 0x077F || c >= 0xFB50 && c <= 0xFDFF || c >= 0xFE70 && c <= 0xFEFF) return 'Arab';
  if (c >= 0x0590 && c <= 0x05FF || c >= 0xFB1D && c <= 0xFB4F) return 'Hebr';
  if (c >= 0x0E80 && c <= 0x0EFF) return 'Laoo';
  if (c >= 0x1780 && c <= 0x17FF) return 'Khmr';
  if (c >= 0x0900 && c <= 0x097F) return 'Deva';
  if (c >= 0x0D00 && c <= 0x0D7F) return 'Mlym';
  if (c >= 0x0B80 && c <= 0x0BFF) return 'Taml';
  if (c >= 0x0C80 && c <= 0x0CFF) return 'Knda';
  if (c >= 0x0C00 && c <= 0x0C7F) return 'Telu';
  if (c >= 0x0B00 && c <= 0x0B7F) return 'Gujr';
  if (c >= 0x0A00 && c <= 0x0A7F) return 'Guru';
  if (c >= 0x0980 && c <= 0x09FF) return 'Beng';
  if (c >= 0x1000 && c <= 0x109F || c >= 0xA960 && c <= 0xA97F || c >= 0xAA60 && c <= 0xAA7F) return 'Mymr';
  if (c >= 0x1100 && c <= 0x11FF || c >= 0x3130 && c <= 0x318F || c >= 0xAC00 && c <= 0xD7FF) return 'Hang';
  if (c >= 0x0400 && c <= 0x04FF || c >= 0x0500 && c <= 0x052F) return 'Cyrl';
  if (c >= 0x1E00 && c <= 0x1EFF) return 'Viet';
  return '';
}
/** The font a missing one is shown in, the way Word shows it: the substitute the file names when it is at hand, else the
 * theme's font for the script, else the usual font of the font's kind. */
function shownFont(ctx: Ctx, name: string, code: string): string {
  const key = `${name.toLowerCase()}|${code}`;
  const hit = ctx.shown.get(key);
  if (hit) return hit;
  let out = name;
  const installed = (f: string): boolean => !ctx.hasFont || ctx.hasFont(f);
  if (!installed(name)) {
    const tried = new Set([name.toLowerCase()]);
    let alt = ctx.fontInfo.get(name.toLowerCase())?.alt;
    while (alt && !tried.has(alt.toLowerCase()) && tried.size < 6) {
      if (installed(clean(alt))) { out = clean(alt); break; }
      tried.add(alt.toLowerCase());
      alt = ctx.fontInfo.get(alt.toLowerCase())?.alt;
    }
    if (out === name) {
      const themed = code ? ctx.th.scripts[code] : undefined;
      const usual = { roman: 'Times New Roman', swiss: 'Arial', auto: 'Arial', modern: 'Courier New', technical: 'Courier New', script: 'Segoe Script' }[ctx.fontInfo.get(name.toLowerCase())?.family ?? 'auto'] ?? 'Arial';
      if (themed && installed(themed)) out = themed;
      else if (installed(usual)) out = usual;
    }
  }
  ctx.shown.set(key, out);
  return out;
}

/* ---------------- the importer ---------------- */

interface ParaState {
  para: Para; out: Block[]; base: RunFmt; eff: ParaFmt; mk: () => Para; kind: ParaStyle; styleId?: string;
  open: Set<string>; touched: Set<string>; point: string[]; ins?: string; del?: string; link?: string;
  before: Run[]; after: Run[]; extra: Para[]; continued: boolean; drop: boolean;
  /** The text of the paragraph by font, size and weight: what decides the height of its lines. */
  tall: Map<string, { font: string; size: number; bold: boolean; italic: boolean; len: number }>;
}
/** What a run shows without marks of its own in a paragraph of the model's style. */
interface Implicit { font: string; size: number; color: string }

/** What a run of a paragraph of the model's style `kind` shows without marks of its own: the document's own look for
 * that style over the built-in one. */
function implicit(ctx: Ctx, kind: ParaStyle): Implicit {
  if (kind === 'normal') return { font: ctx.baseFont, size: ctx.baseSize, color: '#000000' };
  const mine = ctx.looks.get(kind), built = STYLE_LOOK[kind];
  return { font: mine?.font ?? ctx.baseFont, size: mine?.size ?? built.size, color: mine?.color ?? built.color ?? '#000000' };
}
/** The marks a run needs on top of what its paragraph's style already shows. */
function marksFor(f: RunFmt, script: Script, ctx: Ctx, base: Implicit, code?: string): Marks {
  const m: Record<string, unknown> = {};
  // A run marked as complex script (w:cs or w:rtl) is drawn in the complex-script font at the complex-script size,
  // whatever its letters; its complex-script letters alone take the complex-script weight.
  const cx = f.cx === true;
  const font = script === 'ea' ? f.ea ?? (cx ? f.cs ?? ctx.baseCsFont : f.latin) : cx ? f.cs ?? ctx.baseCsFont : f.latin;
  const size = cx ? f.sizeCs ?? ctx.baseCsSize : f.size;
  const bold = script === 'cs' && cx ? f.bCs : f.b, italic = script === 'cs' && cx ? f.iCs : f.i;
  if (bold) m.b = true;
  if (italic) m.i = true;
  if (f.s) m.s = true;
  if (f.u) { m.u = true; if (f.u !== 'single') m.us = f.u; }
  if (f.color && f.color.toLowerCase() !== base.color) m.color = f.color;
  if (f.bg) m.bg = f.bg;
  if (font && clean(font).toLowerCase() !== base.font.toLowerCase()) m.font = shownFont(ctx, clean(font), script === 'cs' ? (code || 'Thai') : 'latin');
  if (size && size !== base.size) m.size = Math.round(size * 2) / 2;
  if (f.caps) m.caps = f.caps;
  if (f.spacing) m.spacing = Math.round(f.spacing * 10) / 10;
  if (f.vert) m[f.vert === 'superscript' ? 'sup' : 'sub'] = true;
  return m as Marks;
}
function resolveRun(ctx: Ctx, base: RunFmt, rPr: XEl | null): RunFmt {
  const rs = rPr ? S(kid(rPr, 'rStyle'), 'val') : undefined;
  const styled = (rs ? merge(base, resolveStyle(ctx, rs).run) : base) ?? {};
  return merge(styled, runFmt(rPr, ctx.th)) ?? styled;
}
const safeLink = (url: string | undefined): string | undefined => (url && /^(https?:|mailto:|ftp:|ftps:|tel:)/i.test(url) ? url.slice(0, 2000) : undefined);

function emit(ctx: Ctx, p: ParaState, text: string, rPr: XEl | null, override?: { font?: string }): void {
  if (!text) return;
  const top = ctx.fields[ctx.fields.length - 1];
  if (top && (!top.result || top.skip)) return;
  const f = resolveRun(ctx, p.base, rPr);
  if (f.hidden) return;
  const base = implicit(ctx, p.kind);
  const extra: Marks = {};
  const link = safeLink(p.link ?? top?.link);
  if (link) extra.link = link;
  if (p.open.size) extra.c = [...p.open];
  if (p.ins) extra.ins = p.ins; else if (p.del) extra.del = p.del;
  let script: Script | null = null, buf = '';
  const first = p.para.runs.length;
  const flush = (): void => {
    if (!buf) return;
    const script0 = script ?? 'latin';
    const m = marksFor(f, script0, ctx, base, script0 === 'cs' ? [...buf].map(scriptCode).find(Boolean) : '');
    if (override?.font) m.font = override.font;
    // The longest kind of text decides the height of the paragraph's lines.
    const size = (f.cx === true ? f.sizeCs ?? ctx.baseCsSize : f.size) ?? base.size;
    const key = `${m.font ?? base.font}|${size}|${m.b ? 1 : 0}|${m.i ? 1 : 0}`;
    const tall = p.tall.get(key) ?? { font: m.font ?? base.font, size, bold: !!m.b, italic: !!m.i, len: 0 };
    tall.len += buf.length;
    p.tall.set(key, tall);
    p.para.runs.push({ ...m, ...extra, t: buf });
    buf = '';
  };
  for (const ch of text) {
    const s = scriptOf(ch);
    if (s === null || s === script) { buf += ch; continue; }
    flush();
    script = s; buf += ch;
  }
  flush();
  // A comment whose range holds no text of its own sits on the run that follows it.
  const added = p.para.runs.slice(first);
  for (const r of added) if ('t' in r) for (const id of r.c ?? []) p.touched.add(id);
  if (p.point.length) {
    let last: Extract<Run, { t: string }> | undefined;
    for (const r of added) if ('t' in r && r.t.trim()) last = r;
    if (last) { last.c = [...new Set([...(last.c ?? []), ...p.point])]; for (const id of p.point) p.touched.add(id); p.point = []; }
  }
  if (top?.toc) top.seen = true;
}
function suggest(ctx: Ctx, el: XEl, kind: 'ins' | 'del'): string {
  const id = `s${S(el, 'id') || ++ctx.doc.seq}`;
  if (!ctx.doc.suggestions.some((s) => s.id === id)) ctx.doc.suggestions.push({ id, kind, author: S(el, 'author') || 'user', at: S(el, 'date') ?? '' });
  return id;
}
function pageBreak(ctx: Ctx, p: ParaState): void {
  const empty = !p.para.runs.length && !p.before.length && !p.after.length && !p.extra.length;
  if (!(empty && !p.continued)) finish(ctx, p, true);
  p.out.push({ type: 'pagebreak', id: newId(ctx.doc, 'b') });
  ctx.blocks++;
  p.para = p.mk();
  p.before = []; p.after = []; p.extra = [];
  p.continued = true;
}
function addMath(p: ParaState, el: XEl): void {
  const tex = el.n === 'oMathPara' ? kids(el, 'oMath').map(omml).join(' ') : omml(el);
  if (tex.trim()) p.para.runs.push({ eq: tex.slice(0, 2000) });
}
/** Text of a text box: its paragraphs go after the paragraph the box is anchored to. */
function textBox(ctx: Ctx, p: ParaState, box: XEl): void {
  ctx.warn('text boxes were placed after the paragraph they are anchored to');
  for (const b of box.c) {
    if (b.n === 'p') { const out: Block[] = []; importPara(ctx, b, {}, out); for (const x of out) if (x.type === 'p') p.extra.push(x); }
    else if (b.n === 'tbl') for (const flat of flattenTable(ctx, b, {}, 'tables inside other tables were written as text')) p.extra.push(flat);
  }
}
function picture(ctx: Ctx, p: ParaState, blip: XEl | undefined, w: number, h: number, alt: string | undefined, where: 'inline' | 'before' | 'after'): boolean {
  // DrawingML pictures say r:embed, legacy VML ones r:id.
  const part = blip ? ctx.pkg.target(ctx.part, attr(blip, 'embed') || attr(blip, 'id')) : null;
  if (!part) return false;
  const kind = imageKind(part);
  if (kind !== 'raster' && kind !== 'svg') {
    ctx.warn(kind === 'metafile' ? 'pictures in WMF or EMF format could not be shown' : 'a picture in a format the browser cannot draw was replaced by a placeholder');
    p.para.runs.push({ color: '#808080', t: `[${(alt || 'picture').slice(0, 80)}]` });
    return true;
  }
  let bytes: Uint8Array | null = null;
  try { bytes = ctx.pkg.bytes(part); } catch { bytes = null; }
  if (!bytes || !bytes.length) return false;
  if (bytes.length > 25_000_000) { ctx.warn('a picture larger than 25 MB was left out'); return true; }
  let width = Math.round(w), height = Math.round(h);
  if (width > ctx.contentW) { height = Math.round((height * ctx.contentW) / width); width = ctx.contentW; }
  const run: Run = { img: dataUrl(kind === 'svg' ? 'image/svg+xml' : mimeOf(part), bytes), ...(width > 0 ? { w: width } : {}), ...(height > 0 ? { h: height } : {}), ...(alt ? { alt: alt.slice(0, 500) } : {}) };
  if (where === 'before') p.before.push(run); else if (where === 'after') p.after.push(run); else p.para.runs.push(run);
  return true;
}
function drawing(ctx: Ctx, p: ParaState, el: XEl, anchored: boolean): boolean {
  const box = all(el, 'txbxContent')[0];
  if (box) textBox(ctx, p, box);
  const blip = all(el, 'blip').find((b) => attr(b, 'embed'));
  if (!blip) return !!box;
  const anchor = kid(el, 'anchor');
  if (anchor && flag(anchor, 'behindDoc')) { ctx.warn('pictures behind the text (watermarks, page backgrounds) were left out'); return true; }
  const ext = all(el, 'extent')[0];
  const docPr = all(el, 'docPr')[0];
  const alt = S(docPr, 'descr') || S(docPr, 'name') || undefined;
  if (!anchored) return picture(ctx, p, blip, emuPx(num(ext, 'cx')), emuPx(num(ext, 'cy')), alt, 'inline');
  ctx.warn('floating pictures were placed in line with the text');
  const v = all(el, 'positionV')[0];
  const from = S(v, 'relativeFrom'), align = S(kid(v, 'align'), 'val');
  const offset = number(kid(v, 'posOffset')?.t);
  const where: 'inline' | 'before' | 'after' = from === 'line' ? 'inline' : from === 'paragraph' && (align === 'top' || (align === undefined && (offset ?? 0) < 0)) ? 'before' : 'after';
  return picture(ctx, p, blip, emuPx(num(ext, 'cx')), emuPx(num(ext, 'cy')), alt, where);
}
/** Width and height in pixels of a VML shape's `style` attribute. */
function vmlSize(style: string | undefined): { w: number; h: number } {
  const one = (name: string): number => {
    const m = style ? new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([\\d.]+)(pt|in|cm|mm|px)?`, 'i').exec(style) : null;
    if (!m) return 0;
    const v = parseFloat(m[1]);
    return Math.round((m[2] === 'pt' ? v * 4 / 3 : m[2] === 'in' ? v * 96 : m[2] === 'cm' ? v * 37.8 : m[2] === 'mm' ? v * 3.78 : v) * 10) / 10;
  };
  return { w: one('width'), h: one('height') };
}
function vml(ctx: Ctx, p: ParaState, el: XEl): boolean {
  const box = all(el, 'txbxContent')[0];
  if (box) { textBox(ctx, p, box); return true; }
  const data = all(el, 'imagedata')[0];
  if (!data) return false;
  const size = vmlSize(S(kid(el, 'shape'), 'style'));
  return picture(ctx, p, data, size.w, size.h, S(data, 'title') || undefined, 'inline');
}
/** mc:AlternateContent: what the first branch that yields a picture or a text box holds. */
function alternate(ctx: Ctx, p: ParaState, el: XEl): void {
  const count = (): number => p.para.runs.length + p.before.length + p.after.length + p.extra.length;
  for (const branch of el.c) {
    if (branch.n !== 'Choice' && branch.n !== 'Fallback') continue;
    const before = count();
    for (const x of branch.c) {
      if (x.n === 'drawing') drawing(ctx, p, x, kid(x, 'anchor') !== null);
      else if (x.n === 'pict' || x.n === 'object') vml(ctx, p, x);
    }
    if (count() > before) return;
  }
}
const SYMBOL: Record<string, string> = { F0B7: '•', F0B0: '°', F0B1: '±', F0B3: '≥', F0A3: '≤', F0B9: '≠', F0B4: '÷', F0D7: '⋅', F0D8: '×', F0BB: '↵', F0E5: 'Σ', F0E9: 'Ω', F0D6: '√', F0A5: '∞', F0D1: '≈', F0DE: '⇒', F0DF: '⇒', F0E1: '→', F0AC: '←', F0E2: '↓', F0AF: '↑', F0B6: '∂', F0D5: '∏', F0F2: '∫', F0D3: 'Δ', F044: 'Δ', F061: 'α', F062: 'β', F063: 'χ', F064: 'δ', F065: 'ε', F066: 'φ', F067: 'γ', F068: 'η', F069: 'ι', F06A: 'ϕ', F06B: 'κ', F06C: 'λ', F06D: 'μ', F06E: 'ν', F070: 'π', F071: 'θ', F072: 'ρ', F073: 'σ', F074: 'τ', F075: 'υ', F077: 'ω', F078: 'ξ', F079: 'ψ', F07A: 'ζ' };
/** A `w:sym` character, and the font it has to be drawn in when it is neither Symbol nor Wingdings. */
function symbolText(sym: XEl): { text: string; font?: string } {
  const code = (S(sym, 'char') ?? '').toUpperCase().padStart(4, '0');
  const font = (S(sym, 'font') ?? '').toLowerCase();
  const ch = String.fromCodePoint(parseInt(code, 16) || 0);
  if (font === 'symbol') return { text: SYMBOL[code] ?? ch };
  if (font === 'wingdings' || font === 'webdings') return { text: font === 'wingdings' ? WINGDINGS[ch] ?? ch : ch, font: font === 'wingdings' && WINGDINGS[ch] ? undefined : 'Wingdings' };
  return { text: ch };
}
const parseInstr = (instr: string): [string, string] => { const m = /^\s*([A-Za-z]+)\s*([\s\S]*)$/.exec(instr); return m ? [m[1].toUpperCase(), m[2].trim().replace(/^"|"$/g, '')] : ['', '']; };
function fieldChar(ctx: Ctx, p: ParaState, c: XEl, rPr: XEl | null): void {
  const type = S(c, 'fldCharType');
  const top = ctx.fields[ctx.fields.length - 1];
  if (type === 'begin') { ctx.fields.push({ instr: '', result: false, skip: false }); return; }
  if (type === 'separate' && top) {
    top.result = true;
    const [name, arg] = parseInstr(top.instr);
    if (name === 'HYPERLINK') top.link = safeLink(arg);
    if (name === 'TOC') { top.toc = true; top.start = p.out.length; }
    if (ctx.hf && (name === 'PAGE' || name === 'NUMPAGES')) {
      emit(ctx, p, name === 'PAGE' ? '{page}' : '{pages}', rPr);
      top.skip = true;
    }
    return;
  }
  if (type === 'end' && top) {
    ctx.fields.pop();
    if (top.toc && !top.seen) {
      // A table of contents nobody has filled in: the document's own, built from its headings.
      while (p.out.length > (top.start ?? 0)) p.out.pop();
      p.out.push({ type: 'toc', id: newId(ctx.doc, 'b') });
      ctx.blocks++;
      p.para.runs = [];
      p.drop = true;
    }
  }
}
function fieldSimple(ctx: Ctx, p: ParaState, c: XEl): void {
  const [name, arg] = parseInstr(S(c, 'instr') ?? '');
  const firstRun = kids(c, 'r')[0];
  if (ctx.hf && (name === 'PAGE' || name === 'NUMPAGES')) { emit(ctx, p, name === 'PAGE' ? '{page}' : '{pages}', firstRun ? kid(firstRun, 'rPr') : null); return; }
  if (name === 'TOC' && !kids(c, 'r').length) return;
  const prev = p.link;
  if (name === 'HYPERLINK') p.link = safeLink(arg);
  inline(ctx, p, c);
  p.link = prev;
}
function noteRef(ctx: Ctx, p: ParaState, id: string | undefined, kind: 'footnotes' | 'endnotes'): void {
  if (!id) return;
  const key = `${kind === 'footnotes' ? 'f' : 'e'}${id}`;
  let fn = ctx.noteIds.get(key);
  if (!fn) {
    fn = newId(ctx.doc, 'f');
    ctx.noteIds.set(key, fn);
    ctx.doc.footnotes.push({ id: fn, text: ctx.notes.get(key) ?? '' });
  }
  p.para.runs.push({ fn });
}
function linkOf(ctx: Ctx, el: XEl): string | undefined {
  const id = attr(el, 'id');
  if (!id) return undefined;
  const rel = ctx.pkg.rels(ctx.part).find((r) => r.id === id);
  return rel?.external ? safeLink(rel.target) : undefined;
}
function doRun(ctx: Ctx, p: ParaState, r: XEl): void {
  const rPr = kid(r, 'rPr');
  for (const c of r.c) {
    switch (c.n) {
      case 't': case 'delText': emit(ctx, p, c.t, rPr); break;
      case 'tab': case 'ptab': emit(ctx, p, '\t', rPr); break;
      case 'br': {
        const type = S(c, 'type') ?? 'textWrapping';
        if (type === 'page') pageBreak(ctx, p); else if (type === 'textWrapping') emit(ctx, p, '\n', rPr);
        break;
      }
      case 'cr': emit(ctx, p, '\n', rPr); break;
      case 'noBreakHyphen': emit(ctx, p, '\u2011', rPr); break;
      case 'sym': { const s = symbolText(c); emit(ctx, p, s.text, rPr, s.font ? { font: s.font } : undefined); break; }
      case 'drawing': drawing(ctx, p, c, kid(c, 'anchor') !== null); break;
      case 'pict': case 'object': vml(ctx, p, c); break;
      case 'footnoteReference': noteRef(ctx, p, S(c, 'id'), 'footnotes'); break;
      case 'endnoteReference': noteRef(ctx, p, S(c, 'id'), 'endnotes'); break;
      case 'AlternateContent': alternate(ctx, p, c); break;
      case 'oMath': case 'oMathPara': addMath(p, c); break;
      case 'fldSimple': fieldSimple(ctx, p, c); break;
      case 'fldChar': fieldChar(ctx, p, c, rPr); break;
      case 'instrText': { const top = ctx.fields[ctx.fields.length - 1]; if (top) top.instr += c.t; break; }
      case 'ruby': { const base = kid(c, 'rubyBase'); if (base) inline(ctx, p, base); break; }
      default: break;
    }
  }
}
function inline(ctx: Ctx, p: ParaState, el: XEl): void {
  for (const c of el.c) {
    switch (c.n) {
      case 'r': doRun(ctx, p, c); break;
      case 'hyperlink': { const prev = p.link; p.link = linkOf(ctx, c) ?? prev; inline(ctx, p, c); p.link = prev; break; }
      case 'ins': case 'moveTo': case 'del': case 'moveFrom': {
        const wasIns = p.ins, wasDel = p.del, kind = c.n === 'ins' || c.n === 'moveTo' ? 'ins' : 'del';
        p.ins = kind === 'ins' ? suggest(ctx, c, kind) : undefined;
        p.del = kind === 'del' ? suggest(ctx, c, kind) : undefined;
        inline(ctx, p, c);
        p.ins = wasIns; p.del = wasDel;
        break;
      }
      case 'smartTag': case 'customXml': case 'sdt': inline(ctx, p, kid(c, 'sdtContent') ?? c); break;
      case 'fldSimple': fieldSimple(ctx, p, c); break;
      case 'commentRangeStart': { const cm = ctx.commentOf.get(S(c, 'id') ?? ''); if (cm) p.open.add(cm.id); break; }
      case 'commentRangeEnd': {
        const cm = ctx.commentOf.get(S(c, 'id') ?? '');
        if (cm) { p.open.delete(cm.id); if (!p.touched.has(cm.id)) p.point.push(cm.id); }
        break;
      }
      case 'oMath': case 'oMathPara': addMath(p, c); break;
      default:
        // Some writers put what belongs in a run straight into the paragraph.
        if (RUN_CONTENT.has(c.n)) doRun(ctx, p, { c: [c], t: '', a: {}, q: {}, n: 'r' });
        break;
    }
  }
}
const RUN_CONTENT = new Set(['drawing', 'pict', 'object', 'AlternateContent', 'fldChar', 'instrText', 't']);
const BOX_RE = /^([☐□◻❑▢▯☑☒✓✔])(\s|\t)+/;
const BOXES_ON = '☑☒✓✔';
/** The font and size that decide the height of a paragraph's lines: those of its longest text. */
function dominant(p: ParaState, ctx: Ctx): { font: string; size: number; bold?: boolean; italic?: boolean } {
  let best: { font: string; size: number; bold: boolean; italic: boolean; len: number } | undefined;
  for (const t of p.tall.values()) if (!best || t.len > best.len) best = t;
  if (best) return best;
  return { font: p.base.latin ?? ctx.baseFont, size: p.base.size ?? ctx.baseSize };
}
function finish(ctx: Ctx, p: ParaState, force = false): void {
  const para = p.para;
  if (p.drop) { p.drop = false; return; }
  // A checkbox typed at the start of the paragraph makes a checklist item.
  const first = para.runs[0];
  if (!para.list && first && 't' in first) {
    const m = BOX_RE.exec(first.t);
    if (m) { para.list = 'check'; if (BOXES_ON.includes(m[1])) para.checked = true; first.t = first.t.slice(m[0].length); }
  }
  const eff = p.eff;
  const dom = dominant(p, ctx);
  const mult = (eff.line ?? 240) / 240;
  if (eff.rule === 'exact' && eff.line && eff.line >= 20) para.lhx = twipsPt(eff.line);
  else if (eff.rule === 'atLeast' && eff.line && eff.line >= 20) para.lhm = twipsPt(eff.line);
  else if (mult > 0) para.lh = round2(Math.max(0.5, natural(dom.font, dom.bold, dom.italic)) * mult);
  const single = natural(dom.font, dom.bold, dom.italic);
  let before = eff.before !== undefined ? twipsPt(eff.before) : eff.beforeLines !== undefined ? round1((eff.beforeLines / 100) * dom.size * single) : undefined;
  const after = eff.after !== undefined ? twipsPt(eff.after) : eff.afterLines !== undefined ? round1((eff.afterLines / 100) * dom.size * single) : undefined;
  // Paragraphs of one style that asks for it sit right under each other, whatever their spacing.
  const prev = p.out[p.out.length - 1];
  if (eff.contextual && p.styleId && prev?.type === 'p' && ctx.wordStyle.get(prev) === p.styleId) { before = 0; prev.sa = 0; }
  if (before && before > 0) para.sb = Math.min(200, before); else if (para.style) para.sb = 0;
  if (after && after > 0) para.sa = Math.min(200, after); else if (para.style) para.sa = 0;
  // A comment whose range holds no text sits on the last word of the paragraph.
  if (p.point.length) {
    let last: Extract<Run, { t: string }> | undefined;
    for (const r of para.runs) if ('t' in r && r.t.trim()) last = r;
    if (last) { last.c = [...new Set([...(last.c ?? []), ...p.point])]; }
    p.point = [];
  }
  if (p.before.length || p.after.length) para.runs = normalizeRuns([...p.before, ...para.runs, ...p.after]);
  // An empty paragraph is as tall as its font is: the page gives it the document's font, so the difference goes before it.
  if (!para.runs.length) {
    const size = p.base.size ?? ctx.baseSize;
    const gap = (size - ctx.baseSize) * natural(p.base.latin ?? ctx.baseFont) * mult;
    if (gap > 1) para.sb = round1((para.sb ?? 0) + gap);
  }
  if (force || !p.continued || para.runs.length || p.extra.length) {
    para.runs = normalizeRuns(para.runs);
    p.out.push(para);
    if (p.styleId) ctx.wordStyle.set(para, p.styleId);
    ctx.blocks++;
    for (const extra of p.extra) { p.out.push(extra); ctx.blocks++; }
  }
  p.extra = [];
}

/** A Word paragraph style as the look of the model's style: size, colour and Latin font where they differ from the built-in
 * look. Bold and italic stay on the runs, since a run must be able to differ from its style. */
function styleLook(ctx: Ctx, kind: ParaStyle, style: ResolvedStyle | undefined): StyleLook {
  const f = merge(ctx.defaults.run, style?.run) ?? {};
  const built = STYLE_LOOK[kind];
  const look: StyleLook = {};
  if (f.size !== undefined && Math.round(f.size * 2) / 2 !== built.size) look.size = Math.round(f.size * 2) / 2;
  if (f.color && f.color !== (built.color ?? '#000000')) look.color = f.color;
  if (f.latin && clean(f.latin).toLowerCase() !== ctx.baseFont.toLowerCase()) look.font = shownFont(ctx, clean(f.latin), 'latin').slice(0, 80);
  if (built.italic && !f.i) look.italic = false;
  return look;
}

function importPara(ctx: Ctx, pEl: XEl, env: Env, out: Block[]): void {
  if (ctx.blocks > MAX_BLOCKS) return;
  const pPr = kid(pEl, 'pPr');
  const styleId = S(kid(pPr, 'pStyle'), 'val');
  const style = styleId ? resolveStyle(ctx, styleId) : undefined;
  const direct = paraFmt(pPr, ctx.th);
  let numId = direct.numId, ilvl = direct.ilvl;
  if (numId === undefined && style) { numId = style.para.numId; ilvl ??= style.para.ilvl; }
  const linked = styleId ? ctx.styleNum.get(styleId) : undefined;
  if (numId === undefined && linked) { numId = linked.numId; ilvl ??= linked.ilvl; }
  const level = numId !== undefined && numId > 0 ? levelOf(ctx, numId, ilvl ?? 0) : undefined;
  const eff = mergePara(mergePara(mergePara(ctx.defaults.para, env.para), level?.para), mergePara(style?.para, direct)) ?? {};
  // The list level's character formatting is for its label only (see levelOf), not for the text of the item.
  const base = merge(merge(ctx.defaults.run, env.run), style?.run) ?? {};
  if (eff.pageBefore && out[out.length - 1]?.type !== 'pagebreak') { out.push({ type: 'pagebreak', id: newId(ctx.doc, 'b') }); ctx.blocks++; }
  const kind = styleId ? paraKind(ctx, styleId) : 'normal';
  if (kind !== 'normal' && styleId && !ctx.looks.has(kind)) ctx.looks.set(kind, styleLook(ctx, kind, style));
  const sizePt = base.size ?? ctx.baseSize;
  const chars = (v: number | undefined): number | undefined => (v === undefined ? undefined : (v / 100) * sizePt * 20);
  const mk = (): Para => {
    const para = emptyPara(newId(ctx.doc, 'b'));
    if (kind !== 'normal') para.style = kind;
    if (eff.align === 'center') para.align = 'center';
    else if (eff.align === 'right' || eff.align === 'end') para.align = 'right';
    else if (eff.align === 'both' || eff.align === 'distribute' || eff.align === 'thaiDistribute') para.align = 'justify';
    const left = chars(eff.leftChars) ?? eff.left, right = chars(eff.rightChars) ?? eff.right;
    const first = chars(eff.firstChars) ?? eff.first, hanging = chars(eff.hangingChars) ?? eff.hanging;
    if (level && numId !== undefined) {
      para.list = level.check === undefined ? (level.bullet ? 'bullet' : 'number') : 'check';
      para.lvl = Math.min(8, Math.max(0, ilvl ?? 0));
      if (level.check) para.checked = true;
      if (level.check === undefined) {
        para.lid = listId(ctx, numId);
        if (level.suff === 'space') para.lsuf = 'space'; else if (level.suff === 'nothing') para.lsuf = 'none';
      }
      if (left) para.pl = twipsPt(left);
      if (hanging) para.pf = -twipsPt(hanging); else if (first) para.pf = twipsPt(first);
    } else {
      const whole = left !== undefined && left > 0 && left % 720 === 0 && left <= 8 * 720;
      if (left && whole && !hanging) para.ind = left / 720;
      else if (left) para.pl = twipsPt(left);
      if (hanging) para.pf = -twipsPt(hanging); else if (first) para.pf = twipsPt(first);
    }
    if (right) para.pr = twipsPt(right);
    const stops = Object.entries(eff.tabs ?? {}).filter(([, t]) => !t.clear)
      .map(([pos, t]) => ({ pos: twipsPt(Number(pos)), al: t.al, ...(t.lead ? { lead: t.lead } : {}) }))
      .filter((t) => t.pos > 0 && t.pos <= 40_000).sort((a, b) => a.pos - b.pos).slice(0, 32);
    if (stops.length) para.tabs = stops;
    if (eff.keep) para.keep = true;
    if (eff.bg && eff.bg !== '#ffffff') para.bg = eff.bg;
    for (const [side, key] of SIDES) { const b = eff.bdr?.[side]; if (b) para[key as 'bt'] = b; }
    if (para.bt || para.bb || para.bl || para.br) para.bpad = eff.bpad ?? 1;
    return para;
  };
  const p: ParaState = { para: mk(), out, base, eff, mk, kind, styleId, open: new Set(), touched: new Set(), point: [], before: [], after: [], extra: [], continued: false, drop: false, tall: new Map() };
  inline(ctx, p, pEl);
  finish(ctx, p);
}

/* ---------------- tables ---------------- */

interface TcProps { borders: Record<string, string>; fill?: string; valign?: 'top' | 'middle'; mar: Record<string, number> }
interface Anchor { r: number; c: number; span: number; rows: number; last: XEl; extra: XEl[] }
type Spot = { kind: 'cell'; tc: XEl; span: number; a: Anchor | null; c: number } | { kind: 'hspan' } | { kind: 'vm'; a: Anchor };
interface TableCtx { style: ResolvedStyle; borders: Record<string, string>; mar: Record<string, number>; look: Record<string, boolean> }
const TBL_SIDES: [string, string][] = [['top', 'top'], ['left', 'left'], ['bottom', 'bottom'], ['right', 'right'], ['insideH', 'insideH'], ['insideV', 'insideV'], ['left', 'start'], ['right', 'end']];
const MAR_SIDES = ['top', 'left', 'bottom', 'right'];

function tcProps(tcPr: XEl | null, ctx: Ctx): TcProps {
  const t: TcProps = { borders: {}, mar: {} };
  if (!tcPr) return t;
  const b = kid(tcPr, 'tcBorders');
  if (b) for (const [side, name] of TBL_SIDES) { const l = borderLine(kid(b, name), ctx.th); if (l) t.borders[side] = l; }
  const fill = wordColor(kid(tcPr, 'shd'), 'fill', ctx.th);
  if (fill) t.fill = fill;
  const va = S(kid(tcPr, 'vAlign'), 'val');
  if (va === 'top' || va === 'center') t.valign = va === 'top' ? 'top' : 'middle';
  const m = kid(tcPr, 'tcMar');
  if (m) for (const side of MAR_SIDES) { const e = kid(m, side); if (e) t.mar[side] = num(e, 'w'); }
  return t;
}
const mergeTc = (a: TcProps | null | undefined, b: TcProps | null | undefined): TcProps => (b ? { borders: { ...a?.borders, ...b.borders }, fill: b.fill ?? a?.fill, valign: b.valign ?? a?.valign, mar: { ...a?.mar, ...b.mar } } : a ?? { borders: {}, mar: {} });
/** The conditional parts of the table style that apply to a cell. */
function condsOf(T: TableCtx, r: number, c: number, span: number, rows: number, R: number, C: number): string[] {
  const L = T.look;
  const firstRow = L.firstRow && r === 0, lastRow = L.lastRow && r + rows >= R;
  const firstCol = L.firstCol && c === 0, lastCol = L.lastCol && c + span >= C;
  const types: string[] = [];
  if (!L.noVBand && !firstCol && !lastCol) types.push((c - (L.firstCol ? 1 : 0)) % 2 === 0 ? 'band1Vert' : 'band2Vert');
  if (!L.noHBand && !firstRow && !lastRow) types.push((r - (L.firstRow ? 1 : 0)) % 2 === 0 ? 'band1Horz' : 'band2Horz');
  if (firstCol) types.push('firstCol');
  if (lastCol) types.push('lastCol');
  if (firstRow) types.push('firstRow');
  if (lastRow) types.push('lastRow');
  if (firstRow && firstCol) types.push('nwCell');
  if (firstRow && lastCol) types.push('neCell');
  if (lastRow && firstCol) types.push('swCell');
  if (lastRow && lastCol) types.push('seCell');
  return types;
}
function cellContent(ctx: Ctx, tc: XEl, env: Env): Para[] {
  const out: Block[] = [];
  for (const b of tc.c) {
    if (b.n === 'p') importPara(ctx, b, env, out);
    else if (b.n === 'tbl') out.push(...flattenTable(ctx, b, env, 'tables inside other tables were written as text'));
    else if (b.n === 'sdt') for (const x of kid(b, 'sdtContent')?.c ?? []) if (x.n === 'p') importPara(ctx, x, env, out);
  }
  const paras = out.filter((b): b is Para => b.type === 'p');
  return paras.length ? paras : [emptyPara(newId(ctx.doc, 'b'))];
}
/** A table where the model has none (inside a cell, in a header) as paragraphs: one per row, the cells separated by tabs. */
function flattenTable(ctx: Ctx, tbl: XEl, env: Env, message: string): Para[] {
  ctx.warn(message);
  const out: Para[] = [];
  for (const tr of rowsOf(tbl)) {
    const runs: Run[] = [];
    for (const tc of kids(tr, 'tc')) for (const para of cellContent(ctx, tc, env)) runs.push(...para.runs, { t: '\t' });
    out.push({ ...emptyPara(newId(ctx.doc, 'b')), runs });
  }
  return out;
}
/** The rows of a table, also when they are wrapped in content controls or tracked changes. */
function rowsOf(tbl: XEl): XEl[] {
  const out: XEl[] = [];
  for (const c of tbl.c) {
    if (c.n === 'tr') out.push(c);
    else if (c.n === 'sdt') out.push(...kids(kid(c, 'sdtContent') ?? c, 'tr'));
    else if (c.n === 'customXml' || c.n === 'ins' || c.n === 'del' || c.n === 'smartTag') out.push(...kids(c, 'tr'));
  }
  return out;
}
function importTable(ctx: Ctx, tbl: XEl, out: Block[]): void {
  if (ctx.blocks > MAX_BLOCKS) return;
  const tblPr = kid(tbl, 'tblPr');
  const styleId = S(kid(tblPr, 'tblStyle'), 'val');
  const style = styleId ? resolveStyle(ctx, styleId) : NO_STYLE;
  const T: TableCtx = { style, borders: {}, mar: { top: 0, left: 108, bottom: 0, right: 108 }, look: { firstRow: true, lastRow: false, firstCol: false, lastCol: false, noHBand: false, noVBand: true } };
  const lookEl = kid(tblPr, 'tblLook');
  if (lookEl) {
    if (S(lookEl, 'firstRow') === undefined && S(lookEl, 'val') !== undefined) {
      const v = parseInt(S(lookEl, 'val') ?? '', 16) || 0;
      T.look = { firstRow: !!(v & 0x0020), lastRow: !!(v & 0x0040), firstCol: !!(v & 0x0100), lastCol: !!(v & 0x0200), noHBand: !!(v & 0x0800), noVBand: !!(v & 0x0400) };
    } else {
      T.look = { firstRow: flag(lookEl, 'firstRow'), lastRow: flag(lookEl, 'lastRow'), firstCol: flag(lookEl, 'firstColumn'), lastCol: flag(lookEl, 'lastColumn'), noHBand: flag(lookEl, 'noHBand'), noVBand: flag(lookEl, 'noVBand') };
    }
  }
  for (const pr of [...style.tblPr, ...(tblPr ? [tblPr] : [])]) {
    const b = kid(pr, 'tblBorders');
    if (b) for (const [side, name] of TBL_SIDES) { const l = borderLine(kid(b, name), ctx.th); if (l) T.borders[side] = l; }
    const m = kid(pr, 'tblCellMar');
    if (m) for (const side of MAR_SIDES) { const e = kid(m, side); if (e && !['nil', 'auto', 'pct'].includes(S(e, 'type') ?? '')) T.mar[side] = num(e, 'w'); }
  }
  // The grid: every cell at its place, merged cells as one with the cells under it marked.
  const trs = rowsOf(tbl);
  const open: (Anchor | null)[] = [];
  const grid: (Spot | null)[][] = [];
  let C = 0;
  trs.forEach((tr, r) => {
    if (kid(kid(tr, 'trPr'), 'hidden') && onOff(kid(kid(tr, 'trPr'), 'hidden'))) return;
    const row: (Spot | null)[] = [];
    let col = 0;
    for (const tc of kids(tr, 'tc')) {
      const tcPr = kid(tc, 'tcPr');
      const span = Math.max(1, Math.min(MAX_COLS, Math.round(num(kid(tcPr, 'gridSpan'), 'val', 1))));
      const vm = kid(tcPr, 'vMerge'), hm = kid(tcPr, 'hMerge');
      if (hm && !S(hm, 'val')) {
        // The rest of a cell merged sideways: the cell to its left is that much wider.
        const prev = [...row].reverse().find((s): s is Spot => !!s);
        if (prev && prev.kind === 'cell') {
          for (let k = prev.span; k < prev.span + span; k++) open[prev.c + k] = prev.a;
          prev.span += span;
          while (row.length < prev.c + prev.span) row.push({ kind: 'hspan' });
        }
        continue;
      }
      if (vm && !S(vm, 'val')) {
        // The rest of a cell merged downwards: it belongs to the next column where a merge from above is still open.
        let at = col;
        while (at < MAX_COLS && !(open[at] && row[at] === undefined)) at++;
        const a = at < MAX_COLS ? open[at] : null;
        if (a) {
          for (let k = 0; k < span && at + k < MAX_COLS; k++) if (open[at + k] === a) row[at + k] = { kind: 'vm', a };
          a.rows = r - a.r + 1; a.last = tc; a.extra.push(tc);
          col = at + span;
          continue;
        }
      }
      // A cell of its own takes the next free place and ends any merge that was open there.
      while (col < MAX_COLS && row[col] !== undefined) col++;
      if (col + span > MAX_COLS) { ctx.warn('a table with more than 50 columns was cut'); break; }
      const a: Anchor | null = vm ? { r, c: col, span, rows: 1, last: tc, extra: [] } : null;
      row[col] = { kind: 'cell', tc, span, a, c: col };
      for (let k = 0; k < span; k++) { if (row[col + k] === undefined) row[col + k] = { kind: 'hspan' }; open[col + k] = a; }
      col += span;
    }
    if (!row.length) row.push({ kind: 'cell', tc: new XEl('tc'), span: 1, a: null, c: 0 });
    for (let c = 0; c < row.length; c++) {
      const a = open[c];
      if (!a) continue;
      const s = row[c];
      if (!s) { a.rows = r - a.r + 1; row[c] = { kind: 'vm', a }; }
      else if (s.kind === 'cell' && s.a !== a) open[c] = null;
    }
    for (let c = row.length; c < open.length; c++) open[c] = null;
    grid.push(row);
    C = Math.max(C, row.length);
  });
  const R = grid.length;
  if (!R) return;
  // What each cell looks like.
  const props: (TcProps | null)[][] = grid.map((row) => row.map((s) => (s?.kind === 'cell' ? tcProps(kid(s.tc, 'tcPr'), ctx) : null)));
  for (let r = 0; r < R; r++) for (let c = 0; c < grid[r].length; c++) {
    const s = grid[r][c];
    if (!s || s.kind !== 'cell') continue;
    let tc = tcProps(style.tcPr[0], ctx);
    for (const pr of style.tcPr.slice(1)) tc = mergeTc(tc, tcProps(pr, ctx));
    for (const type of condsOf(T, r, c, s.span, s.a?.rows ?? 1, R, C)) for (const part of style.conds.get(type) ?? []) tc = mergeTc(tc, tcProps(part.tcPr, ctx));
    props[r][c] = mergeTc(tc, props[r][c]);
  }
  const eff = (tc: TcProps, r: number, c: number, span: number, rows: number, side: string): string | undefined => {
    if (tc.borders[side]) return tc.borders[side];
    const edge = side === 'top' ? r === 0 : side === 'bottom' ? r + rows >= R : side === 'left' ? c === 0 : c + span >= C;
    if (edge) return T.borders[side];
    return side === 'top' || side === 'bottom' ? T.borders.insideH : T.borders.insideV;
  };
  const rows: Cell[][] = [];
  for (let r = 0; r < R; r++) {
    const line: Cell[] = [];
    for (let c = 0; c < C; c++) {
      const s = grid[r][c] ?? null;
      if (!s || s.kind === 'vm') { line.push(s ? { paras: [], hidden: true } : { paras: [emptyPara(newId(ctx.doc, 'b'))] }); continue; }
      if (s.kind === 'hspan') { line.push({ paras: [], hidden: true }); continue; }
      const tc = props[r][c] ?? { borders: {}, mar: {} };
      const rowsN = s.a?.rows ?? 1;
      let run = merge(ctx.defaults.run, style.run), para = mergePara(ctx.defaults.para, style.para);
      for (const type of condsOf(T, r, c, s.span, rowsN, R, C)) for (const part of style.conds.get(type) ?? []) { run = merge(run, part.run); para = mergePara(para, part.para); }
      const paras = cellContent(ctx, s.tc, { run, para });
      for (const x of s.a?.extra ?? []) paras.push(...cellContent(ctx, x, { run, para }));
      const cell: Cell = { paras };
      if (s.span > 1) cell.cs = s.span;
      if (rowsN > 1) cell.rs = rowsN;
      if (tc.fill && tc.fill !== '#ffffff') cell.bg = tc.fill;
      if (tc.valign) cell.va = tc.valign;
      const pad = tc.mar.left;
      if (pad !== undefined && pad >= 0) cell.pad = twipsPx(pad);
      // A merged cell shows the bottom border of its last part.
      const lastBottom = s.a ? tcProps(kid(s.a.last, 'tcPr'), ctx).borders.bottom : undefined;
      line.push(cell);
      (cell as Cell & { _b?: Record<string, string | undefined> })._b = {
        top: eff(tc, r, c, s.span, rowsN, 'top'), bottom: lastBottom ?? eff(tc, r, c, s.span, rowsN, 'bottom'),
        left: eff(tc, r, c, s.span, rowsN, 'left'), right: eff(tc, r, c, s.span, rowsN, 'right'),
      };
    }
    rows.push(line);
  }
  // The table's own borders are the ones most of its edges and inside lines have; cells that differ keep theirs.
  const b = (cell: Cell): Record<string, string | undefined> => (cell as Cell & { _b?: Record<string, string | undefined> })._b ?? {};
  const most = (vals: (string | undefined)[]): string | undefined => {
    const count = new Map<string, number>();
    let best: string | undefined, n = 0;
    for (const v of vals) if (v) { const k = (count.get(v) ?? 0) + 1; count.set(v, k); if (k > n) { best = v; n = k; } }
    return best;
  };
  const visible = (r: number, c: number): boolean => { const s = grid[r][c]; return !!s && s.kind === 'cell'; };
  const t: Table = { type: 'table', id: newId(ctx.doc, 'b'), rows };
  const tb = {
    bt: most(rows[0].filter((_, c) => visible(0, c)).map((x) => b(x).top)),
    bb: most(rows[R - 1].filter((_, c) => visible(R - 1, c)).map((x) => b(x).bottom)),
    bl: most(rows.filter((_, r) => visible(r, 0)).map((x) => b(x[0]).left)),
    br: most(rows.filter((_, r) => visible(r, C - 1)).map((x) => b(x[C - 1]).right)),
    bih: most(rows.slice(1).flatMap((line, r) => line.filter((_, c) => visible(r + 1, c)).map((x) => b(x).top))),
    biv: most(rows.flatMap((line, r) => line.slice(1).filter((_, c) => visible(r, c + 1)).map((x) => b(x).left))),
  };
  const any = Object.values(tb).some(Boolean);
  if (any) for (const k of ['bt', 'bb', 'bl', 'br', 'bih', 'biv'] as const) t[k] = tb[k] ?? 'none';
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    const cell = rows[r][c];
    if (cell.hidden) continue;
    const s = grid[r][c];
    if (!s || s.kind !== 'cell') continue;
    const rowsN = s.a?.rows ?? 1, sides = b(cell);
    const want = { bt: r === 0 ? t.bt : t.bih, bb: r + rowsN >= R ? t.bb : t.bih, bl: c === 0 ? t.bl : t.biv, br: c + s.span >= C ? t.br : t.biv };
    for (const [key, side] of [['bt', 'top'], ['bb', 'bottom'], ['bl', 'left'], ['br', 'right']] as const) if (sides[side] && sides[side] !== want[key]) cell[key] = sides[side];
    delete (cell as Cell & { _b?: unknown })._b;
  }
  // Width: the grid's columns, fitted to the page.
  const gridCols = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => num(g, 'w'));
  const known = gridCols.slice(0, C).map((w) => twipsPx(w));
  const typical = known.length ? known.reduce((a, v) => a + v, 0) / known.length : 0;
  const colPx = Array.from({ length: C }, (_, c) => (gridCols[c] !== undefined ? known[c] : Math.max(0, typical)));
  const sum = colPx.reduce((a, v) => a + v, 0);
  const tw = kid(tblPr, 'tblW');
  const twType = S(tw, 'type') ?? 'auto', twVal = num(tw, 'w');
  let want = sum;
  if (twType === 'pct') want = (ctx.contentW * twVal) / 5000;
  else if (twType === 'dxa') want = twipsPx(twVal);
  if (sum > 0 && want >= ctx.contentW - 24) t.widths = colPx.map((v) => Math.max(1, round2(v)));
  else if (sum > 0 && want > 0) {
    const w = Math.min(want, ctx.contentW);
    t.width = Math.max(10, Math.round(w));
    t.widths = colPx.map((v) => Math.max(1, round2((v * w) / sum)));
  }
  const jc = S(kid(tblPr, 'jc'), 'val');
  if (jc === 'center') t.align = 'center'; else if (jc === 'right' || jc === 'end') t.align = 'right';
  t.pad = round2(twipsPx(T.mar.left ?? 108));
  t.tv = round2(twipsPx(T.mar.top ?? 0));
  const heights = trs.map((tr) => { const h = kid(kid(tr, 'trPr'), 'trHeight'); return h ? twipsPx(num(h, 'val')) : 0; });
  if (heights.some((h) => h > 0)) {
    t.rowH = heights.map((h) => (h > 0 ? Math.min(5000, round2(h)) : undefined));
    if (trs.some((tr) => S(kid(kid(tr, 'trPr'), 'trHeight'), 'hRule') === 'exact')) t.rowExact = true;
  }
  out.push(t);
  ctx.blocks += rows.length * C;
}

/* ---------------- page, headers, notes, comments ---------------- */

function importHf(ctx: Ctx, part: string): HeaderFooter | undefined {
  const root = ctx.pkg.xml(part);
  if (!root) return undefined;
  const save = { hf: ctx.hf, part: ctx.part, fields: ctx.fields };
  ctx.hf = true; ctx.part = part; ctx.fields = [];
  const out: Block[] = [];
  for (const c of root.c) {
    if (c.n === 'p') importPara(ctx, c, {}, out);
    else if (c.n === 'tbl') out.push(...flattenTable(ctx, c, {}, 'a table in a header or footer was written as text'));
    else if (c.n === 'sdt') for (const x of kid(c, 'sdtContent')?.c ?? []) if (x.n === 'p') importPara(ctx, x, {}, out);
  }
  Object.assign(ctx, save);
  while (out.length && out[out.length - 1].type === 'p' && !(out[out.length - 1] as Para).runs.length) out.pop();
  const paras = out.filter((b): b is Para => b.type === 'p');
  return paras.length ? { text: '', paras } : undefined;
}
function pageSetup(ctx: Ctx, sect: XEl): void {
  const sz = kid(sect, 'pgSz'), mar = kid(sect, 'pgMar');
  const w = num(sz, 'w', 11906), h = num(sz, 'h', 16838);
  const size = pageSizeFromTwips(w, h);
  ctx.doc.page.size = size.size;
  if (size.dims) ctx.doc.page.dims = size.dims;
  ctx.doc.page.orientation = w > h ? 'landscape' : 'portrait';
  const inch = (v: number): number => Math.round((v / 1440) * 100) / 100;
  if (mar) {
    ctx.doc.page.margins = { top: inch(num(mar, 'top', 1440)), right: inch(num(mar, 'right', 1440)), bottom: inch(num(mar, 'bottom', 1440)), left: inch(num(mar, 'left', 1440) + num(mar, 'gutter')) };
    ctx.doc.page.header = inch(num(mar, 'header', 720));
    ctx.doc.page.footer = inch(num(mar, 'footer', 720));
  }
  const pg = pageInches(ctx.doc.page), m = ctx.doc.page.margins;
  ctx.contentW = Math.max(48, Math.round((pg.w - m.left - m.right) * 96));
  // Headers and footers of the first section only; even pages share the default ones.
  const hf = (tag: string, type: string): HeaderFooter | undefined => {
    const ref = kids(sect, tag).find((x) => S(x, 'type') === type || (type === 'default' && S(x, 'type') === undefined));
    const part = ref ? ctx.pkg.target('word/document.xml', attr(ref, 'id')) : null;
    return part ? importHf(ctx, part) : undefined;
  };
  if (kid(sect, 'titlePg')) {
    ctx.doc.firstPageDifferent = true;
    ctx.doc.firstHeader = hf('headerReference', 'first');
    ctx.doc.firstFooter = hf('footerReference', 'first');
  }
  ctx.doc.header = hf('headerReference', 'default');
  ctx.doc.footer = hf('footerReference', 'default');
  if (num(kid(sect, 'cols'), 'num') > 1) ctx.warn('the page has several columns; the text was imported as one');
  if (kid(sect, 'pgBorders')) ctx.warn('page borders were not imported');
}
/** The first section's properties, which stand at the end of that section. */
function firstSection(body: XEl): XEl | null {
  for (const c of body.c) {
    if (c.n === 'p') { const sect = kid(kid(c, 'pPr'), 'sectPr'); if (sect) return sect; }
    else if (c.n === 'sdt') { const sect = all(kid(c, 'sdtContent') ?? c, 'sectPr')[0]; if (sect) return sect; }
  }
  return kid(body, 'sectPr');
}
function importBlocks(ctx: Ctx, container: XEl, env: Env, out: Block[], first: XEl | null): void {
  for (const c of container.c) {
    if (ctx.blocks > MAX_BLOCKS) { ctx.warn(`only the first ${MAX_BLOCKS} paragraphs and tables were imported`); return; }
    if (c.n === 'p') {
      importPara(ctx, c, env, out);
      const sect = kid(kid(c, 'pPr'), 'sectPr');
      if (sect && sect !== first) {
        if (S(kid(sect, 'type'), 'val') !== 'continuous' && out[out.length - 1]?.type !== 'pagebreak') { out.push({ type: 'pagebreak', id: newId(ctx.doc, 'b') }); ctx.blocks++; }
        ctx.warn('the document has several sections; its page setup and headers are those of the first one');
      }
    } else if (c.n === 'tbl') importTable(ctx, c, out);
    else if (c.n === 'sdt') importBlocks(ctx, kid(c, 'sdtContent') ?? c, env, out, first);
    else if (c.n === 'altChunk') ctx.warn('embedded content from other files (altChunk) was not imported');
  }
}
function notesOf(ctx: Ctx, pkg: Package, part: string | null, kind: 'footnotes' | 'endnotes'): void {
  const root = part ? pkg.xml(part) : null;
  if (!root) return;
  for (const n of kids(root, kind === 'footnotes' ? 'footnote' : 'endnote')) {
    const id = S(n, 'id');
    if (!id || id === '-1' || id === '0') continue;
    const lines: string[] = [];
    for (const p of kids(n, 'p')) {
      let text = '';
      for (const r of kids(p, 'r')) {
        if (kid(r, 'footnoteRef') || kid(r, 'endnoteRef')) continue;
        for (const t of kids(r, 't')) text += t.t;
        if (kid(r, 'tab')) text += ' ';
      }
      if (text.trim()) lines.push(text);
    }
    ctx.notes.set(`${kind === 'footnotes' ? 'f' : 'e'}${id}`, lines.join('\n').slice(0, 20_000));
  }
}
const paraText = (p: XEl): string => all(p, 't').map((t) => t.t).join('');

/* ---------------- equations (OMML → the model's TeX subset) ---------------- */

const NARY: Record<string, string> = { '\u2211': 'sum', '\u222B': 'int', '\u220F': 'prod', '\u222E': 'oint', '\u222F': 'oint', '\u2210': 'coprod' };
const ACCENT: Record<string, string> = { '\u0302': 'hat', '\u0303': 'tilde', '\u0304': 'bar', '\u0305': 'bar', '\u0307': 'dot', '\u0308': 'ddot', '\u20D7': 'vec', '\u030C': 'check', '\u0306': 'breve', '\u0301': 'acute', '\u0300': 'grave' };
const content = (el: XEl | null | undefined): string => (el ? el.c.map(omml).join('') : '');
const only = (el: XEl): string => kids(el, 'e').map(content).join('');
/** An Office Math equation as the TeX-like text the model keeps: fractions, roots, scripts, n-ary operators,
 * delimiters and accents of one argument. */
function omml(el: XEl): string {
  switch (el.n) {
    case 't': return el.t;
    case 'r': return kids(el, 't').map((t) => t.t).join('');
    case 'f': return `\\frac{${content(kid(el, 'num'))}}{${content(kid(el, 'den'))}}`;
    case 'rad': { const deg = content(kid(el, 'deg')); return `\\sqrt${deg ? `[${deg}]` : ''}{${content(kid(el, 'e'))}}`; }
    case 'sSup': return `${only(el)}^{${content(kid(el, 'sup'))}}`;
    case 'sSub': return `${only(el)}_{${content(kid(el, 'sub'))}}`;
    case 'sSubSup': return `${only(el)}_{${content(kid(el, 'sub'))}}^{${content(kid(el, 'sup'))}}`;
    case 'sPre': return `_{${content(kid(el, 'sub'))}}^{${content(kid(el, 'sup'))}}${only(el)}`;
    case 'nary': {
      const chr = S(kid(kid(el, 'naryPr'), 'chr'), 'val') ?? '\u222B';
      return `\\${NARY[chr] ?? 'int'}${kid(el, 'sub') ? `_{${content(kid(el, 'sub'))}}` : ''}${kid(el, 'sup') ? `^{${content(kid(el, 'sup'))}}` : ''}{${only(el)}}`;
    }
    case 'd': {
      const pr = kid(el, 'dPr');
      const beg = S(kid(pr, 'begChr'), 'val') ?? '(';
      return (kid(pr, 'begChr') && S(kid(pr, 'begChr'), 'val') === '' ? '' : beg) + kids(el, 'e').map(content).join(S(kid(pr, 'sepChr'), 'val') ?? ',') + (kid(pr, 'endChr') && S(kid(pr, 'endChr'), 'val') === '' ? '' : S(kid(pr, 'endChr'), 'val') ?? ')');
    }
    case 'func': return `${content(kid(el, 'fName'))}(${only(el)})`;
    case 'acc': { const name = ACCENT[S(kid(kid(el, 'accPr'), 'chr'), 'val') ?? '\u0302'] ?? ''; return name ? `\\${name}{${only(el)}}` : only(el); }
    case 'bar': return kid(kid(el, 'barPr'), 'pos') && S(kid(kid(el, 'barPr'), 'pos'), 'val') === 'bot' ? `\\underline{${only(el)}}` : `\\overline{${only(el)}}`;
    case 'limLow': return `${only(el)}_{${content(kid(el, 'lim'))}}`;
    case 'limUpp': return `${only(el)}^{${content(kid(el, 'lim'))}}`;
    case 'm': return `(${kids(el, 'mr').map((mr) => kids(mr, 'e').map(content).join(', ')).join('; ')})`;
    case 'eqArr': return kids(el, 'e').map(content).join('; ');
    default: return content(el);
  }
}

/* ---------------- entry ---------------- */

/** Reads a .docx file into a document. Throws when the file is not a Word document. */
export function importDocx(bytes: Uint8Array, title: string, opts: ImportOptions = {}): DocxImport {
  const problems: string[] = [];
  const warn = (m: string): void => { if (!problems.includes(m)) problems.push(m); };
  const pkg = Package.open(bytes);
  if (!pkg.has('word/document.xml')) throw new Error('this is not a Word document — a .doc file from Word 97–2003 must be saved as .docx first');
  const th = themeOf(pkg);
  const doc = emptyDoc(title);
  const fontTable = pkg.xml(pkg.related('word/styles.xml', 'fontTable') ?? (pkg.has('word/fontTable.xml') ? 'word/fontTable.xml' : ''));
  const fontInfo = new Map<string, FontInfo>();
  if (fontTable) for (const f of kids(fontTable, 'font')) { const name = S(f, 'name'); if (name) fontInfo.set(name.toLowerCase(), { alt: S(kid(f, 'altName'), 'val') || undefined, family: S(kid(f, 'family'), 'val') || undefined }); }
  const ctx: Ctx = {
    pkg, th, doc, warn, defaults: { run: {}, para: {} }, defs: new Map(), styles: new Map(), nums: new Map(), abstracts: [], styleNum: new Map(), lists: {}, levelCache: new Map(),
    commentOf: new Map(), comments: [], notes: new Map(), noteIds: new Map(), baseFont: 'Arial', baseSize: 11, baseCsFont: 'Arial', baseCsSize: 10, looks: new Map(), wordStyle: new WeakMap(), fontInfo, shown: new Map(), hasFont: opts.hasFont, contentW: 624, hf: false, part: 'word/document.xml', fields: [], blocks: 0,
  };
  // Styles: by id, with the document defaults and the default paragraph style as the base of everything.
  const stylesRoot = pkg.xml(pkg.related('word/document.xml', 'styles') ?? (pkg.has('word/styles.xml') ? 'word/styles.xml' : ''));
  if (stylesRoot) {
    for (const s of kids(stylesRoot, 'style')) {
      const id = S(s, 'styleId');
      if (!id) continue;
      ctx.defs.set(id, {
        id, type: S(s, 'type') ?? 'paragraph', name: (S(kid(s, 'name'), 'val') ?? '').toLowerCase(), basedOn: S(kid(s, 'basedOn'), 'val'),
        run: runFmt(kid(s, 'rPr'), th), para: paraFmt(kid(s, 'pPr'), th), tblPr: kid(s, 'tblPr'), tcPr: kid(s, 'tcPr'),
        conds: kids(s, 'tblStylePr').map((c) => ({ type: S(c, 'type') ?? '', tcPr: kid(c, 'tcPr'), run: runFmt(kid(c, 'rPr'), th), para: paraFmt(kid(c, 'pPr'), th) })),
      });
    }
    const dRun = runFmt(path(stylesRoot, 'docDefaults', 'rPrDefault', 'rPr'), th), dPara = paraFmt(path(stylesRoot, 'docDefaults', 'pPrDefault', 'pPr'), th);
    const normal = kids(stylesRoot, 'style').find((s) => S(s, 'type') === 'paragraph' && flag(s, 'default'));
    const normalId = normal ? S(normal, 'styleId') : ctx.defs.has('Normal') ? 'Normal' : undefined;
    const base = normalId ? resolveStyle(ctx, normalId) : NO_STYLE;
    ctx.defaults = { run: merge(dRun, base.run) ?? {}, para: mergePara(dPara, base.para) ?? {} };
  }
  ctx.baseFont = shownFont(ctx, clean(ctx.defaults.run.latin ?? (th.fonts.minorLatin ? clean(th.fonts.minorLatin) : 'Arial')) || 'Arial', 'latin');
  ctx.baseSize = Math.max(6, Math.min(96, Math.round((ctx.defaults.run.size ?? 11) * 2) / 2));
  doc.font = { family: ctx.baseFont.slice(0, 80), size: ctx.baseSize };
  ctx.baseCsFont = shownFont(ctx, clean(ctx.defaults.run.cs ?? th.fonts.minorCs ?? '') || ctx.baseFont, 'Thai');
  ctx.baseCsSize = ctx.defaults.run.sizeCs ?? 10;
  // Numbering.
  const numbering = pkg.xml(pkg.related('word/document.xml', 'numbering') ?? (pkg.has('word/numbering.xml') ? 'word/numbering.xml' : ''));
  if (numbering) {
    ctx.abstracts = kids(numbering, 'abstractNum');
    for (const n of kids(numbering, 'num')) {
      const overrides = new Map<number, { level: XEl | null; start?: number }>();
      for (const o of kids(n, 'lvlOverride')) { const ilvl = num(o, 'ilvl'); overrides.set(ilvl, { level: kid(o, 'lvl'), start: number(S(kid(o, 'startOverride'), 'val')) }); }
      ctx.nums.set(num(n, 'numId'), { abstract: S(kid(n, 'abstractNumId'), 'val') ?? '', overrides });
    }
    for (const a of ctx.abstracts) for (const l of kids(a, 'lvl')) {
      const styleId = S(kid(l, 'pStyle'), 'val');
      if (!styleId) continue;
      const abstractId = attr(a, 'abstractNumId');
      const owner = [...ctx.nums.entries()].find(([, n]) => n.abstract === abstractId);
      ctx.styleNum.set(styleId, { numId: owner ? owner[0] : Number(abstractId), ilvl: num(l, 'ilvl') });
    }
  }
  // Comments, with their replies (Word keeps a reply as a comment of its own that names its parent).
  const commentsPart = pkg.related('word/document.xml', 'comments') ?? (pkg.has('word/comments.xml') ? 'word/comments.xml' : null);
  const commentsRoot = commentsPart ? pkg.xml(commentsPart) : null;
  const byLastPara = new Map<string, Comment>();
  const order: Comment[] = [];
  if (commentsRoot) for (const c of kids(commentsRoot, 'comment')) {
    const id = S(c, 'id');
    if (!id) continue;
    const paras = kids(c, 'p');
    const cm: Comment = { id: newId(doc, 'c'), author: S(c, 'author') || 'user', at: S(c, 'date') ?? '', text: paras.map(paraText).join('\n').slice(0, 20_000), quote: '', replies: [] };
    const lastPara = paras[paras.length - 1];
    const paraId = lastPara ? S(lastPara, 'paraId') : undefined;
    if (paraId) byLastPara.set(paraId, cm);
    ctx.commentOf.set(id, cm);
    order.push(cm);
  }
  const ext = pkg.xml('word/commentsExtended.xml');
  if (ext) {
    const reply = new Set<Comment>();
    for (const e of kids(ext, 'commentEx')) {
      const cm = byLastPara.get(S(e, 'paraId') ?? '');
      const parent = byLastPara.get(S(e, 'paraIdParent') ?? '');
      if (cm && parent) { parent.replies.push({ author: cm.author, at: cm.at, text: cm.text }); reply.add(cm); }
      if (cm && (S(e, 'done') === '1' || S(e, 'done') === 'true')) cm.resolved = true;
    }
    ctx.comments = order.filter((c) => !reply.has(c));
    for (const [wordId, cm] of ctx.commentOf) if (reply.has(cm)) { const parent = ctx.comments.find((c) => c.replies.some((r) => r === cm || (r.author === cm.author && r.text === cm.text && r.at === cm.at))); if (parent) ctx.commentOf.set(wordId, parent); }
  } else ctx.comments = order;
  doc.comments = ctx.comments;
  notesOf(ctx, pkg, pkg.related('word/document.xml', 'footnotes') ?? (pkg.has('word/footnotes.xml') ? 'word/footnotes.xml' : null), 'footnotes');
  notesOf(ctx, pkg, pkg.related('word/document.xml', 'endnotes') ?? (pkg.has('word/endnotes.xml') ? 'word/endnotes.xml' : null), 'endnotes');
  // The page and the text.
  const root = pkg.xml('word/document.xml');
  if (!root) throw new Error('the document part of the Word file could not be read');
  const body = kid(root, 'body') ?? root;
  const background = S(root, 'color');
  if (background && background !== 'auto' && hex6(background) && hex6(background) !== '#ffffff') doc.page.color = hex6(background) ?? undefined;
  const sect = firstSection(body);
  if (sect) pageSetup(ctx, sect);
  const blocks: Block[] = [];
  importBlocks(ctx, body, {}, blocks, sect);
  // Automatic text is white on a dark page.
  if (doc.page.color && isDark(doc.page.color)) for (const b of blocks) if (b.type === 'p') for (const r of b.runs) if ('t' in r && !r.color) r.color = '#ffffff';
  if (Object.keys(ctx.lists).length) doc.lists = ctx.lists;
  // Named styles keep the look the Word file gives them (size, colour, Latin font) in place of the built-in look.
  const styles: NonNullable<Doc['styles']> = {};
  for (const [kind, look] of ctx.looks) if (Object.keys(look).length) styles[kind] = look;
  if (Object.keys(styles).length) doc.styles = styles;
  doc.blocks = blocks;
  // The quoted text of each comment: what its first anchored run says.
  const said = new Map<string, string>();
  for (const b of blocks) {
    const paras: Para[] = b.type === 'p' ? [b] : b.type === 'table' ? b.rows.flatMap((row) => row.flatMap((cell) => cell.paras)) : [];
    for (const p of paras) for (const r of p.runs) if ('t' in r) for (const id of r.c ?? []) if (!said.has(id) && r.t.trim()) said.set(id, r.t.trim().slice(0, 200));
  }
  for (const c of doc.comments) c.quote = said.get(c.id) ?? '';
  const result = normalizeDoc(doc, title);
  return { doc: result.doc, warnings: [...problems, ...result.warnings] };
}
const isDark = (hex: string): boolean => { const n = parseInt(hex.slice(1), 16); return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) < 110; };
