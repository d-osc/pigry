// Office files for a test to put in the working tree, built with the applications' own exporters
// as small as they come: an Excel workbook, a Word document and a PowerPoint presentation. Each
// gives base64, as `window.testBackend.file(path, base64)` takes it.
import * as XLSX from 'xlsx';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { markdownToDoc } from '../../src/extensions/docs/docsFormat.ts';
import { docxBytes } from '../../src/extensions/docs/docsDocx.ts';
import { emptyDeck, addSlide } from '../../src/extensions/slides/slides.ts';
import { pptxBytes } from '../../src/extensions/slides/slidesExport.ts';

const base64 = (bytes) => Buffer.from(bytes).toString('base64');

/** budget.xlsx: one sheet "Budget" with Revenue 4200 and Costs 1800. */
export function xlsxFile() {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Revenue', 4200], ['Costs', 1800]]), 'Budget');
  return XLSX.write(book, { type: 'base64', bookType: 'xlsx' });
}

/** letter.docx: a heading "Letter" and a paragraph "Hello from Word". */
export function docxFile() {
  return base64(docxBytes(markdownToDoc('# Letter\n\nHello from Word', 'letter')));
}

/** plan.pptx: one slide titled "Quarterly plan" with the body "Ship the thing". */
export function pptxFile() {
  const deck = emptyDeck('Quarterly');
  deck.slides = [];
  addSlide(deck, 'title-body', undefined, { title: 'Quarterly plan', body: 'Ship the thing' });
  return base64(pptxBytes(deck));
}

/** manual.pdf: one page that says "Read me first". */
export async function pdfFile() {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([420, 280]);
  page.drawText('Read me first', { x: 40, y: 200, size: 24, font: await pdf.embedFont(StandardFonts.Helvetica) });
  return base64(await pdf.save());
}
