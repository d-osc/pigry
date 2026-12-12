/** The agent's hand in the Browser (src/extensions/browser/agentTool.ts): what it plays on a page
 *  as the user's own (agentInput.ts), how it reaches the tabs of its window (agentBridge.ts), and
 *  when what it took hold of is let go (src/lib/agentTurn.ts). The scripts it runs inside a page
 *  run for real in a browser engine in tests/ui/browser-agent.spec.mjs. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { clickEvents, fullPaths, keyEvents, requestLine } from '../src/extensions/browser/agentInput.ts';
import { browserBridge } from '../src/extensions/browser/agentBridge.ts';
import { agentTurnStarted, onAgentsAtWork, onAgentsIdle } from '../src/lib/agentTurn.ts';

test('keys are pressed as the keyboard would press them', () => {
  assert.deepEqual(keyEvents('Enter'), [
    { t: 'keydown', key: 'Enter', code: 'Enter', vk: 13, mods: 0, text: '\r' },
    { t: 'keyup', key: 'Enter', code: 'Enter', vk: 13, mods: 0 },
  ]);
  // A key that types nothing is sent as a key alone.
  assert.deepEqual(keyEvents('tab'), [
    { t: 'keydown', key: 'Tab', code: 'Tab', vk: 9, mods: 0 },
    { t: 'keyup', key: 'Tab', code: 'Tab', vk: 9, mods: 0 },
  ]);
  assert.equal(keyEvents('ArrowDown')[0].vk, 40);
  assert.equal(keyEvents('Escape')[0].code, 'Escape');
  assert.equal(keyEvents('f5')[0].code, 'F5');
  assert.equal(keyEvents('F12')[0].vk, 123);
  // Held with Ctrl, Alt or Meta a key is a command: it types nothing.
  const [down, up] = keyEvents('Ctrl+a');
  assert.deepEqual([down.key, down.code, down.vk, down.mods, down.text], ['a', 'KeyA', 65, 2, undefined]);
  assert.equal(up.mods, 2);
  assert.equal(keyEvents('Control+Shift+Tab')[0].mods, 10);
  assert.equal(keyEvents('Alt+ArrowLeft')[0].mods, 1);
  assert.equal(keyEvents('Meta+c')[0].mods, 4);
  // A letter types itself; with Shift, its capital.
  assert.deepEqual([keyEvents('a')[0].key, keyEvents('a')[0].text], ['a', 'a']);
  assert.deepEqual([keyEvents('Shift+A')[0].key, keyEvents('Shift+A')[0].text, keyEvents('Shift+A')[0].mods], ['A', 'A', 8]);
  assert.deepEqual([keyEvents('7')[0].code, keyEvents('7')[0].text], ['Digit7', '7']);
  assert.deepEqual([keyEvents('/').length, keyEvents('/')[0].code, keyEvents('/')[0].vk], [2, 'Slash', 191]);
  // Several, joined with spaces, are pressed in turn.
  assert.equal(keyEvents('  a b  c ').length, 6);
  assert.deepEqual(keyEvents('Ctrl+A Backspace').map((one) => [one.t, one.key, one.mods]), [
    ['keydown', 'A', 2], ['keyup', 'A', 2], ['keydown', 'Backspace', 0], ['keyup', 'Backspace', 0],
  ]);
  // Alone, a key that is held with others is pressed by itself.
  assert.deepEqual(keyEvents('Shift'), [
    { t: 'keydown', key: 'Shift', code: 'ShiftLeft', vk: 16, mods: 0 },
    { t: 'keyup', key: 'Shift', code: 'ShiftLeft', vk: 16, mods: 0 },
  ]);
  assert.equal(keyEvents('Control')[0].vk, 17);
  // What the keyboard does not have is refused, and says where it is typed instead.
  for (const bad of ['hello', 'ä', 'Shift+ä', '', '   ']) {
    assert.throws(() => keyEvents(bad), /no key|unknown key/, bad);
  }
  assert.throws(() => keyEvents('สวัสดี'), /action "type"/);
  assert.deepEqual(keyEvents('Enter').length, 2);
});

test('a click brings the pointer there first; twice is two presses, each counted', () => {
  assert.deepEqual(clickEvents(10, 20), [
    { t: 'move', x: 10, y: 20, button: 'none' },
    { t: 'down', x: 10, y: 20, button: 'left', clicks: 1 },
    { t: 'up', x: 10, y: 20, button: 'left', clicks: 1 },
  ]);
  assert.deepEqual(clickEvents(1, 2, 'right', true).map((one) => [one.t, one.button, one.clicks]), [
    ['move', 'none', undefined], ['down', 'right', 1], ['up', 'right', 1], ['down', 'right', 2], ['up', 'right', 2],
  ]);
});

test('a request of the page is one line: its status, what it asked, what is to be said of it', () => {
  const row = { method: 'POST', url: 'https://a.test/api/items', status: 201, type: 'XHR', size: 1234.4, time_ms: 12.6, failed: false };
  assert.equal(requestLine(row, 3), '3 [201] POST https://a.test/api/items (XHR, 1234 B, 13 ms)');
  const long = `https://a.test/${'x'.repeat(200)}`;
  assert.equal(requestLine({ ...row, resource: 'fetch', url: long }, 12), `12 [201] POST ${long.slice(0, 160)}… (fetch, 1234 B, 13 ms)`);
  assert.equal(requestLine({ ...row, status: 404, failed: true }, 1), '1 [failed] POST https://a.test/api/items (XHR, 1234 B, 13 ms)');
  assert.equal(requestLine({ ...row, status: 0, size: 0, time_ms: 0 }, 2), '2 […] POST https://a.test/api/items (XHR)');
});

test('the files of an upload are full paths: of the workspace unless they were full already', () => {
  assert.deepEqual(fullPaths(' a.txt , ./b/c.txt,C:\\x\\y.png,', 'C:\\w\\repo\\', true), ['C:\\w\\repo\\a.txt', 'C:\\w\\repo\\b\\c.txt', 'C:\\x\\y.png']);
  assert.deepEqual(fullPaths('a.txt, /abs/x', '/w/repo/', false), ['/w/repo/a.txt', '/abs/x']);
  // A workspace of another kind of system is not rewritten on Windows.
  assert.deepEqual(fullPaths('a.txt, /abs/x', '/home/me/repo/', true), ['/home/me/repo/a.txt', '/abs/x']);
  // Without a workspace a path stays as it was given.
  assert.deepEqual(fullPaths('a.txt, ../up.txt', ''), ['a.txt', '../up.txt']);
});

test('the bridge knows the tabs of its window, what each may be asked, and what the shell does for it', async () => {
  const done = [];
  const off = browserBridge.registerSource({
    tabs: () => [
      { tab: 'tab-1', url: 'https://a.test/', title: 'A', inFront: true },
      { tab: 'tab-2', url: '', title: '', inFront: false },
    ],
    beside: () => 'tab-1',
    count: () => 3,
    open: (from, url, behind) => done.push(['open', from, url, behind]),
    activate: (tab) => done.push(['activate', tab]),
    close: (tab) => done.push(['close', tab]),
    tell: (text) => done.push(['tell', text]),
  });
  const nothing = { go() {}, step() {}, reload() {}, stop() {} };
  const first = { id: 'p1', url: 'https://a.test/', title: 'A', loading: false, downloads: [], ...nothing };
  const offPage = browserBridge.registerPage('tab-1', first);
  assert.deepEqual(browserBridge.tabs(), [
    { tab: 'tab-1', page: 'p1', url: 'https://a.test/', title: 'A', inFront: true },
    { tab: 'tab-2', page: '', url: '', title: '', inFront: false },
  ]);
  assert.equal(browserBridge.page('tab-1'), first);
  assert.equal(browserBridge.page('tab-2'), null);
  assert.equal(browserBridge.page('tab-9'), null);
  assert.equal(browserBridge.beside(), 'tab-1');
  assert.equal(browserBridge.count(), 3);

  // The newest page of a tab is the one asked of; the registration before it takes nothing away.
  const newer = { ...first, title: 'A page' };
  const offNewer = browserBridge.registerPage('tab-1', newer);
  offPage();
  assert.equal(browserBridge.page('tab-1'), newer);

  // It waits — until what it waits for holds of the tabs, or the time is up.
  let stood = false;
  const waiting = browserBridge.wait((tabs) => tabs.length === 2 && stood, 5000);
  await new Promise((resolve) => setTimeout(resolve, 30));
  stood = true;
  offNewer();
  assert.equal(await waiting, true);
  assert.equal(await browserBridge.wait(() => false, 80), false);
  // What never holds is waited for no longer than the time given.
  assert.equal(await browserBridge.wait(() => false, 80), false);
  const offAgain = browserBridge.registerPage('tab-1', first);

  browserBridge.open('tab-1', 'https://b.test/', false);
  browserBridge.activate('tab-2');
  browserBridge.close('tab-2');
  browserBridge.tell('An agent is working with this page.');
  browserBridge.refresh();
  assert.deepEqual(done, [
    ['open', 'tab-1', 'https://b.test/', false], ['activate', 'tab-2'], ['close', 'tab-2'], ['tell', 'An agent is working with this page.'],
  ]);

  offAgain();
  off();
  assert.equal(browserBridge.page('tab-1'), null);
  assert.deepEqual(browserBridge.tabs(), []);
  assert.equal(browserBridge.beside(), '');
  assert.equal(browserBridge.count(), 0);
  browserBridge.open('tab-1', 'https://b.test/', false);
  assert.equal(done.length, 4);

  // A page an agent opens is known by its address: the first tab to come up there is the agent's,
  // and is heard from its first document.
  browserBridge.open('tab-1', 'https://d.test/', false);
  browserBridge.open('tab-1', 'https://e.test/', false);
  assert.deepEqual(browserBridge.openedPages(), []);
  assert.equal(browserBridge.opened('tab-3', 'https://d.test/'), true);
  assert.equal(browserBridge.opened('tab-3', 'https://d.test/'), true, 'known once, known for good');
  assert.equal(browserBridge.opened('tab-4', 'https://d.test/'), false, 'the address was taken');
  assert.equal(browserBridge.opened('tab-4', 'https://e.test/'), true);
  // A tab that never came: none is the agent's on account of its address.
  browserBridge.open('tab-1', 'https://f.test/', false);
  browserBridge.unopened('https://f.test/');
  assert.equal(browserBridge.opened('tab-6', 'https://f.test/'), false);
  assert.equal(browserBridge.opened('tab-7', ''), false, 'a start page is nobody’s');
  // Of the agent's tabs, those that have a page are told with it, until let go of.
  const offThird = browserBridge.registerPage('tab-3', first);
  assert.deepEqual(browserBridge.openedPages(), [{ tab: 'tab-3', page: 'p1' }]);
  browserBridge.released('tab-3');
  assert.deepEqual(browserBridge.openedPages(), []);
  offThird();
});

test('the agents are idle when the last running turn has ended — and at work the moment one begins', () => {
  const seen = [];
  const offIdle = onAgentsIdle(() => seen.push('idle'));
  const offWork = onAgentsAtWork(() => seen.push('work'));
  const one = agentTurnStarted();
  const two = agentTurnStarted();
  assert.deepEqual(seen, ['work'], 'said once, when the first of them began');
  one();
  assert.deepEqual(seen, ['work'], 'a turn still runs');
  two();
  assert.deepEqual(seen, ['work', 'idle']);
  // Ended twice, the second call says nothing once more.
  two();
  assert.deepEqual(seen, ['work', 'idle']);
  agentTurnStarted()();
  assert.deepEqual(seen, ['work', 'idle', 'work', 'idle']);
  offIdle();
  offWork();
  agentTurnStarted()();
  assert.equal(seen.length, 4);
});

test('one listener that fails does not keep the others from being told', () => {
  const seen = [];
  const offOne = onAgentsIdle(() => {
    seen.push('one');
    throw new Error('kept something badly');
  });
  const offTwo = onAgentsIdle(() => seen.push('two'));
  const offWork = onAgentsAtWork(() => {
    throw new Error('took hold of something badly');
  });
  agentTurnStarted()();
  assert.deepEqual(seen, ['one', 'two']);
  offOne();
  offTwo();
  offWork();
});
