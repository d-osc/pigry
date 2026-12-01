import { expect, test } from '@playwright/test';
import { demoHistory } from '../../src/lib/demoWorkspace.ts';
import { installBackend, openFixture } from './backend.mjs';

test('reviews the reset target and requires acknowledgement for a hard reset', async ({ page }) => {
  await installBackend(page);
  await openFixture(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = (cmd, args) => {
      if (cmd === 'reset_commit') {
        window.resetRequest = args;
        return invoke('get_app_state');
      }
      return invoke(cmd, args);
    };
  });

  const target = demoHistory.commits[1];
  await page.getByRole('button', { name: 'Reset Commit', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search commits' }).fill(target.oid);
  await page.getByRole('list', { name: 'Reset targets' }).getByRole('button', { name: new RegExp(target.shortOid) }).click();
  await expect(page.getByRole('region', { name: 'Commit details' })).toContainText(target.oid);
  const mode = page.getByRole('combobox', { name: 'Reset mode' });
  await expect(mode).toHaveValue('mixed');
  await mode.selectOption('hard');
  await page.getByRole('button', { name: 'Review reset' }).click();
  const review = page.getByRole('region', { name: 'Confirm reset' });
  await expect(review).toContainText(target.shortOid);
  const confirm = review.getByRole('button', { name: 'Confirm reset' });
  await expect(confirm).toBeDisabled();
  await review.getByRole('checkbox', { name: 'Discard uncommitted changes' }).check();
  await confirm.click();

  await expect.poll(() => page.evaluate(() => window.resetRequest)).toMatchObject({
    branch: 'main', target: target.oid, mode: 'hard',
  });
});
