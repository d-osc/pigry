/** The pages of a document as it is edited: the thumbnails on the left and the pages themselves — drawn by pdf.js, with
 * the marks over them — in the middle. This file looks and points: it recognises a gesture and reports it (a mark was
 * created, marks are being dragged, the drag has ended); the document itself is changed by the screen. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { CopyPlus, FilePlus2, FileUp, RotateCcw, RotateCw, Trash2 } from 'lucide-react';
import {
  boundsOf, displaySize, fitMark, handleAt, highlightMark, hitTest, inkMark, lineMark, moveMark, normalizeRect, resizeRect, shapeMark,
  simplifyInk, styledMark, TEXT_PAD,
  type Handle, type InkMark, type LineMark, type MarkKind, type MarkStyle, type PdfDoc, type PdfMark, type PdfPage, type PdfTool, type Pt, type Rect, type Size,
} from './pdf';
import { createImageCache, paintMarks, paintSelection, type ImageCache } from './pdfPaint';
import { fontSpec, type LoadedFonts } from './pdfFonts';
import type { MeasureText } from './pdfSave';
import type { RenderedPdf } from './pdfRender';
import type { RenderTask } from 'pdfjs-dist';

export interface Selection { page: string; ids: string[] }

/** What can be done to pages; the screen carries it out and keeps the history. */
export interface PageActions {
  turn: (keys: readonly string[], clockwise: boolean) => void;
  duplicate: (keys: readonly string[]) => void;
  remove: (keys: readonly string[]) => void;
  insertBlank: (after: string | null) => void;
  insertPdf: (after: string | null) => void;
  move: (key: string, toIndex: number) => void;
  extract: (keys: readonly string[]) => void;
}

export interface StageProps {
  doc: PdfDoc;
  /** The renderer of every file the document shows pages of. */
  renderers: Record<string, RenderedPdf>;
  tool: PdfTool;
  style: MarkStyle;
  /** Points to pixels. */
  zoom: number;
  /** The marks of a page as they are now: the document's, or the copy a drag is moving. */
  marksOf: (page: string) => PdfMark[];
  /** The mark being drawn on a page, or null. */
  draftOf: (page: string) => PdfMark | null;
  selection: Selection | null;
  /** The text mark being edited in place, or null. */
  editing: string | null;
  activePage: string;
  /** Pages picked in the list (Ctrl+click): page commands work on them. */
  pageSelection: readonly string[];
  thumbnails: boolean;
  fonts: LoadedFonts | null;
  measure: MeasureText | null;
  actions: PageActions;
  /** Set here: scrolls a page into view. */
  registerGoTo: (goTo: (page: string) => void) => void;
  onViewport: (width: number, height: number) => void;
  onActivePage: (key: string) => void;
  onSelectPage: (key: string, additive: boolean) => void;
  onSelect: (selection: Selection | null) => void;
  onDraft: (page: string, mark: PdfMark | null) => void;
  onCreate: (page: string, mark: PdfMark) => void;
  /** Marks while they are dragged or resized (not in the history until the drag ends). */
  onPreview: (page: string, marks: PdfMark[]) => void;
  onGestureEnd: () => void;
  onCreateText: (page: string, at: Pt) => void;
  onPickImage: (page: string, at: Pt) => void;
  onStartEdit: (page: string, id: string) => void;
  /** The text of the mark edited in place; null puts the old text back. */
  onEditEnd: (id: string, text: string | null) => void;
  onZoom: (factor: number) => void;
}

type Gesture =
  | { kind: 'ink'; page: string; mark: InkMark }
  | { kind: 'line'; page: string; mark: LineMark }
  | { kind: 'shape'; page: string; shape: 'highlight' | 'rect' | 'ellipse'; start: Pt; mark: PdfMark | null }
  | { kind: 'image'; page: string }
  | { kind: 'move'; page: string; ids: string[]; start: Pt; originals: readonly PdfMark[] }
  | { kind: 'resize'; page: string; id: string; handle: Handle; originals: readonly PdfMark[] }
  | { kind: 'marquee'; page: string; start: Pt }
  | { kind: 'pan'; x: number; y: number; left: number; top: number };

const PAD = 28;
const GAP = 20;
const OTHER_KINDS: readonly MarkKind[] = ['text', 'ink', 'rect', 'ellipse', 'line', 'arrow', 'image'];
const THUMB_WIDTH = 116;
const MARK_COLOR = '#0969da';

const withId = (marks: readonly PdfMark[], id: string): PdfMark | undefined => marks.find((mark) => mark.id === id);
/** Pixels per point of the screen, so lines stay crisp; at most 2, to keep the pages light. */
const PIXEL_RATIO: number = typeof window === 'undefined' ? 1 : Math.min(window.devicePixelRatio || 1, 2);

/** A square out of a corner and a pointer, for Shift while a shape is drawn. */
function squareFrom(start: Pt, end: Pt): Rect {
  const side = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
  return normalizeRect(start.x, start.y, start.x + (end.x < start.x ? -side : side), start.y + (end.y < start.y ? -side : side));
}

/** The pointer snapped to a multiple of 45 degrees from a point, for Shift while a line is drawn. */
function snapped(from: Pt, to: Pt): Pt {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const step = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  return { x: from.x + Math.cos(step) * length, y: from.y + Math.sin(step) * length };
}

const overlaps = (a: Rect, b: Rect): boolean => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;

/** Where every page starts and how tall it is on the stage, so only the pages near the window are drawn. */
function layoutRows(sizes: readonly Size[], zoom: number): Array<{ top: number; height: number }> {
  const rows: Array<{ top: number; height: number }> = [];
  let top = PAD;
  for (const size of sizes) {
    rows.push({ top, height: size.h * zoom });
    top += size.h * zoom + GAP;
  }
  return rows;
}

/** Sizes a canvas to its place in CSS pixels (times the pixels per point of the screen) and returns its context. */
function contextOf(canvas: HTMLCanvasElement | null, width: number, height: number, dpr: number): CanvasRenderingContext2D | null {
  const context = canvas?.getContext('2d') ?? null;
  if (!canvas || !context) return null;
  canvas.width = Math.max(1, Math.ceil(width * dpr));
  canvas.height = Math.max(1, Math.ceil(height * dpr));
  return context;
}

const failureOf = (error: unknown): string => (typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : String(error));

/** Starts drawing page `index` of a PDF on a canvas nothing is drawing on, and hands back what stops it. A picture has
 * to be stopped before its canvas is sized again: the library refuses a canvas that is still in use, and what it is
 * drawing is spoiled when the canvas changes under it. `onFailure` hears why a picture that nothing replaced did not come. */
function drawPage(renderer: RenderedPdf, canvas: HTMLCanvasElement, index: number, scale: number, onFailure: (message: string) => void): () => void {
  let live = true;
  let task: RenderTask | null = null;
  void renderer.render(index, canvas, scale)
    .then((started) => {
      task = started;
      // The promise is taken even when the picture is stopped, so that its rejection is not left unhandled.
      if (!live) started.cancel();
      return started.promise;
    })
    .catch((error: unknown) => {
      if (live) onFailure(failureOf(error));
    });
  return () => {
    live = false;
    task?.cancel();
  };
}

/* ---- one page on the stage ---- */

interface PageHandlers {
  down: (page: string, point: Pt, event: ReactPointerEvent<HTMLDivElement>) => void;
  move: (page: string, point: Pt, event: ReactPointerEvent<HTMLDivElement>) => void;
  up: (page: string, point: Pt, event: ReactPointerEvent<HTMLDivElement>) => void;
  double: (page: string, point: Pt) => void;
}

interface PageViewProps {
  page: PdfPage;
  index: number;
  renderer: RenderedPdf | null;
  zoom: number;
  marks: PdfMark[];
  draft: PdfMark | null;
  selected: string[];
  /** The text mark being edited here, or null. */
  editing: string | null;
  panning: boolean;
  fonts: LoadedFonts | null;
  measure: MeasureText | null;
  images: ImageCache;
  /** Changes when an image finished loading. */
  tick: number;
  marquee: Rect | null;
  handlers: PageHandlers;
  onEditEnd: (id: string, text: string | null) => void;
}

function PageView({ page, index, renderer, zoom, marks, draft, selected, editing, panning, fonts, measure, images, tick, marquee, handlers, onEditEnd }: PageViewProps) {
  const root = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLCanvasElement>(null);
  const tint = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const size = useMemo(() => displaySize(page), [page]);
  const width = size.w * zoom;
  const height = size.h * zoom;
  const dpr = PIXEL_RATIO;

  // The page itself (white until it is drawn, and for a blank page).
  const [failed, setFailed] = useState<{ of: RenderedPdf; index: number; scale: number; message: string } | null>(null);
  const failure = failed && failed.of === renderer && failed.index === page.index && failed.scale === zoom * dpr ? failed.message : null;
  useEffect(() => {
    const canvas = paper.current;
    if (!canvas) return;
    if (!renderer) {
      const context = contextOf(canvas, width, height, dpr);
      if (context) {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }
    const scale = zoom * dpr;
    return drawPage(renderer, canvas, page.index, scale, (message) => setFailed({ of: renderer, index: page.index, scale, message }));
  }, [renderer, page.index, zoom, dpr, width, height]);

  // The marks over it: highlights on their own layer, which multiplies with the page as it does in the saved file.
  useLayoutEffect(() => {
    if (!fonts || !measure) return;
    const k = zoom * dpr;
    const shown = editing ? marks.filter((mark) => mark.id !== editing) : marks;
    const layer = (canvas: HTMLCanvasElement | null, kinds?: readonly MarkKind[]): CanvasRenderingContext2D | null => {
      // The canvas has the pixels of its place (points × zoom × dpr); points reach them through the transform.
      const context = contextOf(canvas, width, height, dpr);
      if (!context) return null;
      context.setTransform(k, 0, 0, k, 0, 0);
      paintMarks(context, shown, { metrics: fonts, measure, scale: k, draft, images }, kinds);
      return context;
    };
    layer(tint.current, ['highlight']);
    const top = layer(overlay.current, OTHER_KINDS);
    if (!top) return;
    paintSelection(top, marks, selected, k, MARK_COLOR);
    if (marquee && marquee.w + marquee.h > 0) {
      top.fillStyle = 'rgba(9, 105, 218, 0.08)';
      top.fillRect(marquee.x, marquee.y, marquee.w, marquee.h);
      top.strokeStyle = MARK_COLOR;
      top.lineWidth = 1 / k;
      top.setLineDash([4 / k, 3 / k]);
      top.strokeRect(marquee.x, marquee.y, marquee.w, marquee.h);
    }
  }, [fonts, measure, zoom, dpr, width, height, marks, draft, selected, editing, marquee, images, tick]);

  const pointOf = (clientX: number, clientY: number): Pt => {
    const box = root.current?.getBoundingClientRect();
    return { x: box ? (clientX - box.left) / zoom : 0, y: box ? (clientY - box.top) / zoom : 0 };
  };
  const edited = editing ? marks.find((mark) => mark.kind === 'text' && mark.id === editing) : undefined;
  const text = edited && edited.kind === 'text' ? edited : null;
  // A text box turned with its page is edited sideways: a box of the same shape, turned about its centre.
  const turns = text ? ((text.turn % 4) + 4) % 4 : 0;
  const frame = text ? (turns % 2 === 1 ? { w: text.rect.h, h: text.rect.w } : { w: text.rect.w, h: text.rect.h }) : { w: 0, h: 0 };

  return (
    <div
      ref={root}
      className="pdf-page"
      data-page={page.key}
      data-index={index}
      style={{ width, height, cursor: panning ? 'grab' : undefined }}
      onPointerDown={(event) => handlers.down(page.key, pointOf(event.clientX, event.clientY), event)}
      onPointerMove={(event) => handlers.move(page.key, pointOf(event.clientX, event.clientY), event)}
      onPointerUp={(event) => handlers.up(page.key, pointOf(event.clientX, event.clientY), event)}
      onPointerCancel={(event) => handlers.up(page.key, pointOf(event.clientX, event.clientY), event)}
      onDoubleClick={(event) => handlers.double(page.key, pointOf(event.clientX, event.clientY))}
    >
      <canvas ref={paper} className="pdf-page__paper" style={{ width, height }} />
      <canvas ref={tint} className="pdf-page__tint" style={{ width, height }} />
      <canvas ref={overlay} className="pdf-page__marks" style={{ width, height }} />
      {text && fonts && (
        <textarea
          key={text.id}
          className="pdf-page__text"
          aria-label="Text on the page"
          defaultValue={text.text}
          spellCheck={false}
          autoFocus
          style={{
            left: (text.rect.x + (text.rect.w - frame.w) / 2) * zoom,
            top: (text.rect.y + (text.rect.h - frame.h) / 2) * zoom,
            width: frame.w * zoom,
            height: frame.h * zoom,
            padding: TEXT_PAD * zoom,
            font: fontSpec(text.size * zoom, text.bold),
            lineHeight: `${Math.round(text.size * fonts.lineHeight) * zoom}px`,
            color: text.color,
            textAlign: text.align,
            transform: turns ? `rotate(${turns * 90}deg)` : undefined,
          }}
          onFocus={(event) => event.currentTarget.setSelectionRange(0, event.currentTarget.value.length)}
          onBlur={(event) => onEditEnd(text.id, event.currentTarget.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Escape') onEditEnd(text.id, null);
            else if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) event.currentTarget.blur();
          }}
        />
      )}
      <span className="pdf-page__number">{index + 1}</span>
      {failure && <span className="pdf-page__note" title={failure}>This page could not be drawn.</span>}
    </div>
  );
}

/* ---- one thumbnail ---- */

interface ThumbProps {
  page: PdfPage;
  index: number;
  renderer: RenderedPdf | null;
  active: boolean;
  picked: boolean;
  fonts: LoadedFonts | null;
  measure: MeasureText | null;
  images: ImageCache;
  tick: number;
  /** Where a page dragged over this one would land. */
  drop: 'before' | 'after' | null;
  onDrag: (key: string | null) => void;
  onGo: (key: string, additive: boolean) => void;
  onDropOn: (key: string, before: boolean) => void;
  actions: PageActions;
}

function Thumb({ page, index, renderer, active, picked, fonts, measure, images, tick, drop, onDrag, onGo, onDropOn, actions }: ThumbProps) {
  const root = useRef<HTMLDivElement>(null);
  const paper = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const before = useRef(false);
  const [shown, setShown] = useState(false);
  const [over, setOver] = useState(false);
  const size = useMemo(() => displaySize(page), [page]);
  const scale = THUMB_WIDTH / size.w;
  const width = THUMB_WIDTH;
  const height = size.h * scale;
  const dpr = PIXEL_RATIO;

  // Drawn once it comes near the window.
  useEffect(() => {
    const element = root.current;
    if (!element || shown) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setShown(true);
        observer.disconnect();
      }
    }, { rootMargin: '240px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown]);

  useEffect(() => {
    const canvas = paper.current;
    if (!canvas) return;
    if (!renderer || !shown) {
      const context = contextOf(canvas, width, height, dpr);
      if (context) {
        context.fillStyle = '#ffffff';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }
      return;
    }
    return drawPage(renderer, canvas, page.index, scale * dpr, () => undefined);
  }, [renderer, page.index, scale, dpr, width, height, shown]);

  useLayoutEffect(() => {
    const canvas = overlay.current;
    if (!fonts || !measure) return;
    const k = scale * dpr;
    const context = contextOf(canvas, width, height, dpr);
    if (!context) return;
    context.setTransform(k, 0, 0, k, 0, 0);
    paintMarks(context, page.marks, { metrics: fonts, measure, scale: k, images });
  }, [fonts, measure, page.marks, scale, dpr, width, height, images, tick]);

  return (
    <div
      ref={root}
      className={`pdf-thumb${active ? ' pdf-thumb--active' : ''}${picked ? ' pdf-thumb--picked' : ''}`}
      data-page={page.key}
      data-drop={drop ?? undefined}
      draggable={shown}
      onPointerEnter={() => setOver(true)}
      onPointerLeave={() => setOver(false)}
      onDragStart={(event) => {
        event.dataTransfer.setData('text/plain', page.key);
        event.dataTransfer.effectAllowed = 'move';
        onDrag(page.key);
      }}
      onDragEnd={() => onDrag(null)}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('text/plain')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const box = event.currentTarget.getBoundingClientRect();
        before.current = event.clientY < box.top + box.height / 2;
      }}
      onDrop={(event) => {
        event.preventDefault();
        onDropOn(page.key, before.current);
      }}
    >
      <button
        type="button"
        className="pdf-thumb__page"
        aria-label={`Page ${index + 1}`}
        aria-pressed={active}
        onClick={(event) => onGo(page.key, event.ctrlKey || event.metaKey || event.shiftKey)}
      >
        <span className="pdf-thumb__paper" style={{ width, height }}>
          <canvas ref={paper} style={{ width, height }} />
          <canvas ref={overlay} className="pdf-thumb__marks" style={{ width, height }} />
        </span>
        <span className="pdf-thumb__number">{index + 1}</span>
      </button>
      <span className="pdf-thumb__tools" hidden={!over}>
        <button type="button" title="Rotate clockwise" aria-label={`Rotate page ${index + 1} clockwise`} onClick={() => actions.turn([page.key], true)}><RotateCw size={13} /></button>
        <button type="button" title="Duplicate page" aria-label={`Duplicate page ${index + 1}`} onClick={() => actions.duplicate([page.key])}><CopyPlus size={13} /></button>
        <button type="button" title="Delete page" aria-label={`Delete page ${index + 1}`} className="pdf-thumb__delete" onClick={() => actions.remove([page.key])}><Trash2 size={13} /></button>
      </span>
    </div>
  );
}

/* ---- the stage ---- */

export function PdfStage(props: StageProps) {
  const { doc, renderers, tool, style, zoom, marksOf, draftOf, selection, editing, activePage, pageSelection, thumbnails, fonts, measure, actions } = props;
  const { onViewport, onActivePage, onZoom, registerGoTo } = props;
  const scroller = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const anchor = useRef<{ index: number; px: number; py: number; dx: number; dy: number } | null>(null);
  const dragging = useRef<string | null>(null);
  const jump = useRef<(page: string) => void>(() => undefined);
  const [viewport, setViewport] = useState({ top: 0, height: 600 });
  const [space, setSpace] = useState(false);
  const [marquee, setMarquee] = useState<{ page: string; rect: Rect } | null>(null);
  const [drop, setDrop] = useState<{ key: string; before: boolean } | null>(null);
  const [tick, setTick] = useState(0);
  const images = useMemo(() => createImageCache(() => setTick((value) => value + 1)), []);
  const panning = tool === 'hand' || space;

  // One row per page: where it starts and how tall it is, so only the pages near the window are drawn.
  const sizes = useMemo(() => doc.pages.map(displaySize), [doc.pages]);
  const rows = useMemo(() => layoutRows(sizes, zoom), [sizes, zoom]);
  const total = rows.length ? rows[rows.length - 1].top + rows[rows.length - 1].height + PAD : 0;

  useEffect(() => {
    const scrollTo = (key: string): void => {
      const row = rows[doc.pages.findIndex((page) => page.key === key)];
      if (row) scroller.current?.scrollTo({ top: Math.max(0, row.top - 12) });
    };
    jump.current = scrollTo;
    registerGoTo(scrollTo);
  });

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      setViewport((current) => ({ ...current, height: element.clientHeight }));
      onViewport(element.clientWidth, element.clientHeight);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [onViewport]);

  // The page the window is looking at.
  useEffect(() => {
    const probe = viewport.top + viewport.height * 0.4;
    const at = rows.findIndex((row) => probe < row.top + row.height + GAP / 2);
    const page = doc.pages[at < 0 ? doc.pages.length - 1 : at];
    if (page && page.key !== activePage) onActivePage(page.key);
  }, [viewport.top, viewport.height, rows, doc.pages, activePage, onActivePage]);

  // Space held pans with any tool.
  useEffect(() => {
    const typing = (event: KeyboardEvent): boolean => {
      const target = event.target as HTMLElement | null;
      return Boolean(target?.closest('input, textarea, select, [contenteditable="true"]'));
    };
    const down = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !typing(event)) setSpace(true);
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === 'Space') setSpace(false);
    };
    const leave = () => setSpace(false);
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', leave);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', leave);
    };
  }, []);

  // Ctrl+wheel zooms around the pointer (a native listener: React registers wheel as passive).
  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const x = event.clientX - box.left + element.scrollLeft;
      const y = event.clientY - box.top + element.scrollTop;
      const at = rows.findIndex((row) => y >= row.top && y <= row.top + row.height);
      if (at >= 0 && sizes[at]) {
        // Pages stand centred, at least a padding from the side.
        const left = Math.max(PAD, (element.clientWidth - sizes[at].w * zoom) / 2);
        anchor.current = { index: at, px: (x - left) / zoom, py: (y - rows[at].top) / zoom, dx: event.clientX - box.left, dy: event.clientY - box.top };
      }
      onZoom(event.deltaY < 0 ? 1.12 : 1 / 1.12);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [rows, sizes, zoom, onZoom]);

  // Keeps the point under the pointer where it was after a zoom.
  useLayoutEffect(() => {
    const at = anchor.current;
    anchor.current = null;
    const element = scroller.current;
    const row = rows[at?.index ?? -1];
    const size = sizes[at?.index ?? -1];
    if (!at || !row || !size || !element) return;
    const left = Math.max(PAD, (element.clientWidth - size.w * zoom) / 2);
    element.scrollTop = row.top + at.py * zoom - at.dy;
    element.scrollLeft = left + at.px * zoom - at.dx;
  }, [zoom, rows, sizes]);

  /* ---- pointing at the pages ---- */

  const down = (key: string, point: Pt, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || panning) return;
    const marks = marksOf(key);
    const tolerance = 6 / zoom;
    if (tool === 'select') {
      const single = selection && selection.page === key && selection.ids.length === 1 ? withId(marks, selection.ids[0]) : undefined;
      if (single) {
        const handle = handleAt(boundsOf(single), point, tolerance);
        if (handle) {
          gesture.current = { kind: 'resize', page: key, id: single.id, handle, originals: marks };
          event.currentTarget.setPointerCapture(event.pointerId);
          return;
        }
      }
      const hit = hitTest(marks, point, tolerance);
      if (hit) {
        const current = selection?.page === key ? selection.ids : [];
        const kept = current.includes(hit.id);
        const ids = event.shiftKey ? (kept ? current.filter((id) => id !== hit.id) : [...current, hit.id]) : kept ? current : [hit.id];
        props.onSelect({ page: key, ids });
        gesture.current = { kind: 'move', page: key, ids: kept ? current : [hit.id], start: point, originals: marks };
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      gesture.current = { kind: 'marquee', page: key, start: point };
      if (!event.shiftKey) props.onSelect(null);
      return;
    }
    // Text is placed when the pointer is let go (see `up`): nothing follows the pointer while it is down.
    if (tool === 'text') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === 'ink' || tool === 'line' || tool === 'arrow') {
      const drawing: InkMark | LineMark = tool === 'ink' ? styledMark(inkMark([point]), style) as InkMark : styledMark(lineMark(tool, point, point), style) as LineMark;
      gesture.current = tool === 'ink'
        ? { kind: 'ink', page: key, mark: drawing as InkMark }
        : { kind: 'line', page: key, mark: drawing as LineMark };
      props.onDraft(key, drawing);
    } else if (tool === 'image') {
      gesture.current = { kind: 'image', page: key };
    } else {
      gesture.current = { kind: 'shape', page: key, shape: tool, start: point, mark: null };
    }
  };

  const move = (key: string, point: Pt, event: ReactPointerEvent<HTMLDivElement>) => {
    // Only while the pointer is down: a pointer that moves over the page follows no gesture.
    if (event.buttons === 0) return;
    const current = gesture.current;
    // Not a gesture on this page (a pan of the stage is not one).
    if (!current || !('page' in current) || current.page !== key) return;
    switch (current.kind) {
      case 'ink':
        current.mark = { ...current.mark, points: [...current.mark.points, point] };
        props.onDraft(key, current.mark);
        break;
      case 'line':
        current.mark = { ...current.mark, to: event.shiftKey ? snapped(current.mark.from, point) : point };
        props.onDraft(key, current.mark);
        break;
      case 'shape': {
        const box = event.shiftKey ? squareFrom(current.start, point) : normalizeRect(current.start.x, current.start.y, point.x, point.y);
        current.mark = styledMark(current.shape === 'highlight' ? highlightMark(box) : shapeMark(current.shape, box), style);
        props.onDraft(key, current.mark);
        break;
      }
      case 'move': {
        const dx = point.x - current.start.x;
        const dy = point.y - current.start.y;
        props.onPreview(key, current.originals.map((mark) => (current.ids.includes(mark.id) ? moveMark(mark, dx, dy) : mark)));
        break;
      }
      case 'resize': {
        const original = withId(current.originals, current.id);
        if (!original) break;
        const box = resizeRect(boundsOf(original), current.handle, point, original.kind === 'image');
        props.onPreview(key, current.originals.map((mark) => (mark.id === current.id ? fitMark(mark, box) : mark)));
        break;
      }
      case 'marquee':
        setMarquee({ page: key, rect: normalizeRect(current.start.x, current.start.y, point.x, point.y) });
        break;
      default:
        break;
    }
  };

  const up = (key: string, point: Pt, event: ReactPointerEvent<HTMLDivElement>) => {
    const current = gesture.current;
    gesture.current = null;
    // Text starts when the pointer is let go, not when it goes down: a box made while the pointer goes down is focused
    // at once, and that press then takes the focus for what it is on (the page) — the box is left empty, and taken away.
    if (tool === 'text') {
      if (event.type !== 'pointercancel') props.onCreateText(key, point);
      return;
    }
    if (!current || !('page' in current) || current.page !== key) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    switch (current.kind) {
      case 'ink': {
        const points = simplifyInk(current.mark.points);
        if (points.length) props.onCreate(key, { ...current.mark, points });
        break;
      }
      case 'line':
        if (Math.hypot(current.mark.to.x - current.mark.from.x, current.mark.to.y - current.mark.from.y) >= 2) props.onCreate(key, current.mark);
        break;
      case 'shape':
        if (current.mark && 'rect' in current.mark && current.mark.rect.w + current.mark.rect.h >= 3) props.onCreate(key, current.mark);
        break;
      case 'image':
        props.onPickImage(key, point);
        break;
      case 'move':
      case 'resize':
        props.onGestureEnd();
        break;
      case 'marquee': {
        const box = normalizeRect(current.start.x, current.start.y, point.x, point.y);
        const hits = marksOf(key).filter((mark) => overlaps(boundsOf(mark), box));
        setMarquee(null);
        props.onSelect(hits.length ? { page: key, ids: hits.map((mark) => mark.id) } : null);
        break;
      }
      default:
        break;
    }
    if (current.kind === 'ink' || current.kind === 'line' || current.kind === 'shape') props.onDraft(key, null);
  };

  const double = (key: string, point: Pt) => {
    if (tool !== 'select') return;
    const hit = hitTest(marksOf(key), point, 6 / zoom);
    if (hit?.kind === 'text') props.onStartEdit(key, hit.id);
  };

  const handlers: PageHandlers = { down, move, up, double };

  /** A page dropped on another one: before or after it. */
  const dropOn = (key: string, before: boolean) => {
    const dragged = dragging.current;
    dragging.current = null;
    setDrop(null);
    if (!dragged) return;
    const from = doc.pages.findIndex((page) => page.key === dragged);
    const target = doc.pages.findIndex((page) => page.key === key);
    if (from < 0 || target < 0 || from === target) return;
    // The place is given in the list without the moved page.
    const place = target + (before ? 0 : 1);
    actions.move(dragged, from < place ? place - 1 : place);
  };

  const first = rows.findIndex((row) => row.top + row.height >= viewport.top - viewport.height);
  const last = rows.findIndex((row) => row.top > viewport.top + viewport.height * 2);
  const from = Math.max(0, first);
  const to = last < 0 ? doc.pages.length : last;

  return (
    <div className="pdf-stage">
      {thumbnails && (
        <aside className="pdf-pages" aria-label="Pages">
          <div className="pdf-pages__head">
            <strong>Pages</strong>
            <span className="pdf-pages__count">{doc.pages.length}</span>
            <span className="pdf-grow" />
            <button type="button" className="pdf-icon" title="Rotate counter-clockwise" aria-label="Rotate page counter-clockwise" disabled={!activePage} onClick={() => actions.turn(pageSelection.length ? pageSelection : [activePage], false)}><RotateCcw size={14} /></button>
            <button type="button" className="pdf-icon" title="Rotate clockwise" aria-label="Rotate page clockwise" disabled={!activePage} onClick={() => actions.turn(pageSelection.length ? pageSelection : [activePage], true)}><RotateCw size={14} /></button>
            <button type="button" className="pdf-icon" title="Blank page after this page" aria-label="Add a blank page" disabled={!activePage} onClick={() => actions.insertBlank(activePage)}><FilePlus2 size={14} /></button>
            <button type="button" className="pdf-icon" title="Pages from another PDF after this page" aria-label="Insert pages from a PDF" disabled={!activePage} onClick={() => actions.insertPdf(activePage)}><FileUp size={14} /></button>
          </div>
          <div
            className="pdf-pages__list"
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('text/plain')) return;
              event.preventDefault();
              // Where it lands: the thumbnail under the pointer.
              const element = (event.target as HTMLElement).closest('.pdf-thumb') as HTMLElement | null;
              if (!element) return;
              const box = element.getBoundingClientRect();
              setDrop({ key: element.dataset.page ?? '', before: event.clientY < box.top + box.height / 2 });
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(null);
            }}
          >
            {doc.pages.map((page, index) => (
              <Thumb
                key={page.key}
                page={page}
                index={index}
                renderer={page.source === null ? null : renderers[page.source] ?? null}
                active={page.key === activePage}
                picked={pageSelection.includes(page.key)}
                fonts={fonts}
                measure={measure}
                images={images}
                tick={tick}
                drop={drop?.key === page.key ? (drop.before ? 'before' : 'after') : null}
                onDrag={(key) => {
                  dragging.current = key;
                }}
                onGo={(key, additive) => (additive ? props.onSelectPage(key, true) : jump.current(key))}
                onDropOn={dropOn}
                actions={actions}
              />
            ))}
          </div>
        </aside>
      )}
      <div
        ref={scroller}
        className={`pdf-stage__scroll${panning ? ' pdf-stage__scroll--pan' : ''}`}
        style={{ cursor: panning ? 'grab' : tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair' }}
        onScroll={(event) => {
          // Read before the update: React runs the function when it next renders, when the event has no element.
          const top = event.currentTarget.scrollTop;
          setViewport((current) => (current.top === top ? current : { ...current, top }));
        }}
        onPointerDown={(event) => {
          if (event.button === 1 || (event.button === 0 && panning)) {
            gesture.current = { kind: 'pan', x: event.clientX, y: event.clientY, left: event.currentTarget.scrollLeft, top: event.currentTarget.scrollTop };
            event.currentTarget.setPointerCapture(event.pointerId);
          }
        }}
        onPointerMove={(event) => {
          const current = gesture.current;
          if (current?.kind !== 'pan') return;
          event.currentTarget.scrollLeft = current.left - (event.clientX - current.x);
          event.currentTarget.scrollTop = current.top - (event.clientY - current.y);
        }}
        onPointerUp={(event) => {
          if (gesture.current?.kind !== 'pan') return;
          gesture.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          if (gesture.current?.kind === 'pan') gesture.current = null;
        }}
      >
        <div className="pdf-stage__content" style={{ height: Math.max(total, viewport.height) }}>
          {doc.pages.map((page, index) => {
            const row = rows[index];
            if (index < from || index >= to) return <div key={page.key} className="pdf-stage__gap" style={{ height: row.height + GAP }} />;
            const picked = selection?.page === page.key ? selection.ids : [];
            return (
              <div key={page.key} className="pdf-stage__row" style={{ height: row.height + GAP }}>
                <PageView
                  page={page}
                  index={index}
                  renderer={page.source === null ? null : renderers[page.source] ?? null}
                  zoom={zoom}
                  marks={marksOf(page.key)}
                  draft={draftOf(page.key)}
                  selected={picked}
                  editing={picked.includes(editing ?? '') ? editing : null}
                  panning={panning}
                  fonts={fonts}
                  measure={measure}
                  images={images}
                  tick={tick}
                  marquee={marquee?.page === page.key ? marquee.rect : null}
                  handlers={handlers}
                  onEditEnd={props.onEditEnd}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
