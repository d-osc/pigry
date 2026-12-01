import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

async function installUpdater(page, startup = true) {
  await installBackend(page);
  await page.addInitScript(({ startup }) => {
    localStorage.setItem('pigry:check-updates', startup ? '1' : '0');
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.updater = { available: true, checks: 0, installed: null };
    bridge.invoke = async (cmd, args) => {
      if (cmd === 'plugin:updater|check') {
        window.updater.checks++;
        return window.updater.available ? { rid: 17, version: '0.3.33', currentVersion: '0.3.32' } : null;
      }
      if (cmd === 'plugin:updater|download_and_install') {
        window.updater.installed = args.rid;
        return null;
      }
      if (cmd === 'plugin:process|restart') return null;
      return invoke(cmd, args);
    };
  }, { startup });
  await openFixture(page);
}

test('a startup update appears in the header and opens Settings Update', async ({ page }) => {
  await installUpdater(page);
  const notice = page.getByRole('button', { name: 'New version available: v0.3.33' });
  await expect(notice).toBeVisible();
  await notice.click();
  await expect(page.getByRole('heading', { name: 'Update', exact: true })).toBeVisible();
  await expect(page.getByText('New version', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'v0.3.33' })).toBeVisible();
  expect(await page.evaluate(() => window.updater.checks)).toBe(1);
  await page.getByRole('button', { name: 'Download & install' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Update installed' })).toBeVisible();
  expect(await page.evaluate(() => window.updater)).toMatchObject({ checks: 1, installed: 17 });
  await expect(notice).toHaveCount(0);
});

test('manual checks update the header when startup checks are disabled', async ({ page }) => {
  await installUpdater(page, false);
  await page.locator('.profile-button').click();
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  expect(await page.evaluate(() => window.updater.checks)).toBe(0);
  const notice = page.getByRole('button', { name: 'New version available: v0.3.33' });
  await page.getByRole('button', { name: 'Check now' }).click();
  await expect(notice).toBeVisible();
  await page.evaluate(() => { window.updater.available = false; });
  await page.getByRole('button', { name: 'Check now' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Up to date' })).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download & install' })).toHaveCount(0);
});
