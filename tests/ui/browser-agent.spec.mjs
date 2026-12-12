/** The agent's hand in the Browser application (src/extensions/browser/agentTool.ts), against the
 *  test backend: the Copilot is asked for something on a page, and drives the Browser tabs of its
 *  window through the tool browser_app — the pages the user sees beside the chat. The backend
 *  stands where the engine (WebView2) would: the page is an iframe of the application's own page,
 *  the scripts of the tool run in it for real, and the input the tool plays is made the page's
 *  events. What the engine itself does with a real page is verified on the application's binary.
 *
 *  A turn of the Copilot asks the model at most eight times (AiAgentPanel.tsx): each test keeps to
 *  seven calls, chaining steps with the tool's "batch". */
import { expect, test } from '@playwright/test';
import { agentSite, installBackend, openFixture, stripTabs } from './backend.mjs';

/** A page of a site: a form to fill and send, a button that asks, one that is disabled, a field
 *  for a file, and something far down the page. */
const SITE = `<!doctype html>
<html><head><meta charset="utf-8"><title>Sign in · Site</title>
<style>body{font:16px system-ui;margin:24px}label{display:block;margin:12px 0 4px}input,select,button{font:inherit;padding:6px 8px;margin-right:8px}#far{margin-top:1400px}</style>
</head><body>
<h1>Sign in</h1>
<form id="form">
  <label for="name">Name</label><input id="name" name="name" placeholder="Your name">
  <label for="fruit">Fruit</label>
  <select id="fruit" name="fruit"><option value="">Choose…</option><option value="a">Apple</option><option value="b">Banana</option></select>
  <label for="file">File</label><input id="file" type="file">
  <button id="save" type="submit">Save</button>
  <button id="ask" type="button">Ask</button>
  <button id="later" type="button" disabled>Later</button>
</form>
<p id="out">Nothing yet.</p>
<button id="far" type="button">At the bottom</button>
<script>
  const out = document.getElementById('out');
  document.getElementById('form').addEventListener('submit', (event) => {
    event.preventDefault();
    out.textContent = 'Saved ' + document.getElementById('name').value + ' / ' + document.getElementById('fruit').value;
    console.error('saved without a token');
  });
  document.getElementById('ask').addEventListener('click', () => {
    out.textContent = confirm('Save it?') ? 'confirmed' : 'refused';
  });
</script>
</body></html>`;

/** A provider with no real endpoint; every turn is answered by `answerWith`. */
function seedProvider(page, disabledTools = []) {
  return page.addInitScript((disabledTools) => {
    localStorage.setItem('pigry:ai-providers', JSON.stringify([{
      id: 'fixture', name: 'Fixture', type: 'custom', apiFormat: 'openai',
      baseUrl: 'https://fixture.invalid/v1/chat/completions', apiKey: 'fixture',
      enabled: true, model: 'fixture-model',
      models: [{ id: 'fixture-model', name: 'fixture-model', enabled: true }],
    }]));
    if (disabledTools.length) localStorage.setItem('pigry:agent-tools', JSON.stringify({ version: 2, disabled: disabledTools }));
  }, disabledTools);
}

/** The model answers each request with the next of `replies`: a text, or a tool call `{ name, input }`. */
function answerWith(page, replies) {
  return page.evaluate((replies) => {
    const queue = [...replies];
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (cmd, args) => {
      const reply = await invoke(cmd, args);
      if (cmd !== 'ai_chat') return reply;
      const next = queue.shift() ?? 'Done.';
      const message = typeof next === 'string'
        ? { content: next }
        : { content: null, tool_calls: [{ id: `call-${replies.length - queue.length}`, type: 'function', function: { name: next.name, arguments: JSON.stringify(next.input) } }] };
      return { ...reply, body: JSON.stringify({ choices: [{ message }] }) };
    };
  }, replies);
}

/** Every request the panel made of the model, parsed. */
const requests = (page) => page.evaluate(() => window.testBackend.calls.filter(({ cmd }) => cmd === 'ai_chat').map(({ args }) => JSON.parse(args.body)));
/** What the tools answered the model in a turn: the tool messages of its longest request. */
const results = async (page) => {
  const longest = (await requests(page)).reduce((most, one) => (one.messages.length > most.messages.length ? one : most));
  return longest.messages.filter((message) => message.role === 'tool').map((message) => message.content);
};
/** What the backend was asked of the engine of the page. */
const engine = (page) => page.evaluate(() => window.testBackend.agent.calls.map(({ method }) => method));
/** The pictures a request shows the model. */
const pictures = (payload) => payload.messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []).filter((part) => part.type === 'image_url').map((part) => part.image_url.url));
/** The picture of one pixel the backend answers with. */
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const front = (page) => stripTabs(page).and(page.locator('[aria-selected="true"]'));
const site = (page) => page.frameLocator('iframe[data-agent-site]');
/** The window of the site, where what is native to it is told from what the test put there. */
const siteWindow = (page) => page.frames().find((frame) => frame.url().includes('/__agent_site__/'));
/** The Copilot's reply that says exactly `text`: the chat may be behind the page it opened. Each
 *  action lets the page settle, so the turn takes its time; what went wrong is told when it ends
 *  another way. */
async function settled(page, text) {
  await expect(reply(page, text)).toHaveCount(1, { timeout: 45_000 }).catch(async (error) => {
    console.log('ANSWERED ' + JSON.stringify(await results(page)));
    console.log('SAID ' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.tab-pane')].map((one) => one.textContent.replace(/\s+/g, ' ').slice(0, 900)))));
    throw error;
  });
}

/** The Copilot's reply that says exactly `text`: the chat may be behind the page it opened. */
const reply = (page, text) => page.getByRole('region', { name: 'Copilot', exact: true, includeHidden: true }).getByText(text, { exact: true });

const tool = (input) => ({ name: 'browser_app', input });
const batch = (steps) => tool({ action: 'batch', steps: JSON.stringify(steps) });

/** The fixture repository open in the Editor, a Browser tab on its start page, and a Copilot chat
 *  started from a new tab with `text` — answered by `replies`. With `engine: 'refused'` the engine
 *  cannot be driven, as where there is no WebView2. */
async function askCopilot(page, { text, replies, disabledTools = [], engine = 'driven' } = {}) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await seedProvider(page, disabledTools);
  await installBackend(page);
  await openFixture(page);
  await agentSite(page, SITE);
  if (engine === 'refused') {
    await page.evaluate(() => { window.testBackend.failures.browser_agent_attach = 'the engine of this system cannot be driven'; });
  }
  await page.keyboard.press('Control+t');
  await page.locator('.home__app[data-app="browser"]').click();
  await expect(pane(page).locator('.browser')).toBeVisible();
  await answerWith(page, replies);
  // The strip's own button: inside the Browser, Ctrl+T opens a page of the Browser.
  await page.getByRole('button', { name: 'New tab', exact: true }).click();
  const box = page.getByRole('textbox', { name: 'Start a chat with Copilot' });
  await box.fill(text);
  await box.press('Enter');
}

/** Where the page the tool opened stands, in the backend: its address is the site's, for whatever
 *  address was opened. */
const AT = 'http://127.0.0.1:1430/__agent_site__/?https%3A%2F%2Fsite.test%2Fsign-in';

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the Copilot drives the Browser tab beside its chat: opens a page, reads it, fills it, sends it, answers its dialog — and lets it be when done', async ({ page }) => {
  test.setTimeout(120_000);
  await askCopilot(page, {
    text: 'Sign in as Ann with an apple on site.test, save, and tell me what the page said.',
    replies: [
      tool({ action: 'tabs' }),
      tool({ action: 'open', url: 'https://site.test/sign-in' }),
      batch([
        { action: 'fill_form', fields: JSON.stringify([{ selector: 'e1', text: 'Ann' }]) },
        { action: 'select_option', selector: 'e2', values: 'Apple' },
        { action: 'click', selector: 'e4' },
        { action: 'assert_text', contains: 'Saved Ann / a' },
      ]),
      tool({ action: 'dialog', accept: true }),
      tool({ action: 'click', selector: 'e5' }),
      tool({ action: 'screenshot' }),
      tool({ action: 'close' }),
      'Signed in as Ann with an apple, and saved.',
    ],
  });
  // Each action lets the page settle first: the turn takes its time.
  await settled(page, 'Signed in as Ann with an apple, and saved.');

  const answers = await results(page);
  // The Browser tab that was there: a start page, not in front (the Copilot's is).
  expect(answers[0]).toMatch(/^Browser tabs of this window:\ntab-\d+ — start page$/);
  // A tab of its own, in front, at the page — once the page is there, not the blank one it starts
  // as — with its elements, each by a ref.
  expect(answers[1]).toContain(`OPEN https://site.test/sign-in in a new tab, tab-`);
  expect(answers[1]).toContain(`is at ${AT} "Sign in · Site"`);
  for (const line of ['e1 <input> "Name"', 'e2 <select> "Fruit"', 'e3 <input file> "File"', 'e4 <button submit> "Save" enabled', 'e5 <button button> "Ask" enabled', 'e6 <button button> "Later" disabled', 'e7 <button button> "At the bottom" enabled']) {
    expect(answers[1], line).toContain(line);
  }
  // Several steps in one call, each numbered; sending the form, what the page printed that is
  // worth telling comes with it.
  expect(answers[2], JSON.stringify(answers[2])).toBe([
    '1. TYPED "Ann" into e1 <input> "Name" (in place of what it had)',
    '2. SELECTED "a" in e2',
    '3. CLICK e4 <button submit> "Save"',
    '   console: [error] saved without a token',
    '4. PASS: the page says "Saved Ann / a"',
  ].join('\n'));
  expect(answers[3]).toMatch(/^dialogs: OK for the next one/);
  // The page's confirm was answered for the agent, and is told of in the console.
  expect(answers[4]).toBe('CLICK e5 <button button> "Ask"\nconsole: [dialog] confirm: Save it?\n         [dialog] → OK');
  expect(answers[5]).toBe(`PASS: picture of what is in view of ${AT} saved to .pigry/devtools/shot-1.png — shown to you with the next turn`);
  expect(answers[6]).toMatch(/^closed tab-\d+ — https:\/\/site\.test\/sign-in$/);

  // The page itself: what the tool did was done to it.
  expect(await site(page).locator('#name').inputValue()).toBe('Ann');
  expect(await site(page).locator('#fruit').inputValue()).toBe('a');
  expect(await site(page).locator('#out').textContent()).toBe('confirmed');

  // The page the agent acted on was brought in front, where the user saw it; closed, the tab
  // beside it — the Copilot's — is in front again.
  await expect(front(page)).toHaveText(/Copilot/);

  // The picture was shown to the model with the request after it — and not before.
  const requestsMade = await requests(page);
  expect(requestsMade[0].tools.map(({ function: one }) => one.name)).toContain('browser_app');
  expect(pictures(requestsMade[6])).toEqual([PIXEL]);
  expect(pictures(requestsMade[5])).toEqual([]);

  // The agent closed the page, so it was let go of for good: nothing is kept of it any more.
  await expect.poll(() => engine(page)).toContain('forget');
  expect(String(await siteWindow(page).evaluate(() => String(window.confirm)))).toContain('[native code]');
  // The page was made for the agent: heard from its first document, so that nothing it prints or
  // asks for while loading is missed.
  expect(await page.evaluate(() => window.testBackend.calls.filter(({ cmd }) => cmd === 'browser_create').map(({ args }) => args.hear))).toEqual([true]);
});

test('a file is chosen for the page, the page is given a size and asked for its requests; what is disabled is left alone', async ({ page }) => {
  test.setTimeout(90_000);
  await askCopilot(page, {
    text: 'Choose my notes for the form on site.test.',
    replies: [
      tool({ action: 'open', url: 'https://site.test/sign-in' }),
      batch([
        { action: 'upload', selector: 'e3', files: 'notes.txt' },
        { action: 'set_viewport', width: 390 },
        { action: 'network_requests' },
        { action: 'screenshot' },
        { action: 'click', selector: 'e6' },
      ]),
      'Done, except for the button that is disabled.',
    ],
  });
  await settled(page, 'Done, except for the button that is disabled.');
  const answers = await results(page);
  // A path of the workspace the chat is in, as the backend would give it to the engine.
  expect(answers[1], JSON.stringify(answers[1])).toMatch(/^1\. CHOSE \S+[\\/]notes\.txt for e3 <input file> "File"\n2\. the page is laid out 390 wide until the agent is done\n3\. \(the page asked for nothing since the agent came\)\n4\. PASS: picture of what is in view of .* saved to \.pigry\/devtools\/shot-1\.png — shown to you with the next turn\n5\. error: e6 <button button> "Later" is disabled\n\(stopped at step 5\)$/);
  // A picture taken inside a batch is shown to the agent that made the batch, with the request
  // after it — not before.
  const requestsMade = await requests(page);
  expect(pictures(requestsMade[2])).toHaveLength(1);
  expect(pictures(requestsMade[1])).toEqual([]);
  const asked = await page.evaluate(() => ({ files: window.testBackend.agent.files, emulation: window.testBackend.agent.emulation }));
  expect(asked.files).toEqual([asked.files[0]]);
  expect(asked.files[0]).toMatch(/[\\/]workspace[\\/]notes\.txt$/);
  expect(asked.emulation['Emulation.setDeviceMetricsOverride']).toMatchObject({ width: 390, height: 800, mobile: false });
  // The page the agent acts on is brought in front, where the user sees it — and the user is
  // told that the agent works with it.
  await expect(front(page)).toContainText('site.test');
  await expect(page.getByRole('status', { name: 'Browser' })).toContainText('An agent is working with this page');
  // The turn ended: the page has its own size back.
  await expect.poll(() => engine(page)).toContain('Emulation.clearDeviceMetricsOverride');
});

test('where the engine cannot be driven, the page is reached through its own scripts only', async ({ page }) => {
  test.setTimeout(90_000);
  await askCopilot(page, {
    engine: 'refused',
    text: 'Sign in as Bo on site.test and save.',
    replies: [
      tool({ action: 'open', url: 'https://site.test/sign-in' }),
      tool({ action: 'type', selector: '#name', text: 'Bo' }),
      tool({ action: 'press_key', key: 'enter' }),
      tool({ action: 'hover', selector: '#save' }),
      tool({ action: 'assert_text', contains: 'Saved Bo' }),
      tool({ action: 'screenshot' }),
      tool({ action: 'dialog', accept: true }),
      'Done as far as the page lets me.',
    ],
  });
  await settled(page, 'Done as far as the page lets me.');
  const answers = await results(page);
  expect(answers[0]).toContain('OPEN https://site.test/sign-in in a new tab, tab-');
  expect(answers[0]).toContain('e1 <input> "Name"');
  expect(answers[1]).toBe('TYPED "Bo" into e1 — by the page itself');
  expect(answers[2]).toContain('PRESSED enter — by the page itself');
  expect(answers[3]).toContain('HOVER e4 "Save" — by the page itself');
  expect(answers[4]).toBe('PASS: the page says "Saved Bo"');
  // What is the engine's alone is not to be had, and said so.
  expect(answers[5]).toMatch(/^error: "screenshot" needs the engine of the pages to be driven/);
  expect(answers[6]).toMatch(/^error: "dialog" needs the engine of the pages to be driven/);
  // The page was asked in its own words only: the engine was asked of once and refused, and its dialogs stayed its own.
  expect(await page.evaluate(() => window.testBackend.calls.filter(({ cmd }) => cmd.startsWith('browser_agent_')).map(({ cmd }) => cmd))).toEqual(['browser_agent_attach']);
  expect(await site(page).locator('#name').inputValue()).toBe('Bo');
  expect(await site(page).locator('#out').textContent()).toBe('Saved Bo / ');
  expect(String(await siteWindow(page).evaluate(() => String(window.confirm)))).toContain('[native code]');
});

test('switched off in Settings ▸ Copilot ▸ Tools, the tool is neither offered nor run', async ({ page }) => {
  await askCopilot(page, {
    disabledTools: ['app-browser'],
    text: 'Open site.test.',
    replies: [tool({ action: 'open', url: 'https://site.test/sign-in' }), 'Opened.'],
  });
  await settled(page, 'Opened.');
  expect((await requests(page))[0].tools.map(({ function: one }) => one.name)).not.toContain('browser_app');
  expect(await results(page)).toEqual(['error: unknown tool browser_app']);
  // The Browser's start page is where it was: nothing was opened in it.
  expect(await page.evaluate(() => window.testBackend.calls.filter(({ cmd }) => cmd === 'browser_create'))).toEqual([]);
});
