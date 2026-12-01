import { test, expect } from '@playwright/test';
import { demoCommitDetail, demoHistory } from '../../src/lib/demoWorkspace.ts';
import { installBackend, openFixture } from './backend.mjs';

const commits = demoHistory.commits.slice(0, 2);
const details = commits.map(commit => demoCommitDetail(commit.oid));

for (const theme of ['light', 'dark']) {
  test(`${theme}: commit lists have one divider and keep focus inside the row`, async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 680 });
    const entries = demoHistory.commits.slice(1, 3);
    const previews = entries.map(entry => ({ ...entry, body: entry.summary, parentOid: null, files: [] }));
    await installBackend(page, {
      clean: true, incoming: previews, outgoing: previews,
      branchHistory: { commits: entries, total: entries.length, truncated: false },
    });
    await page.addInitScript(({ theme, baseCommit }) => {
      localStorage.setItem('pigry:theme', theme);
      const bridge = window.__TAURI_INTERNALS__;
      const invoke = bridge.invoke;
      bridge.invoke = (command, args) => command === 'get_branch_commits' && args.refName === 'fix/lane-rendering'
        ? Promise.resolve({ commits: [baseCommit], total: 1, truncated: false })
        : invoke(command, args);
    }, { theme, baseCommit: demoHistory.commits[2] });
    await openFixture(page);
    for (const menu of ['Cherry Pick', 'Revert commit', 'Duplicate commit', 'Edit commit', 'Reset Commit',
      'Squash Commit', 'Branches', 'Rebase Branch', 'Push Commits', 'Pull commit']) {
      await page.locator('.nav-item').filter({ has: page.getByText(menu, { exact: true }) }).click();
      if (menu === 'Rebase Branch') {
        await page.getByRole('combobox', { name: 'Rebase main onto' }).selectOption('fix/lane-rendering');
      }
      if (menu === 'Pull commit') await page.getByRole('button', { name: 'Fetch', exact: true }).click();
      const list = page.locator('.commit-accordion__list:visible');
      const items = list.locator(':scope > li');
      const first = items.first().locator('.commit-accordion__trigger').first();
      await expect(list, menu).toHaveCSS('border-left-width', '1px');
      await expect(items.first(), menu).toHaveCSS('border-bottom-width', '0px');
      await expect(items.nth(1), menu).toHaveCSS('border-top-width', '1px');
      await expect(first, menu).toHaveCSS('border-top-width', '0px');
      const [top, next] = await Promise.all([items.first().boundingBox(), items.nth(1).boundingBox()]);
      expect(next.y, menu).toBeCloseTo(top.y + top.height, 1);

      await first.press('Enter');
      await expect(first, menu).toHaveAttribute('aria-expanded', 'true');
      await expect(first, menu).toHaveCSS('outline-offset', '-3px');
      await expect(first, menu).toHaveCSS('border-bottom-width', '0px');
    }
  });
}

test('stash rows and their file comparisons can be opened and collapsed', async ({ page }) => {
  await installBackend(page);
  await page.addInitScript(({ oid, parentOid }) => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = (command, args) => command === 'stash_preview'
      ? Promise.resolve({ index: args.index, oid, parentOid, files: [{ path: 'notes.txt', status: 'M', additions: 1, deletions: 1 }] })
      : invoke(command, args);
  }, { oid: commits[0].oid, parentOid: commits[1].oid });
  await openFixture(page);
  await page.locator('.nav-item').filter({ hasText: /^Stashes Code$/i }).click();
  const stash = page.getByRole('button', { name: /WIP: graph minimap/ });
  await stash.click();
  await expect(stash).toHaveAttribute('aria-expanded', 'true');
  const file = page.getByRole('button', { name: /notes.txt/ });
  await file.click();
  await expect(file).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.stashes__file-view .monaco-diff-editor')).toBeVisible();
  await stash.click();
  await expect(stash).toHaveAttribute('aria-expanded', 'false');
  await expect(file).toHaveCount(0);
});

test('Insights and Releases expand their commit lists into repository file comparisons', async ({ page }) => {
  await installBackend(page);
  await page.addInitScript((commits) => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const releases = [
      { tagName: 'v2.0.0', name: 'Release 2', publishedAt: '2026-11-15T00:00:00Z', isLatest: true },
      { tagName: 'v1.0.0', name: 'Release 1', publishedAt: '2026-10-15T00:00:00Z', isLatest: false },
    ].map(release => ({ ...release, isDraft: false, isPrerelease: false }));
    bridge.invoke = async (command, args) => {
      switch (command) {
        case 'gh_delivery_stats': throw new Error('No delivery metrics in this fixture');
        case 'get_insights':
          return {
            headBranch: 'main', nowSeconds: Math.floor(Date.now() / 1000), periodDays: args.days,
            commits: commits.length, prevCommits: 0, contributors: 2, prevContributors: 0, additions: 0, deletions: 0,
            weekly: [], prevWeekly: [], days: [], people: [], lineCommitsScanned: 0, lineCommitsTotal: 0,
            recent: commits.map(commit => ({ ...commit, author: commit.authorName })),
          };
        case 'gh_release_list': return releases;
        case 'gh_release_view':
          return { ...releases.find(release => release.tagName === args.tag), body: '', createdAt: '', author: '', url: '', assets: [] };
        case 'get_commit_oid_set': return commits.map(commit => commit.oid);
        default: return invoke(command, args);
      }
    };
  }, commits);
  await openFixture(page);
  for (const [menu, label] of [['Insights', 'Recent commits'], ['Releases', 'Release commits']]) {
    await page.locator('.nav-item').filter({ has: page.getByText(menu, { exact: true }) }).click();
    if (menu === 'Insights') await page.getByRole('button', { name: 'Activity', exact: true }).click();
    const list = page.getByRole('list', { name: label });
    const first = list.getByRole('button', { name: new RegExp(commits[0].shortOid) });
    const second = list.getByRole('button', { name: new RegExp(commits[1].shortOid) });
    await first.click();
    await expect(first).toHaveAttribute('aria-expanded', 'true');
    await list.getByTitle(details[0].files[0].path, { exact: true }).click();
    await expect(list.locator('.monaco-diff-editor')).toBeVisible();
    await second.click();
    await expect(first).toHaveAttribute('aria-expanded', 'false');
    await expect(second).toHaveAttribute('aria-expanded', 'true');
  }
});

test('Wiki page history opens one commit and compares files from the wiki clone', async ({ page }) => {
  await installBackend(page);
  await page.addInitScript(({ commits, details }) => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const date = '2026-11-15T00:00:00Z';
    window.wikiCommitCalls = [];
    bridge.invoke = async (command, args) => {
      switch (command) {
        case 'wiki_check': return { supported: true, hasWiki: true, url: '', cached: true };
        case 'wiki_sync': return null;
        case 'wiki_list': return [{ file: 'Home.md', title: 'Home' }];
        case 'wiki_read': return { file: 'Home.md', title: 'Home', content: '# Welcome', author: 'Wiki editor', updatedAt: date };
        case 'wiki_page_history': return commits.map(row => ({ oid: row.oid, message: row.summary, author: row.authorName, date }));
        case 'wiki_commit_detail':
          window.wikiCommitCalls.push({ command, args });
          return details.find(detail => detail.oid === args.oid);
        case 'wiki_commit_file_diff':
          window.wikiCommitCalls.push({ command, args });
          return { original: 'before wiki edit', modified: 'after wiki edit', binary: false, tooLarge: false, language: 'plaintext' };
        default: return invoke(command, args);
      }
    };
  }, { commits, details });
  await openFixture(page);
  await page.locator('.nav-item').filter({ hasText: /^Wiki$/ }).click();
  await page.getByRole('button', { name: 'Page history' }).click();
  const dialog = page.getByRole('dialog', { name: 'Page history' });
  const first = dialog.getByRole('button', { name: new RegExp(commits[0].shortOid) });
  const second = dialog.getByRole('button', { name: new RegExp(commits[1].shortOid) });
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  expect(await page.evaluate(() => window.wikiCommitCalls)).toEqual([]);
  await first.press('Enter');
  await expect(first).toHaveAttribute('aria-expanded', 'true');
  const file = details[0].files[0];
  await dialog.getByTitle(file.previousPath ? file.previousPath + ' → ' + file.path : file.path, { exact: true }).click();
  await expect(dialog.locator('.monaco-diff-editor').getByText('after wiki edit', { exact: true })).toBeVisible();
  const diffCall = await page.evaluate(() => window.wikiCommitCalls.find(call => call.command === 'wiki_commit_file_diff'));
  expect(diffCall.args).toMatchObject({ oid: commits[0].oid, path: file.path });

  await second.click();
  await expect(first).toHaveAttribute('aria-expanded', 'false');
  await expect(second).toHaveAttribute('aria-expanded', 'true');
  await expect(dialog.getByRole('region', { name: 'Commit details' })).toContainText(commits[1].oid);
});
