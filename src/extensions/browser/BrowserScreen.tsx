/** The Browser application: the web in a tab of the window — a bar with the address and the
 * bookmarks, and a page area where the tab's page is a real webview of its own (see
 * usePageWebviews). Every Browser tab is one page, as in a browser: another page is another tab
 * of the window's strip, opened beside the one that asked for it. */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { ArrowLeft, ArrowRight, Bookmark, EllipsisVertical, ExternalLink, Globe, House, Lock, RotateCw, Search, Star, X } from 'lucide-react';
import { CanvasContextMenu, type CanvasMenuEntry } from '../../app/CanvasContextMenu';
import { isTauri, openInBrowser } from '../../lib/tauriClient';
import {
  browserClearData,
  browserEval,
  browserEvalRead,
  browserFocus,
  browserFocusHost,
  browserInspect,
  browserReveal,
  browserStop,
  type PageEvent,
} from '../../lib/browserWebview';
import {
  BOOKMARKS_KEY,
  LANDED,
  SEARCH_ENGINES,
  SETTINGS_KEY,
  browserState,
  beganLoading,
  canGoBack,
  canGoForward,
  displayAddress,
  finishedLoading,
  hostOf,
  isWebUrl,
  leftFor,
  movedInPlace,
  pageKept,
  pageOf,
  readBookmarks,
  readLanding,
  readMove,
  readSettings,
  readStored,
  reduceBrowser,
  resolveAddress,
  searchAddress,
  stoppedLoading,
  titled,
  turnedHome,
  type Arrival,
  type BrowserSettings,
  type KeptPage,
  type SearchEngine,
} from './browserLogic';
import { usePageWebviews } from './usePageWebviews';
import { browserBridge, type AgentPage } from './agentBridge';
import './BrowserScreen.css';

let made = 0;
/** An id no other page has, in any window: a page's webview is named by it behind the application. */
function nextPageId(): string {
  made += 1;
  return `p${made.toString(36)}${Math.random().toString(36).slice(2, 9)}`;
}

/** The window this Browser is in — its page's events are sent to it — "preview" in a plain browser. */
const windowOf = (): string => {
  try {
    return isTauri() ? getCurrentWindow().label : 'preview';
  } catch {
    return 'preview';
  }
};

/** The program an address asks for (`mailto`, `intent`), when it is not the web. */
const schemeOf = (url: string): string => /^[a-z][a-z0-9+.-]*:/i.exec(url.trim())?.[0].slice(0, -1).toLowerCase() ?? 'another program';

/** The name of the file a path leads to, whichever way it is written; null when there is none. */
const fileNameOf = (path: string): string | null => /[\\/]/.test(path) ? (path.split(/[\\/]/).pop() || null) : (path || null);

/** The files the page asked for once `file` came of the last one asked for by its name: arrived,
 * or failed. What was asked for by that name and not come of yet is the one. */
function settled(files: AgentPage['downloads'], name: string, change: { where: string } | { failed: true }): AgentPage['downloads'] {
  let asked = -1;
  files.forEach((file, at) => {
    if (file.name === name && !file.where && !file.failed) asked = at;
  });
  return asked < 0 ? files : files.map((file, at) => (at === asked ? { ...file, ...change } : file));
}

interface Menu {
  kind: 'bookmarks' | 'more';
  x: number;
  y: number;
  /** Whether a page closed before can be opened again — asked as the menu opens. */
  reopen: boolean;
}

interface BrowserScreenProps {
  /** The tab this Browser is, in the strip of its window — what the agent names it by. */
  tabId: string;
  /** What the tab keeps of its page — where it is and what it is called; nothing on a start page. */
  kept?: KeptPage | null;
  /** The Browser tab is the one in front of its window. */
  inFront: boolean;
  /** Closes the tab — its page with it. */
  onClose: () => void;
  /** A shortcut of the application — its tabs, its command palette — pressed inside a page. */
  onAppShortcut: (name: string) => void;
  /** Opens `url` in a Browser tab of its own right after this one — the start page when there is
   * no address — in front, or behind the tab in front. */
  onOpenPage: (url: string, behind: boolean) => void;
  /** Whether a page closed before can be opened again. */
  canReopen: () => boolean;
  /** Opens the page closed last, where it stood. */
  onReopen: () => void;
  /** Keeps what the tab shows of its page: where it is and what it is called; null on a start page. */
  onKeepPage: (page: KeptPage | null) => void;
  /** Says something for the window — a page behind asks for a file as well as one in front —
   * with `action` offered beside it. */
  onTell: (text: string, action?: { label: string; run: () => void }) => void;
}

export function BrowserScreen({ tabId, kept, inFront, onClose, onAppShortcut, onOpenPage, canReopen, onReopen, onKeepPage, onTell }: BrowserScreenProps) {
  const [owner] = useState(windowOf);
  // An agent opened this tab for its page (agentBridge.ts): the page is heard from its first document.
  const [heard] = useState(() => browserBridge.opened(tabId, kept?.url ?? ''));
  const [state, dispatch] = useReducer(reduceBrowser, null, () =>
    browserState(
      pageOf(kept, nextPageId()),
      readBookmarks(readStored(localStorage, BOOKMARKS_KEY)),
    ),
  );
  const [settings, setSettings] = useState<BrowserSettings>(() => readSettings(readStored(localStorage, SETTINGS_KEY)));
  /** What the address bar is being edited as; null when it shows the address of the page. */
  const [address, setAddress] = useState<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [failure, setFailure] = useState<{ id: string; text: string } | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const addressInput = useRef<HTMLInputElement>(null);

  // ---- Kept from one opening to the next -------------------------------------
  useEffect(() => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  }, [settings]);
  const savedBookmarks = useMemo(() => JSON.stringify(state.bookmarks), [state.bookmarks]);
  useEffect(() => {
    localStorage.setItem(BOOKMARKS_KEY, savedBookmarks);
  }, [savedBookmarks]);

  // ---- The page --------------------------------------------------------------
  const page = state.page;
  const pageUrl = page.url;

  // What the tab keeps of its page follows the page: where it is, and what it is called.
  const saved = useMemo(() => pageKept(page), [page]);
  const keep = useRef(onKeepPage);
  useLayoutEffect(() => {
    keep.current = onKeepPage;
  });
  useEffect(() => {
    keep.current(saved);
  }, [saved]);

  const toView = useMemo(() => (page.url !== '' ? [{ id: page.id, url: page.url, trip: page.trip, hear: heard }] : []), [page, heard]);
  const webviewFailed = (id: string, message: string) => {
    dispatch({ type: 'page', change: stoppedLoading });
    setFailure({ id, text: message });
  };
  const view = usePageWebviews(area, toView, pageUrl ? page.id : null, inFront, webviewFailed);

  const sendTo = (text: string) => {
    const url = resolveAddress(text, settings);
    if (url) dispatch({ type: 'page', change: (current) => leftFor(current, url) });
  };

  /** Puts the keyboard of the application in the address bar, showing `text` selected — also
   * when the bar already had it, and still showed what was typed for another page. */
  const focusAddress = (text: string) => {
    window.requestAnimationFrame(() => {
      setAddress(text);
      addressInput.current?.focus();
      addressInput.current?.select();
    });
  };
  const [opensOnStart] = useState(() => pageUrl === '');
  const opened = useRef(false);

  const focusPage = (id: string) => {
    void browserFocus(id).catch(() => undefined);
  };

  /** Opens `url` in a Browser tab of its own beside this one; what is not of the web is said of here. */
  const openPage = (url: string, behind: boolean) => {
    if (!isWebUrl(url)) {
      if (url.trim()) onTell(`That link asks for ${schemeOf(url)} and was not opened.`);
      return;
    }
    onOpenPage(url.trim(), behind);
  };

  const inspect = async (id: string) => {
    if (!(await browserInspect(id).catch(() => false))) onTell('Developer tools are in development builds of PIGRY only.');
  };

  const step = (id: string, direction: -1 | 1) => {
    // Through the page's own history, so where it comes from is its own step back.
    void browserEval(id, direction < 0 ? 'history.back()' : 'history.forward()');
  };

  const reload = (id: string) => {
    void browserEval(id, 'location.reload()');
  };

  /** What the application does with a shortcut pressed inside a page. */
  const keyFromPage = async (id: string, key: string) => {
    // The page had the keyboard: the application takes it back before it acts.
    await browserFocusHost().catch(() => undefined);
    switch (key) {
      case 'ctrl+t':
        onOpenPage('', false);
        break;
      case 'ctrl+shift+t':
        onReopen();
        break;
      case 'ctrl+w':
        onClose();
        break;
      case 'ctrl+l':
        focusAddress(displayAddress(pageUrl));
        break;
      case 'ctrl+d':
        dispatch({ type: 'bookmark' });
        break;
      case 'escape':
        stop(id);
        break;
      default:
        onAppShortcut(key);
    }
  };

  /** The file the page is downloading, by the name it was asked for. */
  const downloading = useRef<string | undefined>(undefined);
  /** The files the page asked for, the last last — for the agent's tool to tell of (agentBridge.ts). */
  const [downloads, setDownloads] = useState<AgentPage['downloads']>([]);

  /** A document of the page `id` finished loading — or never started, as for a file it was sent
   * for: the page is asked where it is and how it came there. */
  const land = async (id: string, told: string) => {
    let where = told;
    let how: Arrival = 'navigate';
    let title = '';
    if (isTauri()) {
      try {
        const landing = readLanding(await browserEvalRead(id, LANDED));
        if (landing) {
          where = landing.url;
          how = landing.how;
          title = landing.title;
        }
      } catch {
        // The page did not answer: what the load event said stands.
      }
    }
    // A page is asked where it is rather than told by the load event: a load stopped on the way
    // is not a landing somewhere else.
    dispatch({ type: 'page', change: (current) => finishedLoading(current, where, how, title) });
  };

  const stop = (id: string) => {
    void browserStop(id).catch(() => undefined);
    // The page is asked where it stayed: what it was setting out for is not where it is.
    void land(id, '');
  };

  const receive = (event: PageEvent) => {
    const { id } = event;
    // Another Browser tab's page says nothing to this one.
    if (id !== page.id) return;
    if (event.kind === 'load') {
      if (event.started) dispatch({ type: 'page', change: (current) => beganLoading(current, event.url) });
      else void land(id, event.url);
      return;
    }
    if (event.kind === 'title') {
      dispatch({ type: 'page', change: (current) => titled(current, event.title) });
      return;
    }
    switch (event.action) {
      case 'open':
      case 'open-bg':
        openPage(event.data, event.action === 'open-bg');
        break;
      case 'popup': {
        // A script asked for a window of its own and was refused: the user decides. It opens
        // beside this tab, as a window of its own would have come from it.
        const address = event.data;
        if (isWebUrl(address)) {
    onTell(`A page asked to open ${hostOf(address)} in a window of its own.`, { label: 'Open it', run: () => openPage(address, false) });
        }
        break;
      }
      case 'url': {
        // How it moved is said with where: a step it took, the step it stands on given another
        // address, or a step beside the one it stood on.
        const move = readMove(event.data);
        if (move) dispatch({ type: 'page', change: (current) => movedInPlace(current, move.url, move.how) });
        break;
      }
      case 'download': {
        // A file the page asks for goes where the engine puts it, and is said of here — the
        // engine's own notice of it is not shown. The page stays where it was.
        const name = event.data || 'a file';
        downloading.current = name;
        setDownloads((all) => [...all, { name, where: '' }]);
        onTell(`Downloading ${name}…`);
        void land(id, '');
        break;
      }
      case 'downloaded': {
        const name = fileNameOf(event.data) ?? downloading.current ?? 'The file';
        downloading.current = undefined;
        const path = event.data;
        setDownloads((all) => settled(all, name, { where: path }));
        onTell(
          `${name} was downloaded.`,
          path
            ? {
                label: 'Show in folder',
                run: () => {
                  void browserReveal(path).catch(() => onTell('The folder could not be shown.'));
                },
              }
            : undefined,
        );
        break;
      }
      case 'download-failed': {
        const name = downloading.current ?? 'The file';
        setDownloads((all) => settled(all, name, { failed: true }));
        onTell(`${name} could not be downloaded.`);
        downloading.current = undefined;
        break;
      }
      case 'search':
        openPage(searchAddress(event.data, settings), false);
        break;
      case 'key':
        void keyFromPage(id, event.data);
        break;
      case 'inspect':
        void inspect(id);
        break;
    }
  };

  /** The shortcuts of the Browser while the application itself has the keyboard — Back and
   * Forward with Alt and an arrow, and the same ones a page passes on (see `keyFromPage`); the
   * rest are the application's. They are the Browser's while its own screen has the focus, or
   * nothing has (a click on an empty place), and not while the chat beside it, or a dialog of the
   * application, has it. */
  const onScreenKey = (event: KeyboardEvent) => {
    const target = event.target;
    if (target instanceof Node && target !== document.body && !screen.current?.contains(target)) return;
    const key = event.key.toLowerCase();
    const control = event.ctrlKey || event.metaKey;
    if (event.altKey && !control && !event.shiftKey && (key === 'arrowleft' || key === 'arrowright')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (pageUrl) step(page.id, key === 'arrowleft' ? -1 : 1);
      return;
    }
    if (!control || event.altKey || event.isComposing) return;
    const reopen = event.shiftKey && key === 't';
    if (!reopen && (event.shiftKey || !['t', 'w', 'l', 'd'].includes(key))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (reopen) onReopen();
    else if (key === 't') onOpenPage('', false);
    else if (key === 'l') focusAddress(displayAddress(pageUrl));
    else if (key === 'w') onClose();
    else dispatch({ type: 'bookmark' });
  };

  // What a page tells, and what a key asks, is answered with the screen as it is at that moment:
  // the handlers of the last render are kept here for the listeners below.
  const latest = useRef<{ receive: (event: PageEvent) => void; key: (event: KeyboardEvent) => void }>({
    receive: () => undefined,
    key: () => undefined,
  });
  useLayoutEffect(() => {
    latest.current = { receive, key: onScreenKey };
    if (opensOnStart && !opened.current) {
      // A Browser tab that opens on its start page has its address bar ready, as a browser's new page has.
      opened.current = true;
      focusAddress('');
    }
  });

  const screen = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!inFront) return;
    const onKeyDown = (event: KeyboardEvent) => latest.current.key(event);
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [inFront]);

  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    let unlisten: UnlistenFn | undefined;
    void listen<PageEvent>('browser-event', ({ payload }) => latest.current.receive(payload), { target: { kind: 'Window', label: owner } })
      .then((off) => {
        if (disposed) off();
        else unlisten = off;
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [owner]);

  // A page may move inside its own history without the application being told (a page that
  // replaced what tells it): where the page is is read up again now and then.
  useEffect(() => {
    if (!isTauri() || !inFront || !pageUrl) return;
    let stopped = false;
    const read = () => {
      void browserEvalRead(page.id, LANDED)
        .then((answer) => {
          if (stopped) return;
          const landing = readLanding(answer);
          // Not while a document is on its way: what still answers may be the one before it.
          if (landing) {
            dispatch({ type: 'page', change: (current) => (current.loading ? current : movedInPlace(current, landing.url)) });
          }
        })
        .catch(() => undefined);
    };
    const timer = window.setInterval(read, 800);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [page.id, pageUrl, inFront]);

  // ---- The agent's hand in this page -----------------------------------------
  // What the agent's tool may ask of the page (agentBridge.ts) — as the page is at each moment,
  // and nothing once the tab is gone.
  useLayoutEffect(() => browserBridge.registerPage(tabId, {
    id: page.id,
    url: pageUrl,
    title: page.title,
    loading: page.loading,
    go: sendTo,
    step: (by) => step(page.id, by),
    reload: () => reload(page.id),
    stop: () => stop(page.id),
    downloads,
  }));

  // ---- What the bar and the menus do -----------------------------------------

  const goHome = () => {
    const home = settings.home.trim();
    if (home) sendTo(home);
    else dispatch({ type: 'page', change: turnedHome });
  };

  const openOutside = async (url: string) => {
    try {
      await openInBrowser(url);
    } catch (failure) {
      onTell(`The address could not be opened outside: ${failure instanceof Error ? failure.message : String(failure)}`);
    }
  };

  const copyAddress = (url: string) => {
    void navigator.clipboard?.writeText(url).catch(() => onTell('The address could not be copied.'));
  };

  const openMenu = (kind: 'bookmarks' | 'more') => (event: ReactMouseEvent<HTMLButtonElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setMenu({ kind, x: box.left, y: box.bottom + 4, reopen: canReopen() });
  };

  const clearData = async () => {
    if (!window.confirm('Clear the cookies and what the sites stored in the Browser? The open pages, the bookmarks and the settings stay.')) return;
    try {
      await browserClearData(pageUrl !== '' ? page.id : null);
      onTell('Browsing data cleared.');
    } catch (failure) {
      onTell(`The browsing data could not be cleared: ${failure instanceof Error ? failure.message : String(failure)}`);
    }
  };

  const starred = Boolean(pageUrl && state.bookmarks.some((bookmark) => bookmark.url === pageUrl));
  const engine = SEARCH_ENGINES.find((candidate) => candidate.id === settings.engine) ?? SEARCH_ENGINES[0];

  const bookmarkEntries: CanvasMenuEntry[] = [
    ...(pageUrl
      ? [{ label: starred ? 'Remove bookmark' : 'Bookmark this page', shortcut: 'Ctrl+D', onSelect: () => dispatch({ type: 'bookmark' }) }]
      : []),
    ...(state.bookmarks.length > 0 && pageUrl ? [{ separator: true as const }] : []),
    ...(state.bookmarks.length === 0
      ? [{ label: 'No bookmarks yet', disabled: true, onSelect: () => undefined }]
      : state.bookmarks.map((bookmark) => ({
          label: bookmark.title || displayAddress(bookmark.url),
          onSelect: () => sendTo(bookmark.url),
        }))),
  ];

  const moreEntries: CanvasMenuEntry[] = [
    { label: 'New page', shortcut: 'Ctrl+T', onSelect: () => onOpenPage('', false) },
    { label: 'Reopen closed page', shortcut: 'Ctrl+Shift+T', disabled: !menu?.reopen, onSelect: () => onReopen() },
    { separator: true },
    { label: 'Open in default browser', disabled: !pageUrl, onSelect: () => void openOutside(pageUrl) },
    { label: 'Copy page address', disabled: !pageUrl, onSelect: () => copyAddress(pageUrl) },
    ...(import.meta.env.DEV
      ? [{ separator: true as const }, { label: 'Inspect', disabled: !pageUrl, onSelect: () => void inspect(page.id) }]
      : []),
    { separator: true },
    { label: 'Browser settings…', onSelect: () => setSettingsOpen(true) },
  ];

  const menuEntries: CanvasMenuEntry[] = !menu ? [] : menu.kind === 'bookmarks' ? bookmarkEntries : moreEntries;

  // ---- Drawing ---------------------------------------------------------------
  const waiting = Boolean(pageUrl) && view.shown !== page.id;
  const waitingText = !isTauri()
    ? 'Pages open in the desktop application.'
    : failure && failure.id === page.id
      ? `This page could not be opened: ${failure.text}`
      : view.ready
        ? ''
        : 'Opening the page…';

  return (
    <div ref={screen} className="browser">
      <div className="browser__bar">
        <button type="button" className="browser__icon" aria-label="Back" title="Back" disabled={!pageUrl || !canGoBack(page.history)} onClick={() => step(page.id, -1)}>
          <ArrowLeft size={15} aria-hidden="true" />
        </button>
        <button type="button" className="browser__icon" aria-label="Forward" title="Forward" disabled={!pageUrl || !canGoForward(page.history)} onClick={() => step(page.id, 1)}>
          <ArrowRight size={15} aria-hidden="true" />
        </button>
        {page.loading ? (
          <button type="button" className="browser__icon" aria-label="Stop loading" title="Stop loading (Esc)" onClick={() => stop(page.id)}>
            <X size={14} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" className="browser__icon" aria-label="Reload" title="Reload" disabled={!pageUrl} onClick={() => reload(page.id)}>
            <RotateCw size={14} aria-hidden="true" />
          </button>
        )}
        <button type="button" className="browser__icon" aria-label="Home" title={settings.home ? `Home: ${displayAddress(settings.home)}` : 'Home: the start page'} onClick={goHome}>
          <House size={14} aria-hidden="true" />
        </button>
        <div className="browser__address-box">
          {/* The lock says the address is secure, as its being shown without `https://` does. */}
          {pageUrl
            ? /^https:/i.test(pageUrl)
              ? <Lock size={11} aria-hidden="true" />
              : <Globe size={12} aria-hidden="true" />
            : <Search size={12} aria-hidden="true" />}
          <input
            ref={addressInput}
            className="browser__address"
            aria-label="Address and search"
            type="text"
            spellCheck={false}
            autoComplete="off"
            placeholder={`Search with ${engine.label} or enter an address`}
            value={address ?? displayAddress(pageUrl)}
            onFocus={() => {
              // Clicked into: the address of the page, unless something is being typed already.
              setAddress((current) => current ?? displayAddress(pageUrl));
              addressInput.current?.select();
            }}
            onChange={(event) => setAddress(event.target.value)}
            onBlur={() => setAddress(null)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' && event.key !== 'Escape') return;
              event.preventDefault();
              if (event.key === 'Enter') sendTo(event.currentTarget.value);
              setAddress(null);
              event.currentTarget.blur();
              // The page has the keyboard again — a page still setting out takes it as it is made.
              focusPage(page.id);
            }}
          />
        </div>
        <button
          type="button"
          className={`browser__icon${starred ? ' browser__icon--on' : ''}`}
          aria-label={starred ? 'Remove bookmark' : 'Bookmark this page'}
          aria-pressed={starred}
          title={starred ? 'Remove bookmark (Ctrl+D)' : 'Bookmark this page (Ctrl+D)'}
          disabled={!pageUrl}
          onClick={() => dispatch({ type: 'bookmark' })}
        >
          <Star size={14} aria-hidden="true" fill={starred ? 'currentColor' : 'none'} />
        </button>
        <button type="button" className="browser__icon" aria-label="Open in default browser" title="Open in default browser" disabled={!pageUrl} onClick={() => void openOutside(pageUrl)}>
          <ExternalLink size={14} aria-hidden="true" />
        </button>
        <button type="button" className="browser__icon" aria-label="Bookmarks" title="Bookmarks" aria-expanded={menu?.kind === 'bookmarks'} onClick={openMenu('bookmarks')}>
          <Bookmark size={14} aria-hidden="true" />
        </button>
        <button type="button" className="browser__icon" aria-label="Browser menu" title="Browser menu" aria-expanded={menu?.kind === 'more'} onClick={openMenu('more')}>
          <EllipsisVertical size={15} aria-hidden="true" />
        </button>
      </div>

      <div ref={area} className="browser__area">
        {pageUrl ? (
          waiting ? (
            <div className="browser__wait" role={waitingText ? 'status' : undefined}>
              {waitingText}
            </div>
          ) : null
        ) : (
          <StartPage
            engine={engine.label}
            bookmarks={state.bookmarks}
            onSubmit={(text) => {
              sendTo(text);
              focusPage(page.id);
            }}
          />
        )}
      </div>
      <div className="browser__foot" aria-hidden="true" />

      {inFront && menu && (
        <CanvasContextMenu
          x={menu.x}
          y={menu.y}
          entries={menuEntries}
          label={menu.kind === 'bookmarks' ? 'Bookmarks' : 'Browser menu'}
          onClose={() => setMenu(null)}
        />
      )}
      {settingsOpen &&
        createPortal(
          <BrowserSettingsDialog
            settings={settings}
            onClose={() => setSettingsOpen(false)}
            onSave={(next) => {
              setSettings(next);
              setSettingsOpen(false);
            }}
            onClear={() => void clearData()}
          />,
          document.body,
        )}
    </div>
  );
}

/** The page without an address: a box to search or type an address, and the bookmarks. */
function StartPage({
  engine,
  bookmarks,
  onSubmit,
}: {
  engine: string;
  bookmarks: readonly { url: string; title: string }[];
  /** The page sets out for what `text` makes. */
  onSubmit: (text: string) => void;
}) {
  const [text, setText] = useState('');
  return (
    <div className="browser__start">
      <form
        className="browser__start-box"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(text);
        }}
      >
        <Search size={16} aria-hidden="true" />
        <input
          aria-label="Search or enter address"
          type="text"
          spellCheck={false}
          autoComplete="off"
          placeholder="Search or enter address"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </form>
      <p className="browser__start-hint">Searches with {engine} · Ctrl+T opens another page</p>
      {bookmarks.length > 0 && (
        <div className="browser__tiles" aria-label="Bookmarks">
          {bookmarks.map((bookmark) => (
            <button type="button" key={bookmark.url} className="browser__tile" title={displayAddress(bookmark.url)} onClick={() => onSubmit(bookmark.url)}>
              <Star size={14} aria-hidden="true" />
              <span>{bookmark.title || displayAddress(bookmark.url)}</span>
              <small>{hostOf(bookmark.url)}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The settings of the Browser, over its page: where a search goes, what Home opens. */
function BrowserSettingsDialog({
  settings,
  onSave,
  onClear,
  onClose,
}: {
  settings: BrowserSettings;
  onSave: (next: BrowserSettings) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const [engine, setEngine] = useState<SearchEngine>(settings.engine);
  const [home, setHome] = useState(settings.home);
  return (
    <div
      className="browser__dialog"
      role="dialog"
      aria-modal="true"
      aria-label="Browser settings"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <form
        className="browser__sheet"
        onSubmit={(event) => {
          event.preventDefault();
          onSave({ engine, home: home.trim() });
        }}
      >
        <h2>Browser settings</h2>
        <label className="browser__field">
          Search engine
          <select className="browser__select" value={engine} onChange={(event) => setEngine(event.target.value as SearchEngine)}>
            {SEARCH_ENGINES.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>{candidate.label}</option>
            ))}
          </select>
        </label>
        <label className="browser__field">
          Home page
          <input
            className="browser__text"
            type="text"
            spellCheck={false}
            placeholder="Leave empty for the start page"
            value={home}
            onChange={(event) => setHome(event.target.value)}
          />
        </label>
        <p className="browser__hint">Text that is not an address is searched with the engine above. The pages are the tabs of the window, and the bookmarks are kept by PIGRY.</p>
        <div className="browser__sheet-actions">
          <button type="button" className="browser__btn" onClick={onClear}>Clear browsing data…</button>
          <button type="submit" className="browser__btn browser__btn--primary">Done</button>
        </div>
      </form>
    </div>
  );
}
