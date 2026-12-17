/**
 * Tab state of one window: which tabs it holds, which one is visible, and
 * every action the tab strip, the launcher and the shortcuts can trigger.
 * All changes are pure transitions of the previous session, so they are safe
 * to apply from anywhere — event handlers, effects or after an `await`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { NavId } from '../navigation';
import { isTauri } from '../../lib/tauriClient';
import { appForNav, defaultSection, isWorkspaceApp, SINGLETON_APPS, type AppId } from './applications';
import {
  activateTab,
  browserTab,
  closeOtherTabs,
  closeTab as withoutTab,
  closeTabsAfter,
  closedPages,
  decodeTabPayload,
  dropTab,
  encodeTabPayload,
  fillMissingRepo,
  folderTabPage,
  firstSession as freshSession,
  isAppTab,
  launchSession,
  markWorkspaceReady as clearNeedsWorkspace,
  moveTab,
  openBeside,
  openTab,
  replaceTab,
  reopenTab,
  reusableTab,
  sessionOf,
  setPageWorkspace,
  setSection,
  setTabPage,
  setTabRepo,
  serializeSession,
  restoreSession,
  restoreSessionWithoutRepository,
  tabById,
  activeTab,
  type AppTab,
  type ClosedTab,
  type LaunchIntent,
  type Tab,
  type TabPage,
  type TabSession,
} from './tabSession';
import type { ScreenPoint } from './WindowControls';
import { closeWindow } from './windowActions';

/** Tabs of the main window, restored once a repository is opened. Detached
 * windows are not saved — they exist only as long as their tab does. */
const SESSION_KEY = 'pigry:tabs';
const OPEN_OPTIONS = { singletons: SINGLETON_APPS };
/** Pages of the Browser closed before that can be opened again, at most. */
const KEPT_CLOSED_PAGES = 20;

let tabSeq = 0;
const nextTabId = () => `tab-${++tabSeq}`;

const launcherPage = (): Tab => ({ id: nextTabId(), kind: 'newtab' });

/** The tab a detached window was opened for (`?tab=` in its URL): an
 * application tab, or the new-tab page with its repository; null in the main
 * window. */
function detachedTab(): Tab | null {
  return decodeTabPayload(new URLSearchParams(window.location.search).get('tab'), nextTabId);
}

function readSavedSession(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}

/** The application a window starts on when it has no saved tabs yet
 * (Settings › Appearance). */
function startScreen(): NavId {
  try {
    const saved = localStorage.getItem('pigry:default-screen');
    if (saved === 'commit-graph' || saved === 'working-changes') return saved;
  } catch {
    // storage unavailable — the Editor it is
  }
  return 'explorer';
}

const firstSession = (repoPath?: string | null) => freshSession(startScreen(), nextTabId, repoPath);

function initialSession(detached: Tab | null, activePath: string | null): TabSession {
  if (detached) {
    const withRepo =
      isAppTab(detached) && isWorkspaceApp(detached.app) && !detached.repoPath && activePath
        ? { ...detached, repoPath: activePath }
        : detached;
    return sessionOf([withRepo]);
  }
  // Until a repository is opened there is the launcher page — unless what was saved waits for
  // none: a window of the Browser's pages opens on them at once.
  if (activePath === null) return restoreSessionWithoutRepository(readSavedSession(), nextTabId) ?? sessionOf([launcherPage()]);
  const restored = restoreSession(readSavedSession(), nextTabId);
  return restored ? fillMissingRepo(restored, activePath) : firstSession(activePath);
}

interface TabSessionOptions {
  /** Called before one or more Editor tabs close or leave the window;
   * returning false keeps everything as it is (unsaved files). */
  mayCloseEditors: (tabIds: readonly string[]) => boolean;
  /** A detached tab could not get its window. */
  onDetachError: (message: string) => void;
  /** A window opened from the command line (`pigry [<folder>] [--<application>]`): what it
   * asks for, once the backend has read the command line. */
  launch?: LaunchIntent | null;
  /** The new-tab page whose workspace dialog is open, if any: a repository opened meanwhile is
   * that page's choice. */
  pagePickFor?: string | null;
}

export function useTabSession(activePath: string | null, options: TabSessionOptions) {
  const { mayCloseEditors, onDetachError } = options;
  const [detached] = useState(detachedTab);
  const isMainWindow = detached === null;
  // The session saved before this window opened restores the tabs the first
  // time a repository opens.
  const [savedSession] = useState(readSavedSession);
  const [session, setSession] = useState<TabSession>(() => initialSession(detached, activePath));
  // The picker page remembers the tab it was opened from, to return there.
  const [returnTo, setReturnTo] = useState<string | null>(null);

  const active = activeTab(session);
  const activeApp = active && isAppTab(active) ? active : null;
  const activeId = session.activeId;
  const appTabs = useMemo(() => session.tabs.filter(isAppTab), [session.tabs]);
  const editorTab =
    (activeApp?.app === 'editor' ? activeApp : appTabs.find((tab) => tab.app === 'editor')) ?? null;
  const tabCount = session.tabs.length;
  const hasApps = appTabs.length > 0;

  // A detached window exists for its tab only.
  useEffect(() => {
    if (!isMainWindow && tabCount === 0) void closeWindow();
  }, [isMainWindow, tabCount]);

  // The main window never ends up without a tab: a fresh launcher page
  // takes over when the last one closes.
  const keepWindowFilled = useCallback(
    (next: TabSession): TabSession =>
      isMainWindow && next.tabs.length === 0 ? sessionOf([launcherPage()]) : next,
    [isMainWindow],
  );

  // When the outer shell receives an initial repository (e.g. `--open-folder`,
  // browser demo mode, or Command Palette `Open repository…` before any tab
  // picked a folder), bootstrap the window's initial tabs with that folder.
  // Once bootstrapped, each tab owns its own `repoPath` independently.
  const [seenPath, setSeenPath] = useState(activePath);
  const [bootstrapped, setBootstrapped] = useState(activePath !== null);
  // A repository opened while a new-tab page's workspace dialog is open is that page's choice, not
  // the window's first one — for as long as it is the window's.
  const [pageHolds, setPageHolds] = useState<string | null>(null);
  if (activePath !== seenPath) {
    setSeenPath(activePath);
    const heldByPage =
      activePath !== null && (options.pagePickFor != null || pageHolds === activePath);
    setPageHolds(heldByPage ? activePath : null);
    if (activePath !== null && !heldByPage) {
      if (!isMainWindow) {
        // Detached window whose payload lacked a repoPath inherits the open repo once.
        setSession((current) => fillMissingRepo(current, activePath));
      } else if (!bootstrapped) {
        setBootstrapped(true);
        // Opened from the command line with a folder (`pigry <folder> [--<application>]`): the
        // page, or the application, that folder was asked for.
        const launch = options.launch;
        if (launch && launch.folder === activePath) {
          setSession(launchSession(launch.app, activePath, savedSession, nextTabId, startScreen()));
        } else {
          const onlyPicker = appTabs.every((tab) => tab.app === 'editor' || tab.app === 'github');
          if (!hasApps || onlyPicker) {
            const restored = restoreSession(savedSession, nextTabId);
            if (restored) {
              setSession(fillMissingRepo(restored, activePath));
            } else {
              const fresh = firstSession(activePath);
              const pickedInGithub = activeApp?.app === 'github';
              const hasExplicitStart = startScreen() !== 'explorer';
              const githubTab = fresh.tabs.find((tab) => isAppTab(tab) && tab.app === 'github');
              setSession(pickedInGithub && !hasExplicitStart && githubTab ? activateTab(fresh, githubTab.id) : fresh);
            }
          }
        }
      }
    }
  }

  const hasWorkspaceRepo = bootstrapped || appTabs.some((tab) => Boolean(tab.repoPath));
  // The Browser's pages need no repository: a window of them is kept all the same.
  const hasPages = appTabs.some((tab) => tab.app === 'browser');
  useEffect(() => {
    if (!isMainWindow || !hasApps || !(hasWorkspaceRepo || hasPages)) return;
    try {
      localStorage.setItem(SESSION_KEY, serializeSession(session));
    } catch {
      // storage unavailable — the session lasts until the window closes
    }
  }, [session, hasApps, hasPages, isMainWindow, hasWorkspaceRepo]);

  // ---- The Browser's pages ------------------------------------------------------------------
  // Pages closed before that can be opened again, the last one last. Those that left for a
  // window of their own are not closed, and are not kept.
  const closed = useRef<ClosedTab[]>([]);
  const leaving = useRef(new Set<string>());
  const seen = useRef(session);
  useEffect(() => {
    const gone = closedPages(seen.current, session, leaving.current);
    seen.current = session;
    for (const id of leaving.current) {
      if (!session.tabs.some((tab) => tab.id === id)) leaving.current.delete(id);
    }
    if (gone.length > 0) closed.current = [...closed.current, ...gone].slice(-KEPT_CLOSED_PAGES);
  }, [session]);

  /** Opens `url` in a Browser tab of its own right after the tab `from` — its start page when
   * there is no address. In front, or behind the tab in front. */
  const openBrowserPage = useCallback((from: string, url: string, behind: boolean) => {
    setSession((current) => openBeside(current, browserTab(nextTabId(), url), from, behind));
  }, []);

  /** Keeps what the Browser tab `id` shows: where its page is and what it is called. */
  const keepTabPage = useCallback((id: string, page: TabPage | null) => {
    setSession((current) => setTabPage(current, id, page));
  }, []);

  /** Whether a page closed before can be opened again. */
  const hasClosedPage = useCallback(() => closed.current.length > 0, []);

  /** Opens the page closed last where it stood, in front. */
  const reopenClosedPage = useCallback(() => {
    const last = closed.current[closed.current.length - 1];
    if (!last) return;
    closed.current = closed.current.slice(0, -1);
    setSession((current) => reopenTab(current, last, nextTabId()));
  }, []);

  const activate = useCallback((id: string) => {
    setSession((current) => activateTab(current, id));
  }, []);

  /** Drag-and-drop in the strip: the tab moves to `toIndex`. */
  const reorder = useCallback((id: string, toIndex: number) => {
    setSession((current) => moveTab(current, id, toIndex));
  }, []);

  /** A launcher page in a new tab — also when the tab in front already is
   * one, as a browser's "+" always opens a tab. */
  const newTab = useCallback(() => {
    setSession((current) => openTab(current, launcherPage()));
  }, []);

  /** A new tab opened on a folder — the file tree's "Open in New Tab": its page starts with
   * that folder as the repository its applications open in. */
  const newTabIn = useCallback((folder: string) => {
    setSession((current) => openTab(current, folderTabPage(folder, nextTabId)));
  }, []);

  /** The repository a new-tab page opens its applications in; undefined is the user's own workspace. */
  const choosePageWorkspace = useCallback((tabId: string, workspace: string | undefined) => {
    setSession((current) => setPageWorkspace(current, tabId, workspace));
  }, []);

  /** Opens an application — on one of its screens when given one.
   * Launched from a new-tab page (`from`), that page always becomes a fresh
   * tab of the application, even when another tab of it is already open: in
   * `repoPath`, the workspace chosen on that page, otherwise on "Open your
   * workspace" so the user picks which repository the tab opens.
   * Launched programmatically without `from` (e.g. account menu or agent
   * events), an existing tab of that application is focused first, and a new
   * one keeps the repository of the tab in front. */
  const launchApp = useCallback((app: AppId, section?: string, from?: string, repoPath?: string) => {
    setSession((current) => {
      const page =
        from !== undefined && current.tabs.some((item) => item.id === from && item.kind === 'newtab')
          ? from
          : undefined;
      const screen = section ?? defaultSection(app);
      const showing = activeTab(current);
      const inUse =
        (showing && isAppTab(showing) && showing.repoPath) ||
        current.tabs.find((item): item is AppTab => isAppTab(item) && Boolean(item.repoPath))?.repoPath;
      // Launched from a new-tab page: the workspace chosen there. Otherwise: the repository already in use.
      const repo = page === undefined ? inUse : repoPath;
      const needsFolder = isWorkspaceApp(app);
      const tab: AppTab = {
        id: nextTabId(),
        kind: 'app',
        app,
        ...(screen ? { section: screen } : {}),
        ...(needsFolder && repo ? { repoPath: repo } : {}),
        ...(page !== undefined && needsFolder && !repo ? { needsWorkspace: true } : {}),
      };
      if (page !== undefined) {
        return replaceTab(current, page, tab);
      }
      const existing = current.tabs.find(
        (item) => isAppTab(item) && item.app === app && (section === undefined || item.section === section),
      );
      if (existing) return activateTab(current, existing.id);
      return openTab(current, tab);
    });
  }, []);

  /** Assigns a repository folder (or null when closed) to tab `tabId`.
   * On the very first repository opened in a fresh main window, the Editor
   * and the Github application bootstrap the saved session or the initial
   * `[Editor, Github]` tabs with that folder; any other application just gets
   * its repository — afterwards each tab tracks its own repository independently. */
  const assignTabRepo = useCallback(
    (tabId: string, repoPath: string | null) => {
      if (repoPath !== null && isMainWindow && !bootstrapped) {
        setBootstrapped(true);
        setSession((current) => {
          const apps = current.tabs.filter(isAppTab);
          const picked = apps.find((tab) => tab.id === tabId);
          const startsWindow = picked !== undefined && (picked.app === 'editor' || picked.app === 'github');
          const onlyPicker = apps.every((tab) => isWorkspaceApp(tab.app));
          if (startsWindow && (apps.length === 0 || onlyPicker)) {
            const restored = restoreSession(savedSession, nextTabId);
            if (restored) return fillMissingRepo(restored, repoPath);
            const fresh = firstSession(repoPath);
            const pickedInGithub = picked?.app === 'github';
            const hasExplicitStart = startScreen() !== 'explorer';
            const githubTab = fresh.tabs.find((tab) => isAppTab(tab) && tab.app === 'github');
            return pickedInGithub && !hasExplicitStart && githubTab ? activateTab(fresh, githubTab.id) : fresh;
          }
          return setTabRepo(current, tabId, repoPath);
        });
        return;
      }
      setSession((current) => setTabRepo(current, tabId, repoPath));
    },
    [bootstrapped, isMainWindow, savedSession],
  );

  const markWorkspaceReady = useCallback((tabId: string) => {
    setSession((current) => clearNeedsWorkspace(current, tabId));
  }, []);

  /** Where palette and shortcuts land: the tab that already shows the
   * application, otherwise a new one — in place of the picker page. */
  const navigate = useCallback((screen: NavId) => {
    const resolved = appForNav(screen);
    if (!resolved) return;
    setSession((current) => {
      const showing = activeTab(current);
      const from = showing?.kind === 'newtab' ? showing.id : undefined;
      const inheritedRepo =
        (showing && isAppTab(showing) && showing.repoPath) ||
        current.tabs.find((tab): tab is AppTab => isAppTab(tab) && Boolean(tab.repoPath))?.repoPath;
      const open = (tab: AppTab) =>
        from === undefined ? openTab(current, tab, OPEN_OPTIONS) : replaceTab(current, from, tab, OPEN_OPTIONS);
      if (resolved.app !== 'github') {
        const existing = current.tabs.find((tab) => isAppTab(tab) && tab.app === resolved.app);
        return existing
          ? activateTab(current, existing.id)
          : open({
              id: nextTabId(),
              kind: 'app',
              app: resolved.app,
              ...(isWorkspaceApp(resolved.app) && inheritedRepo ? { repoPath: inheritedRepo } : {}),
            });
      }
      const target = reusableTab(current, 'github');
      const section = resolved.section ?? defaultSection('github');
      return target
        ? activateTab(section ? setSection(current, target.id, section) : current, target.id)
        : open({
            id: nextTabId(),
            kind: 'app',
            app: 'github',
            ...(section ? { section } : {}),
            ...(inheritedRepo ? { repoPath: inheritedRepo } : {}),
          });
    });
  }, []);

  /** Ctrl+click / middle-click on a Github screen: a tab of its own on the
   * same repository, unless that screen on that repository is already open. */
  const openGithubScreenApart = useCallback((section: NavId, repoPath?: string) => {
    setSession((current) => {
      const existing = current.tabs.find(
        (tab) =>
          isAppTab(tab) &&
          tab.app === 'github' &&
          tab.section === section &&
          (repoPath === undefined || tab.repoPath === repoPath),
      );
      return existing
        ? activateTab(current, existing.id)
        : openTab(
            current,
            { id: nextTabId(), kind: 'app', app: 'github', section, ...(repoPath ? { repoPath } : {}) },
            OPEN_OPTIONS,
          );
    });
  }, []);

  /** Github for a repository, asked from the Editor's header: the Github tab of that repository,
   * whichever screen it is on — or a new one beside the tab in front. */
  const openGithubOf = useCallback((repoPath: string) => {
    setSession((current) => {
      const existing = current.tabs.find(
        (tab) => isAppTab(tab) && tab.app === 'github' && tab.repoPath === repoPath,
      );
      if (existing) return activateTab(current, existing.id);
      const screen = defaultSection('github');
      return openTab(
        current,
        {
          id: nextTabId(),
          kind: 'app',
          app: 'github',
          ...(screen ? { section: screen } : {}),
          repoPath,
        },
        OPEN_OPTIONS,
      );
    });
  }, []);

  const changeSection = useCallback((tabId: string, section: NavId) => {
    setSession((current) => activateTab(setSection(current, tabId, section), tabId));
  }, []);

  const showEditor = useCallback(() => {
    setSession((current) => {
      const showing = activeTab(current);
      if (showing && isAppTab(showing) && showing.app === 'editor') return current;
      const existing = current.tabs.find((tab) => isAppTab(tab) && tab.app === 'editor');
      const inheritedRepo =
        (showing && isAppTab(showing) && showing.repoPath) ||
        current.tabs.find((tab): tab is AppTab => isAppTab(tab) && Boolean(tab.repoPath))?.repoPath;
      return existing
        ? activateTab(current, existing.id)
        : openTab(
            current,
            { id: nextTabId(), kind: 'app', app: 'editor', ...(inheritedRepo ? { repoPath: inheritedRepo } : {}) },
            OPEN_OPTIONS,
          );
    });
  }, []);

  const closeTab = useCallback(
    (id: string) => {
      const tab = tabById(session, id);
      if (!tab) return;
      if (isAppTab(tab) && tab.app === 'editor' && !mayCloseEditors([tab.id])) return;
      setSession((current) => keepWindowFilled(withoutTab(current, id)));
    },
    [keepWindowFilled, mayCloseEditors, session],
  );

  const closeActiveTab = useCallback(() => {
    if (activeId !== null) closeTab(activeId);
  }, [activeId, closeTab]);

  /** Moves a tab to a window of its own — an application's, or the new-tab
   * page with the repository it has chosen. Desktop windows come from the
   * Rust side; the browser preview stands one in with a new browser tab. */
  const detachTab = useCallback(
    async (id: string, at?: ScreenPoint) => {
      const tab = tabById(session, id);
      if (!tab) return;
      if (isAppTab(tab) && tab.app === 'editor' && !mayCloseEditors([tab.id])) return;
      const payload = encodeTabPayload(tab);
      // The tab goes to a window of its own: it is not a page closed, when it goes.
      leaving.current.add(id);
      if (isTauri()) {
        try {
          await invoke('open_tab_window', { payload, x: at?.x ?? null, y: at?.y ?? null, width: null, height: null });
        } catch (error) {
          leaving.current.delete(id);
          onDetachError(error instanceof Error ? error.message : String(error));
          return;
        }
      } else {
        window.open(`${window.location.pathname}?tab=${payload}`, '_blank');
      }
      setSession((current) => keepWindowFilled(withoutTab(current, id)));
    },
    [keepWindowFilled, mayCloseEditors, onDetachError, session],
  );

  const detachActiveTab = useCallback(() => {
    if (activeId !== null) void detachTab(activeId);
  }, [activeId, detachTab]);

  /** Whether tab `id` may leave this window for another one: the Editor asks about unsaved files. */
  const canReleaseTab = useCallback(
    (id: string): boolean => {
      const tab = tabById(session, id);
      return tab !== undefined && !(isAppTab(tab) && tab.app === 'editor' && !mayCloseEditors([tab.id]));
    },
    [mayCloseEditors, session],
  );

  /** Tab `id` leaves this window for good: another window took it, or the window it was given is
   * open — so nothing of it is kept for a way back. */
  const letTabGo = useCallback(
    (id: string) => {
      leaving.current.add(id);
      setSession((current) => keepWindowFilled(withoutTab(current, id)));
    },
    [keepWindowFilled],
  );

  /** A tab let go over this window by a drag from another one lands at `index`. False when this
   * window cannot take it — it already has the one tab an application keeps. */
  const takeTab = useCallback(
    (payload: string, index: number | null): boolean => {
      const next = dropTab(session, payload, index, nextTabId);
      if (next === session) return false;
      setSession(next);
      return true;
    },
    [session],
  );

  const onCloseOthers = useCallback(
    (keep: string) => {
      const closingEditors = session.tabs
        .filter((tab) => tab.id !== keep && isAppTab(tab) && tab.app === 'editor')
        .map((tab) => tab.id);
      if (closingEditors.length > 0 && !mayCloseEditors(closingEditors)) return;
      setSession((current) => closeOtherTabs(current, keep));
    },
    [mayCloseEditors, session.tabs],
  );

  const onCloseTabsToTheRight = useCallback(
    (id: string) => {
      const index = session.tabs.findIndex((tab) => tab.id === id);
      const closingEditors =
        index >= 0
          ? session.tabs
              .slice(index + 1)
              .filter((tab) => isAppTab(tab) && tab.app === 'editor')
              .map((tab) => tab.id)
          : [];
      if (closingEditors.length > 0 && !mayCloseEditors(closingEditors)) return;
      setSession((current) => closeTabsAfter(current, id));
    },
    [mayCloseEditors, session.tabs],
  );

  const cycleTab = useCallback((direction: 1 | -1) => {
    setSession((current) => {
      if (current.tabs.length < 2 || current.activeId === null) return current;
      const index = current.tabs.findIndex((tab) => tab.id === current.activeId);
      return activateTab(current, current.tabs[(index + direction + current.tabs.length) % current.tabs.length].id);
    });
  }, []);

  const selectTabAt = useCallback((index: number) => {
    setSession((current) => {
      const tab = current.tabs[Math.min(index, current.tabs.length - 1)];
      return tab ? activateTab(current, tab.id) : current;
    });
  }, []);

  /** The repository picker: the Editor application, which shows it while no
   * repository is open. */
  const goHome = useCallback(() => {
    setReturnTo(activeId);
    setSession((current) => {
      const existing = current.tabs.find((tab) => isAppTab(tab) && tab.app === 'editor');
      return existing
        ? activateTab(current, existing.id)
        : openTab(current, { id: nextTabId(), kind: 'app', app: 'editor', needsWorkspace: true }, OPEN_OPTIONS);
    });
  }, [activeId]);

  const backToWorkspace = useCallback(() => {
    setSession((current) => {
      const target =
        returnTo !== null && tabById(current, returnTo)?.kind === 'app' ? returnTo : current.tabs.find(isAppTab)?.id;
      return target !== undefined ? activateTab(current, target) : current;
    });
  }, [returnTo]);

  return {
    session,
    active,
    activeApp,
    appTabs,
    editorTab,
    isMainWindow,
    activate,
    reorder,
    newTab,
    newTabIn,
    launchApp,
    choosePageWorkspace,
    assignTabRepo,
    markWorkspaceReady,
    navigate,
    openGithubScreenApart,
    openGithubOf,
    changeSection,
    showEditor,
    closeTab,
    closeActiveTab,
    detachTab,
    detachActiveTab,
    canReleaseTab,
    letTabGo,
    takeTab,
    onCloseOthers,
    onCloseTabsToTheRight,
    cycleTab,
    selectTabAt,
    goHome,
    backToWorkspace,
    openBrowserPage,
    keepTabPage,
    hasClosedPage,
    reopenClosedPage,
  };
}
