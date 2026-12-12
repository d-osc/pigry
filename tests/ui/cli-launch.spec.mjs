import { expect, test } from '@playwright/test';
import { installBackend, repository, stripTabs } from './backend.mjs';

/** The repository `pigry ./` names when the test backend's folder is the working directory. */
const FIXTURE = '/fixtures/workspace';
/** The user workspace of the test backend: no gh account, so the computer account names the folder. */
const USER = '/home/tester/.pigry/users/tester/workspace';
const visiblePane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const statusBar = (page) => visiblePane(page).locator('.status-bar');
const tabNames = (page) => stripTabs(page).evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('aria-label')));
const selectedTab = (page) => page.locator('[data-tab-id][aria-selected="true"]');
const callsOf = (page, cmd) =>
  page.evaluate((cmd) => window.testBackend.calls.filter((call) => call.cmd === cmd).map((call) => call.args), cmd);

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('pigry <folder>: a new tab with that repository chosen, and nothing opened before an application is picked there', async ({ page }) => {
  await installBackend(page, { launch: { folder: './', app: null } });
  await page.goto('/');
  // The page of a new tab; the folder as typed (`./`) is the repository the backend resolved it to.
  await expect(await tabNames(page)).toEqual(['New tab']);
  await expect(repository(page)).toHaveValue(FIXTURE);
  await expect(page.locator('.home__repo')).toContainText('workspace');
  await expect(page.locator('.home__app').first()).toBeVisible();
  await expect(statusBar(page)).toHaveCount(0);
  expect(await callsOf(page, 'open_repository')).toEqual([{ path: './' }]);
  // The repository was opened like one picked: it is among the recent ones from now on.
  await expect(repository(page).locator(`option[value="${FIXTURE}"]`)).toHaveCount(1);

  // An application of the page opens in it, as from any new tab.
  await page.locator('.home__app[data-app="docs"]').click();
  await expect(statusBar(page)).toContainText(FIXTURE);
  await expect(await tabNames(page)).toEqual(['Docs']);
});

for (const [name, tab] of [['docs', 'Docs'], ['chat', 'Copilot'], ['diagram', 'Diagram'], ['3d-model', '3D Model'], ['the-movie', 'The Movie'], ['novel-maker', 'Novel Maker'], ['report', 'Reports'], ['pdf', 'PDF Editor']]) {
  test(`pigry <folder> --${name}: that application alone, in that repository`, async ({ page }) => {
    await installBackend(page, { launch: { folder: FIXTURE, app: name } });
    await page.goto('/');
    await expect(selectedTab(page)).toHaveAttribute('aria-label', tab);
    expect(await tabNames(page)).toEqual([tab]);
    await expect(statusBar(page)).toContainText(FIXTURE);
    // No new-tab page is left behind, and the repository opened once, for this window.
    await expect(repository(page)).toHaveCount(0);
    expect(await callsOf(page, 'open_repository')).toEqual([{ path: FIXTURE }]);
  });
}

test('pigry <folder> --code and --git: the Editor and the Github application open there, the one asked for in front', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await installBackend(page, { launch: { folder: FIXTURE, app: 'code' } });
  await page.goto('/');
  const editor = expect.stringMatching(/Editor$/);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', editor);
  expect(await tabNames(page)).toEqual([editor, 'Working changes – Github']);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await expect(statusBar(page)).toContainText(FIXTURE);

  // --git: the same two tabs, the Github application in front — in a window of its own.
  await page.evaluate(() => localStorage.clear());
  await installBackend(page, { launch: { folder: FIXTURE, app: 'git' } });
  await page.goto('/');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Working changes – Github');
  expect(await tabNames(page)).toEqual([editor, 'Working changes – Github']);
  await expect(statusBar(page)).toContainText(FIXTURE);
});

test('pigry <folder> --code with tabs saved from last time: they come back, and the Editor is on the folder given', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await installBackend(page, {
    launch: { folder: FIXTURE, app: 'code' },
    extraRepos: [{ path: '/fixtures/second-repo', name: 'second-repo', entries: ['beta.rs'] }],
  });
  await page.addInitScript(() => {
    const tabs = [
      { app: 'github', section: 'pull-requests', repoPath: '/fixtures/second-repo' },
      { app: 'docs', repoPath: '/fixtures/second-repo' },
    ];
    localStorage.setItem('pigry:tabs', JSON.stringify({ version: 1, active: 0, tabs }));
  });
  await page.goto('/');
  // No Editor was saved: one opens on the folder given, at the end of the strip, in front.
  await expect(selectedTab(page)).toHaveAttribute('aria-label', expect.stringMatching(/Editor$/));
  expect(await tabNames(page)).toEqual(['Pull requests – Github', 'Docs', expect.stringMatching(/Editor$/)]);
  await expect(statusBar(page)).toContainText(FIXTURE);

  // --git on the same saved tabs: the Github application asked for is on the folder given — the
  // one saved is on another repository, so it gets a tab of its own.
  await page.evaluate(() => localStorage.clear());
  await installBackend(page, {
    launch: { folder: FIXTURE, app: 'git' },
    extraRepos: [{ path: '/fixtures/second-repo', name: 'second-repo', entries: ['beta.rs'] }],
  });
  await page.goto('/');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Working changes – Github');
  expect(await tabNames(page)).toEqual(['Pull requests – Github', 'Docs', 'Working changes – Github']);
  await expect(statusBar(page)).toContainText(FIXTURE);
});

test('pigry --<application> without a folder: the application opens in the user’s own workspace', async ({ page }) => {
  await installBackend(page, { launch: { folder: null, app: 'diagram' } });
  await page.goto('/');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Diagram');
  expect(await tabNames(page)).toEqual(['Diagram']);
  await expect(statusBar(page)).toContainText(USER);
  expect(await callsOf(page, 'ensure_user_workspace')).toHaveLength(1);
});

test('pigry --<application> without a folder on a window whose pages come back from last time: they come back, and the application is not opened later over a new tab', async ({ page }) => {
  await installBackend(page, { launch: { folder: null, app: 'diagram' } });
  await page.addInitScript(() => {
    const tabs = [{ app: 'browser', page: { url: 'https://example.com/', title: 'Example Domain' } }];
    localStorage.setItem('pigry:tabs', JSON.stringify({ version: 1, active: 0, tabs }));
  });
  await page.goto('/');
  // The page kept is what the window starts on; nothing opens for the command line.
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Example Domain');
  expect(await tabNames(page)).toEqual(['Example Domain']);

  // A new tab of the strip is the new-tab page, and stays one: what the command line asked
  // for is not kept until a new-tab page happens to be in front.
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await expect(await tabNames(page)).toEqual(['Example Domain', 'New tab']);
  await expect(page.locator('.home__app').first()).toBeVisible();
  await page.waitForTimeout(400);
  expect(await tabNames(page)).toEqual(['Example Domain', 'New tab']);
  expect(await callsOf(page, 'ensure_user_workspace')).toHaveLength(0);
});

test('a name that is no application says so; the folder opens as if none was named', async ({ page }) => {
  await installBackend(page, { launch: { folder: FIXTURE, app: 'nope' } });
  await page.goto('/');
  await expect(page.locator('.toast')).toContainText('Unknown application "--nope"');
  await expect(page.locator('.toast')).toContainText('code, git, chat, diagram');
  await expect(await tabNames(page)).toEqual(['New tab']);
  await expect(repository(page)).toHaveValue(FIXTURE);
});

test('a folder that cannot be opened says so, and an application asked for starts on its workspace picker', async ({ page }) => {
  await installBackend(page, { launch: { folder: '/fixtures/gone', app: 'docs' }, failures: { open_repository: 'not a git repository: the folder is gone.' } });
  await page.goto('/');
  await expect(page.locator('.toast')).toContainText('Could not open "/fixtures/gone": not a git repository: the folder is gone.');
  await expect(await tabNames(page)).toEqual(['Docs']);
  await expect(page.getByRole('heading', { name: 'Open your workspace' })).toBeVisible();

  // A folder alone: the new tab of a window that was given nothing.
  await page.evaluate(() => localStorage.clear());
  await installBackend(page, { launch: { folder: '/fixtures/gone', app: null }, failures: { open_repository: 'not a git repository: the folder is gone.' } });
  await page.goto('/');
  await expect(page.locator('.toast')).toContainText('Could not open "/fixtures/gone"');
  await expect(await tabNames(page)).toEqual(['New tab']);
  await expect(repository(page)).toHaveValue('user');
});

test('a command line the backend refuses is shown, and the window starts as usual', async ({ page }) => {
  await installBackend(page, { launch: { folder: null, app: null }, failures: { get_launch_request: 'Expected one folder. Quote paths containing spaces.' } });
  await page.goto('/');
  await expect(page.locator('.toast')).toContainText('Expected one folder. Quote paths containing spaces.');
  await expect(await tabNames(page)).toEqual(['New tab']);
  await expect(page.locator('.home__app').first()).toBeVisible();
});
