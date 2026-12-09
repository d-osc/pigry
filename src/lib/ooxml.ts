/** Reading Office Open XML files (.docx, .xlsx, .pptx): the ZIP package, a small XML parser, and the colour and
 * unit conversions the three formats share. Pure TypeScript — the Docs, Sheet and Slides importers use it in the
 * editor and the node tests use it directly. */

/* ---------------- ZIP ---------------- */

export interface ZipEntry { name: string; method: number; start: number; end: number; size: number }
const sig = (b: Uint8Array, at: number, v: number): boolean => at >= 0 && at + 4 <= b.length && b[at] === (v & 255) && b[at + 1] === ((v >> 8) & 255) && b[at + 2] === ((v >> 16) & 255) && b[at + 3] === ((v >> 24) & 255);

/** Every file in the archive: its name, how it is compressed, where its compressed bytes are and how long it is once
 * inflated. The sizes come from the central directory, which is right even when the local header defers them to a
 * data descriptor (bit 3 of its flags). */
export function zipEntries(bytes: Uint8Array): ZipEntry[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is followed by the archive comment, so it is searched for from the end; the record is the one
  // whose comment length reaches the end of the file (an older signature inside the comment is ignored).
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65_535); at--) if (sig(bytes, at, 0x06054b50) && at + 22 + v.getUint16(at + 20, true) === bytes.length) { end = at; break; }
  if (end < 0) for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 65_535); at--) if (sig(bytes, at, 0x06054b50)) { end = at; break; }
  if (end < 0) throw new Error('this is not an Office Open XML file (.docx, .xlsx or .pptx) — older .doc, .xls and .ppt files must be saved in the new format first');
  let count = v.getUint16(end + 10, true);
  let at = v.getUint32(end + 16, true);
  if ((count === 0xffff || at === 0xffffffff) && sig(bytes, end - 20, 0x07064b50)) {
    // ZIP64: the locator 20 bytes before the end record points at the ZIP64 end record.
    const z = Number(v.getBigUint64(end - 12, true));
    if (sig(bytes, z, 0x06064b50)) { count = Number(v.getBigUint64(z + 32, true)); at = Number(v.getBigUint64(z + 42, true)); }
  }
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count && sig(bytes, at, 0x02014b50); i++) {
    const nameLength = v.getUint16(at + 28, true), extraLength = v.getUint16(at + 30, true), commentLength = v.getUint16(at + 32, true);
    const local = v.getUint32(at + 42, true);
    let packed = v.getUint32(at + 20, true);
    let size = v.getUint32(at + 24, true);
    // ZIP64 keeps the real sizes in an extra field when they do not fit in four bytes.
    for (let x = at + 46 + nameLength, xe = x + extraLength; x + 4 <= xe;) {
      const id = v.getUint16(x, true), len = v.getUint16(x + 2, true);
      if (id === 1) {
        let p = x + 4;
        if (size === 0xffffffff && p + 8 <= x + 4 + len) { size = Number(v.getBigUint64(p, true)); p += 8; }
        if (packed === 0xffffffff && p + 8 <= x + 4 + len) packed = Number(v.getBigUint64(p, true));
        break;
      }
      x += 4 + len;
    }
    // The local header carries the lengths of its own name and extra fields, which can differ from the central record's.
    const start = sig(bytes, local, 0x04034b50) ? local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true) : at + 46 + nameLength + extraLength;
    entries.push({ name: entryName(bytes.subarray(at + 46, at + 46 + nameLength), v.getUint16(at + 8, true) & 0x800), method: v.getUint16(at + 10, true), start, end: start + packed, size });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}
function entryName(raw: Uint8Array, utf8Flag: number): string {
  let ascii = true;
  for (let i = 0; i < raw.length; i++) if (raw[i] >= 0x80) { ascii = false; break; }
  // Without the UTF-8 flag the name is in the producer's code page: keep it when it is valid UTF-8, else read it as Windows-1252.
  if (ascii || utf8Flag) return new TextDecoder('utf-8').decode(raw);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(raw); } catch { return new TextDecoder('windows-1252').decode(raw); }
}

/* ---------------- inflate (DEFLATE, RFC 1951) ---------------- */

const BAD = 'a compressed part of the file is damaged';
const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
interface Huffman { count: Uint16Array; symbol: Uint16Array }
function build(lens: Uint16Array): Huffman {
  const count = new Uint16Array(16);
  for (let i = 0; i < lens.length; i++) count[lens[i]]++;
  const offs = new Uint16Array(16);
  let left = 1;
  for (let len = 1; len < 16; len++) { left <<= 1; left -= count[len]; if (left < 0) throw new Error(BAD); offs[len + 1] = offs[len] + count[len]; }
  const symbol = new Uint16Array(lens.length);
  for (let sym = 0; sym < lens.length; sym++) if (lens[sym] !== 0) symbol[offs[lens[sym]]++] = sym;
  return { count, symbol };
}
/** The bytes of a raw DEFLATE stream (RFC 1951), a port of zlib's puff.c. It stops at the final block and ignores
 * whatever follows it, and needs nothing from the runtime (DecompressionStream is missing in old WebViews and is
 * strict about trailing bytes). `size` is the expected length when it is known. */
export function inflateRaw(src: Uint8Array, size = 0): Uint8Array {
  let out = new Uint8Array(Math.max(1024, size));
  let op = 0, ip = 0, bitbuf = 0, bitcnt = 0;
  const bits = (need: number): number => {
    while (bitcnt < need) { if (ip >= src.length) throw new Error(BAD); bitbuf |= src[ip++] << bitcnt; bitcnt += 8; }
    const value = bitbuf & ((1 << need) - 1);
    bitbuf >>>= need; bitcnt -= need;
    return value;
  };
  const ensure = (n: number): void => {
    if (op + n <= out.length) return;
    let cap = out.length * 2;
    while (cap < op + n) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(out.subarray(0, op));
    out = next;
  };
  const decode = (h: Huffman): number => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const count = h.count[len];
      if (code - count < first) return h.symbol[index + (code - first)];
      index += count; first += count; first <<= 1; code <<= 1;
    }
    return -1;
  };
  const stored = (): void => {
    bitbuf = 0; bitcnt = 0;
    if (ip + 4 > src.length) throw new Error(BAD);
    let len = src[ip] | (src[ip + 1] << 8);
    const nlen = src[ip + 2] | (src[ip + 3] << 8);
    ip += 4;
    if (len !== (~nlen & 0xffff) || ip + len > src.length) throw new Error(BAD);
    ensure(len);
    while (len--) out[op++] = src[ip++];
  };
  const dynamic = (): [Huffman, Huffman] => {
    const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
    if (nlen > 286 || ndist > 30) throw new Error(BAD);
    const lengths = new Uint16Array(320);
    for (let i = 0; i < ncode; i++) lengths[ORDER[i]] = bits(3);
    // The lengths are indexed by symbol: the nineteen code-length symbols, however many of them were transmitted.
    const code = build(lengths.subarray(0, 19));
    let index = 0;
    while (index < nlen + ndist) {
      let sym = decode(code);
      if (sym < 0) throw new Error(BAD);
      let len = 0;
      if (sym < 16) { lengths[index++] = sym; continue; }
      if (sym === 16) { if (index === 0) throw new Error(BAD); len = lengths[index - 1]; sym = 3 + bits(2); }
      else if (sym === 17) sym = 3 + bits(3);
      else sym = 11 + bits(7);
      if (index + sym > nlen + ndist) throw new Error(BAD);
      while (sym--) lengths[index++] = len;
    }
    if (lengths[256] === 0) throw new Error(BAD);
    return [build(lengths.subarray(0, nlen)), build(lengths.subarray(nlen, nlen + ndist))];
  };
  const block = (lencode: Huffman, distcode: Huffman): void => {
    for (;;) {
      let sym = decode(lencode);
      if (sym < 0) throw new Error(BAD);
      if (sym < 256) { ensure(1); out[op++] = sym; continue; }
      if (sym === 256) return;
      sym -= 257;
      if (sym >= 29) throw new Error(BAD);
      let len = LBASE[sym] + bits(LEXT[sym]);
      const d = decode(distcode);
      if (d < 0 || d >= 30) throw new Error(BAD);
      const dist = DBASE[d] + bits(DEXT[d]);
      if (dist > op) throw new Error(BAD);
      ensure(len);
      while (len--) { out[op] = out[op - dist]; op++; }
    }
  };
  const fixedL = build(Uint16Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)));
  const fixedD = build(new Uint16Array(30).fill(5));
  let last: number;
  do {
    last = bits(1);
    const type = bits(2);
    if (type === 0) stored();
    else if (type === 1) block(fixedL, fixedD);
    else if (type === 2) { const [l, d] = dynamic(); block(l, d); }
    else throw new Error(BAD);
  } while (!last);
  return out.slice(0, op);
}

/* ---------------- XML ---------------- */

/** An element: its local name (without the namespace prefix), attributes by local name (`a`) and by full name (`q`),
 * its child elements and the text directly inside it. The prefixes are dropped — the parts of an Office file use the
 * same local names whatever prefix (or none) the producer wrote. */
export class XEl {
  c: XEl[] = [];
  t = '';
  a: Record<string, string> = {};
  q: Record<string, string> = {};
  n: string;
  constructor(name: string) { this.n = name; }
}
const TOKEN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<![^>]*>|<\/[A-Za-z_][\w.:-]*\s*>|<([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>|([^<]+)/g;
const ATTR = /([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const local = (name: string): string => (name.includes(':') ? name.slice(name.indexOf(':') + 1) : name);

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009', zwnj: '\u200c', zwj: '\u200d', shy: '\u00ad',
  ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', sbquo: '\u201a', bdquo: '\u201e', laquo: '\u00ab', raquo: '\u00bb', hellip: '\u2026', bull: '\u2022',
  middot: '\u00b7', copy: '\u00a9', reg: '\u00ae', trade: '\u2122', deg: '\u00b0', times: '\u00d7', divide: '\u00f7', micro: '\u00b5', para: '\u00b6', sect: '\u00a7', plusmn: '\u00b1', minus: '\u2212',
  iexcl: '\u00a1', iquest: '\u00bf', euro: '\u20ac', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2', curren: '\u00a4', szlig: '\u00df', dagger: '\u2020', Dagger: '\u2021', permil: '\u2030', prime: '\u2032', Prime: '\u2033',
  frac14: '\u00bc', frac12: '\u00bd', frac34: '\u00be', sup1: '\u00b9', sup2: '\u00b2', sup3: '\u00b3', larr: '\u2190', rarr: '\u2192', uarr: '\u2191', darr: '\u2193', harr: '\u2194', infin: '\u221e', ne: '\u2260', le: '\u2264', ge: '\u2265',
  asymp: '\u2248', equiv: '\u2261', lowast: '\u2217', sum: '\u2211', prod: '\u220f', radic: '\u221a', part: '\u2202', int: '\u222b', there4: '\u2234', cap: '\u2229', cup: '\u222a', sub: '\u2282', sup: '\u2283', sube: '\u2286', supe: '\u2287',
  isin: '\u2208', notin: '\u2209', ang: '\u2220', perp: '\u22a5', parallel: '\u2225', ordf: '\u00aa', ordm: '\u00ba', not: '\u00ac', uml: '\u00a8',
  alpha: '\u03b1', beta: '\u03b2', gamma: '\u03b3', delta: '\u03b4', epsilon: '\u03b5', zeta: '\u03b6', eta: '\u03b7', theta: '\u03b8', iota: '\u03b9', kappa: '\u03ba', lambda: '\u03bb', mu: '\u03bc', nu: '\u03bd', xi: '\u03be',
  pi: '\u03c0', rho: '\u03c1', sigma: '\u03c3', tau: '\u03c4', upsilon: '\u03c5', phi: '\u03c6', chi: '\u03c7', psi: '\u03c8', omega: '\u03c9',
};
// The letters of Latin-1 with an accent, as HTML names them (À … Þ and à … þ), without × and ÷, which have their own names.
const UPPER = ['Agrave', 'Aacute', 'Acirc', 'Atilde', 'Auml', 'Aring', 'AElig', 'Ccedil', 'Egrave', 'Eacute', 'Ecirc', 'Euml', 'Igrave', 'Iacute', 'Icirc', 'Iuml', 'ETH', 'Ntilde', 'Ograve', 'Oacute', 'Ocirc', 'Otilde', 'Ouml', 'Oslash', 'Ugrave', 'Uacute', 'Ucirc', 'Uuml', 'Yacute', 'THORN'];
const LOWER = ['agrave', 'aacute', 'acirc', 'atilde', 'auml', 'aring', 'aelig', 'ccedil', 'egrave', 'eacute', 'ecirc', 'euml', 'igrave', 'iacute', 'icirc', 'iuml', 'eth', 'ntilde', 'ograve', 'oacute', 'ocirc', 'otilde', 'ouml', 'oslash', 'ugrave', 'uacute', 'ucirc', 'uuml', 'yacute', 'thorn', 'yuml'];
UPPER.forEach((name, i) => { ENTITIES[name] = String.fromCharCode(0xc0 + i + (i >= 14 ? 1 : 0)); });
LOWER.forEach((name, i) => { ENTITIES[name] = String.fromCharCode(0xe0 + i + (i >= 14 ? 1 : 0)); });
const codePoint = (value: number): string => (value > 0 && value <= 0x10ffff && !(value >= 0xd800 && value <= 0xdfff) ? String.fromCodePoint(value) : '\ufffd');
/** Character references → characters: XML's five, numeric ones, and the HTML names that occur in files made by other tools. */
export const xmlUnescape = (text: string): string => (text.includes('&') ? text.replace(/&(#[xX][0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
  if (body[0] !== '#') return ENTITIES[body] ?? (body === body.toUpperCase() ? ENTITIES[body.toLowerCase()] : undefined) ?? whole;
  const n = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
  return Number.isFinite(n) ? codePoint(n) : whole;
}) : text);

/** Parses an XML document into elements. Comments, processing instructions and declarations are dropped, entity
 * references are replaced, and a missing end tag closes the element at the end of the document. */
export function parseXml(src: string): XEl {
  const top = new XEl('#document');
  const stack: XEl[] = [top];
  // An XML reader normalises line ends; tabs and line breaks inside attribute values are spaces.
  const source = src.includes('\r') ? src.replace(/\r\n?/g, '\n') : src;
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(source); m; m = TOKEN.exec(source)) {
    const cur = stack[stack.length - 1];
    const whole = m[0];
    if (whole[1] === '/') {
      const name = local(whole.slice(2, -1).trim());
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].n === name) { stack.length = i; break; }
      continue;
    }
    if (m[1] !== undefined) { cur.t += m[1]; continue; }
    if (m[2] === undefined) { cur.t += xmlUnescape(m[4] ?? ''); continue; }
    const el = new XEl(local(m[2]));
    cur.c.push(el);
    if (m[3]) {
      ATTR.lastIndex = 0;
      for (let x = ATTR.exec(m[3]); x; x = ATTR.exec(m[3])) {
        const value = xmlUnescape(x[2] ?? x[3] ?? '').replace(/[\t\n\r]/g, ' ');
        el.q[x[1]] = value;
        el.a[local(x[1])] = value;
      }
    }
    if (!whole.endsWith('/>')) stack.push(el);
  }
  if (top.c.length === 1) return top.c[0];
  // Several roots (or none): hand them back under one parent so callers can search from it.
  return top.c.length ? top : new XEl('empty');
}

/** The first child with a local name. */
export const kid = (el: XEl | null | undefined, name: string): XEl | null => {
  if (!el) return null;
  for (const c of el.c) if (c.n === name) return c;
  return null;
};
/** The children with a local name. */
export const kids = (el: XEl | null | undefined, name: string): XEl[] => (el ? el.c.filter((c) => c.n === name) : []);
/** Descends by local names: path(root, 'a', 'b'). */
export function path(root: XEl | null | undefined, ...names: string[]): XEl | null {
  let el = root ?? null;
  for (const name of names) el = kid(el, name);
  return el;
}
/** Every descendant with a local name, in document order. */
export function all(root: XEl | null | undefined, name: string): XEl[] {
  const out: XEl[] = [];
  const walk = (el: XEl): void => { for (const c of el.c) { if (c.n === name) out.push(c); walk(c); } };
  if (root) walk(root);
  return out;
}
/** An attribute by its local name, or by its full name when it has a prefix ("r:id"). */
export const attr = (el: XEl | null | undefined, name: string, fallback = ''): string => {
  if (!el) return fallback;
  const value = el.a[name] ?? el.q[name];
  return value === undefined ? fallback : value;
};
/** A numeric attribute (0 when it is missing or not a number). */
export const num = (el: XEl | null | undefined, name: string, fallback = 0): number => {
  const value = Number(attr(el, name, 'x'));
  return Number.isFinite(value) ? value : fallback;
};
/** True for an attribute that is present and not "0", "false" or "off". */
export const flag = (el: XEl | null | undefined, name: string): boolean => { const v = attr(el, name); return v !== '' && v !== '0' && v !== 'false' && v !== 'off'; };
export const onOff = (el: XEl | null | undefined): boolean => !!el && attr(el, 'val', 'true') !== '0' && attr(el, 'val', 'true') !== 'false';

/* ---------------- the package ---------------- */

export interface Rel { id: string; type: string; target: string; external: boolean }
/** Where a relationship target (`"styles.xml"`, `"../media/image1.png"`, `"/word/document.xml"`) lives in the package. */
export function resolvePart(owner: string, target: string): string {
  let t = target.split('#')[0].split('?')[0];
  try { t = decodeURIComponent(t); } catch { /* a stray "%" — keep the name as it is */ }
  const out = t.startsWith('/') ? [] : owner.split('/').slice(0, -1);
  for (const seg of (t.startsWith('/') ? t.slice(1) : t).split('/')) { if (!seg || seg === '.') continue; if (seg === '..') out.pop(); else out.push(seg); }
  return out.join('/');
}
function decodePart(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}
const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml', tif: 'image/tiff', tiff: 'image/tiff', ico: 'image/x-icon', emf: 'image/x-emf', wmf: 'image/x-wmf' };
/** The content type of a part from its file extension. */
export const mimeOf = (part: string): string => MIME[part.slice(part.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream';
/** The type of picture a part holds: one the browser can draw, SVG, a Windows metafile, or nothing. */
export function imageKind(part: string): 'raster' | 'svg' | 'metafile' | null {
  const ext = part.slice(part.lastIndexOf('.') + 1).toLowerCase();
  return ext === 'svg' ? 'svg' : ext === 'emf' || ext === 'wmf' ? 'metafile' : MIME[ext] ? 'raster' : null;
}
/** Bytes as a data URL. */
export function dataUrl(mime: string, bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(text)}`;
}

/** An opened .docx, .xlsx or .pptx file: its parts, read as bytes, text or XML, and its relationships. */
export class Package {
  private readonly entries = new Map<string, ZipEntry>();
  private readonly relsCache = new Map<string, Rel[]>();
  private readonly raw: Uint8Array;
  private constructor(bytes: Uint8Array) {
    this.raw = bytes;
    for (const e of zipEntries(bytes)) if (!e.name.endsWith('/')) this.entries.set(e.name, e);
  }
  static open(bytes: Uint8Array): Package {
    if (!bytes.length) throw new Error('the file is empty');
    return new Package(bytes);
  }
  has(name: string): boolean { return this.entries.has(name); }
  names(): string[] { return [...this.entries.keys()]; }
  /** The bytes of a part: stored parts as they are, deflated ones inflated; null when there is no such part. */
  bytes(name: string): Uint8Array | null {
    const e = this.entries.get(name);
    if (!e) return null;
    const data = this.raw.subarray(e.start, e.end);
    if (e.method === 0) return data;
    if (e.method !== 8) throw new Error(`"${name}" is compressed with method ${e.method}, which is not supported`);
    const out = inflateRaw(data, e.size);
    if (e.size && out.length !== e.size) throw new Error(`"${name}" is damaged: it inflates to ${out.length} bytes instead of ${e.size}`);
    return out;
  }
  text(name: string): string {
    const bytes = this.bytes(name);
    return bytes === null || !bytes.length ? '' : decodePart(bytes);
  }
  xml(name: string): XEl | null {
    const text = this.text(name);
    return text ? parseXml(text) : null;
  }
  /** The relationships of a part. */
  rels(part: string): Rel[] {
    const cut = part.lastIndexOf('/');
    const name = cut < 0 ? `_rels/${part}.rels` : `${part.slice(0, cut)}/_rels/${part.slice(cut + 1)}.rels`;
    let list = this.relsCache.get(name);
    if (!list) {
      list = kids(this.xml(name), 'Relationship').map((r) => {
        const uri = attr(r, 'Type');
        return { id: attr(r, 'Id'), type: uri.slice(uri.lastIndexOf('/') + 1), target: attr(r, 'Target'), external: attr(r, 'TargetMode') === 'External' };
      });
      this.relsCache.set(name, list);
    }
    return list;
  }
  /** The part a relationship points at (null for a link out of the file, or to a part that is not there). */
  target(part: string, id: string): string | null {
    const rel = this.rels(part).find((r) => r.id === id);
    if (!rel || rel.external) return null;
    const target = resolvePart(part, rel.target);
    return this.has(target) ? target : null;
  }
  /** The first part related to `part` by a relationship type ending in `kind` ("styles", "image", "slideLayout" …). */
  related(part: string, kind: string): string | null {
    for (const rel of this.rels(part)) {
      if (rel.type !== kind || rel.external) continue;
      const target = resolvePart(part, rel.target);
      if (this.has(target)) return target;
    }
    return null;
  }
  /** Every part related to `part` by a relationship type, in order. */
  relatedAll(part: string, kind: string): string[] {
    const out: string[] = [];
    for (const rel of this.rels(part)) {
      if (rel.type !== kind || rel.external) continue;
      const target = resolvePart(part, rel.target);
      if (this.has(target)) out.push(target);
    }
    return out;
  }
}

/* ---------------- units ---------------- */

export const EMU_PER_PX = 9525;
/** English Metric Units → CSS pixels (96 per inch), to a hundredth. */
export const emuPx = (emu: number): number => Math.round((emu / EMU_PER_PX) * 100) / 100;
/** Twips (a twentieth of a point) → points. */
export const twipsPt = (twips: number): number => Math.round(twips / 2) / 10;
/** Twips → CSS pixels. */
export const twipsPx = (twips: number): number => Math.round((twips / 15) * 100) / 100;
/** Hundredths of a point (w:sz, a:sz) → points. */
export const hpPt = (hp: number): number => hp / 100;

/* ---------------- colours ---------------- */

const hexOf = (n: number): string => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
const hexRgb = (r: number, g: number, b: number): string => `#${hexOf(r)}${hexOf(g)}${hexOf(b)}`;
const rgbOf = (hex: string): [number, number, number] => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const srgbToLin = (v: number): number => { const c = Math.max(0, Math.min(1, v / 255)); return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const linToSrgb = (c: number): number => { const v = Math.max(0, Math.min(1, c)); return (v <= 0.0031308 ? v * 12.92 : 1.055 * (v ** (1 / 2.4)) - 0.055) * 255; };
/** "#RGB", "#RRGGBB", "RRGGBB" or "AARRGGBB" → "#rrggbb"; null for anything else. */
export function hex6(value: string): string | null {
  const h = value.trim().replace(/^#/, '').toLowerCase();
  if (/^[0-9a-f]{3}$/.test(h)) return `#${h[0]}${h[0]}${h[1]}${h[1]}${h[2]}${h[2]}`;
  if (/^[0-9a-f]{6}$/.test(h)) return `#${h}`;
  if (/^[0-9a-f]{8}$/.test(h)) return `#${h.slice(2)}`;
  return null;
}

const PRESET_TEXT = 'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32';
const PRESET: Record<string, string> = {};
for (const pair of PRESET_TEXT.split(' ')) PRESET[pair.slice(0, pair.indexOf(':'))] = pair.slice(pair.indexOf(':') + 1);
const SYSTEM: Record<string, string> = { window: 'ffffff', windowText: '000000', background: 'c0c0c0', btnFace: 'c0c0c0', '3dface': 'c0c0c0', menu: 'c0c0c0', menuBar: 'c0c0c0', highlight: '0078d7', highlightText: 'ffffff', btnHighlight: 'ffffff', btnShadow: '808080', btnText: '000000', grayText: '808080', inactiveCaption: '808080', inactiveCaptionText: '000000', infoText: '000000', infoBack: 'ffffe1', hotLight: '0000ff', appWorkspace: '808080', gradientActiveCaption: 'b9d1ea', gradientInactiveCaption: 'd7e4f2', menuHighlight: '3399ff', scrollbar: 'c0c0c0' };

/** The twelve colours of a theme (a:clrScheme), as "#rrggbb". */
export interface ColorTheme { dk1: string; lt1: string; dk2: string; lt2: string; accent: string[]; hlink: string; folHlink: string }
/** The colour scheme in a theme part. */
export function colorTheme(root: XEl | null | undefined): ColorTheme | null {
  const scheme = all(root, 'clrScheme')[0];
  if (!scheme) return null;
  const one = (name: string): string => drawColor(kid(scheme, name), null) ?? '#000000';
  return { dk1: one('dk1'), lt1: one('lt1'), dk2: one('dk2'), lt2: one('lt2'), accent: [1, 2, 3, 4, 5, 6].map((i) => one(`accent${i}`)), hlink: one('hlink'), folHlink: one('folHlink') };
}
/** A scheme colour by its DrawingML name ("dk1", "accent3", "tx1", "bg2" …). */
export function schemeColor(theme: ColorTheme | null | undefined, name: string): string | null {
  if (!theme) return null;
  const i = /^accent([1-6])$/.exec(name);
  if (i) return theme.accent[Number(i[1]) - 1];
  switch (name) {
    case 'dk1': case 'tx1': return theme.dk1;
    case 'lt1': case 'bg1': return theme.lt1;
    case 'dk2': case 'tx2': return theme.dk2;
    case 'lt2': case 'bg2': return theme.lt2;
    case 'hlink': return theme.hlink;
    case 'folHlink': return theme.folHlink;
    default: return null;
  }
}
const COLOR_TAGS = new Set(['srgbClr', 'schemeClr', 'sysClr', 'prstClr', 'scrgbClr']);
/** The colour of a fill's colour element (`srgbClr`, `schemeClr` …) or of the container of one (`solidFill`, a gradient
 * stop), with its tint / shade / lumMod / lumOff / comp / inv / gray transforms applied, as "#rrggbb". */
export function drawColor(el: XEl | null | undefined, theme?: ColorTheme | null): string | null {
  if (!el) return null;
  const color = COLOR_TAGS.has(el.n) ? el : el.c.find((x) => COLOR_TAGS.has(x.n));
  if (!color) return null;
  const value = attr(color, 'val');
  let hex: string | null = null;
  if (color.n === 'srgbClr') hex = hex6(value);
  else if (color.n === 'prstClr') hex = PRESET[value] ? `#${PRESET[value]}` : null;
  else if (color.n === 'scrgbClr') hex = hexRgb((num(color, 'r') * 255) / 100_000, (num(color, 'g') * 255) / 100_000, (num(color, 'b') * 255) / 100_000);
  else if (color.n === 'sysClr') hex = hex6(attr(color, 'lastClr') || SYSTEM[value] || '000000');
  else if (color.n === 'schemeClr') hex = schemeColor(theme, value);
  if (!hex) return null;
  let [r, g, b] = rgbOf(hex);
  for (const tr of color.c) {
    // Office applies lumMod/lumOff to sRGB channels, and tint/shade in linear sRGB (ECMA-376 §20.1.2.3.34 / .31).
    const k = num(tr, 'val', 100_000) / 100_000;
    if (tr.n === 'lumMod') { r *= k; g *= k; b *= k; }
    else if (tr.n === 'lumOff') { r += k * 255; g += k * 255; b += k * 255; }
    else if (tr.n === 'tint') { r = linToSrgb(srgbToLin(r) * k + (1 - k)); g = linToSrgb(srgbToLin(g) * k + (1 - k)); b = linToSrgb(srgbToLin(b) * k + (1 - k)); }
    else if (tr.n === 'shade') { r = linToSrgb(srgbToLin(r) * k); g = linToSrgb(srgbToLin(g) * k); b = linToSrgb(srgbToLin(b) * k); }
    else if (tr.n === 'comp' || tr.n === 'inv') { r = 255 - r; g = 255 - g; b = 255 - b; }
    else if (tr.n === 'gray') { const y = 0.3 * r + 0.59 * g + 0.11 * b; r = y; g = y; b = y; }
    else if (tr.n === 'satMod') {
      // Saturation around the grey axis, as well as it can be told from the channels alone.
      const l = 0.3 * r + 0.59 * g + 0.11 * b;
      r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k;
    } else if (tr.n === 'red' || tr.n === 'green' || tr.n === 'blue') { const ch = tr.n; const v = num(tr, 'val', 0) / 100_000; if (ch === 'red') r = v * 255; else if (ch === 'green') g = v * 255; else b = v * 255; }
    else if (tr.n === 'redMod' || tr.n === 'greenMod' || tr.n === 'blueMod') { const ch = tr.n.slice(0, -3); const v = num(tr, 'val', 100_000) / 100_000; if (ch === 'red') r *= v; else if (ch === 'green') g *= v; else b *= v; }
    else if (tr.n === 'redOff' || tr.n === 'greenOff' || tr.n === 'blueOff') { const ch = tr.n.slice(0, -3); const v = num(tr, 'val', 0) / 100_000; if (ch === 'red') r += v * 255; else if (ch === 'green') g += v * 255; else b += v * 255; }
  }
  return hexRgb(r, g, b);
}
/** A lighter (tint > 0) or darker (tint < 0) version, the way Excel's `tint` attribute lightens a colour: its HLS
 * luminance moves towards white by the tint, or away from black. */
export function excelTint(hex: string, tint: number): string {
  const [r0, g0, b0] = rgbOf(hex);
  const max = Math.max(r0, g0, b0), min = Math.min(r0, g0, b0), span = max - min;
  let l = (max + min) / 510;
  const s = span === 0 ? 0 : l <= 0.5 ? span / (max + min) : span / (510 - max - min);
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  if (span === 0) return hexRgb(l * 255, l * 255, l * 255);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const h = (max === r0 ? (g0 - b0) / span + (g0 < b0 ? 6 : 0) : max === g0 ? (b0 - r0) / span + 2 : (r0 - g0) / span + 4) / 6;
  const channel = (t: number): number => { if (t < 0) t += 1; if (t > 1) t -= 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return hexRgb(channel(h + 1 / 3) * 255, channel(h) * 255, channel(h - 1 / 3) * 255);
}
/** Excel's `theme` attribute: 0 lt1, 1 dk1, 2 lt2, 3 dk2, 4–9 accent 1–6, 10 hyperlink, 11 followed hyperlink. */
export function excelThemeColor(theme: ColorTheme | null | undefined, index: number): string | null {
  if (!theme) return null;
  return index === 0 ? theme.lt1 : index === 1 ? theme.dk1 : index === 2 ? theme.lt2 : index === 3 ? theme.dk2 : index >= 4 && index <= 9 ? theme.accent[index - 4] : index === 10 ? theme.hlink : index === 11 ? theme.folHlink : null;
}
const INDEXED = ['000000', 'ffffff', 'ff0000', '00ff00', '0000ff', 'ffff00', 'ff00ff', '00ffff', '000000', 'ffffff', 'ff0000', '00ff00', '0000ff', 'ffff00', 'ff00ff', '00ffff', '800000', '008000', '000080', '808000', '800080', '008080', 'c0c0c0', '808080',
  '9999ff', '993366', 'ffffcc', 'ccffff', '660066', 'ff8080', '0066cc', 'cccccc', '000080', 'ff00ff', 'ffff00', '00ffff', '800080', '800000', '008080', '0000ff', '00ccff', 'ccffff', 'ccffcc', 'ffff99', '99ccff', 'ff99cc', 'cc99ff', 'ffcc99',
  '3366ff', '33cccc', '99cc00', 'ffcc00', 'ff9900', 'ff6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333'];
export const isIndexedColor = (n: number): boolean => n >= 0 && n < INDEXED.length;
/** The colour of Excel's legacy `indexed` palette. */
export const indexedColor = (index: number): string | null => (isIndexedColor(index) ? `#${INDEXED[index]}` : null);
