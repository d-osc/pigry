import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arrived,
  arrivalOf,
  beganLoading,
  bookmarkOf,
  browserState,
  canGoBack,
  canGoForward,
  displayAddress,
  EMPTY_HISTORY,
  finishedLoading,
  hostOf,
  isWebUrl,
  leftFor,
  movedInPlace,
  pageKept,
  pageOf,
  pageTitle,
  readBookmarks,
  readLanding,
  readMove,
  readSettings,
  readStored,
  reduceBrowser,
  resolveAddress,
  searchAddress,
  startPage,
  stoppedLoading,
  titled,
  toggleBookmark,
  turnedHome,
  DEFAULT_SETTINGS,
} from '../src/extensions/browser/browserLogic.ts';
import { tabTitle } from '../src/app/tabs/tabSession.ts';

const settings = (engine = 'google', home = '') => ({ ...DEFAULT_SETTINGS, engine, home });
const page = (id, url, extra = {}) => ({ ...startPage(id), url, ...extra });
const A = 'https://a.test/', B = 'https://b.test/page', C = 'https://c.test/';

test('what is typed in the address bar becomes an address', () => {
  assert.equal(resolveAddress('', settings()), '');
  assert.equal(resolveAddress('  https://example.com/a?b=1  ', settings()), 'https://example.com/a?b=1');
  assert.equal(resolveAddress('http://neverssl.org', settings()), 'http://neverssl.org');
  assert.equal(resolveAddress('example.com', settings()), 'https://example.com');
  assert.equal(resolveAddress('docs.example.io/guide#top', settings()), 'https://docs.example.io/guide#top');
  // A place of this machine is reached over http.
  assert.equal(resolveAddress('localhost:1420', settings()), 'http://localhost:1420');
  assert.equal(resolveAddress('127.0.0.1:3000/app?x=1', settings()), 'http://127.0.0.1:3000/app?x=1');
  // Anything else is looked for.
  assert.equal(resolveAddress('weather chiang mai', settings()), 'https://www.google.com/search?q=weather%20chiang%20mai');
  assert.equal(resolveAddress('react hooks', settings('bing')), 'https://www.bing.com/search?q=react%20hooks');
  assert.equal(resolveAddress('react hooks', settings('duckduckgo')), 'https://duckduckgo.com/?q=react%20hooks');
  // What asks for a program of the computer is looked for, not opened.
  assert.equal(resolveAddress('mailto:someone@example.com', settings()).startsWith('https://www.google.com/search?q=mailto%3A'), true);
});

test('settings are read defensively', () => {
  assert.deepEqual(readSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(readSettings('x'), DEFAULT_SETTINGS);
  assert.deepEqual(readSettings({ engine: 'nope', home: 7 }), DEFAULT_SETTINGS);
  assert.deepEqual(readSettings({ engine: 'duckduckgo', home: 'example.com' }), { engine: 'duckduckgo', home: 'example.com' });
  assert.equal(searchAddress('  a & b ', settings('bing')), 'https://www.bing.com/search?q=a%20%26%20b');
});

test('only a web address may be opened in a page', () => {
  assert.equal(isWebUrl('https://example.com'), true);
  assert.equal(isWebUrl(' http://localhost:1420/x '), true);
  assert.equal(isWebUrl('mailto:a@b.c'), false);
  assert.equal(isWebUrl('file:///C:/Windows/win.ini'), false);
  assert.equal(isWebUrl('javascript:alert(1)'), false);
  assert.equal(isWebUrl('pigry-browser://key/1?d=x'), false);
  assert.equal(isWebUrl(''), false);
});

test('the address bar and the tab show the address and the name shortly', () => {
  assert.equal(displayAddress('https://example.com/a?b=1'), 'example.com/a?b=1');
  assert.equal(displayAddress('http://example.com'), 'http://example.com');
  assert.equal(hostOf('https://example.com:8443/a?b=1'), 'example.com:8443');
  assert.equal(hostOf('not an address'), '');
  assert.equal(pageTitle('  GitHub ', 'https://github.com'), 'GitHub');
  assert.equal(pageTitle('', 'https://github.com/x'), 'github.com');
  assert.equal(pageTitle('', ''), 'New page');
});

// ---- history ------------------------------------------------------------------

test('only where a page lands is a step of its history', () => {
  let history = EMPTY_HISTORY;
  history = arrived(history, A, 'navigate');
  assert.deepEqual(history, { entries: [A], index: 0 });
  history = arrived(history, B, 'navigate');
  history = arrived(history, C, 'navigate');
  assert.deepEqual(history, { entries: [A, B, C], index: 2 });
  assert.equal(canGoBack(history), true);
  assert.equal(canGoForward(history), false);
  // The page itself says whether it came by Back or Forward.
  history = arrived(history, B, 'back_forward');
  assert.deepEqual(history, { entries: [A, B, C], index: 1 });
  assert.equal(canGoForward(history), true);
  history = arrived(history, C, 'back_forward');
  assert.deepEqual(history, { entries: [A, B, C], index: 2 });
  // A link from C is a new way: what was forward of it is gone.
  history = arrived(history, 'https://d.test/', 'navigate');
  assert.deepEqual(history, { entries: [A, B, C, 'https://d.test/'], index: 3 });
  assert.equal(canGoForward(history), false);
});

test('reloading, landing on the same address and moving inside the page keep the history straight', () => {
  const at = { entries: [A, B, C], index: 1 };
  assert.equal(arrived(at, B, 'reload'), at);
  assert.equal(arrived(at, B, 'navigate'), at);
  // A move inside the page's own history that says no way is a step beside the current one, or a new one.
  assert.deepEqual(arrived(at, A, 'move'), { entries: [A, B, C], index: 0 });
  assert.deepEqual(arrived(at, 'https://b.test/other', 'move'), { entries: [A, B, 'https://b.test/other'], index: 2 });
  assert.equal(arrived(at, '', 'navigate'), at);
  assert.equal(canGoBack(EMPTY_HISTORY), false);
  assert.equal(canGoForward(EMPTY_HISTORY), false);
});

test('a step the page took is its own, the one it stands on renamed stays where it is, and a step found is the nearest', () => {
  // Back as far as a step went before does not make the next step taken a step back.
  const back = arrived({ entries: [A, B], index: 1 }, A, 'move');
  assert.deepEqual(back, { entries: [A, B], index: 0 });
  // A step the page takes from there is not the forward step found again: it is a step of its own.
  const next = arrived({ entries: [A, B, C], index: 0 }, B, 'push');
  assert.deepEqual(next, { entries: [A, B], index: 1 }, 'what was forward of it is gone');
  assert.equal(canGoForward(next), false);
  assert.deepEqual(arrived({ entries: [A, B], index: 1 }, B, 'push'), { entries: [A, B, B], index: 2 }, 'a step to the address it is at is a step');
  assert.equal(canGoBack(arrived({ entries: [A, B], index: 1 }, B, 'push')), true);
  assert.deepEqual(arrived({ entries: [A, B], index: 0 }, B, 'push'), { entries: [A, B], index: 1 });
  // Renaming the step it stands on.
  const renamed = arrived({ entries: [A, B, C], index: 1 }, 'https://b.test/other', 'replace');
  assert.deepEqual(renamed, { entries: [A, 'https://b.test/other', C], index: 1 });
  assert.equal(arrived(renamed, 'https://b.test/other', 'replace'), renamed);
  assert.deepEqual(arrived(EMPTY_HISTORY, A, 'push'), { entries: [A], index: 0 });
  // A step beside the one it stood on, further than one: the nearest of its kind, behind first.
  assert.deepEqual(arrived({ entries: [A, B, C, A], index: 3 }, B, 'move'), { entries: [A, B, C, A], index: 1 });
  assert.deepEqual(arrived({ entries: [A, B, C], index: 0 }, C, 'back_forward'), { entries: [A, B, C], index: 2 });
  assert.deepEqual(arrived({ entries: [B, A, B], index: 1 }, B, 'move'), { entries: [B, A, B], index: 0 });
  // One that is nowhere is a new step, for Back and Forward too.
  assert.deepEqual(arrived({ entries: [A, B, C], index: 1 }, 'https://d.test/', 'back_forward'), { entries: [A, B, 'https://d.test/'], index: 2 });
});

test('how a page says its document was loaded names the arrival, and how it moved says the step', () => {
  assert.equal(arrivalOf('navigate'), 'navigate');
  assert.equal(arrivalOf('reload'), 'reload');
  assert.equal(arrivalOf('back_forward'), 'back_forward');
  assert.equal(arrivalOf(''), 'navigate');
  assert.deepEqual(readLanding('["https://a.test/","reload","A page"]'), { url: 'https://a.test/', how: 'reload', title: 'A page' });
  assert.deepEqual(readLanding('["https://a.test/",null]'), { url: 'https://a.test/', how: 'navigate', title: '' });
  assert.equal(readLanding('null'), null);
  assert.equal(readLanding('"https://a.test/"'), null);
  assert.equal(readLanding('[1,"reload"]'), null);
  assert.equal(readLanding('["","reload"]'), null);
  assert.equal(readLanding('not json'), null);
  assert.deepEqual(readMove('["https://a.test/#top","push"]'), { url: 'https://a.test/#top', how: 'push' });
  assert.deepEqual(readMove('["https://a.test/other","replace"]'), { url: 'https://a.test/other', how: 'replace' });
  assert.deepEqual(readMove('["https://a.test/","move"]'), { url: 'https://a.test/', how: 'move' });
  assert.deepEqual(readMove('["https://a.test/",7]'), { url: 'https://a.test/', how: 'move' });
  assert.deepEqual(readMove('["https://a.test/"]'), { url: 'https://a.test/', how: 'move' });
  // An address on its own is a move that says no way.
  assert.deepEqual(readMove('https://a.test/#section'), { url: 'https://a.test/#section', how: 'move' });
  assert.equal(readMove(''), null);
  assert.equal(readMove('["", "push"]'), null);
  assert.equal(readMove('[null, "push"]'), null);
  assert.equal(readMove('not json'), null, 'what is not an address is not where a page is');
  assert.equal(readMove('["https://a.test/", "push"'), null);
});

// ---- a page -------------------------------------------------------------------

test('a page sets out, loads and lands, and its history follows where it lands', () => {
  const start = startPage('p1');
  assert.equal(start.url, '');
  const out = leftFor(start, 'example.com');
  assert.equal(out.url, 'example.com');
  assert.equal(out.loading, true);
  assert.equal(out.out, true);
  assert.equal(out.trip, 1);
  assert.equal(out.history, EMPTY_HISTORY);
  assert.equal(leftFor(start, ''), start);
  // A redirect: where the document starts loading is where the page is said to be.
  const loading = beganLoading(out, 'https://www.example.com/');
  assert.equal(loading.url, 'https://www.example.com/');
  assert.equal(loading.out, false);
  assert.equal(loading.loading, true);
  assert.equal(beganLoading(loading, 'https://www.example.com/'), loading);
  const landed = finishedLoading(loading, 'https://www.example.com/', 'navigate');
  assert.equal(landed.loading, false);
  assert.deepEqual(landed.history, { entries: ['https://www.example.com/'], index: 0 });
  // Sent to the same address again, it is loaded again.
  const again = leftFor(landed, 'https://www.example.com/');
  assert.equal(again.trip, 2);
  assert.equal(finishedLoading(again, '', 'reload').url, 'https://www.example.com/');
});

test('a page setting out is moved by nothing until its document starts loading', () => {
  const home = page('p1', A, { title: 'A', history: { entries: [A], index: 0 }, loading: true });
  const out = leftFor(home, B);
  assert.equal(movedInPlace(out, 'https://a.test/late'), out, 'what the page still says about where it was is not its place');
  // Where its document starts loading is where it is said to be — a redirect too.
  const loading = beganLoading(out, 'https://b.test/final');
  assert.equal(loading.url, 'https://b.test/final');
  assert.equal(loading.out, false);
  assert.equal(loading.title, '');
  // A load that finished of another place leaves the page where it really is, at rest.
  const settled = finishedLoading(out, A, 'navigate');
  assert.equal(settled.url, A);
  assert.equal(settled.loading, false);
  assert.equal(settled.out, false);
  assert.deepEqual(settled.history, { entries: [A], index: 0 });
  const landed = finishedLoading(loading, 'https://b.test/final', 'navigate');
  assert.equal(landed.loading, false);
  assert.deepEqual(landed.history, { entries: [A, 'https://b.test/final'], index: 1 });
});

test('a page moves inside its own history, is named, stops and goes home', () => {
  const at = page('p1', A, { title: 'A', history: { entries: [A], index: 0 } });
  const moved = movedInPlace(at, 'https://a.test/section');
  assert.equal(moved.url, 'https://a.test/section');
  assert.deepEqual(moved.history, { entries: [A, 'https://a.test/section'], index: 1 });
  assert.equal(moved.title, 'A');
  assert.equal(movedInPlace(at, A), at);
  assert.equal(movedInPlace(at, ''), at);
  // By the how it says: a step taken is one, also to the address it is at; a renamed step stays where it is.
  const back = { ...at, history: { entries: [A, 'https://a.test/one'], index: 0 } };
  assert.deepEqual(movedInPlace(back, 'https://a.test/one', 'push').history, { entries: [A, 'https://a.test/one'], index: 1 });
  assert.deepEqual(movedInPlace(back, A, 'push').history, { entries: [A, A], index: 1 });
  assert.deepEqual(movedInPlace(at, 'https://a.test/other', 'replace').history, { entries: ['https://a.test/other'], index: 0 });
  assert.equal(movedInPlace(at, A, 'replace'), at);
  const out = leftFor(at, B);
  assert.equal(movedInPlace(out, 'https://a.test/one', 'push'), out, 'not while it is setting out');
  assert.equal(titled(at, 'A'), at);
  assert.equal(titled(at, 'Another name').title, 'Another name');
  const stopped = stoppedLoading(leftFor(at, B));
  assert.equal(stopped.loading, false);
  assert.equal(stopped.out, false);
  assert.equal(stoppedLoading(at), at);
  assert.equal(turnedHome(at).url, '');
  assert.equal(turnedHome(at).id, 'p1');
  assert.equal(turnedHome(at).trip, at.trip);
  const fresh = startPage('p1');
  assert.equal(turnedHome(fresh), fresh);
});

test('what is kept of a page is where it is and what it is called; a page comes back from it setting out for there', () => {
  assert.deepEqual(pageKept(startPage('p1')), null);
  assert.deepEqual(pageKept(page('p1', 'https://a.test/ ', { title: ' A ' })), { url: 'https://a.test/', title: 'A' });
  assert.deepEqual(pageKept(page('p1', 'mailto:a@b.c')), null);
  const fresh = pageOf(null, 'p1');
  assert.equal(fresh.url, '');
  assert.equal(pageOf(undefined, 'p2').id, 'p2');
  const back = pageOf({ url: B, title: ' B page ' }, 'p3');
  assert.equal(back.id, 'p3');
  assert.equal(back.url, B);
  assert.equal(back.title, 'B page');
  assert.equal(back.loading, true, 'setting out for where it was: its webview is made there');
  assert.equal(back.out, true);
  assert.equal(back.trip, 1);
  assert.deepEqual(back.history, EMPTY_HISTORY, 'a webview made anew has been nowhere else');
  // What is not of the web is no page: the start page.
  assert.equal(pageOf({ url: 'file:///x', title: '' }, 'p4').url, '');
});

// ---- a Browser tab ---------------------------------------------------------------

test('what was stored is read, and nothing is made of what is not JSON', () => {
  const store = { getItem: (key) => ({ a: '{"x":1}', broken: '{nope' })[key] ?? null };
  assert.deepEqual(readStored(store, 'a'), { x: 1 });
  assert.equal(readStored(store, 'broken'), null);
  assert.equal(readStored(store, 'missing'), null);
  const bookmarks = readBookmarks(readStored({ getItem: () => '[{"url":"https://a.test/","title":"A"},7,{"url":"mailto:x"}]' }, 'b'));
  assert.deepEqual(bookmarks, [{ url: 'https://a.test/', title: 'A' }]);
  assert.deepEqual(readBookmarks('nope'), []);
});

test('a page is bookmarked by its address, and bookmarked again it is not', () => {
  assert.deepEqual(bookmarkOf('https://a.test/ ', ' A '), { url: 'https://a.test/', title: 'A' });
  assert.equal(bookmarkOf('', 'A'), null);
  assert.equal(bookmarkOf('mailto:a@b.c', 'A'), null);
  const first = toggleBookmark([], { url: A, title: 'A' });
  assert.deepEqual(first, [{ url: A, title: 'A' }]);
  assert.deepEqual(toggleBookmark(first, { url: A, title: 'Another name' }), []);
});

test('the page and the bookmarks of a Browser tab change by actions, each change its own object', () => {
  let state = browserState(pageOf({ url: A, title: 'A' }, 'p1'), [{ url: C, title: 'C' }]);
  assert.equal(state.page.url, A);
  // The bookmark of the page is added, or taken away when it was there; the start page has none.
  state = reduceBrowser(state, { type: 'bookmark' });
  assert.deepEqual(state.bookmarks, [{ url: C, title: 'C' }, { url: A, title: 'A' }]);
  state = reduceBrowser(state, { type: 'bookmark' });
  assert.deepEqual(state.bookmarks, [{ url: C, title: 'C' }]);
  const start = browserState(startPage('p1'), []);
  assert.equal(reduceBrowser(start, { type: 'bookmark' }), start);
  // A load of the page is one action too, and leaves the state as it was.
  const loaded = reduceBrowser(state, { type: 'page', change: (item) => titled(item, 'Named') });
  assert.equal(loaded.page.title, 'Named');
  assert.equal(state.page.title, 'A');
  assert.equal(reduceBrowser(state, { type: 'page', change: (item) => item }), state);
});

test('the tab of a Browser is named after its page alone', () => {
  assert.equal(tabTitle({ id: 't1', kind: 'app', app: 'browser' }), 'New page');
  assert.equal(tabTitle({ id: 't1', kind: 'app', app: 'browser', page: { url: A, title: 'GitHub' } }), 'GitHub');
  assert.equal(tabTitle({ id: 't1', kind: 'app', app: 'browser', page: { url: A, title: '' } }), 'a.test');
  assert.equal(tabTitle({ id: 't2', kind: 'app', app: 'editor' }, 'src/app.ts'), 'app.ts – Editor');
});
