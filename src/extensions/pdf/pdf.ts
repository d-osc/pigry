/** PDF Editor — the pure model.
 *
 * A document is an ordered list of pages. A page shows one page of a PDF file the editor keeps a copy of, or is blank,
 * and carries the marks (text, highlights, pen strokes, shapes, images) drawn over it. Positions are in shown-page
 * points: the unit of the PDF (1/72 inch) in the orientation the page is looked at, with the origin at its top-left
 * corner and y growing downwards — the same system a canvas uses. */

export interface Rect { x: number; y: number; w: number; h: number }
export interface Pt { x: number; y: number }
export interface Size { w: number; h: number }
/** Size of a page as its file shows it (the file's own /Rotate applied) plus that rotation in degrees. */
export interface PageSize extends Size { rotate: number }

export type PdfTool = 'select' | 'hand' | 'text' | 'highlight' | 'ink' | 'rect' | 'ellipse' | 'line' | 'arrow' | 'image';
export type TextAlign = 'left' | 'center' | 'right';

interface MarkBase { id: string }

export interface TextMark extends MarkBase {
  kind: 'text';
  rect: Rect;
  text: string;
  size: number;
  bold: boolean;
  color: string;
  align: TextAlign;
  /** Quarter turns of the text inside the shown page, clockwise (set when the page is turned under it). */
  turn: number;
}
export interface HighlightMark extends MarkBase { kind: 'highlight'; rect: Rect; color: string }
export interface InkMark extends MarkBase { kind: 'ink'; points: Pt[]; color: string; width: number }
export interface ShapeMark extends MarkBase { kind: 'rect' | 'ellipse'; rect: Rect; color: string; width: number; fill: string | null }
export interface LineMark extends MarkBase { kind: 'line' | 'arrow'; from: Pt; to: Pt; color: string; width: number }
/** `src` is a data: URL of a PNG or JPEG. */
export interface ImageMark extends MarkBase { kind: 'image'; rect: Rect; src: string }
export type PdfMark = TextMark | HighlightMark | InkMark | ShapeMark | LineMark | ImageMark;
export type MarkKind = PdfMark['kind'];

export interface PdfSource {
  key: string;
  name: string;
  /** Where the file came from: a worktree path for a PDF of the workspace, null for an import or a page image the editor made. */
  origin: string | null;
  /** Path of the copy kept beside the draft; null while the document has not been stored yet. */
  file: string | null;
  bytes: Uint8Array;
  pages: PageSize[];
}

export interface PdfPage {
  key: string;
  /** null for a blank page. */
  source: string | null;
  index: number;
  /** Quarter turns added on top of the file's own rotation, counter-clockwise as /Rotate is (three of them turn the page clockwise). */
  turn: number;
  /** Size of the page as its file shows it (before `turn`). */
  size: Size;
  /** Rotation the file gives this page in degrees. */
  rotate: number;
  marks: PdfMark[];
}

export interface PdfDoc {
  title: string;
  /** Worktree path this document was last saved to. */
  path: string | null;
  sources: PdfSource[];
  pages: PdfPage[];
}

/* ---- colours, ids, small helpers ---- */

export const BLACK = '#1f2328';
export const MARK_COLORS: readonly string[] = [BLACK, '#656d76', '#e5534b', '#d97a2b', '#e2b203', '#2da44e', '#0969da', '#8250df', '#bf3989', '#ffffff'];
export const HIGHLIGHT_COLORS: readonly string[] = ['#fff176', '#ffcc80', '#a5d6a7', '#90caf9', '#f48fb1'];

let counter = 0;
export const newId = (): string => `m${(counter++).toString(36)}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const clamp = (v: number, low: number, high: number): number => Math.min(high, Math.max(low, v));

export function rgbOf(hex: string): [number, number, number] {
  const text = hex.replace('#', '');
  const full = text.length === 3 ? [...text].map((c) => c + c).join('') : text.padEnd(6, '0');
  const value = Number.parseInt(full.slice(0, 6), 16);
  if (!Number.isFinite(value)) return [0, 0, 0];
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

export const rgbaOf = (hex: string, alpha: number): string => {
  const [r, g, b] = rgbOf(hex);
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${alpha})`;
};

export function decodeDataUrl(src: string): { mime: string; bytes: Uint8Array } | null {
  const match = /^data:([^;,]+)?;base64,(.*)$/s.exec(src);
  if (!match) return null;
  try {
    const bin = atob(match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { mime: match[1] || 'application/octet-stream', bytes };
  } catch {
    return null;
  }
}

export const PDF_EXT = '.pdf';
export const isPdfPath = (path: string): boolean => path.toLowerCase().endsWith(PDF_EXT);
export const nameFromPath = (path: string): string => path.split(/[\\/]/).pop() || path;
export const titleFromName = (name: string): string => name.replace(/\.pdf$/i, '');
/** "report.pdf" → "report-edited.pdf": what Save as proposes for a document that has never been saved. */
export const editedName = (title: string): string => `${titleFromName(title) || 'document'}-edited.pdf`;

/** Where Save as proposes to put a document: where it was saved last, else beside the PDF it was made from, else at the
 * root of the workspace under its title. */
export function proposedPdfPath(doc: PdfDoc): string {
  if (doc.path) return doc.path;
  const origin = doc.sources.find((source) => source.origin)?.origin ?? null;
  if (!origin) return editedName(doc.title);
  const cut = Math.max(origin.lastIndexOf('/'), origin.lastIndexOf('\\'));
  return cut < 0 ? editedName(origin) : `${origin.slice(0, cut)}/${editedName(nameFromPath(origin))}`;
}

/* ---- marks ---- */

export const TEXT_PAD = 3;
export const TEXT_DEFAULT = { size: 14, bold: false, color: BLACK, align: 'left' as TextAlign };

export function textMark(rect: Rect, text = ''): TextMark {
  return { id: newId(), kind: 'text', rect, text, ...TEXT_DEFAULT, turn: 0 };
}
export function highlightMark(rect: Rect): HighlightMark {
  return { id: newId(), kind: 'highlight', rect, color: HIGHLIGHT_COLORS[0] };
}
export function inkMark(points: Pt[]): InkMark {
  return { id: newId(), kind: 'ink', points, color: BLACK, width: 2 };
}
export function shapeMark(kind: 'rect' | 'ellipse', rect: Rect): ShapeMark {
  return { id: newId(), kind, rect, color: '#e5534b', width: 2, fill: null };
}
export function lineMark(kind: 'line' | 'arrow', from: Pt, to: Pt): LineMark {
  return { id: newId(), kind, from, to, color: BLACK, width: 2 };
}
export function imageMark(rect: Rect, src: string): ImageMark {
  return { id: newId(), kind: 'image', rect, src };
}

export const MARK_LABELS: Record<MarkKind, string> = {
  text: 'Text', highlight: 'Highlight', ink: 'Pen', rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', arrow: 'Arrow', image: 'Image',
};

/** The look the tools draw with: what the tool bar holds, and what a mark being edited takes from it. */
export interface MarkStyle { color: string; width: number; fill: string | null; highlight: string; size: number; bold: boolean }
export const DEFAULT_STYLE: MarkStyle = { color: BLACK, width: 2, fill: null, highlight: HIGHLIGHT_COLORS[0], size: TEXT_DEFAULT.size, bold: TEXT_DEFAULT.bold };

/** A mark in the style of the tool bar: each kind takes what applies to it. */
export function styledMark(mark: PdfMark, style: MarkStyle): PdfMark {
  switch (mark.kind) {
    case 'highlight': return { ...mark, color: style.highlight };
    case 'text': return { ...mark, size: style.size, bold: style.bold, color: style.color };
    case 'ink': return { ...mark, color: style.color, width: style.width };
    case 'rect':
    case 'ellipse': return { ...mark, color: style.color, width: style.width, fill: style.fill };
    case 'line':
    case 'arrow': return { ...mark, color: style.color, width: style.width };
    case 'image': return mark;
  }
}

/** The style a mark hands back to the tool bar when it is picked (so the next one is drawn like it). */
export function styleOfMark(mark: PdfMark, style: MarkStyle): MarkStyle {
  switch (mark.kind) {
    case 'highlight': return { ...style, highlight: mark.color };
    case 'text': return { ...style, size: mark.size, bold: mark.bold, color: mark.color };
    case 'ink': return { ...style, color: mark.color, width: mark.width };
    case 'rect':
    case 'ellipse': return { ...style, color: mark.color, width: mark.width, fill: mark.fill };
    case 'line':
    case 'arrow': return { ...style, color: mark.color, width: mark.width };
    case 'image': return style;
  }
}

export const rectOf = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
export function normalizeRect(x1: number, y1: number, x2: number, y2: number): Rect {
  return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
}
export const inRect = (r: Rect, p: Pt, pad = 0): boolean =>
  p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;
export function unionRect(rects: readonly Rect[]): Rect | null {
  if (rects.length === 0) return null;
  const first = rects[0];
  const box = { x: first.x, y: first.y, w: first.w, h: first.h };
  for (const r of rects.slice(1)) {
    const x2 = Math.max(box.x + box.w, r.x + r.w);
    const y2 = Math.max(box.y + box.h, r.y + r.h);
    box.x = Math.min(box.x, r.x);
    box.y = Math.min(box.y, r.y);
    box.w = x2 - box.x;
    box.h = y2 - box.y;
  }
  return box;
}

export function boundsOf(mark: PdfMark): Rect {
  switch (mark.kind) {
    case 'text':
    case 'highlight':
    case 'image':
    case 'rect':
    case 'ellipse':
      return mark.rect;
    case 'line':
    case 'arrow':
      return normalizeRect(mark.from.x, mark.from.y, mark.to.x, mark.to.y);
    case 'ink': {
      let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
      for (const p of mark.points) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
      return mark.points.length ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : { x: 0, y: 0, w: 0, h: 0 };
    }
  }
}

export function moveMark(mark: PdfMark, dx: number, dy: number): PdfMark {
  const pt = (p: Pt): Pt => ({ x: p.x + dx, y: p.y + dy });
  switch (mark.kind) {
    case 'text':
    case 'highlight':
    case 'image':
    case 'rect':
    case 'ellipse':
      return { ...mark, rect: { ...mark.rect, x: mark.rect.x + dx, y: mark.rect.y + dy } };
    case 'line':
    case 'arrow':
      return { ...mark, from: pt(mark.from), to: pt(mark.to) };
    case 'ink':
      return { ...mark, points: mark.points.map(pt) };
  }
}

/** Fits a mark into `box`: boxes are replaced, lines and pen strokes are stretched with the box. Text keeps its size and reflows. */
export function fitMark(mark: PdfMark, box: Rect): PdfMark {
  switch (mark.kind) {
    case 'text':
    case 'highlight':
    case 'image':
    case 'rect':
    case 'ellipse':
      return { ...mark, rect: { ...box } };
    case 'line':
    case 'arrow': {
      const b = boundsOf(mark);
      const sx = b.w > 0.01 ? box.w / b.w : 0;
      const sy = b.h > 0.01 ? box.h / b.h : 0;
      const map = (p: Pt): Pt => ({ x: box.x + (p.x - b.x) * sx, y: box.y + (p.y - b.y) * sy });
      return { ...mark, from: map(mark.from), to: map(mark.to) };
    }
    case 'ink': {
      const b = boundsOf(mark);
      const sx = b.w > 0.01 ? box.w / b.w : 0;
      const sy = b.h > 0.01 ? box.h / b.h : 0;
      return { ...mark, points: mark.points.map((p) => ({ x: box.x + (p.x - b.x) * sx, y: box.y + (p.y - b.y) * sy })) };
    }
  }
}

export function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x; const dy = b.y - a.y;
  const length2 = dx * dx + dy * dy;
  const t = length2 > 0 ? clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / length2, 0, 1) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** The head of an arrow: the line stops at `base` and the triangle's other corners are `left` and `right`; null for a line too short to carry one. */
export function arrowHead(mark: LineMark): { base: Pt; left: Pt; right: Pt } | null {
  const length = Math.hypot(mark.to.x - mark.from.x, mark.to.y - mark.from.y);
  if (length < 0.5) return null;
  const dir = { x: (mark.to.x - mark.from.x) / length, y: (mark.to.y - mark.from.y) / length };
  const head = Math.min(Math.max(10, mark.width * 4), length * 0.5);
  const half = head * 0.4;
  const base = { x: mark.to.x - dir.x * head, y: mark.to.y - dir.y * head };
  const normal = { x: -dir.y, y: dir.x };
  return {
    base,
    left: { x: base.x + normal.x * half, y: base.y + normal.y * half },
    right: { x: base.x - normal.x * half, y: base.y - normal.y * half },
  };
}

export function markHit(mark: PdfMark, p: Pt, tol = 4): boolean {
  switch (mark.kind) {
    case 'text':
    case 'highlight':
    case 'image':
      return inRect(mark.rect, p, tol);
    case 'rect':
      return mark.fill ? inRect(mark.rect, p, tol)
        : inRect(mark.rect, p, tol + mark.width / 2) && !inRect(mark.rect, p, -Math.max(0, tol - mark.width / 2));
    case 'ellipse': {
      const rx = mark.rect.w / 2; const ry = mark.rect.h / 2;
      if (rx <= 0 || ry <= 0) return false;
      const inside = (pad: number): boolean => {
        const nx = (p.x - mark.rect.x - rx) / (rx + pad);
        const ny = (p.y - mark.rect.y - ry) / (ry + pad);
        return nx * nx + ny * ny <= 1;
      };
      return mark.fill ? inside(tol) : inside(tol + mark.width / 2) && !inside(-Math.max(0, tol - mark.width / 2));
    }
    case 'line':
    case 'arrow':
      return distanceToSegment(p, mark.from, mark.to) <= tol + mark.width / 2;
    case 'ink': {
      const reach = Math.max(tol, mark.width / 2);
      if (!inRect(boundsOf(mark), p, reach)) return false;
      for (let i = 1; i < mark.points.length; i++) if (distanceToSegment(p, mark.points[i - 1], mark.points[i]) <= reach) return true;
      return mark.points.length === 1 && Math.hypot(p.x - mark.points[0].x, p.y - mark.points[0].y) <= reach;
    }
  }
}

/** The mark on top at `p`, or null. */
export function hitTest(marks: readonly PdfMark[], p: Pt, tol = 4): PdfMark | null {
  for (let i = marks.length - 1; i >= 0; i--) if (markHit(marks[i], p, tol)) return marks[i];
  return null;
}

export type Handle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';
export const HANDLES: readonly Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export function handlePoint(r: Rect, handle: Handle): Pt {
  const x = handle.includes('w') ? r.x : handle.includes('e') ? r.x + r.w : r.x + r.w / 2;
  const y = handle.includes('n') ? r.y : handle.includes('s') ? r.y + r.h : r.y + r.h / 2;
  return { x, y };
}

export function handleAt(r: Rect, p: Pt, tol: number): Handle | null {
  for (const handle of HANDLES) {
    const h = handlePoint(r, handle);
    if (Math.abs(p.x - h.x) <= tol && Math.abs(p.y - h.y) <= tol) return handle;
  }
  return null;
}

/** The box that results from dragging `handle` of `r` to `p`; with `keepRatio` a corner keeps the box's proportions. */
export function resizeRect(r: Rect, handle: Handle, p: Pt, keepRatio = false): Rect {
  let x1 = r.x; let y1 = r.y; let x2 = r.x + r.w; let y2 = r.y + r.h;
  if (handle.includes('w')) x1 = p.x;
  if (handle.includes('e')) x2 = p.x;
  if (handle.includes('n')) y1 = p.y;
  if (handle.includes('s')) y2 = p.y;
  if (keepRatio && handle.length === 2) {
    const ratio = r.h > 0 && r.w > 0 ? r.h / r.w : 1;
    const w = Math.abs(x2 - x1); const h = Math.abs(y2 - y1);
    if (h / Math.max(w, 0.01) >= ratio) { const side = h / ratio; if (handle.includes('w')) x1 = x2 - side; else x2 = x1 + side; }
    else { const side = w * ratio; if (handle.includes('n')) y1 = y2 - side; else y2 = y1 + side; }
  }
  return normalizeRect(x1, y1, x2, y2);
}

/** Pen strokes keep a point only when it is at least `gap` points away from the previous one; a very long stroke is thinned evenly. */
export function simplifyInk(points: readonly Pt[], gap = 0.6, max = 2400): Pt[] {
  const kept: Pt[] = [];
  for (const p of points) {
    const last = kept[kept.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= gap) kept.push({ x: p.x, y: p.y });
  }
  if (kept.length > max) {
    const step = kept.length / max;
    return kept.filter((_, i) => i % step < 1);
  }
  return kept;
}

/* ---- text layout ---- */

export interface TextStyle { size: number; bold: boolean }
/** Font metrics as fractions of the font size. */
export interface TextMetrics { ascent: number; descent: number; lineHeight: number }

type Segmenter = { segment(text: string): Iterable<{ segment: string }> };
const segmenterOf = (granularity: string): Segmenter | null => {
  const Seg = (Intl as unknown as { Segmenter?: new (locale: string | undefined, options: { granularity: string }) => Segmenter }).Segmenter;
  return Seg ? new Seg(undefined, { granularity }) : null;
};
const wordSegmenter = segmenterOf('word');
const graphemeSegmenter = segmenterOf('grapheme');

/** Words (Thai has no spaces: the segmenter finds word boundaries) and the whitespace between them; graphemes when the segmenter is missing. */
function tokens(text: string): string[] {
  if (wordSegmenter) return [...wordSegmenter.segment(text)].map((part) => part.segment);
  if (graphemeSegmenter) return [...graphemeSegmenter.segment(text)].map((part) => part.segment);
  return [...text];
}
const graphemes = (text: string): string[] => (graphemeSegmenter ? [...graphemeSegmenter.segment(text)].map((part) => part.segment) : [...text]);

/** Breaks `text` into lines no wider than `maxWidth` at word boundaries (at single characters where a word alone does not fit). */
export function wrapLines(text: string, measure: (line: string) => number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\r\n').join('\n').split('\n')) {
    let line = '';
    for (const token of tokens(paragraph)) {
      const blank = token.trim() === '';
      if (line === '' && blank) continue;
      if (line !== '' && measure(line + token) > maxWidth) {
        out.push(line.trimEnd());
        line = '';
        if (blank) continue;
      }
      if (measure(token) > maxWidth) {
        if (line !== '') { out.push(line.trimEnd()); line = ''; }
        for (const ch of graphemes(token)) {
          if (line !== '' && measure(line + ch) > maxWidth) { out.push(line); line = ''; }
          line += ch;
        }
        continue;
      }
      line += token;
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** Where the lines of a text mark begin and which way they run and stack, in shown-page points. */
export function textAxes(mark: TextMark): { origin: Pt; along: Pt; stack: Pt; length: number; depth: number } {
  const r = mark.rect; const p = TEXT_PAD;
  const length = Math.max(1, r.w - 2 * p); const depth = Math.max(1, r.h - 2 * p);
  switch (((mark.turn % 4) + 4) % 4) {
    case 1: return { origin: { x: r.x + r.w - p, y: r.y + p }, along: { x: 0, y: 1 }, stack: { x: -1, y: 0 }, length: depth, depth: length };
    case 2: return { origin: { x: r.x + r.w - p, y: r.y + r.h - p }, along: { x: -1, y: 0 }, stack: { x: 0, y: -1 }, length, depth };
    case 3: return { origin: { x: r.x + p, y: r.y + r.h - p }, along: { x: 0, y: -1 }, stack: { x: 1, y: 0 }, length: depth, depth: length };
    default: return { origin: { x: r.x + p, y: r.y + p }, along: { x: 1, y: 0 }, stack: { x: 0, y: 1 }, length, depth };
  }
}

export interface TextLayout {
  lines: string[];
  /** Width of every line in points. */
  widths: number[];
  /** Where each line starts along the text axis, after alignment. */
  offsets: number[];
  lineHeight: number;
  ascent: number;
}

/** Wraps a text mark for the box it is in; `measure` gives the width of a string in the mark's style. */
export function layoutText(mark: TextMark, metrics: TextMetrics, measure: (text: string, style: TextStyle) => number): TextLayout {
  const style: TextStyle = { size: mark.size, bold: mark.bold };
  const axes = textAxes(mark);
  const lines = wrapLines(mark.text, (text) => measure(text, style), axes.length);
  const widths = lines.map((text) => measure(text, style));
  const offsets = widths.map((width) => (mark.align === 'center' ? (axes.length - width) / 2 : mark.align === 'right' ? axes.length - width : 0));
  return { lines, widths, offsets, lineHeight: Math.max(1, Math.round(mark.size * metrics.lineHeight)), ascent: mark.size * metrics.ascent };
}

/** Starting point of the baseline of line `i`, in shown-page points. */
export function lineBaseline(mark: TextMark, layout: TextLayout, i: number): Pt {
  const axes = textAxes(mark);
  const along = layout.offsets[i] ?? 0;
  const down = i * layout.lineHeight + layout.ascent;
  return { x: axes.origin.x + axes.along.x * along + axes.stack.x * down, y: axes.origin.y + axes.along.y * along + axes.stack.y * down };
}

/* ---- pages and documents ---- */

export interface PagePreset { id: string; label: string; w: number; h: number }
export const PAGE_SIZES: readonly PagePreset[] = [
  { id: 'a4', label: 'A4', w: 595.28, h: 841.89 },
  { id: 'letter', label: 'Letter', w: 612, h: 792 },
  { id: 'legal', label: 'Legal', w: 612, h: 1008 },
  { id: 'a3', label: 'A3', w: 841.89, h: 1190.55 },
  { id: 'a5', label: 'A5', w: 419.53, h: 595.28 },
];
export const sizeById = (id: string): Size => {
  const preset = PAGE_SIZES.find((entry) => entry.id === id) ?? PAGE_SIZES[0];
  return { w: preset.w, h: preset.h };
};

export function docFromSource(source: PdfSource): PdfDoc {
  return {
    title: titleFromName(source.name), path: null, sources: [source],
    pages: source.pages.map((size, index): PdfPage => ({ key: newId(), source: source.key, index, turn: 0, size: { w: size.w, h: size.h }, rotate: size.rotate, marks: [] })),
  };
}

export function blankDoc(title: string, size: Size): PdfDoc {
  return { title, path: null, sources: [], pages: [{ key: newId(), source: null, index: 0, turn: 0, size: { ...size }, rotate: 0, marks: [] }] };
}

/** Size of the page as it is looked at now. */
export function displaySize(page: PdfPage): Size {
  return ((page.turn % 2) + 2) % 2 === 1 ? { w: page.size.h, h: page.size.w } : page.size;
}

/** Rotation written into the saved file: what the file already had plus the editor's turns (counter-clockwise, as /Rotate is). */
export function savedRotation(page: PdfPage): number {
  return (((page.rotate + 90 * (((page.turn % 4) + 4) % 4)) % 360) + 360) % 360;
}

export const pageOf = (doc: PdfDoc, key: string): PdfPage | undefined => doc.pages.find((page) => page.key === key);

function patchPage(doc: PdfDoc, key: string, change: (page: PdfPage) => PdfPage): PdfDoc {
  let changed = false;
  const pages = doc.pages.map((page) => {
    if (page.key !== key) return page;
    const next = change(page);
    if (next !== page) changed = true;
    return next;
  });
  return changed ? { ...doc, pages } : doc;
}

/** The page with other marks — or the page itself when they are the same, so that a change that changed nothing is no
 * step in the history. */
function withMarks(page: PdfPage, marks: PdfMark[]): PdfPage {
  if (marks.length === page.marks.length && marks.every((mark, index) => mark === page.marks[index])) return page;
  return { ...page, marks };
}

export function addMark(doc: PdfDoc, key: string, mark: PdfMark): PdfDoc {
  return patchPage(doc, key, (page) => withMarks(page, [...page.marks, mark]));
}

export function removeMarks(doc: PdfDoc, key: string, ids: readonly string[]): PdfDoc {
  return patchPage(doc, key, (page) => withMarks(page, page.marks.filter((mark) => !ids.includes(mark.id))));
}

/** Replaces every mark of a page (a drag that has ended). */
export function setMarks(doc: PdfDoc, key: string, marks: PdfMark[]): PdfDoc {
  return patchPage(doc, key, (page) => withMarks(page, marks));
}

/** Changes one mark; what is not in `patch` stays. */
export function patchMark(doc: PdfDoc, key: string, id: string, patch: Partial<PdfMark>): PdfDoc {
  return patchPage(doc, key, (page) => withMarks(page, page.marks.map((mark) => (mark.id === id ? ({ ...mark, ...patch } as PdfMark) : mark))));
}

/** Moves the marks `ids` by the same offset. */
export function moveMarks(doc: PdfDoc, key: string, ids: readonly string[], dx: number, dy: number): PdfDoc {
  return patchPage(doc, key, (page) => withMarks(page, page.marks.map((mark) => (ids.includes(mark.id) ? moveMark(mark, dx, dy) : mark))));
}

interface Marked { doc: PdfDoc; ids: string[] }

/** Copies of the marks `ids`, on top of everything else and nudged aside so they are seen. */
export function duplicateMarks(doc: PdfDoc, key: string, ids: readonly string[]): Marked {
  const copies = pageOf(doc, key)?.marks.filter((mark) => ids.includes(mark.id)) ?? [];
  return pasteMarks(doc, key, copies);
}

export function reorderMark(doc: PdfDoc, key: string, id: string, where: 'forward' | 'backward' | 'front' | 'back'): PdfDoc {
  return patchPage(doc, key, (page) => {
    const at = page.marks.findIndex((mark) => mark.id === id);
    if (at < 0) return page;
    const marks = [...page.marks];
    const [mark] = marks.splice(at, 1);
    if (!mark) return page;
    if (where === 'front') marks.push(mark);
    else if (where === 'back') marks.unshift(mark);
    else marks.splice(clamp(at + (where === 'forward' ? 1 : -1), 0, marks.length), 0, mark);
    return withMarks(page, marks);
  });
}

/** Puts copies of `marks` on a page, on top and nudged aside, and hands back the ids of the copies. */
export function pasteMarks(doc: PdfDoc, key: string, marks: readonly PdfMark[]): Marked {
  const copies = marks.map((mark) => moveMark({ ...mark, id: newId() } as PdfMark, 10, 10));
  if (copies.length === 0) return { doc, ids: [] };
  return { doc: patchPage(doc, key, (page) => withMarks(page, [...page.marks, ...copies])), ids: copies.map((mark) => mark.id) };
}

const turnPoint = (p: Pt, extent: number, clockwise: boolean): Pt => (clockwise ? { x: extent - p.y, y: p.x } : { x: p.y, y: extent - p.x });
const turnRect = (r: Rect, extent: number, clockwise: boolean): Rect =>
  clockwise ? { x: extent - r.y - r.h, y: r.x, w: r.h, h: r.w } : { x: r.y, y: extent - r.x - r.w, w: r.h, h: r.w };

/** Turns the marks of a page with it, so they stay where they were drawn on the paper: `extent` is the page's shown
 * height before a clockwise turn and its shown width before a counter-clockwise one. */
export function turnMarks(marks: readonly PdfMark[], clockwise: boolean, extent: number): PdfMark[] {
  return marks.map((mark): PdfMark => {
    switch (mark.kind) {
      case 'text':
        return { ...mark, rect: turnRect(mark.rect, extent, clockwise), turn: mark.turn + (clockwise ? 1 : 3) };
      case 'highlight':
      case 'image':
      case 'rect':
      case 'ellipse':
        return { ...mark, rect: turnRect(mark.rect, extent, clockwise) };
      case 'line':
      case 'arrow':
        return { ...mark, from: turnPoint(mark.from, extent, clockwise), to: turnPoint(mark.to, extent, clockwise) };
      case 'ink':
        return { ...mark, points: mark.points.map((p) => turnPoint(p, extent, clockwise)) };
    }
  });
}

/** Turns a page a quarter clockwise or counter-clockwise; its marks turn with it. */
export function turnPage(doc: PdfDoc, key: string, clockwise: boolean): PdfDoc {
  return patchPage(doc, key, (page) => {
    const shown = displaySize(page);
    return { ...page, turn: page.turn + (clockwise ? 3 : 1), marks: turnMarks(page.marks, clockwise, clockwise ? shown.h : shown.w) };
  });
}

/** A page with new keys for itself and its marks, without the marks' identities. */
function freshPage(page: PdfPage): PdfPage {
  return { ...page, key: newId(), marks: page.marks.map((mark) => ({ ...mark, id: newId() } as PdfMark)) };
}

export function deletePages(doc: PdfDoc, keys: readonly string[]): PdfDoc {
  // A PDF always has a page: when every page is picked, the last one stays.
  const pages = doc.pages.filter((page) => !keys.includes(page.key));
  if (pages.length === doc.pages.length) return doc;
  return { ...doc, pages: pages.length > 0 ? pages : [doc.pages[doc.pages.length - 1]] };
}

export function duplicatePages(doc: PdfDoc, keys: readonly string[]): PdfDoc {
  if (!doc.pages.some((page) => keys.includes(page.key))) return doc;
  const pages: PdfPage[] = [];
  for (const page of doc.pages) {
    pages.push(page);
    if (keys.includes(page.key)) pages.push(freshPage(page));
  }
  return { ...doc, pages };
}

export function movePage(doc: PdfDoc, key: string, toIndex: number): PdfDoc {
  const from = doc.pages.findIndex((page) => page.key === key);
  if (from < 0) return doc;
  const to = clamp(toIndex, 0, doc.pages.length - 1);
  if (from === to) return doc;
  const pages = [...doc.pages];
  const [page] = pages.splice(from, 1);
  if (!page) return doc;
  pages.splice(to, 0, page);
  return { ...doc, pages };
}

/** A blank page of `size` after the page `after` (at the start when `after` is null). */
export function insertBlank(doc: PdfDoc, after: string | null, size: Size): PdfDoc {
  const at = after === null ? 0 : doc.pages.findIndex((page) => page.key === after) + 1;
  const page: PdfPage = { key: newId(), source: null, index: 0, turn: 0, size: { ...size }, rotate: 0, marks: [] };
  const pages = [...doc.pages];
  pages.splice(at, 0, page);
  return { ...doc, pages };
}

/** Pages of another file after the page `after` (at the start when null); every page when `indices` is omitted. */
export function insertPages(doc: PdfDoc, source: PdfSource, after: string | null, indices?: readonly number[]): PdfDoc {
  const wanted = indices ?? source.pages.map((_, index) => index);
  const added = wanted.filter((index) => index >= 0 && index < source.pages.length).map((index): PdfPage => {
    const size = source.pages[index];
    return { key: newId(), source: source.key, index, turn: 0, size: { w: size.w, h: size.h }, rotate: size.rotate, marks: [] };
  });
  if (added.length === 0) return doc;
  const at = after === null ? 0 : doc.pages.findIndex((page) => page.key === after) + 1;
  const pages = [...doc.pages];
  pages.splice(at, 0, ...added);
  const sources = doc.sources.some((entry) => entry.key === source.key) ? doc.sources : [...doc.sources, source];
  return { ...doc, pages, sources };
}

export function addSource(doc: PdfDoc, source: PdfSource): PdfDoc {
  return doc.sources.some((entry) => entry.key === source.key) ? doc : { ...doc, sources: [...doc.sources, source] };
}

/** The document without the files no page shows any more. */
export function pruneSources(doc: PdfDoc): PdfDoc {
  const used = new Set(doc.pages.map((page) => page.source));
  const sources = doc.sources.filter((source) => used.has(source.key));
  return sources.length === doc.sources.length ? doc : { ...doc, sources };
}

/** Characters a file name in the workspace may keep (letters of every language, digits, dot, dash, underscore). */
export const safeFileName = (name: string): string => name.replace(/[^\p{L}\p{N}._-]+/gu, '-').replace(/^[.\-]+/, '').slice(0, 80) || 'file';

/** A new document out of the pages `keys`, in their document order. */
export function extractPages(doc: PdfDoc, keys: readonly string[], title: string): PdfDoc {
  const pages = doc.pages.filter((page) => keys.includes(page.key)).map(freshPage);
  if (pages.length === 0) return blankDoc(title, PAGE_SIZES[0]);
  const used = new Set(pages.map((page) => page.source).filter((key): key is string => key !== null));
  return { title, path: null, pages, sources: doc.sources.filter((source) => used.has(source.key)) };
}

/** The marks of the whole document — to tell whether anything was drawn. */
export const countMarks = (doc: PdfDoc): number => doc.pages.reduce((sum, page) => sum + page.marks.length, 0);

/* ---- history ---- */

export interface History<T> { past: T[]; present: T; future: T[] }
const HISTORY_LIMIT = 100;

export const initialHistory = <T>(present: T): History<T> => ({ past: [], present, future: [] });
export const canUndo = <T>(history: History<T>): boolean => history.past.length > 0;
export const canRedo = <T>(history: History<T>): boolean => history.future.length > 0;

export function commit<T>(history: History<T>, next: T, limit = HISTORY_LIMIT): History<T> {
  if (Object.is(next, history.present)) return history;
  return { past: [...history.past.slice(-(limit - 1)), history.present], present: next, future: [] };
}

export function undo<T>(history: History<T>): History<T> {
  const previous = history.past[history.past.length - 1];
  if (previous === undefined) return history;
  return { past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] };
}

export function redo<T>(history: History<T>): History<T> {
  const next = history.future[0];
  if (next === undefined) return history;
  return { past: [...history.past, history.present], present: next, future: history.future.slice(1) };
}

/* ---- what the writer has to produce ---- */

export type SavePage = { source: string; index: number } | { blank: Size };
export interface SavePlan {
  /** The file whose document is edited in place (so its outlines, form fields and metadata survive): the one with the most pages. */
  primary: string | null;
  pages: SavePage[];
}

export function planSave(doc: PdfDoc): SavePlan {
  const counts = new Map<string, number>();
  for (const page of doc.pages) if (page.source !== null) counts.set(page.source, (counts.get(page.source) ?? 0) + 1);
  let primary: string | null = null;
  let best = 0;
  for (const [key, count] of counts) if (count > best) { primary = key; best = count; }
  return {
    primary,
    pages: doc.pages.map((page): SavePage => (page.source === null ? { blank: page.size } : { source: page.source, index: page.index })),
  };
}

/* ---- the document on disk ---- */

export interface DraftPage { key: string; source: string | null; index: number; turn: number; w: number; h: number; rotate: number; marks: PdfMark[] }
export interface DraftSource { key: string; name: string; origin: string | null; file: string | null; pages: PageSize[] }
/** The document without the bytes of its files: what goes into the draft's JSON. */
export interface PdfDraft { version: 1; title: string; path: string | null; sources: DraftSource[]; pages: DraftPage[] }

export function toDraft(doc: PdfDoc): PdfDraft {
  return {
    version: 1, title: doc.title, path: doc.path,
    sources: doc.sources.map((source) => ({ key: source.key, name: source.name, origin: source.origin, file: source.file, pages: source.pages.map((page) => ({ ...page })) })),
    pages: doc.pages.map((page) => ({ key: page.key, source: page.source, index: page.index, turn: page.turn, w: page.size.w, h: page.size.h, rotate: page.rotate, marks: page.marks })),
  };
}

const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const num = (value: unknown, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {});
const sizeOf = (value: unknown): Size => { const v = record(value); return { w: num(v.w, 595.28), h: num(v.h, 841.89) }; };

const MARK_KINDS: readonly MarkKind[] = ['text', 'highlight', 'ink', 'rect', 'ellipse', 'line', 'arrow', 'image'];

/** A mark read back from a draft; unknown or damaged ones are dropped instead of taking the document down. */
export function parseMark(value: unknown): PdfMark | null {
  const mark = record(value);
  const id = str(mark.id);
  if (!id || typeof mark.kind !== 'string' || !MARK_KINDS.includes(mark.kind as MarkKind)) return null;
  const kind = mark.kind as MarkKind;
  const r = record(mark.rect);
  const rect = { x: num(r.x), y: num(r.y), w: num(r.w), h: num(r.h) };
  const pt = (v: unknown): Pt => { const p = record(v); return { x: num(p.x), y: num(p.y) }; };
  const points = list(mark.points).map(pt);
  switch (kind) {
    case 'text': return { id, kind, rect, text: str(mark.text), size: clamp(num(mark.size, TEXT_DEFAULT.size), 4, 400), bold: mark.bold === true, color: str(mark.color, TEXT_DEFAULT.color), align: (['left', 'center', 'right'] as const).find((a) => a === mark.align) ?? 'left', turn: num(mark.turn) };
    case 'highlight': return { id, kind, rect, color: str(mark.color, HIGHLIGHT_COLORS[0]) };
    case 'ink': return points.length ? { id, kind, points, color: str(mark.color, BLACK), width: clamp(num(mark.width, 2), 0.1, 200) } : null;
    case 'rect':
    case 'ellipse': return { id, kind, rect, color: str(mark.color, '#e5534b'), width: clamp(num(mark.width, 2), 0.1, 200), fill: typeof mark.fill === 'string' ? mark.fill : null };
    case 'line':
    case 'arrow': return { id, kind, from: pt(mark.from), to: pt(mark.to), color: str(mark.color, BLACK), width: clamp(num(mark.width, 2), 0.1, 200) };
    case 'image': return typeof mark.src === 'string' && mark.src.startsWith('data:image/') ? { id, kind, rect, src: mark.src } : null;
    default: return null;
  }
}

/** Reads a draft (already parsed JSON) back into a document; `bytesOf` supplies the bytes of every file it kept a copy of. */
export function fromDraft(value: unknown, bytesOf: (source: DraftSource) => Uint8Array): PdfDoc {
  const draft = record(value);
  if (draft.version !== 1 || !Array.isArray(draft.pages) || draft.pages.length === 0) throw new Error('This is not a PDF Editor document.');
  const sources: PdfSource[] = list(draft.sources).map((entry, at): PdfSource => {
    const v = record(entry);
    const pages = list(v.pages).map((page): PageSize => ({ ...sizeOf(page), rotate: num(record(page).rotate) }));
    return { key: str(v.key, `s${at}`), name: str(v.name, 'file.pdf'), origin: typeof v.origin === 'string' ? v.origin : null, file: typeof v.file === 'string' ? v.file : null, pages, bytes: new Uint8Array(0) };
  });
  const pages: PdfPage[] = list(draft.pages).map((entry, at): PdfPage => {
    const v = record(entry);
    const source = typeof v.source === 'string' ? v.source : null;
    const index = Math.max(0, Math.trunc(num(v.index)));
    // A page that points past the end of its file (the copy was replaced) shows the file's last page rather than nothing.
    const limit = source === null ? 0 : (sources.find((s) => s.key === source)?.pages.length ?? 0);
    return {
      key: str(v.key, `p${at}`), source, index: limit > 0 ? Math.min(index, limit - 1) : index, turn: Math.trunc(num(v.turn)),
      size: sizeOf({ w: v.w, h: v.h }), rotate: num(v.rotate), marks: list(v.marks).map(parseMark).filter((mark): mark is PdfMark => mark !== null),
    };
  });
  for (const source of sources) {
    if (source.file === null) throw new Error(`The copy of ${source.name} is missing.`);
    source.bytes = bytesOf(source);
    if (source.pages.length === 0) throw new Error(`${source.name} has no pages.`);
  }
  for (const page of pages) {
    if (page.source !== null && !sources.some((source) => source.key === page.source)) throw new Error(`A page of ${page.source} has no file.`);
  }
  return { title: str(draft.title, 'document'), path: typeof draft.path === 'string' ? draft.path : null, sources, pages };
}

/* ---- the shown page inside the file's page ---- */

export interface Frame {
  /** [a, b, c, d]: a shown vector (x right, y down) as file points (X = a·x + c·y, Y = b·x + d·y). */
  m: [number, number, number, number];
  /** Where the shown page's top-left corner lies on the file's page. */
  c: Pt;
  /** A shown point as a point of the file's page (origin bottom-left, y up). */
  toFile: (p: Pt) => Pt;
  /** A shown direction as a direction of the file's page. */
  vector: (v: Pt) => Pt;
}

/** Linear part and offset for each counter-clockwise quarter turn `k` from the page as it is looked at back to the page
 * of the file: (0, 0) is the page's bottom-left corner at k = 1, its bottom-right at k = 2 and its top-right at k = 3. */
const FRAME_PARTS: readonly [Frame['m'], number, number][] = [
  [[1, 0, 0, -1], 0, 1],
  [[0, -1, -1, 0], 1, 1],
  [[-1, 0, 0, 1], 1, 0],
  [[0, 1, 1, 0], 0, 0],
];

/** Maps the page as it is looked at onto the page of its file (the page box), undoing the file's own rotation and the
 * editor's quarter turns. */
export function pageFrame(page: PdfPage): Frame {
  // Counter-clockwise quarter turns to undo: the file's own rotation plus the editor's.
  const k = (((Math.round(page.rotate / 90) + page.turn) % 4) + 4) % 4;
  const [m, across, down] = FRAME_PARTS[k];
  const shown = displaySize(page);
  const c = { x: across * (k % 2 === 0 ? shown.w : shown.h), y: down * (k % 2 === 0 ? shown.h : shown.w) };
  return {
    m, c,
    toFile: (p) => ({ x: m[0] * p.x + m[2] * p.y + c.x, y: m[1] * p.x + m[3] * p.y + c.y }),
    vector: (v) => ({ x: m[0] * v.x + m[2] * v.y, y: m[1] * v.x + m[3] * v.y }),
  };
}
