/** The Browser application against the test backend: every Browser tab is one page — a tab of
 *  the window's strip, as in a browser — with its address bar; what a page tells the window;
 *  bookmarks; the webview shown and hidden with the tab and with whatever is drawn over it; and
 *  the pages kept with the tabs for the next opening. With HELP_CAPTURE=1 it also takes the
 *  picture of the in-app guide (public/help/browser.jpg). */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { LANDED } from '../../src/extensions/browser/browserLogic.ts';
import { installBackend, stripTabs } from './backend.mjs';

const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const browser = (page) => pane(page).locator('.browser');
const address = (page) => browser(page).getByRole('textbox', { name: 'Address and search' });
const startBox = (page) => browser(page).getByRole('textbox', { name: 'Search or enter address' });
const button = (page, name) => browser(page).getByRole('button', { name, exact: true });
/** A tab of the window's strip, by what it is called there. */
const tab = (page, name) => page.getByRole('tab', { name, exact: true });
/** What the Browser says for the window, under the strip. */
const notice = (page) => page.getByRole('status', { name: 'Browser' });
const callsOf = (page, cmd) => page.evaluate((cmd) => window.testBackend.calls.filter((call) => call.cmd === cmd).map((call) => call.args), cmd);
const lastCall = async (page, cmd) => (await callsOf(page, cmd)).at(-1);
/** The pages the backend was asked to make, and whether each was shown as it was made. */
const made = async (page) => (await callsOf(page, 'browser_create')).map((call) => [call.url, call.visible]);

/** A new-tab page, and the Browser opened from it — no repository needed. */
async function openBrowser(page, options) {
  await installBackend(page, options);
  await page.goto('/');
  await page.locator('.home__app[data-app="browser"]').click();
  await expect(browser(page)).toBeVisible();
}

/** What a page tells the window it belongs to. */
const tell = (page, event) => page.evaluate((event) => window.testBackend.emit('browser-event', event, 'main'), event);

/** The page `id` reports its document finished loading: it is at `url`, having come by `how`
 *  (`navigate`, `reload` or `back_forward`), and is called `title`. */
async function landed(page, id, url, how = 'navigate', title = '') {
  await page.evaluate((answer) => { window.testBackend.pageAnswer = answer; }, JSON.stringify([url, how, title]));
  await tell(page, { kind: 'load', id, started: false, url });
}

/** The move a page tells of inside its own history: `[address, how]`. */
const move = (url, how) => JSON.stringify([url, how]);

/** The Browser with one tab on example.com, called "Example Domain": its page's id among the webviews. */
async function openExample(page) {
  await openBrowser(page);
  await startBox(page).fill('example.com');
  await startBox(page).press('Enter');
  await expect.poll(() => made(page)).toEqual([['https://example.com', true]]);
  const id = (await callsOf(page, 'browser_create'))[0].id;
  await tell(page, { kind: 'load', id, started: true, url: 'https://example.com/' });
  await tell(page, { kind: 'title', id, title: 'Example Domain' });
  await landed(page, id, 'https://example.com/');
  await expect(stripTabs(page)).toHaveText(['Example Domain']);
  return id;
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the Browser opens from the new-tab page without a repository, on one start page — a tab of the strip, with no strip of pages of its own', async ({ page }) => {
  await openBrowser(page);
  await expect(stripTabs(page)).toHaveText(['New page']);
  // No repository was opened for it, and it has no status bar to switch one from.
  expect(await callsOf(page, 'open_repository')).toEqual([]);
  expect(await callsOf(page, 'ensure_user_workspace')).toEqual([]);
  await expect(browser(page).locator('.status-bar')).toHaveCount(0);
  // The pages are the tabs of the window: the Browser has no tablist, and no + of its own.
  await expect(browser(page).getByRole('tablist')).toHaveCount(0);
  await expect(browser(page).getByRole('button', { name: 'New page' })).toHaveCount(0);
  // The address bar is ready, as a browser's new page has it.
  await expect(address(page)).toBeFocused();
  await expect(address(page)).toHaveValue('');
  await expect(button(page, 'Back')).toBeDisabled();
  await expect(button(page, 'Reload')).toBeDisabled();
  // No page yet; what the application reloaded left behind is swept first.
  expect(await callsOf(page, 'browser_create')).toEqual([]);
  expect(await callsOf(page, 'browser_prune')).toEqual([{ keep: [] }]);
});

test('an address typed on the start page opens the page, and what the page says names its tab', async ({ page }) => {
  await openBrowser(page);
  await startBox(page).fill('  example.com  ');
  await startBox(page).press('Enter');
  await expect.poll(() => made(page)).toEqual([['https://example.com', true]]);
  const id = (await callsOf(page, 'browser_create'))[0].id;
  // The page is the tab in front, so its webview is shown, over the page area.
  const box = await browser(page).locator('.browser__area').boundingBox();
  const [first] = await callsOf(page, 'browser_create');
  expect([first.x, first.y, first.width, first.height]).toEqual([box.x, box.y, box.width, box.height]);
  // Until the page says what it is called, its tab is named after the place it set out for.
  await expect(stripTabs(page)).toHaveText(['example.com']);
  await expect(address(page)).toHaveValue('example.com');
  // The lock says the address is secure, as its being shown without https:// does.
  await expect(browser(page).locator('.browser__address-box svg')).toHaveClass(/lucide-lock/);
  await expect(startBox(page)).toHaveCount(0);

  // A redirect: the page is where its document started loading.
  await tell(page, { kind: 'load', id, started: true, url: 'https://www.example.com/' });
  await expect(address(page)).toHaveValue('www.example.com/');
  await expect(stripTabs(page)).toHaveText(['www.example.com']);
  await expect(button(page, 'Stop loading')).toBeVisible();
  await tell(page, { kind: 'title', id, title: '  Example Domain  ' });
  await landed(page, id, 'https://www.example.com/');
  await expect(stripTabs(page)).toHaveText(['Example Domain']);
  await expect(page).toHaveTitle(/Example Domain — pigry/);
  await expect(button(page, 'Reload')).toBeVisible();
  await expect(button(page, 'Back')).toBeDisabled();
  await expect(notice(page)).toHaveCount(0);
});

test('until the webview of a page is up, the page area says so; a page that could not be made says that', async ({ page }) => {
  await openBrowser(page, {});
  await page.evaluate(() => { window.testBackend.delay.browser_create = 600; });
  await startBox(page).fill('example.com');
  await startBox(page).press('Enter');
  await expect(browser(page).getByRole('status')).toHaveText('Opening the page…');
  await expect(browser(page).getByRole('status')).toHaveCount(0, { timeout: 5000 });

  // A second tab, and its page cannot be made: it is not tried again until it is sent somewhere else.
  await page.evaluate(() => { window.testBackend.delay.browser_create = 0; window.testBackend.failures.browser_create = 'invalid url: empty host'; });
  await address(page).focus();
  await page.keyboard.press('Control+t');
  await expect(stripTabs(page)).toHaveText(['example.com', 'New page']);
  await expect(address(page)).toBeFocused();
  await address(page).fill('example.org');
  await address(page).press('Enter');
  await expect(browser(page).getByRole('status')).toHaveText('This page could not be opened: invalid url: empty host');
  expect(await callsOf(page, 'browser_create')).toHaveLength(2);
  await page.evaluate(() => { delete window.testBackend.failures.browser_create; });
  await address(page).fill('example.org');
  await address(page).press('Enter');
  await expect(browser(page).getByRole('status')).toHaveCount(0);
  expect(await callsOf(page, 'browser_create')).toHaveLength(3);
});

test('a page keeps where it has been: Back and Forward go through its own history, and a typed address loads again', async ({ page }) => {
  const id = await openExample(page);
  await tell(page, { kind: 'load', id, started: true, url: 'https://example.com/more' });
  await landed(page, id, 'https://example.com/more');
  await expect(address(page)).toHaveValue('example.com/more');
  // A document on its way has said nothing yet of what it is called: the tab is named after where
  // the page is.
  await expect(stripTabs(page)).toHaveText(['example.com']);
  await expect(button(page, 'Back')).toBeEnabled();
  await expect(button(page, 'Forward')).toBeDisabled();

  await button(page, 'Back').click();
  expect(await lastCall(page, 'browser_eval')).toEqual({ id, js: 'history.back()' });
  await landed(page, id, 'https://example.com/', 'back_forward');
  await expect(address(page)).toHaveValue('example.com/');
  await expect(button(page, 'Back')).toBeDisabled();
  await expect(button(page, 'Forward')).toBeEnabled();

  await button(page, 'Forward').click();
  await landed(page, id, 'https://example.com/more', 'back_forward');
  await expect(address(page)).toHaveValue('example.com/more');
  await expect(button(page, 'Forward')).toBeDisabled();
  // The first address of the page is still where Back goes.
  await button(page, 'Back').click();
  await landed(page, id, 'https://example.com/', 'back_forward');
  await expect(button(page, 'Back')).toBeDisabled();

  // Reload is a load of the page by the page itself, and keeps the history as it was.
  await button(page, 'Reload').click();
  expect(await lastCall(page, 'browser_eval')).toEqual({ id, js: 'location.reload()' });
  await landed(page, id, 'https://example.com/', 'reload');
  await expect(button(page, 'Back')).toBeDisabled();

  // Stop while loading: the engine is asked to stop (a document on its way too), and the page is
  // asked where it stayed.
  await tell(page, { kind: 'load', id, started: true, url: 'https://example.com/' });
  await button(page, 'Stop loading').click();
  expect(await lastCall(page, 'browser_stop')).toEqual({ id });
  expect(await lastCall(page, 'browser_eval_read')).toEqual({ id, js: LANDED });
  await landed(page, id, 'https://example.com/', 'navigate', 'Example Domain');
  await expect(button(page, 'Reload')).toBeVisible();
  await expect(stripTabs(page)).toHaveText(['Example Domain']);

  // The address bar sends the page: loaded again, even for the address it is at.
  await address(page).fill('example.org');
  await expect(address(page)).toHaveValue('example.org');
  await address(page).press('Enter');
  expect(await lastCall(page, 'browser_navigate')).toEqual({ id, url: 'https://example.org' });
  await tell(page, { kind: 'load', id, started: true, url: 'https://example.org/' });
  // The tab follows where its page goes.
  await expect(stripTabs(page)).toHaveText(['example.org']);
  await landed(page, id, 'https://example.org/');
  await expect(address(page)).toHaveValue('example.org/');
  await expect(button(page, 'Back')).toBeEnabled();

  // What is not an address is looked for; a place of this machine is http.
  await address(page).fill('localhost:3000/app');
  await address(page).press('Enter');
  expect((await lastCall(page, 'browser_navigate')).url).toBe('http://localhost:3000/app');
  await tell(page, { kind: 'load', id, started: true, url: 'http://localhost:3000/app' });
  await landed(page, id, 'http://localhost:3000/app');
  await expect(address(page)).toHaveValue('http://localhost:3000/app');
  // A place of this machine over http is not called secure: no lock there.
  await expect(browser(page).locator('.browser__address-box svg')).toHaveClass(/lucide-globe/);
  await address(page).fill('weather chiang mai');
  await address(page).press('Enter');
  expect((await lastCall(page, 'browser_navigate')).url).toBe('https://www.google.com/search?q=weather%20chiang%20mai');
});

test('what a page asks for: a tab opened behind, one in front, a move inside the page, and the keys of the application', async ({ page }) => {
  const id = await openExample(page);

  // Ctrl-click or the middle button on a link of the page: a tab right after this one, behind
  // the tab in front — mounted, and its page made, only once it is shown.
  await tell(page, { kind: 'action', id, action: 'open-bg', data: 'https://example.com/second' });
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'example.com']);
  await expect(tab(page, 'Example Domain')).toHaveAttribute('aria-selected', 'true');
  expect(await callsOf(page, 'browser_create')).toHaveLength(1);

  // A single-page application moves inside itself.
  await tell(page, { kind: 'action', id, action: 'url', data: 'https://example.com/#section' });
  await expect(address(page)).toHaveValue('example.com/#section');
  await expect(button(page, 'Back')).toBeEnabled();
  await tell(page, { kind: 'action', id, action: 'url', data: move('https://example.com/', 'move') });
  await expect(button(page, 'Back')).toBeDisabled();
  await expect(button(page, 'Forward')).toBeEnabled();
  await tell(page, { kind: 'action', id, action: 'url', data: move('https://example.com/#section', 'push') });
  await expect(button(page, 'Forward')).toBeDisabled();
  await tell(page, { kind: 'action', id, action: 'url', data: move('https://example.com/#section', 'move') });
  await expect(address(page)).toHaveValue('example.com/#section');
  await expect(button(page, 'Forward')).toBeDisabled();
  await tell(page, { kind: 'action', id, action: 'url', data: move('https://example.com/', 'move') });
  await expect(address(page)).toHaveValue('example.com/');
  await tell(page, { kind: 'action', id, action: 'url', data: move('https://example.com/first', 'replace') });
  await expect(address(page)).toHaveValue('example.com/first');
  await expect(button(page, 'Back')).toBeDisabled();
  await tell(page, { kind: 'action', id, action: 'url', data: move('https://example.com/#section', 'move') });
  await expect(button(page, 'Forward')).toBeDisabled();
  await expect(address(page)).toHaveValue('example.com/#section');

  // A link that asked for a window of its own opens in front, right after the tab that asked.
  await tell(page, { kind: 'action', id, action: 'open', data: 'https://example.org/' });
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'example.org', 'example.com']);
  await expect(tab(page, 'example.org')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => made(page)).toEqual([
    ['https://example.com', true],
    ['https://example.org/', true],
  ]);
  // Selected text to look for: a tab with the search, right after the tab it was selected in and in front.
  await tell(page, { kind: 'action', id, action: 'search', data: 'react hooks' });
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'www.google.com', 'example.org', 'example.com']);
  await expect(tab(page, 'www.google.com')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => made(page)).toEqual([
    ['https://example.com', true],
    ['https://example.org/', true],
    ['https://www.google.com/search?q=react%20hooks', true],
  ]);

  // Something that is not the web is not opened — and said of, under the strip.
  await tell(page, { kind: 'action', id, action: 'open', data: 'mailto:someone@example.com' });
  await expect(notice(page)).toHaveText('That link asks for mailto and was not opened.');
  await expect(stripTabs(page)).toHaveCount(4);

  // The tab that stayed behind is shown: its page is made then.
  await tab(page, 'example.com').click();
  expect(await lastCall(page, 'browser_create')).toMatchObject({ url: 'https://example.com/second', visible: true });
  // Ctrl+L in the page: the application takes the keyboard back and the address bar is selected.
  // (A key comes from the page in front — the one that has the keyboard.)
  const front = (await callsOf(page, 'browser_create')).at(-1).id;
  await tell(page, { kind: 'action', id: front, action: 'key', data: 'ctrl+l' });
  await expect(address(page)).toBeFocused();
  expect(await lastCall(page, 'browser_focus_host')).not.toBeUndefined();
  await expect(address(page)).toHaveValue('example.com/second');

  // Ctrl+D in the page bookmarks the page in front.
  await tell(page, { kind: 'action', id: front, action: 'key', data: 'ctrl+d' });
  await expect(browser(page).getByRole('button', { name: 'Remove bookmark' })).toHaveAttribute('aria-pressed', 'true');

  // Ctrl+T in the page: a Browser tab right after this one and in front, the address bar ready.
  await tell(page, { kind: 'action', id: front, action: 'key', data: 'ctrl+t' });
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'www.google.com', 'example.org', 'example.com', 'New page']);
  await expect(tab(page, 'New page')).toHaveAttribute('aria-selected', 'true');
  await expect(address(page)).toBeFocused();
  await expect(address(page)).toHaveValue('');
  await address(page).fill('example.net');
  await address(page).press('Enter');
  await expect.poll(async () => (await callsOf(page, 'browser_create')).length).toBe(5);
  const fifth = (await callsOf(page, 'browser_create')).at(-1).id;

  // Ctrl+W in the page closes its tab — and its webview with it; the tab to its left takes over
  // (it was the last one), and the shortcuts of the window are passed on from its page.
  await tell(page, { kind: 'action', id: fifth, action: 'key', data: 'ctrl+w' });
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'www.google.com', 'example.org', 'example.com']);
  await expect(tab(page, 'example.com')).toHaveAttribute('aria-selected', 'true');
  expect(await callsOf(page, 'browser_close')).toEqual([{ id: fifth }]);
  const before = (await callsOf(page, 'browser_focus_host')).length;
  await tell(page, { kind: 'action', id: front, action: 'key', data: 'ctrl+k' });
  await expect.poll(async () => (await callsOf(page, 'browser_focus_host')).length).toBe(before + 1);
  await expect(page.locator('.command-palette')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.command-palette')).toHaveCount(0);

  // Inspect needs a development build of the application.
  await tell(page, { kind: 'action', id: front, action: 'inspect', data: '' });
  await expect(notice(page)).toHaveText('Developer tools are in development builds of PIGRY only.');
});

test('a window a script asked for is refused and said of — under the strip, by whichever tab is in front — and opens when the user says so, beside the tab that asked', async ({ page }) => {
  const id = await openExample(page);
  await tell(page, { kind: 'action', id, action: 'open-bg', data: 'https://example.com/second' });
  // The tab behind, shown once so that its page exists — and left again: it stays mounted.
  await tab(page, 'example.com').click();
  const behind = (await callsOf(page, 'browser_create')).at(-1).id;
  await tab(page, 'Example Domain').click();
  await expect(tab(page, 'Example Domain')).toHaveAttribute('aria-selected', 'true');

  // The page behind asks for a window of its own, with no click of the user behind it.
  await tell(page, { kind: 'action', id: behind, action: 'popup', data: 'https://example.org/popup' });
  await expect(notice(page)).toHaveText('A page asked to open example.org in a window of its own.Open it');
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'example.com']);
  // Said yes to: it opens in front, right after the tab that asked for it — the one behind.
  await notice(page).getByRole('button', { name: 'Open it' }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'example.com', 'example.org']);
  await expect(tab(page, 'example.org')).toHaveAttribute('aria-selected', 'true');
  expect(await lastCall(page, 'browser_create')).toMatchObject({ url: 'https://example.org/popup', visible: true });

  // What is not of the web is not offered; what is, goes when it is dismissed.
  await tell(page, { kind: 'action', id: behind, action: 'popup', data: 'javascript:alert(1)' });
  await expect(notice(page)).toHaveCount(0);
  await tell(page, { kind: 'action', id: behind, action: 'popup', data: 'https://example.net/' });
  await expect(notice(page)).toHaveText('A page asked to open example.net in a window of its own.Open it');
  await notice(page).getByRole('button', { name: 'Dismiss' }).click();
  await expect(notice(page)).toHaveCount(0);
  expect(await callsOf(page, 'browser_create')).toHaveLength(3);
});

test('a file a page asks for is said of, and the page stays where it was', async ({ page }) => {
  const id = await openExample(page);
  // From the address bar: the page sets out for the file — and stays on the page it was on.
  await page.evaluate(() => { window.testBackend.pageAnswer = JSON.stringify(['https://example.com/', 'navigate', 'Example Domain']); });
  await address(page).fill('example.com/report.zip');
  await address(page).press('Enter');
  await expect(address(page)).toHaveValue('example.com/report.zip');
  expect(await lastCall(page, 'browser_navigate')).toEqual({ id, url: 'https://example.com/report.zip' });
  await tell(page, { kind: 'action', id, action: 'download', data: 'report.zip' });
  await expect(notice(page)).toHaveText('Downloading report.zip…');
  await expect(stripTabs(page)).toHaveText(['Example Domain']);
  await expect(address(page)).toHaveValue('example.com/');
  await expect(button(page, 'Reload')).toBeVisible();
  await expect(button(page, 'Back')).toBeDisabled();

  await tell(page, { kind: 'action', id, action: 'downloaded', data: 'C:\\Users\\someone\\Downloads\\report.zip' });
  await expect(notice(page)).toHaveText('report.zip was downloaded.Show in folder');
  await notice(page).getByRole('button', { name: 'Show in folder' }).click();
  expect(await lastCall(page, 'browser_reveal')).toEqual({ path: 'C:\\Users\\someone\\Downloads\\report.zip' });
  await expect(notice(page)).toHaveCount(0);

  // One that does not arrive is said of too.
  await tell(page, { kind: 'action', id, action: 'download', data: 'setup.exe' });
  await tell(page, { kind: 'action', id, action: 'download-failed', data: '' });
  await expect(notice(page)).toHaveText('setup.exe could not be downloaded.');
});

test('tabs: Ctrl+T, the middle button and ×, Ctrl+W, and a tab closed brought back with Ctrl+Shift+T', async ({ page }) => {
  await openExample(page);
  // Ctrl+T while the Browser has the keyboard opens a Browser tab right after it, in front.
  await address(page).focus();
  await page.keyboard.press('Control+t');
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'New page']);
  await expect(tab(page, 'New page')).toHaveAttribute('aria-selected', 'true');
  await expect(address(page)).toBeFocused();
  await address(page).fill('example.org');
  await address(page).press('Enter');
  await expect.poll(async () => (await callsOf(page, 'browser_create')).length).toBe(2);
  const second = (await callsOf(page, 'browser_create'))[1].id;
  await tell(page, { kind: 'load', id: second, started: true, url: 'https://example.org/' });
  await tell(page, { kind: 'title', id: second, title: 'Example org' });
  await landed(page, second, 'https://example.org/');
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'Example org']);

  // The middle button closes the tab it is pressed on — and its webview with it.
  await tab(page, 'Example Domain').click({ button: 'middle' });
  await expect(stripTabs(page)).toHaveText(['Example org']);
  const first = (await callsOf(page, 'browser_create'))[0].id;
  expect(await callsOf(page, 'browser_close')).toEqual([{ id: first }]);
  // Ctrl+Shift+T brings it back where it stood, with where its page was.
  await address(page).focus();
  await page.keyboard.press('Control+Shift+t');
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'Example org']);
  await expect(tab(page, 'Example Domain')).toHaveAttribute('aria-selected', 'true');
  expect(await lastCall(page, 'browser_create')).toMatchObject({ url: 'https://example.com/', visible: true });

  // Ctrl+W closes the tab in front; the one beside it takes over.
  await address(page).focus();
  await page.keyboard.press('Control+w');
  await expect(stripTabs(page)).toHaveText(['Example org']);
  await expect(tab(page, 'Example org')).toHaveAttribute('aria-selected', 'true');

  // The Browser menu says whether a page closed before can come back; × closes the last tab, and
  // the window stays on its launcher page.
  await address(page).focus();
  await page.keyboard.press('Control+Shift+t');
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'Example org']);
  await expect(tab(page, 'Example Domain')).toHaveAttribute('aria-selected', 'true');
  await button(page, 'Browser menu').click();
  const menu = page.getByRole('menu', { name: 'Browser menu' });
  await expect(menu.getByRole('menuitem', { name: 'Reopen closed page' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Close Example Domain' }).click();
  await page.getByRole('button', { name: 'Close Example org' }).click();
  await expect(browser(page)).toHaveCount(0);
  await expect(stripTabs(page)).toHaveText(['New tab']);
  await expect(page.locator('.home__apps')).toBeVisible();
});

test('bookmarks: the star keeps the page, the menu and the start page list it, and it is there in every tab', async ({ page }) => {
  await openExample(page);
  await button(page, 'Bookmark this page').click();
  await expect(button(page, 'Remove bookmark')).toHaveAttribute('aria-pressed', 'true');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pigry:browser:bookmarks')))).toEqual([{ url: 'https://example.com/', title: 'Example Domain' }]);

  await button(page, 'Bookmarks').click();
  const menu = page.getByRole('menu', { name: 'Bookmarks' });
  await expect(menu.getByRole('menuitem', { name: 'Remove bookmark' })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Example Domain' }).click();
  await expect(menu).toHaveCount(0);

  // Home makes the tab its start page, which shows the bookmark as a tile; the tile opens it in this tab.
  await button(page, 'Home').click();
  await expect(startBox(page)).toBeVisible();
  await expect(stripTabs(page)).toHaveText(['New page']);
  const tile = browser(page).locator('.browser__tiles').getByRole('button', { name: /Example Domain/ });
  await expect(tile).toBeVisible();
  await tile.click();
  await expect.poll(async () => (await callsOf(page, 'browser_create')).length).toBe(2);
  expect((await callsOf(page, 'browser_create')).at(-1).url).toBe('https://example.com/');
  await expect(browser(page).getByRole('button', { name: 'Remove bookmark' })).toHaveAttribute('aria-pressed', 'true');

  // Bookmarked again is taken away.
  await button(page, 'Remove bookmark').click();
  await expect(browser(page).getByRole('button', { name: 'Bookmark this page' })).toHaveAttribute('aria-pressed', 'false');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pigry:browser:bookmarks')))).toEqual([]);
});

test('the webview of the page is hidden while something of the application is drawn over it, and with the tab', async ({ page }) => {
  await openExample(page);
  const id = (await callsOf(page, 'browser_create'))[0].id;

  // A menu of the Browser over the page area.
  await button(page, 'Browser menu').click();
  await expect(page.getByRole('menu', { name: 'Browser menu' })).toBeVisible();
  await expect.poll(async () => lastCall(page, 'browser_set_visible')).toEqual({ id, visible: false });
  await expect(browser(page).getByRole('status')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect.poll(async () => lastCall(page, 'browser_set_visible')).toEqual({ id, visible: true });

  // Another tab of the window in front.
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  await expect(browser(page)).toBeHidden();
  await expect.poll(async () => lastCall(page, 'browser_set_visible')).toEqual({ id, visible: false });
  await tab(page, 'Example Domain').click();
  await expect(browser(page)).toBeVisible();
  await expect.poll(async () => lastCall(page, 'browser_set_visible')).toEqual({ id, visible: true });

  // The page area moves (the window gets wider): the webview follows.
  await page.setViewportSize({ width: 1200, height: 768 });
  const area = await browser(page).locator('.browser__area').boundingBox();
  await expect.poll(async () => {
    const shifted = await lastCall(page, 'browser_position');
    return [shifted?.x, shifted?.width];
  }).toEqual([area.x, area.width]);

  // Closing the tab closes the webview of its page.
  await page.getByRole('button', { name: 'Close Example Domain' }).click();
  await expect(browser(page)).toHaveCount(0);
  expect((await callsOf(page, 'browser_close')).map((call) => call.id)).toEqual([id]);
});

test('settings: the search engine and the home page are kept, and the browsing data is cleared', async ({ page }) => {
  page.on('dialog', (dialog) => dialog.accept());
  await openBrowser(page);
  await button(page, 'Browser menu').click();
  await page.getByRole('menu', { name: 'Browser menu' }).getByRole('menuitem', { name: 'Browser settings…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Browser settings' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('combobox', { name: 'Search engine' }).selectOption('duckduckgo');
  await dialog.getByRole('textbox', { name: 'Home page' }).fill('example.com');
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pigry:browser:settings')))).toEqual({ engine: 'duckduckgo', home: 'example.com' });
  await expect(button(page, 'Home')).toHaveAttribute('title', 'Home: example.com');

  // Plain words are looked for with the engine chosen.
  await startBox(page).fill('react hooks');
  await startBox(page).press('Enter');
  expect(await lastCall(page, 'browser_create')).toMatchObject({ url: 'https://duckduckgo.com/?q=react%20hooks' });

  // Home opens the home page in the page in front.
  await button(page, 'Home').click();
  expect(await lastCall(page, 'browser_navigate')).toMatchObject({ url: 'https://example.com' });

  // Clearing the data needs a yes, and tells what it did.
  await button(page, 'Browser menu').click();
  await page.getByRole('menu', { name: 'Browser menu' }).getByRole('menuitem', { name: 'Browser settings…' }).click();
  await page.getByRole('dialog', { name: 'Browser settings' }).getByRole('button', { name: 'Clear browsing data…' }).click();
  await expect(notice(page)).toHaveText('Browsing data cleared.');
  expect(await page.evaluate(() => window.testBackend.cleared)).toBe(1);
  expect((await callsOf(page, 'browser_clear_data'))[0].id).toBeTruthy();

  // Open in default browser hands the address over.
  await page.getByRole('dialog', { name: 'Browser settings' }).getByRole('button', { name: 'Done' }).click();
  await button(page, 'Open in default browser').click();
  expect(await lastCall(page, 'browser')).toEqual({ url: 'https://example.com' });
});

test('the pages are kept with the tabs of the window, and are back when the application opens again', async ({ page }) => {
  const id = await openExample(page);
  await tell(page, { kind: 'action', id, action: 'open-bg', data: 'https://example.com/second' });
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'example.com']);
  // A window of the Browser's pages needs no repository to be kept.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pigry:tabs')))).toEqual({
    version: 1,
    active: 0,
    tabs: [
      { app: 'browser', page: { url: 'https://example.com/', title: 'Example Domain' } },
      { app: 'browser', page: { url: 'https://example.com/second', title: '' } },
    ],
  });
  // The application starting again: the tabs are back at once, the same one in front; the page
  // behind is made when its tab is first shown.
  // (A development build mounts a screen twice over; what stands at the end is what matters.)
  await page.reload();
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'example.com']);
  await expect(tab(page, 'Example Domain')).toHaveAttribute('aria-selected', 'true');
  await expect
    .poll(() => page.evaluate(() => [...window.testBackend.pages.values()].map((own) => own.url)))
    .toEqual(['https://example.com/']);
  await tab(page, 'example.com').click();
  await expect
    .poll(() => page.evaluate(() => [...window.testBackend.pages.values()].map((own) => own.url)))
    .toEqual(['https://example.com/', 'https://example.com/second']);

  // A start page is not worth keeping: only tabs with an address are, and the last of them is in
  // front when the start page was.
  await address(page).focus();
  await page.keyboard.press('Control+t');
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'example.com', 'New page']);
  await page.reload();
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'example.com']);
  await expect(tab(page, 'example.com')).toHaveAttribute('aria-selected', 'true');
});

test('the picture of the guide', async ({ page }) => {
  test.skip(!process.env.HELP_CAPTURE, 'run with HELP_CAPTURE=1');
  await page.setViewportSize({ width: 1440, height: 860 });
  const id = await openExample(page);
  // Another page in a tab of its own, right after the first.
  await tell(page, { kind: 'action', id, action: 'open', data: 'https://example.com/docs' });
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'example.com']);
  const docs = (await callsOf(page, 'browser_create')).at(-1).id;
  await tell(page, { kind: 'load', id: docs, started: true, url: 'https://example.com/docs' });
  await tell(page, { kind: 'title', id: docs, title: 'Example documentation' });
  await expect(stripTabs(page)).toHaveText(['Example Domain', 'Example documentation']);
  // The page of a website, as the webview shows it in the application (a plain browser has none).
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.title = 'A page of a website';
    frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:#fff';
    frame.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:56px 72px;font:16px/1.6 Georgia,"Times New Roman",serif;color:#1a1a1a;background:#fff}h1{font:600 34px/1.2 Georgia,serif;margin:0 0 8px}p{max-width:720px;margin:0 0 14px;color:#333}a{color:#0b5cad}nav{font:13px system-ui,sans-serif;color:#666;margin-bottom:28px;border-bottom:1px solid #e3e3e3;padding-bottom:10px}nav b{color:#1a1a1a;margin-right:18px}nav span{margin-right:18px}</style></head><body><nav><b>example.com</b><span>Docs</span><span>Guides</span><span>Reference</span></nav><h1>Example documentation</h1><p>This is a page of a website, open in a tab of the Browser: every page is a tab of the window, as in a browser. Sites render in the browser engine of the system, as they do in a browser: they log in, play video and run their scripts.</p><p>Type an address in the bar above, or plain words to search with the engine chosen in the Browser settings. <a href="#">Links</a> open in the tab; Ctrl-click opens one in a tab of its own, behind this one.</p></body></html>';
    document.querySelector('.tab-pane:not(.tab-pane--hidden) .browser__area').appendChild(frame);
  });
  await page.waitForTimeout(600);
  fs.mkdirSync(path.join('public', 'help'), { recursive: true });
  await page.screenshot({ path: path.join('public/help', 'browser.jpg'), type: 'jpeg', quality: 82 });
});
