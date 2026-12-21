import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

/** The Search view of the Editor's side panel, as VS Code's is: the search and replace box above,
 *  what was found under it — a row for every match, under the row of its file. */

const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const title = (page) => pane(page).locator('.explorer-screen__tree .explorer-tree-head > span');
const action = (page, name) => pane(page).locator('.explorer-screen__tree').getByRole('button', { name, exact: true });
const searchBox = (page) => pane(page).getByRole('textbox', { name: 'Search: Type Search Term and press Enter to search' });
const results = (page) => pane(page).getByRole('tree', { name: /^Search/ });
/** What was found, said in a line above the results. */
const summary = (page) => results(page).locator('.search-results__message').first();
const fileRow = (page, path) => results(page).locator(`.search-row--file[title="${path}"]`);
const folderRow = (page, path) => results(page).locator(`.search-row--folder[title="${path}"]`);
const matchRow = (page, path, line) => results(page).locator(`.search-row--match[aria-label="${path}:${line}"]`);
const rows = (page) => results(page).getByRole('treeitem');
/** The Editor's file tabs, as its groups hold them. */
const editorTabs = (page) => pane(page).locator('.explorer-tab').evaluateAll((tabs) => tabs.map((tab) => tab.innerText.replace(/\s+/g, ' ').trim()));
/** The line the editor's cursor is on, as its margin marks it. */
const cursorLine = (page) => pane(page).locator('.monaco-editor .active-line-number').first();
const calls = (page, cmd) =>
  page.evaluate((cmd) => window.testBackend.calls.filter(({ cmd: asked }) => asked === cmd).map(({ args }) => args), cmd);

const FILES = {
  'notes.md': '# Notes\n\nHello world\n',
  'src/app.ts': 'export function greet(name: string) {\n  return `Hello ${name}`;\n}\n',
  'src/lib/util.ts': 'export const HELLO = "hello";\n// hello there\n',
};
const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);
/** The line of the first match of `hello` in each file. */
const FIRST_MATCH = { 'notes.md': 3, 'src/app.ts': 2, 'src/lib/util.ts': 1 };
const ALL_FOUND = '5 results in 3 files - Open in editor - Search with AI';

/** The Editor on a repository of three text files with `hello` in them — five times: one file
 *  holds it twice on one line. */
async function setup(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackend(page, { entries: Object.keys(FILES) });
  await openFixture(page);
  await expect(pane(page).locator('.monaco-editor').first()).toBeVisible();
  await page.evaluate((files) => {
    for (const [path, content] of Object.entries(files)) window.testBackend.text(path, content);
  }, FILES);
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the panel is the Files tree until a query is typed: then it is the Search view, a row for every match under its file', async ({ page }) => {
  await setup(page);
  await expect(title(page)).toHaveText(/files/i);
  await expect(action(page, 'New file')).toBeVisible();
  await expect(pane(page).getByRole('button', { name: 'notes.md', exact: true })).toBeVisible();

  await searchBox(page).fill('hello');
  await expect(title(page)).toHaveText(/search/i);
  await expect(summary(page)).toHaveText(ALL_FOUND);
  // The files one under the other, their folder dimmed after their name and how many matches each
  // holds at the end; under a file, a row by match, the match itself lit in the line.
  await expect(fileRow(page, 'notes.md').locator('.search-row__description')).toHaveCount(0);
  await expect(fileRow(page, 'src/app.ts').locator('.search-row__label')).toHaveText('app.ts');
  await expect(fileRow(page, 'src/app.ts').locator('.search-row__description')).toHaveText('src');
  await expect(fileRow(page, 'src/lib/util.ts').locator('.search-row__badge')).toHaveText('3');
  await expect(matchRow(page, 'src/lib/util.ts', 2)).toContainText('// hello there');
  await expect(matchRow(page, 'src/lib/util.ts', 2).locator('.search-row__match')).toHaveText('hello');
  // A row by match: the line that holds two has two.
  await expect(matchRow(page, 'src/lib/util.ts', 1)).toHaveCount(2);
  await expect(rows(page)).toHaveCount(8);
  // The title offers what a search does, and no longer what the Files tree does.
  for (const name of ['Refresh', 'Clear Search Results', 'Open New Search Editor', 'View as Tree', 'Collapse All']) {
    await expect(action(page, name)).toBeVisible();
  }
  await expect(action(page, 'New file')).toHaveCount(0);
  await expect(pane(page).getByRole('button', { name: 'notes.md', exact: true })).toHaveCount(0);
});

test('Match Case, Match Whole Word and Use Regular Expression narrow what is found; a regular expression that is not one is said', async ({ page }) => {
  await setup(page);
  await searchBox(page).fill('hello');
  await expect(summary(page)).toHaveText(ALL_FOUND);

  // Only the lower case is `hello`: two lines of one file.
  await pane(page).getByRole('checkbox', { name: 'Match Case' }).click();
  await expect(summary(page)).toHaveText(/^2 results in 1 file/);
  await expect(fileRow(page, 'notes.md')).toHaveCount(0);
  await pane(page).getByRole('checkbox', { name: 'Match Case' }).click();
  await expect(summary(page)).toHaveText(ALL_FOUND);

  // `hell` is in every one of them; as a whole word, in none.
  await searchBox(page).fill('hell');
  await expect(summary(page)).toHaveText(ALL_FOUND);
  await pane(page).getByRole('checkbox', { name: 'Match Whole Word' }).click();
  await expect(summary(page)).toHaveText('No results found. Review your configured exclusions and check your gitignore files - Open Settings');
  await expect(rows(page)).toHaveCount(0);
  await pane(page).getByRole('checkbox', { name: 'Match Whole Word' }).click();

  // As a regular expression, the same files as before; one that is not one is said under the box.
  await pane(page).getByRole('checkbox', { name: 'Use Regular Expression' }).click();
  await searchBox(page).fill('hel+o');
  await expect(summary(page)).toHaveText(ALL_FOUND);
  await searchBox(page).fill('hel(');
  await expect(pane(page).getByRole('alert').filter({ hasText: /^Error:/ })).toBeVisible();
  await expect(pane(page).locator('.search-box__field--error')).toBeVisible();
  await expect(rows(page)).toHaveCount(0);
});

test('"Open Settings" of a search that found nothing opens the Settings application', async ({ page }) => {
  await setup(page);
  await searchBox(page).fill('nothing-is-called-this');
  await expect(summary(page)).toHaveText(/- Open Settings$/);
  await summary(page).getByRole('button', { name: 'Open Settings' }).click();
  await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
});

test('`files to include` and `files to exclude` keep the search to some files; "Search again in all files" searches everywhere', async ({ page }) => {
  await setup(page);
  await searchBox(page).fill('hello');
  await expect(summary(page)).toHaveText(ALL_FOUND);
  const lastSearch = (page) => page.evaluate(() => window.testBackend.calls.filter(({ cmd }) => cmd === 'search_worktree').at(-1)?.args);

  // The rows of the patterns are behind `…`.
  await expect(pane(page).getByRole('textbox', { name: 'files to include' })).toHaveCount(0);
  await pane(page).getByRole('button', { name: 'Toggle Search Details' }).click();
  const include = pane(page).getByRole('textbox', { name: 'files to include' });
  const exclude = pane(page).getByRole('textbox', { name: 'files to exclude' });
  await include.fill('*.ts');
  await expect(summary(page)).toHaveText(/^4 results in 2 files/);
  await expect(fileRow(page, 'notes.md')).toHaveCount(0);
  expect(await lastSearch(page)).toMatchObject({ include: '*.ts', exclude: '', useExclusions: true });

  await exclude.fill('src/lib/**');
  await expect(summary(page)).toHaveText(/^1 result in 1 file/);
  await expect(fileRow(page, 'src/app.ts')).toBeVisible();
  await expect(fileRow(page, 'src/lib/util.ts')).toHaveCount(0);

  // Nothing found where it was asked for: searching again looks in every file.
  await include.fill('*.zzz');
  await expect(summary(page)).toHaveText(/No results found.*- Search again in all files$/);
  await summary(page).getByRole('button', { name: 'Search again in all files' }).click();
  await expect(include).toHaveValue('');
  await expect(exclude).toHaveValue('');
  await expect(summary(page)).toHaveText(ALL_FOUND);
  expect(await lastSearch(page)).toMatchObject({ include: '', exclude: '' });
});

test('a click on a match shows it in the editor at its line, one preview at a time; "Open in editor" puts the results in a file', async ({ page }) => {
  await setup(page);
  await searchBox(page).fill('hello');
  await expect(summary(page)).toHaveText(ALL_FOUND);
  const opened = await editorTabs(page);
  // Two files the Editor has not open.
  const closed = Object.keys(FILES).filter((path) => !opened.some((tab) => tab.includes(nameOf(path))));
  const [one, two] = closed;
  const tabOf = (path) => pane(page).locator('.explorer-tab').filter({ hasText: nameOf(path) });

  // A click previews: the file opens where the editor is at the match.
  await matchRow(page, one, FIRST_MATCH[one]).first().click();
  await expect(tabOf(one)).toBeVisible();
  await expect(cursorLine(page)).toHaveText(String(FIRST_MATCH[one]));
  const withOne = await editorTabs(page);
  // The next preview takes the place of the one before, which was not changed.
  await matchRow(page, two, FIRST_MATCH[two]).first().click();
  await expect(tabOf(two)).toBeVisible();
  await expect(tabOf(one)).toHaveCount(0);
  expect((await editorTabs(page)).length).toBe(withOne.length);
  await expect(cursorLine(page)).toHaveText(String(FIRST_MATCH[two]));

  // What was found, as a document of the Editor.
  await summary(page).getByRole('button', { name: 'Open in editor' }).click();
  await expect(pane(page).locator('.explorer-tab').filter({ hasText: 'hello.txt' })).toBeVisible();
  expect(await calls(page, 'write_worktree_file')).toEqual([
    { path: '.pigry/search/hello.txt', content: expect.stringContaining('# Query: hello') },
  ]);
});

test('with a Replace text each match shows what it becomes; one can be replaced, and Replace All asks first, then says what it did', async ({ page }) => {
  await setup(page);
  await searchBox(page).fill('hello');
  await expect(summary(page)).toHaveText(ALL_FOUND);
  const replaceBox = pane(page).getByRole('textbox', { name: /^Replace:/ });
  await replaceBox.fill('hi');
  // Every match: struck through, with what comes after it.
  await expect(results(page).locator('.search-row__replacement')).toHaveText(['hi', 'hi', 'hi', 'hi', 'hi']);

  // The action of one match replaces it where it is, and the match leaves the list.
  await matchRow(page, 'src/lib/util.ts', 2).hover();
  await matchRow(page, 'src/lib/util.ts', 2).getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(rows(page)).toHaveCount(7);
  await expect(summary(page)).toHaveText(/^4 results in 3 files/);
  expect(await calls(page, 'write_worktree_file')).toEqual([
    { path: 'src/lib/util.ts', content: 'export const HELLO = "hello";\n// hi there\n' },
  ]);

  // Replace All asks before it does.
  await pane(page).getByRole('button', { name: 'Replace All', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Replace All' });
  await expect(dialog).toContainText("Replace 4 occurrences across 3 files with 'hi'?");
  await dialog.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(results(page).locator('.search-results__message')).toHaveText("Replaced 4 occurrences across 3 files with 'hi'.");
  await expect(rows(page)).toHaveCount(0);
  const written = await calls(page, 'write_worktree_file');
  expect(written.slice(1).map(({ path }) => path).sort()).toEqual(['notes.md', 'src/app.ts', 'src/lib/util.ts']);
  const lastWrite = (path) => written.filter((call) => call.path === path).at(-1).content;
  expect(lastWrite('notes.md')).toBe('# Notes\n\nhi world\n');
  expect(lastWrite('src/app.ts')).toBe('export function greet(name: string) {\n  return `hi ${name}`;\n}\n');
  // Both of the line that holds two; the one replaced before is not in the list any more.
  expect(lastWrite('src/lib/util.ts')).toBe('export const hi = "hi";\n// hello there\n');
});

test('the results can be seen as a tree of folders and folded step by step, a match can be sent away, and the search cleared', async ({ page }) => {
  await setup(page);
  await searchBox(page).fill('hello');
  await expect(rows(page)).toHaveCount(8);

  // Under their folders: a folder with nothing but a folder in it is one row.
  await action(page, 'View as Tree').click();
  await expect(rows(page)).toHaveCount(10);
  await expect(folderRow(page, 'src')).toContainText('src');
  await expect(folderRow(page, 'src/lib')).toContainText('lib');
  await expect(folderRow(page, 'src').locator('.search-row__badge')).toHaveText('4');

  // Collapse All, a step at a time, as VS Code's: first the matches go — every file closes; then,
  // with a folder under a folder still showing, everything closes.
  await action(page, 'Collapse All').click();
  await expect(rows(page)).toHaveCount(5);
  await action(page, 'Collapse All').click();
  await expect(rows(page)).toHaveCount(2);
  await action(page, 'Expand All').click();
  await expect(rows(page)).toHaveCount(10);
  await action(page, 'View as List').click();
  await expect(rows(page)).toHaveCount(8);

  // A match sent away is not found again for this query — and a file left with nothing goes too.
  await matchRow(page, 'notes.md', 3).hover();
  await matchRow(page, 'notes.md', 3).getByRole('button', { name: 'Dismiss', exact: true }).click();
  await expect(rows(page)).toHaveCount(6);
  await expect(fileRow(page, 'notes.md')).toHaveCount(0);
  await expect(summary(page)).toHaveText(/^4 results in 2 files/);

  // "Clear Search Results": the panel is the Files tree again.
  await action(page, 'Clear Search Results').click();
  await expect(searchBox(page)).toHaveValue('');
  await expect(title(page)).toHaveText(/files/i);
  await expect(action(page, 'New file')).toBeVisible();
  await expect(pane(page).getByRole('button', { name: 'notes.md', exact: true })).toBeVisible();
});
