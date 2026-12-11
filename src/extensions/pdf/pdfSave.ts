/** Saves a document as a PDF file.
 *
 * The file with the most pages is edited in place — so its outlines, form fields and metadata survive — and pages of the
 * other files are copied into it. Every mark is drawn into the content of its page, so the saved file looks the same in
 * every viewer (nothing stays editable in it: the draft is what keeps the marks as objects). */
import { PDFDocument, PDFName, PDFPage, PDFRawStream, degrees, type PDFDocument as PdfLibDocument, type PDFFont, type PDFImage } from 'pdf-lib';
import { fontkit } from './fontkit.ts';
import {
  arrowHead, decodeDataUrl, layoutText, lineBaseline, pageFrame, planSave, rgbOf, savedRotation, textAxes,
  type Frame, type LineMark, type PdfDoc, type PdfMark, type PdfPage, type Pt, type Rect, type TextMetrics, type TextStyle,
} from './pdf.ts';

export type MeasureText = (text: string, style: TextStyle) => number;
/** The two fonts bundled with the editor (Sarabun Regular and Bold). */
export interface SaveFonts { regular: Uint8Array; bold: Uint8Array }
/** A font embedded in the file and the name it has in the resources of one page. */
interface Face { font: PDFFont; name: string }
interface Faces { regular: Face; bold: Face }
type EmbedOptions = NonNullable<Parameters<PdfLibDocument['embedFont']>[1]>;
/** What the font library lays out for a run of text. */
interface Shaped { glyphs: { id: number; advanceWidth: number }[]; positions: { xAdvance: number; yAdvance: number; xOffset: number; yOffset: number }[] }
/** The part of a font embedded in the file that the editor works with: its shaper and the ids the file gives the glyphs. */
interface EmbeddedFont {
  font: { layout(text: string, features: string[] | undefined): Shaped; unitsPerEm: number };
  fontFeatures: string[] | undefined;
  /** Glyph id in the font file → glyph id in the embedded subset. */
  glyphIdMap: Map<number, number>;
}

const num = (value: number): string => {
  const rounded = Math.round(value * 1000) / 1000;
  return String(Object.is(rounded, -0) ? 0 : rounded);
};
const pair = (p: Pt): string => `${num(p.x)} ${num(p.y)}`;
const rgb = (hex: string): string => rgbOf(hex).map(num).join(' ');
const point = (x: number, y: number): Pt => ({ x, y });

/** Shaping features switched off, so that every glyph in the file stands for one character of the text: the font's
 * width table and Unicode map cover such glyphs, and the text can be copied back out. The canvas draws with the same
 * setting. */
const NO_LIGATURES = ['-liga', '-clig', '-calt'];

const embeddedFontOf = (font: PDFFont): EmbeddedFont => (font as unknown as { embedder: EmbeddedFont }).embedder;

/** Operators that draw a run of text glyph by glyph where the font's shaping puts them. The plain text operator would
 * pile Thai vowels and tone marks on the consonant after the one they belong to.
 *
 * Only the glyphs that are used go into the file (a subset), which matters here: the font swaps some combinations for
 * their own glyphs — a tone mark above a vowel is not the glyph of the tone mark alone — and such glyphs have no width
 * or Unicode entry unless they were encoded through the subset, which is what the first line does. */
function textOperators(font: PDFFont, size: number, along: Pt, up: Pt, origin: Pt, text: string): string[] {
  const embedded = embeddedFontOf(font);
  font.encodeText(text);
  const shaped = embedded.font.layout(text, embedded.fontFeatures);
  const perUnit = 1000 / embedded.font.unitsPerEm; // thousandths of a text-space unit per font unit
  const scale = size / embedded.font.unitsPerEm; // page points per font unit
  const lines: string[] = [];
  let pending: string[] | null = null;
  let previous: Pt | null = null; // where the glyph before was placed, in font units from the text origin
  let advance = 0; // the width the file gives the glyph before
  let penX = 0; // the pen after the glyph before
  let penY = 0;
  const flush = (): void => {
    if (pending) lines.push(`[${pending.join(' ')}] TJ`);
    pending = null;
  };
  shaped.glyphs.forEach((glyph, index) => {
    const position = shaped.positions[index];
    if (!position) return;
    const gx = penX + position.xOffset;
    const gy = penY + position.yOffset;
    if (!previous || Math.abs(gy - previous.y) >= 0.5) {
      // Above or below the line (a vowel or tone mark): the text matrix starts there.
      flush();
      const x = origin.x + along.x * gx * scale + up.x * gy * scale;
      const y = origin.y + along.y * gx * scale + up.y * gy * scale;
      lines.push(`${num(along.x)} ${num(along.y)} ${num(up.x)} ${num(up.y)} ${num(x)} ${num(y)} Tm`);
    } else {
      // Otherwise step on from the glyph before by what its own width does not cover.
      const shift = (advance - (gx - previous.x)) * perUnit;
      if (Math.abs(shift) > 0.01) (pending ??= []).push(num(shift));
    }
    (pending ??= []).push(`<${(embedded.glyphIdMap.get(glyph.id) ?? 0).toString(16).padStart(4, '0')}>`);
    previous = { x: gx, y: gy };
    advance = glyph.advanceWidth;
    penX += position.xAdvance;
    penY += position.yAdvance;
  });
  flush();
  return lines;
}

/** Collects the content-stream operators that draw the marks of one page, in the coordinate system of the page in the file. */
function painterFor(frame: Frame) {
  const lines: string[] = [];

  /** A shown box as the box it covers on the file's page. */
  const fileBox = (rect: Rect): Rect => {
    const corners = [
      frame.toFile(point(rect.x, rect.y)), frame.toFile(point(rect.x + rect.w, rect.y)),
      frame.toFile(point(rect.x, rect.y + rect.h)), frame.toFile(point(rect.x + rect.w, rect.y + rect.h)),
    ];
    const x = Math.min(...corners.map((corner) => corner.x));
    const y = Math.min(...corners.map((corner) => corner.y));
    return { x, y, w: Math.max(...corners.map((corner) => corner.x)) - x, h: Math.max(...corners.map((corner) => corner.y)) - y };
  };
  /** The path through `points` as operators (operands before the operator, as PDF content is written). */
  const outline = (points: readonly Pt[], close: boolean): string => {
    const [first, ...rest] = points.map((p) => frame.toFile(p));
    if (!first) return '';
    return [`${pair(first)} m`, ...rest.map((p) => `${pair(p)} l`), close ? 'h' : ''].filter(Boolean).join('\n');
  };
  const block = (operators: string[]): void => {
    lines.push('q', ...operators.filter(Boolean), 'Q');
  };
  /** Fills a path, strokes it, or both (one path: painting ends it). */
  const paint = (path: string, stroke: string | null, width: number, fill: string | null): string[] => [
    fill ? `${rgb(fill)} rg` : '',
    stroke ? `${rgb(stroke)} RG\n${num(width)} w\n1 J\n1 j` : '',
    path,
    fill && stroke ? 'B' : fill ? 'f' : 'S',
  ];

  const highlight = (rect: Rect, hex: string, state: string): void => {
    const box = fileBox(rect);
    block([`${state} gs`, `${rgb(hex)} rg`, `${num(box.x)} ${num(box.y)} ${num(box.w)} ${num(box.h)} re`, 'f']);
  };
  const rectangle = (rect: Rect, stroke: string | null, width: number, fill: string | null): void => {
    const box = fileBox(rect);
    block(paint(`${num(box.x)} ${num(box.y)} ${num(box.w)} ${num(box.h)} re`, stroke, width, fill));
  };
  const ellipse = (rect: Rect, stroke: string | null, width: number, fill: string | null): void => {
    const { x, y, w, h } = rect;
    if (w <= 0 || h <= 0) return;
    const k = 0.5522847498; // the bezier handle of a quarter circle
    const left = point(x, y + h / 2);
    const top = point(x + w / 2, y);
    const right = point(x + w, y + h / 2);
    const bottom = point(x + w / 2, y + h);
    const at = (p: Pt): string => pair(frame.toFile(p));
    const curve = (c1: Pt, c2: Pt, end: Pt): string => `${at(c1)} ${at(c2)} ${at(end)} c`;
    const path = [
      `${at(left)} m`,
      curve(point(x, y + (h / 2) * (1 - k)), point(x + (w / 2) * (1 - k), y), top),
      curve(point(x + (w / 2) * (1 + k), y), point(x + w, y + (h / 2) * (1 - k)), right),
      curve(point(x + w, y + (h / 2) * (1 + k)), point(x + (w / 2) * (1 + k), y + h), bottom),
      curve(point(x + (w / 2) * (1 - k), y + h), point(x, y + (h / 2) * (1 + k)), left),
      'h',
    ].join('\n');
    block(paint(path, stroke, width, fill));
  };
  const strokePath = (points: readonly Pt[], hex: string, width: number): void => {
    if (points.length === 0) return;
    // A single point is drawn as a very short line, which the round caps turn into a dot.
    const only = points[0];
    const path = points.length === 1 && only ? [only, point(only.x + 0.1, only.y + 0.1)] : points;
    block(paint(outline(path, false), hex, width, null));
  };
  const arrow = (mark: LineMark): void => {
    const head = arrowHead(mark);
    if (!head) return;
    block(paint(outline([mark.to, head.left, head.right], true), null, 0, mark.color));
    strokePath([mark.from, head.base], mark.color, mark.width);
  };
  const image = (rect: Rect, name: string): void => {
    // The image's unit square, placed by its bottom-left corner and the page directions of its bottom and left edges.
    const topLeft = frame.toFile(point(rect.x, rect.y));
    const topRight = frame.toFile(point(rect.x + rect.w, rect.y));
    const bottomLeft = frame.toFile(point(rect.x, rect.y + rect.h));
    const matrix = [topRight.x - topLeft.x, topRight.y - topLeft.y, topLeft.x - bottomLeft.x, topLeft.y - bottomLeft.y, bottomLeft.x, bottomLeft.y].map(num);
    block([`${matrix.join(' ')} cm`, `${name} Do`]);
  };
  const text = (mark: Extract<PdfMark, { kind: 'text' }>, faces: Faces, metrics: TextMetrics, measure: MeasureText): void => {
    const layout = layoutText(mark, metrics, measure);
    const axes = textAxes(mark);
    const along = frame.vector(axes.along);
    const up = frame.vector(point(-axes.stack.x, -axes.stack.y));
    const face = mark.bold ? faces.bold : faces.regular;
    const operators = ['BT', `${face.name} ${num(mark.size)} Tf`, `${rgb(mark.color)} rg`];
    layout.lines.forEach((line, index) => {
      if (line !== '') operators.push(...textOperators(face.font, mark.size, along, up, frame.toFile(lineBaseline(mark, layout, index)), line));
    });
    block([...operators, 'ET']);
  };

  return { highlight, rectangle, ellipse, strokePath, arrow, image, text, result: (): string => lines.join('\n') };
}

/** Puts the translucent graphics state of highlights in the page's resources and returns its name. */
function highlightState(page: PDFPage): string {
  const context = page.doc.context;
  const state = context.obj({ Type: 'ExtGState', ca: 0.45, CA: 0.45, BM: PDFName.of('Multiply') });
  return page.node.newExtGState('PigryGS', state).toString();
}

/** The content stream that draws the marks of a page, in the order they are stacked; `faces` is null when the document
 * has no text (its fonts are not put in the file then — and there is no text to draw). */
async function contentOf(page: PDFPage, model: PdfPage, images: Map<string, Promise<PDFImage>>, faces: Faces | null, metrics: TextMetrics, measure: MeasureText): Promise<string> {
  const painter = painterFor(pageFrame(model));
  const highlight = model.marks.some((mark) => mark.kind === 'highlight') ? highlightState(page) : '';
  for (const mark of model.marks) {
    switch (mark.kind) {
      case 'highlight': painter.highlight(mark.rect, mark.color, highlight); break;
      case 'rect': painter.rectangle(mark.rect, mark.color, mark.width, mark.fill); break;
      case 'ellipse': painter.ellipse(mark.rect, mark.color, mark.width, mark.fill); break;
      case 'ink': painter.strokePath(mark.points, mark.color, mark.width); break;
      case 'line': painter.strokePath([mark.from, mark.to], mark.color, mark.width); break;
      case 'arrow': painter.arrow(mark); break;
      case 'text': if (faces) painter.text(mark, faces, metrics, measure); break;
      case 'image': {
        const image = await images.get(mark.id);
        if (image) painter.image(mark.rect, page.node.newXObject('PigryImg', image.ref).toString());
        break;
      }
    }
  }
  return painter.result();
}

async function imageOf(pdf: PdfLibDocument, mark: Extract<PdfMark, { kind: 'image' }>): Promise<PDFImage> {
  const data = decodeDataUrl(mark.src);
  if (!data) throw new Error('An image of the document could not be read.');
  try {
    return data.mime === 'image/jpeg' ? await pdf.embedJpg(data.bytes) : await pdf.embedPng(data.bytes);
  } catch (error) {
    throw new Error(`An image could not be put into the PDF (${error instanceof Error ? error.message : 'unknown error'}).`);
  }
}

export interface SaveOptions {
  /** Draws page `index` of the file `source` as a JPEG, the way the page lies in the file (not turned) — for a file
   * that cannot be opened here, one that is encrypted: its pages go into the saved PDF as pictures of what was shown.
   * Null when that cannot be done. */
  raster?: (source: string, index: number) => Promise<Uint8Array | null>;
}

/** Builds the PDF of `doc`. `measure` gives the width of a string in a text style, as the canvas of the editor measured
 * it when the text was wrapped on screen — so the lines in the file are the lines that were seen. */
export async function writePdf(doc: PdfDoc, fonts: SaveFonts, metrics: TextMetrics, measure: MeasureText, options: SaveOptions = {}): Promise<Uint8Array> {
  const plan = planSave(doc);
  const files = new Map<string, Uint8Array>(doc.sources.map((source) => [source.key, source.bytes]));
  const names = new Map<string, string>(doc.sources.map((source) => [source.key, source.name]));
  // The files the library cannot read — encrypted ones, which it does not decrypt: their pages become pictures.
  const locked = new Set<string>();
  const loaders = new Map<string, Promise<PdfLibDocument>>();
  const loader = (key: string): Promise<PdfLibDocument> => {
    let pending = loaders.get(key);
    if (!pending) {
      const data = files.get(key);
      if (!data || data.length === 0) throw new Error(`The copy of ${names.get(key) ?? 'a file'} is missing.`);
      pending = PDFDocument.load(data, { updateMetadata: false }).catch((error: unknown) => {
        if (!/encrypt/i.test(error instanceof Error ? error.message : String(error))) throw error;
        locked.add(key);
        return PDFDocument.create();
      });
      loaders.set(key, pending);
    }
    return pending;
  };

  // Every file is opened before a page is placed, so it is known by then which ones could not be.
  const usedFiles = new Set(plan.pages.flatMap((entry) => ('source' in entry ? [entry.source] : [])));
  await Promise.all([...usedFiles].map((key) => loader(key)));

  // The pages of the file edited in place, by their index in it.
  const originals = new Map<number, PDFPage>();
  const pdf: PdfLibDocument = plan.primary === null ? await PDFDocument.create() : await loader(plan.primary);
  if (plan.primary !== null && !locked.has(plan.primary)) {
    pdf.getPages().forEach((page, index) => originals.set(index, page));
    for (let index = pdf.getPageCount() - 1; index >= 0; index--) pdf.removePage(index);
  } else {
    pdf.setTitle(doc.title);
    pdf.setCreationDate(new Date());
  }

  const copyOf = async (key: string, index: number): Promise<PDFPage> => {
    const [page] = await pdf.copyPages(await loader(key), [index]);
    if (!page) throw new Error(`Page ${index + 1} of ${names.get(key) ?? 'a file'} is missing.`);
    return page;
  };

  const placed: Array<{ page: PDFPage; model: PdfPage; made: boolean }> = [];
  const used = new Set<string>();
  for (const model of doc.pages) {
    const entry = plan.pages[placed.length];
    let page: PDFPage;
    let made = false;
    if (!entry || 'blank' in entry || locked.has(entry.source)) {
      // A page that is not taken from a file: a blank one, or a picture of one that could not be copied. It is made with
      // the size the page has in its file, before the turn the file gives it.
      const sideways = entry && !('blank' in entry) && Math.round(model.rotate / 90) % 2 !== 0;
      const size = entry && 'blank' in entry ? entry.blank : sideways ? { w: model.size.h, h: model.size.w } : model.size;
      page = PDFPage.create(pdf);
      page.setSize(size.w, size.h);
      made = true;
      if (entry && !('blank' in entry)) {
        const picture = options.raster ? await options.raster(entry.source, entry.index) : null;
        if (!picture) throw new Error(`${names.get(entry.source) ?? 'A file'} is encrypted: its pages cannot be put into the PDF as they are.`);
        page.drawImage(await pdf.embedJpg(picture), { x: 0, y: 0, width: size.w, height: size.h });
      }
    } else {
      // The first use of a page of the edited file is the page itself; every other one is a copy.
      const id = `${entry.source}:${entry.index}`;
      const own = entry.source === plan.primary && !used.has(id);
      page = own ? originals.get(entry.index) ?? await copyOf(entry.source, entry.index) : await copyOf(entry.source, entry.index);
      used.add(id);
    }
    pdf.addPage(page);
    placed.push({ page, model, made });
  }

  const images = new Map<string, Promise<PDFImage>>();
  for (const { model } of placed) for (const mark of model.marks) if (mark.kind === 'image') images.set(mark.id, imageOf(pdf, mark));
  let embedded: { regular: PDFFont; bold: PDFFont } | null = null;
  if (placed.some(({ model }) => model.marks.some((mark) => mark.kind === 'text'))) {
    pdf.registerFontkit(fontkit);
    // Only the used glyphs go into the file, shaped without ligatures (see NO_LIGATURES).
    const embedding: EmbedOptions = { subset: true, features: NO_LIGATURES as unknown as EmbedOptions['features'] };
    embedded = { regular: await pdf.embedFont(fonts.regular, embedding), bold: await pdf.embedFont(fonts.bold, embedding) };
  }

  for (const { page, model, made } of placed) {
    // A page taken from a file keeps the turn the file gives it; one that was made here gets the whole turn.
    if (made || ((model.turn % 4) + 4) % 4 !== 0) page.setRotation(degrees(savedRotation(model)));
    if (model.marks.length === 0) continue;
    const faces: Faces | null = embedded
      ? {
        regular: { font: embedded.regular, name: page.node.newFontDictionary(embedded.regular.name, embedded.regular.ref).toString() },
        bold: { font: embedded.bold, name: page.node.newFontDictionary(embedded.bold.name, embedded.bold.ref).toString() },
      }
      : null;
    const content = await contentOf(page, model, images, faces, metrics, measure);
    const context = page.doc.context;
    page.node.addContentStream(context.register(PDFRawStream.of(context.obj({}), new TextEncoder().encode(content))));
  }

  return pdf.save({ useObjectStreams: true });
}
