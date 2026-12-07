import { expect, test } from '@playwright/test';
import { demoCommitDetail, demoHistory } from '../../src/lib/demoWorkspace.ts';
import { installBackend, launchFromNewTab } from './backend.mjs';

/** The Commit graph: the details of the selected commit dock at the bottom of the screen. The list
 * above keeps every row, the selected row stays in view, and the panel keeps its height. */

const commits = demoHistory.commits;
/** How many rows the list shows before it ends with a Show more button. */
const PAGE = 200;
/** More commits than the list shows at once: the demo commits again, under other oids. */
const longHistory = {
  ...demoHistory,
  total: PAGE + 5,
  commits: [
    ...commits,
    ...Array.from({ length: PAGE + 5 - commits.length }, (_, i) => {
      const commit = commits[i % commits.length];
      return { ...commit, oid: `${commit.oid.slice(0, 33)}${String(i).padStart(7, '0')}`, isHead: false };
    }),
  ],
};
const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const list = (page) => pane(page).locator('.commit-history__table');
const rows = (page) => list(page).locator('.commit-row--clickable');
const detail = (page) => pane(page).getByRole('complementary', { name: 'Commit details' });
const handle = (page) => detail(page).getByRole('separator', { name: 'Resize commit details' });
const status = (page) => pane(page).locator('.status-bar');
/** A file of a commit, as the backend describes it. */
const file = (path, status, additions, deletions) => ({
  path,
  status,
  additions,
  deletions,
  name: path.slice(path.lastIndexOf('/') + 1),
  directory: path.slice(0, Math.max(0, path.lastIndexOf('/'))),
});
/** Files in nested folders, and the rows the tree lists them as: folders first, a chain of single
 *  folders in one row, the files of a folder under it. */
const nestedFiles = [
  file('README.md', 'M', 4, 1),
  file('package.json', 'A', 2, 0),
  file('docs/README.md', 'M', 1, 1),
  file('examples/export-api-imports/export-interop.md', 'M', 1, 1),
  file('src/devlang/interop.rs', 'D', 0, 80),
  file('src/devlang/npm/install.js', 'R', 6, 6),
];
const nestedRows = [
  'docs',
  'README.md',
  'examples/export-api-imports',
  'export-interop.md',
  'src/devlang',
  'npm',
  'install.js',
  'interop.rs',
  'package.json',
  'README.md',
];
const tree = (page) => detail(page).locator('.commit-detail__filenav .file-tree');
const treeRow = (page, path) => tree(page).locator(`.tree-row[data-path="${path}"]`);
const diffPath = (page) => detail(page).locator('.commit-detail__diffbar-path');

/** The Commit graph of the fixture repository, where every commit has its own details. */
async function openGraph(
  page,
  viewport = { width: 1280, height: 800 },
  history = demoHistory,
  detailOf = demoCommitDetail,
) {
  await page.setViewportSize(viewport);
  await installBackend(page);
  await page.goto('/');
  const details = Object.fromEntries(history.commits.map((commit) => [commit.oid, detailOf(commit.oid)]));
  await page.evaluate(
    ({ all, history }) => {
      const bridge = window.__TAURI_INTERNALS__;
      const invoke = bridge.invoke;
      bridge.invoke = (command, args) => {
        if (command === 'get_commit_history') return Promise.resolve(history);
        if (command === 'get_commit_detail') return Promise.resolve(all[args.oid]);
        return invoke(command, args);
      };
    },
    { all: details, history },
  );
  await launchFromNewTab(page, 'github');
  await pane(page).getByRole('button', { name: 'Commit graph', exact: true }).click();
  await expect(rows(page)).toHaveCount(Math.min(history.commits.length, PAGE));
}

/** The list shows the row in its whole height, below its sticky header. */
async function expectRowInView(page, index) {
  const [row, box] = await Promise.all([rows(page).nth(index).boundingBox(), list(page).boundingBox()]);
  expect(row.y, 'row top').toBeGreaterThanOrEqual(box.y + 32);
  expect(row.y + row.height, 'row bottom').toBeLessThanOrEqual(box.y + box.height + 1);
}

/** Drags the top edge of the details by dy px: up (negative) makes the details taller. */
async function dragDetails(page, dy, steps = 6) {
  const bar = await handle(page).boundingBox();
  const x = bar.x + bar.width / 2;
  const y = bar.y + bar.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + dy, { steps });
  await page.mouse.up();
}

const detailHeight = async (page) => (await detail(page).boundingBox()).height;

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the details of a selected commit dock at the bottom, and the list keeps its rows', async ({ page }) => {
  await openGraph(page);
  const full = (await list(page).boundingBox()).height;
  await rows(page).nth(1).click();
  await expect(detail(page)).toBeVisible();
  await expect(detail(page).locator('.commit-detail__title')).toHaveText(commits[1].summary);

  // Under the list, down to the status bar.
  const [table, panel, bar] = await Promise.all([
    list(page).boundingBox(),
    detail(page).boundingBox(),
    status(page).boundingBox(),
  ]);
  expect(panel.y).toBeGreaterThanOrEqual(table.y + table.height - 1);
  expect(bar.y - (panel.y + panel.height)).toBeLessThan(8);
  expect(panel.height).toBe(280);
  // The list gave up that room…
  expect(table.height).toBeLessThan(full);
  // …and the row after the selected one follows it directly: nothing opens between them.
  const [second, third] = await Promise.all([rows(page).nth(1).boundingBox(), rows(page).nth(2).boundingBox()]);
  expect(Math.abs(third.y - (second.y + second.height))).toBeLessThan(1);

  // Another commit opens in the panel where it is.
  await rows(page).nth(3).click();
  await expect(detail(page).locator('.commit-detail__title')).toHaveText(commits[3].summary);
  expect((await detail(page).boundingBox()).y).toBe(panel.y);
  await expect(rows(page).nth(1)).not.toHaveClass(/commit-row--selected/);
  await expect(rows(page).nth(3)).toHaveClass(/commit-row--selected/);

  // The selected row again, or the close button, puts the list back to its full height.
  await rows(page).nth(3).click();
  await expect(detail(page)).toHaveCount(0);
  expect((await list(page).boundingBox()).height).toBeCloseTo(full, 0);
  await rows(page).nth(2).click();
  await detail(page).getByRole('button', { name: 'Close commit details' }).click();
  await expect(detail(page)).toHaveCount(0);
  expect((await list(page).boundingBox()).height).toBeCloseTo(full, 0);

  // The row is a button, so the keyboard closes the details the same way.
  await rows(page).nth(4).click();
  await expect(detail(page)).toBeVisible();
  await rows(page).nth(4).press('Space');
  await expect(detail(page)).toHaveCount(0);
});

test('a row low in the list stays in view when the details open under it, and when they grow', async ({ page }) => {
  await openGraph(page, { width: 1280, height: 620 });
  await rows(page).nth(8).click();
  await expect(detail(page)).toBeVisible();
  await expectRowInView(page, 8);

  // The Changes tab makes the details taller; the list keeps room for rows of its own.
  await detail(page).getByRole('button', { name: /^Changes/ }).click();
  await expect(detail(page)).toHaveClass(/commit-detail--tall/);
  const [table, panel] = await Promise.all([list(page).boundingBox(), detail(page).boundingBox()]);
  expect(panel.height).toBeGreaterThan(280);
  expect(table.height).toBeGreaterThanOrEqual(120);
  await expectRowInView(page, 8);
});

test('the panel keeps the height it was dragged to from one commit to the next', async ({ page }) => {
  await openGraph(page);
  await rows(page).first().click();
  await expect(detail(page)).toBeVisible();
  const before = await detailHeight(page);
  await dragDetails(page, -60);
  await expect.poll(() => detailHeight(page)).toBe(before + 60);

  // Another commit opens in a panel of that height, on its Overview as every commit does.
  await rows(page).nth(2).click();
  await expect(detail(page).locator('.commit-detail__title')).toHaveText(commits[2].summary);
  expect(await detailHeight(page)).toBe(before + 60);
  await expect(detail(page).getByRole('button', { name: 'Overview' })).toHaveClass(/commit-detail__tab--active/);

  // A double-click on the handle gives the height back to the tab.
  await handle(page).dblclick();
  await expect.poll(() => detailHeight(page)).toBe(before);
});

test('details dragged past what the list gives up follow the pointer back down', async ({ page }) => {
  await openGraph(page);
  await rows(page).first().click();
  await expect(detail(page)).toBeVisible();
  const bar = await handle(page).boundingBox();
  const x = bar.x + bar.width / 2;
  const y = bar.y + bar.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  // Far past what the list gives up: the list is down to what it keeps.
  await page.mouse.move(x, y - 400, { steps: 8 });
  await expect.poll(async () => Math.round((await list(page).boundingBox()).height)).toBe(120);
  const held = await detailHeight(page);
  expect(held).toBeGreaterThan(280);

  // Back down, the details shrink at once with the pointer.
  await page.mouse.move(x, y - 340, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await detailHeight(page)) - held)).toBe(-60);
});

test('a Show more button above the details leaves the list its room', async ({ page }) => {
  await openGraph(page, { width: 1280, height: 620 }, longHistory);
  await rows(page).nth(5).click();
  await expect(detail(page).locator('.commit-detail__title')).toHaveText(commits[5].summary);
  await expect(pane(page).getByRole('button', { name: /^Show more/ })).toBeVisible();
  await expectRowInView(page, 5);

  // On both tabs the list keeps its 120px, and the details end at the status bar.
  for (const [name, tab] of [
    ['Overview', 'Overview'],
    ['Changes', /^Changes/],
  ]) {
    if (name === 'Changes') await detail(page).getByRole('button', { name: tab }).click();
    await expect(detail(page).getByRole('button', { name: tab })).toHaveClass(/commit-detail__tab--active/);
    const [table, panel, bar] = await Promise.all([
      list(page).boundingBox(),
      detail(page).boundingBox(),
      status(page).boundingBox(),
    ]);
    expect(table.height, `${name}: list`).toBeGreaterThanOrEqual(120);
    expect(panel.height, `${name}: details`).toBeGreaterThan(180);
    expect(bar.y - (panel.y + panel.height), `${name}: below the details`).toBeLessThan(8);
    await expectRowInView(page, 5);
  }
});

test('details dragged smaller leave the list where it was scrolled, dragged larger they bring the selected row back', async ({
  page,
}) => {
  await openGraph(page, { width: 1280, height: 800 }, longHistory);
  await rows(page).first().click();
  await expect(detail(page)).toBeVisible();
  const scrolled = await list(page).evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrolled).toBeGreaterThan(1000);

  // Smaller: the list grows, and keeps showing the rows it showed.
  await dragDetails(page, 60);
  await expect.poll(() => detailHeight(page)).toBe(220);
  const after = await list(page).evaluate((el) => el.scrollTop);
  expect(Math.abs(after - scrolled)).toBeLessThanOrEqual(61);

  // Larger: the list shrinks, and the selected row is in it again.
  await dragDetails(page, -150, 8);
  await expect.poll(() => detailHeight(page)).toBe(370);
  await expectRowInView(page, 0);
});

/** The Changes tab of a commit whose files sit in nested folders. */
async function openNestedChanges(page) {
  await openGraph(page, { width: 1280, height: 800 }, demoHistory, (oid) => ({
    ...demoCommitDetail(oid),
    files: nestedFiles,
  }));
  await rows(page).nth(1).click();
  await detail(page).getByRole('button', { name: /^Changes/ }).click();
  await expect(tree(page).locator('.tree-row')).toHaveCount(nestedRows.length);
}

test('changed files are listed as the Editor lists files, and a row opens the diff of its file', async ({ page }) => {
  await openNestedChanges(page);
  await expect(tree(page).locator('.tree-row__name')).toHaveText(nestedRows);

  // A file row: the icon of its kind of file, the lines changed, its status as the Editor shows a working change.
  const icon = async (path) => treeRow(page, path).locator('.tree-icon i').getAttribute('class');
  expect(await icon('docs/README.md')).not.toBe(await icon('src/devlang/npm/install.js'));
  const interop = treeRow(page, 'src/devlang/interop.rs');
  await expect(interop.locator('.tree-row__added')).toHaveText('+0');
  await expect(interop.locator('.tree-row__removed')).toHaveText('−80');
  await expect(interop.locator('.tree-row__status')).toHaveText('D');
  await expect(interop.locator('.tree-row__status')).toHaveClass(/tree-row__status--D/);

  // A row opens the diff of its file, selected as the Editor selects a file.
  await treeRow(page, 'docs/README.md').click();
  await expect(treeRow(page, 'docs/README.md')).toHaveClass(/tree-row--selected/);
  await expect(diffPath(page)).toHaveText('docs/README.md');
  await expect(detail(page).getByText('1 of 6 files')).toBeVisible();

  // A folder row closes its files, and opens them again.
  await treeRow(page, 'examples/export-api-imports').click();
  await expect(treeRow(page, 'examples/export-api-imports/export-interop.md')).toHaveCount(0);
  await treeRow(page, 'examples/export-api-imports').click();
  await expect(treeRow(page, 'examples/export-api-imports/export-interop.md')).toBeVisible();
});

test('the arrow keys and the arrows step through the files in the order the tree lists them, and a filter lists what it matches', async ({
  page,
}) => {
  await openNestedChanges(page);
  await treeRow(page, 'docs/README.md').click();
  await expect(diffPath(page)).toHaveText('docs/README.md');

  // Over the folder rows, to the next file the tree lists.
  await page.keyboard.press('ArrowDown');
  await expect(diffPath(page)).toHaveText('examples/export-api-imports/export-interop.md');
  await page.keyboard.press('ArrowDown');
  await expect(diffPath(page)).toHaveText('src/devlang/npm/install.js');
  await page.keyboard.press('ArrowUp');
  await expect(diffPath(page)).toHaveText('examples/export-api-imports/export-interop.md');
  await detail(page).getByRole('button', { name: 'Next file' }).click();
  await expect(diffPath(page)).toHaveText('src/devlang/npm/install.js');
  await expect(treeRow(page, 'src/devlang/npm/install.js')).toHaveClass(/tree-row--selected/);

  // The filter lists the files it matches, and opens a folder that was closed.
  await treeRow(page, 'docs').click();
  await expect(treeRow(page, 'docs/README.md')).toHaveCount(0);
  const filterBox = detail(page).getByRole('textbox', { name: 'Filter changed files' });
  await filterBox.fill('readme');
  await expect(tree(page).locator('.tree-row__name')).toHaveText(['docs', 'README.md', 'README.md']);
  await filterBox.fill('nothing-matches');
  await expect(tree(page).getByText('No files match this filter')).toBeVisible();
});

test('a commit without changed files says so, where the Editor would speak of an empty repository', async ({ page }) => {
  await openGraph(page, { width: 1280, height: 800 }, demoHistory, (oid) => ({
    ...demoCommitDetail(oid),
    files: [],
  }));
  await rows(page).nth(1).click();
  await detail(page).getByRole('button', { name: /^Changes/ }).click();
  await expect(tree(page).getByText('No files changed in this commit')).toBeVisible();
  await expect(tree(page).getByText('Empty repository')).toHaveCount(0);
});
