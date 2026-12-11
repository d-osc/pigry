/** The PDF Editor's model and the file it writes — no window: the pages are checked as bytes, with pdf-lib. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { PDFArray, PDFDict, PDFDocument, PDFName, StandardFonts, degrees } from 'pdf-lib';
import {
  addMark, arrowHead, blankDoc, boundsOf, canRedo, canUndo, commit, deletePages, displaySize, docFromSource, duplicateMarks, duplicatePages, extractPages, fitMark, fromDraft,
  handleAt, handlePoint, HIGHLIGHT_COLORS, highlightMark, hitTest, imageMark, inkMark, initialHistory, insertBlank, insertPages, layoutText, lineBaseline, lineMark, moveMark,
  movePage, pageFrame, pasteMarks, patchMark, planSave, proposedPdfPath, pruneSources, redo, removeMarks, reorderMark, resizeRect, savedRotation, shapeMark, sizeById, styleOfMark, styledMark,
  textMark, toDraft, turnPage, undo, wrapLines,
} from '../src/extensions/pdf/pdf.ts';
import { openFont } from '../src/extensions/pdf/fontkit.ts';
import { writePdf } from '../src/extensions/pdf/pdfSave.ts';

const fontBytes = (name) => new Uint8Array(fs.readFileSync(new URL(`../src/extensions/pdf/fonts/${name}`, import.meta.url)));
const regular = fontBytes('Sarabun-Regular.ttf');
const bold = fontBytes('Sarabun-Bold.ttf');
const regularFont = openFont(regular);
const boldFont = openFont(bold);
const metrics = {
  ascent: regularFont.ascent / regularFont.unitsPerEm,
  descent: regularFont.descent / regularFont.unitsPerEm,
  lineHeight: (regularFont.ascent - regularFont.descent + regularFont.lineGap) / regularFont.unitsPerEm,
};
const NO_LIGATURES = ['-liga', '-clig', '-calt'];
/** The width of a string, as the canvas of the editor measures it. */
const measure = (text, style) => {
  const font = style.bold ? boldFont : regularFont;
  return (font.layout(text, NO_LIGATURES).advanceWidth / font.unitsPerEm) * style.size;
};
const fonts = { regular, bold };
/** One transparent pixel, as the editor keeps images. */
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const near = (value, expected, tolerance = 0.01) => assert.ok(Math.abs(value - expected) <= tolerance, `${value} is not ${expected}`);
const turned = (angle) => ((angle % 360) + 360) % 360;

/** A PDF of its own, as the editor keeps one: its bytes and, for every page, its size as the file shows it and the turn the file gives it. */
async function source(name, sizes, { title = '', turnLast = 0 } = {}) {
  const pdf = await PDFDocument.create();
  if (title) pdf.setTitle(title);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const pages = sizes.map(([w, h]) => pdf.addPage([w, h]));
  pages.forEach((page, index) => page.drawText(`${name} page ${index + 1}`, { x: 40, y: 40, size: 16, font }));
  if (turnLast) pages[pages.length - 1].setRotation(degrees(turnLast));
  const shown = sizes.map(([w, h], index) => (turnLast && index === sizes.length - 1 ? { w: h, h: w, rotate: turnLast } : { w, h, rotate: 0 }));
  return { key: `src-${name}`, name: `${name}.pdf`, origin: null, file: null, bytes: await pdf.save(), pages: shown };
}

/** A stream as text: what the file compressed is inflated. */
const decoded = (stream) => {
  const bytes = stream.getContents();
  const filter = stream.dict.get(PDFName.of('Filter'));
  const squeezed = (Array.isArray(filter) ? filter.map(String) : filter ? [String(filter)] : []).some((name) => name.includes('FlateDecode'));
  return new TextDecoder('latin1').decode(squeezed ? zlib.inflateSync(bytes) : bytes);
};

/** The content streams of a page as text, in the order they are drawn. A page that was written into holds what the file
 *  had (between a q and a Q the library puts around it) and then, last, the stream of its marks. */
function streamsOf(pdf, page) {
  const contents = page.node.Contents();
  const parts = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, index) => pdf.context.lookup(contents.get(index))) : [pdf.context.lookup(contents)];
  return parts.map(decoded);
}

/* ---------------- text ---------------- */

test('text wraps at word boundaries — Thai words too — and inside a word that is too long by itself', () => {
  const width = (text) => text.length * 10;
  assert.deepEqual(wrapLines('aaa bbb ccc ddd', width, 70), ['aaa bbb', 'ccc ddd']);
  assert.deepEqual(wrapLines('abcdefgh', width, 70), ['abcdefg', 'h']);
  assert.deepEqual(wrapLines('one\n\nthree', width, 70), ['one', '', 'three']);
  assert.deepEqual(wrapLines('  aaa   bbb  ', width, 200), ['aaa   bbb'], 'no blank at the start or the end of a line');
  assert.deepEqual(wrapLines('', width, 70), ['']);
  const thai = 'รายงานประจำไตรมาสและแผนการดำเนินงานในไตรมาสถัดไป';
  const lines = wrapLines(thai, width, 70);
  assert.ok(lines.length > 1);
  assert.equal(lines.join(''), thai);
  for (const line of lines) assert.ok(width(line) <= 70, line);
});

test('the lines of a text mark: where each alignment starts them and where their baselines lie', () => {
  const box = { x: 100, y: 200, w: 124, h: 80 };
  const style = { size: 10, bold: false };
  // The text runs in a box 3 points in from each side of the mark's: 118 wide.
  for (const [align, start] of [['left', () => 0], ['center', (line) => (118 - measure(line, style)) / 2], ['right', (line) => 118 - measure(line, style)]]) {
    const mark = { ...textMark(box, 'first line\nsecond'), align, size: 10 };
    const layout = layoutText(mark, metrics, measure);
    assert.deepEqual(layout.lines, ['first line', 'second']);
    assert.equal(layout.lineHeight, Math.round(10 * metrics.lineHeight));
    for (const [index, line] of layout.lines.entries()) near(layout.offsets[index], start(line));
    near(lineBaseline(mark, layout, 0).x, 103 + start('first line'));
    near(lineBaseline(mark, layout, 0).y, 203 + 10 * metrics.ascent);
    near(lineBaseline(mark, layout, 1).y, 203 + 10 * metrics.ascent + layout.lineHeight);
  }
  // A box as wide as two words wraps after them.
  const pair = { ...textMark({ x: 0, y: 0, w: 0, h: 500 }, 'one two three'), size: 10 };
  const wrapped = layoutText({ ...pair, rect: { ...pair.rect, w: measure('one two', style) + 7 } }, metrics, measure);
  assert.deepEqual(wrapped.lines, ['one two', 'three']);
});

test('measured with the bundled font: bold is wider than regular, and a vowel or tone mark above a consonant takes no width', () => {
  const style = { size: 14, bold: false };
  assert.ok(measure('office', { ...style, bold: true }) > measure('office', style));
  near(measure('กิ', style), measure('ก', style));
  near(measure('กี่', style), measure('ก', style));
  near(measure('ข', style) * 2, measure('ขข', style));
  near(metrics.ascent, 1.068);
  near(metrics.descent, -0.232);
});

/* ---------------- marks ---------------- */

test('marks are added, changed, moved, copied and stacked on their page, and never by changing the document in place', () => {
  const doc = blankDoc('Doc', sizeById('a4'));
  const page = doc.pages[0].key;
  const a = addMark(doc, page, highlightMark({ x: 10, y: 10, w: 30, h: 10 }));
  assert.equal(doc.pages[0].marks.length, 0);
  const id = a.pages[0].marks[0].id;
  const b = addMark(a, page, { ...textMark({ x: 0, y: 0, w: 50, h: 20 }, 'one'), id: 't1' });
  assert.equal(patchMark(b, page, id, { color: '#ff0000' }).pages[0].marks[0].color, '#ff0000');
  assert.equal(patchMark(b, page, 'missing', { color: '#ff0000' }), b, 'changing nothing is no change');
  assert.deepEqual(moveMark(b.pages[0].marks[0], 5, 7).rect, { x: 15, y: 17, w: 30, h: 10 });
  const front = reorderMark(b, page, id, 'front');
  assert.deepEqual(front.pages[0].marks.map((mark) => mark.id), ['t1', id]);
  assert.deepEqual(reorderMark(b, page, id, 'back').pages[0].marks.map((mark) => mark.id), [id, 't1'], 'already at the back');
  const duplicated = duplicateMarks(b, page, [id]);
  assert.equal(duplicated.doc.pages[0].marks.length, 3);
  assert.deepEqual(duplicated.doc.pages[0].marks[2].rect, { x: 20, y: 20, w: 30, h: 10 }, 'the copy is nudged aside');
  assert.notEqual(duplicated.ids[0], id);
  assert.equal(removeMarks(duplicated.doc, page, ['t1', id]).pages[0].marks.length, 1);
  assert.equal(pasteMarks(doc, page, []).doc, doc);
});

test('hit testing finds the mark on top, a shape by its outline, the handles of a box, and what a resize does to it', () => {
  const outline = shapeMark('rect', { x: 10, y: 10, w: 100, h: 50 });
  const solid = { ...shapeMark('ellipse', { x: 40, y: 40, w: 100, h: 50 }), fill: '#ffffff' };
  assert.equal(hitTest([outline, solid], { x: 20, y: 20 }), null, 'inside an outline shape is inside nothing');
  assert.equal(hitTest([outline, solid], { x: 10, y: 30 })?.id, outline.id, 'its outline');
  assert.equal(hitTest([outline, solid], { x: 20, y: 58 })?.id, outline.id, 'the band of its outline, inside the shape');
  assert.equal(hitTest([outline, solid], { x: 80, y: 45 })?.id, solid.id, 'inside a filled one');
  const both = { ...outline, fill: '#ffffff' };
  assert.equal(hitTest([both, solid], { x: 80, y: 45 })?.id, solid.id, 'the one on top');
  assert.equal(hitTest([both, solid], { x: 20, y: 20 })?.id, both.id);
  assert.equal(hitTest([outline, solid], { x: 300, y: 300 }), null);
  assert.equal(hitTest([lineMark('arrow', { x: 0, y: 0 }, { x: 100, y: 0 })], { x: 50, y: 2 })?.kind, 'arrow');
  assert.equal(hitTest([{ ...inkMark([{ x: 0, y: 0 }]) }], { x: 2, y: 2 })?.kind, 'ink', 'a dot of the pen');
  const box = boundsOf(outline);
  assert.equal(handleAt(box, handlePoint(box, 'se'), 3), 'se');
  assert.equal(handleAt(box, { x: 60, y: 35 }, 3), null, 'the middle is not a handle');
  assert.deepEqual(resizeRect(box, 'se', { x: 130, y: 80 }), { x: 10, y: 10, w: 120, h: 70 });
  assert.deepEqual(resizeRect(box, 'nw', { x: 0, y: 0 }), { x: 0, y: 0, w: 110, h: 60 });
  assert.deepEqual(resizeRect(box, 'n', { x: 999, y: 0 }), { x: 10, y: 0, w: 100, h: 60 }, 'a side handle moves one side only');
  // An image keeps its proportions (2:1) when a corner is dragged: the width follows the pointer, the height follows.
  const kept = resizeRect(box, 'se', { x: 300, y: 120 }, true);
  near(kept.h / kept.w, 0.5);
  assert.deepEqual(kept, { x: 10, y: 10, w: 290, h: 145 });
  assert.deepEqual(resizeRect(box, 'nw', { x: 0, y: 90 }, true), { x: 0, y: 5, w: 110, h: 55 }, 'dragged from the other corner: the height follows the pointer, the width follows');
  assert.deepEqual(fitMark(imageMark(box, 'data:image/png;base64,AA=='), { x: 0, y: 0, w: 300, h: 30 }).rect, { x: 0, y: 0, w: 300, h: 30 });
  // A line is stretched with its box.
  const stretched = fitMark(lineMark('line', { x: 10, y: 10 }, { x: 110, y: 60 }), { x: 0, y: 0, w: 200, h: 100 });
  assert.deepEqual([stretched.from, stretched.to], [{ x: 0, y: 0 }, { x: 200, y: 100 }]);
});

test('the head of an arrow, and the look of a mark: taken from it and given back, each kind keeping what it has', () => {
  const line = lineMark('arrow', { x: 0, y: 0 }, { x: 100, y: 0 });
  assert.deepEqual(arrowHead(line)?.base, { x: 90, y: 0 });
  const head = arrowHead({ ...line, width: 6 });
  near(Math.hypot(head.left.x - head.base.x, head.left.y - head.base.y), 6 * 4 * 0.4);
  assert.equal(arrowHead({ ...line, to: { x: 0.2, y: 0 } }), null, 'too short to carry one');
  const ink = { ...inkMark([{ x: 0, y: 0 }]), color: '#ff0000', width: 5 };
  const style = styleOfMark(ink, { color: '#000000', width: 1, fill: '#ffffff', highlight: HIGHLIGHT_COLORS[0], size: 12, bold: false });
  assert.deepEqual([style.color, style.width, style.fill, style.size, style.bold], ['#ff0000', 5, '#ffffff', 12, false]);
  const next = { ...style, highlight: '#a5d6a7', size: 30, bold: true, color: '#0969da', fill: '#2da44e' };
  assert.equal(styledMark(highlightMark({ x: 0, y: 0, w: 1, h: 1 }), next).color, '#a5d6a7');
  const text = styledMark(textMark({ x: 0, y: 0, w: 1, h: 1 }), next);
  assert.deepEqual([text.size, text.bold, text.color], [30, true, '#0969da']);
  const shape = styledMark(shapeMark('ellipse', { x: 0, y: 0, w: 1, h: 1 }), next);
  assert.deepEqual([shape.color, shape.width, shape.fill], ['#0969da', 5, '#2da44e']);
  const stroke = styledMark(lineMark('line', { x: 0, y: 0 }, { x: 1, y: 1 }), next);
  assert.deepEqual([stroke.color, stroke.width], ['#0969da', 5]);
  assert.equal('fill' in stroke, false);
});

/* ---------------- pages ---------------- */

test('a page turned takes its marks with it, and the turn written into the file is the file\'s own plus the editor\'s', () => {
  const doc = blankDoc('Doc', { w: 612, h: 792 });
  const page = doc.pages[0];
  const marked = addMark(doc, page.key, highlightMark({ x: 10, y: 20, w: 100, h: 50 }));
  const clockwise = turnPage(marked, page.key, true).pages[0];
  assert.deepEqual(displaySize(clockwise), { w: 792, h: 612 });
  // What lay along the left edge now lies along the top edge, and what was at the top is at the right.
  assert.deepEqual(clockwise.marks[0].rect, { x: 722, y: 10, w: 50, h: 100 });
  const back = turnPage({ ...marked, pages: [clockwise] }, page.key, false).pages[0];
  assert.deepEqual(back.marks[0].rect, { x: 10, y: 20, w: 100, h: 50 });
  assert.equal(back.turn, 4);
  assert.equal(savedRotation({ ...page, rotate: 90, turn: 3 }), 0);
  assert.equal(savedRotation({ ...page, rotate: 90, turn: 0 }), 90);
  assert.equal(savedRotation({ ...page, rotate: 0, turn: 1 }), 90);
  assert.equal(savedRotation({ ...page, rotate: 0, turn: 3 }), 270);
  assert.equal(savedRotation({ ...page, rotate: 270, turn: 0 }), 270);
  assert.deepEqual(displaySize({ ...page, turn: 1 }), { w: 792, h: 612 });
  assert.deepEqual(displaySize({ ...page, turn: 6 }), { w: 612, h: 792 });
});

test('the shown page lies on the page of its file: for every turn of the file and of the editor, its corners are the corners of the file', () => {
  // The page of the file is 612 × 792; pdf.js shows it turned by `rotate`, counter-clockwise. For each turn, where the
  // shown page's top-left, top-right, bottom-right and bottom-left corners lie on the file's page (origin bottom-left).
  const width = 612;
  const height = 792;
  const BL = { x: 0, y: 0 };
  const BR = { x: width, y: 0 };
  const TR = { x: width, y: height };
  const TL = { x: 0, y: height };
  const fileCorners = { 0: [TL, TR, BR, BL], 90: [TR, BR, BL, TL], 180: [BR, BL, TL, TR], 270: [BL, TL, TR, BR] };
  for (const rotate of [0, 90, 180, 270]) {
    const shown = rotate % 180 === 90 ? { w: height, h: width } : { w: width, h: height };
    // The editor's turn is counter-clockwise too: each quarter moves the top-left corner on to the next corner.
    for (let turn = 0; turn < 4; turn += 1) {
      const page = { key: 'p', source: null, index: 0, turn, rotate, size: { w: shown.w, h: shown.h }, marks: [] };
      const frame = pageFrame(page);
      const view = displaySize(page);
      // (x + 0 turns a negative zero, which deepEqual tells from zero.)
      const mapped = [{ x: 0, y: 0 }, { x: view.w, y: 0 }, { x: view.w, y: view.h }, { x: 0, y: view.h }].map((point) => { const file = frame.toFile(point); return { x: file.x + 0, y: file.y + 0 }; });
      const expected = [0, 1, 2, 3].map((index) => fileCorners[rotate][(index + turn) % 4]);
      assert.deepEqual(mapped, expected, `the file turned ${rotate}, the editor ${turn}`);
    }
  }
  // A direction along the shown page is a direction along the file's page, and the other one is across it.
  for (const rotate of [0, 90, 180, 270]) {
    for (let turn = 0; turn < 4; turn += 1) {
      const frame = pageFrame({ key: 'p', source: null, index: 0, turn, rotate, size: { w: width, h: height }, marks: [] });
      const [along, down] = [frame.vector({ x: 1, y: 0 }), frame.vector({ x: 0, y: 1 })];
      assert.ok((Math.abs(along.x) === 1 && Math.abs(down.y) === 1) || (Math.abs(along.y) === 1 && Math.abs(down.x) === 1), `${rotate}/${turn}`);
      // (+ 0 turns a negative zero into the zero it is.)
      assert.equal(along.x * down.x + along.y * down.y + 0, 0);
    }
  }
});

test('pages are inserted, duplicated, deleted, moved and taken out, and a PDF always keeps one page', () => {
  const doc = blankDoc('Doc', sizeById('letter'));
  const first = doc.pages[0].key;
  const marked = addMark(doc, first, highlightMark({ x: 0, y: 0, w: 10, h: 10 }));
  const two = insertBlank(marked, first, sizeById('a5'));
  const blank = two.pages[1];
  assert.deepEqual(two.pages.map((page) => page.key), [first, blank.key]);
  assert.deepEqual(blank.size, sizeById('a5'));
  assert.equal(blank.source, null);
  assert.deepEqual(insertBlank(two, null, sizeById('a5')).pages[0].size, sizeById('a5'), 'no page named: at the start');
  const three = duplicatePages(two, [first]);
  assert.equal(three.pages.length, 3);
  assert.equal(three.pages[0].marks[0].id === three.pages[1].marks[0].id, false, 'a copy has marks of its own');
  assert.deepEqual(three.pages[1].marks[0].rect, { x: 0, y: 0, w: 10, h: 10 });
  assert.equal(duplicatePages(two, ['nope']), two);
  const last = three.pages[2].key;
  assert.deepEqual(deletePages(three, [first, three.pages[1].key]).pages.map((page) => page.key), [last]);
  assert.deepEqual(deletePages(three, three.pages.map((page) => page.key)).pages.map((page) => page.key), [last], 'the last page stays');
  assert.equal(deletePages(three, ['nope']), three);
  const moved = movePage(three, last, 0);
  assert.equal(moved.pages[0].key, last);
  assert.deepEqual(movePage(three, three.pages[0].key, 0).pages.map((page) => page.key), three.pages.map((page) => page.key));
  assert.deepEqual(movePage(three, first, 99).pages.map((page) => page.key), [three.pages[1].key, last, first]);
  const part = extractPages(moved, [moved.pages[1].key, moved.pages[2].key], 'Part');
  assert.equal(part.pages.length, 2);
  assert.equal(part.title, 'Part');
  assert.equal(part.path, null);
  assert.ok(part.pages.every((page) => page.source === null), 'pages of blank pages: no file behind them');
  assert.deepEqual(part.sources, []);
  assert.equal(extractPages(moved, [], 'Nothing').pages.length, 1, 'nothing picked is a document with a blank page');
});

test('pages of another file join the document with their file; the file leaves again when no page shows it', () => {
  const other = { key: 'src-o', name: 'other.pdf', origin: null, file: null, bytes: new Uint8Array([1]), pages: [{ w: 200, h: 300, rotate: 0 }, { w: 300, h: 200, rotate: 90 }] };
  const doc = blankDoc('Doc', sizeById('a4'));
  const page = doc.pages[0].key;
  const joined = insertPages(doc, other, page);
  assert.equal(joined.pages.length, 3);
  assert.deepEqual(joined.pages.map((marked) => marked.key === doc.pages[0].key), [true, false, false]);
  const [first, second] = joined.pages.slice(1);
  assert.deepEqual([first.source, first.index, first.turn, first.size, first.rotate, first.marks], ['src-o', 0, 0, { w: 200, h: 300 }, 0, []]);
  assert.deepEqual([second.source, second.index, second.size, second.rotate], ['src-o', 1, { w: 300, h: 200 }, 90]);
  assert.deepEqual(joined.sources, [other]);
  const some = insertPages(doc, other, null, [1, 7]);
  assert.deepEqual(some.pages.map((marked) => marked.index), [1, 0]);
  assert.equal(insertPages(doc, other, page, []), doc, 'no page asked for is no change');
  const rest = deletePages(joined, [joined.pages[1].key, joined.pages[2].key]);
  assert.equal(rest.sources.length, 1, 'the file stays in the document until it is tidied');
  assert.deepEqual(pruneSources(rest).sources, []);
  assert.equal(pruneSources(joined), joined);
});

/* ---------------- the document, its history and its draft ---------------- */

test('every change is a step: undo walks back, redo walks forward, a new change drops the way forward', () => {
  const doc = blankDoc('Doc', sizeById('a4'));
  const page = doc.pages[0].key;
  let history = initialHistory(doc);
  assert.equal(canUndo(history), false);
  const one = addMark(doc, page, highlightMark({ x: 0, y: 0, w: 1, h: 1 }));
  const two = addMark(one, page, highlightMark({ x: 0, y: 0, w: 2, h: 2 }));
  history = commit(commit(history, one), two);
  assert.equal(canUndo(history), true);
  assert.equal(canRedo(history), false);
  history = undo(history);
  assert.equal(history.present, one);
  history = redo(history);
  assert.equal(history.present, two);
  history = undo(undo(undo(history)));
  assert.equal(history.present, doc);
  assert.equal(canUndo(history), false);
  const three = addMark(two, page, highlightMark({ x: 0, y: 0, w: 3, h: 3 }));
  const branched = redo(commit(history, three));
  assert.equal(branched.present, three, 'nothing to redo after a change');
  assert.equal(commit(history, doc), history, 'the same document is not a step');
  let long = initialHistory(0);
  for (let index = 1; index <= 130; index += 1) long = commit(long, index);
  assert.equal(long.present, 130);
  assert.equal(long.past.length, 100, 'the history keeps a hundred steps');
});

test('a draft goes to JSON and back whole; a page that points past the end of its file shows the last page', async () => {
  const a = await source('a', [[612, 792], [612, 792]]);
  const b = { ...a, key: 'src-b', name: 'b.pdf', bytes: PNG };
  const dir = '.pigry/pdf/user/doc.sources/';
  let doc = insertPages(docFromSource({ ...a, file: `${dir}2-a.pdf` }), { ...b, file: `${dir}1-b.pdf` }, null);
  doc = addMark(doc, doc.pages[0].key, { ...textMark({ x: 1, y: 2, w: 80, h: 30 }, 'สวัสดี'), id: 't' });
  doc = { ...doc, path: 'out/final.pdf' };
  const draft = JSON.parse(JSON.stringify(toDraft(doc)));
  assert.equal(draft.version, 1);
  assert.equal('bytes' in draft.sources[0], false, 'the files themselves are not in the JSON');
  const files = [a, b];
  const back = fromDraft(draft, (file) => files.find((candidate) => candidate.key === file.key).bytes);
  assert.deepEqual(back, doc);
  assert.throws(() => fromDraft({ version: 2 }, () => PNG), /not a PDF Editor document/);
  const damaged = structuredClone(draft);
  damaged.pages[0].index = 9;
  assert.equal(fromDraft(damaged, (file) => files.find((candidate) => candidate.key === file.key).bytes).pages[0].index, 1);
  const noCopy = structuredClone(draft);
  noCopy.sources[1].file = null;
  assert.throws(() => fromDraft(noCopy, () => a.bytes), /copy of b\.pdf is missing/);
  const stray = structuredClone(draft);
  stray.sources = stray.sources.slice(0, 1);
  assert.throws(() => fromDraft(stray, () => a.bytes), /no file/);
});

test('what the saved file is made of: the file with the most pages is the one edited in place, the others are copied in', () => {
  const file = (key) => ({ key, name: `${key.toLowerCase()}.pdf`, origin: null, file: null, bytes: PNG, pages: [{ w: 1, h: 1, rotate: 0 }, { w: 1, h: 1, rotate: 0 }] });
  const of = (key, index) => ({ key: `${key}${index}`, source: key, index, turn: 0, size: { w: 1, h: 1 }, rotate: 0, marks: [] });
  const doc = {
    title: 't', path: null, sources: [file('A'), file('B')],
    pages: [of('A', 0), of('B', 0), of('B', 1), { key: 'blank', source: null, index: 0, turn: 0, size: { w: 5, h: 4 }, rotate: 0, marks: [] }],
  };
  assert.deepEqual(planSave(doc), { primary: 'B', pages: [{ source: 'A', index: 0 }, { source: 'B', index: 0 }, { source: 'B', index: 1 }, { blank: { w: 5, h: 4 } }] });
  assert.equal(planSave(blankDoc('t', sizeById('a4'))).primary, null);
  assert.equal(planSave(docFromSource(file('X'))).primary, 'X');
});

test('Save as proposes a place: where the document was saved, else beside the PDF it came from, else the root of the workspace under its title', () => {
  const report = docFromSource({ key: 'R', name: 'report.pdf', origin: 'docs/report.pdf', file: null, bytes: PNG, pages: [{ w: 1, h: 1, rotate: 0 }] });
  assert.equal(proposedPdfPath(report), 'docs/report-edited.pdf');
  assert.equal(proposedPdfPath({ ...report, path: 'out/final.pdf' }), 'out/final.pdf');
  assert.equal(proposedPdfPath({ ...report, sources: [{ ...report.sources[0], origin: 'report.pdf' }] }), 'report-edited.pdf');
  assert.equal(proposedPdfPath({ ...report, sources: [{ ...report.sources[0], origin: null }] }), 'report-edited.pdf');
  assert.equal(proposedPdfPath(blankDoc('Release checklist', sizeById('letter'))), 'Release checklist-edited.pdf');
  assert.equal(proposedPdfPath(blankDoc('', sizeById('letter'))), 'document-edited.pdf');
});

/* ---------------- the file ---------------- */

test('the saved PDF keeps the order, the sizes and the turns of the pages, and edits the largest file in place', async () => {
  const a = await source('a', [[612, 792], [612, 792], [612, 792]], { title: 'Quarterly report' });
  const b = await source('b', [[595.28, 841.89], [595.28, 841.89]], { turnLast: 90 });
  const pageOf = (file, index, turn = 0) => ({ key: `${file.key}:${index}:${turn}`, source: file.key, index, turn, size: { w: file.pages[index].w, h: file.pages[index].h }, rotate: file.pages[index].rotate, marks: [] });
  const doc = {
    title: 'mixed', path: null, sources: [a, b],
    pages: [pageOf(a, 0), pageOf(b, 1, 3), { key: 'blank', source: null, index: 0, turn: 0, size: sizeById('a5'), rotate: 0, marks: [] }, pageOf(a, 0), pageOf(b, 0, 1)],
  };
  const bytes = await writePdf(doc, fonts, metrics, measure);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
  const out = await PDFDocument.load(bytes);
  assert.equal(out.getPageCount(), 5, 'a page that was made is in the file once');
  assert.equal(out.getTitle(), 'Quarterly report', 'the file with the most pages is the one edited in place');
  const [first, upright, blank, copy, sideways] = out.getPages();
  const boxOf = (page) => [page.getWidth(), page.getHeight()];
  assert.deepEqual(boxOf(first), [612, 792]);
  // A page taken from a file keeps the box it has there; the turn the file gives it and the editor's turn add up.
  assert.deepEqual(boxOf(upright), [595.28, 841.89]);
  assert.equal(turned(upright.getRotation().angle), 0, 'turned 90 by its file and clockwise once here: upright');
  assert.deepEqual(boxOf(blank), [419.53, 595.28]);
  assert.equal(turned(blank.getRotation().angle), 0);
  assert.deepEqual(boxOf(copy), [612, 792]);
  assert.equal(turned(copy.getRotation().angle), 0);
  assert.deepEqual(boxOf(sideways), [595.28, 841.89]);
  assert.equal(turned(sideways.getRotation().angle), 90, 'turned counter-clockwise once here');
  // The pages keep what their file drew on them: a page that is in the file twice carries the same content twice.
  for (const page of [first, upright, copy, sideways]) assert.match(streamsOf(out, page).join('\n'), / Tj\n/);
  assert.deepEqual(streamsOf(out, copy), streamsOf(out, first));
});

test('a page with nothing on it is left as it was; a document without its file is not saved', async () => {
  const a = await source('a', [[612, 792]]);
  const plain = await PDFDocument.load(await writePdf(docFromSource(a), fonts, metrics, measure));
  assert.equal(plain.getPageCount(), 1);
  assert.equal(streamsOf(plain, plain.getPage(0)).length, 1, 'nothing was added');
  const empty = { title: 'm', path: null, sources: [{ ...a, bytes: new Uint8Array() }], pages: docFromSource(a).pages };
  await assert.rejects(writePdf(empty, fonts, metrics, measure));
  const gone = { title: 'm', path: null, sources: [], pages: docFromSource(a).pages };
  await assert.rejects(writePdf(gone, fonts, metrics, measure), /copy of a file is missing/);
  const nameless = { title: 'm', path: null, sources: [{ ...a, name: 'gone.pdf', bytes: new Uint8Array() }], pages: docFromSource(a).pages };
  await assert.rejects(writePdf(nameless, fonts, metrics, measure), /copy of gone\.pdf is missing/);
});

test('every mark is drawn into its page: text glyph by glyph in an embedded font that says what its glyphs mean, shapes, an image', async () => {
  const a = await source('a', [[595.28, 841.89]]);
  let doc = docFromSource(a);
  const page = doc.pages[0].key;
  const text = { ...textMark({ x: 72, y: 150, w: 300, h: 70 }, 'รายงานประจำไตรมาส Q1 นี่คือบรรทัดที่ยาวพอที่จะต้องตัดคำ\nบรรทัดที่สอง'), size: 18, bold: true, align: 'center', color: '#0969da', id: 'text' };
  for (const mark of [
    highlightMark({ x: 60, y: 120, w: 200, h: 18 }),
    text,
    { ...inkMark([{ x: 10, y: 300 }, { x: 50, y: 320 }, { x: 90, y: 310 }]), color: '#e5534b', width: 4 },
    { ...shapeMark('rect', { x: 120, y: 300, w: 80, h: 50 }), color: '#2da44e', width: 3, fill: '#a5d6a7' },
    { ...shapeMark('ellipse', { x: 240, y: 300, w: 80, h: 50 }), width: 2 },
    { ...lineMark('line', { x: 10, y: 400 }, { x: 110, y: 400 }), color: '#656d76', width: 1.5 },
    { ...lineMark('arrow', { x: 10, y: 430 }, { x: 110, y: 430 }), width: 3 },
    imageMark({ x: 400, y: 600, w: 40, h: 40 }, `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`),
  ]) doc = addMark(doc, page, mark);
  const bytes = await writePdf(doc, fonts, metrics, measure);
  const out = await PDFDocument.load(bytes);
  const streams = streamsOf(out, out.getPage(0));
  // (The library may give a resource a suffix to keep its name unique.)
  assert.deepEqual(streams.map((text) => text.trim().split(/\s+/).slice(0, 2).join(' ').replace(/^(q \/PigryGS).*/, '$1')), ['q', 'q BT', 'Q', 'q /PigryGS'], 'the page as the file had it, then its marks');
  const marks = streams[3];
  // Text: a font, runs of glyphs on one baseline, and a run of its own for what is above or below the line.
  assert.match(marks, /BT\n\/Sarabun-Bold-[\w.]+ 18 Tf\n/, 'the bold font of the editor, at the size of the mark');
  assert.match(marks, /\] TJ/);
  assert.match(marks, / Tm\n/);
  assert.match(marks, /\nET\n/);
  assert.doesNotMatch(marks, /Tj/, 'no plain text operator: the glyphs are placed one by one');
  assert.match(marks, new RegExp(`${[9, 105, 218].map((value) => Math.round((value / 255) * 1000) / 1000).join(' ')} rg`), 'the colour of the text');
  // The rest.
  assert.match(marks, /\/PigryGS[\w.-]* gs/, 'the highlight is translucent and multiplies');
  assert.match(marks, / re\n/, 'a rectangle');
  assert.match(marks, / c\n/, 'the ellipse is four curves');
  assert.match(marks, /\nh\n/, 'a closed path: the head of the arrow');
  assert.match(marks, /3 w\n1 J\n1 j/, 'round caps and joins');
  assert.match(marks, / cm\n\/PigryImg[\w.-]* Do\n/, 'the image, placed and drawn');
  assert.match(marks, /4 w\n/, 'the width of the pen');
  // The fonts: a subset with its Unicode map and its program in the file, so the text can be copied out.
  const resources = out.getPage(0).node.Resources().lookupMaybe(PDFName.of('Font'), PDFDict);
  // The fonts of the editor (the file's own fonts stay as they were, Helvetica here).
  const mine = resources.keys().filter((name) => String(name).startsWith('/Sarabun'));
  assert.deepEqual(mine.map((name) => String(name).split('-').slice(0, 2).join('-')), ['/Sarabun-Regular', '/Sarabun-Bold']);
  for (const name of mine) {
    const font = out.context.lookup(resources.get(name));
    assert.ok(font instanceof PDFDict);
    assert.ok(font.has(PDFName.of('ToUnicode')), 'the font says what its glyphs mean');
    const map = decoded(out.context.lookup(font.get(PDFName.of('ToUnicode'))));
    assert.match(map, /begincodespacerange/);
    assert.match(map, /beginbfchar|beginbfrange/);
    // A Type0 font keeps its program one level down, on its descendant.
    const descendants = font.get(PDFName.of('DescendantFonts'));
    const holder = descendants instanceof PDFArray ? out.context.lookup(descendants.get(0)) : font;
    assert.ok(holder instanceof PDFDict);
    const descriptor = out.context.lookup(holder.get(PDFName.of('FontDescriptor')));
    assert.ok(descriptor instanceof PDFDict && descriptor.has(PDFName.of('FontFile2')), 'the font program is in the file');
  }
  assert.ok(bytes.length < 150_000, 'only the glyphs that are used go into the file');
});

test('a file the writer cannot open — an encrypted one — goes in as pictures of its pages', async () => {
  const a = await source('a', [[612, 792]], { title: 'A' });
  const b = await source('b', [[595.28, 841.89]], { turnLast: 90 });
  const base = docFromSource(a);
  let doc = insertPages(base, b, base.pages[0].key);
  assert.deepEqual(doc.pages.map((page) => page.source), ['src-a', 'src-b']);
  doc = addMark(doc, doc.pages[1].key, highlightMark({ x: 10, y: 10, w: 30, h: 10 }));
  const real = PDFDocument.load;
  let opened = 0;
  PDFDocument.load = async (bytes, options) => {
    opened += 1;
    // The file edited in place opens; the next one does not, as an encrypted file does not in this library.
    if (opened > 1) throw new Error('input pdf is encrypted and requires a password');
    return real(bytes, options);
  };
  try {
    await assert.rejects(writePdf(doc, fonts, metrics, measure), /b\.pdf is encrypted/);
    opened = 0;
    const asked = [];
    const jpeg = fs.readFileSync(new URL('../public/help/explorer.jpg', import.meta.url));
    const out = await real(await writePdf(doc, fonts, metrics, measure, { raster: async (file, index) => { asked.push(`${file}:${index}`); return jpeg; } }));
    assert.deepEqual(asked, ['src-b:0'], 'only the pages of that file are drawn as pictures');
    assert.equal(out.getPageCount(), 2);
    assert.equal(out.getTitle(), 'A');
    const picture = out.getPage(1);
    // The page keeps the box it has in its file, before the turn the file gives it.
    assert.equal(picture.getWidth(), 595.28);
    assert.equal(picture.getHeight(), 841.89);
    assert.equal(turned(picture.getRotation().angle), 90);
    const content = streamsOf(out, picture).join('\n');
    assert.match(content, / Do\n/, 'the picture');
    assert.match(content, /\/PigryGS[\w.-]* gs/, 'and the mark over it');
    const pictures = picture.node.Resources().lookupMaybe(PDFName.of('XObject'), PDFDict);
    assert.ok(pictures && pictures.keys().length >= 1, 'the picture is among the resources of the page');
  } finally {
    PDFDocument.load = real;
  }
});
