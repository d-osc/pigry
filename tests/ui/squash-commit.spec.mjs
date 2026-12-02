import { expect, test } from '@playwright/test';
import { demoHistory } from '../../src/lib/demoWorkspace.ts';
import { installBackend, openFixture } from './backend.mjs';

test('checks specific commits, keeps selection while searching, and submits the confirmed squash', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000);
  const ages = [3600, 7200, 86400 * 10, 86400 * 20];
  const commits = demoHistory.commits.filter(commit => !commit.isMerge).slice(0, 4).map((commit, index) => ({
    ...commit,
    authorName: index % 2 === 0 ? 'Alice' : 'Bob',
    timeSeconds: now - ages[index],
  }));
  await installBackend(page, { branchHistory: { ...demoHistory, commits } });
  await openFixture(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = (cmd, args) => {
      if (cmd === 'squash_commits') {
        window.squashRequest = args;
        return invoke('get_app_state');
      }
      return invoke(cmd, args);
    };
  });

  await page.getByRole('button', { name: 'Squash Commit', exact: true }).click();
  const list = page.getByRole('list', { name: 'Commits to squash' });
  const search = page.getByRole('searchbox', { name: 'Search commits' });
  const squash = page.getByRole('button', { name: 'Squash selected commits' });
  await list.getByRole('checkbox').nth(0).check();
  await expect(squash).toBeDisabled();
  const first = list.locator(':scope > li').first();
  const detailsToggle = first.getByRole('button').first();
  await detailsToggle.click();
  await expect(detailsToggle).toHaveAttribute('aria-expanded', 'true');
  const details = first.getByRole('region', { name: 'Commit details' });
  await expect(details).toContainText(commits[0].oid);
  await expect(details.getByRole('heading', { name: 'Files changed (4)' })).toBeVisible();
  await details.getByRole('button', { name: /src\/components\/command-menu.tsx/ }).click();
  await expect(details.locator('.inline-commit-details__diff')).toBeVisible();
  await details.getByRole('button', { name: 'Unified' }).click();
  await expect(details.getByRole('button', { name: 'Unified' })).toHaveAttribute('aria-pressed', 'true');
  await detailsToggle.click();
  await expect(details).toHaveCount(0);
  await expect(first.getByRole('checkbox')).toBeChecked();
  const sort = page.getByRole('combobox', { name: 'Sort commits' });
  await expect(sort).toHaveValue('newest');
  await page.getByRole('button', { name: 'All authors', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Alice', exact: true }).click();
  await expect(list.getByRole('checkbox')).toHaveCount(2);
  await page.getByRole('button', { name: 'All time', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'Last 7 days', exact: true }).click();
  await expect(list.getByRole('checkbox')).toHaveCount(1);
  await page.getByRole('button', { name: 'Last 7 days', exact: true }).click();
  await page.getByRole('menuitemradio', { name: 'All time', exact: true }).click();
  await sort.selectOption('oldest');
  await expect(list.getByRole('checkbox').first()).toHaveAccessibleName(new RegExp(commits[2].shortOid));
  await search.fill(commits[2].oid);
  await list.getByRole('checkbox').check();
  await expect(page.getByText('2 selected', { exact: true })).toBeVisible();
  await squash.click();
  await page.getByRole('textbox', { name: 'Commit message' }).fill('Combined change');
  await page.getByRole('button', { name: 'Confirm squash' }).click();

  await expect.poll(() => page.evaluate(() => window.squashRequest)).toMatchObject({
    branch: 'main',
    oids: [commits[0].oid, commits[2].oid],
    message: 'Combined change',
  });
});

test('lists every branch commit past merges and pages older ones with Show more', async ({ page }) => {
  const now = Math.floor(Date.now() / 1000);
  const template = demoHistory.commits.find(commit => !commit.isMerge);
  const commits = Array.from({ length: 230 }, (_, index) => {
    const label = String(index).padStart(3, '0');
    const oid = `${label}${'a'.repeat(37)}`;
    return {
      ...template,
      oid,
      shortOid: oid.slice(0, 7),
      summary: index === 1 ? 'Merge feature into main' : `Commit ${label}`,
      timeSeconds: now - index * 3600,
      isMerge: index === 1,
      pushed: false,
      refs: [],
    };
  });
  await installBackend(page, { branchHistory: { ...demoHistory, total: commits.length, truncated: false, commits } });
  await openFixture(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.branchLimits = [];
    bridge.invoke = (cmd, args) => {
      if (cmd === 'get_branch_commits') window.branchLimits.push(args.limit);
      if (cmd === 'squash_commits') {
        window.squashRequest = args;
        return invoke('get_app_state');
      }
      return invoke(cmd, args);
    };
  });

  await page.getByRole('button', { name: 'Squash Commit', exact: true }).click();
  const list = page.getByRole('list', { name: 'Commits to squash' });
  const rows = list.locator(':scope > li');
  const showMore = page.getByRole('button', { name: 'Show more', exact: true });
  await expect(rows).toHaveCount(40);
  await expect(page.getByText('Showing 40 of 200 loaded commits · 230 on this branch')).toBeVisible();
  await expect(list.getByRole('checkbox', { name: /Merge feature into main .* is a merge commit/ })).toBeDisabled();
  await expect(list.getByRole('checkbox', { name: /Select Commit 002/ })).toBeEnabled();

  for (const count of [80, 120, 160, 200]) {
    await showMore.click();
    await expect(rows).toHaveCount(count);
  }
  await showMore.click();
  await expect(rows).toHaveCount(230);
  await expect(showMore).toHaveCount(0);
  await expect(page.getByText('Showing 230 of 230 commits', { exact: true })).toBeVisible();
  expect([...new Set(await page.evaluate(() => window.branchLimits))]).toEqual([200, 400]);

  await list.getByRole('checkbox', { name: /Select Commit 000/ }).check();
  await list.getByRole('checkbox', { name: /Select Commit 229/ }).check();
  await page.getByRole('button', { name: 'Squash selected commits' }).click();
  await page.getByRole('button', { name: 'Confirm squash' }).click();
  await expect.poll(() => page.evaluate(() => window.squashRequest?.oids)).toEqual([commits[0].oid, commits[229].oid]);
});
