import { expect, test } from '@playwright/test';
import { installBackend, launchFromNewTab, pickPullRequestRef } from './backend.mjs';

/** The files of a comparison — the full diff of a pull request, or the files two branches differ on — are listed
 *  as the Editor lists files: a tree of folders and files under a filter, each file with its status and its lines. */

const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const row = (scope, path) => scope.locator(`.tree-row[data-path="${path}"]`);
const pathsOf = (scope) => scope.locator('.tree-row').evaluateAll((nodes) => nodes.map((node) => node.dataset.path));

/** Stands in for the patch of a pull request: what GitHub gives of each of its files. */
const PATCH = [
  'diff --git a/tools/doc/README.md b/tools/doc/README.md',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/tools/doc/README.md',
  '@@ -0,0 +1,2 @@',
  '+dcc — the C compiler for DevLang',
  '+built with dcc-cc.cmd',
  'diff --git a/tools/doc/dcc-cc.cmd b/tools/doc/dcc-cc.cmd',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/tools/doc/dcc-cc.cmd',
  '@@ -0,0 +1 @@',
  '+@echo off',
  'diff --git a/tools/doc/tests/hello.c b/tools/doc/tests/hello.c',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/tools/doc/tests/hello.c',
  '@@ -0,0 +1 @@',
  '+int main(void) { return 0; }',
  'diff --git a/src/app.ts b/src/app.ts',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1,2 +1,2 @@',
  ' const a = 1;',
  '-const b = 2;',
  '+const b = 3;',
  'diff --git a/old/name.ts b/src/name.ts',
  'similarity index 100%',
  'rename from old/name.ts',
  'rename to src/name.ts',
  'diff --git a/gone.txt b/gone.txt',
  'deleted file mode 100644',
  '--- a/gone.txt',
  '+++ /dev/null',
  '@@ -1 +0,0 @@',
  '-bye',
].join('\n');

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the full diff of a pull request lists its files as the Editor lists files', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackend(page, { clean: true });
  await page.goto('/');
  await page.evaluate((patch) => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = (cmd, args) => (cmd === 'gh_pr_diff' ? Promise.resolve(patch) : invoke(cmd, args));
  }, PATCH);
  await launchFromNewTab(page, 'github');
  await pane(page).getByRole('button', { name: 'Pull requests', exact: true }).click();
  await pane(page).getByText('Private repository pull request', { exact: true }).first().click();
  await pane(page).getByRole('button', { name: /^Files changed/ }).click();
  await pane(page).getByRole('button', { name: /View full diff/ }).click();

  const dialog = page.getByRole('dialog', { name: 'Full diff · #42' });
  await expect(dialog).toBeVisible();
  // It takes the workbench under the tab strip, the header bar of the window, which stays in view.
  const [strip, box] = await Promise.all([page.locator('.tab-strip').boundingBox(), dialog.boundingBox()]);
  expect(box.y).toBeGreaterThanOrEqual(strip.y + strip.height - 1);
  await expect(page.locator('.tab-strip').getByRole('tab', { name: /Github/ })).toBeInViewport();
  const files = dialog.getByRole('complementary', { name: 'Changed files' });
  await expect(files.getByText('6 changed files')).toBeVisible();
  // Folders before files at every level, and a folder with a single folder inside it as one row: "tools/doc".
  await expect.poll(() => pathsOf(files)).toEqual([
    'src', 'src/app.ts', 'src/name.ts',
    'tools/doc', 'tools/doc/tests', 'tools/doc/tests/hello.c', 'tools/doc/dcc-cc.cmd', 'tools/doc/README.md',
    'gone.txt',
  ]);
  // What became of each file, and the lines of it, as the patch says.
  const readme = row(files, 'tools/doc/README.md');
  await expect(readme.locator('.tree-row__added')).toHaveText('+2');
  await expect(readme.locator('.tree-row__status')).toHaveText('A');
  await expect(row(files, 'src/app.ts').locator('.tree-row__status')).toHaveText('M');
  await expect(row(files, 'src/name.ts').locator('.tree-row__status')).toHaveText('R');
  await expect(row(files, 'gone.txt').locator('.tree-row__status')).toHaveText('D');

  // The first file is on show, and its row says so; another is chosen by its row.
  await expect(readme).toHaveAttribute('aria-current', 'true');
  await expect(dialog.locator('.diff-pane__comparison')).toHaveText('tools/doc/README.md');
  await row(files, 'src/app.ts').click();
  await expect(row(files, 'src/app.ts')).toHaveAttribute('aria-current', 'true');
  await expect(readme).not.toHaveAttribute('aria-current', 'true');
  await expect(dialog.locator('.diff-pane__comparison')).toHaveText('src/app.ts');
  await expect(dialog.locator('.diffstat')).toHaveText('+1−1');

  // A folder folds away, and opens again.
  await row(files, 'tools/doc').click();
  await expect(row(files, 'tools/doc/README.md')).toHaveCount(0);
  await row(files, 'tools/doc').click();
  await expect(readme).toBeVisible();

  // The filter keeps the files it matches, with the folders on the way to them as one row.
  const filter = files.getByRole('textbox', { name: 'Filter files' });
  await filter.fill('hello');
  await expect.poll(() => pathsOf(files)).toEqual(['tools/doc/tests', 'tools/doc/tests/hello.c']);
  await filter.fill('nothing-is-called-this');
  await expect(files.getByText('No files match this filter')).toBeVisible();
  // Escape empties the filter first; only the next one closes the dialog.
  await filter.press('Escape');
  await expect(filter).toHaveValue('');
  await expect(dialog).toBeVisible();
  await expect(readme).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('the compare view of two branches lists their files the same way', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackend(page, {
    clean: true,
    branchComparison: {
      baseOid: '1'.repeat(40),
      compareOid: '2'.repeat(40),
      baseOnly: 0,
      compareOnly: 1,
      files: [
        { path: 'src/components/command-menu.tsx', status: 'A', additions: 84, deletions: 0 },
        { path: 'src/lib/commands.ts', status: 'M', additions: 12, deletions: 3 },
      ],
    },
  });
  await page.goto('/');
  await launchFromNewTab(page, 'github');
  await pane(page).getByRole('button', { name: 'Pull requests', exact: true }).click();
  await pane(page).getByRole('button', { name: 'New pull request' }).first().click();
  await pickPullRequestRef(page, 'Compare branch', 'feat/command-menu');
  await pane(page).getByRole('tab', { name: /Files changed/ }).click();
  await pane(page).getByRole('list', { name: 'Files changed in this pull request' }).getByRole('button').first().click();

  const dialog = page.getByRole('dialog', { name: /← feat\/command-menu$/ });
  await expect(dialog).toBeVisible();
  const files = dialog.getByRole('complementary', { name: 'Changed files' });
  await expect.poll(() => pathsOf(files)).toEqual([
    'src', 'src/components', 'src/components/command-menu.tsx', 'src/lib', 'src/lib/commands.ts',
  ]);
  const menu = row(files, 'src/components/command-menu.tsx');
  await expect(menu.locator('.tree-row__added')).toHaveText('+84');
  await expect(menu.locator('.tree-row__status')).toHaveText('A');
  await expect(menu).toHaveAttribute('aria-current', 'true');

  await row(files, 'src/lib/commands.ts').click();
  await expect(row(files, 'src/lib/commands.ts')).toHaveAttribute('aria-current', 'true');
  await expect(dialog.locator('.diff-pane__comparison')).toHaveText('src/lib/commands.ts');
  await expect(dialog.locator('.diffstat')).toHaveText('+12−3');
});
