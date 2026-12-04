import { test, expect } from '@playwright/test';
import { appById } from '../../src/app/tabs/applications.ts';
import { installBackend, openFixture, showApp } from './backend.mjs';

const githubPages = (appById('github').sections ?? []).map(({ label }) => label);

async function expectSettled(page, theme) {
  await expect(page.locator('.screen-loading')).toHaveCount(0);
  await expect(page.locator('.error-boundary')).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const theme of ['light', 'dark', 'neumorphism']) {
  test(`${theme}: every application page renders at minimum width`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1024, height: 680 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(theme => localStorage.setItem('pigry:theme', theme), theme);
    await installBackend(page);
    await openFixture(page);
    await expect(page.locator('.explorer-screen')).toBeVisible();
    await expect(page.locator('.monaco-editor').first()).toBeVisible();
    await expectSettled(page, theme);
    // Every Git and GitHub screen lives in the Github application, behind one side bar.
    await showApp(page, 'Github');
    for (const name of githubPages) {
      const nav = page.locator('.nav-item').filter({ has: page.locator('.nav-item__label', { hasText: new RegExp(`^${name}$`, 'i') }) });
      await nav.click();
      await expect(nav).toHaveClass(/nav-item--active/);
      await expectSettled(page, theme);
    }
    // The AI chat is a side panel next to whichever tab is open.
    await page.getByRole('button', { name: 'Show AI chat' }).click();
    await expect(page.getByRole('complementary', { name: 'AI chat' })).toBeVisible();
    await expectSettled(page, theme);
    expect(errors).toEqual([]);
  });
}

test('Neumorphism applies from Appearance, themes Monaco and survives a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await installBackend(page);
  await openFixture(page);
  const openSettings = async () => {
    await page.locator('.profile-button').click();
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  };
  await openSettings();
  await page.getByRole('textbox', { name: 'Search settings' }).fill('Neumorphism');
  const theme = page.getByRole('radiogroup', { name: 'Theme' });
  await theme.getByRole('radio', { name: 'Neumorphism' }).click();
  await expect(theme.getByRole('radio', { name: 'Neumorphism' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'neumorphism');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await expect(page.locator('.app-settings__layout')).toHaveCSS('box-shadow', /rgb.*rgb/);
  await expect(theme).toHaveCSS('box-shadow', /inset/);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.monaco-editor-background').first()).toHaveCSS('background-color', 'rgb(239, 243, 248)');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'neumorphism');
  await openSettings();
  await expect(theme.getByRole('radio', { name: 'Neumorphism' })).toHaveAttribute('aria-checked', 'true');
  await theme.getByRole('radio', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(theme).not.toHaveCSS('box-shadow', /inset/);
});

test('command palette can navigate with the keyboard and close', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Control+k');
  await expect(page.locator('.command-palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.command-palette')).toHaveCount(0);
});

test('workspace text can be selected with a mouse drag', async ({ page }) => {
  await installBackend(page);
  await openFixture(page);
  await showApp(page, 'Github');
  await page.locator('.nav-item').filter({ has: page.locator('.nav-item__label', { hasText: /^Pull requests$/ }) }).click();
  const heading = page.getByRole('heading', { name: 'Pull requests', exact: true });
  await expect(heading).toBeVisible();
  const text = await heading.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const { left, right, top, height } = range.getBoundingClientRect();
    return { left, right, y: top + height / 2 };
  });
  await page.mouse.move(text.left + 1, text.y);
  await page.mouse.down();
  await page.mouse.move(text.right - 1, text.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe('Pull requests');
});

test('pull request details reflow inside a compact workspace', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await installBackend(page);
  await openFixture(page);
  await showApp(page, 'Github');
  await page.locator('.nav-item').filter({ has: page.locator('.nav-item__label', { hasText: /^Pull requests$/ }) }).click();
  await expect(page.locator('.pr-detail__title')).toBeVisible();
  await expect(page.locator('.pr-detail__body')).toHaveCSS('flex-direction', 'column');
  const body = await page.locator('.pr-detail__body').boundingBox();
  const aside = await page.locator('.pr-detail__rail').boundingBox();
  expect(aside.x + aside.width).toBeLessThanOrEqual(body.x + body.width + 1);
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(page.locator('.pr-detail__body')).toHaveCSS('flex-direction', 'row');
});
