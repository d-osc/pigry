/**
 * Tab session — pure state transitions for the browser-style tab strip.
 * A window shows exactly one session: the tabs it holds, which one is
 * visible and which application tabs have been opened (and therefore stay
 * mounted in the background, keeping their state).
 */
import { applications, defaultSection, isSingleton, isWorkspaceApp, sectionLabel, SINGLETON_APPS, type AppId } from './applications.ts';
import type { NavId } from '../navigation.ts';

/** What a Browser tab shows: where its page is, and what it is called. */
export interface TabPage {
  url: string;
  title: string;
}

/** A tab showing one application, narrowed to one of its screens. */
export interface AppTab {
  id: string;
  kind: 'app';
  app: AppId;
  section?: string;
  /** Repository folder (or ssh:// URI) opened in this tab, independent of other tabs. */
  repoPath?: string;
  /** True for a freshly launched Editor or Github tab until the user picks a
   * workspace inside it. Not persisted across restarts. */
  needsWorkspace?: boolean;
  /** The page a Browser tab shows — absent while it is on its start page. Each Browser tab is
   * one page, as in a browser; the screen of the tab keeps this current. */
  page?: TabPage;
}

/** A Browser tab — on `url` (called `title`), or on its start page when there is no address. */
export function browserTab(id: string, url = '', title = ''): AppTab {
  return { id, kind: 'app', app: 'browser', ...(url ? { page: { url, title } } : {}) };
}

/** The new-tab page's choice that leaves the repository to its application, which then opens on
 * "Open your workspace": open or clone a repository, connect a server, or the user's own workspace. */
export const WORKSPACE_PICKER = 'picker';

/** The new-tab page's choice of the computer account's own workspace, `~/.pigry/users/<OS
 * account>/workspace`, beside the signed-in user's — which the page keeps no choice for. */
export const WORKSPACE_COMPUTER = 'computer';

/** "Connect to a server…" of a new-tab page's repository select. It acts at once — the workspace
 * picker comes up as a dialog over the page, at its Server side — so no page keeps it as its
 * choice; one that still does, from when it was kept, opens on the user's own workspace. */
export const WORKSPACE_SERVER = 'server';

/** The launcher page a new tab starts on. */
export interface NewTabPage {
  id: string;
  kind: 'newtab';
  /** Repository its applications open in: a folder, `WORKSPACE_PICKER` to choose inside the
   * application, `WORKSPACE_COMPUTER` for the computer account's own workspace — or none, the
   * default, for the user's own workspace. */
  workspace?: string;
}

/** The repository the applications of new-tab page `tab` open in. */
export function pageWorkspace(tab: NewTabPage): string | undefined {
  return tab.workspace === WORKSPACE_SERVER ? undefined : tab.workspace;
}

export type Tab = AppTab | NewTabPage;

/** The new-tab page a folder is opened in (a row of the file tree, "Open in New Tab"): the
 * applications launched from that page open in the folder. */
export function folderTabPage(folder: string, nextId: () => string): NewTabPage {
  return { id: nextId(), kind: 'newtab', workspace: folder };
}

/** What a window opened from the command line asks for. */
export interface LaunchIntent {
  /** The application named with `--<application>`; null for a folder alone. */
  app: AppId | null;
  /** The folder as the backend resolved it: null when none was given — or it could not be opened. */
  folder: string | null;
  /** The folder could not be opened: the application starts on "Open your workspace", where the
   * error was shown. */
  failed?: boolean;
}

export interface TabSession {
  tabs: Tab[];
  /** The visible tab; null only while the session has no tabs left. */
  activeId: string | null;
  /** Application tabs that were opened at least once and stay mounted. */
  mounted: string[];
}

interface OpenOptions {
  /** Apps that keep a single tab per window — opening them again focuses
   * the tab they already have. */
  singletons?: readonly AppId[];
}

export function isAppTab(tab: Tab): tab is AppTab {
  return tab.kind === 'app';
}

/** Builds a session around `tabs`, showing the last one unless `activeId` names another. */
export function sessionOf(tabs: Tab[], activeId?: string | null): TabSession {
  const last = tabs.length > 0 ? tabs[tabs.length - 1].id : null;
  const active = activeId != null && tabs.some((tab) => tab.id === activeId) ? activeId : last;
  return { tabs, activeId: active, mounted: active !== null ? [active] : [] };
}

/** The tabs of a window that has never saved any: the Editor and the Github
 * application, showing `start` — the Editor, or one of the Github screens. */
export function firstSession(start: NavId, nextId: () => string, repoPath?: string | null): TabSession {
  const repo = repoPath ? { repoPath } : {};
  const editor: Tab = { id: nextId(), kind: 'app', app: 'editor', ...repo };
  const github: Tab = {
    id: nextId(),
    kind: 'app',
    app: 'github',
    section: start === 'explorer' ? defaultSection('github') : start,
    ...repo,
  };
  return sessionOf([editor, github], start === 'explorer' ? editor.id : github.id);
}

/** Backfills `repoPath` on restored workspace tabs saved before per-tab folders existed. */
export function fillMissingRepo(session: TabSession, fallbackPath: string | null): TabSession {
  if (!fallbackPath) return session;
  let changed = false;
  const tabs = session.tabs.map((tab) => {
    if (isAppTab(tab) && isWorkspaceApp(tab.app) && !tab.repoPath) {
      changed = true;
      return { ...tab, repoPath: fallbackPath };
    }
    return tab;
  });
  return changed ? { ...session, tabs } : session;
}

/** A tab of `app` on `repoPath`, on the application's first screen. */
function launchedTab(app: AppId, repoPath: string, nextId: () => string): AppTab {
  const screen = defaultSection(app);
  return { id: nextId(), kind: 'app', app, ...(screen ? { section: screen } : {}), repoPath };
}

/** The tabs of a window opened from the command line on `repoPath`
 * (`pigry <folder> [--<application>]`): the new-tab page with that repository
 * chosen — or, with `app`, the application opened as one launched from that
 * page. The Editor and the Github application open like a window's first
 * repository (the saved session when there is one), any other application
 * alone — and the application asked for is in front, on that repository: the
 * Editor, one tab per window, moves there when it was open elsewhere; the
 * Github application gets a tab of its own when none is on it. */
export function launchSession(
  app: AppId | null,
  repoPath: string,
  saved: string | null,
  nextId: () => string,
  start: NavId,
): TabSession {
  if (app === null) return sessionOf([{ id: nextId(), kind: 'newtab', workspace: repoPath }]);
  const tab = launchedTab(app, repoPath, nextId);
  if (app !== 'editor' && app !== 'github') return sessionOf([tab]);
  const restored = restoreSession(saved, nextId);
  const base = restored ? fillMissingRepo(restored, repoPath) : firstSession(start, nextId, repoPath);
  const isApp = (item: Tab): item is AppTab => isAppTab(item) && item.app === app;
  const open = base.tabs.find((item) => isApp(item) && item.repoPath === repoPath);
  if (open) return activateTab(base, open.id);
  const editor = app === 'editor' ? base.tabs.find(isApp) : undefined;
  return editor
    ? activateTab(setTabRepo(base, editor.id, repoPath), editor.id)
    : openTab(base, tab, { singletons: SINGLETON_APPS });
}

export function activateTab(session: TabSession, id: string): TabSession {
  if (session.activeId === id || !session.tabs.some((tab) => tab.id === id)) return session;
  return {
    ...session,
    activeId: id,
    mounted: session.mounted.includes(id) ? session.mounted : [...session.mounted, id],
  };
}

/** The existing tab `tab` would be merged into, if any. */
function mergedInto(session: TabSession, tab: Tab, singletons: readonly AppId[]): AppTab | undefined {
  if (!isAppTab(tab) || !singletons.includes(tab.app)) return undefined;
  return session.tabs.find((item): item is AppTab => isAppTab(item) && item.app === tab.app);
}

/** The strip with `tab`'s screen applied to an existing tab of the same application. */
function withSection(session: TabSession, existing: AppTab, tab: Tab): TabSession {
  if (!isAppTab(tab) || tab.section === undefined || existing.section === tab.section) return session;
  return {
    ...session,
    tabs: session.tabs.map((item) => (item.id === existing.id ? { ...item, section: tab.section } : item)),
  };
}

/** `tabs` with `id` visible; everything shown before stays mounted. */
function showing(session: TabSession, tabs: Tab[], id: string): TabSession {
  const kept = session.mounted.filter((mounted) => tabs.some((tab) => tab.id === mounted));
  return { tabs, activeId: id, mounted: kept.includes(id) ? kept : [...kept, id] };
}

/** Adds `tab` to the right end of the strip and shows it. A singleton
 * application re-uses the tab it already has, moving it to `tab.section`. */
export function openTab(session: TabSession, tab: Tab, options: OpenOptions = {}): TabSession {
  const existing = mergedInto(session, tab, options.singletons ?? []);
  if (!existing) return showing(session, [...session.tabs, tab], tab.id);
  return activateTab(withSection(session, existing, tab), existing.id);
}

/** The new-tab page `id` becomes `tab`, in the same position — the way a
 * browser navigates a fresh tab. A singleton application already open
 * elsewhere closes the page and shows that tab instead. */
export function replaceTab(session: TabSession, id: string, tab: Tab, options: OpenOptions = {}): TabSession {
  if (!session.tabs.some((item) => item.id === id)) return openTab(session, tab, options);
  const existing = mergedInto(session, tab, options.singletons ?? []);
  if (!existing) {
    return showing({ ...session, mounted: session.mounted.filter((mounted) => mounted !== id) },
      session.tabs.map((item) => (item.id === id ? tab : item)), tab.id);
  }
  const merged = withSection(session, existing, tab);
  return activateTab({ ...merged, tabs: merged.tabs.filter((item) => item.id !== id) }, existing.id);
}

/** Removes a tab. When the visible tab goes, the one to its right takes
 * over, otherwise the one to its left. */
export function closeTab(session: TabSession, id: string): TabSession {
  const index = session.tabs.findIndex((tab) => tab.id === id);
  if (index < 0) return session;
  const tabs = session.tabs.filter((tab) => tab.id !== id);
  const neighbour = tabs[Math.min(index, tabs.length - 1)];
  const mounted = session.mounted.filter((item) => item !== id);
  // The tab taking over may never have been shown (a restored session).
  if (neighbour && session.activeId === id && !mounted.includes(neighbour.id)) mounted.push(neighbour.id);
  return {
    tabs,
    activeId: session.activeId === id ? (neighbour?.id ?? null) : session.activeId,
    mounted,
  };
}

/** Moves a tab to `toIndex` (clamped to the strip). */
export function moveTab(session: TabSession, id: string, toIndex: number): TabSession {
  const from = session.tabs.findIndex((tab) => tab.id === id);
  if (from < 0) return session;
  const to = Math.max(0, Math.min(toIndex, session.tabs.length - 1));
  if (from === to) return session;
  const tabs = session.tabs.filter((tab) => tab.id !== id);
  tabs.splice(to, 0, session.tabs[from]);
  return { ...session, tabs };
}

/** The strip with `tab` at `index` — the right end unless given — shown there and then. */
export function insertTab(session: TabSession, tab: Tab, index?: number | null): TabSession {
  const at =
    index === undefined || index === null ? session.tabs.length : Math.max(0, Math.min(index, session.tabs.length));
  return showing(session, [...session.tabs.slice(0, at), tab, ...session.tabs.slice(at)], tab.id);
}

/** The strip with `tab` right after the tab `afterId` — at the right end when it names none —
 * and in front itself, unless `behind`: then the tab in front stays there, and the new one is
 * only mounted, and its page made, once it is shown. */
export function openBeside(session: TabSession, tab: Tab, afterId: string | null, behind = false): TabSession {
  const after = session.tabs.findIndex((item) => item.id === afterId);
  const at = after < 0 ? session.tabs.length : after + 1;
  const tabs = [...session.tabs.slice(0, at), tab, ...session.tabs.slice(at)];
  return behind ? { ...session, tabs } : showing(session, tabs, tab.id);
}

/** A tab that was closed, and where it stood in the strip. */
export interface ClosedTab {
  tab: AppTab;
  index: number;
}

/** The Browser tabs that were in `before` and are not in `after` — closed, to be opened again —
 * each with its place. Those in `leaving` went to a window of their own, and are not closed. */
export function closedPages(before: TabSession, after: TabSession, leaving: ReadonlySet<string> = new Set()): ClosedTab[] {
  const still = new Set(after.tabs.map((tab) => tab.id));
  return before.tabs.flatMap((tab, index) =>
    isAppTab(tab) && tab.app === 'browser' && !still.has(tab.id) && !leaving.has(tab.id) ? [{ tab, index }] : [],
  );
}

/** The strip with the tab `closed` opened again where it stood — at the right end when the strip
 * has grown shorter — as the tab `id`, in front. */
export function reopenTab(session: TabSession, closed: ClosedTab, id: string): TabSession {
  return insertTab(session, { ...closed.tab, id }, closed.index);
}

/** The Browser tab `id` keeps `page` — what it shows; null puts it on its start page. */
export function setTabPage(session: TabSession, id: string, page: TabPage | null): TabSession {
  const target = session.tabs.find((tab): tab is AppTab => tab.id === id && isAppTab(tab) && tab.app === 'browser');
  if (!target) return session;
  const kept = page?.url ? page : undefined;
  if (target.page?.url === kept?.url && (target.page?.title ?? '') === (kept?.title ?? '')) return session;
  return { ...session, tabs: session.tabs.map((tab) => (tab.id === id ? { ...target, page: kept } : tab)) };
}

/** Space between two tabs in the strip (px); the stylesheet spaces them the same way. */
export const TAB_GAP = 3;

/** Where a tab dropped at viewport `x` lands among `count` tabs that start at `trackLeft` and are
 * `tabWidth` wide: before the first of them, between two, or after the last. */
export function dropIndex(count: number, trackLeft: number, tabWidth: number, x: number): number {
  let index = 0;
  for (let position = 0; position < count; position++) {
    if (x > trackLeft + position * (tabWidth + TAB_GAP) + tabWidth / 2) index = position + 1;
  }
  return index;
}

/** Closes every tab to the right of `id`, which stays. It also becomes the
 * visible tab when the visible one was closed. */
export function closeTabsAfter(session: TabSession, id: string): TabSession {
  const index = session.tabs.findIndex((tab) => tab.id === id);
  if (index < 0 || index === session.tabs.length - 1) return session;
  const removed = new Set(session.tabs.slice(index + 1).map((tab) => tab.id));
  const activeGone = session.activeId !== null && removed.has(session.activeId);
  const mounted = session.mounted.filter((item) => !removed.has(item));
  if (activeGone && !mounted.includes(id)) mounted.push(id);
  return {
    tabs: session.tabs.slice(0, index + 1),
    activeId: activeGone ? id : session.activeId,
    mounted,
  };
}

/** Closes every tab but `keep`, which becomes the visible one. */
export function closeOtherTabs(session: TabSession, keep: string): TabSession {
  const kept = session.tabs.find((tab) => tab.id === keep);
  if (!kept) return session;
  return { tabs: [kept], activeId: keep, mounted: [keep] };
}

/** Sets or clears the repository path owned by tab `id`, clearing `needsWorkspace` when set. */
export function setTabRepo(session: TabSession, id: string, repoPath: string | null): TabSession {
  const target = session.tabs.find((tab): tab is AppTab => tab.id === id && isAppTab(tab));
  if (!target) return session;
  const normalized = repoPath || undefined;
  const nextNeeds = normalized ? undefined : target.needsWorkspace;
  if (target.repoPath === normalized && target.needsWorkspace === nextNeeds) return session;
  return {
    ...session,
    tabs: session.tabs.map((tab) => {
      if (tab.id !== id || !isAppTab(tab)) return tab;
      const { repoPath: _r, needsWorkspace: _n, ...rest } = tab;
      void _r;
      void _n;
      return {
        ...rest,
        ...(normalized ? { repoPath: normalized } : {}),
        ...(nextNeeds ? { needsWorkspace: true } : {}),
      };
    }),
  };
}

/** Sets the repository the new-tab page `id` opens its applications in; undefined is the user's own workspace. */
export function setPageWorkspace(session: TabSession, id: string, workspace: string | undefined): TabSession {
  const page = session.tabs.find((tab): tab is NewTabPage => tab.kind === 'newtab' && tab.id === id);
  if (!page || page.workspace === workspace) return session;
  const { workspace: _previous, ...bare } = page;
  void _previous;
  return {
    ...session,
    tabs: session.tabs.map((tab) => (tab !== page ? tab : workspace === undefined ? bare : { ...bare, workspace })),
  };
}

/** Clears the initial workspace picker flag once a workspace is chosen for `id`. */
export function markWorkspaceReady(session: TabSession, id: string): TabSession {
  if (!session.tabs.some((tab) => tab.id === id && isAppTab(tab) && tab.needsWorkspace)) return session;
  return {
    ...session,
    tabs: session.tabs.map((tab) => {
      if (tab.id !== id || !isAppTab(tab) || !tab.needsWorkspace) return tab;
      const { needsWorkspace: _, ...rest } = tab;
      void _;
      return rest;
    }),
  };
}

/** Switches an application tab to another of its screens. */
export function setSection(session: TabSession, id: string, section: string): TabSession {
  if (!session.tabs.some((tab) => tab.id === id && isAppTab(tab) && tab.section !== section)) return session;
  return {
    ...session,
    tabs: session.tabs.map((tab) => (tab.id === id && isAppTab(tab) ? { ...tab, section } : tab)),
  };
}

/** The tab a "go to this application screen" request should reuse: the
 * visible one when it already shows that application, else the first tab
 * that does. Undefined asks for a new tab. */
export function reusableTab(session: TabSession, app: AppId): AppTab | undefined {
  const showing = (tab: Tab): tab is AppTab => isAppTab(tab) && tab.app === app;
  const active = tabById(session, session.activeId);
  return active && showing(active) ? active : session.tabs.find(showing);
}

export function activeTab(session: TabSession): Tab | undefined {
  return tabById(session, session.activeId);
}

export function tabById(session: TabSession, id: string | null): Tab | undefined {
  if (id === null) return undefined;
  return session.tabs.find((tab) => tab.id === id);
}

/** Strip title, like a browser's page title: the screen, the file or the page first, then the
 * application. A Browser tab is one page, as in a browser: it is called after its page alone. */
export function tabTitle(tab: Tab, activeFile: string | null = null): string {
  if (!isAppTab(tab)) return 'New tab';
  const app = tab.app;
  if (tab.needsWorkspace) return appLabel(app);
  if (app === 'browser') return browserTitle(tab.page);
  if (app === 'editor' && activeFile) {
    const name = activeFile.split('/').pop()?.split('\\').pop() || activeFile;
    return `${name} – ${appLabel(app)}`;
  }
  const section = sectionLabel(app, tab.section);
  return section ? `${section} – ${appLabel(app)}` : appLabel(app);
}

/** What a Browser tab is called in the strip: what its page calls itself, else the place it is
 * at or setting out for, else "New page". */
function browserTitle(page: TabPage | undefined): string {
  if (!page?.url) return 'New page';
  const title = page.title.trim();
  if (title) return title;
  try {
    return new URL(page.url).host || 'New page';
  } catch {
    return 'New page';
  }
}

function appLabel(app: AppId): string {
  return applications.find((candidate) => candidate.id === app)?.label ?? app;
}

// ---- Persistence and detached windows -------------------------------------

/** The parts of an application tab that are worth sending between sessions and windows. */
export interface TabPayload {
  app: AppId;
  section?: string;
  repoPath?: string;
  /** A Browser tab's page, where it has an address. */
  page?: TabPage;
}

/** The new-tab page as the window it is moved to receives it: the repository
 * its applications open in — a folder, `WORKSPACE_PICKER`, `WORKSPACE_COMPUTER`, or none for
 * the user's own workspace. */
interface PagePayload {
  newtab: true;
  workspace?: string;
}

function payloadOf(tab: AppTab): TabPayload {
  return {
    app: tab.app,
    ...(tab.section !== undefined ? { section: tab.section } : {}),
    ...(tab.repoPath ? { repoPath: tab.repoPath } : {}),
    ...(tab.page?.url ? { page: { url: tab.page.url, title: tab.page.title } } : {}),
  };
}

function isKnownApp(value: unknown): value is AppId {
  return typeof value === 'string' && applications.some((candidate) => candidate.id === value);
}

/** A Browser tab's page as it was written: only an address of the web is a page. */
function tabPageFrom(value: unknown): TabPage | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const { url, title } = value as Partial<TabPage>;
  if (typeof url !== 'string' || !/^https?:\/\/\S+$/i.test(url.trim())) return undefined;
  return { url: url.trim(), title: typeof title === 'string' ? title : '' };
}

/** Reads one stored tab. Unknown applications are rejected; a screen this
 * build does not know falls back to the application's first one. */
function payloadFrom(value: unknown): TabPayload | null {
  if (typeof value !== 'object' || value === null) return null;
  const { app, section, repoPath, page } = value as Partial<TabPayload>;
  if (!isKnownApp(app)) return null;
  const repo = typeof repoPath === 'string' && repoPath.length > 0 ? { repoPath } : {};
  const shown = app === 'browser' ? tabPageFrom(page) : undefined;
  const withPage = shown ? { page: shown } : {};
  if (section === undefined) return { app, ...repo, ...withPage };
  const known = applications.find((candidate) => candidate.id === app)?.sections?.some((item) => item.id === section);
  return known ? { app, section, ...repo, ...withPage } : { app, ...repo, ...withPage };
}

function tabFrom(payload: TabPayload, nextId: () => string): AppTab {
  return {
    id: nextId(),
    kind: 'app',
    app: payload.app,
    ...(payload.section ? { section: payload.section } : {}),
    ...(payload.repoPath ? { repoPath: payload.repoPath } : {}),
    ...(payload.page ? { page: payload.page } : {}),
  };
}

/** What survives a restart: which applications were open, on which screen,
 * which repository each tab held, where each Browser tab's page was, and which
 * tab was visible. The new-tab page and a Browser tab on its start page are not
 * worth restoring. */
export function serializeSession(session: TabSession): string {
  const tabs = session.tabs.filter((tab): tab is AppTab => isAppTab(tab) && !(tab.app === 'browser' && !tab.page?.url));
  const active = tabs.findIndex((tab) => tab.id === session.activeId);
  return JSON.stringify({ version: 1, active, tabs: tabs.map(payloadOf) });
}

/** Rebuilds a stored session with fresh tab ids from `nextId`. Unknown
 * applications are dropped and unknown screens fall back to the first one;
 * anything that is not a stored session yields null. */
export function restoreSession(raw: string | null, nextId: () => string): TabSession | null {
  if (!raw) return null;
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof stored !== 'object' || stored === null) return null;
  const { version, active, tabs } = stored as { version?: unknown; active?: unknown; tabs?: unknown };
  if (version !== 1 || !Array.isArray(tabs)) return null;
  const restored: AppTab[] = [];
  for (const item of tabs) {
    const payload = payloadFrom(item);
    if (!payload) continue;
    restored.push(tabFrom(payload, nextId));
  }
  if (restored.length === 0) return null;
  const wanted = typeof active === 'number' && Number.isInteger(active) ? restored[active] : undefined;
  return sessionOf(restored, wanted?.id);
}

/** The stored session when every tab in it is of an application that needs no repository — the
 * Browser's pages, Settings, the Extension Store: such a window opens on them at once, before any
 * repository is opened. Null when there is none, or one of its tabs waits for a repository. */
export function restoreSessionWithoutRepository(raw: string | null, nextId: () => string): TabSession | null {
  const restored = restoreSession(raw, nextId);
  if (!restored || !restored.tabs.some(isAppTab)) return null;
  return restored.tabs.every((tab) => !isAppTab(tab) || !isWorkspaceApp(tab.app)) ? restored : null;
}

/** The `tab=` query value that boots a detached window on `tab`: an
 * application tab, or the new-tab page with the repository it has chosen. */
export function encodeTabPayload(tab: Tab): string {
  const value = isAppTab(tab)
    ? payloadOf(tab)
    : { newtab: true, ...(tab.workspace !== undefined ? { workspace: tab.workspace } : {}) };
  return encodeURIComponent(JSON.stringify(value));
}

/** A new-tab page's payload, read from a value that carries the `newtab` key:
 * `{ newtab: true, workspace? }`. One that is not a page, or claims an
 * application too, is refused; a repository that is not a non-empty string is
 * dropped — the page opens on the user's own workspace, like one without a choice. */
function pageFrom(value: object, nextId: () => string): NewTabPage | null {
  const { newtab, workspace } = value as Partial<PagePayload>;
  if (newtab !== true || 'app' in value) return null;
  const repo = typeof workspace === 'string' && workspace.length > 0 ? { workspace } : {};
  return { id: nextId(), kind: 'newtab', ...repo };
}

/** The tab a detached window was opened for, from its `tab=` query value.
 * Null when the value is missing or not a tab this build knows. */
export function decodeTabPayload(payload: string | null, nextId: () => string): Tab | null {
  if (!payload) return null;
  let value: unknown;
  try {
    value = JSON.parse(decodeURIComponent(payload));
  } catch {
    return null;
  }
  if (typeof value === 'object' && value !== null && 'newtab' in value) return pageFrom(value, nextId);
  const app = payloadFrom(value);
  return app ? tabFrom(app, nextId) : null;
}

/** The strip with the tab a drag from another window let go over it: read from `payload` (a
 * detached window's `tab=` value) and put at `index`, the right end unless given. An application
 * the window already has, when it keeps a single tab, is not dropped a second time: the session
 * comes back as it is. */
export function dropTab(
  session: TabSession,
  payload: string | null,
  index: number | null,
  nextId: () => string,
): TabSession {
  const tab = decodeTabPayload(payload, nextId);
  if (!tab) return session;
  if (isAppTab(tab) && isSingleton(tab.app) && session.tabs.some((item) => isAppTab(item) && item.app === tab.app)) {
    return session;
  }
  return insertTab(session, tab, index);
}
