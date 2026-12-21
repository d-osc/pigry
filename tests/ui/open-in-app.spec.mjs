import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';
import { docxFile, pdfFile, pptxFile, xlsxFile } from './office-fixtures.mjs';

const visiblePane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const strip = (page) => page.getByRole('tablist', { name: 'Open tabs' });
const tabNames = (page) => strip(page).getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label')));
/** The tab of the Editor — "PDF Editor" is a tab of its own. */
const editorTab = (page) => strip(page).getByRole('tab', { name: /– Editor$/ });
/** The row of a file in the Files tree of the Editor in front. */
const row = (page, name) => visiblePane(page).getByRole('button', { name, exact: true });
/** The Editor's file tabs, as its groups hold them. */
const editorTabs = (page) => visiblePane(page).locator('.explorer-tab').evaluateAll((tabs) => tabs.map((tab) => tab.innerText.replace(/\s+/g, ' ').trim()));
const EDITOR = expect.stringMatching(/– Editor$/);
const WINDOW_START = [EDITOR, 'Working changes – Github'];
const OPENED = '.pigry/opened-in-app.json';

/** What a file under .pigry holds, as the applications read it; null when there is none. */
const projectFile = (page, path) => page.evaluate(async (path) => {
  const file = await window.__TAURI_INTERNALS__.invoke('read_worktree_file', { path });
  try { return JSON.parse(file.content); } catch { return null; }
}, path);

/** The Editor on a repository holding an Excel workbook, a Word document, a PowerPoint
 * presentation and a PDF — each the real thing, as the applications' exporters write them. The
 * Editor opens the first file of a repository by itself: here budget.xlsx. */
async function openWithFiles(page) {
  await installBackend(page, { entries: ['budget.xlsx', 'letter.docx', 'plan.pptx', 'manual.pdf'] });
  // The backend lists what the applications keep under .pigry among the files — sorted, so before
  // most of the repository's — and finds a document by that. The test backend lists only the PDF
  // Editor's, so Sheet's, Docs' and Slides' are added here, at every load, after the backend's own.
  await page.addInitScript(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const dirs = ['.pigry/sheets/', '.pigry/docs/', '.pigry/slides/'];
    const files = new Set();
    bridge.invoke = async (cmd, args = {}) => {
      if (cmd === 'write_worktree_file' && dirs.some((dir) => String(args.path).startsWith(dir))) files.add(args.path);
      if (cmd === 'get_file_tree') {
        const tree = await invoke(cmd, args);
        return { ...tree, entries: [...new Set([...tree.entries, ...files])].sort() };
      }
      return invoke(cmd, args);
    };
  });
  await openFixture(page);
  await expect(visiblePane(page).locator('.explorer-tab', { hasText: 'budget.xlsx' })).toBeVisible();
  for (const [path, data] of [['budget.xlsx', xlsxFile()], ['letter.docx', docxFile()], ['plan.pptx', pptxFile()], ['manual.pdf', await pdfFile()]]) {
    await page.evaluate(([path, data]) => window.testBackend.file(path, data), [path, data]);
  }
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('a click on an Excel workbook opens Sheet with it, and a later click opens the same spreadsheet', async ({ page }) => {
  await openWithFiles(page);
  // What the Editor has open before — its file tabs are not the click's to change.
  const before = await editorTabs(page);
  await row(page, 'budget.xlsx').click();
  // In a tab of its own, beside the Editor's: the workbook imported into a spreadsheet named after the file.
  await expect(page.getByTestId('sheet-grid')).toBeVisible();
  expect(await tabNames(page)).toEqual([...WINDOW_START, 'Sheet']);
  expect(await projectFile(page, OPENED)).toEqual({ 'budget.xlsx': 'user/budget' });
  expect(JSON.stringify(await projectFile(page, '.pigry/sheets/user/budget.sheet.json'))).toContain('Revenue');

  // The Editor goes on with what it had — the spreadsheet's file, now first among the files, is
  // not its to show — and the next click opens that spreadsheet again, not a second one.
  await editorTab(page).click();
  expect(await editorTabs(page)).toEqual(before);
  await row(page, 'budget.xlsx').click();
  await expect(page.getByTestId('sheet-grid')).toBeVisible();
  expect(await tabNames(page)).toEqual([...WINDOW_START, 'Sheet']);
  expect(await projectFile(page, OPENED)).toEqual({ 'budget.xlsx': 'user/budget' });
  const spreadsheets = await page.evaluate(async () =>
    (await window.__TAURI_INTERNALS__.invoke('get_file_tree')).entries.filter((path) => path.startsWith('.pigry/sheets/user/')));
  expect(spreadsheets).toEqual(['.pigry/sheets/user/budget.sheet.json']);
});

test('a click on a Word document opens Docs with it', async ({ page }) => {
  await openWithFiles(page);
  const before = await editorTabs(page);
  await row(page, 'letter.docx').click();
  await expect(page.getByTestId('docs-surface')).toBeVisible();
  expect(await tabNames(page)).toEqual([...WINDOW_START, 'Docs']);
  expect(await projectFile(page, OPENED)).toEqual({ 'letter.docx': 'user/letter' });
  expect(JSON.stringify(await projectFile(page, '.pigry/docs/user/letter.doc.json'))).toContain('Hello from Word');

  // The Editor goes on with what it had: the document, now first among the files, is not its to show.
  await editorTab(page).click();
  expect(await editorTabs(page)).toEqual(before);
});

test('a click on a PowerPoint presentation opens Slides with it', async ({ page }) => {
  await openWithFiles(page);
  await row(page, 'plan.pptx').click();
  await expect(page.getByTestId('slide-canvas')).toBeVisible();
  await expect(page.getByTestId('slide-count')).toHaveText('Slide 1 of 1');
  expect(await tabNames(page)).toEqual([...WINDOW_START, 'Slides']);
  expect(await projectFile(page, OPENED)).toEqual({ 'plan.pptx': 'user/plan' });
});

test('a click on a PDF opens the PDF Editor on the file itself', async ({ page }) => {
  await openWithFiles(page);
  await row(page, 'manual.pdf').click();
  await expect(visiblePane(page).locator('.pdf-editor')).toBeVisible();
  await expect(visiblePane(page).locator('.pdf-statusbar__page')).toHaveText('Page 1 of 1');
  expect(await tabNames(page)).toEqual([...WINDOW_START, 'PDF Editor']);
});

test('"Open to the Side" keeps the preview in the Editor, which offers the file to its application', async ({ page }) => {
  await openWithFiles(page);
  await row(page, 'budget.xlsx').focus();
  await page.keyboard.press('Control+Enter');
  const preview = visiblePane(page).locator('.file-viewer--doc');
  await expect(preview).toBeVisible();
  expect(await tabNames(page)).toEqual(WINDOW_START);
  await preview.getByRole('button', { name: 'Open in Sheet' }).click();
  await expect(page.getByTestId('sheet-grid')).toBeVisible();
  expect(await projectFile(page, OPENED)).toEqual({ 'budget.xlsx': 'user/budget' });
});

test('a file its application cannot take opens in the Editor, the reason said', async ({ page }) => {
  await installBackend(page, { entries: ['ghost.xlsx'] });
  await openFixture(page);
  // Listed in the tree, but not on disk any more.
  await row(page, 'ghost.xlsx').click();
  await expect(page.locator('.toast')).toContainText('Could not open ghost.xlsx in Sheet');
  await expect(visiblePane(page).locator('.explorer-tab', { hasText: 'ghost.xlsx' })).toBeVisible();
  expect(await tabNames(page)).toEqual(WINDOW_START);
});
