/** The marks of a page on a canvas, in shown-page points (the caller scales the canvas). The layers over a page and the
 * thumbnails both go through here, with the geometry the saved file is written with. */
import {
  HANDLES, arrowHead, boundsOf, handlePoint, layoutText, rgbaOf, textAxes,
  type MarkKind, type PdfMark, type Pt, type TextMetrics,
} from './pdf.ts';
import { fontSpec } from './pdfFonts.ts';
import type { MeasureText } from './pdfSave.ts';

export interface ImageCache {
  /** The decoded image of a data URL, or null while it is still loading. */
  get(src: string): HTMLImageElement | null;
}

/** The images of a document by data URL; `ready` runs when one that was loading can be drawn (or never will). */
export function createImageCache(ready: () => void): ImageCache {
  const images = new Map<string, HTMLImageElement>();
  return {
    get: (src) => {
      let image = images.get(src);
      if (!image) {
        image = new Image();
        image.onload = () => ready();
        image.onerror = () => ready();
        image.src = src;
        images.set(src, image);
      }
      return image.complete && image.naturalWidth > 0 ? image : null;
    },
  };
}

export interface PaintOptions {
  metrics: TextMetrics;
  measure: MeasureText;
  /** Pixels per point on the canvas: handles keep one size on screen. */
  scale: number;
  /** Ids of the selected marks; the handles are on the first of them. */
  selection?: readonly string[];
  /** A mark that is being drawn and is not on the page yet. */
  draft?: PdfMark | null;
  images?: ImageCache;
  accent?: string;
}

export const ACCENT = '#0969da';

function paintPath(context: CanvasRenderingContext2D, stroke: string | null, width: number, fill: string | null): void {
  context.lineJoin = 'round';
  context.lineCap = 'round';
  if (fill) {
    context.fillStyle = fill;
    context.fill();
  }
  if (stroke) {
    context.strokeStyle = stroke;
    context.lineWidth = width;
    context.stroke();
  }
}

function strokeLine(context: CanvasRenderingContext2D, points: readonly Pt[], color: string, width: number): void {
  const [first, ...rest] = points;
  if (!first) return;
  // A single point is a very short line, which the round caps turn into a dot.
  const path = rest.length === 0 ? [first, { x: first.x + 0.1, y: first.y + 0.1 }] : points;
  context.beginPath();
  path.forEach((point, index) => (index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y)));
  paintPath(context, color, width, null);
}

function paintMark(context: CanvasRenderingContext2D, mark: PdfMark, options: PaintOptions): void {
  switch (mark.kind) {
    case 'highlight':
      context.fillStyle = rgbaOf(mark.color, 0.45);
      context.fillRect(mark.rect.x, mark.rect.y, mark.rect.w, mark.rect.h);
      break;
    case 'rect':
      context.beginPath();
      context.rect(mark.rect.x, mark.rect.y, mark.rect.w, mark.rect.h);
      paintPath(context, mark.color, mark.width, mark.fill);
      break;
    case 'ellipse':
      context.beginPath();
      context.ellipse(mark.rect.x + mark.rect.w / 2, mark.rect.y + mark.rect.h / 2, mark.rect.w / 2, mark.rect.h / 2, 0, 0, Math.PI * 2);
      paintPath(context, mark.color, mark.width, mark.fill);
      break;
    case 'ink':
      if (mark.points.length > 0) strokeLine(context, mark.points, mark.color, mark.width);
      break;
    case 'line':
      strokeLine(context, [mark.from, mark.to], mark.color, mark.width);
      break;
    case 'arrow': {
      const head = arrowHead(mark);
      if (!head) break;
      strokeLine(context, [mark.from, head.base], mark.color, mark.width);
      context.beginPath();
      context.moveTo(mark.to.x, mark.to.y);
      context.lineTo(head.left.x, head.left.y);
      context.lineTo(head.right.x, head.right.y);
      context.closePath();
      paintPath(context, null, 0, mark.color);
      break;
    }
    case 'image': {
      const image = options.images?.get(mark.src) ?? null;
      if (image) context.drawImage(image, mark.rect.x, mark.rect.y, mark.rect.w, mark.rect.h);
      else {
        // Still loading (or broken): an outline with a cross shows where it goes.
        const r = mark.rect;
        context.strokeStyle = 'rgba(0, 0, 0, 0.35)';
        context.lineWidth = 1 / options.scale;
        context.strokeRect(r.x, r.y, r.w, r.h);
        context.beginPath();
        context.moveTo(r.x, r.y); context.lineTo(r.x + r.w, r.y + r.h);
        context.moveTo(r.x + r.w, r.y); context.lineTo(r.x, r.y + r.h);
        context.stroke();
      }
      break;
    }
    case 'text': {
      const layout = layoutText(mark, options.metrics, options.measure);
      const axes = textAxes(mark);
      context.transform(axes.along.x, axes.along.y, axes.stack.x, axes.stack.y, axes.origin.x, axes.origin.y);
      context.font = fontSpec(mark.size, mark.bold);
      (context as CanvasRenderingContext2D & { fontVariantLigatures?: string }).fontVariantLigatures = 'none';
      context.textAlign = 'left';
      context.textBaseline = 'alphabetic';
      context.fillStyle = mark.color;
      layout.lines.forEach((line, index) => {
        if (line !== '') context.fillText(line, layout.offsets[index] ?? 0, index * layout.lineHeight + layout.ascent);
      });
      break;
    }
  }
}

/** Draws marks (those of `kinds` only, when given) and the mark being drawn. */
export function paintMarks(context: CanvasRenderingContext2D, marks: readonly PdfMark[], options: PaintOptions, kinds?: readonly MarkKind[]): void {
  for (const mark of marks) {
    if (kinds && !kinds.includes(mark.kind)) continue;
    context.save();
    paintMark(context, mark, options);
    context.restore();
  }
  const draft = options.draft ?? null;
  if (draft && (!kinds || kinds.includes(draft.kind))) {
    context.save();
    context.globalAlpha = 0.75;
    paintMark(context, draft, options);
    context.restore();
  }
}

/** The outline of every selected mark, and the handles of the first (the one that is edited). */
export function paintSelection(context: CanvasRenderingContext2D, marks: readonly PdfMark[], selection: readonly string[], scale: number, accent = ACCENT): void {
  const unit = 1 / Math.max(scale, 0.01);
  const byId = new Map(marks.map((mark) => [mark.id, mark] as const));
  selection.forEach((id, index) => {
    const mark = byId.get(id);
    if (!mark) return;
    const box = boundsOf(mark);
    const main = index === 0;
    context.save();
    context.lineWidth = unit;
    context.strokeStyle = accent;
    context.setLineDash(main ? [] : [4 * unit, 3 * unit]);
    context.strokeRect(box.x - 2 * unit, box.y - 2 * unit, box.w + 4 * unit, box.h + 4 * unit);
    if (main && selection.length === 1) {
      // Lines, arrows and pen strokes are resized by their ends: corners only.
      const endsOnly = mark.kind === 'line' || mark.kind === 'arrow' || mark.kind === 'ink';
      context.setLineDash([]);
      context.fillStyle = '#ffffff';
      for (const handle of HANDLES) {
        if (endsOnly && handle.length === 1) continue;
        const at = handlePoint(box, handle);
        context.beginPath();
        context.arc(at.x, at.y, 3.5 * unit, 0, Math.PI * 2);
        context.fill();
        context.stroke();
      }
    }
    context.restore();
  });
}
