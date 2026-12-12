/** Addresses, bookmarks, pages and history of the Browser application — pure: the screen and
 * the tests read it without a window. */

export type SearchEngine = 'google' | 'bing' | 'duckduckgo';

/** Where a search goes, by engine: `%s` is the text looked for. */
export const SEARCH_ENGINES: ReadonlyArray<{ id: SearchEngine; label: string; pattern: string }> = [
  { id: 'google', label: 'Google', pattern: 'https://www.google.com/search?q=%s' },
  { id: 'bing', label: 'Bing', pattern: 'https://www.bing.com/search?q=%s' },
  { id: 'duckduckgo', label: 'DuckDuckGo', pattern: 'https://duckduckgo.com/?q=%s' },
];

export interface BrowserSettings {
  engine: SearchEngine;
  /** What Home opens: an address; nothing, for the start page. */
  home: string;
}

export const DEFAULT_SETTINGS: BrowserSettings = { engine: 'google', home: '' };

/** Settings as they were saved, anything missing or unknown taking its default. */
export function readSettings(value: unknown): BrowserSettings {
  if (typeof value !== 'object' || value === null) return DEFAULT_SETTINGS;
  const { engine, home } = value as Partial<BrowserSettings>;
  return {
    engine: SEARCH_ENGINES.some((candidate) => candidate.id === engine) ? (engine as SearchEngine) : DEFAULT_SETTINGS.engine,
    home: typeof home === 'string' ? home : '',
  };
}

/** Where a text is looked for. */
export function searchAddress(text: string, settings: BrowserSettings): string {
  const engine = SEARCH_ENGINES.find((candidate) => candidate.id === settings.engine) ?? SEARCH_ENGINES[0];
  const query = encodeURIComponent(text.trim());
  return engine.pattern.replace('%s', () => query);
}

/** What was typed in the address bar, made an address: a web address as it is, a place of this
 * machine with its `http://`, a name with a dot of its own with its `https://`, and anything
 * else a search with the chosen engine. Nothing, for nothing. */
export function resolveAddress(input: string, settings: BrowserSettings): string {
  const text = input.trim();
  if (!text) return '';
  if (/^https?:\/\/\S+$/i.test(text)) return text;
  if (/^(localhost|\d{1,3}(?:\.\d{1,3}){3})(:\d+)?(?:[/?#]\S*)?$/i.test(text)) return `http://${text}`;
  if (/^[^\s/?#:]+\.[^\s/?#:]+(?:[/?#]\S*)?$/.test(text)) return `https://${text}`;
  return searchAddress(text, settings);
}

/** Whether an address may be opened in a page — what a page sends back is checked with it, as
 * a link may ask for a program of the computer. */
export function isWebUrl(url: string): boolean {
  return /^https?:\/\/\S+$/i.test(url.trim());
}

/** The address as the address bar shows it: a secure address without its `https://`. */
export function displayAddress(url: string): string {
  return url.replace(/^https:\/\//i, '');
}

/** The name of the place a page is at (`example.com`, `localhost:3000`); nothing where it has none. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** What a page is called: its title, else the place it is at, else "New page". */
export function pageTitle(title: string, url: string): string {
  return title.trim() || hostOf(url) || 'New page';
}

/** Where a page has been, and where it is in that: `index` into `entries`, before the first page −1. */
export interface PageHistory {
  entries: string[];
  index: number;
}

export const EMPTY_HISTORY: PageHistory = { entries: [], index: -1 };

/** How a page came to the address it is at. Its document: by a link or the address bar
 * (`navigate`), by the Back and Forward of the browser (`back_forward`), the same page again
 * (`reload`). Inside its document, by its own history: a step it took (`push`), the step it
 * stands on given another address (`replace`), or a step beside the one it stood on (`move`) —
 * which way is not said, so the address is looked for around it. */
export type Arrival = 'navigate' | 'back_forward' | 'reload' | 'push' | 'replace' | 'move';

/** A move a page made inside its own history. */
export type Move = 'push' | 'replace' | 'move';

/** The address equal to `url` nearest to the step `index` of `entries`, the one behind chosen
 * when both are as near; −1 when there is none. */
function nearestOf(entries: readonly string[], index: number, url: string): number {
  for (let distance = 1; index - distance >= 0 || index + distance < entries.length; distance += 1) {
    if (entries[index - distance] === url) return index - distance;
    if (entries[index + distance] === url) return index + distance;
  }
  return -1;
}

/** The history once a page arrived at `url`. Setting out is not a step: only where a page lands
 * is, so an address that sends somewhere else is one step to there. A step the page took is one
 * of its own — to an address it went to before as well; one it was moved to is found beside the
 * one it was on. */
export function arrived(history: PageHistory, url: string, how: Arrival): PageHistory {
  const { entries, index } = history;
  if (!url) return history;
  if (index < 0) return { entries: [url], index: 0 };
  if (how === 'push') {
    const kept = entries.slice(0, index + 1);
    kept.push(url);
    return { entries: kept, index: kept.length - 1 };
  }
  if (how === 'replace') {
    if (entries[index] === url) return history;
    return { entries: entries.map((entry, at) => (at === index ? url : entry)), index };
  }
  if (entries[index] === url) return history;
  if (how === 'reload') return history;
  if (how === 'back_forward' || how === 'move') {
    const found = nearestOf(entries, index, url);
    if (found >= 0) return { entries, index: found };
  }
  const kept = entries.slice(0, index + 1);
  kept.push(url);
  return { entries: kept, index: kept.length - 1 };
}

export const canGoBack = (history: PageHistory): boolean => history.index > 0;
export const canGoForward = (history: PageHistory): boolean => history.index >= 0 && history.index < history.entries.length - 1;

/** What a page is asked once its document finished loading: where it is, how the document says
 * it was loaded, and what it calls itself — all from the page itself, so a load that was
 * stopped on the way, or sent somewhere else, is not taken for a landing. */
export const LANDED = 'JSON.stringify([location.href, performance.getEntriesByType("navigation")[0]?.type ?? "", document.title])';

/** The arrival that a page reporting `type` stands for: `navigate`, `reload` or `back_forward`
 * as the browser writes them; a page that says nothing made a fresh navigation. */
export function arrivalOf(type: string): Arrival {
  return type === 'reload' || type === 'back_forward' ? type : 'navigate';
}

/** Where a page is, how it got there and what it calls itself, as `LANDED` makes a page answer;
 * null for anything else. */
export function readLanding(answer: string): { url: string; how: Arrival; title: string } | null {
  try {
    const read: unknown = JSON.parse(answer);
    if (!Array.isArray(read)) return null;
    const [url, type, title] = read as [unknown, unknown, unknown];
    if (typeof url !== 'string' || !url) return null;
    return { url, how: arrivalOf(typeof type === 'string' ? type : ''), title: typeof title === 'string' ? title : '' };
  } catch {
    return null;
  }
}

/** Whether what a page says is where it is is written as an address, with a scheme. */
const looksLikeAddress = (url: string): boolean => /^[a-z][a-z0-9+.-]*:/i.test(url);

/** How a page moved inside its own history, as it tells its host: `[address, how]`, with `how`
 * `push`, `replace` or `move`; an address on its own is a move that says no way. */
export function readMove(told: string): { url: string; how: Move } | null {
  if (!told.startsWith('[')) return looksLikeAddress(told) ? { url: told, how: 'move' } : null;
  try {
    const read: unknown = JSON.parse(told);
    if (!Array.isArray(read)) return null;
    const [url, how] = read as [unknown, unknown];
    if (typeof url !== 'string' || !looksLikeAddress(url)) return null;
    return { url, how: how === 'push' || how === 'replace' ? how : 'move' };
  } catch {
    return null;
  }
}

// ---- Pages -------------------------------------------------------------------

/** One page of the Browser application. A page without an address is the start page. */
export interface Page {
  id: string;
  /** The address of record: where the page is, or where it is setting out for while it loads. */
  url: string;
  /** What its document calls itself; nothing until it does. */
  title: string;
  loading: boolean;
  history: PageHistory;
  /** How many times the application sent the page somewhere: once more for every address it
  * is given, so the page is loaded again even for the address it is already at. */
  trip: number;
  /** True from setting out until a document starts loading there. What the page still says
  * about where it was is not its place meanwhile. */
  out: boolean;
}

export function startPage(id: string): Page {
  return { id, url: '', title: '', loading: false, history: EMPTY_HISTORY, trip: 0, out: false };
}

/** A page setting out for `url` — from the address bar, a bookmark or the menu. Setting out is
 * not yet a step of its history: only where it lands is. */
export function leftFor(page: Page, url: string): Page {
  if (!url) return page;
  return { ...page, url, title: '', loading: true, trip: page.trip + 1, out: true };
}

/** The document of a page started loading at `url` — where a redirect ends up is where the page
 * is said to be from now on. */
export function beganLoading(page: Page, url: string): Page {
  if (!url || (page.url === url && page.loading && !page.out)) return page;
  return { ...page, url, title: '', loading: true, out: false };
}

/** The document of a page finished loading: the page has arrived. `url` is where the page says
 * it is — so a load that was stopped on the way, or that is not the one the page set out for
 * just before, leaves the page where it really is, at rest — and `title` is what it says it is
 * called. */
export function finishedLoading(page: Page, url: string, how: Arrival, title = ''): Page {
  const where = url || page.url;
  const landed = { ...page, url: where, loading: false, out: false, history: arrived(page.history, where, how) };
  return title ? titled(landed, title) : landed;
}

/** A page stopped loading (nothing was asked about where it is): the same page, at rest. */
export function stoppedLoading(page: Page): Page {
  return page.loading || page.out ? { ...page, loading: false, out: false } : page;
}

export function titled(page: Page, title: string): Page {
  return page.title === title ? page : { ...page, title };
}

/** The page moved inside its own history — a link of a single-page application, or a move the
 * page made itself, by the `how` it says: its address and its history follow, the rest stays. */
export function movedInPlace(page: Page, url: string, how: Move = 'move'): Page {
  if (!url || page.out || (page.url === url && how !== 'push')) return page;
  return { ...page, url, history: arrived(page.history, url, how) };
}

/** The page made the start page. */
export function turnedHome(page: Page): Page {
  return page.url ? startPage(page.id) : page;
}

/** What is kept of a page for the tab that shows it: where it is and what it is called. */
export interface KeptPage {
  url: string;
  title: string;
}

/** What is kept of `page`: nothing for a page that is not on the web — its start page. */
export function pageKept(page: Pick<Page, 'url' | 'title'>): KeptPage | null {
  return isWebUrl(page.url) ? { url: page.url.trim(), title: page.title.trim() } : null;
}

/** The page a Browser tab starts on, from what was kept of it: setting out for where it was,
 * called what it was called until it says otherwise — or its start page when nothing was. */
export function pageOf(kept: KeptPage | null | undefined, id: string): Page {
  if (!kept || !isWebUrl(kept.url)) return startPage(id);
  return { ...leftFor(startPage(id), kept.url.trim()), title: kept.title.trim() };
}

// ---- What the Browser does with its page --------------------------------------

/** Everything a Browser tab keeps in memory: its one page and the bookmarks. */
export interface BrowserState {
  page: Page;
  bookmarks: Bookmark[];
}

export function browserState(page: Page, bookmarks: readonly Bookmark[]): BrowserState {
  return { page, bookmarks: [...bookmarks] };
}

export type BrowserAction =
  /** The page with the bookmark it has — or, having none, gets. */
  | { type: 'bookmark' }
  | { type: 'page'; change: (page: Page) => Page };

/** The Browser after `action`: the same object when the action changed nothing. */
export function reduceBrowser(state: BrowserState, action: BrowserAction): BrowserState {
  switch (action.type) {
    case 'bookmark': {
      const bookmark = bookmarkOf(state.page.url, state.page.title);
      if (!bookmark) return state;
      return { ...state, bookmarks: toggleBookmark(state.bookmarks, bookmark) };
    }
    case 'page': {
      const page = action.change(state.page);
      return page === state.page ? state : { ...state, page };
    }
  }
}

// ---- Bookmarks ---------------------------------------------------------------

export interface Bookmark {
  url: string;
  title: string;
}

/** The bookmark of a page: nothing for a page that is not on the web. */
export function bookmarkOf(url: string, title: string): Bookmark | null {
  if (!isWebUrl(url)) return null;
  return { url: url.trim(), title: title.trim() };
}

/** The bookmarks with `bookmark` added, or without it when it was there. */
export function toggleBookmark(bookmarks: readonly Bookmark[], bookmark: Bookmark): Bookmark[] {
  if (bookmarks.some((saved) => saved.url === bookmark.url)) {
    return bookmarks.filter((saved) => saved.url !== bookmark.url);
  }
  return [...bookmarks, bookmark];
}

/** Bookmarks as they were saved: only well-formed ones are kept. */
export function readBookmarks(value: unknown): Bookmark[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const { url, title } = (typeof item === 'object' && item !== null ? item : {}) as Partial<Bookmark>;
    const bookmark = typeof url === 'string' ? bookmarkOf(url, typeof title === 'string' ? title : '') : null;
    return bookmark ? [bookmark] : [];
  });
}

// ---- What is kept between openings -------------------------------------------

export const SETTINGS_KEY = 'pigry:browser:settings';
export const BOOKMARKS_KEY = 'pigry:browser:bookmarks';

/** What was stored under `key`, read as JSON; null when there is nothing there or it is not JSON. */
export function readStored(storage: { getItem(key: string): string | null }, key: string): unknown {
  try {
    const raw = storage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}
