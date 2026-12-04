import { expect, test } from '@playwright/test';
import { installBackend, openFixture, showApp } from './backend.mjs';

/** Three unpushed commits, oldest first: a ← b ← c (HEAD). */
const commit = (letter, summary, path) => ({
  oid: letter.repeat(40),
  shortOid: letter.repeat(7),
  parentOid: null,
  summary,
  body: summary,
  authorName: 'Test User',
  timeSeconds: 1_700_000_000 + letter.charCodeAt(0),
  files: [{ path, status: 'A', additions: 1, deletions: 0 }],
});
const outgoing = [
  commit('a', 'Add alpha', 'alpha.txt'),
  commit('b', 'Add beta', 'beta.txt'),
  commit('c', 'Add gamma', 'gamma.txt'),
];

async function setup(page, options = {}) {
  await page.setViewportSize({ width: 1500, height: 950 });
  await installBackend(page, { clean: true, outgoing, ...options });
  await openFixture(page);
  await showApp(page, 'Github');
  await page.locator('.nav-item').filter({ hasText: 'Push Commits' }).click();
  await expect(page.locator('.push-screen')).toBeVisible();
}

const callsOf = (page, cmd) =>
  page.evaluate((cmd) => window.testBackend.calls.filter((call) => call.cmd === cmd).map((call) => call.args), cmd);
const listTitle = (page) => page.locator('.push__section-title');
const rows = (page) => page.locator('.push__commit-row');
const workingBadge = (page) => page.locator('.nav-item').filter({ hasText: 'Working changes' }).locator('.nav-item__badge');
const syncStatus = (page) => page.locator('.status-bar__connection:visible');

test('Undo the newest unpushed commit, then Redo it', async ({ page }) => {
  await setup(page);
  await expect(listTitle(page)).toHaveText('Commits to push (3)');
  await expect(syncStatus(page)).toContainText('↑3 ↓0');
  await expect(workingBadge(page)).toHaveCount(0);

  // The newest commit undoes straight away: no confirmation, Redo covers it.
  await page.getByRole('button', { name: 'Undo commit ccccccc' }).click();
  await expect(page.getByRole('alertdialog')).toHaveCount(0);
  await expect(listTitle(page)).toHaveText('Commits to push (2)');
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByText('Add gamma')).toHaveCount(0);
  const result = page.getByRole('status', { name: 'Undo result' });
  await expect(result).toContainText('Undone 1 commit — the changes are staged in Working changes.');
  await expect(syncStatus(page)).toContainText('↑2 ↓0');
  await expect(workingBadge(page)).toHaveText('1');
  expect(await callsOf(page, 'undo_unpushed_commits')).toEqual([{ headOid: 'c'.repeat(40), oid: 'c'.repeat(40) }]);

  await result.getByRole('button', { name: 'Redo' }).click();
  await expect(listTitle(page)).toHaveText('Commits to push (3)');
  await expect(page.getByText('Add gamma')).toBeVisible();
  await expect(result).toHaveCount(0);
  await expect(syncStatus(page)).toContainText('↑3 ↓0');
  await expect(workingBadge(page)).toHaveCount(0);
  expect(await callsOf(page, 'redo_unpushed_change')).toEqual([{ headOid: 'b'.repeat(40), restore: 'c'.repeat(40) }]);
});

test('Undoing an older commit says how many commits go and asks first', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: 'Undo commit aaaaaaa' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Confirm undo' });
  await expect(confirm).toContainText('Undo 3 commits?');
  await expect(confirm).toContainText('Undoing aaaaaaa also undoes the 2 commits made after it — 3 commits in all.');
  await confirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(confirm).toHaveCount(0);
  expect(await callsOf(page, 'undo_unpushed_commits')).toEqual([]);

  await page.getByRole('button', { name: 'Undo commit aaaaaaa' }).click();
  await confirm.getByRole('button', { name: 'Undo 3 commits' }).click();
  await expect(page.getByText('Everything is pushed', { exact: false })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Undo result' })).toContainText('Undone 3 commits');
  await expect(workingBadge(page)).toHaveText('3');
  expect(await callsOf(page, 'undo_unpushed_commits')).toEqual([{ headOid: 'c'.repeat(40), oid: 'a'.repeat(40) }]);

  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(listTitle(page)).toHaveText('Commits to push (3)');
});

test('Drop a middle commit after confirming, refuse a conflicting drop, and Redo', async ({ page }) => {
  await setup(page);

  // A refused drop (the backend detects a conflict) leaves the list alone.
  await page.evaluate(() => {
    window.testBackend.failures.drop_unpushed_commit = 'Dropping aaaaaaa would conflict with the later commit bbbbbbb "Add beta". Nothing was changed.';
  });
  await page.getByRole('button', { name: 'Drop commit aaaaaaa' }).click();
  await page.getByRole('alertdialog', { name: 'Confirm drop' }).getByRole('button', { name: 'Drop commit' }).click();
  await expect(page.locator('.error-banner')).toContainText('would conflict with the later commit bbbbbbb');
  await expect(listTitle(page)).toHaveText('Commits to push (3)');
  await expect(page.getByRole('status', { name: 'Undo result' })).toHaveCount(0);
  await page.evaluate(() => { delete window.testBackend.failures.drop_unpushed_commit; });

  await page.getByRole('button', { name: 'Drop commit bbbbbbb' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Confirm drop' });
  await expect(confirm).toContainText('Drop bbbbbbb?');
  await expect(confirm).toContainText('discards its changes');
  await expect(confirm).toContainText('Later commits are kept');
  await confirm.getByRole('button', { name: 'Drop commit' }).click();

  await expect(listTitle(page)).toHaveText('Commits to push (2)');
  await expect(page.getByText('Add beta')).toHaveCount(0);
  await expect(page.getByText('Add gamma')).toBeVisible();
  await expect(page.getByRole('status', { name: 'Undo result' })).toContainText('Dropped bbbbbbb — its changes were discarded.');
  await expect(workingBadge(page)).toHaveCount(0);
  const drops = await callsOf(page, 'drop_unpushed_commit');
  expect(drops.at(-1)).toEqual({ headOid: 'c'.repeat(40), oid: 'b'.repeat(40) });

  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(listTitle(page)).toHaveText('Commits to push (3)');
  await expect(page.getByText('Add beta')).toBeVisible();
  expect((await callsOf(page, 'redo_unpushed_change')).at(-1)?.restore).toBe('c'.repeat(40));
});

test('Right-click a commit for Undo, Drop and Undo all', async ({ page }) => {
  await setup(page);
  await rows(page).filter({ hasText: 'Add beta' }).click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Commit bbbbbbb actions' });
  await expect(menu.getByRole('menuitem')).toHaveText([
    'Undo 2 commits (keep changes)',
    'Drop commit (discard changes)',
    'Undo all 3 commits (keep changes)',
  ]);
  await menu.getByRole('menuitem', { name: 'Undo all 3 commits (keep changes)' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Confirm undo' });
  await expect(confirm).toContainText('Undo all 3 commits?');
  await confirm.getByRole('button', { name: 'Undo 3 commits' }).click();
  await expect(page.getByText('Everything is pushed', { exact: false })).toBeVisible();
  expect(await callsOf(page, 'undo_unpushed_commits')).toEqual([{ headOid: 'c'.repeat(40), oid: null }]);
});

test('A diverged branch offers to rebase onto or merge the upstream', async ({ page }) => {
  await setup(page, { behind: 2 });
  const note = page.getByRole('note', { name: 'Branch has diverged' });
  await expect(note).toContainText('main has diverged from origin/main: 3 commits here and 2 commits only on the remote.');
  await expect(note.getByRole('button', { name: 'Merge origin/main' })).toBeVisible();
  await note.getByRole('button', { name: 'Rebase onto origin/main' }).click();
  await expect(note).toHaveCount(0);
  expect(await callsOf(page, 'rebase_onto')).toEqual([{ base: 'origin/main' }]);
});

test('Undos in a row are redone together', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: 'Undo commit ccccccc' }).click();
  await expect(listTitle(page)).toHaveText('Commits to push (2)');
  await page.getByRole('button', { name: 'Undo commit bbbbbbb' }).click();
  await expect(listTitle(page)).toHaveText('Commits to push (1)');
  await expect(page.getByRole('status', { name: 'Undo result' })).toContainText('Undone 2 commits');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(listTitle(page)).toHaveText('Commits to push (3)');
  expect(await callsOf(page, 'redo_unpushed_change')).toEqual([{ headOid: 'a'.repeat(40), restore: 'c'.repeat(40) }]);
});
