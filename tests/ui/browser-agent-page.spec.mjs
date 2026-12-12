/** The scripts the agent's Browser tool runs inside a page (src/extensions/browser/agentPage.ts),
 *  and the input it plays there (agentInput.ts), in a real browser engine: the scripts are run
 *  where the tool would run them, and the events the tool makes are played by the engine as a
 *  user's own — the engine of the application's pages (WebView2) is this one too. What the
 *  protocol of the engine adds to it is verified on the application's binary. */
import { expect, test } from '@playwright/test';
import { CHECK, CLEAR, ELEMENT, LOCATE, SCRIPT_CLICK, SCRIPT_HOVER, SCRIPT_KEY, SCRIPT_TYPE, SCROLL, SELECT, SNAPSHOT, STATE, STORAGE, TEXT, VALUE } from '../../src/extensions/browser/agentPage.ts';
import { asFunction, clickEvents, keyEvents } from '../../src/extensions/browser/agentInput.ts';

const SITE = 'http://site.test';

/** A page of a site: a form under something that covers part of it, a button far down, and a
 *  button in an open shadow root. It writes down what it is told, and whether by the engine. */
const page_ = `<!doctype html>
<html><head><meta charset="utf-8"><title>Site · form</title>
<style>
  body{font:16px system-ui;margin:0;padding:24px;width:600px}
  input,select,button{font:inherit;padding:6px 8px;margin:4px}
  #under{position:fixed;left:20px;top:12px;margin:0}
  #cover{position:fixed;left:0;top:0;width:200px;height:64px;background:#ccc}
  #far{margin-top:1600px}
</style></head><body>
<button id="under" type="button">Under</button>
<div id="cover">Cover</div>
<h1 style="margin-top:80px">Sign in</h1>
<form id="form">
  <label for="name">Name</label><input id="name" name="name" value="old">
  <label for="fruit">Fruit</label><select id="fruit"><option value="">Choose</option><option value="a">Apple</option><option value="b">Banana</option></select>
  <button id="save" type="submit">Save</button>
  <button id="plain" type="button">Plain</button>
  <div id="host"></div>
</form>
<p id="said">Nothing yet.</p>
<button id="far" type="button">At the bottom</button>
<script>
  window.saw = [];
  for (const name of ['mousedown', 'mouseup', 'click', 'keydown', 'input', 'change', 'submit', 'pointerover', 'mouseover']) {
    document.addEventListener(name, (event) => {
      window.saw.push(name + (event.isTrusted ? '' : ' (untrusted)') + (event.target.id ? ':' + event.target.id : ''));
    }, true);
  }
  document.getElementById('form').addEventListener('submit', (event) => {
    event.preventDefault();
    document.getElementById('said').textContent = 'Saved ' + document.getElementById('name').value + '/' + document.getElementById('fruit').value;
  });
  for (const id of ['plain', 'under', 'far']) document.getElementById(id).addEventListener('click', () => { document.getElementById('said').textContent = 'Clicked ' + id; });
  const host = document.getElementById('host').attachShadow({ mode: 'open' });
  host.innerHTML = '<style>:host{display:block;height:40px}button{font:inherit;padding:6px}</style><button id="inner">Inner</button>';
  host.getElementById('inner').addEventListener('click', () => { document.getElementById('said').textContent = 'Clicked inner'; });
</script>
</body></html>`;

async function openSite(context) {
  await context.route(`${SITE}/**`, (route) => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: page_ }));
  const page = await context.newPage();
  await page.goto(`${SITE}/sign-in`);
  return page;
}

/** What a script of the tool answers in the page, as the tool reads it — wrapped as the tool
 *  wraps it: a script that throws says so, in what it answers. */
async function run(page, body, ask = {}) {
  return JSON.parse(await page.evaluate(asFunction(body, ask)));
}
const said = (page) => page.evaluate(() => [document.getElementById('said').textContent, window.saw]);
const clearSaw = (page) => page.evaluate(() => { window.saw = []; });
/** What the page was told of the mouse buttons and their clicks — the pointer coming over something first is not theirs. */
const presses = (saw) => saw.filter((one) => /^(mousedown|mouseup|click)/.test(one));

/** A key pressed by its name (`Enter`, `Tab`, `ArrowDown`) rather than as the character it types. */
const byName = (event) => event.key === 'Enter' || event.key === 'Space' || !event.text;

/** The events the tool makes, played by the engine: as the protocol of the engine plays them
 *  (event_call, in browser_agent.rs) — the keys held with one are held around it. */
async function play(page, events) {
  const held = [[2, 'Control'], [8, 'Shift'], [1, 'Alt'], [4, 'Meta']];
  for (const event of events) {
    if (event.t === 'move') await page.mouse.move(event.x, event.y);
    else if (event.t === 'down') await page.mouse.down({ button: event.button });
    else if (event.t === 'up') await page.mouse.up({ button: event.button });
    else if (event.t === 'wheel') await page.mouse.wheel(event.dx ?? 0, event.dy ?? 0);
    else if (event.t === 'text') await page.keyboard.insertText(event.text);
    else if (event.t === 'keydown') {
      for (const [bit, key] of held) if (event.mods & bit) await page.keyboard.down(key);
      if (byName(event)) await page.keyboard.down(event.key);
      else await page.keyboard.down(event.text);
    } else if (event.t === 'keyup') {
      if (byName(event)) await page.keyboard.up(event.key);
      else await page.keyboard.up(event.text ?? event.key);
      for (const [bit, key] of [...held].reverse()) if (event.mods & bit) await page.keyboard.up(key);
    }
  }
}

test('the page says where it is, and its elements come each with a ref — those in its shadow roots too', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await openSite(context);
  expect(await run(page, STATE)).toMatchObject({ url: `${SITE}/sign-in`, title: 'Site · form', ready: 'complete', size: [800, 600] });

  const snapshot = await run(page, SNAPSHOT, {});
  // In the order of the page: a button that is covered, the field, the select, the buttons, the one in the shadow root, the one far down.
  expect(snapshot.lines.map((line) => /^(e\d+ <\w+(?: \w+)?>)/.exec(line)[1])).toEqual(['e1 <button button>', 'e2 <input>', 'e3 <select>', 'e4 <button submit>', 'e5 <button button>', 'e6 <button>', 'e7 <button button>']);
  expect(snapshot.lines[1]).toBe('e2 <input> "Name" name=name value="old"');
  expect(snapshot.lines[2]).toBe('e3 <select> "Fruit" value="" options=Choose | Apple | Banana');
  expect(snapshot.lines[3]).toBe('e4 <button submit> "Save" enabled');
  expect(snapshot).toMatchObject({ url: `${SITE}/sign-in`, title: 'Site · form', total: 7, more: 0 });
  // Refs stay with their elements; the same page answers the same refs.
  expect((await run(page, SNAPSHOT, {})).lines).toEqual(snapshot.lines);
  // The marks are the only thing the tool leaves in the page (a selector of the document does not reach a shadow root: looked for there apart).
  expect(await page.evaluate(() => [...document.querySelectorAll('[data-pigry-ref]')].map((one) => one.id || one.tagName.toLowerCase()))).toEqual(['under', 'name', 'fruit', 'save', 'plain', 'far']);
  expect(await page.evaluate(() => [...document.getElementById('host').shadowRoot.querySelectorAll('[data-pigry-ref]')].map((one) => one.id))).toEqual(['inner']);
  // A few, or those that say something.
  expect((await run(page, SNAPSHOT, { max: 2 })).more).toBe(5);
  expect((await run(page, SNAPSHOT, { needle: 'apple' })).lines).toEqual([snapshot.lines[2]]);
  expect((await run(page, SNAPSHOT, { needle: 'nothing says this' })).lines).toEqual([]);
  await context.close();
});

test('an element is brought into view and found; what lies over it is said; a click comes as the user’s own', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await openSite(context);
  const snapshot = await run(page, SNAPSHOT, {});
  const refOf = (word) => snapshot.lines.find((line) => line.includes(word)).split(' ')[0];
  await run(page, LOCATE, { target: refOf('"Save"') });

  // Far down the page: brought into view, its middle given in the viewport.
  await clearSaw(page);
  const far = await run(page, LOCATE, { target: refOf('"At the bottom"') });
  expect(far).toMatchObject({ ref: refOf('"At the bottom"'), tag: 'button', seen: true, covered: false, disabled: false });
  expect(far.cx).toBeGreaterThan(0);
  expect(far.cx).toBeLessThan(800);
  expect(far.cy).toBeGreaterThan(0);
  expect(far.cy).toBeLessThan(600);
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(1000);
  // The input the tool makes of it, played by the engine: a click the page takes as the user's own.
  await play(page, clickEvents(far.cx, far.cy));
  const [farSaid, farSaw] = await said(page);
  expect(farSaid).toBe('Clicked far');
  expect(presses(farSaw)).toEqual(['mousedown:far', 'mouseup:far', 'click:far']);
  expect(farSaw.some((one) => one.includes('untrusted'))).toBe(false);

  // Inside an open shadow root: found by its ref, and clicked there.
  await clearSaw(page);
  const inner = await run(page, LOCATE, { target: refOf('"Inner"') });
  await play(page, clickEvents(inner.cx, inner.cy));
  const [innerSaid, innerSaw] = await said(page);
  expect(innerSaid).toBe('Clicked inner');
  expect(presses(innerSaw)).toEqual(['mousedown:host', 'mouseup:host', 'click:host']);

  // Covered by something else: said, and by what.
  const under = await run(page, LOCATE, { target: refOf('"Under"') });
  expect(under).toMatchObject({ seen: true, covered: true, by: '<div> "Cover"' });
  // A selector of the page is taken as it is, and what is not there is refused.
  expect((await run(page, LOCATE, { target: '#save' })).tag).toBe('button');
  expect(await run(page, LOCATE, { target: '#nope' })).toEqual({ ok: false, error: 'no element #nope' });
  expect(await run(page, LOCATE, { target: 'e999' })).toMatchObject({ ok: false, error: expect.stringContaining('run snapshot again') });
  expect(await page.evaluate(({ body, ask }) => new Function('ask', body)(ask) instanceof HTMLElement, { body: ELEMENT, ask: { target: '#save' } })).toBe(true);
  await context.close();
});

test('a field is given the keyboard, emptied, typed into as the keyboard does, and Enter sends its form; Tab and shortcuts are the engine’s', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await openSite(context);
  const snapshot = await run(page, SNAPSHOT, {});
  const refOf = (word) => snapshot.lines.find((line) => line.includes(word)).split(' ')[0];
  const field = refOf('"Name"');

  // Clicked as the tool clicks it: the field has the keyboard.
  const place = await run(page, LOCATE, { target: field });
  await play(page, clickEvents(place.cx, place.cy));
  expect(await page.evaluate(() => document.activeElement.id)).toBe('name');
  // What it had is all selected, and the text typed replaces it.
  expect(await run(page, CLEAR, { target: field, clear: true })).toMatchObject({ ref: field, focused: true, empty: false });
  await play(page, [{ t: 'text', text: 'Ann' }]);
  expect(await run(page, VALUE, { target: field })).toMatchObject({ value: 'Ann', valid: true, message: '' });
  // Typed at the end of what is there, as the caret is put there.
  await run(page, CLEAR, { target: field, clear: false });
  await play(page, [{ t: 'text', text: 'y' }]);
  expect((await run(page, VALUE, { target: field })).value).toBe('Anny');
  await clearSaw(page);

  // Enter, pressed: the form is sent.
  await play(page, keyEvents('Enter'));
  expect((await said(page))[0]).toBe('Saved Anny/');
  // Tab moves the focus on, as the engine's own key does, and back: what the field holds is all
  // selected then, as a browser has it — Backspace takes it all.
  await play(page, keyEvents('Tab'));
  expect(await page.evaluate(() => document.activeElement.id)).toBe('fruit');
  await play(page, keyEvents('Shift+Tab'));
  expect(await page.evaluate(() => document.activeElement.id)).toBe('name');
  await play(page, keyEvents('Backspace'));
  expect((await run(page, VALUE, { target: field })).value).toBe('');
  // The caret is put at the end for what is typed next; typed with the field left as it is.
  await run(page, CLEAR, { target: field, clear: false });
  await play(page, [{ t: 'text', text: 'Ann' }]);
  await page.evaluate(() => { document.getElementById('name').setSelectionRange(1, 2); });
  await play(page, keyEvents('Backspace'));
  expect((await run(page, VALUE, { target: field })).value).toBe('An');
  // A shortcut is held keys: all selected, and what is typed replaces it. A capital comes with Shift.
  await play(page, keyEvents('Control+a'));
  await play(page, [{ t: 'text', text: 'Zo' }]);
  expect((await run(page, VALUE, { target: field })).value).toBe('Zo');
  await run(page, CLEAR, { target: field, clear: true });
  await play(page, keyEvents('Shift+A b 5'));
  expect((await run(page, VALUE, { target: field })).value).toBe('Ab5');
  const saw = (await said(page))[1];
  expect(saw.filter((one) => one.startsWith('keydown') || one === 'input:name')).toContain('keydown:name');
  expect(saw.some((one) => one.includes('untrusted'))).toBe(false);
  await context.close();
});

test('options are chosen, the page is scrolled, what it keeps is read and changed, and what is waited for is told', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await openSite(context);
  const snapshot = await run(page, SNAPSHOT, {});
  const refOf = (word) => snapshot.lines.find((line) => line.includes(word)).split(' ')[0];

  // By what an option says, or by its value; the page is told.
  await clearSaw(page);
  expect(await run(page, SELECT, { target: refOf('"Fruit"'), values: ['Banana'] })).toMatchObject({ value: 'b', chosen: ['b'] });
  expect(await run(page, SELECT, { target: '#fruit', values: ['a'] })).toMatchObject({ value: 'a', chosen: ['a'] });
  expect((await said(page))[1]).toEqual(['input (untrusted):fruit', 'change (untrusted):fruit', 'input (untrusted):fruit', 'change (untrusted):fruit']);
  expect(await run(page, SELECT, { target: '#fruit', values: ['Kiwi'] })).toMatchObject({ ok: false, error: expect.stringContaining('its options: "Choose", "Apple", "Banana') });

  // The page, or an element of it, scrolled — and told where it stands.
  await run(page, SCROLL, { x: 0, y: 600 });
  expect(await page.evaluate(() => window.scrollY)).toBe(600);
  expect(await run(page, SCROLL, { to: 'bottom' })).toMatchObject({ after: [0, expect.any(Number)] });
  expect((await page.evaluate(() => window.scrollY))).toBeGreaterThan(1000);
  expect(await run(page, SCROLL, { to: 'top' })).toMatchObject({ after: [0, 0] });

  // What the page keeps.
  expect(await run(page, STORAGE, { op: 'set', key: 'who', value: 'Ann' })).toMatchObject({ kind: 'local', count: 1 });
  expect(await run(page, STORAGE, { op: 'get', key: 'who' })).toEqual({ key: 'who', value: 'Ann' });
  expect((await run(page, STORAGE, {})).entries).toEqual({ who: 'Ann' });
  expect(await run(page, STORAGE, { kind: 'session', op: 'set', key: 'where', value: 'here' }).then(() => run(page, STORAGE, { kind: 'session' }))).toMatchObject({ kind: 'session', entries: { where: 'here' } });
  await run(page, STORAGE, { op: 'delete', key: 'who' });
  await run(page, STORAGE, { kind: 'session', op: 'clear' });
  expect(await run(page, STORAGE, {})).toMatchObject({ count: 0, entries: {} });
  expect(await run(page, STORAGE, { kind: 'session' })).toMatchObject({ count: 0 });

  // The text of the page, or of one element of it.
  expect(await run(page, TEXT, { target: '#said' })).toMatchObject({ text: 'Nothing yet.' });
  expect((await run(page, TEXT, { max: 20 })).text).toMatch(/\n…\(\d+ more characters — pass max, or read an element\)$/);

  // What is waited for: `found` says whether it holds — an element waited to be gone holds when there is none.
  expect(await run(page, CHECK, { target: '#save', seen: true, text: 'Sign in' })).toMatchObject({ found: true, text: true });
  expect(await run(page, CHECK, { target: '#gone', gone: true })).toMatchObject({ found: true });
  expect(await run(page, CHECK, { target: '#save', gone: true })).toMatchObject({ found: false });
  expect(await run(page, CHECK, { target: '#save', seen: true, text: 'not on the page' })).toMatchObject({ found: true, text: false });
  expect((await run(page, CHECK, { target: '#gone', seen: true })).found).toBe(false);
  await context.close();
});

test('where no engine plays the user’s hand, the page is asked to do it itself: click, type, keys, hover', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await openSite(context);
  const snapshot = await run(page, SNAPSHOT, {});
  const refOf = (word) => snapshot.lines.find((line) => line.includes(word)).split(' ')[0];

  await clearSaw(page);
  expect(await run(page, SCRIPT_CLICK, { target: refOf('"Plain"') })).toMatchObject({ ref: refOf('"Plain"'), label: 'Plain' });
  expect((await said(page))[0]).toBe('Clicked plain');
  // Inside an open shadow root.
  await run(page, SCRIPT_CLICK, { target: refOf('"Inner"') });
  expect((await said(page))[0]).toBe('Clicked inner');
  // Hovered: the page is told the pointer came over it.
  await clearSaw(page);
  await run(page, SCRIPT_HOVER, { target: '#save' });
  expect((await said(page))[1]).toEqual(['pointerover (untrusted):save', 'mouseover (untrusted):save']);

  // Typed: the field holds it, and the page is told as the keyboard would tell it.
  expect(await run(page, SCRIPT_TYPE, { target: '#name', text: 'Bo', clear: true })).toMatchObject({ value: 'Bo' });
  expect(await run(page, SCRIPT_TYPE, { target: '#name', text: '!' }).then(() => run(page, VALUE, { target: '#name' }))).toMatchObject({ value: 'Bo!' });
  // Enter sends the form the field is in, as it would by itself.
  await run(page, SCRIPT_CLICK, { target: '#name' });
  expect(await run(page, SCRIPT_KEY, { key: 'Enter', code: 'Enter', text: '' })).toMatchObject({ sent: 'Enter', to: refOf('"Name"'), defaultPrevented: false });
  expect((await said(page))[0]).toBe('Saved Bo!/');
  // A character is put in where the caret is.
  await run(page, SCRIPT_TYPE, { target: '#name', text: '', clear: true });
  await run(page, SCRIPT_KEY, { key: 'x', code: 'KeyX', text: 'x' });
  expect((await run(page, VALUE, { target: '#name' })).value).toBe('x');
  // Nothing to type into is refused.
  expect(await run(page, SCRIPT_TYPE, { target: '#cover', text: 'x' })).toMatchObject({ ok: false, error: expect.stringContaining('nothing to type into') });
  await context.close();
});
