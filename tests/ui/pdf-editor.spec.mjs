/** The PDF Editor against the test backend: open a PDF of the repository, mark it up, arrange its pages, save, and come
 *  back to the draft. With HELP_CAPTURE=1 it also takes the picture of the in-app guide (public/help/pdf.jpg). */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { demoTree } from '../../src/lib/demoWorkspace.ts';
import { installBackend, launchFromNewTab, openFixture } from './backend.mjs';

const FILE = 'docs/report.pdf';
const visible = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const editorOf = (page) => visible(page).locator('.pdf-editor');
const pageCounter = (page) => editorOf(page).locator('.pdf-statusbar__page');
const properties = (page) => editorOf(page).locator('.pdf-props__head strong');
const callsOf = (page, cmd) => page.evaluate((cmd) => window.testBackend.calls.filter((call) => call.cmd === cmd).map((call) => call.args), cmd);

/** Three pages of a report, as the bytes of the file in base64. */
async function reportPdf() {
  const pdf = await PDFDocument.create();
  pdf.setTitle('Quarterly report');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const heading = await pdf.embedFont(StandardFonts.TimesRomanBoldItalic);
  [1, 2, 3].forEach((number) => {
    const page = pdf.addPage([595.28, 841.89]);
    page.drawText(`Quarterly report`, { x: 56, y: 790, size: 24, font: heading, color: rgb(0.13, 0.18, 0.26) });
    page.drawText(`Page ${number} of 3`, { x: 56, y: 764, size: 10, font, color: rgb(0.4, 0.43, 0.48) });
    const body = 'The quarterly review covers revenue, costs and the work each team delivered. Every figure is compared with the previous quarter, and a variance above five percent is explained in a note under its table.';
    page.drawText(body, { x: 56, y: 730, size: 11, font, maxWidth: 480, lineHeight: 16 });
    page.drawRectangle({ x: 56, y: 470, width: 480, height: 110, borderColor: rgb(0.82, 0.84, 0.87), borderWidth: 1 });
    page.drawText('Region', { x: 70, y: 560, size: 10, font: bold });
    page.drawText('Revenue', { x: 300, y: 560, size: 10, font: bold });
    page.drawText('Change', { x: 440, y: 560, size: 10, font: bold });
    [['North', '1.24 M', '+8.1 %'], ['South', '986 K', '+3.4 %'], ['Asia-Pacific', '712 K', '+11.9 %']].forEach(([region, revenue, change], index) => {
      page.drawText(region, { x: 70, y: 536 - index * 20, size: 10, font });
      page.drawText(revenue, { x: 300, y: 536 - index * 20, size: 10, font });
      page.drawText(change, { x: 440, y: 536 - index * 20, size: 10, font });
    });
    page.drawText('Revenue grew in every region. The largest contribution came from renewals, followed by two enterprise accounts that signed in the last month of the quarter.', { x: 56, y: 430, size: 11, font, maxWidth: 480, lineHeight: 16 });
    page.drawText(number < 3 ? 'Prepared by the finance team. Figures are provisional until the audit closes.' : 'End of report.', { x: 56, y: 60, size: 9, font, color: rgb(0.4, 0.43, 0.48) });
  });
  return Buffer.from(await pdf.save()).toString('base64');
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

/** The repository with the report, and the editor open on its start page. */
/** The repository with the report, and the editor open on its start page. Hands back the report's bytes in base64. */
async function openEditor(page, { report = true } = {}) {
  await installBackend(page, { entries: [...demoTree.entries, ...(report ? [FILE] : [])] });
  await page.goto('/');
  const bytes = await reportPdf();
  if (report) await page.evaluate((data) => window.testBackend.file('docs/report.pdf', data), bytes);
  await launchFromNewTab(page, 'pdf');
  await expect(editorOf(page)).toBeVisible();
  return bytes;
}

/** Brings the tool of `name` to the hand. */
const pick = (page, name) => editorOf(page).getByRole('button', { name, exact: true }).click();
/** The tool bar, where the look of the next mark is chosen (the panel beside the page has colours of its own). */
const tools = (page) => editorOf(page).getByRole('toolbar', { name: 'PDF Editor tools' });

/** The place on the n-th page (0 is the first) at a share of its width and height. */
const at = (box, x, y) => ({ x: box.x + box.width * x, y: box.y + box.height * y });

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
}

const click = (page, at) => page.mouse.click(at.x, at.y);

/** Waits for the first page to be drawn by pdf.js. */
async function settled(page) {
  await expect(editorOf(page).locator('.pdf-page').first()).toBeVisible();
  await page.waitForTimeout(700);
}

test('a PDF of the repository opens, takes a highlight and text, saves a PDF with them drawn in, and stays as a draft', async ({ page }) => {
  const report = await openEditor(page);
  // The start page lists the PDFs of the repository.
  await editorOf(page).getByRole('button', { name: /^report\.pdf/ }).click();
  await expect(pageCounter(page)).toHaveText('Page 1 of 3');
  await expect(editorOf(page).locator('.pdf-thumb')).toHaveCount(3);
  await settled(page);

  // A highlight across a line.
  await pick(page, 'Highlight');
  const paper = await editorOf(page).locator('.pdf-page').first().boundingBox();
  await drag(page, at(paper, 0.12, 0.17), at(paper, 0.8, 0.21));
  await expect(properties(page)).toHaveText('Highlight');
  await expect(editorOf(page).locator('.pdf-save-state--dirty')).toHaveText('Not saved as a PDF yet');

  // Text where the page is clicked, in Thai and English (the page is measured again: the panel beside it took room).
  await pick(page, 'Text');
  const before = await editorOf(page).locator('.pdf-page').first().boundingBox();
  await click(page, at(before, 0.12, 0.36));
  const typing = editorOf(page).getByRole('textbox', { name: 'Text on the page' });
  await expect(typing).toBeVisible();
  await typing.fill('สรุป: รายได้ทุกภูมิภาคเติบโต Review by Friday');
  await typing.press('Control+Enter');
  await expect(typing).toHaveCount(0);
  await expect(properties(page)).toHaveText('Text');
  await expect(editorOf(page).getByRole('textbox', { name: 'Text', exact: true })).toHaveValue('สรุป: รายได้ทุกภูมิภาคเติบโต Review by Friday');

  // A page is duplicated from the list.
  await editorOf(page).locator('.pdf-thumb').first().hover();
  await editorOf(page).getByRole('button', { name: 'Duplicate page 1' }).click();
  await expect(pageCounter(page)).toHaveText('Page 1 of 4');

  // The draft saves by itself, under the private storage of the project.
  await expect(editorOf(page).locator('.pdf-save-state--draft')).toHaveText('Draft saved', { timeout: 8000 });
  const written = await callsOf(page, 'write_worktree_file');
  expect(written.some((call) => call.path === '.pigry/pdf/user/report.pdf.json')).toBe(true);
  // …the file it shows is copied beside it (written in pieces to a file beside its place, which is then moved there).
  const copied = (await callsOf(page, 'write_worktree_binary_chunk')).some((call) => call.path === '.pigry/pdf/user/report.sources/1-report.pigry-save.pdf');
  expect(copied).toBe(true);
  expect((await callsOf(page, 'finish_worktree_pdf')).some((call) => call.path === '.pigry/pdf/user/report.sources/1-report.pdf')).toBe(true);
  expect(await page.evaluate(() => window.testBackend.file('.pigry/pdf/user/report.sources/1-report.pdf'))).toBe(report);

  // Undo takes the page back, redo brings it again.
  await page.keyboard.press('Control+z');
  await expect(pageCounter(page)).toHaveText('Page 1 of 3');
  await page.keyboard.press('Control+Shift+z');
  await expect(pageCounter(page)).toHaveText('Page 1 of 4');

  // Save proposes a name beside the original, and writes the marks into the pages of a new file.
  await page.keyboard.press('Control+s');
  const dialog = page.getByRole('dialog', { name: 'Save as' });
  await expect(dialog.getByRole('textbox', { name: 'File name' })).toHaveValue('docs/report-edited.pdf');
  await dialog.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(editorOf(page).locator('.pdf-save-state').first()).toHaveText('Saved', { timeout: 8000 });
  const saved = await page.evaluate(() => window.testBackend.file('docs/report-edited.pdf'));
  expect(saved.startsWith('JVBERi0')).toBe(true);
  const pdf = await PDFDocument.load(Buffer.from(saved, 'base64'));
  expect(pdf.getPageCount()).toBe(4);
  expect(pdf.getTitle()).toBe('Quarterly report');
  const streams = pdf.getPage(0).node.Contents();
  const context = pdf.context;
  const text = Array.from({ length: streams.size() }, (_, index) => new TextDecoder('latin1').decode(context.lookup(streams.get(index)).getContents())).join('\n');
  expect(text).toMatch(/BT\n/);
  expect(text).toMatch(/\] TJ/);
  expect(text).toMatch(/ gs\n/);

  // The document is closed: its draft is listed, and both the PDF it came from and the one it was saved as show it.
  const closeDocument = async () => {
    await editorOf(page).getByRole('button', { name: 'File' }).click();
    await editorOf(page).getByRole('menuitem', { name: 'Close document' }).click();
    await expect(editorOf(page).locator('.pdf-start')).toBeVisible();
  };
  const drafts = editorOf(page).getByRole('region', { name: 'Drafts' });
  await closeDocument();
  await expect(drafts.locator('.pdf-list__row')).toHaveCount(1);
  await expect(drafts.locator('.pdf-list__row')).toContainText('saved as docs/report-edited.pdf');
  await expect(editorOf(page).locator('.pdf-list__item[title="docs/report.pdf"]')).toContainText('has a draft');
  await expect(editorOf(page).locator('.pdf-list__item[title="docs/report-edited.pdf"]')).toContainText('has a draft');

  // The file that was saved is the same work: opened from the list, it comes back with its marks (the duplicated page
  // carries a copy of those that were on it), not as a flat copy.
  await editorOf(page).locator('.pdf-list__item[title="docs/report-edited.pdf"]').click();
  await expect(pageCounter(page)).toHaveText('Page 1 of 4');
  await expect(editorOf(page).locator('.pdf-facts dd').last()).toHaveText('4');
  await expect(editorOf(page).locator('.pdf-menubar .pdf-save-state')).toHaveText('Saved', { timeout: 8000 });

  // And from its draft.
  await closeDocument();
  await drafts.locator('.pdf-list__item').click();
  await expect(pageCounter(page)).toHaveText('Page 1 of 4');
  await expect(editorOf(page).locator('.pdf-facts dd').last()).toHaveText('4');
  await expect(editorOf(page).locator('.pdf-menubar .pdf-save-state')).toHaveText('Saved', { timeout: 8000 });
});

test('a new document starts from a blank page, takes a shape, and is kept as a draft of its own', async ({ page }) => {
  await openEditor(page, { report: false });
  await editorOf(page).getByRole('button', { name: 'New document' }).click();
  const dialog = page.getByRole('dialog', { name: 'New document' });
  await dialog.getByRole('textbox', { name: 'Title' }).fill('Release checklist');
  await dialog.getByRole('combobox', { name: 'Page size' }).selectOption('letter');
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(pageCounter(page)).toHaveText('Page 1 of 1');
  await settled(page);

  await pick(page, 'Rectangle');
  const paper = await editorOf(page).locator('.pdf-page').first().boundingBox();
  await drag(page, at(paper, 0.2, 0.2), at(paper, 0.7, 0.4));
  await expect(properties(page)).toHaveText('Rectangle');
  await expect(tools(page).getByRole('radiogroup', { name: 'Colour' }).getByRole('radio', { checked: true })).toHaveAttribute('aria-label', '#1f2328');

  // Page ▸ Blank page after this page adds a second one, of the same size.
  await editorOf(page).getByRole('button', { name: 'Page', exact: true }).click();
  await editorOf(page).getByRole('menuitem', { name: 'Blank page after this page' }).click();
  await expect(pageCounter(page)).toHaveText('Page 1 of 2');
  await editorOf(page).getByRole('button', { name: 'Next page' }).click();
  await expect(pageCounter(page)).toHaveText('Page 2 of 2');
  await editorOf(page).getByRole('button', { name: 'Deselect' }).click();
  await expect(editorOf(page).locator('.pdf-facts dd').nth(1)).toHaveText('612 × 792 pt');

  await expect(editorOf(page).locator('.pdf-save-state--draft')).toHaveText('Draft saved', { timeout: 8000 });
  await editorOf(page).getByRole('button', { name: 'File' }).click();
  await editorOf(page).getByRole('menuitem', { name: 'Close document' }).click();
  const row = editorOf(page).locator('.pdf-list__row').filter({ hasText: 'Release checklist' });
  await expect(row).toContainText('not saved as a PDF yet');
  await row.locator('.pdf-list__item').click();
  await expect(pageCounter(page)).toHaveText('Page 1 of 2');
  await expect(editorOf(page).locator('.pdf-facts dd').last()).toHaveText('1');

  // Removed after a confirmation: the copy and the images go with it.
  await editorOf(page).getByRole('button', { name: 'File' }).click();
  await editorOf(page).getByRole('menuitem', { name: 'Close document' }).click();
  await editorOf(page).locator('.pdf-list__row').filter({ hasText: 'Release checklist' }).hover();
  await editorOf(page).getByRole('button', { name: 'Remove the draft Release checklist' }).click();
  await page.getByRole('dialog', { name: 'Remove the draft "Release checklist"?' }).getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(editorOf(page).locator('.pdf-list__row').filter({ hasText: 'Release checklist' })).toHaveCount(0, { timeout: 8000 });
  expect((await callsOf(page, 'delete_worktree_file')).some((call) => call.path === '.pigry/pdf/user/release-checklist.pdf.json')).toBe(true);
  expect((await callsOf(page, 'delete_worktree_folder')).some((call) => call.path === '.pigry/pdf/user/release-checklist.sources')).toBe(true);
});

test('a PDF of the Files tree opens in the PDF Editor; previewed to the side, it offers the editor', async ({ page }) => {
  await installBackend(page, { entries: [...demoTree.entries, FILE] });
  // The page is loaded first: the files of the test live in it.
  await openFixture(page);
  await page.evaluate((data) => window.testBackend.file('docs/report.pdf', data), await reportPdf());
  // A click opens the editor on the file.
  const report = () => visible(page).getByRole('button', { name: 'report.pdf', exact: true });
  await report().click();
  await expect(editorOf(page)).toBeVisible();
  await expect(pageCounter(page)).toHaveText('Page 1 of 3');

  // Opened to the side, the file is only previewed — with the way to the editor.
  await page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab', { name: /– Editor$/ }).click();
  await report().focus();
  await page.keyboard.press('Control+Enter');
  await expect(visible(page).locator('.file-viewer--pdf')).toBeVisible();
  await visible(page).getByRole('button', { name: 'Edit in PDF Editor' }).click();
  await expect(editorOf(page)).toBeVisible();
});

/** The picture of the in-app guide: a report page with marks over it and the properties of one of them. The places are
 *  shares of the page, taken from the layout of the report above (842 pt tall): a line of its first paragraph at 0.14,
 *  the space under it from 0.18, the table from 0.31 to 0.44. */
test('the picture of the guide', async ({ page }) => {
  test.skip(!process.env.HELP_CAPTURE, 'run with HELP_CAPTURE=1');
  await page.setViewportSize({ width: 1440, height: 860 });
  await openEditor(page);
  await editorOf(page).getByRole('button', { name: /^report\.pdf/ }).click();
  await expect(pageCounter(page)).toHaveText('Page 1 of 3');
  await settled(page);
  const paper = await editorOf(page).locator('.pdf-page').first().boundingBox();

  await pick(page, 'Highlight');
  await drag(page, at(paper, 0.092, 0.138), at(paper, 0.80, 0.157));

  await pick(page, 'Text');
  await editorOf(page).getByRole('combobox', { name: 'Text size' }).selectOption('12');
  await click(page, at(paper, 0.094, 0.268));
  const typing = editorOf(page).getByRole('textbox', { name: 'Text on the page' });
  await typing.fill('Ask finance for the date of the audit.');
  await typing.press('Control+Enter');

  // A tool that draws lets go of what was selected: the colour chosen now is for the arrow, not for the text before.
  await pick(page, 'Arrow');
  await expect(properties(page)).toHaveText('report');
  await tools(page).getByRole('radio', { name: '#e5534b' }).click();
  await drag(page, at(paper, 0.585, 0.262), at(paper, 0.72, 0.300));

  await pick(page, 'Rectangle');
  await tools(page).getByRole('radio', { name: '#0969da' }).click();
  await drag(page, at(paper, 0.085, 0.300), at(paper, 0.905, 0.448));
  await expect(properties(page)).toHaveText('Rectangle');
  await expect(editorOf(page).locator('.pdf-save-state--draft')).toHaveText('Draft saved', { timeout: 8000 });
  fs.mkdirSync('public/help', { recursive: true });
  await page.screenshot({ path: path.join('public/help', 'pdf.jpg'), type: 'jpeg', quality: 82 });
});
