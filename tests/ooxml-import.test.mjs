import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  Package, XEl, attr, colorTheme, drawColor, excelTint, indexedColor, inflateRaw, kid, parseXml, schemeColor, xmlUnescape,
} from '../src/lib/ooxml.ts';
import { importXlsx } from '../src/extensions/sheet/sheetXlsx.ts';
import { docxBytes, zipStore } from '../src/extensions/docs/docsDocx.ts';
import { importDocx } from '../src/extensions/docs/docsImport.ts';
import { wordLine } from '../src/extensions/docs/docsFonts.ts';
import { emptyDoc, paraText, styleLook } from '../src/extensions/docs/docs.ts';
import { markdownToDoc } from '../src/extensions/docs/docsFormat.ts';
import { applyOps as applyDocOps } from '../src/extensions/docs/docsOps.ts';
import { pptxBytes } from '../src/extensions/slides/slidesExport.ts';
import { importPptx } from '../src/extensions/slides/slidesImport.ts';
import { addSlide, emptyDeck, paraText as sParaText } from '../src/extensions/slides/slides.ts';
import { shapePath, slideHtml } from '../src/extensions/slides/slidesRender.ts';

const enc = new TextEncoder();
const PNG_1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const zip = (entries) => zipStore(entries.map(([name, data]) => ({ name, data: typeof data === 'string' ? enc.encode(data) : data })));

/** Builds a minimal DEFLATE-compressed ZIP to exercise Package + inflateRaw end to end. */
function zipDeflate(entries) {
  const parts = [];
  const central = [];
  let offset = 0;
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; }
  const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  for (const [name, raw] of entries) {
    const data = typeof raw === 'string' ? enc.encode(raw) : raw;
    const packed = deflateRawSync(data);
    const nameB = enc.encode(name);
    const crc = crc32(data);
    const local = new Uint8Array(30 + nameB.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x800, true); lv.setUint16(8, 8, true);
    lv.setUint32(14, crc, true); lv.setUint32(18, packed.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, nameB.length, true);
    local.set(nameB, 30);
    parts.push(local, packed);
    const cd = new Uint8Array(46 + nameB.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x800, true); cv.setUint16(10, 8, true);
    cv.setUint32(16, crc, true); cv.setUint32(20, packed.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, nameB.length, true); cv.setUint32(42, offset, true);
    cd.set(nameB, 46);
    central.push(cd);
    offset += local.length + packed.length;
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
  const total = offset + cdSize + 22;
  const out = new Uint8Array(total);
  let at = 0;
  for (const b of [...parts, ...central, eocd]) { out.set(b, at); at += b.length; }
  return out;
}

/* ---------------- 1. OOXML toolkit ---------------- */

test('ooxml: inflateRaw matches zlib across stored, fixed and dynamic DEFLATE blocks', () => {
  const cases = [
    new Uint8Array(0),
    enc.encode('short text'),
    enc.encode('สวัสดี Pigry! '.repeat(600)),
    Uint8Array.from({ length: 8192 }, (_, i) => (i * 73 + (i >> 3) * 19) & 0xff),
  ];
  for (const raw of cases) {
    const deflated = deflateRawSync(raw);
    assert.deepEqual(inflateRaw(deflated, raw.length), raw);
  }
  assert.throws(() => inflateRaw(new Uint8Array([0xff, 0xff])), /damaged/);

  const archive = zipDeflate([
    ['_rels/.rels', '<Relationships><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="sub/doc.xml"/></Relationships>'],
    ['sub/doc.xml', '<root id="42" r:id="rId9">A &amp; &#x0e01; &mdash; <![CDATA[<ok>]]></root>'],
  ]);
  const pkg = Package.open(archive);
  assert.equal(pkg.related('', 'officeDocument'), 'sub/doc.xml');
  const root = pkg.xml('sub/doc.xml');
  assert.equal(attr(root, 'r:id'), 'rId9');
  assert.equal(root.t, 'A & ก — <ok>');
  assert.equal(xmlUnescape('&#65;&#x42;&nbsp;&copy;'), 'AB\u00a0©');
});

test('ooxml: theme colours, linear-sRGB tint/shade and Excel tints match Office', () => {
  const xml = parseXml(`<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Office">
    <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
    <a:dk2><a:srgbClr val="0E2841"/></a:dk2><a:lt2><a:srgbClr val="E8E8E8"/></a:lt2>
    <a:accent1><a:srgbClr val="156082"/></a:accent1><a:accent2><a:srgbClr val="E97132"/></a:accent2>
    <a:accent3><a:srgbClr val="196B24"/></a:accent3><a:accent4><a:srgbClr val="0F9ED5"/></a:accent4>
    <a:accent5><a:srgbClr val="A02B93"/></a:accent5><a:accent6><a:srgbClr val="4EA72E"/></a:accent6>
    <a:hlink><a:srgbClr val="467886"/></a:hlink><a:folHlink><a:srgbClr val="96607D"/></a:folHlink>
  </a:clrScheme></a:themeElements></a:theme>`);
  const th = colorTheme(xml);
  assert.equal(schemeColor(th, 'accent1'), '#156082');
  assert.equal(schemeColor(th, 'tx1'), '#000000');
  assert.equal(schemeColor(th, 'bg1'), '#ffffff');
  // Verified pixel-for-pixel against PowerPoint's Medium Style 2 - Accent 1 table banding.
  assert.equal(drawColor(parseXml('<a:schemeClr val="accent1"><a:tint val="40000"/></a:schemeClr>'), th), '#ccd2d8');
  assert.equal(drawColor(parseXml('<a:schemeClr val="accent1"><a:tint val="20000"/></a:schemeClr>'), th), '#e7eaed');
  assert.equal(drawColor(parseXml('<a:schemeClr val="accent1"><a:shade val="15000"/></a:schemeClr>'), th), '#042433');
  assert.equal(drawColor(parseXml('<a:prstClr val="crimson"/>'), th), '#dc143c');
  assert.equal(excelTint('#000000', 0.5), '#808080');
  assert.equal(indexedColor(2), '#ff0000');
  assert.ok(new XEl('x').n === 'x' && kid(xml, 'themeElements'));
});

/* ---------------- 2. Sheets (.xlsx style import) ---------------- */

test('Sheets: importXlsx reads theme fills, fonts, borders, number formats, freeze panes, filters, validations and conditional formatting', async () => {
  const xlsx = zipDeflate([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/><Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'],
    ['xl/workbook.xml', '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Budget" sheetId="1" r:id="rId1"/></sheets></workbook>'],
    ['xl/theme/theme1.xml', '<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:srgbClr val="000000"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F497D"/></a:dk2><a:lt2><a:srgbClr val="EEECE1"/></a:lt2><a:accent1><a:srgbClr val="1A73E8"/></a:accent1><a:accent2><a:srgbClr val="EA4335"/></a:accent2><a:accent3><a:srgbClr val="34A853"/></a:accent3><a:accent4><a:srgbClr val="FBBC04"/></a:accent4><a:accent5><a:srgbClr val="4BACC6"/></a:accent5><a:accent6><a:srgbClr val="F79646"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme></a:themeElements></a:theme>'],
    ['xl/sharedStrings.xml', '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="3" uniqueCount="3"><si><t>Item</t></si><si><t>Cost</t></si><si><t>Status</t></si></sst>'],
    ['xl/styles.xml', `<?xml version="1.0"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <numFmts count="1"><numFmt numFmtId="164" formatCode="$#,##0.00"/></numFmts>
      <fonts count="2">
        <font><sz val="11"/><name val="Calibri"/></font>
        <font><b/><i/><u/><sz val="14"/><color rgb="FFFFFFFF"/><name val="Georgia"/></font>
      </fonts>
      <fills count="3">
        <fill><patternFill patternType="none"/></fill>
        <fill><patternFill patternType="gray125"/></fill>
        <fill><patternFill patternType="solid"><fgColor theme="4"/></patternFill></fill>
      </fills>
      <borders count="2">
        <border><left/><right/><top/><bottom/><diagonal/></border>
        <border><bottom style="medium"><color rgb="FF202124"/></bottom></border>
      </borders>
      <cellXfs count="3">
        <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
        <xf numFmtId="0" fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
        <xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/>
      </cellXfs>
      <dxfs count="1"><dxf><font><b/><color rgb="FFB3261E"/></font><fill><patternFill><bgColor rgb="FFFCE8E6"/></patternFill></fill></dxf></dxfs>
    </styleSheet>`],
    ['xl/worksheets/sheet1.xml', `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
      <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" xSplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>
      <cols><col min="1" max="1" width="24" customWidth="1"/></cols>
      <sheetData>
        <row r="1" ht="28" customHeight="1"><c r="A1" t="s" s="1"><v>0</v></c><c r="B1" t="s" s="1"><v>1</v></c><c r="C1" t="s" s="1"><v>2</v></c></row>
        <row r="2"><c r="A2" t="inlineStr"><is><t>Cloud</t></is></c><c r="B2" s="2"><v>1250.5</v></c><c r="C2" t="inlineStr"><is><t>Open</t></is></c></row>
      </sheetData>
      <autoFilter ref="A1:C2"/>
      <mergeCells count="1"><mergeCell ref="A3:B3"/></mergeCells>
      <conditionalFormatting sqref="B2:B10"><cfRule type="cellIs" dxfId="0" priority="1" operator="greaterThan"><formula>1000</formula></cfRule></conditionalFormatting>
      <dataValidations count="1"><dataValidation type="list" sqref="C2:C10"><formula1>"Open,Done"</formula1></dataValidation></dataValidations>
    </worksheet>`],
  ]);
  const { workbook } = await importXlsx(xlsx, 'Budget');
  assert.equal(workbook.sheets.length, 1);
  const sh = workbook.sheets[0];
  assert.equal(sh.name, 'Budget');
  assert.equal(sh.frozenRows, 1);
  assert.equal(sh.frozenCols, 1);
  assert.ok(sh.colW[0] > 140, `col width imported: ${sh.colW[0]}`);
  assert.ok(sh.rowH[0] >= 35, `row height imported: ${sh.rowH[0]}`);
  const a1 = sh.cells.A1;
  assert.equal(a1.v, 'Item');
  assert.equal(a1.s?.b, true);
  assert.equal(a1.s?.i, true);
  assert.equal(a1.s?.u, true);
  assert.equal(a1.s?.ff, 'Georgia');
  assert.equal(a1.s?.fs, 14);
  assert.equal(a1.s?.color, '#ffffff');
  assert.equal(a1.s?.fill, '#1a73e8');
  assert.equal(a1.s?.ha, 'center');
  assert.equal(a1.s?.va, 'middle');
  assert.equal(a1.s?.wrap, 'wrap');
  assert.ok(a1.s?.bb?.includes('#202124'), `bottom border imported: ${a1.s?.bb}`);
  assert.ok(sh.cells.B2.s?.nf?.includes('$'), `currency format imported: ${sh.cells.B2.s?.nf}`);
  assert.ok(sh.filter, 'autoFilter imported');
  assert.equal(sh.merges.length, 1);
  assert.equal(sh.validations.length, 1);
  assert.deepEqual(sh.validations[0].values, ['Open', 'Done']);
  assert.equal(sh.condFormats.length, 1);
  assert.equal(sh.condFormats[0].type, 'gt');
  assert.equal(sh.condFormats[0].style?.fill, '#fce8e6');
});

/* ---------------- 3. Docs (.docx import) ---------------- */

test('Docs: docxBytes -> importDocx round-trips styles, lists, tables, images, comments, suggestions, notes and headers', () => {
  let doc = markdownToDoc('# Report Title\n\n**Bold** and *italic* with a [link](https://example.com) and note[^1].\n\n- First\n- Second\n\n1. One\n\n| Col A | Col B |\n| --- | --- |\n| 10 | 20 |\n\n![pic](data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==)\n\n[^1]: Footnote text.');
  doc = applyDocOps(doc, [
    { op: 'comment', find: 'italic', text: 'check wording' },
    { op: 'suggest', find: 'Bold', replace: 'Strong' },
    { op: 'header', text: 'Quarterly Draft' },
    { op: 'page_numbers' },
  ], { author: 'writer', now: '2026-12-08T00:00:00Z' }).doc;

  const { doc: back, warnings } = importDocx(docxBytes(doc), 'Report');
  assert.deepEqual(warnings, []);
  const h1 = back.blocks.find((b) => b.type === 'p' && b.style === 'h1');
  assert.ok(h1 && paraText(h1) === 'Report Title');
  assert.ok(back.blocks.some((b) => b.type === 'p' && b.list === 'bullet' && paraText(b) === 'First'));
  assert.ok(back.blocks.some((b) => b.type === 'p' && b.list === 'number' && paraText(b) === 'One'));
  const tbl = back.blocks.find((b) => b.type === 'table');
  assert.ok(tbl && tbl.rows.length === 2 && tbl.rows[0].length === 2);
  assert.ok(back.blocks.some((b) => (b.type === 'image' && b.src.startsWith('data:image/png;base64,')) || (b.type === 'p' && b.runs.some((r) => r.img?.startsWith('data:image/png;base64,')))));
  assert.ok(back.comments.some((c) => c.text === 'check wording'));
  assert.ok(back.footnotes.some((f) => f.text.includes('Footnote text.')));
  const hdrText = back.header.text || (back.header.paras ?? []).map(paraText).join('\n');
  assert.ok(hdrText.includes('Quarterly Draft'));
  const ftrText = back.footer.text || (back.footer.paras ?? []).map(paraText).join('\n');
  assert.ok(ftrText.includes('{page}'));
  // Suggestion runs (ins + del) survive import.
  const bodyRuns = back.blocks.filter((b) => b.type === 'p').flatMap((b) => b.runs);
  assert.ok(bodyRuns.some((r) => r.ins && r.t === 'Strong'));
  assert.ok(bodyRuns.some((r) => r.del && r.t === 'Bold'));
  assert.ok(bodyRuns.some((r) => r.link === 'https://example.com'));
});

test('Docs: importDocx follows Word rules for w:cs complex scripts, contextualSpacing, border space and missing fonts', () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const styles = `<?xml version="1.0"?><w:styles ${W}>
    <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Angsana New"/><w:sz w:val="22"/><w:szCs w:val="32"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>
    <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
    <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:rPr><w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/><w:color w:val="1A73E8"/><w:sz w:val="36"/><w:b/></w:rPr></w:style>
    <w:style w:type="paragraph" w:styleId="Tight"><w:name w:val="Tight"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="200" w:after="200"/><w:contextualSpacing/></w:pPr></w:style>
  </w:styles>`;
  const fontTable = `<?xml version="1.0"?><w:fonts ${W}><w:font w:name="MysteryFont"><w:altName w:val="Georgia"/><w:family w:val="roman"/></w:font></w:fonts>`;
  const docXml = `<?xml version="1.0"?><w:document ${W}><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Custom Heading</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/><w:bCs w:val="0"/></w:rPr><w:t>สวัสดี</w:t></w:r><w:r><w:rPr><w:cs/><w:b w:val="0"/><w:bCs/></w:rPr><w:t>ไทย AB</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Tight"/></w:pPr><w:r><w:t>Item 1</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Tight"/></w:pPr><w:r><w:t>Item 2</w:t></w:r></w:p>
    <w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="4" w:color="336699"/></w:pBdr></w:pPr><w:r><w:rPr><w:rFonts w:ascii="MysteryFont" w:hAnsi="MysteryFont"/></w:rPr><w:t>Ruled</w:t></w:r></w:p>
  </w:body></w:document>`;
  const docx = zip([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'],
    ['_rels/.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/_rels/document.xml.rels', `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${R}/fontTable" Target="fontTable.xml"/></Relationships>`],
    ['word/document.xml', docXml],
    ['word/styles.xml', styles],
    ['word/fontTable.xml', fontTable],
  ]);

  const { doc } = importDocx(docx, 'Rules', { hasFont: (f) => f !== 'MysteryFont' });
  // Style look on Heading1 picked up from the Word document
  const h1Look = styleLook(doc, 'h1');
  assert.equal(h1Look.font, 'Georgia');
  assert.equal(h1Look.color, '#1a73e8');
  assert.equal(h1Look.size, 18);

  // w:cs rule: without w:cs Thai uses Latin slot (Calibri 11pt, bold from w:b); with w:cs Thai uses Angsana New 16pt & bold from bCs while Latin "AB" uses Angsana New 16pt & not-bold from w:b=0!
  const csPara = doc.blocks[1];
  assert.equal(csPara.runs[0].t, 'สวัสดี');
  assert.equal(csPara.runs[0].b, true);
  assert.equal(csPara.runs[0].size, undefined); // matches base 11pt
  const thaiFlagged = csPara.runs.find((r) => r.t.includes('ไทย'));
  const latinFlagged = csPara.runs.find((r) => r.t.includes('AB'));
  assert.equal(thaiFlagged.font, 'Angsana New');
  assert.equal(thaiFlagged.size, 16);
  assert.equal(thaiFlagged.b, true);
  assert.equal(latinFlagged.font, 'Angsana New');
  assert.equal(latinFlagged.size, 16);
  assert.equal(latinFlagged.b, undefined);

  // contextualSpacing collapses space between Item 1 and Item 2 of style Tight.
  assert.equal(doc.blocks[2].sa, 0);
  assert.equal(doc.blocks[3].sb, undefined);

  // Border space -> bpad = 4, and uninstalled MysteryFont falls back through fontTable altName -> Georgia.
  const ruled = doc.blocks[4];
  assert.equal(ruled.bb, 'single 12 #336699');
  assert.equal(ruled.bpad, 4);
  assert.equal(ruled.runs[0].font, 'Georgia');
  // Font line-height table
  assert.ok(wordLine('Calibri') > 1.2 && wordLine('Arial') > 1.1 && wordLine('UnknownXYZ') === 1.2);
  assert.ok(emptyDoc().blocks.length === 1);
});

/* ---------------- 4. Slides (.pptx import) ---------------- */

test('Slides: pptxBytes -> importPptx round-trips backgrounds, text, bullets, shapes, lines, images, tables, transitions and notes', () => {
  const deck = emptyDeck('Roundtrip');
  const s1 = addSlide(deck, 'title', undefined, { title: 'Hello Deck', subtitle: 'Subtitle', notes: 'Say hello first' });
  s1.background = { type: 'gradient', from: '#0b2545', to: '#1a427a', angle: 135 };
  s1.transition = { type: 'slide-left', duration: 0.6 };

  const s2 = addSlide(deck, 'blank');
  s2.hidden = true;
  s2.elements.push(
    { id: 't1', type: 'text', x: 40, y: 30, w: 400, h: 160, pad: 10, padV: 6, paras: [
      { runs: [{ t: 'Bold ', b: true, color: '#1a73e8' }, { t: 'link', link: 'https://example.com' }], list: 'bullet', bullet: '•', bulletColor: '#1a73e8', indent: 20, hang: 20 },
      { runs: [{ t: 'Numbered', i: true }], list: 'number', listStart: 3, indent: 20, hang: 20 },
    ] },
    { id: 'sh1', type: 'shape', shape: 'roundRect', x: 500, y: 40, w: 200, h: 100, grad: { from: '#1a73e8', to: '#34a853', angle: 90 }, stroke: '#202124', strokeW: 2, dash: true, shadow: true, paras: [{ runs: [{ t: 'Card', color: '#ffffff', size: 20 }] }] },
    { id: 'ln1', type: 'line', x: 40, y: 240, w: 200, h: 60, dir: 'up', stroke: '#ea4335', strokeW: 3, start: 'dot', end: 'arrow' },
    { id: 'im1', type: 'image', x: 280, y: 220, w: 120, h: 90, src: PNG_1x1, alt: 'Pixel', fit: 'fill' },
    { id: 'tb1', type: 'table', x: 460, y: 220, w: 420, h: 160, header: true, band: true, colW: [260, 160], border: '#cccccc', rows: [
      [{ text: 'Name', b: true }, { text: 'Score', align: 'right', b: true }],
      [{ text: 'Alpha' }, { text: '99', align: 'right', fill: '#d9ead3', color: '#1e4620' }],
    ] },
  );

  const bytes = pptxBytes(deck);
  const { deck: back, warnings } = importPptx(bytes, 'Roundtrip');
  assert.deepEqual(warnings, []);
  assert.deepEqual(back.size, { w: 960, h: 540 });
  assert.equal(back.slides.length, 2);

  // Slide 1
  const b1 = back.slides[0];
  assert.equal(b1.background?.type, 'gradient');
  assert.equal(b1.background.from, '#0b2545');
  assert.equal(b1.background.to, '#1a427a');
  assert.equal(b1.background.angle, 135);
  assert.equal(b1.transition?.type, 'slide-left');
  assert.equal(b1.notes, 'Say hello first');

  // Slide 2
  const b2 = back.slides[1];
  assert.equal(b2.hidden, true);
  const txt = b2.elements.find((e) => e.type === 'text');
  assert.equal(txt.paras[0].list, 'bullet');
  assert.equal(txt.paras[0].bulletColor, '#1a73e8');
  assert.equal(txt.paras[0].runs[1].link, 'https://example.com');
  assert.equal(txt.paras[1].list, 'number');
  assert.equal(txt.paras[1].listStart, 3);

  const sh = b2.elements.find((e) => e.type === 'shape');
  assert.equal(sh.shape, 'roundRect');
  assert.equal(sh.grad?.from, '#1a73e8');
  assert.equal(sh.grad?.to, '#34a853');
  assert.equal(sh.grad?.angle, 90);
  assert.equal(sh.dash, true);
  assert.equal(sh.shadow, true);
  assert.equal(sParaText(sh.paras[0]), 'Card');

  const ln = b2.elements.find((e) => e.type === 'line');
  assert.equal(ln.dir, 'up');
  assert.equal(ln.start, 'dot');
  assert.equal(ln.end, 'arrow');

  const im = b2.elements.find((e) => e.type === 'image');
  assert.ok(im.src.startsWith('data:image/png;base64,'));
  assert.equal(im.alt, 'Pixel');

  const tb = b2.elements.find((e) => e.type === 'table');
  assert.equal(tb.rows.length, 2);
  assert.equal(tb.rows[0][0].text, 'Name');
  assert.equal(tb.rows[1][1].fill, '#d9ead3');
  assert.equal(tb.rows[1][1].align, 'right');
  assert.ok(tb.colW[0] > tb.colW[1], 'uneven column widths preserved');
});

test('Slides: importPptx resolves master/layout cascade, clrMapOvr, p:style fontRef, groups, charts, PUA bullets and comments', () => {
  const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const rels = (list) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, t, target]) => `<Relationship Id="${id}" Type="${REL}/${t}" Target="${target}"/>`).join('')}</Relationships>`;
  const pptx = zipDeflate([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/></Types>'],
    ['_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml']])],
    ['ppt/_rels/presentation.xml.rels', rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'commentAuthors', 'commentAuthors.xml']])],
    ['ppt/presentation.xml', `<?xml version="1.0"?><p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="1" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>`],
    ['ppt/commentAuthors.xml', `<?xml version="1.0"?><p:cmAuthorLst ${NS}><p:cmAuthor id="0" name="Reviewer"/></p:cmAuthorLst>`],
    ['ppt/theme/theme1.xml', `<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Custom"><a:themeElements>
      <a:clrScheme name="Custom"><a:dk1><a:srgbClr val="111111"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="444444"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="156082"/></a:accent1><a:accent2><a:srgbClr val="E97132"/></a:accent2><a:accent3><a:srgbClr val="196B24"/></a:accent3><a:accent4><a:srgbClr val="0F9ED5"/></a:accent4><a:accent5><a:srgbClr val="A02B93"/></a:accent5><a:accent6><a:srgbClr val="4EA72E"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme>
      <a:fontScheme name="Custom"><a:majorFont><a:latin typeface="Aptos Display"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Thai" typeface="Angsana New"/></a:majorFont><a:minorFont><a:latin typeface="Aptos"/><a:ea typeface=""/><a:cs typeface=""/><a:font script="Thai" typeface="Cordia New"/></a:minorFont></a:fontScheme>
      <a:fmtScheme name="Custom"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme>
    </a:themeElements></a:theme>`],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'theme', '../theme/theme1.xml'], ['rId2', 'slideLayout', '../slideLayouts/slideLayout1.xml']])],
    ['ppt/slideMasters/slideMaster1.xml', `<?xml version="1.0"?><p:sldMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Master Stripe"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="95250" cy="5143500"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="accent1"/></a:solidFill></p:spPr></p:sp>
      <p:sp><p:nvSpPr><p:cNvPr id="3" name="Title Ph"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="476250" y="190500"/><a:ext cx="7620000" cy="762000"/></a:xfrm></p:spPr><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:r><a:t>Master title</a:t></a:r></a:p></p:txBody></p:sp>
    </p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:txStyles><p:titleStyle><a:lvl1pPr><a:defRPr sz="2800"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr><a:defRPr sz="1600"/></a:lvl1pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1000"/></a:lvl1pPr></p:otherStyle></p:txStyles></p:sldMaster>`],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']])],
    ['ppt/slideLayouts/slideLayout1.xml', `<?xml version="1.0"?><p:sldLayout ${NS} type="secHead"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree></p:cSld><p:clrMapOvr><a:overrideClrMapping bg1="dk1" tx1="lt1" bg2="dk2" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:clrMapOvr></p:sldLayout>`],
    ['ppt/slides/_rels/slide1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'chart', '../charts/chart1.xml'], ['rId3', 'comments', '../comments/comment1.xml']])],
    ['ppt/comments/comment1.xml', `<?xml version="1.0"?><p:cmLst ${NS}><p:cm authorId="0" dt="2026-12-08T10:00:00" idx="1"><p:pos x="100" y="100"/><p:text>Nice chart!</p:text></p:cm></p:cmLst>`],
    ['ppt/charts/chart1.xml', `<?xml version="1.0"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Sales</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:tx><c:v>2026</c:v></c:tx><c:spPr><a:solidFill><a:schemeClr val="accent2"/></a:solidFill></c:spPr><c:cat><c:strRef><c:strCache><c:pt idx="0"><c:v>Q1</c:v></c:pt><c:pt idx="1"><c:v>Q2</c:v></c:pt></c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache><c:pt idx="0"><c:v>10</c:v></c:pt><c:pt idx="1"><c:v>25</c:v></c:pt></c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea><c:legend/></c:chart></c:chartSpace>`],
    ['ppt/slides/slide1.xml', `<?xml version="1.0"?><p:sld ${NS}><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>
      <p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>Dark Section</a:t></a:r></a:p></p:txBody></p:sp>
      <p:sp><p:nvSpPr><p:cNvPr id="3" name="Badge"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="476250" y="1143000"/><a:ext cx="1905000" cy="952500"/></a:xfrm><a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom></p:spPr><p:style><a:lnRef idx="1"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style><p:txBody><a:bodyPr anchor="ctr"/><a:lstStyle/><a:p><a:pPr><a:buChar char="&#xF0FC;"/></a:pPr><a:r><a:rPr lang="en-US"/><a:t>Done</a:t></a:r></a:p></p:txBody></p:sp>
      <p:grpSp><p:nvGrpSpPr><p:cNvPr id="4" name="Group"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="476250" y="2381250"/><a:ext cx="1905000" cy="952500"/><a:chOff x="0" y="0"/><a:chExt cx="952500" cy="476250"/></a:xfrm></p:grpSpPr>
        <p:sp><p:nvSpPr><p:cNvPr id="5" name="GBox"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="95250" y="95250"/><a:ext cx="381000" cy="190500"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill></p:spPr></p:sp>
      </p:grpSp>
      <p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="6" name="Chart"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="3810000" y="1143000"/><a:ext cx="4286250" cy="2857500"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/></a:graphicData></a:graphic></p:graphicFrame>
    </p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`],
  ]);

  const { deck } = importPptx(pptx, 'Dark', { hasFont: (f) => !f.toLowerCase().startsWith('aptos') });
  // Office-private Aptos falls back to Calibri when not installed.
  assert.equal(deck.theme.fonts.title, 'Calibri');
  assert.equal(deck.theme.fonts.body, 'Calibri');
  const s = deck.slides[0];
  // Layout's clrMapOvr swapped bg1->dk1 (#111111) and tx1->lt1 (#ffffff)!
  assert.equal(s.background?.type, 'color');
  assert.equal(s.background.color, '#111111');
  // Master decorative stripe is first (behind slide elements).
  assert.equal(s.elements[0].name, 'Master Stripe');
  assert.equal(s.elements[0].fill, '#156082');
  // Title inherited position from master placeholder, white colour from swapped tx1, and regular weight (b: false).
  const titleEl = s.elements.find((e) => e.name === 'Title');
  assert.equal(titleEl.x, 50);
  assert.equal(titleEl.paras[0].runs[0].color, '#ffffff');
  assert.equal(titleEl.paras[0].runs[0].b, false);
  // Non-placeholder ellipse inherited 18pt from presentation.defaultTextStyle (NOT 10pt from master.otherStyle), fill/text from p:style, PUA checkmark bullet normalized, and inscribed-ellipse padding.
  const badge = s.elements.find((e) => e.name === 'Badge');
  assert.equal(badge.shape, 'ellipse');
  assert.equal(badge.fill, '#156082');
  assert.equal(badge.paras[0].bullet, '✓');
  assert.equal(badge.paras[0].runs[0].color, '#ffffff');
  assert.equal(badge.paras[0].runs[0].size, 18);
  assert.ok(badge.pad > 30, `ellipse text-rect inset applied: ${badge.pad}`);
  // Group scaled 2x from child coords (10,10 40x20) -> (50+20, 250+20 80x40).
  const gbox = s.elements.find((e) => e.name === 'GBox');
  assert.deepEqual([gbox.x, gbox.y, gbox.w, gbox.h], [70, 270, 80, 40]);
  assert.ok(gbox.group);
  // Native chart imported as ChartEl.
  const chart = s.elements.find((e) => e.type === 'chart');
  assert.equal(chart.chart, 'column');
  assert.equal(chart.title, 'Sales');
  assert.deepEqual(chart.labels, ['Q1', 'Q2']);
  assert.deepEqual(chart.series[0].values, [10, 25]);
  assert.equal(chart.series[0].color, '#e97132');
  // Comments imported.
  assert.equal(s.comments.length, 1);
  assert.equal(s.comments[0].author, 'Reviewer');
  assert.equal(s.comments[0].text, 'Nice chart!');
  // Renderer produces circular arc corners on roundRect and valid HTML.
  assert.match(shapePath('roundRect', 200, 100, 20), /A20,20/);
  assert.match(slideHtml(deck, s), /Dark Section/);
});
