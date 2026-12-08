/** A small EPUB built in the tests: a ZIP archive with container.xml, the package document, a table of contents and pages.
 * Some files are deflated, as the pages of an e-book usually are. Used by tests/novel.test.mjs and tests/ui/novel.spec.mjs. */
import { crc32, deflateRawSync } from 'node:zlib';

export const concat = (parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

/** The files of an archive, each `{ name, data, deflate?, method? }` with its text, as the bytes of a ZIP file. */
export function zip(files) {
  const encoder = new TextEncoder();
  const parts = [], directory = [];
  let offset = 0;
  for (const { name, data, deflate = false, method = deflate ? 8 : 0 } of files) {
    const raw = typeof data === 'string' ? encoder.encode(data) : data;
    const packed = deflate ? deflateRawSync(raw) : raw;
    const nameBytes = encoder.encode(name);
    const local = new Uint8Array(30 + nameBytes.length);
    const l = new DataView(local.buffer);
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true); l.setUint16(8, method, true);
    l.setUint32(14, crc32(raw), true); l.setUint32(18, packed.length, true); l.setUint32(22, raw.length, true); l.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    const row = new Uint8Array(46 + nameBytes.length);
    const c = new DataView(row.buffer);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, method, true);
    c.setUint32(16, crc32(raw), true); c.setUint32(20, packed.length, true); c.setUint32(24, raw.length, true); c.setUint16(28, nameBytes.length, true); c.setUint32(42, offset, true);
    row.set(nameBytes, 46);
    parts.push(local, packed); directory.push(row);
    offset += local.length + packed.length;
  }
  const table = concat(directory);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, table.length, true); e.setUint32(16, offset, true);
  return concat([...parts, table, end]);
}

export const page = (body) => `<html xmlns="http://www.w3.org/1999/xhtml"><head><title>t</title></head><body>${body}</body></html>`;
export const container = '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>';
export const packageDocument = (spine = '<itemref idref="cover"/><itemref idref="c1"/><itemref idref="c2"/><itemref idref="c3"/>', extra = '') => `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Harbour Lights</dc:title><dc:creator>Mara Ellison</dc:creator><dc:language>en</dc:language></metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
    <item id="cover" href="Text/cover.xhtml" media-type="application/xhtml+xml"/>
    <item id="c1" href="Text/ch%201.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="Text/two.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="Text/untitled.xhtml" media-type="application/xhtml+xml"/>
    <item id="css" href="style.css" media-type="text/css"/>${extra}
  </manifest>
  <spine>${spine}</spine>
</package>`;
export const NAV = '<html xmlns="http://www.w3.org/1999/xhtml"><body><nav epub:type="toc"><ol><li><a href="Text/ch%201.xhtml">Chapter One: The Ferry</a></li><li><a href="Text/two.xhtml">Two in one</a></li><li><a href="Text/untitled.xhtml">Welcome</a></li></ol></nav></body></html>';
export const NCX = '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint><navLabel><text>Chapter One: The Ferry</text></navLabel><content src="Text/ch%201.xhtml"/></navPoint><navPoint><navLabel><text>Welcome</text></navLabel><content src="Text/untitled.xhtml"/></navPoint></navMap></ncx>';

/** "Harbour Lights" by Mara Ellison: a cover page that is left out, a titled page (with a line break, entities and a scene
 * break), a page with two titles, and a page that only the table of contents names. */
export const HARBOUR = [
  { name: 'mimetype', data: 'application/epub+zip' },
  { name: 'META-INF/container.xml', data: container },
  { name: 'OEBPS/content.opf', data: packageDocument(), deflate: true },
  { name: 'OEBPS/nav.xhtml', data: NAV, deflate: true },
  { name: 'OEBPS/Text/cover.xhtml', data: page('<p>Harbour Lights</p><p>Mara Ellison</p>') },
  { name: 'OEBPS/Text/ch 1.xhtml', data: page('<h1>Chapter One: The Ferry</h1><p>The ferry was late &amp; late again.</p><p>Second<br/>line.</p><p>&#x0E01;&#3585;&nbsp;end</p><hr/><p>After the break</p>'), deflate: true },
  { name: 'OEBPS/Text/two.xhtml', data: page('<p>Lead text before the titles.</p><h2>Part One</h2><p>First body.</p><h2>Part Two</h2><p>Second body.</p>') },
  { name: 'OEBPS/Text/untitled.xhtml', data: page('<p>Some words without a heading.</p><div class="note">Dit is een <em>franse</em> zin: &eacute;&eacute;n &Egrave;ve &szlig; &agrave; &eth;</div>'), deflate: true },
];
export const HARBOUR_CHAPTERS = [
  { title: 'Chapter One: The Ferry', body: ['The ferry was late & late again.', 'Second', 'line.', 'กก end', '***', 'After the break', 'Lead text before the titles.'] },
  { title: 'Part One', body: ['First body.'] },
  { title: 'Part Two', body: ['Second body.'] },
  { title: 'Welcome', body: ['Some words without a heading.', 'Dit is een franse zin: één Ève ß à ð'] },
];
