import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

const visiblePane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const callsOf = (page, cmd) =>
  page.evaluate((cmd) => window.testBackend.calls.filter((call) => call.cmd === cmd).map((call) => call.args), cmd);

test('User in the repository picker opens the user workspace in the tab', async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 950 });
  await installBackend(page, { entries: ['alpha.ts'] });
  await openFixture(page);

  await visiblePane(page).getByRole('button', { name: /^Switch repository/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Switch repository' });
  await expect(dialog).toBeVisible();
  // No gh account: the computer account's workspace is the user's own, offered under User only.
  await expect(dialog.locator('.workspace-computer')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'User', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'User', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // No gh account: the computer account names the folder.
  await expect(dialog).toContainText('Not signed in to GitHub');
  await expect(dialog).toContainText('/home/tester/.pigry/users/tester/workspace');
  await expect(dialog).toContainText('/home/tester/.pigry/users/tester/data');

  await dialog.getByRole('button', { name: /Open my workspace/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/home/tester/.pigry/users/tester/workspace');
  expect(await callsOf(page, 'ensure_user_workspace')).toHaveLength(1);
  expect((await callsOf(page, 'open_repository')).at(-1)).toEqual({ path: '/home/tester/.pigry/users/tester/workspace' });

  // Switching again starts on User, where the open workspace is kept.
  await visiblePane(page).getByRole('button', { name: /^Switch repository/ }).click();
  await expect(dialog.getByRole('button', { name: 'User', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await dialog.getByRole('button', { name: /Keep my workspace/ }).click();
  await expect(dialog).toHaveCount(0);
});

test('"My computer" under Local opens the workspace of the computer account', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('test:gh-login', 'D-osc'));
  await page.setViewportSize({ width: 1500, height: 950 });
  await installBackend(page, { entries: ['alpha.ts'] });
  await openFixture(page);

  await visiblePane(page).getByRole('button', { name: /^Switch repository/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Switch repository' });
  // Under Local, as the signed-in user's own workspace is under User.
  const computer = dialog.locator('.workspace-computer');
  await expect(dialog.getByRole('button', { name: 'Local', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(computer).toContainText('tester');
  await expect(computer).toContainText('/home/tester/.pigry/users/tester/workspace');
  await expect(computer).toContainText('/home/tester/.pigry/users/tester/data');

  await computer.getByRole('button', { name: /Open my computer/ }).click();
  await expect(dialog).toHaveCount(0);
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/home/tester/.pigry/users/tester/workspace');
  // Created like the user's own, for the computer account.
  expect(await callsOf(page, 'ensure_user_workspace')).toEqual([{ owner: 'computer' }]);
  expect((await callsOf(page, 'open_repository')).at(-1)).toEqual({ path: '/home/tester/.pigry/users/tester/workspace' });

  // Switching again offers it, under Local, as the one that is open.
  await visiblePane(page).getByRole('button', { name: /^Switch repository/ }).click();
  await expect(computer.getByRole('button', { name: /Keep my computer/ })).toBeVisible();
});

test('the active gh account names the user folder', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('test:gh-login', 'D-osc'));
  await installBackend(page, { entries: ['alpha.ts'] });
  await openFixture(page);

  await visiblePane(page).getByRole('button', { name: /^Switch repository/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Switch repository' });
  await dialog.getByRole('button', { name: 'User', exact: true }).click();
  await expect(dialog).toContainText('GitHub · D-osc');
  await expect(dialog).toContainText('/home/tester/.pigry/users/d-osc/workspace');

  // The window's account button is gh again: no Google.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  const menu = page.getByRole('menu', { name: 'Account' });
  await expect(menu).toBeVisible();
  await expect(menu).not.toContainText('Google');
});
