/** PDF Editor: open a PDF of the workspace or import one, put text, highlights, strokes, shapes and images on its pages,
 * turn, reorder, add and take out pages, and save the result as a PDF.
 *
 * The work is kept as a draft under .pigry/pdf/ that saves by itself, so nothing is lost when the tab closes and the marks
 * stay editable; "Save" writes a PDF with the marks drawn into its pages. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SyntheticEvent } from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  Bold, ChevronDown, ChevronLeft, ChevronRight, Circle, FileDown, Hand, Highlighter, ImagePlus, Keyboard, Minus, MousePointer2, MoveUpRight, PanelLeft, Pencil,
  RotateCcw, RotateCw, Save, Square, Type, ZoomIn, ZoomOut,
} from 'lucide-react';
import { ShortcutHelp, type ShortcutGroup } from '../../app/ShortcutHelp';
import { useRepository } from '../../hooks/useRepository';
import { readBinaryChunked } from '../../lib/tauriClient';
import type { OwnedRef } from '../../lib/ownedFiles';
import {
  addMark, blankDoc, canRedo, canUndo, commit, decodeDataUrl, DEFAULT_STYLE, deletePages, displaySize, duplicateMarks, duplicatePages, extractPages,
  HIGHLIGHT_COLORS, imageMark, initialHistory, insertBlank, insertPages, MARK_COLORS, moveMarks, movePage, nameFromPath, newId, normalizeRect, pasteMarks,
  patchMark, proposedPdfPath, redo, removeMarks, reorderMark, setMarks, sizeById, styleOfMark, styledMark, TEXT_PAD, textMark, turnPage, undo,
  type History, type MarkKind, type MarkStyle, type PdfDoc, type PdfMark, type PdfPage, type PdfSource, type PdfTool, type Pt, type Size,
} from './pdf';
import { canvasMeasure, loadPdfFonts, type LoadedFonts } from './pdfFonts';
import { writePdf, type MeasureText } from './pdfSave';
import { openPdf, type RenderedPdf } from './pdfRender';
import { PdfStage, type PageActions, type Selection } from './PdfStage';
import { PdfDialog, PropertiesPanel, StartView, type Dialog } from './PdfPanels';
import {
  createPdfDraft, editsPdfFile, listPdfDrafts, listPdfLibrary, listWorkspacePdfs, loadPdfDraft, PDF_OPEN, removePdfDraft, savePdfFile,
  storePdfDraft, takePendingOpenPdf, uniqueDraftRef, type DraftInfo, type WorkspacePdf,
} from './pdfStore';
import './PdfScreen.css';

const LAST_KEY = 'pigry:pdf-last';
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;
const AUTOSAVE_DELAY = 1200;
/** Room the stage leaves around a page. */
const SIDE_PAD = 28;
/** Pixels per point of a page put into the saved PDF as a picture (see save). */
const PICTURE_SCALE = 2;
const SIZES: readonly number[] = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 60, 72];
const WIDTHS: readonly number[] = [0.5, 1, 1.5, 2, 3, 4, 6, 8, 12, 16, 24];

type View = { mode: 'custom' | 'fit-width' | 'fit-page'; scale: number };
type MenuItem = { label: string; keys?: string; action?: () => void; disabled?: boolean; line?: boolean };

const TOOLS: Array<{ id: PdfTool; label: string; key: string; icon: LucideIcon }> = [
  { id: 'select', label: 'Select', key: 'V', icon: MousePointer2 },
  { id: 'hand', label: 'Pan', key: 'H', icon: Hand },
  { id: 'text', label: 'Text', key: 'T', icon: Type },
  { id: 'highlight', label: 'Highlight', key: 'L', icon: Highlighter },
  { id: 'ink', label: 'Pen', key: 'P', icon: Pencil },
  { id: 'rect', label: 'Rectangle', key: 'R', icon: Square },
  { id: 'ellipse', label: 'Ellipse', key: 'O', icon: Circle },
  { id: 'line', label: 'Line', key: 'U', icon: Minus },
  { id: 'arrow', label: 'Arrow', key: 'A', icon: MoveUpRight },
  { id: 'image', label: 'Image', key: 'I', icon: ImagePlus },
];

const HINTS: Record<PdfTool, string> = {
  select: 'Click a mark to select it and drag to move it; drag on empty paper to select several; double-click text to change it.',
  hand: 'Drag the pages. Space held pans with any tool.',
  text: 'Click on a page and type. Thai and English.',
  highlight: 'Drag across the page.',
  ink: 'Drag to draw a stroke.',
  rect: 'Drag a rectangle; Shift keeps it square.',
  ellipse: 'Drag an ellipse; Shift keeps it round.',
  line: 'Drag from start to end; Shift snaps to 45 degrees.',
  arrow: 'Drag from the tail to the head; Shift snaps to 45 degrees.',
  image: 'Click on a page to choose an image (PNG or JPEG).',
};

const SHORTCUTS: ShortcutGroup[] = [
  { title: 'Tools', items: TOOLS.map((tool) => ({ keys: tool.key, label: tool.label })) },
  {
    title: 'Editing',
    items: [
      { keys: 'Ctrl+Z', label: 'Undo' }, { keys: 'Ctrl+Shift+Z', label: 'Redo' }, { keys: 'Delete', label: 'Delete the selected marks' },
      { keys: 'Ctrl+D', label: 'Duplicate the selected marks' }, { keys: 'Ctrl+C', label: 'Copy the selected marks' },
      { keys: 'Ctrl+V', label: 'Paste them on this page' }, { keys: 'Ctrl+A', label: 'Select every mark of the page' },
      { keys: '← ↑ → ↓', label: 'Move by a point (Shift: ten points)' }, { keys: 'Esc', label: 'Stop editing, or go back to the Select tool' },
    ],
  },
  {
    title: 'Pages and view',
    items: [
      { keys: 'Ctrl+S', label: 'Save the PDF' }, { keys: 'Ctrl+Shift+S', label: 'Save it under another name' }, { keys: 'Ctrl+wheel', label: 'Zoom around the pointer' },
      { keys: 'Ctrl+=', label: 'Zoom in' }, { keys: 'Ctrl+-', label: 'Zoom out' }, { keys: 'Ctrl+0', label: 'Zoom 100 %' },
      { keys: 'Ctrl+Shift+1', label: 'Fit the width' }, { keys: 'Ctrl+Shift+2', label: 'Fit the page' }, { keys: 'Space + drag', label: 'Pan the pages' },
      { keys: 'PageUp / PageDown', label: 'Previous / next page' },
    ],
  },
];

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** A list of preset numbers that also offers `value`, so a select can show it. */
const withValue = (presets: readonly number[], value: number): number[] => (presets.includes(value) ? [...presets] : [...presets, value].sort((a, b) => a - b));
/** A button of a bar keeps no focus, so Space still pans and Enter does not press it again. */
const keepFocus = (event: SyntheticEvent<HTMLButtonElement>): void => event.preventDefault();

function fitScale(mode: View['mode'], page: PdfPage, viewport: Size): number {
  const size = displaySize(page);
  const room = Math.max(120, viewport.w - 2 * SIDE_PAD - 2);
  return mode === 'fit-width' ? room / size.w : Math.min(room / size.w, Math.max(120, viewport.h - 2 * SIDE_PAD - 12) / size.h);
}

/** Reads an image for a mark: a JPEG goes in as it is, anything else is drawn to a canvas and kept as a PNG. */
async function readImage(file: File): Promise<{ src: string; width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  if (file.type === 'image/jpeg') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let text = '';
    for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return { src: `data:image/jpeg;base64,${btoa(text)}`, width: bitmap.width, height: bitmap.height };
  }
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Images cannot be read here.');
  context.drawImage(bitmap, 0, 0);
  return { src: canvas.toDataURL('image/png'), width: bitmap.width, height: bitmap.height };
}

/* ---- small parts of the bars ---- */

function Menu({ id, label, open, onToggle, onClose, items }: {
  id: string; label: string; open: boolean; onToggle: (id: string) => void; onClose: () => void; items: MenuItem[];
}) {
  return (
    <div className="pdf-menu" onMouseLeave={open ? onClose : undefined}>
      <button
        type="button"
        className={`pdf-menu__btn${open ? ' pdf-menu__btn--on' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onMouseDown={keepFocus}
        onClick={() => (open ? onClose() : onToggle(id))}
      >
        {label}<ChevronDown size={12} />
      </button>
      {open && (
        <>
          <div className="pdf-menu__backdrop" onMouseDown={onClose} />
          <div className="pdf-menu__popup" role="menu">
            {items.map((item, index) => (item.line ? <hr key={`line-${index}`} /> : (
              <button key={item.label} type="button" role="menuitem" disabled={item.disabled} onClick={() => { onClose(); item.action?.(); }}>
                <span>{item.label}</span>{item.keys && <kbd>{item.keys}</kbd>}
              </button>
            )))}
          </div>
        </>
      )}
    </div>
  );
}

function Swatches({ colors, value, label, onPick }: { colors: readonly string[]; value: string; label: string; onPick: (color: string) => void }) {
  return (
    <span className="pdf-swatches" role="radiogroup" aria-label={label}>
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          role="radio"
          aria-checked={value === color}
          aria-label={color}
          title={color}
          className={`pdf-swatch${value === color ? ' pdf-swatch--on' : ''}`}
          style={{ background: color }}
          onMouseDown={keepFocus}
          onClick={() => onPick(color)}
        />
      ))}
    </span>
  );
}

/** The look of the next mark of a kind (or of the one mark that is selected): the options of the tool bar. */
function ToolOptions({ kind, style, hint, onChange }: { kind: MarkKind; style: MarkStyle; hint: string; onChange: (next: MarkStyle) => void }) {
  const sizes = withValue(SIZES, style.size);
  const widths = withValue(WIDTHS, style.width);
  const lined = kind === 'ink' || kind === 'line' || kind === 'arrow' || kind === 'rect' || kind === 'ellipse';
  return (
    <>
      {kind === 'text' && (
        <>
          <select className="pdf-input pdf-input--pick" aria-label="Text size" value={style.size} onChange={(event) => onChange({ ...style, size: Number(event.currentTarget.value) })}>
            {sizes.map((size) => <option key={size} value={size}>{size} pt</option>)}
          </select>
          <button
            type="button"
            className={`pdf-tool${style.bold ? ' pdf-tool--on' : ''}`}
            title="Bold"
            aria-label="Bold"
            aria-pressed={style.bold}
            onMouseDown={keepFocus}
            onClick={() => onChange({ ...style, bold: !style.bold })}
          >
            <Bold size={15} />
          </button>
          <Swatches label="Text color" colors={MARK_COLORS} value={style.color} onPick={(color) => onChange({ ...style, color })} />
        </>
      )}
      {kind === 'highlight' && <Swatches label="Highlight color" colors={HIGHLIGHT_COLORS} value={style.highlight} onPick={(highlight) => onChange({ ...style, highlight })} />}
      {lined && (
        <>
          <Swatches label="Colour" colors={MARK_COLORS} value={style.color} onPick={(color) => onChange({ ...style, color })} />
          <select className="pdf-input pdf-input--pick" aria-label="Line width" value={style.width} onChange={(event) => onChange({ ...style, width: Number(event.currentTarget.value) })}>
            {widths.map((width) => <option key={width} value={width}>{width} pt</option>)}
          </select>
          {(kind === 'rect' || kind === 'ellipse') && (
            <button
              type="button"
              className={`pdf-btn${style.fill !== null ? ' pdf-btn--on' : ''}`}
              title="Fill the shape with its color"
              aria-pressed={style.fill !== null}
              onMouseDown={keepFocus}
              onClick={() => onChange({ ...style, fill: style.fill === null ? style.color : null })}
            >
              Fill
            </button>
          )}
        </>
      )}
      <span className="pdf-toolbar__hint" title={hint}>{hint}</span>
    </>
  );
}

/* ---- the screen ---- */

export function PdfScreen() {
  const { notify } = useRepository();
  const [ref, setRef] = useState<OwnedRef | null>(null);
  const [history, setHistory] = useState<History<PdfDoc> | null>(null);
  // The document as it was last written as a PDF: anything else is not saved yet.
  const [savedDoc, setSavedDoc] = useState<PdfDoc | null>(null);
  const [storedDoc, setStoredDoc] = useState<PdfDoc | null>(null);
  const [storeFailed, setStoreFailed] = useState(false);
  const [preview, setPreview] = useState<{ page: string; marks: PdfMark[] } | null>(null);
  const [drawing, setDrawing] = useState<{ page: string; mark: PdfMark } | null>(null);
  const [renderers, setRenderers] = useState<Record<string, RenderedPdf>>({});
  const [selection, setSelection] = useState<Selection | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [tool, setTool] = useState<PdfTool>('select');
  const [style, setStyle] = useState<MarkStyle>(DEFAULT_STYLE);
  const [view, setView] = useState<View>({ mode: 'fit-width', scale: 1 });
  const [viewport, setViewport] = useState<Size>({ w: 800, h: 600 });
  const [activePage, setActivePage] = useState('');
  const [pageSelection, setPageSelection] = useState<string[]>([]);
  const [thumbnails, setThumbnails] = useState(true);
  const [files, setFiles] = useState<WorkspacePdf[]>([]);
  const [drafts, setDrafts] = useState<DraftInfo[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [fonts, setFonts] = useState<LoadedFonts | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [measure] = useState<MeasureText | null>(() => {
    const context = document.createElement('canvas').getContext('2d');
    return context ? canvasMeasure(context) : null;
  });

  const doc = history?.present ?? null;
  const shown = doc ? (doc.pages.find((page) => page.key === activePage) ?? doc.pages[0]) ?? null : null;
  // The page page commands work on when none is picked in the list.
  const here = shown?.key ?? '';
  const at = shown && doc ? doc.pages.indexOf(shown) : -1;
  const pages = doc?.pages.length ?? 0;
  const zoom = view.mode === 'custom' || !shown ? view.scale : clamp(fitScale(view.mode, shown, viewport), MIN_ZOOM, MAX_ZOOM);
  const dirty = doc !== null && doc !== savedDoc;
  const chosen = selection && selection.ids.length === 1 ? selection.ids[0] : null;
  const chosenMark = doc && chosen ? doc.pages.find((page) => page.key === selection?.page)?.marks.find((mark) => mark.id === chosen) ?? null : null;
  const optionKind: MarkKind | null = tool === 'select' || tool === 'hand' ? chosenMark?.kind ?? null : tool;

  const goTo = useRef<(page: string) => void>(() => undefined);
  const resolver = useRef<(value: string | null) => void>(() => undefined);
  const clipboard = useRef<PdfMark[]>([]);
  const openRenderers = useRef<Record<string, RenderedPdf>>({});
  const pdfInput = useRef<HTMLInputElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const filePick = useRef<{ mode: 'import' | 'insert'; after: string | null }>({ mode: 'import', after: null });
  const imageSpot = useRef<{ page: string; at: Pt } | null>(null);
  const previewNow = useRef<{ page: string; marks: PdfMark[] } | null>(null);
  const mounted = useRef(true);
  const draftPending = useRef<{ doc: PdfDoc; ref: OwnedRef } | null>(null);
  const draftUnsaved = useRef(false);
  const storeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const zoomNow = useRef(1);
  const toast = useRef(notify);

  // What the handlers and the keys work with, always the latest: they are registered once.
  const live = useRef({ doc, selection, activePage, pageSelection });
  useEffect(() => {
    live.current = { doc, selection, activePage, pageSelection };
  });
  useEffect(() => { zoomNow.current = zoom; }, [zoom]);
  useEffect(() => { toast.current = notify; });
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  /* ---- asking and waiting ---- */

  const ask = useCallback((question: Dialog): Promise<string | null> => new Promise((resolve) => {
    resolver.current = resolve;
    setDialog(question);
  }), []);
  const resolveDialog = useCallback((value: string | null): void => {
    resolver.current(value);
    resolver.current = () => undefined;
    setDialog(null);
  }, []);
  const askPassword = useCallback(async (wrong: boolean): Promise<string | null> => ask({ kind: 'password', wrong }), [ask]);
  /** Shows what is going on and keeps the rest out of reach until it is over; a failure is reported, not thrown. */
  const run = useCallback(async (label: string, work: () => Promise<void>): Promise<void> => {
    setBusy(label);
    try {
      await work();
    } catch (error) {
      toast.current(messageOf(error), 'error');
    } finally {
      if (mounted.current) setBusy(null);
    }
  }, []);

  /* ---- the draft saves by itself ---- */

  /** Writes a draft after the writes that went before it, so that an older state never lands over a newer one. */
  const storeNow = useCallback((document: PdfDoc, target: OwnedRef): Promise<PdfDoc> => {
    const writing = storeQueue.current.then(() => storePdfDraft(document, target));
    storeQueue.current = writing.catch(() => undefined);
    return writing;
  }, []);
  /** Writes the draft of what leaves the screen (the document is closed, or another takes its place) when its saving
   * by itself was still waiting. */
  const flushDraft = useCallback(async (): Promise<void> => {
    const pending = draftPending.current;
    draftPending.current = null;
    const unsaved = draftUnsaved.current;
    draftUnsaved.current = false;
    if (!pending || !unsaved) return;
    try {
      await storeNow(pending.doc, pending.ref);
    } catch (error) {
      toast.current(`The draft could not be saved: ${messageOf(error)}`, 'error');
    }
  }, [storeNow]);

  /* ---- changing the document: each change is a step in the history ---- */

  const commitDoc = useCallback((next: PdfDoc): void => {
    setHistory((current) => (current ? commit(current, next) : current));
  }, []);
  const apply = useCallback((change: (document: PdfDoc) => PdfDoc): void => {
    setHistory((current) => (current ? commit(current, change(current.present)) : current));
  }, []);

  /** Selects marks; with one of them, the tool bar takes its look (the next mark is drawn like it). */
  const select = useCallback((next: Selection | null): void => {
    setSelection(next);
    if (!next || next.ids.length !== 1) return;
    const mark = doc?.pages.find((page) => page.key === next.page)?.marks.find((entry) => entry.id === next.ids[0]);
    if (mark) setStyle(styleOfMark(mark, style));
  }, [doc, style]);

  /* ---- marks ---- */

  const forgetGesture = useCallback((): void => {
    previewNow.current = null;
    setSelection(null);
    setEditing(null);
    setPreview(null);
    setDrawing(null);
  }, []);
  const undoNow = useCallback((): void => {
    forgetGesture();
    setHistory((current) => (current ? undo(current) : current));
  }, [forgetGesture]);
  const redoNow = useCallback((): void => {
    forgetGesture();
    setHistory((current) => (current ? redo(current) : current));
  }, [forgetGesture]);

  const deleteSelection = useCallback((): void => {
    const selected = live.current.selection;
    if (!selected) return;
    apply((document) => removeMarks(document, selected.page, selected.ids));
    setSelection(null);
  }, [apply]);

  const duplicateSelection = useCallback((): void => {
    const { doc: current, selection: selected } = live.current;
    if (!current || !selected || selected.ids.length === 0) return;
    const result = duplicateMarks(current, selected.page, selected.ids);
    commitDoc(result.doc);
    setSelection({ page: selected.page, ids: result.ids });
  }, [commitDoc]);

  const copyMarks = useCallback((cut: boolean): void => {
    const { doc: current, selection: selected } = live.current;
    const page = current && selected ? current.pages.find((entry) => entry.key === selected.page) : undefined;
    if (!current || !page || !selected) return;
    clipboard.current = page.marks.filter((mark) => selected.ids.includes(mark.id));
    if (cut && clipboard.current.length > 0) {
      commitDoc(removeMarks(current, page.key, selected.ids));
      setSelection(null);
    }
  }, [commitDoc]);

  const pasteCopied = useCallback((): void => {
    const { doc: current, selection: selected, activePage: page } = live.current;
    if (!current || clipboard.current.length === 0) return;
    const key = selected?.page ?? page;
    if (!current.pages.some((entry) => entry.key === key)) return;
    const result = pasteMarks(current, key, clipboard.current);
    commitDoc(result.doc);
    setSelection({ page: key, ids: result.ids });
  }, [commitDoc]);

  const nudge = useCallback((dx: number, dy: number): void => {
    const selected = live.current.selection;
    if (!selected) return;
    apply((document) => moveMarks(document, selected.page, selected.ids, dx, dy));
  }, [apply]);

  const selectAll = useCallback((): void => {
    const { doc: current, selection: selected, activePage: page } = live.current;
    const key = selected?.page ?? page;
    const target = current?.pages.find((entry) => entry.key === key);
    if (target) setSelection({ page: key, ids: target.marks.map((mark) => mark.id) });
  }, []);

  const escape = useCallback((): void => {
    const { selection: selected, pageSelection: picked } = live.current;
    if (menu) { setMenu(null); return; }
    if (editing) { setEditing(null); return; }
    if (selected) { setSelection(null); return; }
    if (picked.length > 0) { setPageSelection([]); return; }
    setTool('select');
  }, [editing, menu]);

  /** A new look for the tools; a single mark that is selected takes it at once. */
  const restyle = useCallback((next: MarkStyle): void => {
    setStyle(next);
    const selected = live.current.selection;
    if (!selected || selected.ids.length !== 1) return;
    const [id] = selected.ids;
    apply((document) => {
      const page = document.pages.find((entry) => entry.key === selected.page);
      const mark = page?.marks.find((entry) => entry.id === id);
      return page && mark ? patchMark(document, page.key, id, styledMark(mark, next)) : document;
    });
  }, [apply]);
  /** Takes a tool. A tool that draws starts something new: what was selected is let go, so that the tool bar then
   *  shapes the next mark and does not change the one made before (with the Select tool it changes what is selected). */
  const chooseTool = useCallback((id: PdfTool): void => {
    setTool(id);
    if (id !== 'select' && id !== 'hand') setSelection(null);
  }, []);

  /* ---- the view ---- */

  const zoomTo = useCallback((scale: number): void => {
    const next = clamp(scale, MIN_ZOOM, MAX_ZOOM);
    zoomNow.current = next;
    setView({ mode: 'custom', scale: next });
  }, []);
  const zoomBy = useCallback((factor: number): void => zoomTo(zoomNow.current * factor), [zoomTo]);
  const fitWidth = useCallback((): void => setView({ mode: 'fit-width', scale: 1 }), []);
  const fitPage = useCallback((): void => setView({ mode: 'fit-page', scale: 1 }), []);
  const goToPage = useCallback((step: number): void => {
    const { doc: current, activePage: page } = live.current;
    const index = current?.pages.findIndex((entry) => entry.key === page) ?? -1;
    const target = current && index >= 0 ? current.pages[index + step] : undefined;
    if (target) goTo.current(target.key);
  }, []);

  /* ---- pages ---- */

  /** The pages a page command works on: those picked in the page list, else the one in view. */
  const pageKeys = useCallback((): string[] => {
    const { pageSelection: picked, activePage: page } = live.current;
    return picked.length > 0 ? [...picked] : page ? [page] : [];
  }, []);
  const turnKeys = useCallback((keys: readonly string[], clockwise: boolean): void => {
    apply((document) => keys.reduce((result: PdfDoc, key: string) => turnPage(result, key, clockwise), document));
  }, [apply]);
  const duplicateKeys = useCallback((keys: readonly string[]): void => {
    apply((document) => duplicatePages(document, keys));
  }, [apply]);
  const movePageTo = useCallback((key: string, to: number): void => {
    apply((document) => movePage(document, key, to));
  }, [apply]);
  const addBlank = useCallback((after: string | null): void => {
    apply((document) => {
      const like = (after === null ? document.pages[0] : document.pages.find((page) => page.key === after)) ?? document.pages[document.pages.length - 1];
      return insertBlank(document, after, like ? like.size : sizeById('a4'));
    });
  }, [apply]);
  const removePages = useCallback(async (keys: readonly string[]): Promise<void> => {
    const current = live.current.doc;
    if (!current || keys.length === 0) return;
    const last = keys.length >= current.pages.length;
    const answer = await ask({
      kind: 'confirm', confirm: 'Delete',
      title: keys.length === 1 ? 'Delete this page?' : `Delete these ${keys.length} pages?`,
      text: last ? 'A PDF always keeps one page: the last one stays.' : 'This can be undone with Ctrl+Z.',
    });
    if (answer !== 'yes') return;
    apply((document) => deletePages(document, keys));
    setPageSelection([]);
  }, [apply, ask]);

  /* ---- opening, making and closing documents ---- */

  /** Puts a document on the screen with the files (renderers) that show its pages. */
  const show = useCallback((target: OwnedRef, document: PdfDoc, renderersOf: Record<string, RenderedPdf>): void => {
    void flushDraft();
    for (const [key, renderer] of Object.entries(openRenderers.current)) if (!(key in renderersOf)) void renderer.destroy();
    openRenderers.current = renderersOf;
    setRenderers(renderersOf);
    setRef(target);
    setHistory(initialHistory(document));
    setSavedDoc(document);
    setStoredDoc(document);
    setStoreFailed(false);
    setSelection(null);
    setEditing(null);
    setPreview(null);
    setDrawing(null);
    previewNow.current = null;
    setPageSelection([]);
    setActivePage(document.pages[0]?.key ?? '');
    window.localStorage.setItem(LAST_KEY, `${target.owner}/${target.slug}`);
    const first = document.pages[0]?.key ?? '';
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => goTo.current(first)));
  }, [flushDraft]);

  const refreshLists = useCallback(async (): Promise<void> => {
    const library = await listPdfLibrary().catch(() => ({ files: [] as WorkspacePdf[], drafts: [] as DraftInfo[] }));
    if (!mounted.current) return;
    setFiles(library.files);
    setDrafts(library.drafts);
  }, []);

  const openDraft = useCallback(async (target: OwnedRef): Promise<void> => {
    const document = await loadPdfDraft(target);
    const opened: Record<string, RenderedPdf> = {};
    try {
      for (const source of document.sources) opened[source.key] = await openPdf(source.bytes, askPassword);
    } catch (error) {
      for (const renderer of Object.values(opened)) void renderer.destroy();
      throw error;
    }
    show(target, document, opened);
  }, [askPassword, show]);

  /** Opens a PDF of the workspace: the draft that edits it when there is one (it was opened from this file, or saved as
   * it), else a new draft with a copy of the file — named after the file, unless another file of that name has a draft. */
  const openFile = useCallback(async (path: string): Promise<void> => {
    const library = await listPdfLibrary();
    const existing = library.drafts.find((draft) => editsPdfFile(draft, path))?.ref ?? null;
    if (existing) {
      await openDraft(existing);
      return;
    }
    const bytes = await readBinaryChunked(path);
    const renderer = await openPdf(bytes, askPassword);
    try {
      const name = nameFromPath(path);
      const target = uniqueDraftRef(name, library.drafts.map((draft) => draft.ref));
      const { ref, doc: document } = await createPdfDraft(name, path, bytes, renderer.pages, target);
      show(ref, document, { [document.sources[0].key]: renderer });
    } catch (error) {
      void renderer.destroy();
      throw error;
    }
    await refreshLists();
  }, [askPassword, openDraft, refreshLists, show]);

  const openFromWorkspace = useCallback((path: string): void => {
    void run('Opening…', () => openFile(path));
  }, [openFile, run]);

  /** The pages of another PDF after the page `after` (at the start when null); its file joins the document. */
  const insertPdfFile = useCallback(async (file: File, after: string | null): Promise<void> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const renderer = await openPdf(bytes, askPassword);
    const source: PdfSource = { key: newId(), name: file.name, origin: null, file: null, bytes, pages: renderer.pages };
    apply((document) => insertPages(document, source, after));
    openRenderers.current = { ...openRenderers.current, [source.key]: renderer };
    setRenderers(openRenderers.current);
  }, [apply, askPassword]);

  const onPdfPicked = useCallback(async (file: File | null): Promise<void> => {
    const pick = filePick.current;
    filePick.current = { mode: 'import', after: null };
    if (!file) return;
    if (pick.mode === 'insert') {
      await run('Adding pages…', () => insertPdfFile(file, pick.after));
      return;
    }
    // A PDF from this computer: a draft of its own, opened in place of what is on the screen.
    await run('Opening…', async () => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const renderer = await openPdf(bytes, askPassword);
      try {
      const target = uniqueDraftRef(file.name, await listPdfDrafts().catch(() => [] as OwnedRef[]));
      const { ref: made, doc: document } = await createPdfDraft(file.name, null, bytes, renderer.pages, target);
        show(made, document, { [document.sources[0].key]: renderer });
      } catch (error) {
        void renderer.destroy();
        throw error;
      }
      await refreshLists();
    });
  }, [askPassword, insertPdfFile, refreshLists, run, show]);

  const pickPdf = useCallback((mode: 'import' | 'insert', after: string | null = null): void => {
    filePick.current = { mode, after };
    pdfInput.current?.click();
  }, []);

  const newDocument = useCallback(async (): Promise<void> => {
    const answer = await ask({ kind: 'new' });
    if (answer === null) return;
    const made = JSON.parse(answer) as { title: string; size: string };
    await run('Creating…', async () => {
      const title = made.title.trim() || 'Untitled';
      const target = uniqueDraftRef(title, await listPdfDrafts().catch(() => [] as OwnedRef[]));
      show(target, await storePdfDraft(blankDoc(title, sizeById(made.size)), target), {});
      await refreshLists();
    });
  }, [ask, refreshLists, run, show]);

  /** The picked pages as a document of their own, kept as a draft of its own and opened; the one it came from stays a draft. */
  const extractTo = useCallback(async (keys: readonly string[]): Promise<void> => {
    const current = live.current.doc;
    if (!current || keys.length === 0) return;
    const title = `${current.title}-pages`;
    await run('Extracting…', async () => {
      const part = extractPages(current, keys, title);
      // Its files get copies of their own, so it does not depend on the draft they came from; and it is a document of
      // its own, not the draft of the PDF the pages came out of.
      const document: PdfDoc = { ...part, sources: part.sources.map((source) => ({ ...source, file: null, origin: null })) };
      const target = uniqueDraftRef(title, await listPdfDrafts().catch(() => [] as OwnedRef[]));
      const kept: Record<string, RenderedPdf> = {};
      for (const source of document.sources) kept[source.key] = openRenderers.current[source.key] ?? await openPdf(source.bytes, askPassword);
      show(target, await storePdfDraft(document, target), kept);
      await refreshLists();
    });
  }, [askPassword, refreshLists, run, show]);

  const openFromList = useCallback(async (): Promise<void> => {
    const answer = await ask({ kind: 'open', files: await listWorkspacePdfs().catch(() => [] as WorkspacePdf[]) });
    if (answer !== null) await run('Opening…', () => openFile(answer));
  }, [ask, openFile, run]);

  const removeDraft = useCallback(async (draft: DraftInfo): Promise<void> => {
    const answer = await ask({
      kind: 'confirm', confirm: 'Remove', title: `Remove the draft "${draft.title}"?`,
      text: 'Its marks are lost. A PDF that was saved from it stays as it is.',
    });
    if (answer !== 'yes') return;
    await run('Removing…', async () => {
      await removePdfDraft(draft.ref);
      await refreshLists();
    });
  }, [ask, refreshLists, run]);

  const closeDocument = useCallback((): void => {
    for (const renderer of Object.values(openRenderers.current)) void renderer.destroy();
    openRenderers.current = {};
    setRenderers({});
    setRef(null);
    setHistory(null);
    setSavedDoc(null);
    setSelection(null);
    setEditing(null);
    setPreview(null);
    setDrawing(null);
    previewNow.current = null;
    setMenu(null);
    setPageSelection([]);
    // The lists are read once the draft is written, so they show where the document was saved.
    void flushDraft().then(refreshLists);
  }, [flushDraft, refreshLists]);

  /** A page of a file the saver cannot open (an encrypted one) as a picture, the way the page lies in the file. */
  const pictureOf = useCallback(async (source: string, index: number): Promise<Uint8Array | null> => {
    const renderer = openRenderers.current[source];
    if (!renderer) return null;
    const canvas = document.createElement('canvas');
    const task = await renderer.render(index, canvas, PICTURE_SCALE, 0);
    await task.promise;
    const picture = decodeDataUrl(canvas.toDataURL('image/jpeg', 0.92));
    return picture ? picture.bytes : null;
  }, []);

  /** Saves the PDF: where it was saved last, else under a name that is asked for. A file that is encrypted goes in as
   * pictures of its pages (the library that writes the file does not decrypt); its marks are drawn over them. */
  const save = useCallback(async (as: boolean): Promise<void> => {
    const current = live.current.doc;
    if (!current) return;
    if (!fonts || !measure) {
      toast.current('The font of the editor is still loading: try again in a moment.', 'error');
      return;
    }
    let path = current.path;
    if (as || !path) {
      const answer = await ask({ kind: 'save-as', initial: path ?? proposedPdfPath(current) });
      if (answer === null) return;
      path = answer;
    }
    const target = path;
    await run('Saving…', async () => {
      const document: PdfDoc = { ...current, path: target };
      const bytes = await writePdf(document, fonts, fonts, measure, { raster: pictureOf });
      await savePdfFile(target, bytes, (fraction) => setBusy(`Saving… ${Math.round(fraction * 100)} %`));
      if (!mounted.current) return;
      // Saving is not a step of the history: the present document learns where it was saved.
      setHistory((state) => (state ? { ...state, present: document } : state));
      setSavedDoc(document);
      toast.current(`Saved ${target}`, 'success');
    });
  }, [ask, fonts, measure, pictureOf, run]);

  /* ---- what the stage reports ---- */

  const marksOf = useCallback((page: string): PdfMark[] => preview?.page === page ? preview.marks : doc?.pages.find((entry) => entry.key === page)?.marks ?? [], [preview, doc]);
  const draftOf = useCallback((page: string): PdfMark | null => (drawing?.page === page ? drawing.mark : null), [drawing]);
  const onDraft = useCallback((page: string, mark: PdfMark | null): void => setDrawing(mark ? { page, mark } : null), []);
  const onPreview = useCallback((page: string, marks: PdfMark[]): void => {
    previewNow.current = { page, marks };
    setPreview({ page, marks });
  }, []);
  const onGestureEnd = useCallback((): void => {
    const current = previewNow.current;
    previewNow.current = null;
    setPreview(null);
    if (current) apply((document) => setMarks(document, current.page, current.marks));
  }, [apply]);
  const onCreate = useCallback((page: string, mark: PdfMark): void => {
    apply((document) => addMark(document, page, mark));
    setSelection({ page, ids: [mark.id] });
  }, [apply]);
  const onCreateText = useCallback((page: string, at: Pt): void => {
    const placed = live.current.doc?.pages.find((entry) => entry.key === page);
    const paper = placed ? displaySize(placed) : { w: 595, h: 842 };
    const lineHeight = Math.round(style.size * (fonts?.lineHeight ?? 1.3));
    const ascent = style.size * (fonts?.ascent ?? 1);
    // The click is where the first line starts on its baseline.
    const box = {
      x: at.x - TEXT_PAD, y: at.y - TEXT_PAD - ascent,
      w: Math.min(260, Math.max(40, paper.w - TEXT_PAD * 2 - Math.max(0, at.x - TEXT_PAD))), h: TEXT_PAD * 2 + lineHeight * 2,
    };
    const mark = styledMark(textMark(box), style);
    apply((document) => addMark(document, page, mark));
    setSelection({ page, ids: [mark.id] });
    setEditing(mark.id);
  }, [apply, fonts, style]);
  const onStartEdit = useCallback((page: string, id: string): void => {
    setSelection({ page, ids: [id] });
    setEditing(id);
  }, []);
  const onEditEnd = useCallback((id: string, text: string | null): void => {
    setEditing(null);
    const current = live.current.doc;
    if (!current) return;
    const page = current.pages.find((entry) => entry.marks.some((mark) => mark.id === id));
    if (!page) return;
    // A box that was just placed and left empty disappears; so does one whose text is cleared.
    const placed = page.marks.find((mark) => mark.id === id);
    if (text === null && placed?.kind === 'text' && placed.text !== '') return;
    apply((document) => (text === null || text.trim() === '' ? removeMarks(document, page.key, [id]) : patchMark(document, page.key, id, { text })));
  }, [apply]);
  const onPickImage = useCallback((page: string, at: Pt): void => {
    imageSpot.current = { page, at };
    imageInput.current?.click();
  }, []);
  const onImagePicked = useCallback(async (file: File | null): Promise<void> => {
    const spot = imageSpot.current;
    imageSpot.current = null;
    if (!file || !spot) return;
    await run('Adding the image…', async () => {
      const image = await readImage(file);
      const page = live.current.doc?.pages.find((entry) => entry.key === spot.page);
      if (!page) return;
      const paper = displaySize(page);
      // No wider or taller than half the page: a large image is scaled down, a small one keeps its pixels.
      const fit = Math.min(1, (paper.w * 0.5) / image.width, (paper.h * 0.5) / image.height);
      const mark = imageMark(normalizeRect(spot.at.x, spot.at.y, spot.at.x + image.width * fit, spot.at.y + image.height * fit), image.src);
      apply((document) => addMark(document, page.key, mark));
      setSelection({ page: page.key, ids: [mark.id] });
    });
  }, [apply, run]);

  const onViewport = useCallback((width: number, height: number): void => {
    setViewport((now) => (now.w === width && now.h === height ? now : { w: width, h: height }));
  }, []);
  const onActivePage = useCallback((key: string): void => setActivePage((now) => (now === key ? now : key)), []);
  const onSelectPage = useCallback((key: string): void => setPageSelection((now) => (now.includes(key) ? now.filter((entry) => entry !== key) : [...now, key])), []);
  const onDeselect = useCallback((): void => setSelection(null), []);
  /** The stage says here how to scroll a page into view; the keys and the menus call it. */
  const registerGoTo = useCallback((scrollTo: (page: string) => void): void => {
    goTo.current = scrollTo;
  }, []);
  /** Changes the selected mark (it is on the page of the selection). */
  const patchSelected = useCallback((id: string, patch: Partial<PdfMark>): void => {
    const page = live.current.selection?.page;
    if (page) apply((document) => patchMark(document, page, id, patch));
  }, [apply]);
  /** Shows a change of the selected mark before it is a step in the history. */
  const liveSelected = useCallback((id: string, patch: Partial<PdfMark>): void => {
    const { doc: current, selection: selected } = live.current;
    const page = selected?.page;
    if (!current || !page) return;
    // On top of what is already being changed, when something else is (the text, a drag).
    const pending = previewNow.current?.page === page ? previewNow.current.marks : current.pages.find((entry) => entry.key === page)?.marks ?? [];
    onPreview(page, pending.map((mark) => (mark.id === id ? ({ ...mark, ...patch } as PdfMark) : mark)));
  }, [onPreview]);
  const orderSelected = useCallback((id: string, where: 'forward' | 'backward' | 'front' | 'back'): void => {
    const page = live.current.selection?.page;
    if (page) apply((document) => reorderMark(document, page, id, where));
  }, [apply]);

  const pageActions = useMemo<PageActions>(() => ({
    turn: turnKeys,
    duplicate: duplicateKeys,
    remove: (keys) => { void removePages(keys); },
    insertBlank: addBlank,
    insertPdf: (after) => pickPdf('insert', after),
    move: movePageTo,
    extract: (keys) => { void extractTo(keys); },
  }), [addBlank, duplicateKeys, extractTo, movePageTo, pickPdf, removePages, turnKeys]);

  /* ---- keys ---- */

  const latest = useRef({ save, undoNow, redoNow, deleteSelection, duplicateSelection, copyMarks, pasteCopied, nudge, selectAll, escape, zoomBy, zoomTo, goToPage, fitWidth, fitPage });
  useEffect(() => {
    latest.current = { save, undoNow, redoNow, deleteSelection, duplicateSelection, copyMarks, pasteCopied, nudge, selectAll, escape, zoomBy, zoomTo, goToPage, fitWidth, fitPage };
  });
  const keyState = useRef({ doc, selection, dialog: dialog !== null, help, busy });
  useEffect(() => {
    keyState.current = { doc, selection, dialog: dialog !== null, help, busy };
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const state = keyState.current;
      const target = event.target;
      if (event.isComposing || event.defaultPrevented || !(target instanceof Element) || !state.doc || state.dialog || state.help || state.busy) return;
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      const now = latest.current;
      if (mod && key === 's') { event.preventDefault(); void now.save(event.shiftKey); return; }
      if (mod && key === 'z') { event.preventDefault(); if (event.shiftKey) now.redoNow(); else now.undoNow(); return; }
      if (mod && key === 'y') { event.preventDefault(); now.redoNow(); return; }
      if (mod && key === 'd') { event.preventDefault(); now.duplicateSelection(); return; }
      if (mod && key === 'c') { if (state.selection) { event.preventDefault(); now.copyMarks(false); } return; }
      if (mod && key === 'x') { if (state.selection) { event.preventDefault(); now.copyMarks(true); } return; }
      if (mod && key === 'v') { now.pasteCopied(); return; }
      if (mod && key === 'a') { event.preventDefault(); now.selectAll(); return; }
      if (mod && (key === '=' || key === '+')) { event.preventDefault(); now.zoomBy(1.2); return; }
      if (mod && key === '-') { event.preventDefault(); now.zoomBy(1 / 1.2); return; }
      if (mod && key === '0') { event.preventDefault(); now.zoomTo(1); return; }
      // Ctrl+1…9 switch the tabs of the app, so fitting the page takes Shift too.
      if (mod && event.shiftKey && event.code === 'Digit1') { event.preventDefault(); now.fitWidth(); return; }
      if (mod && event.shiftKey && event.code === 'Digit2') { event.preventDefault(); now.fitPage(); return; }
      if (event.key === 'Delete' || event.key === 'Backspace') { if (state.selection) { event.preventDefault(); now.deleteSelection(); } return; }
      if (event.key === 'Escape') { now.escape(); return; }
      if (event.key === 'PageUp' || event.key === 'PageDown') { event.preventDefault(); now.goToPage(event.key === 'PageUp' ? -1 : 1); return; }
      if (event.key === '?') { setHelp(true); return; }
      const step = event.shiftKey ? 10 : 1;
      if (state.selection && !mod && !event.altKey) {
        if (event.key === 'ArrowLeft') { event.preventDefault(); now.nudge(-step, 0); return; }
        if (event.key === 'ArrowRight') { event.preventDefault(); now.nudge(step, 0); return; }
        if (event.key === 'ArrowUp') { event.preventDefault(); now.nudge(0, -step); return; }
        if (event.key === 'ArrowDown') { event.preventDefault(); now.nudge(0, step); return; }
      }
      if (!mod && !event.altKey && key.length === 1) {
        const picked = TOOLS.find((entry) => entry.key.toLowerCase() === key);
        if (picked) chooseTool(picked.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chooseTool]);

  /* ---- start-up: the font, the lists, the file asked for, the document left open last time ---- */

  useEffect(() => {
    void loadPdfFonts()
      .then((loaded) => { if (mounted.current) setFonts(loaded); })
      .catch((error: unknown) => toast.current(`The font of the editor could not be loaded: ${messageOf(error)}`, 'error'));
    const start = async (): Promise<void> => {
      const library = await listPdfLibrary().catch(() => ({ files: [] as WorkspacePdf[], drafts: [] as DraftInfo[] }));
      if (!mounted.current) return;
      setFiles(library.files);
      setDrafts(library.drafts);
      // A file asked for before the screen was open (the viewer's "Edit in PDF Editor") comes first.
      const pending = takePendingOpenPdf();
      const last = pending ? null : window.localStorage.getItem(LAST_KEY);
      const cut = last ? last.indexOf('/') : -1;
      const wanted: OwnedRef | null = last && cut > 0 ? { owner: last.slice(0, cut), slug: last.slice(cut + 1) } : null;
      const kept = (ref: OwnedRef): boolean => library.drafts.some((draft) => draft.ref.owner === ref.owner && draft.ref.slug === ref.slug);
      try {
        if (pending) await openFile(pending.path);
        else if (wanted && kept(wanted)) await openDraft(wanted);
      } catch (error) {
        toast.current(messageOf(error), 'error');
      }
    };
    void start();
  }, [openDraft, openFile]);

  useEffect(() => {
    const onOpen = (event: Event): void => {
      const path = (event as CustomEvent<{ path?: string }>).detail?.path;
      if (!path) return;
      takePendingOpenPdf();
      void run('Opening…', () => openFile(path));
    };
    window.addEventListener(PDF_OPEN, onOpen);
    return () => window.removeEventListener(PDF_OPEN, onOpen);
  }, [openFile, run]);

  /* ---- the draft saves by itself ---- */

  useEffect(() => {
    if (!doc || !ref) {
      draftPending.current = null;
      draftUnsaved.current = false;
      return;
    }
    draftPending.current = { doc, ref };
    draftUnsaved.current = true;
    const timer = window.setTimeout(() => {
      void storeNow(doc, ref)
        .then((stored) => {
          // Not when the document was closed or replaced meanwhile: that one keeps the state of the screen.
          if (!mounted.current || draftPending.current?.doc !== doc) return;
          draftUnsaved.current = false;
          setStoreFailed(false);
          setStoredDoc(stored);
          // The first save gave every file its copy: keep that in the document without making a step in the history.
          setHistory((state) => (state && state.present === doc && stored !== doc ? { ...state, present: stored } : state));
          setSavedDoc((current) => (current === doc ? stored : current));
        })
        .catch((error: unknown) => {
          if (!mounted.current || draftPending.current?.doc !== doc) return;
          setStoreFailed(true);
          toast.current(`The draft could not be saved: ${messageOf(error)}`, 'error');
        });
    }, AUTOSAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [doc, ref, storeNow]);

  // A tab that closes before the draft was written: write it now.
  useEffect(() => () => {
    void flushDraft();
  }, [flushDraft]);

  const menuItems: Record<string, MenuItem[]> = {
    file: [
      { label: 'New document…', action: () => void newDocument() },
      { label: 'Open a PDF of this workspace…', action: () => void openFromList() },
      { label: 'Open a PDF from this computer…', action: () => pickPdf('import') },
      { line: true, label: '' },
      { label: 'Save', keys: 'Ctrl+S', disabled: !doc, action: () => void save(false) },
      { label: 'Save as…', keys: 'Ctrl+Shift+S', disabled: !doc, action: () => void save(true) },
      { line: true, label: '' },
      { label: 'Close document', disabled: !doc, action: closeDocument },
    ],
    edit: [
      { label: 'Undo', keys: 'Ctrl+Z', disabled: !history || !canUndo(history), action: undoNow },
      { label: 'Redo', keys: 'Ctrl+Shift+Z', disabled: !history || !canRedo(history), action: redoNow },
      { line: true, label: '' },
      { label: 'Duplicate', keys: 'Ctrl+D', disabled: !selection, action: duplicateSelection },
      { label: 'Delete', keys: 'Del', disabled: !selection, action: deleteSelection },
      { line: true, label: '' },
      { label: 'Cut', keys: 'Ctrl+X', disabled: !selection, action: () => copyMarks(true) },
      { label: 'Copy', keys: 'Ctrl+C', disabled: !selection, action: () => copyMarks(false) },
      { label: 'Paste', keys: 'Ctrl+V', disabled: !doc, action: pasteCopied },
      { line: true, label: '' },
      { label: 'Select every mark on this page', keys: 'Ctrl+A', disabled: !doc, action: selectAll },
    ],
    page: [
      { label: 'Rotate counter-clockwise', disabled: !doc, action: () => turnKeys(pageKeys(), false) },
      { label: 'Rotate clockwise', disabled: !doc, action: () => turnKeys(pageKeys(), true) },
      { line: true, label: '' },
      { label: 'Duplicate page', disabled: !doc, action: () => duplicateKeys(pageKeys()) },
      { label: 'Delete page', disabled: !doc, action: () => void removePages(pageKeys()) },
      { line: true, label: '' },
      { label: 'Blank page after this page', disabled: !doc, action: () => addBlank(here) },
      { label: 'Pages from another PDF after this page…', disabled: !doc, action: () => pickPdf('insert', here) },
      { label: 'Move page earlier', disabled: at <= 0, action: () => movePageTo(here, at - 1) },
      { label: 'Move page later', disabled: at < 0 || at >= pages - 1, action: () => movePageTo(here, at + 1) },
      { line: true, label: '' },
      { label: 'Pages to a new document…', disabled: !doc, action: () => void extractTo(pageKeys()) },
    ],
    view: [
      { label: thumbnails ? 'Hide the page list' : 'Show the page list', disabled: !doc, action: () => setThumbnails((on) => !on) },
      { line: true, label: '' },
      { label: 'Zoom in', keys: 'Ctrl+=', disabled: !doc, action: () => zoomBy(1.2) },
      { label: 'Zoom out', keys: 'Ctrl+-', disabled: !doc, action: () => zoomBy(1 / 1.2) },
      { label: 'Zoom 100 %', keys: 'Ctrl+0', disabled: !doc, action: () => zoomTo(1) },
      { label: 'Fit the width', keys: 'Ctrl+Shift+1', disabled: !doc, action: fitWidth },
      { label: 'Fit the page', keys: 'Ctrl+Shift+2', disabled: !doc, action: fitPage },
      { line: true, label: '' },
      { label: 'Keyboard shortcuts', keys: '?', action: () => setHelp(true) },
    ],
  };
  const menuClose = useCallback((): void => setMenu(null), []);
  const stored = doc !== null && doc === storedDoc;
  // The properties show a mark as it is being dragged or changed, before that is a step in the history.
  const panelDoc: PdfDoc | null = doc && preview ? { ...doc, pages: doc.pages.map((page) => (page.key === preview.page ? { ...page, marks: preview.marks } : page)) } : doc;

  return (
    <div className="screen pdf-editor">
      <input
        ref={pdfInput}
        type="file"
        accept="application/pdf,.pdf"
        hidden
        aria-label="Choose a PDF"
        onChange={(event) => { void onPdfPicked(event.currentTarget.files?.[0] ?? null); event.currentTarget.value = ''; }}
      />
      <input
        ref={imageInput}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
        hidden
        aria-label="Choose an image"
        onChange={(event) => { void onImagePicked(event.currentTarget.files?.[0] ?? null); event.currentTarget.value = ''; }}
      />
      <nav className="pdf-menubar" aria-label="PDF Editor menu">
        {(['file', 'edit', 'page', 'view'] as const).map((id) => (
          <Menu
            key={id}
            id={id}
            label={id === 'file' ? 'File' : id === 'edit' ? 'Edit' : id === 'page' ? 'Page' : 'View'}
            open={menu === id}
            onToggle={setMenu}
            onClose={menuClose}
            items={menuItems[id]}
          />
        ))}
        <span className="pdf-grow" />
        {doc && (
          <span
            className={`pdf-save-state${dirty ? ' pdf-save-state--dirty' : ''}`}
            title={dirty ? 'Not saved as a PDF yet. The draft under .pigry/pdf/ is kept.' : doc.path ? `Saved as ${doc.path}` : 'Kept as a draft under .pigry/pdf/. Save writes a PDF.'}
          >
            {dirty ? 'Not saved as a PDF yet' : doc.path ? 'Saved' : 'Draft'}
          </span>
        )}
        {doc && <button type="button" className="pdf-btn" onMouseDown={keepFocus} onClick={() => void save(true)}><FileDown size={13} /> Save as</button>}
        {doc && <button type="button" className="pdf-btn pdf-btn--primary" onMouseDown={keepFocus} onClick={() => void save(false)}><Save size={13} /> Save</button>}
        <button type="button" className="pdf-icon" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onMouseDown={keepFocus} onClick={() => setHelp(true)}><Keyboard size={14} /></button>
      </nav>

      {doc && (
        <div className="pdf-toolbar" role="toolbar" aria-label="PDF Editor tools">
          {TOOLS.map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={`pdf-tool${tool === entry.id ? ' pdf-tool--on' : ''}`}
              title={`${entry.label} (${entry.key})`}
              aria-label={entry.label}
              aria-pressed={tool === entry.id}
              onMouseDown={keepFocus}
              onClick={() => chooseTool(entry.id)}
            >
              <entry.icon size={15} />
            </button>
          ))}
          <span className="pdf-sep" />
          {optionKind === null
            ? <span className="pdf-toolbar__hint" title={HINTS[tool]}>{HINTS[tool]}</span>
            : <ToolOptions kind={optionKind} style={style} hint={HINTS[tool]} onChange={restyle} />}
        </div>
      )}

      <div className="pdf-editor__body">
        {doc ? (
          <>
            <div className="pdf-editor__main">
              <PdfStage
                doc={doc}
                renderers={renderers}
                tool={tool}
                style={style}
                zoom={zoom}
                marksOf={marksOf}
                draftOf={draftOf}
                selection={selection}
                editing={editing}
                activePage={activePage}
                pageSelection={pageSelection}
                thumbnails={thumbnails}
                fonts={fonts}
                measure={measure}
                actions={pageActions}
                registerGoTo={registerGoTo}
                onViewport={onViewport}
                onActivePage={onActivePage}
                onSelectPage={onSelectPage}
                onSelect={select}
                onDraft={onDraft}
                onCreate={onCreate}
                onPreview={onPreview}
                onGestureEnd={onGestureEnd}
                onCreateText={onCreateText}
                onPickImage={onPickImage}
                onStartEdit={onStartEdit}
                onEditEnd={onEditEnd}
                onZoom={zoomBy}
              />
              <div className="pdf-statusbar">
                <button
                  type="button"
                  className={`pdf-icon${thumbnails ? ' pdf-icon--on' : ''}`}
                  title="Show or hide the page list"
                  aria-label="Show or hide the page list"
                  aria-pressed={thumbnails}
                  onMouseDown={keepFocus}
                  onClick={() => setThumbnails((on) => !on)}
                >
                  <PanelLeft size={14} />
                </button>
                <button type="button" className="pdf-icon" title="Rotate counter-clockwise" aria-label="Rotate page counter-clockwise" onMouseDown={keepFocus} onClick={() => turnKeys([here], false)}><RotateCcw size={14} /></button>
                <button type="button" className="pdf-icon" title="Rotate clockwise" aria-label="Rotate page clockwise" onMouseDown={keepFocus} onClick={() => turnKeys([here], true)}><RotateCw size={14} /></button>
                <span className="pdf-sep" />
                <button type="button" className="pdf-icon" title="Previous page" aria-label="Previous page" disabled={at <= 0} onMouseDown={keepFocus} onClick={() => goToPage(-1)}><ChevronLeft size={14} /></button>
                <span className="pdf-statusbar__page">Page {at + 1} of {pages}</span>
                <button type="button" className="pdf-icon" title="Next page" aria-label="Next page" disabled={at < 0 || at >= pages - 1} onMouseDown={keepFocus} onClick={() => goToPage(1)}><ChevronRight size={14} /></button>
                <span className="pdf-grow" />
                <button type="button" className="pdf-icon" title="Zoom out (Ctrl+-)" aria-label="Zoom out" onMouseDown={keepFocus} onClick={() => zoomBy(1 / 1.2)}><ZoomOut size={14} /></button>
                <button type="button" className="pdf-statusbar__zoom" title="Zoom 100 % (Ctrl+0)" aria-label="Zoom 100 percent" onMouseDown={keepFocus} onClick={() => zoomTo(1)}>{Math.round(zoom * 100)} %</button>
                <button type="button" className="pdf-icon" title="Zoom in (Ctrl+=)" aria-label="Zoom in" onMouseDown={keepFocus} onClick={() => zoomBy(1.2)}><ZoomIn size={14} /></button>
                <button type="button" className={`pdf-btn${view.mode === 'fit-width' ? ' pdf-btn--on' : ''}`} title="Fit the width (Ctrl+Shift+1)" onMouseDown={keepFocus} onClick={fitWidth}>Fit width</button>
                <button type="button" className={`pdf-btn${view.mode === 'fit-page' ? ' pdf-btn--on' : ''}`} title="Fit the page (Ctrl+Shift+2)" onMouseDown={keepFocus} onClick={fitPage}>Fit page</button>
                <span className={`pdf-save-state pdf-save-state--draft${storeFailed ? ' pdf-save-state--dirty' : ''}`} title="The draft under .pigry/pdf/ saves by itself">
                  {storeFailed ? 'Draft not saved' : stored ? 'Draft saved' : 'Saving draft…'}
                </span>
              </div>
            </div>
            {panelDoc && (
              <PropertiesPanel
                doc={panelDoc}
                selection={selection}
                activePage={here}
                onPatch={patchSelected}
                onLive={liveSelected}
                onLiveEnd={onGestureEnd}
                onOrder={orderSelected}
                onDuplicate={duplicateSelection}
                onDelete={deleteSelection}
                onDeselect={onDeselect}
              />
            )}
          </>
        ) : (
          <StartView
            files={files}
            drafts={drafts}
            busy={busy}
            onOpenFile={openFromWorkspace}
            onOpenDraft={(target) => void run('Opening…', () => openDraft(target))}
            onRemoveDraft={(draft) => void removeDraft(draft)}
            onImport={() => pickPdf('import')}
            onNew={() => void newDocument()}
          />
        )}
      </div>

      {doc && busy && (
        <div className="pdf-busy" role="status"><span>{busy}</span></div>
      )}
      {dialog && <PdfDialog dialog={dialog} onResolve={resolveDialog} />}
      {help && <ShortcutHelp title="PDF Editor shortcuts" groups={SHORTCUTS} onClose={() => setHelp(false)} />}
    </div>
  );
}
