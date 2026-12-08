/** Reads an EPUB e-book without a library: the pages are found through the ZIP's own directory and inflated with the runtime's
 * DecompressionStream; container.xml and the package document (.opf) give the title, the author and the order of the pages,
 * and the text of the pages becomes the chapters. Pure — node tests import it. */
import { chapterName, prefaceName, scriptOf, type ChapterDraft, type Script } from './novel.ts';

export interface EpubBook { title: string; author: string; chapters: ChapterDraft[]; warnings: string[] }

/* ---------------- ZIP ---------------- */

interface ZipEntry { name: string; method: number; start: number; end: number }

/** Where the ZIP's end record is (it is followed by the archive comment, so it is searched for from the end). */
function endRecord(bytes: Uint8Array): number {
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65_535); at -= 1) {
    if (bytes[at] === 0x50 && bytes[at + 1] === 0x4b && bytes[at + 2] === 0x05 && bytes[at + 3] === 0x06) return at;
  }
  return -1;
}

/** Every file in the archive: its name, how it is compressed and where its bytes are. */
function zipEntries(bytes: Uint8Array<ArrayBuffer>): ZipEntry[] {
  const end = endRecord(bytes);
  if (end < 0) throw new Error('this is not an EPUB: the end of the ZIP archive was not found');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  if (at === 0xffffffff) throw new Error('this EPUB is larger than 4 GB (ZIP64) and cannot be read');
  const utf8 = new TextDecoder('utf-8');
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count && view.getUint32(at, true) === 0x02014b50; i += 1) {
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const size = view.getUint32(at + 20, true);
    // The local header carries the lengths of its own name and extra fields, which can differ from the central record's.
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    entries.push({ name: utf8.decode(bytes.subarray(at + 46, at + 46 + nameLength)), method: view.getUint16(at + 10, true), start, end: start + size });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

type Inflater = new (format: string) => TransformStream<Uint8Array, Uint8Array>;
/** The bytes of a file in the archive. Stored files are returned as they are; deflated ones are inflated by the runtime. */
async function entryBytes(bytes: Uint8Array<ArrayBuffer>, entry: ZipEntry): Promise<Uint8Array<ArrayBuffer>> {
  const data = bytes.subarray(entry.start, entry.end);
  if (entry.method === 0) return data;
  if (entry.method !== 8) throw new Error(`"${entry.name}" is compressed with method ${entry.method}, which is not supported`);
  const Inflate = (globalThis as unknown as { DecompressionStream?: Inflater }).DecompressionStream;
  if (!Inflate) throw new Error('this runtime cannot inflate the pages of an EPUB (no DecompressionStream)');
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new Inflate('deflate-raw'))).arrayBuffer());
}

/* ---------------- XML and XHTML as text ---------------- */

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c', zwj: '\u200d', shy: '\u00ad',
  ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', laquo: '\u00ab', raquo: '\u00bb', hellip: '\u2026', bull: '\u2022',
  middot: '\u00b7', copy: '\u00a9', reg: '\u00ae', trade: '\u2122', deg: '\u00b0', times: '\u00d7', divide: '\u00f7', iexcl: '\u00a1', iquest: '\u00bf', sbquo: '\u201a', bdquo: '\u201e',
  dagger: '\u2020', Dagger: '\u2021', permil: '\u2030', prime: '\u2032', Prime: '\u2033', lsaquo: '\u2039', rsaquo: '\u203a', euro: '\u20ac', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2', szlig: '\u00df',
  sect: '\u00a7', para: '\u00b6', micro: '\u00b5', ordf: '\u00aa', ordm: '\u00ba', not: '\u00ac', plusmn: '\u00b1', frac12: '\u00bd', frac14: '\u00bc', frac34: '\u00be', sup1: '\u00b9', sup2: '\u00b2', sup3: '\u00b3',
};
// The letters of Latin-1 with an accent, as HTML names them, in the order of their code points: &Agrave; … &THORN; (U+00C0 …)
// and &agrave; … &yuml; (U+00E0 …), each without the sign in the middle of its range (× and ÷, which have their own names).
// The names keep their case: &Egrave; is È and &egrave; is è.
const ACCENTED: Record<string, string> = {};
const LATIN1_UPPER = ['Agrave', 'Aacute', 'Acirc', 'Atilde', 'Auml', 'Aring', 'AElig', 'Ccedil', 'Egrave', 'Eacute', 'Ecirc', 'Euml', 'Igrave', 'Iacute', 'Icirc', 'Iuml', 'ETH', 'Ntilde', 'Ograve', 'Oacute', 'Ocirc', 'Otilde', 'Ouml', 'Oslash', 'Ugrave', 'Uacute', 'Ucirc', 'Uuml', 'Yacute', 'THORN'];
const LATIN1_LOWER = ['agrave', 'aacute', 'acirc', 'atilde', 'auml', 'aring', 'aelig', 'ccedil', 'egrave', 'eacute', 'ecirc', 'euml', 'igrave', 'iacute', 'icirc', 'iuml', 'eth', 'ntilde', 'ograve', 'oacute', 'ocirc', 'otilde', 'ouml', 'oslash', 'ugrave', 'uacute', 'ucirc', 'uuml', 'yacute', 'thorn', 'yuml'];
const latin1 = (base: number, i: number): string => String.fromCharCode(base + i + (i >= 23 ? 1 : 0));
LATIN1_UPPER.forEach((name, i) => { ACCENTED[name] = latin1(0xc0, i); });
LATIN1_LOWER.forEach((name, i) => { ACCENTED[name] = latin1(0xe0, i); });
const codePoint = (value: number): string => (value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : '\ufffd');
export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => codePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec: string) => codePoint(parseInt(dec, 10)))
    // The name as written first (&Dagger; is ‡, &dagger; is †); &AMP; and the other capitalised spellings of the basic names follow.
    .replace(/&([a-z][a-z0-9]*);/gi, (whole: string, name: string) => ACCENTED[name] ?? NAMED[name] ?? NAMED[name.toLowerCase()] ?? whole);
}

/** A link inside the package ("Text/ch1.xhtml#p2", "../OPS/x.html") → the name of the file in the archive. */
function resolve(base: string, href: string): string {
  let path = href.split('#')[0].split('?')[0];
  try { path = decodeURIComponent(path); } catch { /* a stray "%" — keep the name as it is */ }
  const out: string[] = [];
  for (const part of `${base}${path}`.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}
const attr = (tag: string, name: string): string => {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag);
  return match ? decodeEntities(match[1] ?? match[2] ?? '') : '';
};
const stripTags = (text: string): string => decodeEntities(text.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
/** The text of `<dc:title>…</dc:title>` and the like, whatever prefix the namespace has. */
const field = (xml: string, name: string): string => stripTags(new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)<\\/(?:[\\w-]+:)?${name}\\s*>`, 'i').exec(xml)?.[1] ?? '');

/** The encoding a page says it is in (its mark of order, or the XML declaration), for the rare e-book that is not UTF-8. */
function decodePage(bytes: Uint8Array): string {
  let label = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) label = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) label = 'utf-16be';
  else {
    const declared = /encoding\s*=\s*["']([^"']+)["']/i.exec(new TextDecoder('utf-8').decode(bytes.subarray(0, 300)))?.[1];
    if (declared && !/^utf-?8$/i.test(declared)) label = declared;
  }
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

export interface Block { level: number; text: string }
const HEADING_MARK = '\u0001';
const HEADING_LINE = new RegExp(`^${HEADING_MARK}([1-6])\\s*(.*)$`);
/** The paragraphs of an XHTML page, with every heading marked by its level so a page can be cut at its titles. The tags are
 * removed with string tools — a damaged page loses its formatting, never its text. */
export function xhtmlBlocks(html: string): Block[] {
  const text = decodeEntities(html
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|nav|iframe|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<h([1-6])\b[^>]*>/gi, (_, level: string) => `\n\n${HEADING_MARK}${level} `)
    .replace(/<\/h[1-6]\s*>/gi, '\n\n')
    .replace(/<hr\b[^>]*>/gi, '\n\n***\n\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|blockquote|dd|dt|tr|table|section|article|aside|figure|figcaption|pre|ul|ol|dl|header|footer|address|details|summary|main)\s*>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\u00a0\u2009\u202f]+/g, ' ')
    .replace(/ *\n */g, '\n');
  const blocks: Block[] = [];
  for (const chunk of text.split(/\n\s*\n/)) {
    for (const raw of chunk.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const heading = HEADING_LINE.exec(line);
      if (heading) blocks.push({ level: Number(heading[1]), text: heading[2] });
      else blocks.push({ level: 0, text: line });
    }
  }
  return blocks;
}

/* ---------------- the book ---------------- */

/** Reads an EPUB: its title, its author and its chapters in reading order (a page is a chapter; a page with several titles
 * is cut at them). Table-of-content names are used for pages without a title of their own. */
export async function readEpub(bytes: Uint8Array<ArrayBuffer>): Promise<EpubBook> {
  let entries: ZipEntry[];
  try { entries = zipEntries(bytes); } catch (error) { return { title: '', author: '', chapters: [], warnings: [error instanceof Error ? error.message : String(error)] }; }
  const warnings: string[] = [];
  // Pages are looked up by the name the package uses, which can be written with %20 for a space.
  const byName = new Map<string, ZipEntry>();
  for (const entry of entries) {
    try { byName.set(decodeURIComponent(entry.name), entry); } catch { /* keep the name as it is */ }
    byName.set(entry.name, entry);
  }
  const read = async (name: string): Promise<string> => {
    const entry = byName.get(name);
    if (!entry) return '';
    try { return decodePage(await entryBytes(bytes, entry)); } catch (error) { warnings.push(error instanceof Error ? error.message : String(error)); return ''; }
  };

  const container = await read('META-INF/container.xml');
  const opfPath = attr(/<rootfile\b[^>]*>/i.exec(container)?.[0] ?? '', 'full-path') || entries.map((e) => e.name).find((n) => /\.opf$/i.test(n)) || '';
  const opf = opfPath ? await read(opfPath) : '';
  if (!opf) return { title: '', author: '', chapters: [], warnings: ['this is not an EPUB: no package document (.opf) was found'] };
  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

  const manifest = new Map<string, { href: string; type: string; properties: string }>();
  for (const [tag] of opf.matchAll(/<item\b[^>]*>/gi)) {
    const id = attr(tag, 'id');
    const href = attr(tag, 'href');
    if (id && href) manifest.set(id, { href, type: attr(tag, 'media-type').toLowerCase(), properties: attr(tag, 'properties').toLowerCase() });
  }
  const spine: Array<{ href: string; type: string; properties: string }> = [];
  for (const [tag] of opf.matchAll(/<itemref\b[^>]*>/gi)) {
    const item = manifest.get(attr(tag, 'idref'));
    if (item && !/^no$/i.test(attr(tag, 'linear'))) spine.push(item);
  }

  // What the table of contents calls each page: the EPUB 3 navigation page, or the EPUB 2 .ncx.
  const labels = new Map<string, string>();
  const remember = (href: string, label: string): void => { const path = resolve(opfDir, href); if (label && !labels.has(path)) labels.set(path, label); };
  const nav = [...manifest.values()].find((item) => /(^|\s)nav(\s|$)/.test(item.properties)) ?? manifest.get(attr(/<spine\b[^>]*>/i.exec(opf)?.[0] ?? '', 'toc'));
  const navHtml = nav ? await read(resolve(opfDir, nav.href)) : '';
  for (const [, a, b, label] of navHtml.matchAll(/<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) remember(a ?? b ?? '', stripTags(label));
  for (const [, label, a, b] of navHtml.matchAll(/<navLabel>\s*<text>([\s\S]*?)<\/text>\s*<\/navLabel>\s*<content\b[^>]*src\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) remember(a ?? b ?? '', stripTags(label));

  const chapters: ChapterDraft[] = [];
  // The text a page with several titles has in front of its first title (an object: the page walk fills it in).
  const intro: { preface: ChapterDraft | null } = { preface: null };
  const pages = spine.filter((item) => /html/.test(item.type) && !/(^|\s)nav(\s|$)/.test(item.properties));
  const walk = async (item: { href: string; properties: string }, first: boolean): Promise<void> => {
    const path = resolve(opfDir, item.href);
    const html = await read(path);
    if (!html) { if (warnings.length < 20) warnings.push(`the page ${item.href} is missing`); return; }
    const blocks = xhtmlBlocks(html);
    const prose = blocks.filter((b) => b.level === 0).map((b) => b.text);
    // The first page of a book is often its cover or its title page: a line or two without a title of their own.
    if (first && prose.length <= 2 && prose.join('').length < 60 && !blocks.some((b) => b.level > 0)) return;
    const heads = blocks.map((b, i) => ({ b, i })).filter(({ b }) => b.level > 0);
    const label = labels.get(path) ?? '';
    if (heads.length < 2) {
      const title = heads[0]?.b.text || label || path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '');
      if (prose.length) chapters.push({ title, body: prose });
      return;
    }
    // Several titled parts share the page: every title opens a chapter.
    const lead = blocks.slice(0, heads[0].i).filter((b) => b.level === 0).map((b) => b.text);
    if (lead.length) {
      if (chapters.length) chapters[chapters.length - 1].body.push(...lead);
      else { intro.preface = { title: '', body: lead }; chapters.push(intro.preface); }
    }
    heads.forEach(({ b, i }, k) => {
      const end = k + 1 < heads.length ? heads[k + 1].i : blocks.length;
      const body = blocks.slice(i + 1, end).filter((x) => x.level === 0).map((x) => x.text);
      if (body.length) chapters.push({ title: b.text, body });
    });
  };
  for (const [i, item] of pages.entries()) await walk(item, i === 0);
  if (!chapters.length) {
    // No reading order to go by: take the pages as they are stored.
    const stored = entries.map((e) => ({ href: e.name.slice(opfDir.length), properties: '' })).filter((item) => /\.x?html?$/i.test(item.href) && !/toc|nav/i.test(item.href));
    for (const [i, item] of stored.entries()) await walk(item, i === 0);
  }

  const script: Script = scriptOf(chapters.map((c) => c.title).join(' ').slice(0, 4000) + chapters[0]?.body.slice(0, 40).join(' ').slice(0, 4000));
  if (intro.preface) intro.preface.title = labels.get(resolve(opfDir, pages[0]?.href ?? '')) || prefaceName(script);
  chapters.forEach((c, i) => { if (!c.title.trim()) c.title = chapterName(i + 1, script); });
  return { title: field(opf, 'title'), author: field(opf, 'creator'), chapters, warnings };
}
