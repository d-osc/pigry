import { expect, test } from '@playwright/test';
import fs from 'node:fs/promises';
import { installBackend, openFixture, launchFromNewTab } from './backend.mjs';
import { HARBOUR, zip } from './novel-fixture.mjs';

/** Gives the mock backend a real in-memory worktree: it reads .pigry files back but does not list them, and the shelf is a list. */
async function installWorktree(page) {
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const files = new Map();
    window.__worktree = files;
    window.__binary = new Map();
    bridge.invoke = async (cmd, args = {}) => {
      if (cmd === 'get_file_tree') {
        const base = await invoke(cmd, args);
        return { ...base, entries: [...base.entries, ...files.keys(), ...window.__binary.keys()] };
      }
      if (cmd === 'read_worktree_file' && files.has(args.path)) {
        return { path: args.path, content: files.get(args.path), binary: false, tooLarge: false, language: 'json' };
      }
      if (cmd === 'write_worktree_file') { files.set(args.path, args.content); return null; }
      if (cmd === 'write_worktree_binary') { window.__binary.set(args.path, args.data); return null; }
      if (cmd === 'read_binary_file' && window.__binary.has(args.path)) {
        const data = window.__binary.get(args.path);
        return { data, mime: 'application/octet-stream', size: data.length };
      }
      if (cmd === 'delete_worktree_file') { files.delete(args.path); window.__binary.delete(args.path); return null; }
      return invoke(cmd, args);
    };
  });
}

async function setup(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackend(page);
  await openFixture(page);
  await installWorktree(page);
  await launchFromNewTab(page, 'novel');
  await expect(page.getByRole('heading', { name: 'Novel Maker', level: 1 })).toBeVisible();
  await expect(page.getByText('Your novels appear here')).toBeVisible();
}

/** The file of one novel as [path, novel]: the novel with this title, or the one whose path ends in `path` (a title can change). */
const novelFile = (page, want) => page.evaluate(({ title, path }) => [...window.__worktree.entries()]
  .filter(([p]) => p.endsWith('.novel.json')).map(([p, text]) => [p, JSON.parse(text)])
  .find(([p, novel]) => (title ? novel.title === title : p.endsWith(path))) ?? null, typeof want === 'string' ? { title: want, path: '' } : { title: '', path: want.path });
/** Waits until the file holds what `fn` says of the novel and its path. */
const saved = (page, fn, want) => expect.poll(async () => { try { const found = await novelFile(page, want); return found ? fn(found[1], found[0]) : undefined; } catch { return undefined; } }, { timeout: 8000 });
/** A novel written with the tool the agents use, as the user. */
const seed = (page, novel) => page.evaluate(async (input) => {
  const { NOVEL_TOOLS } = await import('/src/extensions/novel/novelTools.ts');
  const { withCaller } = await import('/src/lib/ownedFiles.ts');
  return NOVEL_TOOLS.find((t) => t.name === 'novel_write').run(withCaller('novel_write', input, 'user'));
}, novel);
const newNovel = async (page, title, author = '') => {
  await page.getByRole('button', { name: 'New novel' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New novel' });
  await dialog.getByLabel('Novel title').fill(title);
  await dialog.getByLabel('Author', { exact: true }).fill(author);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(page.getByTestId('novel-writer')).toBeVisible();
};
const saveState = (page) => page.locator('.dc__save');
const chaptersNav = (page) => page.getByRole('navigation', { name: 'Chapters' });
const position = (page) => page.getByTestId('reader-position');
const percent = (text) => Number(/(\d+)%/.exec(text ?? '')?.[1]);
const MINE = { path: '.pigry/novels/user/mine.novel.json' };

test('start a novel and write chapters: they are saved to the workspace as you type', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: 'New novel' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'New novel' });
  await expect(dialog.getByRole('button', { name: 'Create' })).toBeDisabled();
  await dialog.getByLabel('Novel title').fill('สองฟ้า');
  await dialog.getByLabel('Author', { exact: true }).fill('น้ำฝน');
  await dialog.getByLabel('Genres').fill('โรแมนติก, ดราม่า');
  await dialog.getByRole('button', { name: 'Create' }).click();
  const SKY = 'สองฟ้า';
  // A Thai novel names its chapters in Thai, and counts its words with the dictionary breaker
  await expect(page.getByLabel('Chapter title')).toHaveValue('ตอนที่ 1');
  await page.getByLabel('Chapter text').fill('ฉันรักคุณ\n\nสวัสดีค่ะ');
  await expect(page.getByTestId('chapter-stats')).toContainText('5 words');
  await expect(page.getByTestId('chapter-stats')).toContainText('2 paragraphs');
  await expect(saveState(page)).toHaveText('Unsaved changes');
  await saved(page, (n, path) => [path, n.title, n.author, n.genres, n.chapters[0].title, n.chapters[0].body, n.chapters[0].state, n.chapters[0].by], SKY)
    .toEqual([expect.stringMatching(/^\.pigry\/novels\/user\/novel-[0-9a-z]+\.novel\.json$/), 'สองฟ้า', 'น้ำฝน', ['โรแมนติก', 'ดราม่า'], 'ตอนที่ 1', ['ฉันรักคุณ', 'สวัสดีค่ะ'], 'draft', 'user']);
  await expect(saveState(page)).toHaveText('Saved');

  // a scene break, a note for the author, then the next chapter (Alt+N)
  await page.getByLabel('Chapter text').fill('ฉันรักคุณ\n\nสวัสดีค่ะ\n\n***\n\nเช้าวันรุ่งขึ้น ท้องฟ้าแจ่มใส');
  await page.getByRole('button', { name: 'Note', exact: true }).click();
  await page.getByLabel('Chapter note').fill('The door matters later.');
  await page.keyboard.press('Alt+n');
  await expect(page.getByLabel('Chapter title')).toHaveValue('ตอนที่ 2');
  await page.getByLabel('Chapter text').fill('จดหมายมาถึง');
  await page.getByRole('button', { name: 'Draft', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Final', exact: true })).toBeVisible();
  // drag chapter 2 above chapter 1
  const rows = page.locator('.nv-chapters__row');
  await rows.nth(1).dragTo(rows.nth(0), { targetPosition: { x: 120, y: 4 } });
  await saved(page, (n) => n.chapters.map((c) => [c.title, c.state, c.note, c.body]), SKY).toEqual([
    ['ตอนที่ 2', 'final', undefined, ['จดหมายมาถึง']],
    ['ตอนที่ 1', 'draft', 'The door matters later.', ['ฉันรักคุณ', 'สวัสดีค่ะ', '***', 'เช้าวันรุ่งขึ้น ท้องฟ้าแจ่มใส']],
  ]);
  // the arrows move a chapter back (the tools of a row that is not open show when it is pointed at)
  await rows.nth(1).hover();
  await page.getByRole('button', { name: 'Move chapter 2 up' }).click();
  await expect(chaptersNav(page).getByRole('button', { name: 'Chapter 1: ตอนที่ 1' })).toBeVisible();
  // delete the chapter that is open (the second one): its neighbour opens, and Undo brings it back
  await page.getByRole('button', { name: 'Delete chapter 2' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Chapter deleted' })).toBeVisible();
  await expect(page.getByLabel('Chapter title')).toHaveValue('ตอนที่ 1');
  await page.getByRole('button', { name: 'Undo' }).click();
  await saved(page, (n) => n.chapters.map((c) => c.title), SKY).toEqual(['ตอนที่ 1', 'ตอนที่ 2']);
  // Ctrl+S saves at once
  await chaptersNav(page).getByRole('button', { name: 'Chapter 2: ตอนที่ 2' }).click();
  await expect(page.getByLabel('Chapter title')).toHaveValue('ตอนที่ 2');
  await page.getByLabel('Chapter text').fill('จดหมายมาถึงพร้อมนกพิราบ');
  await expect(saveState(page)).toHaveText('Unsaved changes');
  await page.keyboard.press('Control+s');
  await expect(saveState(page)).toHaveText('Saved');
  await saved(page, (n) => n.chapters[1].body, SKY).toEqual(['จดหมายมาถึงพร้อมนกพิราบ']);
  await expect(page.getByTestId('novel-stats')).toContainText('2 chapters');

  // the shelf shows the book with its author, its size and its status
  await page.getByRole('button', { name: 'Back to the shelf' }).click();
  const book = page.getByTestId('novel-book');
  await expect(book).toHaveCount(1);
  await expect(book).toContainText('สองฟ้า');
  await expect(book).toContainText('น้ำฝน');
  await expect(book).toContainText('2 chapters');
  await expect(book).toContainText('Draft');
  // and the menu returns to the novel that was open last, at the chapter it was left at
  await page.getByRole('button', { name: 'Close Novel Maker' }).click();
  await launchFromNewTab(page, 'novel');
  await expect(page.getByLabel('Chapter title')).toHaveValue('ตอนที่ 2');
});

test('the reader moves through the chapters, keeps the place on this computer and takes the type you choose', async ({ page }) => {
  await setup(page);
  const prose = (n, name) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1} of ${name}. ${'The water was calm and the light held. '.repeat(4)}`).join('\n');
  await seed(page, { name: 'Far Harbour', author: 'Bo Marin', chapters: [{ title: 'Chapter 1', body: prose(2, 'chapter one') }, { title: 'Chapter 2', body: prose(4, 'chapter two') }, { title: 'Chapter 3', body: prose(12, 'chapter three') }] });
  await page.getByRole('button', { name: 'Read Far Harbour' }).click();
  const reader = page.getByTestId('novel-reader');
  await expect(reader).toBeVisible();
  await expect(position(page)).toHaveText('Chapter 1 of 3 · 0%');
  await expect(reader.getByRole('heading', { level: 1 })).toHaveText('Chapter 1');
  await expect(reader.locator('.nv-reader__para')).toHaveCount(2);
  await expect(reader.locator('.nv-reader__para').first()).toContainText('Paragraph 1 of chapter one.');
  await expect(reader.getByRole('button', { name: 'Previous chapter' })).toBeDisabled();
  // → and the buttons move through the book; the place shows at the top
  await page.keyboard.press('ArrowRight');
  await expect(position(page)).toHaveText('Chapter 2 of 3 · 11%');
  await expect(reader.locator('.nv-reader__para')).toHaveCount(4);
  await reader.getByRole('button', { name: 'Next chapter' }).click();
  await expect(position(page)).toHaveText('Chapter 3 of 3 · 33%');
  await expect(reader.getByRole('button', { name: 'Next chapter' })).toBeDisabled();
  // scrolling on reports the first paragraph in view
  await reader.hover();
  await page.mouse.wheel(0, 8000);
  await expect.poll(async () => percent(await position(page).textContent()), { timeout: 6000 }).toBeGreaterThan(33);
  await reader.getByRole('button', { name: 'Previous chapter' }).click();
  await expect(position(page)).toHaveText('Chapter 2 of 3 · 11%');
  // the type: paper, face, width, spacing and size
  await reader.getByRole('button', { name: 'Text settings' }).click();
  const settings = page.getByTestId('reader-settings');
  await settings.getByRole('button', { name: 'Larger text' }).click();
  await settings.getByRole('radio', { name: 'Sepia' }).click();
  await settings.getByRole('radio', { name: 'Serif' }).click();
  await settings.getByRole('radio', { name: 'Wide' }).click();
  await settings.getByRole('radio', { name: 'Relaxed' }).click();
  await expect(reader).toHaveAttribute('data-nv-theme', 'sepia');
  await expect(reader).toHaveAttribute('data-nv-font', 'serif');
  await expect(reader).toHaveAttribute('data-nv-width', 'wide');
  await expect(reader).toHaveAttribute('data-nv-leading', 'relaxed');
  expect(await reader.evaluate((el) => getComputedStyle(el).getPropertyValue('--nv-size').trim())).toBe('20px');
  await settings.getByRole('button', { name: 'Smaller text' }).click();
  expect(await reader.evaluate((el) => getComputedStyle(el).getPropertyValue('--nv-size').trim())).toBe('19px');
  // Escape closes what is open; C opens the contents
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
  await page.keyboard.press('c');
  const contents = page.getByTestId('reader-contents');
  await expect(contents.locator('.nv-toc__item')).toHaveCount(3);
  await contents.getByRole('button', { name: /Chapter 1$/ }).click();
  await expect(position(page)).toHaveText('Chapter 1 of 3 · 0%');
  await expect(contents).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(position(page)).toHaveText('Chapter 2 of 3 · 11%');
  // the settings and the place are kept on this computer, not in the novel file
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('pigry:novel-reader')))).toMatchObject({ theme: 'sepia', size: 19, font: 'serif', width: 'wide', leading: 'relaxed' });
  const [, harbour] = await novelFile(page, 'Far Harbour');
  expect(Object.keys(harbour).sort()).toEqual(['author', 'chapters', 'color', 'created', 'genres', 'id', 'status', 'synopsis', 'title', 'updated', 'version']);
  // back to the shelf: the book shows how far it was read, and Read returns to that chapter with the chosen type
  await page.keyboard.press('Escape');
  const book = page.getByTestId('novel-book');
  await expect(book).toContainText('Far Harbour');
  await expect(book.locator('.nv-progress')).toHaveAttribute('aria-label', '11% read');
  await page.getByRole('button', { name: 'Read Far Harbour' }).click();
  await expect(reader).toHaveAttribute('data-nv-theme', 'sepia');
  await expect(position(page)).toHaveText('Chapter 2 of 3 · 11%');
  // Write goes to the desk of the same novel
  await reader.getByRole('button', { name: 'Write', exact: true }).click();
  await expect(page.getByTestId('novel-writer')).toBeVisible();
  await expect(page.getByLabel('Chapter title')).toHaveValue('Chapter 2');
});

test('import a novel from pasted text, a text file of the workspace and an EPUB file', async ({ page }) => {
  await setup(page);
  const importDialog = () => page.getByRole('dialog', { name: 'Import a novel' });
  const preview = page.getByTestId('import-preview');
  const importButton = () => importDialog().getByRole('button', { name: 'Import', exact: true });
  // Pasted text: the chapters are found, and the title and the author in front of the story, before anything is saved
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(preview).toHaveText('Choose a file, or paste the text.');
  await importDialog().getByRole('radio', { name: 'Pasted text' }).click();
  await importDialog().getByLabel('Story text').fill('สองฟ้า\nเขียนโดย น้ำฝน\n\nตอนที่ 1 ตอนแรก\nเนื้อเรื่องตอนแรก\n\nตอนที่ 2\nเนื้อเรื่องตอนที่สอง');
  await expect(preview).toContainText('2 chapters, split at the chapter titles');
  await expect(importDialog().getByLabel('Novel title')).toHaveValue('สองฟ้า');
  await expect(importDialog().getByLabel('Author', { exact: true })).toHaveValue('น้ำฝน');
  await importDialog().getByLabel('Genres').fill('โรแมนติก');
  await importButton().click();
  // an imported novel is there to be read: it opens in the reader
  await expect(position(page)).toHaveText('Chapter 1 of 2 · 0%');
  await expect(page.getByTestId('novel-reader').getByRole('heading', { level: 1 })).toHaveText('ตอนที่ 1 ตอนแรก');
  await saved(page, (n) => [n.title, n.author, n.genres, n.chapters.map((c) => [c.title, c.state])], 'สองฟ้า').toEqual(['สองฟ้า', 'น้ำฝน', ['โรแมนติก'], [['ตอนที่ 1 ตอนแรก', 'final'], ['ตอนที่ 2', 'final']]]);

  // A .txt file of the workspace
  await page.getByRole('button', { name: 'Back to the shelf' }).click();
  await page.evaluate(() => window.__worktree.set('books/west-wind.txt', 'by Ada Lake\n\nChapter 1\nThe wind rose.\n\nChapter 2\nThe wind fell.'));
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await importDialog().getByRole('radio', { name: 'This workspace' }).click();
  await importDialog().getByLabel('Workspace file').fill('books/west-wind.txt');
  await importDialog().getByRole('button', { name: 'Load' }).click();
  await expect(preview).toContainText('2 chapters, split at the chapter titles');
  await expect(importDialog().getByLabel('Novel title')).toHaveValue('west-wind');
  await expect(importDialog().getByLabel('Author', { exact: true })).toHaveValue('Ada Lake');
  // the split can be changed before importing (as one chapter, its title is the first chapter title)
  await importDialog().getByLabel('Split into chapters').selectOption('whole');
  await expect(preview).toHaveText('1 chapter, as one chapter — 8 words');
  await importDialog().getByLabel('Split into chapters').selectOption('headings');
  await importDialog().getByLabel('Novel title').fill('West Wind');
  await importButton().click();
  await expect(position(page)).toHaveText('Chapter 1 of 2 · 0%');
  await saved(page, (n) => [n.title, n.author, n.chapters.map((c) => c.title)], 'West Wind').toEqual(['West Wind', 'Ada Lake', ['Chapter 1', 'Chapter 2']]);
  await page.getByRole('button', { name: 'Back to the shelf' }).click();

  // An EPUB file from this computer
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await importDialog().getByLabel('File to import').setInputFiles({ name: 'harbour-lights.epub', mimeType: 'application/epub+zip', buffer: Buffer.from(zip(HARBOUR)) });
  await expect(preview).toContainText('4 chapters, as the e-book orders them');
  await expect(importDialog().getByLabel('Novel title')).toHaveValue('Harbour Lights');
  await expect(importDialog().getByLabel('Author', { exact: true })).toHaveValue('Mara Ellison');
  await importButton().click();
  await expect(position(page)).toHaveText('Chapter 1 of 4 · 0%');
  await expect(page.getByTestId('novel-reader')).toContainText('The ferry was late & late again.');
  const [, harbour] = await novelFile(page, 'Harbour Lights');
  expect(harbour.chapters.map((c) => c.title)).toEqual(['Chapter One: The Ferry', 'Part One', 'Part Two', 'Welcome']);
  expect(harbour.chapters.every((c) => c.state === 'final')).toBe(true);

  // a file that is not a story is refused
  await page.getByRole('button', { name: 'Back to the shelf' }).click();
  await expect(page.getByTestId('novel-book')).toHaveCount(3);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await importDialog().getByLabel('File to import').setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgo=', 'base64') });
  await expect(preview).toHaveText('Import a .txt, .md or .epub file.');
  await expect(importButton()).toBeDisabled();
});

test('the shelf searches and filters; details, export and delete change or remove the file', async ({ page }) => {
  await setup(page);
  await seed(page, { name: 'Harbour Lights', author: 'Mara Ellison', genres: ['romance'], status: 'ongoing', chapters: [{ title: 'Chapter 1', body: ['The ferry was late.'] }] });
  await seed(page, { name: 'West Wind', author: 'Ada Lake', status: 'completed', chapters: [{ title: 'Chapter 1', body: ['The wind rose.'] }] });
  const books = page.getByTestId('novel-book');
  const shelf = page.getByTestId('novel-shelf');
  await expect(books).toHaveCount(2);
  await expect(books.filter({ hasText: 'Harbour Lights' })).toContainText('Ongoing');
  await expect(books.filter({ hasText: 'Harbour Lights' })).toContainText('1 chapter · 4 words');
  // "/" searches titles, authors and genres
  await page.keyboard.press('/');
  const search = page.getByLabel('Search novels');
  await expect(search).toBeFocused();
  await search.fill('ada');
  await expect(books).toHaveCount(1);
  await expect(shelf).toContainText('West Wind');
  await search.fill('romance');
  await expect(books).toHaveCount(1);
  await expect(shelf).toContainText('Harbour Lights');
  await search.fill('zzz');
  await expect(page.getByText('No matching results.')).toBeVisible();
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(books).toHaveCount(2);
  await page.getByLabel('Filter by status').selectOption('completed');
  await expect(books).toHaveCount(1);
  await expect(shelf).toContainText('West Wind');
  await page.getByLabel('Filter by status').selectOption('');

  // Details: the title, the synopsis, the status and the cover colour
  await page.getByRole('button', { name: 'Write Harbour Lights' }).click();
  await page.getByRole('button', { name: 'Details' }).click();
  const details = page.getByRole('dialog', { name: 'Novel details' });
  await expect(details.locator('.nv-cover__title')).toHaveText('Harbour Lights');
  await details.getByLabel('Novel title').fill('Harbour Lights at Dawn');
  await details.getByLabel('Synopsis').fill('A keeper and a cartographer.');
  await details.getByLabel('Status').selectOption('completed');
  await details.getByRole('radio', { name: 'Wine' }).click();
  await details.getByRole('button', { name: 'Save' }).click();
  await expect(details).toHaveCount(0);
  await expect(page.locator('.nv-bar__title')).toHaveText('Harbour Lights at Dawn');
  await expect(page.locator('.nv-bar .nv-status')).toHaveText('Completed');
  const harbourFile = { path: '.pigry/novels/user/harbour-lights.novel.json' };
  await saved(page, (n) => [n.title, n.synopsis, n.status, n.color, n.author], harbourFile).toEqual(['Harbour Lights at Dawn', 'A keeper and a cartographer.', 'completed', 'wine', 'Mara Ellison']);

  // Export: a file named after the title
  await page.getByRole('button', { name: 'Export' }).click();
  const exportDialog = page.getByRole('dialog', { name: 'Export' });
  await expect(page.getByTestId('export-size')).toContainText('Harbour Lights at Dawn.txt');
  await exportDialog.getByRole('radio', { name: 'Markdown (.md)' }).click();
  await expect(page.getByTestId('export-size')).toContainText('Harbour Lights at Dawn.md');
  const downloading = page.waitForEvent('download');
  await exportDialog.getByRole('button', { name: 'Export', exact: true }).click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe('Harbour Lights at Dawn.md');
  expect(await fs.readFile(await download.path(), 'utf8')).toContain('# Harbour Lights at Dawn\n\n*by Mara Ellison*\n\n> A keeper and a cartographer.\n\n## Chapter 1\n\nThe ferry was late.');
  await expect(exportDialog).toHaveCount(0);

  // Delete asks first
  await page.getByRole('button', { name: 'Back to the shelf' }).click();
  await page.getByRole('button', { name: 'Delete West Wind' }).click();
  await page.getByRole('button', { name: 'Keep West Wind' }).click();
  await expect(books).toHaveCount(2);
  await page.getByRole('button', { name: 'Delete West Wind' }).click();
  await page.getByRole('button', { name: 'Confirm delete West Wind' }).click();
  await expect(books).toHaveCount(1);
  expect(await page.evaluate(() => [...window.__worktree.keys()].some((path) => path.includes('west-wind')))).toBe(false);
});

test('agent tools write into their own folder, change the open novel at once and open one for the user', async ({ page }) => {
  await setup(page);
  await newNovel(page, 'Mine');
  await page.getByLabel('Chapter text').fill('The first paragraph.');
  await saved(page, (n) => n.chapters[0].body, MINE).toEqual(['The first paragraph.']);
  // Typed a moment ago and not saved yet: the tools save the editor before they read
  await page.getByLabel('Chapter text').fill('The first paragraph.\n\nTyped a moment ago.');
  const result = await page.evaluate(async () => {
    const { NOVEL_TOOLS } = await import('/src/extensions/novel/novelTools.ts');
    const { withCaller } = await import('/src/lib/ownedFiles.ts');
    const call = (name, input) => NOVEL_TOOLS.find((t) => t.name === name).run(withCaller(name, input, 'novel'));
    const written = await call('novel_write', { name: 'Night Ferry', author: 'N. Voice', text: 'Chapter 1\n\nThe boat left at midnight.\n\nChapter 2\n\nIt came back at dawn.' });
    const edited = await call('novel_edit', { name: 'Mine', ops: [{ op: 'append', chapter: 1, text: 'Added by the agent.' }, { op: 'add_chapter', title: 'Chapter 2', body: 'Written by the agent.' }] });
    const read = await call('novel_read', { name: 'Mine', include: 'chapter', chapter: 1 });
    const list = await call('novel_list', {});
    const search = await call('novel_search', { query: 'agent' });
    const exported = await call('novel_export', { name: 'Night Ferry', format: 'md' });
    const bad = await call('novel_edit', { name: 'Mine', ops: [{ op: 'replace', chapter: 1, find: 'nowhere to be found', replace: 'x' }] });
    const missing = await call('novel_read', { name: 'No Such Novel' });
    const unsafe = await call('novel_export', { name: 'Mine', format: 'txt', path: '../outside.txt' });
    // A novel is found by a title in any script, and by its file name; "Untitled" here is another novel's real title
    await call('novel_write', { name: 'Untitled', text: 'Chapter 1\n\nNo name yet.' });
    const thai = await call('novel_write', { name: 'สองฟ้า', text: 'ตอนที่ 1\n\nฝนตกหนักตั้งแต่พลบค่ำ' });
    const byThaiTitle = await call('novel_read', { name: 'สองฟ้า', include: 'chapter', chapter: 1 });
    const byFile = await call('novel_read', { name: 'novel/night-ferry.novel.json', include: 'chapter', chapter: 1 });
    const opened = await call('novel_open', { name: 'Night Ferry', chapter: '2', view: 'read' });
    return { written, edited, read, list, search, exported, bad, missing, unsafe, thai, byThaiTitle, byFile, opened };
  });
  expect(result.written).toContain('saved .pigry/novels/novel/night-ferry.novel.json');
  expect(result.edited).toContain('saved .pigry/novels/user/mine.novel.json');
  expect(result.read).toContain('    1. The first paragraph.\n    2. Typed a moment ago.\n    3. Added by the agent.');
  expect(result.list).toContain('user/mine');
  expect(result.list).toContain('novel/night-ferry');
  expect(result.search).toContain('paragraph(s) with "agent":\nuser/mine - chapter 1 ');
  expect(result.search).toContain('¶3: Added by the agent.');
  expect(result.search).toContain('user/mine - chapter 2 ');
  expect(result.search).toContain('¶1: Written by the agent.');
  expect(result.exported).toBe('saved .pigry/novels/novel/night-ferry.md.');
  expect(result.bad).toMatch(/^error: op 1 \(replace\): .* has no paragraph containing "nowhere to be found"/);
  expect(result.missing).toMatch(/^error: /);
  expect(result.unsafe).toMatch(/^error: path must stay inside \.pigry\//);
  expect(result.thai).toMatch(/^saved \.pigry\/novels\/novel\/novel-[0-9a-z]+\.novel\.json\n"สองฟ้า" \[draft\]/);
  expect(result.byThaiTitle).toContain('    1. ฝนตกหนักตั้งแต่พลบค่ำ');
  expect(result.byThaiTitle).not.toContain('No name yet.');
  expect(result.byFile).toContain('    1. The boat left at midnight.');
  expect(result.opened).toBe('opened "novel/night-ferry" in the Novel Maker menu (the reader) at chapter 2 "Chapter 2"');
  expect(await page.evaluate(() => window.__worktree.get('.pigry/novels/novel/night-ferry.md'))).toContain('# Night Ferry\n\n*by N. Voice*');
  // the novel the agent opened is in the reader at its second chapter
  await expect(page.getByTestId('novel-reader')).toBeVisible();
  await expect(position(page)).toHaveText('Chapter 2 of 2 · 50%');
  await expect(page.getByTestId('novel-reader')).toContainText('It came back at dawn.');
  // what was typed and what the agent added are both in the user's file
  await saved(page, (n) => n.chapters.map((c) => [c.title, c.body, c.by]), MINE).toEqual([['Chapter 1', ['The first paragraph.', 'Typed a moment ago.', 'Added by the agent.'], 'novel'], ['Chapter 2', ['Written by the agent.'], 'novel']]);
  // the user's novel is back at its desk with the chapter the agent wrote
  await page.getByRole('button', { name: 'Back to the shelf' }).click();
  await page.getByRole('button', { name: 'Write Mine' }).click();
  await expect(chaptersNav(page).getByRole('button', { name: 'Chapter 2: Chapter 2' })).toBeVisible();
});
