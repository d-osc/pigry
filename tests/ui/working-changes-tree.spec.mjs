import { expect, test } from '@playwright/test';
import { installBackend, launchFromNewTab } from './backend.mjs';

/** The files of Working changes are listed the way the Editor lists files: a tree of folders and files, each file
 *  with the lines it changed, its status, and a button of its own to stage it or to unstage it. */

const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const group = (page, name) => pane(page).getByRole('region', { name, exact: true });
const row = (scope, path) => scope.locator(`.tree-row[data-path="${path}"]`);
const rows = (scope) => scope.locator('.tree-row');
const fileRows = (scope) => scope.locator('.tree-row:not(.tree-row--folder)');
const pathsOf = (scope) => rows(scope).evaluateAll((nodes) => nodes.map((node) => node.dataset.path));
const filterBox = (page) => pane(page).getByRole('textbox', { name: 'Filter files' });
const calls = (page, cmd) =>
  page.evaluate((cmd) => window.testBackend.calls.filter(({ cmd: asked }) => asked === cmd).map(({ args }) => args), cmd);

const file = (path, status, additions, deletions, staged = false) => ({
  id: `${path}:${staged ? 'staged' : 'unstaged'}`, path,
  name: path.slice(path.lastIndexOf('/') + 1), directory: path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
  status, additions, deletions, staged, untracked: false,
});
const FILES = [
  file('.gitattributes', 'M', 2, 2),
  file('settings.json', 'A', 8, 0),
  file('docs/guide.md', 'M', 3, 1),
  file('docs/deep/nested/notes.md', 'A', 1, 0),
  file('src/components/command-menu.tsx', 'M', 12, 3),
  file('src/lib/commands.ts', 'D', 0, 9),
  file('src/app.ts', 'M', 4, 4, true),
];
const UNSTAGED = FILES.filter(({ staged }) => !staged).map(({ path }) => path);

async function setup(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackend(page, { files: FILES });
  await page.goto('/');
  await launchFromNewTab(page, 'github');
  await pane(page).getByRole('button', { name: /^Working changes/ }).click();
  await expect(group(page, 'Unstaged changes')).toBeVisible();
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the changed files stand in a tree, as the Editor lists files, with their lines and status on the row', async ({ page }) => {
  await setup(page);
  const unstaged = group(page, 'Unstaged changes');
  // Folders stand before files at every level, and a folder with a single folder inside it is one row.
  await expect.poll(() => pathsOf(unstaged)).toEqual([
    'docs', 'docs/deep/nested', 'docs/deep/nested/notes.md', 'docs/guide.md',
    'src', 'src/components', 'src/components/command-menu.tsx', 'src/lib', 'src/lib/commands.ts',
    '.gitattributes', 'settings.json',
  ]);
  await expect(row(unstaged, 'docs/deep/nested')).toContainText('deep/nested');
  await expect(row(unstaged, 'docs/guide.md').locator('.tree-icon')).toBeVisible();

  // What the list said in two lines, the row says on its right: the lines changed, then the status.
  const attributes = row(unstaged, '.gitattributes');
  await expect(attributes.locator('.tree-row__added')).toHaveText('+2');
  await expect(attributes.locator('.tree-row__removed')).toHaveText('−2');
  await expect(attributes.locator('.tree-row__status')).toHaveText('M');
  await expect(row(unstaged, 'src/lib/commands.ts').locator('.tree-row__status')).toHaveText('D');
  // A folder holds files; it has none of that itself.
  await expect(row(unstaged, 'src').locator('.tree-row__status, .tree-row__stats')).toHaveCount(0);

  // The staged file stands in the group of its own.
  const staged = group(page, 'Staged changes');
  await expect.poll(() => pathsOf(staged)).toEqual(['src', 'src/app.ts']);
  await expect(staged.getByRole('button', { name: 'Unstage all' })).toBeVisible();

  // The diff on show falls back to the first file, which stands last in the tree: the list does not scroll to it.
  await expect(unstaged.getByText('Unstaged changes')).toBeInViewport();
  await expect(row(unstaged, 'docs')).toBeInViewport();
});

test('a folder folds away and opens again; the filter keeps what it matches and opens every folder', async ({ page }) => {
  await setup(page);
  const unstaged = group(page, 'Unstaged changes');

  await row(unstaged, 'docs').click();
  await expect(row(unstaged, 'docs/guide.md')).toHaveCount(0);
  await expect(row(unstaged, 'docs/deep/nested')).toHaveCount(0);
  await row(unstaged, 'docs').click();
  await expect(row(unstaged, 'docs/guide.md')).toBeVisible();

  // A folder closed by hand stays closed while the list changes under it…
  await row(unstaged, 'src').click();
  await filterBox(page).fill('settings');
  await expect.poll(() => pathsOf(unstaged)).toEqual(['settings.json']);
  await expect(row(unstaged, 'src')).toHaveCount(0);
  // …and a filter that matches inside it opens it, so that the file can be reached. What is left of the folders
  // on the way is one row, as in the Editor: here "src/components".
  await filterBox(page).fill('command-menu');
  await expect.poll(() => pathsOf(unstaged)).toEqual(['src/components', 'src/components/command-menu.tsx']);
  // The staged group has nothing that matches: it is not shown, and nothing stages it.
  await expect(group(page, 'Staged changes')).toHaveCount(0);

  await filterBox(page).fill('nothing-is-called-this');
  await expect(rows(unstaged)).toHaveCount(0);
  await expect(group(page, 'Staged changes')).toHaveCount(0);
  await expect(pane(page).getByText('No files match this filter')).toBeVisible();
  await filterBox(page).fill('');
  await expect(group(page, 'Staged changes')).toBeVisible();
  await expect(row(unstaged, 'src/components/command-menu.tsx')).toBeVisible();
});

test('the button on a row stages its file, and unstages a staged one, without choosing the file', async ({ page }) => {
  await setup(page);
  const unstaged = group(page, 'Unstaged changes');
  const staged = group(page, 'Staged changes');
  // Until a file is chosen, the diff is that of the first one.
  const diff = page.getByRole('region', { name: 'Diff for .gitattributes' });
  await expect(diff).toBeVisible();

  const guide = row(unstaged, 'docs/guide.md');
  await guide.hover();
  const stage = guide.locator('..').getByRole('button', { name: 'Stage docs/guide.md' });
  await expect(stage).toBeVisible();
  // It is beside the row, not inside it: both are reached with the keyboard, one after the other.
  await guide.focus();
  await page.keyboard.press('Tab');
  await expect(stage).toBeFocused();

  await stage.click();
  await expect.poll(() => calls(page, 'stage_paths')).toEqual([{ paths: ['docs/guide.md'] }]);
  await expect(diff).toBeVisible();

  const app = row(staged, 'src/app.ts');
  await app.hover();
  await app.locator('..').getByRole('button', { name: 'Unstage src/app.ts' }).click();
  await expect.poll(() => calls(page, 'unstage_paths')).toEqual([{ paths: ['src/app.ts'] }]);
  await expect(diff).toBeVisible();
});

test('a row chooses its file for the diff, and Stage all and Unstage all take whole groups', async ({ page }) => {
  await setup(page);
  const unstaged = group(page, 'Unstaged changes');
  const staged = group(page, 'Staged changes');

  await row(unstaged, 'src/components/command-menu.tsx').click();
  await expect(page.getByRole('region', { name: 'Diff for src/components/command-menu.tsx' })).toBeVisible();
  await expect(row(unstaged, 'src/components/command-menu.tsx')).toHaveClass(/tree-row--selected/);

  await unstaged.getByRole('button', { name: 'Stage all' }).click();
  await expect.poll(() => calls(page, 'stage_paths')).toEqual([{ paths: UNSTAGED }]);
  // Everything is staged now: one group lists all of it.
  await expect(unstaged).toHaveCount(0);
  await expect.poll(() => fileRows(staged).count()).toBe(FILES.length);
  await staged.getByRole('button', { name: 'Unstage all' }).click();
  await expect.poll(() => calls(page, 'unstage_paths')).toEqual([{ paths: FILES.map(({ path }) => path) }]);
});
