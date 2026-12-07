import { test, expect } from '@playwright/test';
import { installBackend, openFixture, repository, showApp, stripTabs } from './backend.mjs';

test('repeated editor teardown releases detached workspace DOM', async ({ page }) => {
  test.setTimeout(90_000);
  await installBackend(page);
  await openFixture(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const cdp = await page.context().newCDPSession(page);
  // The Editor is an application: a new tab launches it, closing its tab tears it down.
  const openEditor = async () => {
    await page.keyboard.press('Control+t');
    await repository(page).selectOption('/fixtures/workspace');
    await page.locator('.home__app[data-app="editor"]').click();
    await expect(page.locator('.explorer-screen')).toBeVisible();
    await expect(page.locator('.explorer-screen .monaco-editor').first()).toBeVisible();
  };
  const leaveEditor = async () => {
    const selected = stripTabs(page).and(page.getByRole('tab', { selected: true }));
    await selected.getByRole('button', { name: /^Close / }).click();
    await expect(page.locator('.explorer-screen')).toHaveCount(0);
    await expect(selected).toHaveAttribute('aria-label', /Github$/);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
  await leaveEditor();
  await cdp.send('HeapProfiler.collectGarbage');
  const baseline = await cdp.send('Memory.getDOMCounters');
  for (let i = 0; i < 15; i++) {
    await openEditor();
    await leaveEditor();
  }
  await cdp.send('HeapProfiler.collectGarbage');
  const after = await cdp.send('Memory.getDOMCounters');
  expect(after.nodes - baseline.nodes).toBeLessThan(2000);
  expect(errors).toEqual([]);
});

test('a diff view closed in the moment it was created detaches its models', async ({ page }) => {
  await installBackend(page);
  await openFixture(page);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await showApp(page, 'Github');
  // The Github opens on Working changes and shows the diff of its first file as soon as it arrives. Leave the
  // screen in the very moment that diff editor is created, before the wrapper of Monaco reports it mounted.
  await page.evaluate(() => {
    const leave = () => {
      const item = [...document.querySelectorAll('.nav-item')].find((element) => element.textContent.includes('Pull requests'));
      if (item && document.querySelector('.monaco-diff-editor')) item.click();
    };
    leave();
    new MutationObserver(leave).observe(document.documentElement, { childList: true, subtree: true });
  });
  await expect(page.getByRole('tab', { name: /Pull requests – Github$/ })).toBeVisible();
  await expect(page.locator('.monaco-diff-editor')).toHaveCount(0);
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(errors).toEqual([]);
});
