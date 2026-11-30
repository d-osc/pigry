import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

/** Git-ignored files and folders are listed in the Explorer tree but drawn faded, like VS Code. */
test('ignored folders load their files on expansion and keep them out of working changes', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await installBackend(page);
  await openFixture(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (cmd, args = {}) => {
      const base = await invoke(cmd, args);
      if (cmd === 'get_file_tree') return { ...base, ignored: ['node_modules/', 'debug.log'] };
      if (cmd === 'list_worktree_directory') {
        if (args.path === 'node_modules') return ['node_modules/pkg/'];
        if (args.path === 'node_modules/pkg') return ['node_modules/pkg/index.js'];
      }
      return base;
    };
  });
  await page.locator('.nav-item').filter({ has: page.locator('.nav-item__label', { hasText: /^Explorer$/ }) }).click();
  const folder = page.locator('.tree-row[data-path="node_modules"]');
  const file = page.locator('.tree-row[data-path="debug.log"]');
  await expect(folder).toBeVisible();
  await expect(file).toBeVisible();
  await expect(folder).toHaveClass(/tree-row--ignored/);
  await expect(file).toHaveClass(/tree-row--ignored/);
  expect(Number(await folder.evaluate((el) => getComputedStyle(el).opacity))).toBeLessThan(0.7);
  await expect(folder).toHaveAttribute('title', /ignored by git/);
  await expect(page.locator('.tree-row[data-path="README.md"]')).not.toHaveClass(/tree-row--ignored/);
  const requestedDirectories = () => page.evaluate(() => window.testBackend.calls
    .filter(({ cmd }) => cmd === 'list_worktree_directory').map(({ args }) => args.path));
  expect(await requestedDirectories()).toEqual([]);
  await folder.click();
  const packageFolder = page.locator('.tree-row[data-path="node_modules/pkg"]');
  await expect(packageFolder).toBeVisible();
  expect(await requestedDirectories()).toEqual(['node_modules']);
  await packageFolder.click();
  const ignoredChild = page.locator('.tree-row[data-path="node_modules/pkg/index.js"]');
  await expect(ignoredChild).toHaveClass(/tree-row--ignored/);
  await expect(ignoredChild.locator('.tree-row__status')).toHaveCount(0);
  await ignoredChild.click();
  await expect(page.getByRole('tab', { name: /index\.js/ })).toBeVisible();
  expect(await requestedDirectories()).toEqual(['node_modules', 'node_modules/pkg']);
});
