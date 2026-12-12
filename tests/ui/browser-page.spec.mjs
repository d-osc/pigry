/** The script the Browser gives every page before the page's own (PAGE_INIT, in
 *  src-tauri/src/browser.rs), run in a real browser engine with real clicks and keys: a page is
 *  not given the application's bridge (the engine takes its scripts back — the page says when it
 *  finds one), so what it asks of the Browser — a window of its own, a link for another page,
 *  where it moved, the shortcuts of the host — is asked through `window.open` of an action
 *  address. Here that `window.open` is a recorder. */
import { expect, test } from '@playwright/test';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../../src-tauri/src/browser.rs', import.meta.url), 'utf8');
const PAGE_INIT = /const PAGE_INIT: &str = r#"\r?\n([\s\S]*?)\r?\n"#;/.exec(source)?.[1];
/** What a development build says to a page after PAGE_INIT — the menu offers the developer tools. */
const PAGE_DEVTOOLS = /#\[cfg\(debug_assertions\)\]\s*const PAGE_DEVTOOLS: &str = "([^"]*)";/.exec(source)?.[1];
const SITE = 'http://site.test';

/** What a page is asked for, by every `window.open` it makes: `[action, data]`. */
const asks = (page) => page.evaluate(() => window.__asks.map(({ url }) => {
  const asked = /^pigry-browser:\/\/([a-z-]+)\/\d+\?d=(.*)$/.exec(url);
  return asked ? [asked[1], decodeURIComponent(asked[2])] : ['window', url];
}));
const clear = (page) => page.evaluate(() => { window.__asks = []; });

const page_ = (path, script = '') => `<!doctype html>
<html><head><meta charset="utf-8"><title>Site ${path}</title>
<style>body{font:16px system-ui;margin:40px}a{display:inline-block;margin:6px 18px 6px 0}input{font:inherit;padding:4px 8px}</style>
</head><body>
<h1>${path}</h1>
<nav>
  <a id="same" href="/next">same page</a>
  <a id="blank" href="/next" target="_blank">a window of its own</a>
  <a id="self" href="/" target="_SELF">the page itself</a>
  <a id="file" href="/file.zip" download>a file</a>
  <a id="file-blank" href="/file.zip" target="_blank" download>a file in a window</a>
  <a id="mail" href="mailto:someone@example.net" target="_blank">mail</a>
  <a id="script" href="javascript:void(0)" target="_blank">script</a>
</nav>
<input id="field" value="typed here">
<script>
  window.saw = [];
  for (const name of ['click', 'auxclick', 'keydown']) window.addEventListener(name, (event) => {
    window.saw.push(name + (event.key ? ':' + event.key : '') + (event.defaultPrevented ? ' (prevented)' : ''));
  }, false);
  ${script}
</script>
</body></html>`;

/** A page of the test site, given the recorder of `window.open` and then PAGE_INIT — as the engine gives it, before the page's own script. */
async function openSite(context, { path = '/', script = '' } = {}) {
  await context.route(`${SITE}/**`, (route) => {
    const asked = new URL(route.request().url()).pathname;
    if (asked.endsWith('.zip')) return route.fulfill({ status: 200, contentType: 'application/zip', body: 'a file' });
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page_(asked, script) });
  });
  await context.addInitScript(() => {
    window.__asks = [];
    window.open = function (url) { window.__asks.push({ url: String(url) }); return null; };
  });
  await context.addInitScript(PAGE_INIT);
  // As a development build of the backend does: the page is told it has developer tools to ask for.
  await context.addInitScript(PAGE_DEVTOOLS);
  const page = await context.newPage();
  await page.goto(SITE + path);
  return page;
}

test.beforeEach(() => {
  expect(PAGE_INIT, 'PAGE_INIT is found in browser.rs').toBeTruthy();
  expect(PAGE_DEVTOOLS, 'PAGE_DEVTOOLS is found in browser.rs').toBeTruthy();
});

test('a window a script asks for is told of, one the user asks for is opened — and none is made by the engine', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await openSite(context);
  expect(await page.evaluate(() => window.__pigryBrowserPage)).toBe(true);

  // A link made for a window, clicked by a script with no hand behind it.
  await page.evaluate(() => { document.getElementById('blank').click(); });
  expect(await asks(page)).toEqual([['popup', `${SITE}/next`]]);
  expect(page.url()).toBe(`${SITE}/`);
  expect(context.pages()).toHaveLength(1);

  // window.open by a script: the address is made the page's own, and nothing is returned.
  await clear(page);
  expect(await page.evaluate(() => String(window.open('/later?x=1', '_blank', 'width=400')))).toBe('null');
  expect(await asks(page)).toEqual([['popup', `${SITE}/later?x=1`]]);
  await clear(page);
  await page.evaluate(() => { window.open('about:blank'); });
  expect(await asks(page)).toEqual([['popup', 'about:blank']]);

  // The same link under the hand of the user: opened — asked of the application, not made by the
  // engine, which made no window of its own.
  await clear(page);
  await page.click('#blank');
  expect(await asks(page)).toEqual([['open', `${SITE}/next`]]);
  expect(page.url()).toBe(`${SITE}/`);
  expect(context.pages()).toHaveLength(1);
  // The page itself is still told of the click, its default taken over.
  expect(await page.evaluate(() => window.saw)).toEqual(['click (prevented)', 'click (prevented)']);

  // window.open in the five seconds after the user touched the page opens — once: the touch is used.
  await clear(page);
  await page.keyboard.press('Shift');
  await page.evaluate(() => { window.open('/by-hand'); });
  expect(await asks(page)).toEqual([['open', `${SITE}/by-hand`]]);
  await clear(page);
  await page.evaluate(() => { window.open('/again'); });
  expect(await asks(page)).toEqual([['popup', `${SITE}/again`]]);

  // Clicked by a script in those five seconds, a link for a window opens like one clicked by hand.
  await clear(page);
  await page.click('#field');
  await page.evaluate(() => { document.getElementById('blank').click(); });
  expect(await asks(page)).toEqual([['open', `${SITE}/next`]]);
  expect(page.url()).toBe(`${SITE}/`);
  await context.close();
});

test('Ctrl, the middle button and Shift ask for a page beside the one in front, or one in front; a plain click is the page\'s', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await openSite(context);
  await page.click('#same', { modifiers: ['Control'] });
  await page.click('#same', { button: 'middle' });
  await page.click('#same', { modifiers: ['Shift'] });
  await page.click('#same', { modifiers: ['Control', 'Shift'] });
  await page.click('#blank', { button: 'middle' });
  expect(await asks(page)).toEqual([
    ['open-bg', `${SITE}/next`],
    ['open-bg', `${SITE}/next`],
    ['open', `${SITE}/next`],
    ['open', `${SITE}/next`],
    ['open-bg', `${SITE}/next`],
  ]);
  expect(page.url()).toBe(`${SITE}/`);
  expect(context.pages()).toHaveLength(1);
  // The page is told of every click, its default taken over — the right button's aside.
  expect((await page.evaluate(() => window.saw)).filter((one) => one.includes('click'))).toEqual([
    'click (prevented)', 'auxclick (prevented)', 'click (prevented)', 'click (prevented)', 'auxclick (prevented)',
  ]);

  // A link of the page itself, clicked as links are: the page goes there, nothing is asked.
  await clear(page);
  await page.click('#same');
  await page.waitForURL(`${SITE}/next`);
  expect(await asks(page)).toEqual([]);

  // A target that names the page itself is not a window of its own.
  await page.evaluate(() => { document.getElementById('self').click(); });
  await page.waitForURL(`${SITE}/`);
  expect(await asks(page)).toEqual([]);
  await context.close();
});

test('a file to download and what is not of the web are left to the page and the engine', async ({ browser }) => {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await openSite(context);
  await clear(page);
  for (const id of ['file', 'file-blank']) {
    const [download] = await Promise.all([page.waitForEvent('download'), page.click(`#${id}`)]);
    expect(download.suggestedFilename()).toBe('file.zip');
  }
  await page.click('#mail');
  await page.click('#script');
  expect(await asks(page)).toEqual([]);
  expect(page.url()).toBe(`${SITE}/`);
  expect(context.pages()).toHaveLength(1);
  await context.close();
});

test('where the page moves inside its own history is told, and how it moved', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await openSite(context);
  expect(await asks(page)).toEqual([]);
  await page.evaluate(() => { history.pushState({ step: 1 }, '', '/one'); });
  await page.evaluate(() => { history.replaceState({ step: 2 }, '', '/two'); });
  await page.evaluate(() => { location.hash = 'here'; });
  expect(await asks(page)).toEqual([
    ['url', '["http://site.test/one","push"]'],
    ['url', '["http://site.test/two","replace"]'],
    ['url', '["http://site.test/two#here","move"]'],
  ]);
  await clear(page);
  await page.goBack();
  await page.goForward();
  expect(await asks(page)).toEqual([
    ['url', '["http://site.test/two","move"]'],
    ['url', '["http://site.test/two#here","move"]'],
  ]);
  // A link of the page to a place in itself.
  await clear(page);
  await page.evaluate(() => { const link = document.createElement('a'); link.href = '#top'; link.textContent = 'top'; document.body.appendChild(link); });
  await page.getByRole('link', { name: 'top' }).click();
  expect(await asks(page)).toEqual([['url', '["http://site.test/two#top","move"]']]);
  await context.close();
});

test('the shortcuts of the host pressed in a page are asked of it; the other keys stay the page\'s', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await openSite(context);
  for (const key of ['Control+t', 'Control+l', 'Control+w', 'Control+Shift+t', 'Control+Shift+Tab', 'Control+Tab', 'Control+3', 'Control+k', 'Control+d']) {
    await page.keyboard.press(key);
  }
  expect(await asks(page)).toEqual([
    ['key', 'ctrl+t'], ['key', 'ctrl+l'], ['key', 'ctrl+w'], ['key', 'ctrl+shift+t'], ['key', 'ctrl+shift+tab'],
    ['key', 'ctrl+tab'], ['key', 'ctrl+3'], ['key', 'ctrl+k'], ['key', 'ctrl+d'],
  ]);
  expect(page.isClosed()).toBe(false);
  expect(context.pages()).toHaveLength(1);

  // Escape is told of and left to the page as well; the keys of the page are not told of.
  await clear(page);
  await page.evaluate(() => { window.saw = []; });
  await page.keyboard.press('Escape');
  await page.click('#field');
  for (const key of ['Control+a', 'Control+c', 'End', 'Shift+Home', 'x']) await page.keyboard.press(key);
  expect(await asks(page)).toEqual([['key', 'escape']]);
  const seen = await page.evaluate(() => window.saw.filter((one) => one.startsWith('keydown')));
  expect(seen[0]).toBe('keydown:Escape', 'Escape is left to the page too');

  // The zoom keys are the engine's own: nothing is asked of the host, and the page still gets them.
  await clear(page);
  await page.evaluate(() => { window.saw = []; });
  for (const key of ['Control+=', 'Control+-', 'Control+0']) await page.keyboard.press(key);
  expect(await asks(page)).toEqual([]);
  // (The modifier's own keydown is left out; a key the script took would read "(prevented)".)
  const zoomKeys = await page.evaluate(() => window.saw.filter((one) => one.startsWith('keydown:') && !one.startsWith('keydown:Control')));
  expect(zoomKeys).toEqual(['keydown:=', 'keydown:-', 'keydown:0']);

  // Back and forward with Alt and an arrow, as in a browser.
  await page.evaluate(() => { history.pushState({ step: 1 }, '', '/one'); });
  await clear(page);
  await page.keyboard.press('Alt+ArrowLeft');
  await page.waitForURL(`${SITE}/`);
  // The engine is told of the step a moment after the page took it; forward before that is ignored.
  await page.waitForTimeout(150);
  await page.keyboard.press('Alt+ArrowRight');
  await page.waitForURL(`${SITE}/one`);
  await context.close();
});

test('a page that finds the application’s bridge in it says so — the scripts are taken back by the engine, not mended by the page', async ({ browser }) => {
  const context = await browser.newContext();
  // As the application does for a main frame — and, on Windows, for every frame of every page
  // until they are taken back: its own alert and confirm, calling the application.
  await context.addInitScript(() => {
    window.__TAURI_INTERNALS__ = {};
    window.alert = (message) => { window.sentAlert = String(message); };
    window.confirm = async (message) => { window.sentConfirm = String(message); return true; };
  });
  const page = await openSite(context);
  // The page mends nothing from inside itself: whatever a script took from another frame is
  // refused on a real site. It says the bridge is there, once, and the engine takes the
  // application's scripts out of the page (own_scripts, in browser.rs) — before the page's own
  // document is made. Verified on the engine itself by the isolated-binary tests.
  expect((await asks(page)).filter(([action]) => action === 'scripts')).toEqual([['scripts', '']]);
  await page.reload();
  expect((await asks(page)).filter(([action]) => action === 'scripts')).toEqual([['scripts', '']]);
  await context.close();

  // A page without the bridge — every page once the scripts are taken back — says nothing of the kind.
  const plain = await openSite(await browser.newContext());
  expect((await asks(plain)).some(([action]) => action === 'scripts')).toBe(false);
});

test('the menu of the right button, unless the page brings one of its own or it is a field', async ({ browser }) => {
  const context = await browser.newContext();
  const page = await openSite(context);
  // The right button opens the menu, and asks for nothing.
  await page.click('#blank', { button: 'right' });
  await expect(page.getByText('Open link in new tab', { exact: true })).toBeVisible();
  await expect(page.getByText('Copy link address', { exact: true })).toBeVisible();
  expect(await asks(page)).toEqual([]);
  await page.getByText('Open link in new tab', { exact: true }).click();
  expect(await asks(page)).toEqual([['open-bg', `${SITE}/next`]]);
  await expect(page.getByText('Copy link address', { exact: true })).toHaveCount(0);
  expect(page.url()).toBe(`${SITE}/`);

  // What is not of the web is copied, not opened; selected text is looked for with the engine of
  // the Browser.
  await page.click('#mail', { button: 'right' });
  await expect(page.getByText('Copy link address', { exact: true })).toBeVisible();
  await expect(page.getByText('Open link in new tab', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByText('Copy link address', { exact: true })).toHaveCount(0);
  await page.evaluate(() => { const selection = window.getSelection(); const range = document.createRange(); range.selectNodeContents(document.querySelector('h1')); selection.removeAllRanges(); selection.addRange(range); });
  await page.mouse.click(70, 56, { button: 'right' });
  await page.getByText('Search for \u201C/\u201D', { exact: true }).click();
  expect(await asks(page)).toEqual([['open-bg', `${SITE}/next`], ['key', 'escape'], ['search', '/']]);

  // In a field the menu is the engine's own; pressed elsewhere, it does not take the focus from a
  // field of the page that has it. A development build offers the developer tools.
  await page.click('#field', { button: 'right' });
  await expect(page.getByText('Select all', { exact: true })).toHaveCount(0);
  await page.mouse.click(300, 220, { button: 'right' });
  await page.getByText('Inspect', { exact: true }).waitFor();
  await page.evaluate(() => { document.getElementById('field').focus(); });
  await page.getByText('Copy page URL', { exact: true }).click();
  expect(await page.evaluate(() => document.activeElement.id)).toBe('field');
  await page.mouse.click(300, 220, { button: 'right' });
  await page.getByText('Inspect', { exact: true }).click();
  expect(await asks(page)).toEqual([['open-bg', `${SITE}/next`], ['key', 'escape'], ['search', '/'], ['inspect', '']]);

  // A page with a menu of its own — on what was clicked, or by delegation on the document — keeps it.
  const own = await openSite(context, { path: '/own', script: "for (const where of [document.getElementById('blank'), document]) where.addEventListener('contextmenu', (event) => { event.preventDefault(); window.saw.push('menu of the page'); });" });
  await own.click('#blank', { button: 'right' });
  await expect(own.getByText('Open link in new tab', { exact: true })).toHaveCount(0);
  expect(await own.evaluate(() => window.saw)).toContain('menu of the page');
  await context.close();
});
