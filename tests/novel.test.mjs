import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addChapter, chapterName, chapterNumber, chapterStats, chapterText, cleanGenre, cloneNovel, compactCount, countText, countWords, coverOf, emptyNovel, fileStem, findChapter, formatCount, isCover,
  isSceneBreak, isStatus, minutesOf, moveChapter, newChapter, nextChapterTitle, novelFromChapters, novelSlug, novelStats, normalizeNovel, novelToHtml, novelToMarkdown, novelToText, paragraphs,
  parseGenres, parseNovelJson, prefaceName, readPercent, removeChapter, scriptOf, serializeNovel, splitNovelText, statusLabel, COVERS, NOVEL_EXT, NOVELS_DIR,
} from '../src/extensions/novel/novel.ts';
import { applyOps, formatHit, headline, outlineNovel, parseOps, readNovel, searchNovel, summarizeNovel } from '../src/extensions/novel/novelOps.ts';
import { decodeEntities, readEpub, xhtmlBlocks } from '../src/extensions/novel/novelEpub.ts';
import { HARBOUR, HARBOUR_CHAPTERS, NCX, container, packageDocument, page, zip } from './ui/novel-fixture.mjs';

const NOW = '2026-12-08T10:00:00.000Z';
const CTX = { author: 'novel', now: NOW };
/** Three short final chapters; "rain" is in the first paragraph of chapters 1 and 3. */
const sample = () => novelFromChapters({ title: 'Two Skies', author: 'N Fon', synopsis: '', chapters: [
  { title: 'Chapter 1', body: ['The rain began at dusk.', 'Nell waited by the door.', '***', 'Morning came clean.'] },
  { title: 'Chapter 2', body: ['A letter arrived.', '“Wait for me,” it said.'] },
  { title: 'Chapter 3', body: ['The rain returned.'] },
]}, {}, NOW);
const run = (novel, ops) => { const r = applyOps(novel, ops, CTX); assert.equal(r.error, undefined, r.error); return r; };
const fails = (novel, ops) => { const r = applyOps(novel, ops, CTX); assert.ok(r.error, 'the ops should have failed'); return r; };
const titles = (novel) => novel.chapters.map((c) => c.title);
const len = (...parts) => parts.join('').length;

/* ---------------- the model ---------------- */

test('a new novel and a new chapter start empty; what is off in a field falls back to its default', () => {
  const novel = emptyNovel({ title: 'Two Skies', status: 'nope', color: 'neon', cover: 'x' }, NOW);
  assert.deepEqual(novel, { version: 1, id: novel.id, title: 'Two Skies', author: '', synopsis: '', genres: [], status: 'draft', color: 'ink', created: NOW, updated: NOW, chapters: [], cover: 'x' });
  const chapter = newChapter({}, NOW);
  assert.deepEqual(chapter, { id: chapter.id, title: '', body: [], state: 'draft', updated: NOW });
  assert.equal(newChapter({ state: 'done', note: '' }, NOW).state, 'draft');
  assert.equal(emptyNovel({ title: 'A' }, NOW).by, undefined);
  assert.equal(statusLabel('hiatus'), 'On hold');
  assert.equal(isStatus('ongoing'), true); assert.equal(isStatus('paused'), false);
  assert.equal(isCover('wine'), true); assert.equal(isCover('red'), false);
  assert.equal(coverOf('wine').cloth, '#6b1f35'); assert.equal(coverOf('nope'), COVERS[0]);
  assert.equal(COVERS.length, 12);
  assert.equal(NOVELS_DIR, '.pigry/novels/'); assert.equal(NOVEL_EXT, '.novel.json');
});

test('a copy of a novel is edited without touching the original', () => {
  const novel = emptyNovel({ title: 'Two Skies', genres: ['drama'] }, NOW);
  novel.chapters.push(newChapter({ title: 'One', body: ['a'] }, NOW));
  const copy = cloneNovel(novel);
  copy.title = 'Changed'; copy.genres.push('x'); copy.chapters[0].body.push('b'); copy.chapters[0].title = 'Other';
  assert.equal(novel.title, 'Two Skies');
  assert.deepEqual(novel.genres, ['drama']);
  assert.deepEqual(novel.chapters[0], { id: copy.chapters[0].id, title: 'One', body: ['a'], state: 'draft', updated: NOW });
});

test('paragraphs are the lines that say something, trimmed; a line of marks is a scene break', () => {
  assert.deepEqual(paragraphs('  one  \r\n\r\ntwo\n\n\t\n   three\n'), ['one', 'two', 'three']);
  assert.deepEqual(paragraphs('  \n\t\n'), []);
  assert.equal(chapterText(newChapter({ body: ['a', 'b'] })), 'a\nb');
  for (const mark of ['***', '* * *', '---', '— — —', '· · · ·', '❖ ❖ ❖']) assert.equal(isSceneBreak(mark), true, mark);
  for (const text of ['**', '*** hello', 'hello ***', 'a-b-c']) assert.equal(isSceneBreak(text), false, text);
});

test('a chapter is found by its number, its id, its exact title or part of it', () => {
  const novel = sample();
  const [first, second, third] = novel.chapters;
  assert.equal(chapterNumber(novel, second.id), 2);
  assert.equal(chapterNumber(novel, 'nope'), 0);
  assert.equal(chapterNumber(novel, null), 0);
  assert.equal(findChapter(novel, 2), second);
  assert.equal(findChapter(novel, '3'), third);
  assert.equal(findChapter(novel, first.id), first);
  assert.equal(findChapter(novel, ' chapter 1 '), first);
  assert.equal(findChapter(novel, 'APTER 3'), third);
  assert.equal(findChapter(novel, ''), undefined);
  assert.equal(findChapter(novel, 9), undefined);
  assert.equal(findChapter(novel, 'Four'), undefined);
});

test('chapters are added at a position, moved and removed', () => {
  const novel = emptyNovel({}, NOW);
  const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((title) => newChapter({ title }, NOW));
  assert.equal(addChapter(novel, a), 1);
  assert.equal(addChapter(novel, b), 2);
  assert.equal(addChapter(novel, c, 1), 1);
  assert.equal(addChapter(novel, d, 99), 4);
  assert.deepEqual(titles(novel), ['C', 'A', 'B', 'D']);
  assert.equal(moveChapter(novel, d.id, 2), 2);
  assert.deepEqual(titles(novel), ['C', 'D', 'A', 'B']);
  assert.equal(moveChapter(novel, a.id, 99), 4);
  assert.deepEqual(titles(novel), ['C', 'D', 'B', 'A']);
  assert.equal(moveChapter(novel, c.id, 0), 1);
  assert.deepEqual(titles(novel), ['C', 'D', 'B', 'A']);
  assert.throws(() => moveChapter(novel, 'nope', 1), /no chapter "nope"/);
  assert.equal(removeChapter(novel, d.id), d);
  assert.deepEqual(titles(novel), ['C', 'B', 'A']);
  assert.equal(removeChapter(novel, 'nope'), undefined);
});

test('new chapters take their name from the language of the novel', () => {
  assert.equal(scriptOf(''), 'en');
  assert.equal(scriptOf('ภาษาไทย with more English words here'), 'en');
  assert.equal(scriptOf('สวัสดีค่ะ hi'), 'th');
  assert.equal(chapterName(3), 'Chapter 3');
  assert.equal(chapterName(3, 'th'), 'ตอนที่ 3');
  assert.equal(prefaceName('en'), 'Preface'); assert.equal(prefaceName('th'), 'คำนำ');
  assert.equal(nextChapterTitle(sample()), 'Chapter 4');
  assert.equal(nextChapterTitle({ title: 'สองฟ้า', chapters: [] }), 'ตอนที่ 1');
  const thai = { title: 'Two Skies', chapters: [newChapter({ title: 'Chapter 1', body: ['ฝนตกหนักตั้งแต่พลบค่ำ', 'เธอยังคงรออยู่หน้าประตูบ้าน', 'สายลมพัดเสียงใบไม้'] })] };
  assert.equal(nextChapterTitle(thai), 'ตอนที่ 2');
});

test('genres come from a list or a separated text, once each', () => {
  assert.deepEqual(parseGenres(' Romance, drama，fantasy、yaoi；josei\nBL '), ['Romance', 'drama', 'fantasy', 'yaoi', 'josei', 'BL']);
  assert.deepEqual(parseGenres(['a', 'A ', '  b  ', '', 3]), ['a', 'b', '3']);
  assert.equal(parseGenres(Array.from({ length: 15 }, (_, i) => `g${i}`)).length, 12);
  assert.equal(cleanGenre('x'.repeat(40)), 'x'.repeat(30));
  assert.deepEqual(parseGenres(undefined), []);
});

test('the file name of a novel: its title when that reads in a file name, else a code of the title', () => {
  assert.equal(novelSlug("The Pigry Maker's Guide"), 'the-pigry-makers-guide');
  assert.equal(novelSlug('  Two   Worlds  '), 'two-worlds');
  assert.equal(novelSlug('Harbour Lights', ['harbour-lights', 'harbour-lights-2']), 'harbour-lights-3');
  const thai = novelSlug('สองฟ้า');
  assert.match(thai, /^novel-[0-9a-z]+$/);
  assert.equal(novelSlug(' สองฟ้า '), thai);
  assert.notEqual(thai, novelSlug('สามฟ้า'));
  assert.equal(novelSlug('สองฟ้า', [thai]), `${thai}-2`);
  for (const odd of ['A', '123', '()', '   ', '***']) assert.match(novelSlug(odd), /^novel-[0-9a-z]+$/, odd);
  assert.equal(fileStem('a:b/c*d?e"f<g>h|i'), 'abcdefghi');
  assert.equal(fileStem('  Two   Worlds  '), 'Two Worlds');
  assert.equal(fileStem('name...'), 'name');
  assert.equal(fileStem('   '), 'novel');
  assert.equal(fileStem('สองฟ้า'), 'สองฟ้า');
});

test('words are counted with the dictionary word breaker, which Thai needs', () => {
  assert.equal(countWords('สวัสดีค่ะ'), 2);
  assert.equal(countWords('ฉันรักคุณ'), 3);
  assert.equal(countWords('ฝนตกหนักตั้งแต่พลบค่ำ'), 4);
  assert.equal(countWords('Hello there, my friend.'), 4);
  assert.equal(countWords('ฉันชอบ pizza มาก'), 4);
  assert.equal(countWords('ปี 2026'), 2);
  assert.equal(countWords('one two\n\nthree\n  \nfour'), 4);
  // A scene break is neither a paragraph nor characters nor words.
  assert.deepEqual(countText(['Hello there, my friend.', '***', 'สวัสดีค่ะ']), { characters: len('Hello there, my friend.', 'สวัสดีค่ะ'), words: 6, paragraphs: 2, minutes: 1 });
  assert.deepEqual(countText([]), { characters: 0, words: 0, paragraphs: 0, minutes: 0 });
  assert.equal(minutesOf(0), 0); assert.equal(minutesOf(1), 1); assert.equal(minutesOf(299), 1); assert.equal(minutesOf(300), 2); assert.equal(minutesOf(40_000), 200);
});

test('the size of a chapter and of the novel', () => {
  const novel = sample();
  const first = ['The rain began at dusk.', 'Nell waited by the door.', 'Morning came clean.'];
  const rest = ['A letter arrived.', '“Wait for me,” it said.', 'The rain returned.'];
  assert.deepEqual(chapterStats(novel.chapters[0]), { characters: len(...first), words: 13, paragraphs: 3, minutes: 1 });
  assert.deepEqual(novelStats(novel), { characters: len(...first, ...rest), words: 24, paragraphs: 6, minutes: 1, chapters: 3, drafts: 0 });
  novel.chapters[0].state = 'draft'; novel.chapters[2].state = 'draft';
  assert.equal(novelStats(novel).drafts, 2);
  assert.equal(formatCount(1234567), '1,234,567');
  assert.equal(compactCount(9999), '9,999');
  assert.equal(compactCount(10_000), '10.0k');
  assert.equal(compactCount(48_230), '48.2k');
  assert.equal(compactCount(150_000), '150k');
});

/* ---------------- importing a saved story ---------------- */

const THAI_BOOK = [
  'ชื่อเรื่อง: สองฟ้า', 'ผู้แต่ง: น้ำฝน', '', 'ตอนที่ 1 ฝนตกคืนนั้น', 'ฝนตกหนักตั้งแต่พลบค่ำ', 'เธอยังรออยู่', '', 'ตอนที่ 2', 'จดหมายมาถึง', '', 'บทที่ ๓ ปลายฤดูฝน', 'ท้องฟ้าแจ่มใส',
].join('\n');

test('a saved Thai novel: the title and the author in front, the chapters at their titles', () => {
  const r = splitNovelText(THAI_BOOK);
  assert.equal(r.title, 'สองฟ้า');
  assert.equal(r.author, 'น้ำฝน');
  assert.equal(r.synopsis, '');
  assert.equal(r.mode, 'headings');
  assert.deepEqual(r.chapters, [
    { title: 'ตอนที่ 1 ฝนตกคืนนั้น', body: ['ฝนตกหนักตั้งแต่พลบค่ำ', 'เธอยังรออยู่'] },
    { title: 'ตอนที่ 2', body: ['จดหมายมาถึง'] },
    { title: 'บทที่ ๓ ปลายฤดูฝน', body: ['ท้องฟ้าแจ่มใส'] },
  ]);
});

test('an English novel: numbered chapters, a roman numeral and the unnumbered titles around them', () => {
  const r = splitNovelText(['Prologue', 'Before it all.', '', 'Chapter 1', 'One.', '', 'CHAPTER 12', 'Twelve.', '', 'Chapter IV', 'Four.', '', 'Chapter (Twelve)', 'Again.', '', 'Chapter Twenty-Three', 'Late.', '', 'Epilogue: Ten years later', 'After.'].join('\r\n'));
  assert.equal(r.mode, 'headings');
  assert.deepEqual(r.chapters.map((c) => c.title), ['Prologue', 'Chapter 1', 'CHAPTER 12', 'Chapter IV', 'Chapter (Twelve)', 'Chapter Twenty-Three', 'Epilogue: Ten years later']);
  assert.deepEqual(r.chapters[1].body, ['One.']);
  assert.equal(r.title, '');
});

test('a line that merely starts like a chapter title is story: a time, an age, a sentence', () => {
  const long = 'Chapter 12 of the book lay open on the table by the window in the afternoon light, and she read it through once more before the end of the day came and the lamp was lit again';
  const r = splitNovelText(['เธอตื่นสาย', 'ตอน 10 โมงเช้าเธอออกเดินทางไปตลาด', 'ตอนที่ 3 ปีก่อนเธอยังเป็นเด็ก', long].join('\n'));
  // Mostly Latin letters by now, so the one chapter is named in English.
  assert.equal(r.mode, 'whole');
  assert.deepEqual([r.chapters.length, r.chapters[0].title, r.chapters[0].body.length], [1, 'Chapter 1', 4]);
  assert.equal(splitNovelText(['เธอตื่นสาย', 'ตอน 10 โมงเช้าเธอออกเดินทางไปตลาด'].join('\n')).chapters[0].title, 'ตอนที่ 1');
  // A sentence about a chapter goes on in a lower-case verb; a title does not ("and" lower-case after the number reads as a sentence).
  const english = splitNovelText(['Chapter 1', 'One.', '', 'Chapter 2 is where the story begins', 'Text.'].join('\n'));
  assert.deepEqual([english.mode, english.chapters.length], ['whole', 1]);
  for (const sentence of ['Volume 2 and the rest', 'Part 3 shows how', 'chapter 3 describes it']) assert.equal(splitNovelText(`Chapter 1\n\nOne.\n\n${sentence}\n\nText.`).mode, 'whole', sentence);
  for (const title of ['Volume 2 And Friends', 'Part 3: How', 'Chapter 3 Describes It', 'Chapter 3 IS']) assert.equal(splitNovelText(`Chapter 1\n\nOne.\n\n${title}\n\nText.`).mode, 'headings', title);
});

test('Markdown: the first-level title names the book, the emphasis around the author is not part of the name', () => {
  const md = ['# The Last Signal', '', '*by Ada Lake*', '', 'A radio technician follows a voice.', '', '## Chapter 1', 'The tower hummed.', '', '## Chapter 2', 'The signal stopped.'].join('\n');
  const r = splitNovelText(md, { markdown: true });
  assert.deepEqual([r.title, r.author, r.synopsis, r.mode], ['The Last Signal', 'Ada Lake', 'A radio technician follows a voice.', 'headings']);
  assert.deepEqual(r.chapters, [{ title: 'Chapter 1', body: ['The tower hummed.'] }, { title: 'Chapter 2', body: ['The signal stopped.'] }]);
  // Without the Markdown flag the "#" headings still open chapters, and the lines keep their marks.
  const plain = splitNovelText(['# Part One', '', '# Chapter 1', 'One.', '', '## Chapter 2', 'Two.'].join('\n'));
  assert.deepEqual([plain.title, plain.mode], ['Part One', 'headings']);
  assert.deepEqual(plain.chapters.map((c) => c.title), ['Chapter 1', 'Chapter 2']);
});

test('a story that simply starts is left whole, and "By dawn…" is not an author', () => {
  const r = splitNovelText(['By dawn the streets were empty.', '', 'She slept until noon.'].join('\n'));
  assert.deepEqual([r.title, r.author, r.mode], ['', '', 'whole']);
  assert.deepEqual(r.chapters, [{ title: 'Chapter 1', body: ['By dawn the streets were empty.', 'She slept until noon.'] }]);
  // A Thai novel without titles names its one chapter in Thai.
  assert.equal(splitNovelText('ฝนตกหนักตั้งแต่พลบค่ำ\n\nเธอยังรออยู่').chapters[0].title, 'ตอนที่ 1');
});

test('the title, the author and the synopsis in front of a story without chapter titles are kept', () => {
  const r = splitNovelText(['Title: My Story', 'Author: Ann Lee', 'Synopsis: A long way home.', '', 'Once upon a time…'].join('\n'));
  assert.deepEqual([r.title, r.author, r.synopsis, r.mode], ['My Story', 'Ann Lee', 'A long way home.', 'whole']);
  assert.deepEqual(r.chapters, [{ title: 'Chapter 1', body: ['Once upon a time…'] }]);
  const md = splitNovelText('# My Story\n*by Ann Lee*\n\nOnce upon…');
  assert.deepEqual([md.title, md.author], ['My Story', 'Ann Lee']);
  const th = splitNovelText('สองฟ้า\nเขียนโดย น้ำฝน\n\nเรื่องราวของเธอเริ่มต้นที่นี่');
  assert.deepEqual([th.title, th.author], ['สองฟ้า', 'น้ำฝน']);
});

test('what stands between the header and the first chapter is a preface; a title with nothing under it is a part', () => {
  const r = splitNovelText(['Book', 'by Ann', '', 'l1', 'l2', 'l3', 'l4', 'l5', '', 'Chapter 1', 'One.', '', 'Chapter 2', 'Two.'].join('\n'));
  assert.deepEqual([r.title, r.author, r.synopsis], ['Book', 'Ann', 'l1\nl2\nl3\nl4']);
  assert.deepEqual(r.chapters, [{ title: 'Preface', body: ['l5'] }, { title: 'Chapter 1', body: ['One.'] }, { title: 'Chapter 2', body: ['Two.'] }]);
  const parts = splitNovelText(['Intro text.', '', 'Part 1', '', 'Chapter 1', 'One.', '', 'Chapter 2', 'Two.'].join('\n'));
  assert.deepEqual(parts.chapters.map((c) => c.title), ['Chapter 1', 'Chapter 2']);
  assert.equal(parts.title, 'Intro text.');
});

test('a long story without titles is cut by length, at the end of paragraphs', () => {
  const prose = Array.from({ length: 30 }, (_, i) => `p${i} `.padEnd(500, 'x')).join('\n');
  const r = splitNovelText(prose);
  assert.equal(r.mode, 'size');
  assert.deepEqual(r.chapters.map((c) => [c.title, c.body.length]), [['Chapter 1', 11], ['Chapter 2', 11], ['Chapter 3', 8]]);
  assert.deepEqual(r.chapters.flatMap((c) => c.body), prose.split('\n'));
  assert.deepEqual(splitNovelText(prose, { chunkChars: 2000 }).chapters.map((c) => c.body.length), Array(10).fill(3));
  assert.equal(splitNovelText(prose.slice(0, 3000)).mode, 'whole');
});

test('the split can be chosen, and one that does not fit the text falls back', () => {
  const whole = splitNovelText(THAI_BOOK, { mode: 'whole' });
  assert.equal(whole.mode, 'whole');
  assert.equal(whole.chapters.length, 1);
  assert.equal(whole.chapters[0].title, 'ตอนที่ 1 ฝนตกคืนนั้น');
  assert.equal(splitNovelText('One.\n\nTwo.', { mode: 'headings' }).mode, 'whole');
  const forced = splitNovelText('One.\n\nTwo.\n\nThree.', { mode: 'size', chunkChars: 5 });
  assert.deepEqual(forced.chapters.map((c) => c.body), [['One.'], ['Two.'], ['Three.']]);
  // A byte-order mark and Windows line endings change nothing.
  assert.deepEqual(splitNovelText(`\uFEFF${THAI_BOOK.replace(/\n/g, '\r\n')}`).chapters.length, 3);
});

test('an imported novel counts its chapters as final', () => {
  const novel = novelFromChapters({ title: 'T', author: 'A', synopsis: 'S', chapters: [{ title: 'c', body: ['x'] }] }, { genres: ['g'] }, NOW);
  assert.deepEqual([novel.title, novel.author, novel.synopsis, novel.genres, novel.chapters[0].state, novel.chapters[0].updated, novel.status], ['T', 'A', 'S', ['g'], 'final', NOW, 'draft']);
  const over = novelFromChapters({ title: 'T', author: 'A', synopsis: 'S', chapters: [] }, { title: 'Mine', author: '', synopsis: 'Own' }, NOW);
  assert.deepEqual([over.title, over.author, over.synopsis], ['Mine', '', 'Own']);
});

/* ---------------- files ---------------- */

test('a novel file is read back as it was written', () => {
  const novel = sample();
  novel.genres.push('drama'); novel.synopsis = 'Line one\nLine two'; novel.cover = 'data:image/png;base64,AAAA'; novel.chapters[1].note = 'Check this';
  const back = parseNovelJson(serializeNovel(novel));
  assert.deepEqual(back.warnings, []);
  assert.deepEqual(back.novel, novel);
});

test('a novel file is read defensively: what is off is repaired and said', () => {
  const r = normalizeNovel({
    title: ' Book ', status: 'nope', color: 'neon', cover: 'javascript:alert(1)', genres: ['a', 'A', ' b '], description: 'D',
    parts: [
      { chapters: [{ id: 'c1', title: 'One', text: 'a\n\n  b  ', final: true, note: 'n' }, { id: 'c1', title: 'Dup', done: true }, 'junk'] },
      { title: 'Two', body: ['x'] },
    ],
  }, 'Fallback', NOW);
  assert.deepEqual(r.warnings, ['unknown status "nope"', 'unknown cover colour "neon"', 'chapter 2 had a duplicate id', 'chapter 3 was not an object and was dropped']);
  const { novel } = r;
  assert.deepEqual([novel.title, novel.status, novel.color, novel.cover, novel.genres, novel.synopsis], ['Book', 'draft', 'ink', undefined, ['a', 'b'], 'D']);
  assert.deepEqual(novel.chapters.map((c) => [c.id, c.title, c.state, c.updated]), [['c1', 'One', 'final', NOW], [r.novel.chapters[1].id, 'Dup', 'final', NOW], [r.novel.chapters[2].id, 'Two', 'draft', NOW]]);
  assert.notEqual(novel.chapters[1].id, 'c1');
  assert.deepEqual(novel.chapters[0].body, ['a', 'b']);
  assert.equal(novel.chapters[0].note, 'n');
  // Groups that are a list of chapters themselves, and a bare list.
  assert.deepEqual(normalizeNovel({ volumes: [{ title: 'V1', body: ['v'] }] }, '', NOW).novel.chapters.map((c) => c.title), ['V1']);
  assert.deepEqual(normalizeNovel([{ title: 'A', body: 'a' }, { title: 'B', body: 'b' }], '', NOW).novel.chapters.map((c) => c.title), ['A', 'B']);
});

test('what is not a novel file starts an empty novel, with the name of the file', () => {
  const { novel, warnings } = normalizeNovel('x', 'Fallback', NOW);
  assert.deepEqual(warnings, ['the file was not a novel; started an empty one']);
  assert.deepEqual({ ...novel, id: '' }, { ...emptyNovel({ title: 'Fallback' }, NOW), id: '' });
  assert.deepEqual(normalizeNovel(null, 'Fallback', NOW).warnings, ['the file was not a novel; started an empty one']);
  const broken = parseNovelJson('{broken', 'Fallback');
  assert.equal(broken.novel.title, 'Fallback');
  assert.deepEqual(broken.warnings, ['the file was not valid JSON; started an empty novel']);
  assert.equal(parseNovelJson('null').novel.title, 'Untitled');
});

/* ---------------- text out ---------------- */

test('the novel as plain text and as Markdown: the title, the author, then every chapter under its title', () => {
  const novel = sample();
  const chapters = novel.chapters.map((c) => [c.title, c.body.join('\n\n')].join('\n\n')).join('\n\n\n');
  assert.equal(novelToText(novel), `Two Skies\n\nby N Fon\n\n\n${chapters}\n`);
  novel.synopsis = 'A story.';
  assert.ok(novelToText(novel).startsWith('Two Skies\n\nby N Fon\n\nA story.\n\n\nChapter 1\n\n'));
  assert.equal(novelToMarkdown(novel), `# Two Skies\n\n*by N Fon*\n\n> A story.\n\n${novel.chapters.map((c) => `## ${c.title}\n\n${c.body.join('\n\n')}`).join('\n\n')}\n`);
  // A chapter without a title or text is left out; one without an author has no author line.
  novel.chapters.push(newChapter({}, NOW));
  const noAuthor = emptyNovel({ title: 'Alone' }, NOW);
  assert.ok(!novelToText(novel).includes('\n\n\n\n'));
  assert.equal(novelToText(noAuthor), 'Alone\n');
  assert.equal(novelToMarkdown(noAuthor), '# Alone\n');
});

test('the novel as a web page: the text is escaped, a scene break is a rule, and Thai pages say so', () => {
  const novel = sample();
  novel.title = 'A $& B';
  novel.chapters[0].body = ['a <b> & "c"', '***', 'After'];
  const html = novelToHtml(novel);
  assert.equal(html.split('A $&amp; B').length - 1, 2, 'the title is in <title> and in <h1>, escaped');
  assert.ok(html.startsWith('<!doctype html>\n<html lang="en">'));
  assert.ok(html.includes('<title>A $&amp; B</title>'));
  assert.ok(html.includes('<h1>A $&amp; B</h1>'));
  assert.ok(html.includes('<p class="author">by N Fon</p>'));
  assert.ok(!html.includes('class="synopsis"'));
  assert.ok(html.includes('<h2>Chapter 1</h2>\n<p class="first">a &lt;b&gt; &amp; &quot;c&quot;</p>\n<hr class="scene">\n<p class="first">After</p>'));
  assert.equal(novelToHtml(emptyNovel({ title: 'สองฟ้า' }, NOW)).match(/<html lang="(\w+)">/)[1], 'th');
  assert.equal(novelToHtml(emptyNovel({ title: 'E' }, NOW)).includes('<h2>'), false);
});

test('how far a reading position is through the novel', () => {
  const novel = emptyNovel({}, NOW);
  const body = (n) => Array.from({ length: n }, (_, i) => `p${i}`);
  novel.chapters = [4, 2, 1].map((n, i) => newChapter({ title: `c${i}`, body: body(n) }, NOW));
  const [a, b, c] = novel.chapters;
  assert.equal(readPercent(novel, null), 0);
  assert.equal(readPercent(novel, { chapter: a.id, paragraph: 1 }), 0);
  assert.equal(readPercent(novel, { chapter: a.id, paragraph: 3 }), 29);
  assert.equal(readPercent(novel, { chapter: b.id, paragraph: 1 }), 57);
  assert.equal(readPercent(novel, { chapter: c.id, paragraph: 2 }), 100);
  assert.equal(readPercent(novel, { chapter: 'gone', paragraph: 1 }), 0);
  assert.equal(readPercent(emptyNovel({}, NOW), { chapter: a.id, paragraph: 1 }), 0);
});

/* ---------------- agent operations ---------------- */

test('set changes the details of the novel, and the log says what', () => {
  const novel = sample();
  const { novel: changed, log, created } = run(novel, [{ op: 'set', title: ' Two Skies ', status: 'completed', genres: 'romance, drama, Romance', color: 'wine' }]);
  assert.deepEqual([changed.title, changed.status, changed.genres, changed.color, changed.updated, changed.by], ['Two Skies', 'completed', ['romance', 'drama'], 'wine', NOW, 'novel']);
  assert.deepEqual(log, ['op 1 (set): title "Two Skies", genres romance, drama, status completed, cover colour wine']);
  assert.deepEqual(created, []);
  assert.equal(novel.status, 'draft', 'the novel given is not changed');
  const set = run(novel, [{ op: 'set', author: '  Ann   Lee ', synopsis: ' Two\nlines ', genres: [] }]).novel;
  assert.deepEqual([set.author, set.synopsis, set.genres], ['Ann Lee', 'Two\nlines', []]);
});

test('a batch is all or nothing: one failing op leaves the novel as it was and names the op', () => {
  const novel = sample();
  const r = fails(novel, [{ op: 'set', title: 'Changed' }, { op: 'remove_chapter', chapter: 'nope' }]);
  assert.equal(r.error, 'op 2 (remove_chapter): no chapter "nope" (novel_read with include: outline lists the chapters with their ids)');
  assert.equal(r.novel, novel);
  assert.equal(novel.title, 'Two Skies');
  assert.deepEqual([r.log.length, r.created.length], [1, 0]);
  assert.equal(fails(novel, [{ op: 'set', title: '' }]).error, 'op 1 (set): the title cannot be empty');
  assert.equal(fails(novel, [{ op: 'set', status: 'paused' }]).error, 'op 1 (set): status must be draft|ongoing|completed|hiatus');
  assert.equal(fails(novel, [{ op: 'set', color: 'red' }]).error, 'op 1 (set): color must be ink|wine|moss|plum|clay|sea|ochre|rose|slate|night|pine|mulberry');
  assert.equal(fails(novel, [{ op: 'set' }]).error, 'op 1 (set): nothing to change (title, author, synopsis, genres, status, color)');
  assert.equal(fails(novel, [{ op: 'burn' }]).error, 'op 1 (burn): unknown op "burn"');
});

test('ops are read from a single object or a list, and what is not an op is named', () => {
  assert.deepEqual(parseOps({ op: 'set', title: 'A' }), { ops: [{ op: 'set', title: 'A' }], errors: [] });
  assert.deepEqual(parseOps([{ op: 'append', chapter: 1 }, { title: 'no op name' }, 'x']), { ops: [{ op: 'append', chapter: 1 }], errors: ['op 2: needs an "op" name', 'op 3: needs an "op" name'] });
  assert.deepEqual(parseOps([{ op: 'fly' }]).errors, ['op 1: unknown op "fly" — use set, add_chapter, set_chapter, append, insert, replace, move_chapter, remove_chapter']);
  assert.deepEqual(parseOps('x'), { ops: [], errors: ['ops must be an array of {op: …} objects'] });
  assert.deepEqual(parseOps(null).errors, ['ops must be an array of {op: …} objects']);
});

test('add_chapter: at the end, or at a position; final or draft; with a note', () => {
  const novel = sample();
  const r = run(novel, [
    { op: 'add_chapter', title: ' Chapter 4 ', body: 'One\n\nTwo\n' },
    { op: 'add_chapter', title: 'Preface', text: 'Before it all.', at: 1, state: 'done', note: ' Sets the scene ' },
    { op: 'add_chapter', title: 'Empty' },
  ]);
  assert.deepEqual(titles(r.novel), ['Preface', 'Chapter 1', 'Chapter 2', 'Chapter 3', 'Chapter 4', 'Empty']);
  const [preface, , , , fourth, empty] = r.novel.chapters;
  assert.deepEqual([preface.state, preface.body, preface.note, preface.by, preface.updated], ['final', ['Before it all.'], 'Sets the scene', 'novel', NOW]);
  assert.deepEqual([fourth.title, fourth.body, fourth.state], ['Chapter 4', ['One', 'Two'], 'draft']);
  assert.deepEqual(empty.body, []);
  assert.equal(r.created.length, 3);
  assert.ok(r.created.includes(fourth.id));
  assert.deepEqual(r.log.slice(0, 2), [
    `op 1 (add_chapter): added chapter 4 ${fourth.id} "Chapter 4" [draft] (2 paragraphs)`,
    `op 2 (add_chapter): added chapter 1 ${preface.id} "Preface" [final] (1 paragraphs)`,
  ]);
  assert.equal(fails(novel, [{ op: 'add_chapter', title: 'X', body: '   ' }]).error, 'op 1 (add_chapter): needs body with at least one paragraph');
  assert.equal(fails(novel, [{ op: 'add_chapter', at: 'soon' }]).error, 'op 1 (add_chapter): needs at (a number)');
  assert.equal(fails(novel, [{ op: 'add_chapter', state: 'ready' }]).error, 'op 1 (add_chapter): state must be draft or final');
});

test('set_chapter, append and insert change the text of a chapter, found by id, number or title', () => {
  const novel = sample();
  const [first, second] = novel.chapters;
  const r = run(novel, [
    { op: 'set_chapter', chapter: first.id, title: ' Storm ', body: 'A\nB', note: 'Rewritten' },
    { op: 'append', chapter: 2, text: 'Three\n\nFour' },
    { op: 'insert', chapter: 'apter 3', text: 'Before', at: 1 },
    { op: 'insert', chapter: 'apter 3', text: 'After', at: 99 },
    { op: 'set_chapter', chapter: 'storm', note: '' },
  ]);
  const [a, b, c] = r.novel.chapters;
  assert.deepEqual([a.title, a.body, a.note, a.state], ['Storm', ['A', 'B'], undefined, 'final']);
  assert.deepEqual(b.body, ['A letter arrived.', '“Wait for me,” it said.', 'Three', 'Four']);
  assert.deepEqual(c.body, ['Before', 'The rain returned.', 'After']);
  assert.deepEqual([a.by, a.updated, b.by], ['novel', NOW, 'novel']);
  assert.deepEqual(r.log.slice(1), [
    'op 2 (append): appended 2 paragraph(s) to ' + `${second.id} "Chapter 2"`,
    `op 3 (insert): inserted 1 paragraph(s) at 1 in ${c.id} "Chapter 3"`,
    `op 4 (insert): inserted 1 paragraph(s) at 3 in ${c.id} "Chapter 3"`,
    `op 5 (set_chapter): ${a.id} "Storm" — note`,
  ]);
  assert.deepEqual([novel.chapters[0].title, novel.chapters[1].body.length], ['Chapter 1', 2]);
  assert.equal(fails(novel, [{ op: 'set_chapter', chapter: 1 }]).error, 'op 1 (set_chapter): nothing to change (title, body, state, note)');
  assert.equal(fails(novel, [{ op: 'append', chapter: 1, text: '' }]).error, 'op 1 (append): needs text with at least one paragraph');
  assert.equal(fails(novel, [{ op: 'append' }]).error, 'op 1 (append): needs a chapter (its number, id or title)');
  assert.equal(fails(novel, [{ op: 'insert', chapter: 'nope', text: 'x' }]).error, 'op 1 (insert): no chapter "nope" (novel_read with include: outline lists the chapters with their ids)');
});

test('replace changes an exact piece of text inside paragraphs, and refuses to guess', () => {
  const novel = sample();
  const text = (n) => n.chapters[0].body;
  const one = run(novel, [{ op: 'replace', chapter: 1, find: 'rain', replace: 'drizzle' }]);
  assert.deepEqual(text(one.novel), ['The drizzle began at dusk.', 'Nell waited by the door.', '***', 'Morning came clean.']);
  assert.deepEqual(one.log, [`op 1 (replace): ${novel.chapters[0].id} "Chapter 1" — replaced 1 occurrence(s) of "rain" with "drizzle"`]);
  // The same word in another chapter is not touched.
  assert.equal(one.novel.chapters[2].body[0], 'The rain returned.');
  assert.equal(fails(novel, [{ op: 'replace', chapter: 1, find: 'e', replace: 'E' }]).error, `op 1 (replace): "e" is in 3 paragraphs of ${novel.chapters[0].id} "Chapter 1" (1, 2, 4) — put more of the sentence in find, or pass all: true`);
  const all = run(novel, [{ op: 'replace', chapter: 1, find: 'e', replace: '', all: true }]);
  // Seven e's in the chapter ("door" has none) go in all.
  assert.deepEqual(text(all.novel), ['Th rain bgan at dusk.', 'Nll waitd by th door.', '***', 'Morning cam clan.']);
  assert.equal(all.log[0].endsWith('replaced 7 occurrence(s) of "e"'), true);
  assert.equal(fails(novel, [{ op: 'replace', chapter: 1, find: 'snow', replace: 'rain' }]).error, `op 1 (replace): ${novel.chapters[0].id} "Chapter 1" has no paragraph containing "snow" (novel_read shows the paragraphs)`);
  assert.equal(fails(novel, [{ op: 'replace', chapter: 1 }]).error, 'op 1 (replace): needs find (the exact text to change)');
  // The replacement is the text as typed: "$&" and "$1" are not read as patterns.
  assert.deepEqual(text(run(novel, [{ op: 'replace', chapter: 1, find: 'Nell', replace: '$& $1' }]).novel)[1], '$& $1 waited by the door.');
});

test('move_chapter and remove_chapter', () => {
  const novel = sample();
  const r = run(novel, [{ op: 'move_chapter', chapter: 'Chapter 3', to: 1 }, { op: 'move_chapter', chapter: novel.chapters[0].id, to: 99 }, { op: 'remove_chapter', chapter: 'apter 2' }]);
  assert.deepEqual(titles(r.novel), ['Chapter 3', 'Chapter 1']);
  assert.deepEqual(r.log, [
    `op 1 (move_chapter): ${novel.chapters[2].id} "Chapter 3" moved to position 1`,
    `op 2 (move_chapter): ${novel.chapters[0].id} "Chapter 1" moved to position 3`,
    `op 3 (remove_chapter): removed chapter 2 ${novel.chapters[1].id} "Chapter 2" (2 paragraphs)`,
  ]);
  assert.equal(novel.chapters.length, 3);
  assert.equal(fails(novel, [{ op: 'move_chapter', chapter: 1 }]).error, 'op 1 (move_chapter): needs to (the 1-based position) (a number)');
});

/* ---------------- the agent reads ---------------- */

test('a novel as the agent reads it: a headline, an outline, or the numbered paragraphs of a chapter', () => {
  const novel = sample();
  const words = 24;
  const characters = len('The rain began at dusk.', 'Nell waited by the door.', 'Morning came clean.', 'A letter arrived.', '“Wait for me,” it said.', 'The rain returned.');
  const head = `"Two Skies" by N Fon [draft] · 3 chapter(s) · ${words} words · ${characters} characters · about 1 min`;
  assert.equal(headline(novel), head);
  assert.equal(readNovel(novel), head);
  novel.synopsis = 'A story of two skies.'; novel.genres = ['drama'];
  const withSynopsis = `"Two Skies" by N Fon [draft] · 3 chapter(s) · ${words} words · ${characters} characters · about 1 min · genres: drama\n  synopsis: A story of two skies.`;
  assert.equal(summarizeNovel(novel), withSynopsis);
  const [first, second] = novel.chapters;
  assert.equal(readNovel(novel, { include: 'outline' }), `${withSynopsis}\n${outlineNovel(novel)}`);
  assert.deepEqual(outlineNovel(novel).split('\n'), [
    `1. ${first.id} [final] Chapter 1 · 13 words, 3 paragraphs`,
    `2. ${second.id} [final] Chapter 2 · 8 words, 2 paragraphs`,
    `3. ${novel.chapters[2].id} [final] Chapter 3 · 3 words, 1 paragraphs`,
  ]);
  const chapter = readNovel(novel, { include: 'chapter', chapter: 2 });
  assert.deepEqual(chapter.split('\n').slice(2), [`## 2. Chapter 2 [final] (${second.id}; 2 paragraphs, 8 words)`, '    1. A letter arrived.', '    2. “Wait for me,” it said.']);
  assert.ok(chapter.startsWith(`${withSynopsis}\n`));
  assert.deepEqual(readNovel(novel, { include: 'chapter', chapter: second.id, limit: 1 }).split('\n').slice(3), ['    1. A letter arrived.', '[… 1 more paragraph(s); read on with from: 2]']);
  assert.deepEqual(readNovel(novel, { include: 'chapter', chapter: 2, from: 2, limit: 1 }).split('\n').slice(3), ['    2. “Wait for me,” it said.']);
  assert.deepEqual(readNovel(novel, { include: 'chapter', chapter: 2, from: 99 }).split('\n').slice(3), ['    2. “Wait for me,” it said.']);
  // The note of a chapter is part of what the agent sees.
  const noted = run(novel, [{ op: 'set_chapter', chapter: 1, note: 'The door is important.' }]).novel;
  assert.ok(readNovel(noted, { include: 'chapter', chapter: 1 }).includes(`(${first.id}; 3 paragraphs, 13 words; note: The door is important.)`));
  assert.ok(outlineNovel(noted).includes('· note: The door is important.'));
  const lost = readNovel(novel, { include: 'chapter', chapter: 9 });
  assert.ok(lost.includes('(needs a chapter: its number, id or title)'));
  assert.ok(lost.endsWith(outlineNovel(novel)));
  assert.equal(outlineNovel(emptyNovel({}, NOW)), '(no chapters yet — add_chapter creates the first)');
  assert.equal(outlineNovel({ chapters: Array.from({ length: 3 }, () => newChapter()) }, 2).split('\n').length, 3);
  assert.ok(outlineNovel({ chapters: Array.from({ length: 3 }, () => newChapter()) }, 2).endsWith('[… 1 more]'));
  assert.equal(headline(emptyNovel({ title: 'Bare' }, NOW)), '"Bare" [draft] · no chapters with text yet');
});

test('a novel is searched by every word of the query, in any order and either case', () => {
  const novel = sample();
  const [first] = novel.chapters;
  const hits = searchNovel(novel, 'RAIN');
  assert.deepEqual(hits.map(({ chapter, paragraph }) => [chapter.title, paragraph]), [['Chapter 1', 1], ['Chapter 3', 1]]);
  assert.equal(formatHit(hits[0], 1, 'rain'), `- chapter 1 ${first.id} "Chapter 1" ¶1: The rain began at dusk.`);
  assert.equal(searchNovel(novel, 'waited DOOR').length, 1);
  assert.equal(searchNovel(novel, 'rain', 1).length, 1);
  assert.deepEqual(searchNovel(novel, 'rain nowhere'), []);
  assert.deepEqual(searchNovel(novel, '   '), []);
  const long = { chapter: first, paragraph: 1, text: `${'x'.repeat(100)}needle${'y'.repeat(200)}` };
  // Eighty characters before the word and 160 from where it starts.
  assert.equal(formatHit(long, 2, 'NEEDLE'), `- chapter 2 ${first.id} "Chapter 1" ¶1: …${'x'.repeat(80)}needle${'y'.repeat(154)}…`);
  assert.equal(formatHit({ ...long, text: `${'x'.repeat(100)}needle` }, 2, 'needle'), `- chapter 2 ${first.id} "Chapter 1" ¶1: …${'x'.repeat(80)}needle`);
});

/* ---------------- EPUB ---------------- */

test('entities and the blocks of a page', () => {
  assert.equal(decodeEntities('&amp; &lt; &gt; &quot; &nbsp; &ndash; &eacute; &Egrave; &eth; &szlig; &Dagger; &dagger; &#65; &#x0E01; &#x1F600; &#0; &#xD800; &unknown;'), '& < > " \u00a0 – é È ð ß ‡ † A ก 😀 \ufffd \ufffd &unknown;');
  assert.deepEqual(
    xhtmlBlocks('<p>a <em>b</em></p><h3 class="x">T &amp; U</h3><!-- c --><script>var x = 1;</script><ul><li>one</li><li>two</li></ul>'),
    [{ level: 0, text: 'a b' }, { level: 3, text: 'T & U' }, { level: 0, text: 'one' }, { level: 0, text: 'two' }],
  );
});

test('an EPUB is unpacked: its title, its author and its chapters in the order of the book', async () => {
  const book = await readEpub(new Uint8Array(zip(HARBOUR)));
  assert.deepEqual(book, { title: 'Harbour Lights', author: 'Mara Ellison', chapters: HARBOUR_CHAPTERS, warnings: [] });
});

test('the names of an EPUB 2 table of contents stand in for a page without a title of its own', async () => {
  const files = HARBOUR.filter((f) => f.name !== 'OEBPS/nav.xhtml').map((f) => f.name === 'OEBPS/content.opf'
    ? { ...f, data: packageDocument().replace(/<spine>/, '<spine toc="ncx">').replace(/^\s*<item id="nav"[^\n]*\n/m, '') }
    : f);
  files.push({ name: 'OEBPS/toc.ncx', data: NCX, deflate: true });
  const book = await readEpub(new Uint8Array(zip(files)));
  assert.deepEqual(book.chapters, HARBOUR_CHAPTERS);
  assert.deepEqual(book.warnings, []);
});

test('a Thai e-book names its preface in Thai; a page nothing names takes the name of its file', async () => {
  const files = [
    { name: 'META-INF/container.xml', data: container },
    { name: 'OEBPS/content.opf', data: packageDocument('<itemref idref="a"/><itemref idref="b"/>').replace(/<dc:title>[^<]*<\/dc:title>/, '<dc:title>สองฟ้า</dc:title>'), deflate: true },
    { name: 'OEBPS/Text/a.xhtml', data: page('<p>บทนำสั้น ๆ</p><h2>ตอนที่ 1</h2><p>เนื้อเรื่องหนึ่ง</p><h2>ตอนที่ 2</h2><p>เนื้อเรื่องสอง</p>') },
    { name: 'OEBPS/Text/b.xhtml', data: page('<p>เนื้อเรื่องสาม</p>'), deflate: true },
  ];
  const book = await readEpub(new Uint8Array(zip(files)));
  assert.deepEqual(book, { title: 'สองฟ้า', author: 'Mara Ellison', warnings: [], chapters: [
    { title: 'คำนำ', body: ['บทนำสั้น ๆ'] },
    { title: 'ตอนที่ 1', body: ['เนื้อเรื่องหนึ่ง'] },
    { title: 'ตอนที่ 2', body: ['เนื้อเรื่องสอง'] },
    { title: 'b', body: ['เนื้อเรื่องสาม'] },
  ] });
});

test('what is wrong in an EPUB is said, and the rest is still read', async () => {
  assert.deepEqual(await readEpub(new Uint8Array([1, 2, 3, 4])), { title: '', author: '', chapters: [], warnings: ['this is not an EPUB: the end of the ZIP archive was not found'] });
  assert.deepEqual(await readEpub(new Uint8Array(zip([{ name: 'readme.txt', data: 'not a book' }]))), { title: '', author: '', chapters: [], warnings: ['this is not an EPUB: no package document (.opf) was found'] });
  // A page of the reading order that is not in the archive.
  const gone = packageDocument('<itemref idref="cover"/><itemref idref="gone"/><itemref idref="c1"/>', '\n    <item id="gone" href="Text/gone.xhtml" media-type="application/xhtml+xml"/>');
  const missing = await readEpub(new Uint8Array(zip(HARBOUR.map((f) => (f.name === 'OEBPS/content.opf' ? { ...f, data: gone } : f)))));
  assert.deepEqual(missing.warnings, ['the page Text/gone.xhtml is missing']);
  assert.deepEqual(missing.chapters.map((c) => c.title), ['Chapter One: The Ferry']);
  // A page packed in a way the runtime cannot undo.
  const odd = await readEpub(new Uint8Array(zip(HARBOUR.map((f) => (f.name === 'OEBPS/Text/two.xhtml' ? { ...f, method: 12 } : f)))));
  assert.deepEqual(odd.warnings, ['"OEBPS/Text/two.xhtml" is compressed with method 12, which is not supported', 'the page Text/two.xhtml is missing']);
  assert.deepEqual(odd.chapters.map((c) => c.title), ['Chapter One: The Ferry', 'Welcome']);
});

test('without a reading order the pages are taken as the archive stores them', async () => {
  const files = HARBOUR.map((f) => (f.name === 'OEBPS/content.opf' ? { ...f, data: packageDocument('') } : f));
  const book = await readEpub(new Uint8Array(zip(files)));
  assert.deepEqual(book.warnings, []);
  assert.deepEqual(book.chapters, HARBOUR_CHAPTERS);
});
