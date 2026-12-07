import { expect, test } from '@playwright/test';
import { installBackend, repository, stripTabs } from './backend.mjs';

/** The user workspace of the test backend: no gh account, so the computer account names the folder. */
const USER = '/home/tester/.pigry/users/tester/workspace';
const visiblePane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const statusBar = (page) => visiblePane(page).locator('.status-bar');
const picker = (page) => page.getByRole('heading', { name: 'Open your workspace' });
const tabNames = (page) => stripTabs(page).evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label')));
/** [value, label] of every repository the select offers. */
const choices = (page) =>
  repository(page).locator('option').evaluateAll((list) => list.map((option) => [option.value, option.textContent]));
const callsOf = (page, cmd) =>
  page.evaluate((cmd) => window.testBackend.calls.filter((call) => call.cmd === cmd).map((call) => call.args), cmd);

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the new-tab page opens its applications in the user workspace, its default repository', async ({ page }) => {
  await installBackend(page);
  await page.goto('/');
  const select = repository(page);
  await expect(select).toHaveValue('user');
  await expect(page.locator('.home__repo')).toContainText('My workspace (tester)');
  // The user's own workspace, then the recent repositories, then the two ways to another one.
  expect(await choices(page)).toEqual([
    ['user', 'My workspace (tester)'],
    ['/fixtures/workspace', 'workspace'],
    ['folder', 'Choose folder…'],
    ['picker', 'Open your workspace…'],
  ]);
  await expect(page.locator('.home__card')).toHaveCount(0);

  await page.locator('.home__app[data-app="editor"]').click();
  await expect(statusBar(page)).toContainText(USER);
  await expect(picker(page)).toHaveCount(0);
  // Opened like one picked in the application: the backend keeps it as the active repository, and the
  // Editor and Github of the window's first repository open there.
  expect(await callsOf(page, 'ensure_user_workspace')).toHaveLength(1);
  expect(await callsOf(page, 'open_repository')).toEqual([{ path: USER }]);
  expect((await callsOf(page, 'select_repository')).at(-1)).toEqual({ path: USER });
  expect(await tabNames(page)).toEqual([expect.stringMatching(/Editor$/), 'Working changes – Github']);
});

test('the tabs of a window opened on the user workspace come back after a restart', async ({ page }) => {
  await installBackend(page);
  await page.goto('/');
  await page.locator('.home__app[data-app="diagram"]').click();
  await expect(statusBar(page)).toContainText(USER);
  await page.reload();
  await expect(statusBar(page)).toContainText(USER);
  expect(await tabNames(page)).toEqual(['Diagram']);
});

test('the active GitHub account names the user workspace of the new-tab page', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('test:gh-login', 'D-osc'));
  await installBackend(page);
  await page.goto('/');
  await expect(page.locator('.home__repo')).toContainText('My workspace (d-osc)');
  await page.locator('.home__app[data-app="github"]').click();
  await expect(statusBar(page)).toContainText('/home/tester/.pigry/users/d-osc/workspace');
});

test('the page waits while the user workspace is being created', async ({ page }) => {
  await installBackend(page);
  await page.goto('/');
  await page.evaluate(() => { window.testBackend.delay.ensure_user_workspace = 600; });
  await page.locator('.home__app[data-app="editor"]').click();
  // The tiles and the select step back until the workspace is there.
  await expect(page.locator('.home__apps')).toHaveAttribute('aria-busy', 'true');
  await expect(repository(page)).toBeDisabled();
  await expect(page.locator('.home__app[data-app="github"]')).toBeDisabled();
  await expect(picker(page)).toHaveCount(0);
  await expect(statusBar(page)).toContainText(USER);
  expect(await callsOf(page, 'ensure_user_workspace')).toHaveLength(1);
});

test('a user workspace that cannot be created leaves the choice to the application', async ({ page }) => {
  await installBackend(page);
  await page.goto('/');
  await page.evaluate(() => { window.testBackend.failures.ensure_user_workspace = 'User workspace: access is denied.'; });
  await page.locator('.home__app[data-app="editor"]').click();
  await expect(page.locator('.toast')).toContainText('User workspace: access is denied.');
  // The application's picker, on the workspace to try again.
  await expect(picker(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'User', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('a recent repository that cannot be opened leaves the choice to the application', async ({ page }) => {
  await installBackend(page);
  await page.goto('/');
  await page.evaluate(() => { window.testBackend.failures.open_repository = 'not a git repository: the folder is gone.'; });
  await repository(page).selectOption('/fixtures/workspace');
  await page.locator('.home__app[data-app="github"]').click();
  await expect(page.locator('.toast')).toContainText('not a git repository: the folder is gone.');
  await expect(picker(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Local', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('a fresh window keeps the application that is neither Editor nor Github', async ({ page }) => {
  await installBackend(page);
  await page.goto('/');
  await page.locator('.home__app[data-app="diagram"]').click();
  await expect(statusBar(page)).toContainText(USER);
  // It is not replaced by the Editor and Github that open on a window's first repository.
  expect(await tabNames(page)).toEqual(['Diagram']);
});

test('each new-tab page keeps the repository it chose, also while in the background', async ({ page }) => {
  await installBackend(page, {
    extraRepos: [
      { path: '/fixtures/client/site', name: 'site', entries: ['a.ts'] },
      { path: '/fixtures/cms/site', name: 'site', entries: ['b.ts'] },
      { path: '/fixtures/second-repo', name: 'second-repo', entries: ['beta.rs'] },
    ],
  });
  await page.goto('/');
  // The page and its list of recent repositories have loaded.
  await expect(repository(page).locator('option[value="/fixtures/second-repo"]')).toHaveCount(1);
  // Repositories in folders of the same name are told apart by the folder above.
  expect(await choices(page)).toEqual([
    ['user', 'My workspace (tester)'],
    ['/fixtures/workspace', 'workspace'],
    ['/fixtures/client/site', 'client/site'],
    ['/fixtures/cms/site', 'cms/site'],
    ['/fixtures/second-repo', 'second-repo'],
    ['folder', 'Choose folder…'],
    ['picker', 'Open your workspace…'],
  ]);
  await repository(page).selectOption('/fixtures/second-repo');
  await expect(page.locator('.home__repo')).toContainText('second-repo');

  // A page opened in front starts on the user's workspace again; the first kept its choice.
  await page.keyboard.press('Control+t');
  await expect(repository(page)).toHaveValue('user');
  await page.keyboard.press('Control+Shift+Tab');
  await expect(repository(page)).toHaveValue('/fixtures/second-repo');
  await page.locator('.home__app[data-app="editor"]').click();
  await expect(statusBar(page)).toContainText('/fixtures/second-repo');
});

test('"Choose folder…" makes the applications of the page open in the folder picked', async ({ page }) => {
  await installBackend(page, {
    extraRepos: [{ path: '/fixtures/third-repo', name: 'third-repo', entries: ['gamma.go'] }],
  });
  await page.goto('/');
  // The dialog closed without a folder: the choice is as it was.
  await page.evaluate(() => { window.testBackend.cancelPick = true; });
  await repository(page).selectOption('folder');
  expect(await callsOf(page, 'pick_repository')).toHaveLength(1);
  await expect(repository(page)).toHaveValue('user');

  await page.evaluate(() => {
    window.testBackend.cancelPick = false;
    window.testBackend.nextPickPath = '/fixtures/third-repo';
  });
  await repository(page).selectOption('folder');
  await expect(repository(page)).toHaveValue('/fixtures/third-repo');
  await expect(page.locator('.home__repo')).toContainText('third-repo');
  // The page stays to choose the application, which opens in that folder.
  await expect(page.locator('.home__app[data-app="editor"]')).toBeVisible();
  await page.locator('.home__app[data-app="editor"]').click();
  await expect(statusBar(page)).toContainText('/fixtures/third-repo');
});

test('"Open your workspace…" starts the application on the picker, and keeps that application', async ({ page }) => {
  await installBackend(page);
  await page.goto('/');
  await repository(page).selectOption('picker');
  await expect(page.locator('.home__repo')).toContainText('Open your workspace…');
  await page.locator('.home__app[data-app="diagram"]').click();
  await expect(picker(page)).toBeVisible();
  await visiblePane(page).locator('.home__recent-item').first().click();
  await expect(statusBar(page)).toContainText('/fixtures/workspace');
  // The first repository of the window does not replace the application with the Editor and Github.
  expect(await tabNames(page)).toEqual(['Diagram']);
});

test('the chat box starts Copilot in the repository the page has chosen', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('pigry:ai-providers', JSON.stringify([{
      id: 'fixture', name: 'Fixture', type: 'custom', apiFormat: 'openai',
      baseUrl: 'https://fixture.invalid/v1/chat/completions', apiKey: 'fixture',
      enabled: true, model: 'fixture-model',
      models: [{ id: 'fixture-model', name: 'fixture-model', enabled: true }],
    }]));
  });
  await installBackend(page, {
    extraRepos: [{ path: '/fixtures/second-repo', name: 'second-repo', entries: ['beta.rs'] }],
  });
  await page.goto('/');
  await repository(page).selectOption('/fixtures/second-repo');
  const box = page.getByRole('textbox', { name: 'Start a chat with Copilot' });
  await box.fill('What is in this repository?');
  await box.press('Enter');
  await expect(stripTabs(page).and(page.getByRole('tab', { selected: true }))).toHaveAttribute('aria-label', 'Copilot');
  await expect(statusBar(page)).toContainText('/fixtures/second-repo');
  await expect(page.getByRole('region', { name: 'Copilot', exact: true })).toContainText('What is in this repository?');
});
