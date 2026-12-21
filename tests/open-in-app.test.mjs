import test from 'node:test';
import assert from 'node:assert/strict';
import { appForFile, fileTitle } from '../src/lib/fileApps.ts';

test('a PDF, an Excel workbook, a Word document and a PowerPoint presentation open in their applications; everything else in the editor', () => {
  for (const [path, app] of [
    ['manual.pdf', 'pdf'], ['docs/manual.PDF', 'pdf'],
    ['budget.xlsx', 'sheet'], ['books/2019.xls', 'sheet'], ['macros.xlsm', 'sheet'], ['open.ods', 'sheet'],
    ['letter.docx', 'docs'],
    ['deck.pptx', 'slides'],
  ]) assert.equal(appForFile(path), app, path);
  for (const path of [
    'main.ts', 'README.md', 'data.csv', 'image.png', 'letter.doc', 'deck.ppt', 'noext', 'xlsx', 'a.xlsx/b', '',
  ]) assert.equal(appForFile(path), null, path);
  // The applications' own files — an export saved next to its document, a PDF's copy — are theirs.
  assert.equal(appForFile('.pigry/sheets/user/budget.xlsx'), null);
  assert.equal(appForFile('.pigry/pdf/user/manual.sources/1-manual.pdf'), null);
});

test('a file is called what the document made from it is named: without its folder and its extension', () => {
  assert.equal(fileTitle('docs/Quarterly report.xlsx'), 'Quarterly report');
  assert.equal(fileTitle('letter.docx'), 'letter');
  assert.equal(fileTitle('archive.tar.gz'), 'archive.tar');
  assert.equal(fileTitle('a/b/.hidden'), 'untitled');
});
