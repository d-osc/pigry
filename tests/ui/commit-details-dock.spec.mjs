import { expect, test } from '@playwright/test';
import { demoHistory } from '../../src/lib/demoWorkspace.ts';
import { installBackend, launchFromNewTab, pickPullRequestRef } from './backend.mjs';

/** Every screen of the Github application that lists commits shows the details of one of them the way the Commit
 *  graph does: docked under the screen (CommitDetailsHost), with the row of the commit on show standing open. */

const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const dock = (page) => pane(page).getByRole('complementary', { name: 'Commit details' });
const screen = (page) => pane(page).locator('.commit-details-host__screen');
const rows = (page) => pane(page).locator('[data-commit-oid]');
const callsOf = (page, cmd) =>
  page.evaluate((cmd) => window.testBackend.calls.filter((call) => call.cmd === cmd).map((call) => call.args), cmd);

const commit = (letter, summary) => ({
  oid: letter.repeat(40),
  shortOid: letter.repeat(7),
  parentOid: null,
  summary,
  body: summary,
  authorName: 'Test User',
  authorInitials: 'TU',
  timeSeconds: 1_700_000_000 + letter.charCodeAt(0),
  files: [{ path: `${summary}.txt`, status: 'A', additions: 1, deletions: 0 }],
});
/** Three unpushed commits, oldest first: a ← b ← c (HEAD). */
const outgoing = [commit('a', 'Add alpha'), commit('b', 'Add beta'), commit('c', 'Add gamma')];

/** `prepare` runs once the page has its backend and before the application opens. */
async function openMenu(page, menu, { backend = {}, prepare } = {}) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackend(page, { clean: true, outgoing, ...backend });
  await page.goto('/');
  await prepare?.(page);
  await launchFromNewTab(page, 'github');
  await pane(page).getByRole('button', { name: menu, exact: true }).click();
}

/** Answers `command` with `value` instead of what the fixture backend says. */
async function answer(page, command, value) {
  await page.evaluate(
    ({ command, value }) => {
      const bridge = window.__TAURI_INTERNALS__;
      const invoke = bridge.invoke;
      bridge.invoke = (cmd, args) => (cmd === command ? Promise.resolve(value) : invoke(cmd, args));
    },
    { command, value },
  );
}

/** Lists `skip` fewer of the newest commits for every branch that ends in `name`: the commits a plan or a pull
 *  request is made of. */
async function branchLacks(page, name, skip) {
  await page.evaluate(
    ({ name, skip }) => {
      const bridge = window.__TAURI_INTERNALS__;
      const invoke = bridge.invoke;
      bridge.invoke = async (cmd, args) => {
        if (cmd !== 'get_branch_commits') return invoke(cmd, args);
        const full = await invoke('get_commit_history', { includeRemotes: false });
        return new RegExp(`${name}$`).test(String(args.refName)) ? { ...full, commits: full.commits.slice(skip) } : full;
      };
    },
    { name, skip },
  );
}

/** The details hang between the screen and the status bar, as wide as the window. */
async function expectDocked(page) {
  const [above, panel, bar] = await Promise.all([
    screen(page).boundingBox(),
    dock(page).boundingBox(),
    pane(page).locator('.status-bar').boundingBox(),
  ]);
  expect(above.height, 'what the screen kept').toBeGreaterThanOrEqual(280);
  expect(panel.y).toBeGreaterThanOrEqual(above.y + above.height - 1);
  expect(bar.y - (panel.y + panel.height)).toBeLessThan(8);
  expect(panel.x).toBe(above.x);
  expect(panel.width).toBe(above.width);
}

/** The screen above the details shows the row in its whole height. */
async function expectRowInView(page, index) {
  const [row, above, panel] = await Promise.all([
    rows(page).nth(index).boundingBox(),
    screen(page).boundingBox(),
    dock(page).boundingBox(),
  ]);
  expect(row.y).toBeGreaterThanOrEqual(above.y);
  expect(row.y + row.height, 'row bottom').toBeLessThanOrEqual(Math.min(above.y + above.height, panel.y) + 1);
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('Push Commits: a commit row docks the details of its commit under the screen, and closes them again', async ({ page }) => {
  await openMenu(page, 'Push Commits');
  await expect(rows(page)).toHaveCount(3);
  const full = (await screen(page).boundingBox()).height;

  await rows(page).nth(1).click();
  await expect(dock(page)).toBeVisible();
  await expect(rows(page).nth(1)).toHaveAttribute('aria-expanded', 'true');
  await expectDocked(page);
  await expectRowInView(page, 1);
  // The screen gave up that room…
  expect((await screen(page).boundingBox()).height).toBeLessThan(full);
  // …and what stands beside its rows is still there.
  await expect(rows(page).nth(1).locator('..').getByRole('button', { name: 'Undo commit bbbbbbb' })).toBeVisible();

  // Another commit opens in the details where they are.
  const y = (await dock(page).boundingBox()).y;
  await rows(page).nth(2).click();
  await expect(rows(page).nth(1)).toHaveAttribute('aria-expanded', 'false');
  await expect(rows(page).nth(2)).toHaveAttribute('aria-expanded', 'true');
  expect((await dock(page).boundingBox()).y).toBe(y);

  // The row again, or the close button, gives the screen its height back.
  await rows(page).nth(2).click();
  await expect(dock(page)).toHaveCount(0);
  expect((await screen(page).boundingBox()).height).toBe(full);
  await rows(page).first().click();
  await expect(dock(page)).toBeVisible();
  await dock(page).getByRole('button', { name: 'Close commit details' }).click();
  await expect(dock(page)).toHaveCount(0);
  expect((await screen(page).boundingBox()).height).toBe(full);
});

test('the details keep the height they were dragged to from one commit to the next, and close on leaving the screen', async ({ page }) => {
  await openMenu(page, 'Push Commits');
  await rows(page).first().click();
  await expect(dock(page)).toBeVisible();
  const before = (await dock(page).boundingBox()).height;
  const bar = await dock(page).getByRole('separator', { name: 'Resize commit details' }).boundingBox();
  const x = bar.x + bar.width / 2;
  const y = bar.y + bar.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y - 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await dock(page).boundingBox()).height).toBe(before + 60);

  await rows(page).nth(2).click();
  await expect(rows(page).nth(2)).toHaveAttribute('aria-expanded', 'true');
  expect((await dock(page).boundingBox()).height).toBe(before + 60);

  // Another screen of the application starts without them.
  await pane(page).getByRole('button', { name: 'Pull commit', exact: true }).click();
  await expect(pane(page).locator('.push-screen')).toContainText('Pull (fast-forward only)');
  await expect(dock(page)).toHaveCount(0);
});

test('Cherry Pick: the button on a row picks the commit, the row itself docks its details', async ({ page }) => {
  await openMenu(page, 'Cherry Pick');
  await expect(rows(page)).toHaveCount(demoHistory.commits.length);
  // A merge commit cannot be picked.
  await expect(page.locator('.cherry__row-item').first().getByRole('button', { name: /^Cherry-pick [0-9a-f]{7}$/ })).toBeDisabled();

  const row = rows(page).nth(1);
  const oid = await row.getAttribute('data-commit-oid');
  await row.locator('..').getByRole('button', { name: /^Cherry-pick [0-9a-f]{7}$/ }).click();
  await expect.poll(async () => (await callsOf(page, 'cherry_pick')).length).toBe(1);
  expect((await callsOf(page, 'cherry_pick'))[0].oid).toBe(oid);
  await expect(dock(page)).toHaveCount(0);

  await row.click();
  await expect(dock(page)).toBeVisible();
  await expectDocked(page);
});

test('Reset Commit: the commit on show under the screen is the reset target', async ({ page }) => {
  await openMenu(page, 'Reset Commit');
  const review = pane(page).getByRole('button', { name: 'Review reset' });
  await expect(review).toBeDisabled();

  await rows(page).nth(2).click();
  await expect(dock(page)).toBeVisible();
  await expect(review).toBeEnabled();
  await review.click();
  const confirm = pane(page).getByRole('region', { name: 'Confirm reset' });
  await expect(confirm).toContainText((await rows(page).nth(2).locator('.cherry__row-summary').textContent()) ?? '');

  // Closing the details leaves no target.
  await dock(page).getByRole('button', { name: 'Close commit details' }).click();
  await expect(review).toBeDisabled();
});

test('Branches: a commit of the branch docks its details under both panes, and another branch closes them', async ({ page }) => {
  await openMenu(page, 'Branches');
  await rows(page).nth(3).click();
  await expect(dock(page)).toBeVisible();
  await expectDocked(page);
  await expectRowInView(page, 3);

  await pane(page).locator('.branches__item').filter({ hasText: 'feat/command-menu' }).locator('button').first().click();
  await expect(dock(page)).toHaveCount(0);
  await expect(rows(page).first()).toHaveAttribute('aria-expanded', 'false');
});

test('Merge branch: an incoming commit docks its details', async ({ page }) => {
  await openMenu(page, 'Merge branch', {
    prepare: (page) =>
      answer(page, 'merge_preview', {
        baseOid: '0'.repeat(40),
        targetOid: '0'.repeat(40),
        sourceOid: '1'.repeat(40),
        upToDate: false,
        commits: outgoing,
        files: [],
      }),
  });
  const list = pane(page).getByRole('list', { name: 'Incoming commits' });
  await expect(list.getByRole('button')).toHaveCount(3);
  await list.getByRole('button').nth(2).click();
  await expect(dock(page)).toBeVisible();
  await expectDocked(page);
  await expect(list.getByRole('button').nth(2)).toHaveAttribute('aria-expanded', 'true');
});

test('Rebase Branch: a commit of the plan docks its details, and keeps its action', async ({ page }) => {
  await openMenu(page, 'Rebase Branch', {
    // The base lacks the three newest commits: those are the plan.
    prepare: (page) => branchLacks(page, 'feat/command-menu', 3),
  });
  await expect(rows(page)).toHaveCount(3);
  await rows(page).nth(1).click();
  await expect(dock(page)).toBeVisible();
  await expectDocked(page);
  await expect(rows(page).nth(1)).toHaveAttribute('aria-expanded', 'true');
  // The plan is still the plan: the action chip of the row cycles as before.
  await rows(page).nth(1).locator('..').getByRole('button', { name: 'pick', exact: true }).click();
  await expect(rows(page).nth(1).locator('..').getByRole('button', { name: 'squash', exact: true })).toBeVisible();
});

test('New pull request: a commit docks its details, and a file of its Changes tab opens the diff of that commit', async ({ page }) => {
  await openMenu(page, 'Pull requests', {
    backend: {
      branchComparison: {
        baseOid: '1'.repeat(40),
        compareOid: '2'.repeat(40),
        baseOnly: 0,
        compareOnly: 2,
        files: [{ path: 'src/components/command-menu.tsx', status: 'A', additions: 84, deletions: 0 }],
      },
    },
    // main lacks the two newest commits: those are the pull request's commits.
    prepare: (page) => branchLacks(page, 'main', 2),
  });
  await pane(page).getByRole('button', { name: 'New pull request' }).first().click();
  await pickPullRequestRef(page, 'Compare branch', 'feat/command-menu');
  const list = pane(page).getByRole('list', { name: 'Commits in this pull request' });
  await expect(list.getByRole('button')).toHaveCount(2);

  await list.getByRole('button').first().click();
  await expect(dock(page)).toBeVisible();
  await expectDocked(page);
  const oid = await list.getByRole('button').first().getAttribute('data-commit-oid');

  await dock(page).getByRole('button', { name: /^Changes/ }).click();
  const file = dock(page).locator('.tree-row:not(.tree-row--folder)').first();
  await file.click();
  await expect
    .poll(() => page.evaluate(() => window.testBackend.calls.filter(({ cmd }) => cmd === 'get_commit_file_diff').at(-1)?.args))
    .toMatchObject({ oid, path: await file.getAttribute('data-path') });

  // Clicking the open commit again closes them.
  await list.getByRole('button').first().click();
  await expect(dock(page)).toHaveCount(0);
});

test('Insights: a recent commit of the Activity tab docks its details under the page', async ({ page }) => {
  const [first, second] = demoHistory.commits.slice(1, 3);
  await openMenu(page, 'Insights', {
    prepare: (page) =>
      answer(page, 'get_insights', {
        headBranch: 'main',
        nowSeconds: 1760000000,
        periodDays: 28,
        commits: 2,
        prevCommits: 0,
        contributors: 1,
        prevContributors: 0,
        additions: 2,
        deletions: 0,
        weekly: [],
        prevWeekly: [],
        days: [],
        people: [],
        recent: [first, second].map((entry) => ({
          oid: entry.oid,
          summary: entry.summary,
          author: entry.authorName,
          timeSeconds: entry.timeSeconds,
          isMerge: false,
        })),
        lineCommitsScanned: 2,
        lineCommitsTotal: 2,
      }),
  });
  await pane(page).locator('.insights-tab').filter({ hasText: /^Activity$/ }).click();
  const list = pane(page).getByRole('list', { name: 'Recent commits' });
  await expect(list.getByRole('button')).toHaveCount(2);
  await list.getByRole('button').first().click();
  await expect(dock(page)).toBeVisible();
  await expectDocked(page);
  await expectRowInView(page, 0);
});

test('Pull requests: a commit of a pull request docks its details as GitHub has them, and they go with the pull request', async ({ page }) => {
  const commit = { oid: '1234567890123456789012345678901234567890' };
  const pullRequest = (number, title) => ({
    number, title, state: 'OPEN', draft: false, branch: 'feature', baseRef: 'main', author: 'validation',
    updatedAt: '2026-11-15T00:00:00Z', url: '', review: 'APPROVED', checksTotal: 1, checksOk: 1, comments: 0, labels: [],
  });
  await openMenu(page, 'Pull requests', {
    prepare: (page) => answer(page, 'gh_pr_list', [
      pullRequest(42, 'Private repository pull request'),
      pullRequest(41, 'Another pull request'),
    ]),
  });
  await pane(page).getByText('Private repository pull request', { exact: true }).first().click();
  await pane(page).getByRole('button', { name: /^Commits/ }).click();
  const row = pane(page).locator('.pr-commit__row');
  await expect(row).toHaveCount(1);

  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(dock(page)).toBeVisible();
  await expectDocked(page);
  await expect(dock(page)).toContainText('Update feature files');
  await expect(dock(page)).toContainText('Document the feature changes.');
  await expect(dock(page)).toContainText('fixture-author');
  // Read from GitHub, once: the repository is asked nothing, and offers no action on a commit it may not have.
  expect(await callsOf(page, 'gh_pr_commit_diff')).toEqual([commit]);
  expect([...await callsOf(page, 'get_commit_detail'), ...await callsOf(page, 'verify_commit_sig')]).toEqual([]);
  await expect(dock(page).getByRole('button', { name: 'Cherry-pick', exact: true })).toHaveCount(0);
  await expect(dock(page).getByRole('button', { name: 'Revert', exact: true })).toHaveCount(0);
  await expect(dock(page).getByRole('button', { name: 'More actions', exact: true })).toHaveCount(0);

  await dock(page).getByRole('button', { name: /^Changes/ }).click();
  const files = dock(page).locator('.tree-row:not(.tree-row--folder)');
  await expect(files).toHaveCount(2);
  await expect(files.first()).toContainText('feature.txt');
  await expect(files.last().locator('.tree-row__status')).toHaveText('A');
  await files.first().click();
  await expect(dock(page).getByText('new feature', { exact: true })).toBeVisible();
  expect(await callsOf(page, 'gh_pr_commit_diff')).toEqual([commit]);

  // Another pull request comes on show: the details of a commit of the last one go.
  await pane(page).getByText('Another pull request', { exact: true }).first().click();
  await expect(dock(page)).toHaveCount(0);
  await expect(row).toHaveAttribute('aria-expanded', 'false');
});
