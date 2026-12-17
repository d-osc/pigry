import { test, expect } from '@playwright/test';
import { installBackend, openFixture, pickWorkspace, repository, showApp, stripTabs } from './backend.mjs';
import { applications } from '../../src/app/tabs/applications.ts';

// A tab moved out of the strip gets a window of its own on the desktop; the
// browser preview stands one in with a popup, booted from the same `?tab=`.
const EDITOR_TAB = /Editor$/;
const EDITOR = expect.stringMatching(EDITOR_TAB);
const WORKING = 'Working changes – Github';
const SETTINGS = 'Settings';
/** The strip's tab(s) with an accessible name matching `name`. */
const stripTab = (page, name) => stripTabs(page).and(page.getByRole('tab', { name }));
/** The content of the tab in front; the others stay mounted but hidden. */
const visiblePane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const selectedTab = (page) => stripTabs(page).and(page.getByRole('tab', { selected: true }));
const names = (tabs) => tabs.evaluateAll((list) => list.map((tab) => tab.getAttribute('aria-label')));
const tabNames = (page) => names(stripTabs(page));

/** Control+T, then the tile of `app` — after choosing `repo` on the page, when one is given. */
async function launchFromNewTab(page, app, repo) {
  await page.keyboard.press('Control+t');
  if (repo) await repository(page).selectOption(repo);
  await page.locator(`.home__app[data-app="${app}"]`).click();
}

/** Pointer drag of the tab at `box` by (`dx`, `dy`) viewport pixels. */
async function dragTab(page, box, dx, dy) {
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 10 });
  await page.mouse.up();
}

/** Waits for the popup that stands in for the window of a detached tab. */
async function detachedWindow(popupPromise) {
  const popup = await popupPromise;
  await popup.waitForURL((url) => url.searchParams.has('tab'));
  await popup.waitForLoadState();
  return popup;
}

const tabOf = (popup) => new URL(popup.url()).searchParams.get('tab');

test.beforeEach(async ({ page }) => {
  await installBackend(page);
});

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the new-tab page is a grid of applications only; the workspace picker lives inside Editor and Github', async ({ page }) => {
  await page.goto('/');
  // New tab never shows "Open your workspace" — only the applications grid.
  await expect(page.locator('.home__card')).toHaveCount(0);
  await expect(page.locator('.home__app')).toHaveCount(applications.length);
  expect(await page.locator('.home__app').evaluateAll((tiles) => tiles.map((tile) => [
    tile.dataset.app, tile.querySelector('.home__app-label').textContent,
  ]))).toEqual(applications.map((app) => [app.id, app.label]));
  expect(await page.locator('.home__app').evaluateAll((tiles) => tiles.every((tile) => !tile.disabled))).toBe(true);
  await expect(page.getByRole('button', { name: 'Show AI chat' })).toBeDisabled();
  expect(await tabNames(page)).toEqual(['New tab']);
  // "+" opens a launcher page even when the tab in front already is one.
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await page.keyboard.press('Control+t');
  expect(await tabNames(page)).toEqual(['New tab', 'New tab', 'New tab']);

  // The page chooses the repository on the user's own workspace. "Open your workspace…" sends Editor
  // and Github to their picker instead, where the repository is chosen inside the application.
  await expect(repository(page)).toHaveValue('user');
  await repository(page).selectOption('picker');
  await page.locator('.home__app[data-app="editor"]').click();
  await expect(page.getByRole('heading', { name: 'Open your workspace' })).toBeVisible();
  await page.keyboard.press('Control+t');
  await repository(page).selectOption('picker');
  await page.locator('.home__app[data-app="github"]').click();
  await expect(visiblePane(page).getByRole('heading', { name: 'Open your workspace' })).toBeVisible();
});

test('a new tab launches an application in its own new tab, even when already open', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  // StatusBar is visible in Editor and Github, hidden on New tab, Settings and Extensions.
  await expect(visiblePane(page).locator('.status-bar')).toBeVisible();
  expect(await tabNames(page)).toEqual([EDITOR, WORKING]);
  // The title bar's repository switcher chip is gone — the status bar's path switches repositories now.
  await expect(page.getByRole('button', { name: 'Switch repository', exact: true })).toHaveCount(0);

  await page.keyboard.press('Control+t');
  await expect(visiblePane(page).locator('.status-bar')).toHaveCount(0);
  await page.locator('.home__app[data-app="settings"]').click();
  await expect(page.locator('.app-settings')).toBeVisible();
  await expect(visiblePane(page).locator('.status-bar')).toHaveCount(0);
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, SETTINGS]);

  // Launching Editor or Github from a new tab opens a fresh tab of it, right in the page's repository.
  await launchFromNewTab(page, 'editor');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', EDITOR);
  await expect(visiblePane(page).locator('.explorer-screen')).toBeVisible();
  await expect(visiblePane(page).locator('.status-bar')).toBeVisible();
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, SETTINGS, EDITOR]);

  await page.keyboard.press('Control+t');
  await expect(page.locator('.home__app[data-app="github"]')).toHaveAttribute('data-open', 'true');
  await page.locator('.home__app[data-app="github"]').click();
  await expect(selectedTab(page)).toHaveAttribute('aria-label', WORKING);
  await expect(visiblePane(page).locator('.status-bar')).toBeVisible();
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, SETTINGS, EDITOR, WORKING]);
});

test('browser shortcuts select, cycle, open and close tabs', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await launchFromNewTab(page, 'settings');
  await page.keyboard.press('Control+1');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', EDITOR);
  await page.keyboard.press('Control+2');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', WORKING);
  // 9 is the last tab.
  await page.keyboard.press('Control+9');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', SETTINGS);
  await page.keyboard.press('Control+Tab');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', EDITOR);
  await page.keyboard.press('Control+Shift+Tab');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', SETTINGS);

  // A fresh tab closes onto its left neighbour; a middle click closes too.
  await page.keyboard.press('Control+t');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'New tab');
  await page.keyboard.press('Control+w');
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, SETTINGS]);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', SETTINGS);
  await stripTab(page, WORKING).click({ button: 'middle' });
  expect(await tabNames(page)).toEqual([EDITOR, SETTINGS]);
});

test('tabs reorder by dragging', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await launchFromNewTab(page, 'settings');
  const [first, last] = await Promise.all([stripTabs(page).nth(0).boundingBox(), stripTabs(page).nth(2).boundingBox()]);
  // Settings (active) moves onto the first position.
  await dragTab(page, last, first.x + 40 - (last.x + last.width / 2), 0);
  expect(await tabNames(page)).toEqual([SETTINGS, EDITOR, WORKING]);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', SETTINGS);
  // Dropping it back where it came from: the tab under the pointer is now the first.
  const [moved, back] = await Promise.all([stripTabs(page).nth(0).boundingBox(), stripTabs(page).nth(2).boundingBox()]);
  await dragTab(page, moved, back.x + 40 - (moved.x + moved.width / 2), 0);
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, SETTINGS]);
});

test('a tab dropped outside the strip opens in a window of its own', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await launchFromNewTab(page, 'settings');
  await expect(page.locator('.app-settings')).toBeVisible();

  const popupPromise = page.context().waitForEvent('page');
  const box = await stripTab(page, SETTINGS).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + 260, { steps: 10 });
  // Out of the strip the tab follows the pointer as its own little window.
  await expect(page.locator('.tab-strip__ghost')).toHaveText(SETTINGS);
  await page.mouse.up();
  const popup = await detachedWindow(popupPromise);

  // The new window holds that tab alone and shows it at once.
  expect(JSON.parse(tabOf(popup))).toEqual({ app: 'settings' });
  await expect(popup.locator('.app-settings')).toBeVisible();
  expect(await names(stripTabs(popup))).toEqual([SETTINGS]);
  // The window it left no longer has it.
  expect(await tabNames(page)).toEqual([EDITOR, WORKING]);
  await expect(page.locator('.app-settings')).toHaveCount(0);
});

test('the tab menu moves a tab to a new window and closes its neighbours', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await launchFromNewTab(page, 'settings');

  const popupPromise = page.context().waitForEvent('page');
  await stripTab(page, WORKING).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move tab to new window' }).click();
  const popup = await detachedWindow(popupPromise);
  expect(JSON.parse(tabOf(popup))).toEqual({ app: 'github', section: 'working-changes', repoPath: '/fixtures/workspace' });
  await expect(popup.locator('.nav-item--active .nav-item__label')).toHaveText('Working changes');
  expect(await tabNames(page)).toEqual([EDITOR, SETTINGS]);

  await stripTab(page, EDITOR_TAB).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close tabs to the right' }).click();
  expect(await tabNames(page)).toEqual([EDITOR]);
  await launchFromNewTab(page, 'github');
  await stripTab(page, EDITOR_TAB).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close other tabs' }).click();
  expect(await tabNames(page)).toEqual([EDITOR]);
});

test('a new-tab page dragged out of the strip opens in a window of its own, with its repository', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await page.keyboard.press('Control+t');
  await repository(page).selectOption('/fixtures/workspace');

  const popupPromise = page.context().waitForEvent('page');
  const box = await stripTab(page, 'New tab').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + 260, { steps: 10 });
  await expect(page.locator('.tab-strip__ghost')).toHaveText('New tab');
  await page.mouse.up();
  const popup = await detachedWindow(popupPromise);

  // The new window shows that page alone, on the repository chosen on it before.
  expect(JSON.parse(tabOf(popup))).toEqual({ newtab: true, workspace: '/fixtures/workspace' });
  expect(await tabNames(popup)).toEqual(['New tab']);
  await expect(popup.locator('.home__app')).toHaveCount(applications.length);
  await expect(repository(popup)).toHaveValue('/fixtures/workspace');
  // The window it left no longer has it.
  expect(await tabNames(page)).toEqual([EDITOR, WORKING]);

  // An application launched on that page opens there, in that repository — and nowhere else.
  await popup.locator('.home__app[data-app="github"]').click();
  expect(await tabNames(popup)).toEqual([WORKING]);
  await expect(popup.locator('.nav-item--active .nav-item__label')).toHaveText('Working changes');
  expect(await tabNames(page)).toEqual([EDITOR, WORKING]);
});

test('the tab menu moves a new-tab page too, and a window whose only tab it was gets a fresh page', async ({ page }) => {
  await page.goto('/');
  expect(await tabNames(page)).toEqual(['New tab']);
  await repository(page).selectOption('picker');

  const popupPromise = page.context().waitForEvent('page');
  await stripTab(page, 'New tab').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move tab to new window' }).click();
  const popup = await detachedWindow(popupPromise);

  // "Open your workspace…" travels with the page: an application starts on its picker there.
  expect(JSON.parse(tabOf(popup))).toEqual({ newtab: true, workspace: 'picker' });
  expect(await tabNames(popup)).toEqual(['New tab']);
  await expect(repository(popup)).toHaveValue('picker');
  await popup.locator('.home__app[data-app="editor"]').click();
  expect(await tabNames(popup)).toEqual([EDITOR]);
  await expect(popup.getByRole('heading', { name: 'Open your workspace' })).toBeVisible();
  // The main window never ends up without a tab: a fresh page, without a choice.
  expect(await tabNames(page)).toEqual(['New tab']);
  await expect(repository(page)).toHaveValue('user');
});

test('Ctrl+click opens a Github screen in a tab of its own', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await showApp(page, 'Github');
  const pullRequests = () => visiblePane(page).locator('.nav-item').filter({ hasText: 'Pull requests' });
  await pullRequests().click({ modifiers: ['Control'] });
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, 'Pull requests – Github']);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Pull requests – Github');
  // The first Github tab kept its screen (each Github tab has its own side bar).
  await stripTab(page, WORKING).click();
  await expect(visiblePane(page).locator('.nav-item--active .nav-item__label')).toHaveText('Working changes');
  // A screen that is already open is only shown again.
  await pullRequests().click({ modifiers: ['Control'] });
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, 'Pull requests – Github']);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Pull requests – Github');
});

test('the GitHub mark after the Editor file tabs opens Github for that repository in a tab of its own', async ({ page }) => {
  await installBackend(page, {
    extraRepos: [{ path: '/fixtures/second-repo', name: 'second-repo', entries: ['beta.rs'] }],
  });
  await openFixture(page);
  // A second Editor, on a repository that no Github tab is open on.
  await launchFromNewTab(page, 'editor', '/fixtures/second-repo');
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/fixtures/second-repo');
  const mark = visiblePane(page).getByRole('button', { name: 'Open Github for second-repo' });
  await expect(mark).toBeVisible();
  await mark.click();
  // A Github tab beside it, on the same repository.
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, EDITOR, WORKING]);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', WORKING);
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/fixtures/second-repo');

  // With the Github tab of that repository open, the mark only brings it in front.
  await stripTabs(page).nth(2).click();
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/fixtures/second-repo');
  await mark.click();
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, EDITOR, WORKING]);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', WORKING);
});

test('the AI chat docks beside the tabs, resizes and expands', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await page.getByRole('button', { name: 'Show AI chat' }).click();
  const dock = page.getByRole('complementary', { name: 'AI chat' });
  await expect(dock).toBeVisible();
  const dockWidth = async () => Math.round((await dock.boundingBox()).width);
  expect(await dockWidth()).toBe(380);

  // The divider widens the chat towards the left.
  const divider = await page.getByRole('separator', { name: 'Resize AI chat' }).boundingBox();
  await page.mouse.move(divider.x + 2, divider.y + divider.height / 2);
  await page.mouse.down();
  await page.mouse.move(divider.x + 2 - 120, divider.y + divider.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect.poll(dockWidth).toBe(500);

  // Expanded, the chat takes most of the window.
  await page.getByRole('button', { name: 'Expand chat' }).click();
  await expect(dock).toHaveClass(/ai-dock--expanded/);
  expect(await dockWidth()).toBeGreaterThan(600);
  await page.getByRole('button', { name: 'Restore chat width' }).click();
  await expect.poll(dockWidth).toBe(500);

  // The chat belongs to the window, not to a tab, and comes back with it.
  await page.keyboard.press('Control+2');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', WORKING);
  await expect(dock).toBeVisible();
  await page.reload();
  await expect(dock).toBeVisible();
  await expect(selectedTab(page)).toHaveAttribute('aria-label', WORKING);
  await expect.poll(dockWidth).toBe(500);
  await page.getByRole('button', { name: 'Hide AI chat' }).click();
  await expect(dock).toHaveCount(0);
});

test('an extension application has no chat of its own — Copilot opens the window’s chat for it', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await launchFromNewTab(page, 'diagram', '/fixtures/workspace');
  const pane = visiblePane(page);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Diagram');

  // Wide as the window is, the application brings no chat panel and no "AI Agent" strip.
  await expect(pane.locator('.explorer-ai')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show AI Agent panel' })).toHaveCount(0);
  const dock = page.getByRole('complementary', { name: 'AI chat' });
  await expect(dock).toHaveCount(0);

  // Its tab holds the repository picked for it; Copilot opens the chat, and it is the only one.
  await expect(pane.locator('.status-bar')).toContainText('/fixtures/workspace');
  await page.getByRole('button', { name: 'Show AI chat' }).click();
  await expect(dock).toBeVisible();
  await expect(dock.locator('.explorer-ai')).toHaveCount(1);
  await expect(page.locator('.explorer-ai')).toHaveCount(1);
  // The chat answers as the application's own agent team.
  await expect(dock).toContainText(/default\s*@diagram answers/);

  // A shape selected in the application reaches that chat, and only while the application is in front.
  await pane.locator('.dgm__template').first().click();
  await pane.locator('svg [data-node]').first().click();
  await expect(dock.locator('.ai-composer__sel-chip--layer')).toHaveCount(1);
  await expect(pane.locator('.ai-composer__sel-chip--layer')).toHaveCount(0);
  await page.keyboard.press('Control+1');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', EDITOR);
  await expect(dock).toBeVisible();
  await expect(dock.locator('.ai-composer__sel-chip--layer')).toHaveCount(0);
  await page.keyboard.press('Control+3');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Diagram');
  await expect(dock.locator('.ai-composer__sel-chip--layer')).toHaveCount(1);

  await page.getByRole('button', { name: 'Hide AI chat' }).click();
  await expect(dock).toHaveCount(0);
  await expect(pane.locator('.explorer-ai')).toHaveCount(0);
});

test('the tabs of the window come back after a restart', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await launchFromNewTab(page, 'settings');
  await expect(page.locator('.app-settings')).toBeVisible();
  await page.keyboard.press('Control+t');
  await expect(page.locator('.home__app').first()).toBeVisible();

  // The launcher page is not worth restoring; the applications and the tab in front are.
  await page.reload();
  await expect(page.locator('.app-settings')).toBeVisible();
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, SETTINGS]);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', SETTINGS);
});

test('the start tab setting chooses the application in front when a repository first opens', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('pigry:default-screen', 'commit-graph'));
  await openFixture(page);
  await expect(page.locator('.commit-history')).toBeVisible();
  expect(await tabNames(page)).toEqual([EDITOR, 'Commit graph – Github']);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Commit graph – Github');
});

test('a window never ends up without a tab', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await page.keyboard.press('Control+w');
  await page.keyboard.press('Control+w');
  expect(await tabNames(page)).toEqual(['New tab']);
  // A repository is open: the page is the app grid alone, without the repository picker.
  await expect(page.locator('.home__card')).toHaveCount(0);
  await expect(page.locator('.home__app')).toHaveCount(applications.length);
  // Github opens right in the page's repository — the user's own workspace.
  await page.locator('.home__app[data-app="github"]').click();
  await expect(selectedTab(page)).toHaveAttribute('aria-label', WORKING);
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/users/tester/workspace');
  expect(await tabNames(page)).toEqual([WORKING]);
});

test('the account button opens the strip and leads to the Settings application', async ({ page }) => {
  await page.goto('/');
  const account = page.getByRole('button', { name: 'Account', exact: true });
  const [accountBox, tabsBox] = await Promise.all([account.boundingBox(), page.getByRole('tablist').boundingBox()]);
  expect(accountBox.x).toBeLessThan(tabsBox.x);

  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await account.click();
  await page.getByRole('menu', { name: 'Account' }).getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page.locator('.app-settings')).toBeVisible();
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, SETTINGS]);
});

test('every Extensions-group menu is an application on the new-tab page and opens in its own tab', async ({ page }) => {
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();

  await page.keyboard.press('Control+t');
  const extensionApps = applications.filter((app) => app.category === 'extension');
  await expect(page.locator('.home__app[data-category="extension"]')).toHaveCount(extensionApps.length);

  // Opening an extension launches it in place of the new-tab page, right in the page's repository,
  // with the status bar of that repository; "Open your workspace…" sends it to the picker instead.
  await repository(page).selectOption('picker');
  await page.locator('.home__app[data-app="diagram"]').click();
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, 'Diagram']);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Diagram');
  await expect(visiblePane(page).locator('.workspace-picker')).toBeVisible();
  await expect(visiblePane(page).getByRole('button', { name: 'User', exact: true })).toBeVisible();
  await pickWorkspace(page);
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/fixtures/workspace');

  // Opening the same extension from another new tab creates a new tab for it too.
  await page.keyboard.press('Control+t');
  await expect(page.locator('.home__app[data-app="diagram"]')).toHaveAttribute('data-open', 'true');
  await page.locator('.home__app[data-app="diagram"]').click();
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/users/tester/workspace');
  expect(await tabNames(page)).toEqual([EDITOR, WORKING, 'Diagram', 'Diagram']);

  // Switching off a built-in extension hides its tile from the new-tab page.
  await page.evaluate(() => {
    localStorage.setItem('pigry:disabled-menus', JSON.stringify(['board']));
    window.dispatchEvent(new CustomEvent('pigry:extensions-changed'));
  });
  await page.keyboard.press('Control+t');
  await expect(page.locator('.home__app[data-app="board"]')).toHaveCount(0);
  await expect(page.locator('.home__app[data-category="extension"]')).toHaveCount(extensionApps.length - 1);
});

test('two Editor tabs keep independent repositories when opened on different folders', async ({ page }) => {
  await installBackend(page, {
    entries: ['alpha.ts'],
    extraRepos: [{ path: '/fixtures/second-repo', name: 'second-repo', entries: ['beta.rs'] }],
  });
  await openFixture(page);
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/fixtures/workspace');
  await expect(visiblePane(page).getByRole('button', { name: 'alpha.ts', exact: true })).toBeVisible();

  // Open a second Editor tab via New tab, with the second repository chosen on that page.
  await launchFromNewTab(page, 'editor', '/fixtures/second-repo');
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/fixtures/second-repo');
  await expect(visiblePane(page).getByRole('button', { name: 'beta.rs', exact: true })).toBeVisible();
  await expect(visiblePane(page).getByRole('button', { name: 'alpha.ts', exact: true })).toHaveCount(0);

  // Switching back to the first Editor tab keeps its original folder and files intact.
  await stripTabs(page).nth(0).click();
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/fixtures/workspace');
  await expect(visiblePane(page).getByRole('button', { name: 'alpha.ts', exact: true })).toBeVisible();
  await expect(visiblePane(page).getByRole('button', { name: 'beta.rs', exact: true })).toHaveCount(0);
  await expect.poll(() =>
    page.evaluate(() =>
      window.testBackend.calls.filter((call) => call.cmd === 'select_repository').at(-1)?.args?.path,
    ),
  ).toBe('/fixtures/workspace');

  // Switching back to the second Editor tab keeps its second folder and re-selects it on the backend.
  await stripTabs(page).nth(2).click();
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/fixtures/second-repo');
  await expect(visiblePane(page).getByRole('button', { name: 'beta.rs', exact: true })).toBeVisible();
  await expect.poll(() =>
    page.evaluate(() =>
      window.testBackend.calls.filter((call) => call.cmd === 'select_repository').at(-1)?.args?.path,
    ),
  ).toBe('/fixtures/second-repo');
});

/** The repository path in the status bar of the tab in front. */
const repoPath = (page) => visiblePane(page).getByRole('button', { name: /^Switch repository/ });
const repoDialog = (page) => page.getByRole('dialog', { name: 'Switch repository' });
/** Lets pending backend replies and the React renders they cause land. */
const settle = (page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
/** Whether the status-bar path takes the focus: it cannot while the app behind the dialog is inert. */
const pathTakesFocus = (page) => page.evaluate(() => {
  const button = document.querySelector('.status-bar__path');
  button.focus();
  return document.activeElement === button;
});

test('the status-bar path opens a dialog that switches its tab to another repository', async ({ page }) => {
  await installBackend(page, {
    entries: ['alpha.ts'],
    extraRepos: [{ path: '/fixtures/second-repo', name: 'second-repo', entries: ['beta.rs'] }],
  });
  await openFixture(page);
  await visiblePane(page).locator('.tree-row[data-path="alpha.ts"]').click();
  await expect(visiblePane(page).locator('.monaco-editor').first()).toBeVisible();

  // A dialog over the tab: the app behind it steps back, while its editor stays mounted.
  await repoPath(page).click();
  const dialog = repoDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'second-repo' })).toBeVisible();
  await expect(page.locator('#root')).toHaveAttribute('inert', '');
  expect(await pathTakesFocus(page)).toBe(false);
  await expect(visiblePane(page).locator('.monaco-editor')).toHaveCount(1);

  // The window regaining focus re-syncs the folder already open; that is not a switch.
  const syncs = () => page.evaluate(() => window.testBackend.calls.filter((call) => call.cmd === 'select_repository').length);
  const before = await syncs();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(syncs).toBe(before + 1);
  await settle(page);
  await expect(dialog).toBeVisible();

  // Escape closes it, and the editor is exactly as it was: the file opened before is still open.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#root')).not.toHaveAttribute('inert');
  expect(await pathTakesFocus(page)).toBe(true);
  await expect(visiblePane(page).locator('.monaco-editor').first()).toBeVisible();

  // So does a press on the dimmed area outside the card.
  await repoPath(page).click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(20, 20);
  await expect(dialog).toHaveCount(0);
  await expect(repoPath(page)).toBeVisible();

  // Choosing another recent repository moves this tab to that folder.
  await repoPath(page).click();
  await dialog.locator('.home__recent-item', { hasText: 'second-repo' }).click();
  await expect(visiblePane(page).locator('.status-bar')).toContainText('/fixtures/second-repo');
  await expect(visiblePane(page).locator('.tree-row[data-path="beta.rs"]')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#root')).not.toHaveAttribute('inert');
});

test('the status-bar path refuses to switch while its tab has unsaved edits', async ({ page }) => {
  await installBackend(page, { entries: ['alpha.ts'] });
  await openFixture(page);
  await visiblePane(page).locator('.tree-row[data-path="alpha.ts"]').click();
  await visiblePane(page).locator('.editor-pane__editor .monaco-editor .view-lines').first().click();
  await page.keyboard.press('Control+End');
  // insertText skips Monaco's suggest widget, which would eat keystrokes.
  await page.keyboard.insertText('UNSAVED_EDIT();');
  await expect(visiblePane(page).locator('.editor-pane__dirty')).toBeVisible();

  await repoPath(page).click();
  await expect(page.locator('.toast').filter({ hasText: 'Save or close unsaved files before switching repositories.' })).toBeVisible();
  await expect(repoDialog(page)).toHaveCount(0);
  await expect(page.locator('#root')).not.toHaveAttribute('inert');
  await expect(visiblePane(page).locator('.monaco-editor').first()).toBeVisible();
});
