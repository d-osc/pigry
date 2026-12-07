import { expect, test } from '@playwright/test';
import { installBackend, openFixture, showApp } from './backend.mjs';

async function setup(page, { conflict = false } = {}) {
  await page.setViewportSize({ width: 1800, height: 1000 });
  await installBackend(page);
  await openFixture(page);
  await showApp(page, 'Github');
  await page.evaluate((conflict) => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (cmd, args) => {
      if (conflict && cmd === 'revert_commit') {
        window.testBackend.calls.push({ cmd, args });
        throw 'error: could not revert 1a2b3c4... CONFLICT (content): Merge conflict in src/app.ts';
      }
      // the fixture's commit detail is always a merge commit, which cannot be reverted: show a plain commit instead
      if (cmd === 'get_commit_detail') return { ...(await invoke(cmd, args)), oid: args.oid, isMerge: false };
      if (conflict && cmd === 'merge_status') return { conflicted: ['src/app.ts'], inProgress: true };
      return invoke(cmd, args);
    };
  }, conflict);
  await page.locator('.nav-item').filter({ hasText: 'Revert commit' }).click();
  await expect(page.locator('.cherry-screen')).toContainText('new revert commit');
}

const callsOf = (page, cmd) => page.evaluate((cmd) => window.testBackend.calls.filter((call) => call.cmd === cmd), cmd);

test('Revert commit: browse the current branch, open a commit and revert it', async ({ page }) => {
  await setup(page);
  // only the checked-out branch is listed: there is no branch picker like in Cherry Pick
  await expect(page.locator('.cherry__branch-select')).toHaveCount(0);
  const rows = page.locator('.cherry__row-item');
  await expect(rows.first()).toBeVisible();
  // The first commit in the fixture is a merge, which cannot be reverted: the button on its row is disabled.
  const row = rows.nth(1);
  const revert = row.getByRole('button', { name: /^Revert [0-9a-f]{7}$/ });
  await expect(revert).toBeVisible();
  await expect(rows.first().getByRole('button', { name: /^Revert [0-9a-f]{7}$/ })).toBeDisabled();

  // The row docks the details of its commit under the screen, as every list of commits does.
  await row.locator('.cherry__row').click();
  const dock = page.getByRole('complementary', { name: 'Commit details' });
  await expect(dock).toBeVisible();

  await revert.click();
  await expect.poll(async () => (await callsOf(page, 'revert_commit')).length).toBe(1);
  const [call] = await callsOf(page, 'revert_commit');
  expect(call.args.oid).toMatch(/^[0-9a-f]{7,}/);
  await expect(page.locator('.cherry__conflict')).toHaveCount(0);
});

test('Revert commit: a conflicting revert lists the files and can be aborted', async ({ page }) => {
  await setup(page, { conflict: true });
  await page.locator('.cherry__row-item').nth(1).getByRole('button', { name: /^Revert [0-9a-f]{7}$/ }).click();

  const panel = page.locator('.cherry__conflict');
  await expect(panel).toContainText('Revert conflicts');
  await expect(panel).toContainText('src/app.ts');

  await panel.getByRole('button', { name: 'Abort revert' }).click();
  await expect.poll(async () => (await callsOf(page, 'revert_abort')).length).toBe(1);
  await expect(panel).toHaveCount(0);
});

test('Cherry Pick still has its branch picker and its own wording', async ({ page }) => {
  await setup(page);
  await page.locator('.nav-item').filter({ hasText: 'Cherry Pick' }).click();
  await expect(page.locator('.cherry-screen')).toBeVisible();
  await expect(page.locator('.cherry__branch-select')).toBeVisible();
  await expect(page.locator('.cherry__row-item').nth(1).getByRole('button', { name: /^Cherry-pick [0-9a-f]{7}$/ })).toBeVisible();
});
