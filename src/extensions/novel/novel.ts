/** Novel Maker model: a novel file (.pigry/novels/<owner>/<name>.novel.json) holds a title, an author, a synopsis, genres, a
 * status and ordered chapters. A chapter keeps its text as paragraphs — one per line in the file, so a Git diff shows the
 * paragraphs that changed. Pure — node tests import it. */

export const NOVELS_DIR = '.pigry/novels/';
export const NOVEL_EXT = '.novel.json';

export const STATUSES = [
  { id: 'draft', label: 'Draft' },
  { id: 'ongoing', label: 'Ongoing' },
  { id: 'completed', label: 'Completed' },
  { id: 'hiatus', label: 'On hold' },
] as const;
export type NovelStatus = (typeof STATUSES)[number]['id'];
export const isStatus = (v: unknown): v is NovelStatus => STATUSES.some((s) => s.id === v);
export const statusLabel = (id: NovelStatus): string => STATUSES.find((s) => s.id === id)?.label ?? String(id);

/** The cloth of the book: a cover without a picture is drawn from its colour and its band. */
export const COVERS = [
  { id: 'ink', label: 'Ink', cloth: '#2c3550', band: '#d9b45b' },
  { id: 'wine', label: 'Wine', cloth: '#6b1f35', band: '#e8c7a0' },
  { id: 'moss', label: 'Moss', cloth: '#3d5a3a', band: '#dfe3c0' },
  { id: 'plum', label: 'Plum', cloth: '#4c2a5e', band: '#e3c2d8' },
  { id: 'clay', label: 'Clay', cloth: '#a4472c', band: '#f0dcc8' },
  { id: 'sea', label: 'Sea', cloth: '#1f5561', band: '#bfe0e3' },
  { id: 'ochre', label: 'Ochre', cloth: '#b07a1f', band: '#fff0c7' },
  { id: 'rose', label: 'Rose', cloth: '#a84a63', band: '#f6dbe1' },
  { id: 'slate', label: 'Slate', cloth: '#46505a', band: '#cdd6dc' },
  { id: 'night', label: 'Night', cloth: '#1b1d26', band: '#9fb0c7' },
  { id: 'pine', label: 'Pine', cloth: '#22473f', band: '#cfe3d6' },
  { id: 'mulberry', label: 'Mulberry', cloth: '#7a2d4e', band: '#f1d3c4' },
] as const;
export type CoverColor = (typeof COVERS)[number]['id'];
export const isCover = (v: unknown): v is CoverColor => COVERS.some((c) => c.id === v);
export const coverOf = (id: CoverColor): (typeof COVERS)[number] => COVERS.find((c) => c.id === id) ?? COVERS[0];

/** draft: still being written; final: ready to read. */
export const CHAPTER_STATES = ['draft', 'final'] as const;
export type ChapterState = (typeof CHAPTER_STATES)[number];
export const CHAPTER_STATE_LABEL: Record<ChapterState, string> = { draft: 'Draft', final: 'Final' };

export interface Chapter {
  id: string;
  title: string;
  /** Paragraphs in reading order; one that is only "***" (and the like) is a scene break. */
  body: string[];
  state: ChapterState;
  /** The author's own note for this chapter; the reader does not show it. */
  note?: string;
  updated: string;
  /** Who wrote it last: "user" or an agent's username. */
  by?: string;
}
export interface Novel {
  version: 1;
  id: string;
  title: string;
  author: string;
  synopsis: string;
  genres: string[];
  status: NovelStatus;
  color: CoverColor;
  /** A picture for the cover (data URL), when the novel has one. */
  cover?: string;
  created: string;
  updated: string;
  by?: string;
  chapters: Chapter[];
}
export interface NormalizeResult { novel: Novel; warnings: string[] }

let idCounter = 0;
export const newId = (prefix = 'n'): string => `${prefix}${Date.now().toString(36)}${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
export const nowIso = (): string => new Date().toISOString();

export function newChapter(init: Partial<Chapter> = {}, now = ''): Chapter {
  return {
    id: init.id ?? newId('c'),
    title: init.title ?? '',
    body: init.body ?? [],
    state: init.state === 'final' ? 'final' : 'draft',
    ...(init.note ? { note: init.note } : {}),
    updated: init.updated ?? now,
    ...(init.by ? { by: init.by } : {}),
  };
}
export function emptyNovel(init: Partial<Novel> = {}, now = ''): Novel {
  return {
    version: 1,
    id: init.id ?? newId('n'),
    title: init.title ?? 'Untitled',
    author: init.author ?? '',
    synopsis: init.synopsis ?? '',
    genres: init.genres ?? [],
    status: isStatus(init.status) ? init.status : 'draft',
    color: isCover(init.color) ? init.color : 'ink',
    created: init.created ?? now,
    updated: init.updated ?? now,
    chapters: init.chapters ?? [],
    ...(init.cover ? { cover: init.cover } : {}),
    ...(init.by ? { by: init.by } : {}),
  };
}
/** A novel whose chapters can be edited without touching the ones they were copied from. */
export function cloneNovel(novel: Novel): Novel {
  return { ...novel, genres: [...novel.genres], chapters: novel.chapters.map((c) => ({ ...c, body: [...c.body] })) };
}

/* ---------------- chapters ---------------- */

/** The paragraphs of a text: every line that says something, trimmed. */
export function paragraphs(text: string): string[] {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim()).filter((line) => line !== '');
}
export const chapterText = (chapter: Chapter): string => chapter.body.join('\n');
/** A paragraph made only of three or more of the same mark ("* * *", "***", "---"). */
export const isSceneBreak = (text: string): boolean => /^(?:[*_~·•≡❖✦✳※\u2013\u2014-]\s*){3,}$/.test(text);

export function chapterNumber(novel: Novel, id: string | null | undefined): number {
  return novel.chapters.findIndex((c) => c.id === id) + 1;
}
/** A chapter by id, 1-based number, exact title, or part of its title. */
export function findChapter(novel: Novel, ref: unknown): Chapter | undefined {
  if (typeof ref === 'number') return novel.chapters[ref - 1];
  const s = String(ref ?? '').trim();
  if (!s) return undefined;
  if (/^\d+$/.test(s)) return novel.chapters[Number(s) - 1];
  const lower = s.toLowerCase();
  return novel.chapters.find((c) => c.id === s)
    ?? novel.chapters.find((c) => c.title.trim().toLowerCase() === lower)
    ?? novel.chapters.find((c) => !!c.title && c.title.toLowerCase().includes(lower));
}
/** Puts a chapter at `at` (1-based; the end when left out) and returns its position. */
export function addChapter(novel: Novel, chapter: Chapter, at?: number): number {
  const position = at === undefined ? novel.chapters.length : Math.max(0, Math.min(novel.chapters.length, Math.round(at) - 1));
  novel.chapters.splice(position, 0, chapter);
  return position + 1;
}
/** Moves a chapter to `to` (1-based) and returns where it landed. */
export function moveChapter(novel: Novel, id: string, to: number): number {
  const from = novel.chapters.findIndex((c) => c.id === id);
  if (from < 0) throw new Error(`no chapter "${id}"`);
  const [chapter] = novel.chapters.splice(from, 1);
  const position = Math.max(0, Math.min(novel.chapters.length, Math.round(to) - 1));
  novel.chapters.splice(position, 0, chapter);
  return position + 1;
}
export function removeChapter(novel: Novel, id: string): Chapter | undefined {
  const at = novel.chapters.findIndex((c) => c.id === id);
  if (at < 0) return undefined;
  return novel.chapters.splice(at, 1)[0];
}

/* ---------------- words ---------------- */

interface WordPart { segment: string; isWordLike?: boolean }
interface WordSegmenter { segment(text: string): Iterable<WordPart> }
let segmenter: WordSegmenter | null | undefined;
/** The dictionary word breaker of the runtime. It knows Thai and the other scripts that do not space their words. */
function wordSegmenter(): WordSegmenter | null {
  if (segmenter !== undefined) return segmenter;
  const Segmenter = (Intl as unknown as { Segmenter?: new (locale: string, options: { granularity: string }) => WordSegmenter }).Segmenter;
  segmenter = Segmenter ? new Segmenter('th', { granularity: 'word' }) : null;
  return segmenter;
}
/** Words of one paragraph. With the dictionary breaker every word-like part counts (Thai has no spaces to split on);
 * without it, every run of characters between spaces that has a letter or digit. */
function wordsOf(text: string): number {
  const breaker = wordSegmenter();
  if (!breaker) {
    let words = 0;
    for (const token of text.split(/\s+/)) if (/[\p{L}\p{N}]/u.test(token)) words += 1;
    return words;
  }
  let words = 0;
  for (const part of breaker.segment(text)) if (part.isWordLike) words += 1;
  return words;
}
const WORD_CACHE_LIMIT = 120_000;
const wordCache = new Map<string, number>();
const paragraphWords = (text: string): number => {
  const hit = wordCache.get(text);
  if (hit !== undefined) return hit;
  if (wordCache.size >= WORD_CACHE_LIMIT) wordCache.clear();
  const words = wordsOf(text);
  wordCache.set(text, words);
  return words;
};
export const countWords = (text: string): number => paragraphs(text).reduce((sum, p) => sum + paragraphWords(p), 0);

export interface TextStats { characters: number; words: number; paragraphs: number; minutes: number }
/** Minutes of reading at about 200 words a minute (none for a text without words). */
export const minutesOf = (words: number): number => (words < 1 ? 0 : Math.max(1, Math.round(words / 200)));
export function countText(body: readonly string[]): TextStats {
  let characters = 0, words = 0, count = 0;
  for (const p of body) {
    if (isSceneBreak(p)) continue;
    characters += p.length;
    count += 1;
    words += paragraphWords(p);
  }
  return { characters, words, paragraphs: count, minutes: minutesOf(words) };
}
export interface NovelStats extends TextStats { chapters: number; drafts: number }
export const chapterStats = (chapter: Chapter): TextStats => countText(chapter.body);
export function novelStats(novel: Novel): NovelStats {
  const total: NovelStats = { characters: 0, words: 0, paragraphs: 0, minutes: 0, chapters: novel.chapters.length, drafts: 0 };
  for (const chapter of novel.chapters) {
    const s = countText(chapter.body);
    total.characters += s.characters; total.words += s.words; total.paragraphs += s.paragraphs;
    if (chapter.state === 'draft') total.drafts += 1;
  }
  total.minutes = minutesOf(total.words);
  return total;
}
export const formatCount = (n: number): string => n.toLocaleString('en-US');
/** "48.2k" for the cards of the shelf. */
export const compactCount = (n: number): string => (n < 10_000 ? formatCount(n) : `${(n / 1000).toFixed(n < 100_000 ? 1 : 0)}k`);

/* ---------------- language ---------------- */

export type Script = 'th' | 'en';
/** Thai when the text has more Thai characters than Latin letters (the rest is treated as English). */
export function scriptOf(text: string): Script {
  const thai = text.match(/[\u0E00-\u0E7F]/g)?.length ?? 0;
  const latin = text.match(/[A-Za-z]/g)?.length ?? 0;
  return thai > latin ? 'th' : 'en';
}
/** New chapters of a novel take their name from the language it is written in. */
export function novelScript(novel: Pick<Novel, 'title' | 'chapters'>): Script {
  const first = novel.chapters[0]?.body.slice(0, 20) ?? [];
  return scriptOf([novel.title, ...novel.chapters.map((c) => c.title), ...first].join(' '));
}
export const chapterName = (number: number, script: Script = 'en'): string => (script === 'th' ? `ตอนที่ ${number}` : `Chapter ${number}`);
export const prefaceName = (script: Script): string => (script === 'th' ? 'คำนำ' : 'Preface');
/** The name a new chapter gets: the next number in the novel's language. */
export const nextChapterTitle = (novel: Pick<Novel, 'title' | 'chapters'>): string => chapterName(novel.chapters.length + 1, novelScript(novel));

/* ---------------- genres ---------------- */

export const cleanGenre = (name: unknown): string => String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 30);
export function parseGenres(text: unknown): string[] {
  const raw = Array.isArray(text) ? text.map(String) : String(text ?? '').split(/[,，、;；\n]+/);
  const out: string[] = [];
  for (const item of raw) {
    const genre = cleanGenre(item);
    if (genre && !out.some((g) => g.toLowerCase() === genre.toLowerCase())) out.push(genre);
  }
  return out.slice(0, 12);
}

/* ---------------- file names ---------------- */

const hashCode = (text: string): string => {
  let h = 5381;
  for (const ch of text) h = ((h * 33) ^ (ch.codePointAt(0) ?? 0)) >>> 0;
  return h.toString(36);
};
/** The file name of a novel. A title that reads well in a file name keeps it (my-novel); one in Thai, Japanese, Arabic or
 * any other script gets a short code made from the title, so two of them never share a file. A name that is taken gets -2, -3… */
export function novelSlug(title: string, taken: Iterable<string> = []): string {
  const used = new Set(taken);
  const plain = title.normalize('NFKC').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/g, '');
  const base = /^[a-z][a-z0-9-]{2,}$/.test(plain) ? plain : `novel-${hashCode(title.trim().toLowerCase())}`;
  let slug = base, n = 2;
  while (used.has(slug)) slug = `${base}-${n++}`;
  return slug;
}
/** The title as the name of a file can keep it: what Windows, macOS and Linux refuse in a name is dropped, the rest — สองฟ้า — stays. */
export const fileStem = (title: string): string => title.normalize('NFKC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().replace(/[. ]+$/, '').slice(0, 80).trim() || 'novel';

/* ---------------- importing text ---------------- */

export type SplitMode = 'auto' | 'headings' | 'whole' | 'size';
export interface SplitOptions {
  mode?: SplitMode;
  /** About how many characters a chapter gets when the text is split by length. */
  chunkChars?: number;
  /** The text is Markdown: "# " and friends in front of a paragraph are markers, not story. */
  markdown?: boolean;
}
export interface ChapterDraft { title: string; body: string[] }
export interface SplitResult {
  title: string;
  author: string;
  synopsis: string;
  chapters: ChapterDraft[];
  /** How the text was split in the end. */
  mode: Exclude<SplitMode, 'auto'>;
}

const THAI_DIGITS = '๐๑๒๓๔๕๖๗๘๙';
const NUM = `(?:[0-9${THAI_DIGITS}]+(?:\\.[0-9${THAI_DIGITS}]+)?)`;
const ORDINAL = 'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:-(?:one|two|three|four|five|six|seven|eight|nine))?|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred';
/** What follows the number when the line is a time or an age, not a chapter: "ตอน 10 โมง". */
const NOT_A_CHAPTER = '(?!\\s*(?:โมง|นาฬิกา|นาที|วินาที|ปี|ขวบ|อายุ|ที่แล้ว|ก่อน|ก่อนหน้า|ต่อไป))';
/** The number is whole: without this, "ตอน 10 โมง" would slip past NOT_A_CHAPTER when the number backs up to "1". */
const WHOLE_NUMBER = `(?![0-9${THAI_DIGITS}])`;
const AFTER_WORD = `(?:\\s*$|\\s*[:·\\-–—~|(\\[]\\s*.*)$`;
/** "Chapter 12", "Part IV", "Episode 9", "Volume (Two)", "Chapter Twenty-Three": an English word before its number or ordinal.
 * What follows must not be a letter or a digit (a "\b" could not follow the bracket of "(Two)"). */
const NUMBERED_TITLE = `^(?:chapter|chap\\.?|ch\\.?|episode|ep\\.?|part|book|volume|act)\\s*(?:${NUM}|[ivxlc]+|\\((?:${ORDINAL})\\)|(?:${ORDINAL})(?![a-z-]))(?![a-z0-9])`;
const HEADING: RegExp[] = [
  new RegExp(`^(?:บทที่|ตอนที่)\\s*${NUM}${WHOLE_NUMBER}${NOT_A_CHAPTER}`),
  new RegExp(`^(?:บท|ตอน)\\s+${NUM}${WHOLE_NUMBER}${NOT_A_CHAPTER}`),
  new RegExp(`^(?:บทนำ|บทส่งท้าย|บทสุดท้าย|บทปิด|บทใหม่|คำนำ|คำส่งท้าย|ตอนพิเศษ|ตอนแถม|ตอนปลีกย่อย|ตอนใหม่|ตอนล่าสุด|ตอนสุดท้าย|ตอนนำ)${AFTER_WORD}`),
  new RegExp(NUMBERED_TITLE, 'i'),
  new RegExp(`^(?:prologue|epilogue|interlude|preface|foreword|afterword|introduction|intermission)\\b${AFTER_WORD}`, 'i'),
];
const MD_HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/;
/** The words in front of an author's name. "By the river stood a…" is a sentence, so a line without a colon only counts
 * when a short name follows it that does not start like a sentence (see authorName). */
const AUTHOR = /^(?:by|author|written\s+by|ผู้แต่ง|เขียนโดย|แต่งโดย|ผู้เขียน|โดย)\s*[:：]?\s*(.*)$/i;
const NOT_A_NAME = /^(?:(?:the|a|an|that|this|then|now|it|its|his|her|their|my|our|all|some|each|every|what|which|who|whom|whose|where|when|why|how)\b|ที่|ซึ่ง|การ|ความ|ทั้ง|ไม่|ว่า|ตาม|จาก|เพื่อ|เพราะ|อย่าง|แบบ|เป็น|คือ|มี)/;
/** One to four capitalised words: a name written in Latin letters. */
const NAME = /^[A-Z][a-z'’.\-]*(?:\s+[A-Z][a-z'’.\-]*){0,3}$/;
const TITLE = /^(?:(?:title|name|เรื่อง)\s*[:：]|(?:ชื่อเรื่อง|ชื่อนิยาย)\s*[:：]?)\s*(.*)$/i;
const SYNOPSIS = /^(?:synopsis|summary|blurb|description|เรื่องย่อ|สรุปเรื่อง)\s*[:：]\s*(.*)$/i;
const oneLine = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max);
/** "*by Ada Lake*" → "by Ada Lake": the emphasis of Markdown is not part of a name. */
const unemphasize = (line: string): string => line.replace(/^[*_]{1,3}\s*(.*?)\s*[*_]{1,3}$/, '$1');
/** The author a line names, or ''. After a colon anything is the name; without one "by Ada Lake" is an author, while
 * "By dawn the streets were empty" and "โดย ที่เธอ…" are sentences that happen to start with the same word. */
function authorName(line: string): string {
  const match = AUTHOR.exec(unemphasize(line));
  if (!match) return '';
  const value = oneLine(match[1], 100);
  if (!value) return '';
  if (match[0].includes(':') || match[0].includes('：')) return value;
  if (NOT_A_NAME.test(value)) return '';
  const words = value.split(/\s+/);
  return /^[\u0E00-\u0E7F]/.test(value) ? (words.length <= 6 ? value : '') : (NAME.test(value) ? value : '');
}

/** The word after an English title ("Chapter 3 explains…" → "explains"). */
const WORD_AFTER_TITLE = new RegExp(`${NUMBERED_TITLE}\\s*(\\S+)`, 'i');
/** A line that goes on in a lower-case verb is a sentence about a chapter ("Chapter 3 explains…"), not its title. The title
 * is found without regard to case; the verb is read with it. */
const LOWER_CASE_VERB = /^(?:is|was|and|begins|starts|opens|ends|shows|describes|discusses|covers|explores|explains|introduces|presents)\b/;
/** Chapter headings are short; a longer line that happens to start with "ตอน" is a sentence. */
const HEADING_MAX = 160;
/** The line, without its Markdown marker, when it opens a chapter; otherwise null. */
function headingTitle(line: string): string | null {
  if (line.length > HEADING_MAX) return null;
  const md = MD_HEADING.exec(line);
  if (md) return oneLine(md[1], 200) || null;
  const after = WORD_AFTER_TITLE.exec(line);
  if (after && LOWER_CASE_VERB.test(after[1])) return null;
  return HEADING.some((pattern) => pattern.test(line)) ? oneLine(line, 200) : null;
}

interface Front { title: string; author: string; synopsis: string; used: number }
/** What stands in front of the story, and the index of the first line after it. With chapter titles in the text (`lenient`)
 * the short lines before the first one are the title, the author and the synopsis, as most saved novels keep them there.
 * Otherwise the lines up to the last labelled one ("by …", "ผู้แต่ง …", "Synopsis: …", a Markdown title) are taken, so a
 * story that simply starts is left whole. */
function frontMatter(lines: string[], lenient: boolean, stopAt: number): Front {
  const none: Front = { title: '', author: '', synopsis: '', used: 0 };
  let start = 0;
  while (start < lines.length && lines[start] === '') start += 1;
  const head: Array<{ at: number; text: string }> = [];
  let end = start, gap = 0;
  for (; end < Math.min(lines.length, stopAt, start + 14) && head.length < 6; end++) {
    if (lines[end] === '') { if (gap++ >= 1) break; continue; }
    if (lines[end].length > 200) break;
    gap = 0;
    head.push({ at: end, text: lines[end] });
  }
  if (!head.length) return none;
  const labelled = (text: string, i: number): boolean => !!authorName(text)
    || !!TITLE.exec(text)?.[1].trim() || !!SYNOPSIS.exec(unemphasize(text))?.[1].trim() || (i === 0 && MD_HEADING.test(text));
  const last = head.reduce((found, { text }, i) => (labelled(text, i) ? i : found), -1);
  if (!lenient && last < 0) return none;
  const front: Front = { title: '', author: '', synopsis: '', used: 0 };
  head.slice(0, lenient ? head.length : last + 1).forEach(({ text }, i) => {
    const mdTitle = i === 0 ? MD_HEADING.exec(text)?.[1].trim() ?? '' : '';
    const author = authorName(text);
    const title = TITLE.exec(text)?.[1].trim() ?? '';
    const synopsis = SYNOPSIS.exec(unemphasize(text))?.[1].trim() ?? '';
    if (!front.author && author) front.author = author;
    else if (!front.title && title) front.title = oneLine(title, 200);
    else if (!front.synopsis && synopsis) front.synopsis = oneLine(synopsis, 500);
    else if (!front.title && mdTitle) front.title = oneLine(mdTitle, 200);
    else if (!front.title) front.title = oneLine(text, 200);
    else front.synopsis = [front.synopsis, text].filter(Boolean).join('\n').slice(0, 600);
  });
  front.used = lenient ? end : head[last].at + 1;
  return front;
}

/** Chapters of about `target` characters, cut at paragraph ends. */
function chunk(paragraphs: string[], target: number, script: Script): ChapterDraft[] {
  const out: ChapterDraft[] = [];
  let current: string[] = [], size = 0;
  const close = () => { if (current.length) out.push({ title: chapterName(out.length + 1, script), body: current }); };
  for (const p of paragraphs) {
    if (current.length && size + p.length > target) { close(); current = []; size = 0; }
    current.push(p);
    size += p.length + 1;
  }
  close();
  return out;
}

/** Turns a saved novel (a .txt or .md file, pasted text) into chapters. Auto finds the chapter headings ("ตอนที่ 1",
 * "บทที่ ๑๒", "Chapter 12", "Epilogue", Markdown titles); a text without them is one chapter when short and cut by length
 * when long. What stands in front of chapter one becomes the title, the author and the synopsis. */
export function splitNovelText(text: string, opts: SplitOptions = {}): SplitResult {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim());
  const script = scriptOf(lines.filter(Boolean).slice(0, 40).join(' '));
  const titles = lines.map(headingTitle);
  const heads = lines.flatMap((_, i) => (titles[i] === null ? [] : [i]));
  const long = text.length > 12_000;
  let mode: Exclude<SplitMode, 'auto'>;
  if (opts.mode === 'headings' || opts.mode === 'whole' || opts.mode === 'size') mode = opts.mode;
  else mode = heads.length >= 2 ? 'headings' : long ? 'size' : 'whole';
  if (mode === 'headings' && heads.length === 0) mode = long ? 'size' : 'whole';

  // "# The Book" on the first line, with chapter titles of their own below it, names the book.
  const first = lines.findIndex((l) => l !== '');
  const bookLine = heads.length >= 2 && heads[0] === first && /^#\s/.test(lines[first]) ? first : -1;
  const start = bookLine >= 0 ? bookLine + 1 : 0;
  const beforeChapter = mode === 'headings' ? (heads.find((at) => at >= start) ?? lines.length) - start : Infinity;
  const front = frontMatter(lines.slice(start), mode === 'headings', beforeChapter);
  front.used += start;
  const result: SplitResult = {
    title: bookLine >= 0 ? titles[bookLine] ?? '' : front.title,
    author: front.author,
    synopsis: [bookLine >= 0 ? front.title : '', front.synopsis].filter(Boolean).join('\n'),
    chapters: [],
    mode,
  };
  const body = (from: number, to: number): string[] => lines.slice(from, to)
    .filter((l) => l !== '')
    .map((l) => (opts.markdown ? l.replace(MD_HEADING, '$1').trim() : l));

  if (mode === 'headings') {
    const starts = heads.filter((at) => at >= front.used);
    const preface = body(front.used, starts[0] ?? lines.length);
    if (preface.length) result.chapters.push({ title: prefaceName(script), body: preface });
    starts.forEach((at, i) => {
      const chapterBody = body(at + 1, starts[i + 1] ?? lines.length);
      // A heading with nothing under it names a part: it is not a chapter.
      if (chapterBody.length) result.chapters.push({ title: titles[at] ?? '', body: chapterBody });
    });
    return result;
  }

  // A chapter title right after the front matter names the one chapter of a short text; a few short lines in between
  // ("แนว: โรแมนติก") are the rest of the header.
  const inBetween = (from: number, to: number): string[] => lines.slice(from, to).filter((l) => l !== '');
  const lead = mode === 'whole' ? heads.find((at) => { const mid = inBetween(front.used, at); return at >= front.used && mid.length <= 3 && mid.every((l) => l.length <= 100); }) : undefined;
  const rest = body(lead === undefined ? front.used : lead + 1, lines.length);
  const header = lead === undefined ? [] : inBetween(front.used, lead);
  if (header.length) result.synopsis = [result.synopsis, header.join('\n')].filter(Boolean).join('\n').slice(0, 600);
  if (mode === 'whole' || rest.join('\n').length <= (opts.chunkChars ?? 6000) * 1.5) {
    result.mode = 'whole';
    if (rest.length) result.chapters = [{ title: (lead === undefined ? '' : titles[lead]) || chapterName(1, script), body: rest }];
  } else result.chapters = chunk(rest, opts.chunkChars ?? 6000, script);
  return result;
}

/** A novel built from imported chapters; they count as final, since a saved story is there to be read. */
export function novelFromChapters(source: { title: string; author: string; synopsis: string; chapters: ChapterDraft[] }, init: Partial<Novel> = {}, now = ''): Novel {
  const novel = emptyNovel({ ...init, title: init.title || source.title, author: init.author ?? source.author, synopsis: init.synopsis ?? source.synopsis }, now);
  novel.chapters = source.chapters.map((c) => newChapter({ title: c.title, body: c.body, state: 'final' }, now));
  return novel;
}

/* ---------------- files ---------------- */

const str = (v: unknown, max = 100_000): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').slice(0, max);
const object = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {});
/** Paragraphs as a chapter file keeps them; a chapter written as one text is cut into paragraphs. */
function normBody(raw: unknown): string[] {
  if (typeof raw === 'string') return paragraphs(raw);
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (typeof item === 'string') return paragraphs(item);
    const text = object(item).text;
    return typeof text === 'string' ? paragraphs(text) : [];
  });
}
function normChapter(raw: unknown, warnings: string[], i: number, now: string): Chapter | null {
  if (!raw || typeof raw !== 'object') { warnings.push(`chapter ${i + 1} was not an object and was dropped`); return null; }
  const r = raw as Record<string, unknown>;
  return newChapter({
    id: typeof r.id === 'string' && r.id ? r.id : undefined,
    title: str(r.title ?? r.name, 300),
    body: normBody(r.body ?? r.text ?? r.paragraphs),
    state: r.state === 'final' || r.status === 'final' || r.final === true || r.done === true ? 'final' : 'draft',
    note: str(r.note ?? r.notes, 5000),
    updated: str(r.updated, 40) || now,
    by: typeof r.by === 'string' && r.by ? r.by : undefined,
  }, now);
}
/** Reads a novel file, repairing what is off and saying so in `warnings` (it comes from disk, so nothing in it is trusted). */
export function normalizeNovel(raw: unknown, fallbackTitle = 'Untitled', now = ''): NormalizeResult {
  const warnings: string[] = [];
  if (!raw || typeof raw !== 'object') return { novel: emptyNovel({ title: fallbackTitle }, now), warnings: ['the file was not a novel; started an empty one'] };
  const list = Array.isArray(raw) ? raw : undefined;
  const r = list ? {} : raw as Record<string, unknown>;
  if (r.status !== undefined && !isStatus(r.status)) warnings.push(`unknown status "${String(r.status)}"`);
  if (r.color !== undefined && !isCover(r.color)) warnings.push(`unknown cover colour "${String(r.color)}"`);
  const novel = emptyNovel({
    id: typeof r.id === 'string' && r.id ? r.id : undefined,
    title: str(r.title ?? r.name, 300).trim() || fallbackTitle,
    author: str(r.author, 100),
    synopsis: str(r.synopsis ?? r.description, 5000),
    genres: parseGenres(r.genres ?? r.tags ?? []),
    status: isStatus(r.status) ? r.status : 'draft',
    color: isCover(r.color) ? r.color : 'ink',
    cover: typeof r.cover === 'string' && /^(?:data:image\/|pigry-asset:)/.test(r.cover) ? r.cover : undefined,
    created: str(r.created, 40) || now,
    updated: str(r.updated, 40) || now,
    by: typeof r.by === 'string' && r.by ? r.by : undefined,
  }, now);
  // Chapters sit in `chapters`, or inside parts / volumes / sections that each hold their own.
  const group = [r.parts, r.volumes, r.sections].find(Array.isArray) as unknown[] | undefined;
  const items: unknown[] = list ?? (Array.isArray(r.chapters) ? r.chapters : (group ?? []).flatMap((part) => {
    const own = object(part).chapters;
    return Array.isArray(own) ? own : [part];
  }));
  const seen = new Set<string>();
  items.forEach((item, i) => {
    const chapter = normChapter(item, warnings, i, now);
    if (!chapter) return;
    if (seen.has(chapter.id)) { warnings.push(`chapter ${i + 1} had a duplicate id`); chapter.id = newId('c'); }
    seen.add(chapter.id);
    novel.chapters.push(chapter);
  });
  return { novel, warnings };
}
export function parseNovelJson(text: string, fallbackTitle?: string): NormalizeResult {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { novel: emptyNovel({ title: fallbackTitle }), warnings: ['the file was not valid JSON; started an empty novel'] }; }
  return normalizeNovel(raw, fallbackTitle);
}
export const serializeNovel = (novel: Novel): string => JSON.stringify(novel);

/* ---------------- text out ---------------- */

const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const drafts = (novel: Novel): Chapter[] => novel.chapters.filter((c) => c.title.trim() || c.body.length);
const HEAD = `<!doctype html>
<html lang="__LANG__">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__TITLE__</title>
<style>
body { margin: 0; padding: 48px 20px 96px; background: #fffdf9; color: #23201c; font: 18px/1.75 Georgia, 'Noto Serif Thai', serif; }
main { max-width: 640px; margin: 0 auto; }
h1 { font-size: 2.2em; line-height: 1.2; margin: 0 0 .2em; }
.author { color: #8a8378; margin: 0 0 2.4em; }
.synopsis { color: #5c564e; margin: 0 0 3em; white-space: pre-line; }
h2 { font-size: 1.4em; margin: 2.6em 0 1em; page-break-before: always; page-break-after: avoid; }
p { margin: 0 0 1em; text-indent: 1.5em; }
p.first, h2 + p { text-indent: 0; }
hr.scene { border: 0; text-align: center; margin: 2em 0; }
hr.scene::after { content: '\\2746   \\2746   \\2746'; letter-spacing: .6em; color: #b3aa9c; }
</style>
</head>
<body>
<main>
<h1>__TITLE__</h1>
__AUTHOR____SYNOPSIS____CHAPTERS__</main>
</body>
</html>
`;
/** Puts the values in place of their __NAME__ markers, as they are (a title with "$&" in it stays itself). */
const fill = (template: string, values: Record<string, string>): string => Object.entries(values).reduce((out, [name, value]) => out.split(`__${name}__`).join(value), template);

/** The novel as plain text: the title, the author, the synopsis, then every chapter under its title. */
export function novelToText(novel: Novel): string {
  const out: string[] = [];
  const head = [novel.title.trim(), novel.author.trim() ? `by ${novel.author.trim()}` : '', novel.synopsis.trim()].filter(Boolean);
  if (head.length) out.push(head.join('\n\n'));
  for (const chapter of drafts(novel)) out.push([chapter.title.trim(), chapter.body.join('\n\n')].filter(Boolean).join('\n\n'));
  return `${out.join('\n\n\n')}\n`;
}
export function novelToMarkdown(novel: Novel): string {
  const out: string[] = [`# ${novel.title.trim()}`];
  if (novel.author.trim()) out.push(`*by ${novel.author.trim()}*`);
  if (novel.synopsis.trim()) out.push(novel.synopsis.trim().split('\n').map((l) => `> ${l}`).join('\n'));
  for (const chapter of drafts(novel)) out.push([`## ${chapter.title.trim()}`, chapter.body.join('\n\n')].filter(Boolean).join('\n\n'));
  return `${out.join('\n\n')}\n`;
}
/** The novel as one web page that reads like a book (open it in a browser and print it for a PDF). */
export function novelToHtml(novel: Novel): string {
  const chapters = drafts(novel).map((chapter) => {
    const paragraphsHtml = chapter.body.map((p, i) => (isSceneBreak(p) ? '<hr class="scene">' : `<p${i === 0 || isSceneBreak(chapter.body[i - 1]) ? ' class="first"' : ''}>${escapeHtml(p)}</p>`));
    return `<section>\n${chapter.title.trim() ? `<h2>${escapeHtml(chapter.title.trim())}</h2>\n` : ''}${paragraphsHtml.join('\n')}\n</section>`;
  });
  const first = novel.chapters[0]?.body.slice(0, 10).join(' ') ?? '';
  return fill(HEAD, {
    LANG: scriptOf(`${novel.title} ${novel.synopsis} ${first}`),
    TITLE: escapeHtml(novel.title.trim()),
    AUTHOR: novel.author.trim() ? `<p class="author">by ${escapeHtml(novel.author.trim())}</p>\n` : '',
    SYNOPSIS: novel.synopsis.trim() ? `<p class="synopsis">${escapeHtml(novel.synopsis.trim())}</p>\n` : '',
    CHAPTERS: chapters.join('\n'),
  });
}

/* ---------------- reading position ---------------- */

/** Where the reader is: the chapter and the first paragraph in view (1-based). */
export interface ReadPosition { chapter: string; paragraph: number }
/** How much of the novel lies before a reading position, 0–100. */
export function readPercent(novel: Novel, position: ReadPosition | null | undefined): number {
  const total = novel.chapters.reduce((sum, c) => sum + c.body.length, 0);
  if (!total || !position) return 0;
  let before = 0;
  for (const chapter of novel.chapters) {
    if (chapter.id === position.chapter) return Math.min(100, Math.round(((before + Math.min(chapter.body.length, Math.max(0, position.paragraph - 1))) / total) * 100));
    before += chapter.body.length;
  }
  return 0;
}
