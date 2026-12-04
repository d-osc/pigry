import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { Undo2 } from 'lucide-react';
import { useAppUpdate } from '../hooks/useAppUpdate';
import { OPEN_SETTINGS_EVENT } from '../lib/builtinExtensions';
import { requestOpenExtension } from '../lib/extensions';
import { teamForScreen } from '../lib/agentExtras';
import type { AppStatePayload } from '../types/repository';
import type { SectionId } from '../screens/settings/AppSettingsScreen';
import { StatusBar, type EditorStatusInfo } from './StatusBar';
import { ToastContainer } from './Toast';
import { SettingsModal } from './settings/SettingsModal';
import { RebaseModal } from './rebase/RebaseModal';
import { ShortcutSheet } from './ShortcutSheet';
import { HelpDialog } from './HelpDialog';
import { workspaceNav, type GuideNavId, type NavId } from './navigation';
import { buildCommands } from './commands';
import { CommandPalette, type PaletteMode } from './commandPalette/CommandPalette';
import { getFileTree, gitCliStatus, openInBrowser, readWorktreeFile, reportValidationReady } from '../lib/tauriClient';
import { ResizeHandle } from './ResizeHandle';
import { ErrorBoundary } from './ErrorBoundary';
import { GithubApp } from './github/GithubApp';
import { AiDock } from './tabs/AiDock';
import { TabStrip } from './tabs/TabStrip';
import { defaultSection, navForApp, type AppId, type ExtensionAppId } from './tabs/applications';
import { isAppTab, tabTitle, type AppTab, type Tab } from './tabs/tabSession';
import { useAiDock } from './tabs/useAiDock';
import { useTabSession } from './tabs/useTabSession';
import type { EditorChatContext } from '../screens/explorer/ExplorerScreen';
import { useRepository, RepositoryProvider, type RepositoryContextValue } from '../hooks/useRepository';
import './AppShell.css';

const AppSettingsScreen = lazy(() => import('../screens/settings/AppSettingsScreen').then((module) => ({ default: module.AppSettingsScreen })));
const ExplorerScreen = lazy(() => import('../screens/explorer/ExplorerScreen').then((module) => ({ default: module.ExplorerScreen })));
const HomeScreen = lazy(() => import('../screens/home/HomeScreen').then((module) => ({ default: module.HomeScreen })));
const WorkspacePicker = lazy(() => import('../screens/home/WorkspacePicker').then((module) => ({ default: module.WorkspacePicker })));
const ExtensionsScreen = lazy(() => import('../screens/extensions/ExtensionsScreen').then((module) => ({ default: module.ExtensionsScreen })));
const DiagramScreen = lazy(() => import('../extensions/diagram/DiagramScreen').then((module) => ({ default: module.DiagramScreen })));
const DesignScreen = lazy(() => import('../extensions/design/DesignScreen').then((module) => ({ default: module.DesignScreen })));
const DrawingScreen = lazy(() => import('../extensions/drawing/DrawingScreen').then((module) => ({ default: module.DrawingScreen })));
const Model3DScreen = lazy(() => import('../extensions/model3d/Model3DScreen').then((module) => ({ default: module.Model3DScreen })));
const GameScreen = lazy(() => import('../extensions/gameengine/GameScreen').then((module) => ({ default: module.GameScreen })));
const MovieScreen = lazy(() => import('../extensions/movie/MovieScreen').then((module) => ({ default: module.MovieScreen })));
const VideoScreen = lazy(() => import('../extensions/videoeditor/VideoScreen').then((module) => ({ default: module.VideoScreen })));
const AudioScreen = lazy(() => import('../extensions/audioeditor/AudioScreen').then((module) => ({ default: module.AudioScreen })));
const SheetScreen = lazy(() => import('../extensions/sheet/SheetScreen').then((module) => ({ default: module.SheetScreen })));
const DocsScreen = lazy(() => import('../extensions/docs/DocsScreen').then((module) => ({ default: module.DocsScreen })));
const SlidesScreen = lazy(() => import('../extensions/slides/SlidesScreen').then((module) => ({ default: module.SlidesScreen })));
const NotesScreen = lazy(() => import('../extensions/notes/NotesScreen').then((module) => ({ default: module.NotesScreen })));
const ApiScreen = lazy(() => import('../extensions/api/ApiScreen').then((module) => ({ default: module.ApiScreen })));
const BoardScreen = lazy(() => import('../extensions/board/BoardScreen').then((module) => ({ default: module.BoardScreen })));
const E2eScreen = lazy(() => import('../extensions/e2e/E2eScreen').then((module) => ({ default: module.E2eScreen })));
const ReportsScreen = lazy(() => import('../extensions/reports/ReportsScreen').then((module) => ({ default: module.ReportsScreen })));

const EXTENSION_SCREENS: Record<ExtensionAppId | 'extensions', () => ReactElement> = {
  diagram: () => <DiagramScreen />,
  design: () => <DesignScreen />,
  drawing: () => <DrawingScreen />,
  model3d: () => <Model3DScreen />,
  gameengine: () => <GameScreen />,
  'the-movie': () => <MovieScreen />,
  videoeditor: () => <VideoScreen />,
  audioeditor: () => <AudioScreen />,
  sheet: () => <SheetScreen />,
  docs: () => <DocsScreen />,
  slides: () => <SlidesScreen />,
  notes: () => <NotesScreen />,
  api: () => <ApiScreen />,
  board: () => <BoardScreen />,
  e2e: () => <E2eScreen />,
  reports: () => <ReportsScreen />,
  extensions: () => <ExtensionsScreen />,
};

const OPEN_EXTENSION_EVENTS: ReadonlyArray<readonly [string, AppId]> = [
  ['pigry:open-diagram', 'diagram'],
  ['pigry:open-design', 'design'],
  ['pigry:open-drawing', 'drawing'],
  ['pigry:open-model3d', 'model3d'],
  ['pigry:open-game', 'gameengine'],
  ['pigry:open-video', 'videoeditor'],
  ['pigry:open-audio', 'audioeditor'],
  ['pigry:open-sheet', 'sheet'],
  ['pigry:open-docs', 'docs'],
  ['pigry:open-slides', 'slides'],
  ['pigry:open-notes', 'notes'],
  ['pigry:open-api', 'api'],
  ['pigry:open-board', 'board'],
  ['pigry:open-e2e', 'e2e'],
];

const NO_CHAT_CONTEXT: EditorChatContext = { selection: null, historySelection: null };

/** Last path segment of a worktree file path. */
const fileNameOf = (path: string) => path.split('/').pop()?.split('\\').pop() || path;

/** The Tauri webview ignores target="_blank" links — route every external
 * http(s) link click to the OS default browser instead. */
function useExternalLinks() {
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const anchor = (event.target as HTMLElement | null)?.closest?.('a[href]');
      const href = anchor?.getAttribute('href') ?? '';
      if (!/^https?:\/\//i.test(href)) return;
      event.preventDefault();
      openInBrowser(href).catch(() => {
        window.open(href, '_blank', 'noopener');
      });
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
}

function ErrorBanner({ screen, onNavigate }: { screen: NavId | null; onNavigate: (next: NavId) => void }) {
  const { error } = useRepository();
  if (!error) return null;
  const diverged = /diverging branches|not possible to fast-forward/i.test(error);
  return (
    <div className="error-banner" role="alert">
      {error}
      {diverged && (
        <p className="error-banner__hint">
          Your branch and its upstream have diverged.{' '}
          {screen === 'push-commits' ? (
            'Rebase or merge the upstream below, or undo your local commits.'
          ) : (
            <button type="button" className="error-banner__link" onClick={() => onNavigate('push-commits')}>
              Open Push Commits to rebase, merge or undo local commits
            </button>
          )}
        </p>
      )}
    </div>
  );
}

/** Shown when the external git CLI isn't installed/on PATH — local
 * operations shell out to the user's own git, so nothing works without it. */
function GitMissingBanner() {
  const { state } = useRepository();
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let cancelled = false;
    gitCliStatus()
      .then((status) => {
        if (!cancelled && !status.found) setMissing(true);
      })
      .catch(() => {
        // probe failure — assume present (backend errors are surfaced elsewhere)
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (!missing || state?.sshWorkspace) return null;
  return (
    <div className="git-missing-banner" role="alert">
      <strong>Git not found.</strong> PIGRY needs the external Git CLI for commits, branches and
      sync. Install it from{' '}
      <a href="https://git-scm.com/downloads" target="_blank" rel="noreferrer">
        git-scm.com
      </a>{' '}
      and restart the app.
    </div>
  );
}

function RebaseBanner({
  screen,
  hasUnsavedFiles,
  onNavigate,
}: {
  screen: NavId | null;
  hasUnsavedFiles: boolean;
  onNavigate: (next: NavId) => void;
}) {
  const { repository, busy, abortRebase, continueCommitEdit } = useRepository();
  if (!repository?.rebaseInProgress) return null;
  const edit = repository.commitEdit;
  if (edit) {
    const conflicts = repository.files.some((file) => file.status === 'C');
    const unstaged = repository.files.some((file) => !file.staged && !file.untracked);
    const staged = repository.files.some((file) => file.staged);
    return (
      <div className="rebase-banner rebase-banner--edit" role="region" aria-label="Commit edit in progress">
        <span role="status">
          <strong>
            {edit.editing ? 'Editing' : 'Replaying'} {edit.oid.slice(0, 7)} on {edit.branch}
          </strong>
          {' · '}
          {conflicts
            ? 'Resolve and stage conflicts to continue.'
            : 'Save your files in Editor, then stage the changes to include.'}
        </span>
        <div className="rebase-banner__actions">
          {screen !== 'explorer' && (
            <button
              type="button"
              className="settings__btn settings__btn--small"
              onClick={() => onNavigate('explorer')}
              disabled={busy}
            >
              Open Editor
            </button>
          )}
          {screen !== 'working-changes' && (
            <button
              type="button"
              className="settings__btn settings__btn--small"
              onClick={() => onNavigate('working-changes')}
              disabled={busy || hasUnsavedFiles}
            >
              Working changes
            </button>
          )}
          {screen !== 'explorer' && (
            <button
              type="button"
              className="settings__btn settings__btn--primary settings__btn--small"
              disabled={busy || conflicts || unstaged || hasUnsavedFiles}
              onClick={() => void continueCommitEdit()}
            >
              {edit.editing && staged ? 'Save and continue' : 'Continue rebase'}
            </button>
          )}
          <button
            type="button"
            className="settings__btn settings__btn--small"
            disabled={busy}
            onClick={() => {
              if (
                window.confirm(
                  'Abort the edit and restore the original branch? Tracked changes made during the edit will be discarded.',
                )
              ) {
                void abortRebase();
              }
            }}
          >
            <Undo2 size={11} /> Abort edit
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="rebase-banner" role="alert">
      <span>
        A rebase is in progress on <strong>{repository.currentBranch}</strong> — resolve conflicts
        and continue in a terminal, or abort to restore the branch.
      </span>
      <button
        type="button"
        className="settings__btn settings__btn--small"
        onClick={() => void abortRebase()}
        disabled={busy}
      >
        <Undo2 size={11} />
        Abort rebase
      </button>
    </div>
  );
}

interface TabWorkspacePaneProps {
  tab: AppTab & { app: 'editor' | 'github' };
  isActive: boolean;
  pickingWorkspace: boolean;
  homeWorkspace: 'local' | 'server';
  onWorkspaceTypeChange: (type: 'local' | 'server') => void;
  onFinishWorkspacePick: () => void;
  onCancelWorkspacePick: () => void;
  onNavigateScreen: (screen: NavId) => void;
  // Editor props
  jumpToCommit: (oid: string) => void;
  handleOpenFilePalette: () => void;
  terminalOpen: boolean;
  toggleTerminal: () => void;
  editorStatus: EditorStatusInfo | null;
  setEditorStatus: (status: EditorStatusInfo | null) => void;
  unsavedCount: number;
  onEditorReady: () => void;
  onActiveFileChange: (path: string | null) => void;
  onChatContextChange: (context: EditorChatContext) => void;
  onOpenAiChat: () => void;
  onUnsavedChange: (count: number) => void;
  // Github props
  onSectionChange: (section: NavId) => void;
  onOpenGithubScreenApart: (section: NavId) => void;
  focusCommit: string | null;
  graphNonce: number;
  onStartRebase: (oid: string) => void;
  onOpenRepoSettings: () => void;
}

/** Body of one Editor or Github tab, running inside its own RepositoryProvider
 * so two tabs can keep two completely different repositories open side by side. */
function TabWorkspacePane({
  tab,
  isActive,
  pickingWorkspace,
  homeWorkspace,
  onWorkspaceTypeChange,
  onFinishWorkspacePick,
  onCancelWorkspacePick,
  onNavigateScreen,
  jumpToCommit,
  handleOpenFilePalette,
  terminalOpen,
  toggleTerminal,
  editorStatus,
  setEditorStatus,
  unsavedCount,
  onEditorReady,
  onActiveFileChange,
  onChatContextChange,
  onOpenAiChat,
  onUnsavedChange,
  onSectionChange,
  onOpenGithubScreenApart,
  focusCommit,
  graphNonce,
  onStartRebase,
  onOpenRepoSettings,
}: TabWorkspacePaneProps) {
  const tabRepo = useRepository();
  const hasRepo = Boolean(tab.repoPath) && tabRepo.repository !== null;
  const showPicker = !tab.repoPath || Boolean(tab.needsWorkspace) || (pickingWorkspace && isActive);
  const screen: NavId = navForApp(tab.app, tab.section);

  if (showPicker) {
    return (
      <ErrorBoundary key={`picker:${tab.app}:${tab.id}`}>
        <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
          <WorkspacePicker
            app={tab.app}
            workspaceType={homeWorkspace}
            onWorkspaceTypeChange={onWorkspaceTypeChange}
            onWorkspaceReady={onFinishWorkspacePick}
            onBack={hasRepo && !tab.needsWorkspace ? onCancelWorkspacePick : undefined}
          />
        </Suspense>
      </ErrorBoundary>
    );
  }

  // Wait until this tab's `select_repository(tab.repoPath)` resolves before mounting
  // the screen so file trees and Git queries always read this tab's own folder.
  if (!tabRepo.repository) {
    return (
      <>
        <ErrorBanner screen={screen} onNavigate={onNavigateScreen} />
        <div className="screen-loading" role="status">Loading workspace…</div>
      </>
    );
  }

  const boundaryKey = `${tabRepo.repository.localPath}:${tabRepo.repository.currentBranch}`;

  return (
    <>
      <RebaseBanner screen={screen} hasUnsavedFiles={unsavedCount > 0} onNavigate={onNavigateScreen} />
      <ErrorBanner screen={screen} onNavigate={onNavigateScreen} />
      <div className="app-shell__workspace">
        {tab.app === 'editor' ? (
          <ErrorBoundary key={`editor:${tab.id}:${boundaryKey}`}>
            <Suspense fallback={<div className="screen-loading" role="status">Loading editor…</div>}>
              <ExplorerScreen
                onJumpToCommit={jumpToCommit}
                onOpenFilePalette={handleOpenFilePalette}
                terminalOpen={terminalOpen}
                onToggleTerminal={toggleTerminal}
                onEditorStatus={isActive ? setEditorStatus : undefined}
                active={isActive}
                onReady={onEditorReady}
                onActiveFileChange={onActiveFileChange}
                onChatContextChange={onChatContextChange}
                onOpenAiChat={onOpenAiChat}
                onUnsavedChange={onUnsavedChange}
              />
            </Suspense>
          </ErrorBoundary>
        ) : (
          <GithubApp
            section={(tab.section ?? defaultSection('github')) as NavId}
            active={isActive}
            onSectionChange={onSectionChange}
            onOpenInNewTab={onOpenGithubScreenApart}
            focusCommit={focusCommit}
            graphNonce={graphNonce}
            onStartRebase={onStartRebase}
            onOpenSettings={onOpenRepoSettings}
          />
        )}
      </div>
      <StatusBar
        editorStatus={tab.app === 'editor' && isActive ? editorStatus : null}
        terminalOpen={terminalOpen}
        onToggleTerminal={toggleTerminal}
        onDisconnectSsh={() => {
          if (unsavedCount > 0) {
            tabRepo.notify('Save or close unsaved files before disconnecting.', 'error');
            return;
          }
          void tabRepo.closeRepository();
        }}
      />
    </>
  );
}

function AppShellInner() {
  useExternalLinks();
  const appUpdate = useAppUpdate();
  const repository = useRepository();
  const { notify, syncState } = repository;
  const repoOpen = repository.repository !== null;
  const activePath = repository.state?.activePath ?? null;

  // ---- State -------------------------------------------------------------
  const [unsavedByTab, setUnsavedByTab] = useState<Record<string, number>>({});
  const [editorStatus, setEditorStatus] = useState<EditorStatusInfo | null>(null);
  const [editorContext, setEditorContext] = useState<EditorChatContext>(NO_CHAT_CONTEXT);
  const [editorPaths, setEditorPaths] = useState<Record<string, string | null>>({});
  const [readyEditors, setReadyEditors] = useState<Record<string, true>>({});
  const [seedPayloads, setSeedPayloads] = useState<Record<string, AppStatePayload>>({});
  const readyReported = useRef(false);
  const [homeWorkspace, setHomeWorkspace] = useState<'local' | 'server'>('local');
  const [pickingWorkspace, setPickingWorkspace] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SectionId | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<PaletteMode>('commands');
  const [paletteSeed, setPaletteSeed] = useState('');
  const [paletteFiles, setPaletteFiles] = useState<{ id: number; files: string[] } | null>(null);
  const [filesRequestId, setFilesRequestId] = useState(0);
  const [recentlyOpened, setRecentlyOpened] = useState<string[]>([]);
  const [focusCommit, setFocusCommit] = useState<string | null>(null);
  const [graphNonce, setGraphNonce] = useState(0);
  const [rebaseBase, setRebaseBase] = useState<string | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);

  // ---- AI chat dock ----------------------------------------------------------
  const dock = useAiDock();

  // ---- Tabs ---------------------------------------------------------------
  const unsavedByTabRef = useRef<Record<string, number>>({});
  const mayCloseEditors = useCallback((tabIds: readonly string[]) => {
    const count = tabIds.reduce((sum, id) => sum + (unsavedByTabRef.current[id] ?? 0), 0);
    return (
      count === 0 ||
      window.confirm(`The Editor has ${count} unsaved file${count === 1 ? '' : 's'}. Close it anyway?`)
    );
  }, []);
  const onDetachError = useCallback(
    (message: string) => notify('Could not open a new window: ' + message, 'error'),
    [notify],
  );
  const {
    session,
    active,
    activeApp,
    appTabs,
    editorTab,
    activate,
    reorder,
    newTab,
    launchApp,
    assignTabRepo,
    markWorkspaceReady,
    navigate,
    openGithubScreenApart,
    changeSection,
    showEditor,
    closeTab,
    closeActiveTab,
    detachTab,
    detachActiveTab,
    onCloseOthers,
    onCloseTabsToTheRight,
    cycleTab,
    selectTabAt,
    goHome,
    backToWorkspace,
  } = useTabSession(activePath, { mayCloseEditors, onDetachError });

  useEffect(() => {
    unsavedByTabRef.current = unsavedByTab;
  }, [unsavedByTab]);

  const titleOf = useCallback(
    (tab: Tab) => tabTitle(tab, isAppTab(tab) && tab.app === 'editor' ? (editorPaths[tab.id] ?? null) : null),
    [editorPaths],
  );

  // ---- Editor bridge --------------------------------------------------------
  const activeEditorPath = editorTab ? (editorPaths[editorTab.id] ?? null) : null;

  const editorActionRef = useRef<(() => void) | null>(null);
  const editorMounted = editorTab !== null && Boolean(readyEditors[editorTab.id]);
  const editorActive = editorTab !== null && session.activeId === editorTab.id;
  const flushEditorAction = useCallback(() => {
    if (!editorMounted || !editorActive) return;
    const action = editorActionRef.current;
    if (!action) return;
    editorActionRef.current = null;
    action();
  }, [editorActive, editorMounted]);
  useEffect(() => {
    flushEditorAction();
  }, [flushEditorAction]);

  /** Runs `action` once the Editor is up and visible, showing it first. */
  const whenEditorReady = useCallback(
    (action: () => void) => {
      editorActionRef.current = action;
      showEditor();
      flushEditorAction();
    },
    [flushEditorAction, showEditor],
  );
  const openFile = useCallback(
    (path: string, line?: number) => {
      setRecentlyOpened((recent) => [path, ...recent.filter((item) => item !== path)].slice(0, 8));
      whenEditorReady(() =>
        window.dispatchEvent(new CustomEvent('pigry:open-file', { detail: line ? { path, line } : { path } })),
      );
    },
    [whenEditorReady],
  );
  const readFileForPalette = useCallback(
    (path: string) =>
      readWorktreeFile(path)
        .then((content) => (content.binary || content.tooLarge ? '' : content.content))
        .catch(() => ''),
    [],
  );

  // ---- Palette, settings, overlays -----------------------------------------
  const openPalette = useCallback((mode: PaletteMode, seed = '') => {
    setPaletteSeed(seed);
    setPaletteMode(mode);
    if (mode !== 'commands') setFilesRequestId((id) => id + 1);
    setPaletteOpen(true);
  }, []);
  const handleOpenFilePalette = useCallback(() => openPalette('files'), [openPalette]);

  const openSettings = useCallback(
    (section?: SectionId) => {
      setSettingsSection(section ?? null);
      launchApp('settings');
    },
    [launchApp],
  );

  const navigateScreen = useCallback(
    (screen: NavId) => {
      if (screen === 'ai-agent') {
        dock.show();
        return;
      }
      navigate(screen);
    },
    [dock, navigate],
  );

  // Integrated terminal lives inside the Editor.
  const toggleTerminal = useCallback(() => {
    setTerminalOpen((open) => !open);
    showEditor();
  }, [showEditor]);
  useEffect(() => {
    const onToggle = () => toggleTerminal();
    const onShow = () => {
      setTerminalOpen(true);
      showEditor();
    };
    window.addEventListener('pigry:toggle-terminal', onToggle);
    window.addEventListener('pigry:show-terminal', onShow);
    return () => {
      window.removeEventListener('pigry:toggle-terminal', onToggle);
      window.removeEventListener('pigry:show-terminal', onShow);
    };
  }, [toggleTerminal, showEditor]);

  const jumpToCommit = useCallback(
    (oid: string) => {
      setFocusCommit(oid);
      setGraphNonce((nonce) => nonce + 1);
      navigate('commit-graph');
    },
    [navigate],
  );

  // Agent tools, extensions and the Board ask the shell to open specific screens/files/commits.
  useEffect(() => {
    const listeners = OPEN_EXTENSION_EVENTS.map(([eventName, app]) => {
      const handler = () => launchApp(app);
      window.addEventListener(eventName, handler);
      return [eventName, handler] as const;
    });
    const onGoScreen = (event: Event) => {
      const target = String((event as CustomEvent<string>).detail ?? '');
      if (target === 'extensions' || workspaceNav.some(({ id }) => id === target)) {
        navigateScreen(target as NavId);
      }
    };
    const onOpenSettings = (event: Event) => {
      const detail = (event as CustomEvent<{ section?: SectionId; extensionId?: string }>).detail;
      if (detail?.extensionId) requestOpenExtension(detail.extensionId);
      openSettings(detail?.section);
    };
    const onGotoFile = (event: Event) => {
      const { path, line } = (event as CustomEvent<{ path: string; line?: number }>).detail;
      openFile(path, line);
    };
    const onGotoCommit = (event: Event) => {
      jumpToCommit((event as CustomEvent<{ oid: string }>).detail.oid);
    };
    window.addEventListener('pigry:go-screen', onGoScreen);
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
    window.addEventListener('pigry:goto-file', onGotoFile);
    window.addEventListener('pigry:goto-commit', onGotoCommit);
    return () => {
      listeners.forEach(([eventName, handler]) => window.removeEventListener(eventName, handler));
      window.removeEventListener('pigry:go-screen', onGoScreen);
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
      window.removeEventListener('pigry:goto-file', onGotoFile);
      window.removeEventListener('pigry:goto-commit', onGotoCommit);
    };
  }, [launchApp, navigateScreen, openSettings, openFile, jumpToCommit]);

  useEffect(() => {
    if (!repository.state || readyReported.current) return;
    readyReported.current = true;
    const observer = new MutationObserver(() => {
      if (document.querySelector('.home__card, .home__apps')) {
        observer.disconnect();
        void reportValidationReady().catch(() => {});
      }
    });
    if (document.querySelector('.home__card, .home__apps')) void reportValidationReady().catch(() => {});
    else observer.observe(document.getElementById('root')!, { subtree: true, childList: true });
    return () => observer.disconnect();
  }, [repository.state]);

  // Browser-style tab shortcuts + VS Code-style palette/editor/terminal shortcuts.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const cmd = event.ctrlKey || event.metaKey;
      if (!cmd) return;
      const key = event.key.toLowerCase();
      if (event.key === 'Tab') {
        event.preventDefault();
        cycleTab(event.shiftKey ? -1 : 1);
      } else if (key === 't' && !event.shiftKey) {
        event.preventDefault();
        newTab();
      } else if (key === 'w' && !event.shiftKey) {
        event.preventDefault();
        closeActiveTab();
      } else if (!event.shiftKey && /^[1-9]$/.test(event.key)) {
        event.preventDefault();
        selectTabAt(Number(event.key) - 1);
      } else if (key === 'b') {
        event.preventDefault();
        window.dispatchEvent(new CustomEvent('pigry:toggle-sidebar'));
      } else if (event.code === 'Backquote') {
        event.preventDefault();
        if (event.shiftKey) window.dispatchEvent(new CustomEvent('pigry:terminal-new'));
        else toggleTerminal();
      } else if (key === 'k') {
        event.preventDefault();
        openPalette('quick');
      } else if (key === 'p' && event.shiftKey) {
        event.preventDefault();
        openPalette('commands');
      } else if (key === 'p') {
        event.preventDefault();
        openPalette('files');
      } else if (event.key === ',') {
        event.preventDefault();
        setSettingsOpen(true);
      } else if (key === '/') {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
      } else if (key === 'g' && !event.shiftKey) {
        event.preventDefault();
        openPalette('quick', ':');
      } else if (event.shiftKey && key === 'f') {
        event.preventDefault();
        setPaletteOpen(false);
        whenEditorReady(() => window.dispatchEvent(new CustomEvent('pigry:focus-file-search')));
      } else if (event.shiftKey && key === 'o') {
        event.preventDefault();
        openPalette('quick', '@');
      } else if (event.shiftKey && key === 't') {
        event.preventDefault();
        openPalette('quick', '#');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cycleTab, newTab, closeActiveTab, selectTabAt, toggleTerminal, openPalette, whenEditorReady]);

  useEffect(() => {
    if ((paletteMode !== 'files' && paletteMode !== 'quick') || !paletteOpen) return;
    let cancelled = false;
    getFileTree()
      .then((tree) => {
        if (!cancelled) setPaletteFiles({ id: filesRequestId, files: tree.entries });
      })
      .catch(() => {
        if (!cancelled) setPaletteFiles({ id: filesRequestId, files: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [paletteOpen, paletteMode, filesRequestId]);

  // A tab that comes back from the background re-measures (editors, virtual lists).
  const activeAppId = activeApp?.id ?? null;
  useEffect(() => {
    if (activeAppId === null) return;
    const frame = window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return () => window.cancelAnimationFrame(frame);
  }, [activeAppId]);

  useEffect(() => {
    document.title = active ? `${titleOf(active)} — pigry` : 'pigry';
  }, [active, titleOf]);

  const dockVisible = dock.open && repoOpen;
  const chatFile =
    activeApp?.app === 'editor' && activeEditorPath
      ? fileNameOf(activeEditorPath)
      : (repository.repository?.name ?? 'pigry');

  const activeScreen: NavId | null = activeApp ? navForApp(activeApp.app, activeApp.section) : null;
  const activeTeam =
    activeScreen && activeScreen !== 'app-settings' && activeScreen !== 'extensions'
      ? teamForScreen(activeScreen)
      : undefined;

  const openWorkspacePicker = useCallback(
    (mode: 'local' | 'server') => {
      setHomeWorkspace(mode);
      setPickingWorkspace(true);
      if (activeApp?.app !== 'editor' && activeApp?.app !== 'github') {
        goHome();
      }
    },
    [activeApp?.app, goHome],
  );

  const commands = useMemo(
    () =>
      buildCommands({
        navigate: navigateScreen,
        activeScreen,
        repository: repository as RepositoryContextValue,
        openSettings: () => setSettingsOpen(true),
        openShortcuts: () => setShortcutsOpen(true),
        connectSsh: () => openWorkspacePicker('server'),
        tabs: { newTab, closeTab: closeActiveTab, detachTab: detachActiveTab },
      }),
    [navigateScreen, activeScreen, repository, openWorkspacePicker, newTab, closeActiveTab, detachActiveTab],
  );

  // ---- Rendering -------------------------------------------------------------
  const renderTab = (tab: Tab) => {
    const isActive = tab.id === session.activeId;
    if (tab.kind === 'newtab') {
      if (!isActive) return null;
      return (
        <section key={tab.id} className="tab-pane" aria-label="New tab">
          <HomeScreen
            onBackToWorkspace={appTabs.length > 0 ? backToWorkspace : undefined}
            onOpenApp={(app) => launchApp(app, undefined, tab.id)}
            openApps={appTabs.map((item) => item.app)}
          />
        </section>
      );
    }
    if (!session.mounted.includes(tab.id)) return null;

    if (tab.app === 'editor' || tab.app === 'github') {
      const workspaceTab = tab as AppTab & { app: 'editor' | 'github' };
      const seedPayload =
        seedPayloads[tab.id] ??
        (tab.repoPath && repository.state?.activePath === tab.repoPath ? repository.state : null);
      return (
        <section
          key={tab.id}
          className={`tab-pane${isActive ? '' : ' tab-pane--hidden'}`}
          aria-hidden={!isActive}
        >
          <RepositoryProvider
            tabScope={{
              active: isActive,
              repoPath: tab.repoPath ?? null,
              seedPayload,
              notify,
              onRepoChange: (path, payload) => {
                if (payload) {
                  setSeedPayloads((current) =>
                    current[tab.id] === payload ? current : { ...current, [tab.id]: payload },
                  );
                  if (isActive || path !== null) syncState(payload);
                }
                assignTabRepo(tab.id, path);
                if (path !== null) setPickingWorkspace(false);
              },
            }}
          >
            <TabWorkspacePane
              tab={workspaceTab}
              isActive={isActive}
              pickingWorkspace={pickingWorkspace}
              homeWorkspace={homeWorkspace}
              onWorkspaceTypeChange={setHomeWorkspace}
              onFinishWorkspacePick={() => {
                markWorkspaceReady(tab.id);
                setPickingWorkspace(false);
              }}
              onCancelWorkspacePick={() => setPickingWorkspace(false)}
              onNavigateScreen={navigateScreen}
              jumpToCommit={jumpToCommit}
              handleOpenFilePalette={handleOpenFilePalette}
              terminalOpen={terminalOpen}
              toggleTerminal={toggleTerminal}
              editorStatus={editorStatus}
              setEditorStatus={setEditorStatus}
              unsavedCount={unsavedByTab[tab.id] ?? 0}
              onEditorReady={() =>
                setReadyEditors((current) =>
                  current[tab.id] ? current : { ...current, [tab.id]: true },
                )
              }
              onActiveFileChange={(path) =>
                setEditorPaths((current) =>
                  current[tab.id] === path ? current : { ...current, [tab.id]: path },
                )
              }
              onChatContextChange={setEditorContext}
              onOpenAiChat={dock.show}
              onUnsavedChange={(count) =>
                setUnsavedByTab((current) =>
                  current[tab.id] === count ? current : { ...current, [tab.id]: count },
                )
              }
              onSectionChange={(section) => changeSection(tab.id, section)}
              onOpenGithubScreenApart={(section) => openGithubScreenApart(section, tab.repoPath)}
              focusCommit={focusCommit}
              graphNonce={graphNonce}
              onStartRebase={setRebaseBase}
              onOpenRepoSettings={() => setSettingsOpen(true)}
            />
          </RepositoryProvider>
        </section>
      );
    }

    const extensionRenderer = tab.app !== 'settings' ? EXTENSION_SCREENS[tab.app] : undefined;
    return (
      <section
        key={tab.id}
        className={`tab-pane${isActive ? '' : ' tab-pane--hidden'}`}
        aria-hidden={!isActive}
      >
        {tab.app === 'settings' && (
          <ErrorBoundary key={`settings:${tab.id}:${settingsSection ?? 'default'}`}>
            <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
              <AppSettingsScreen
                appUpdate={appUpdate}
                initialSection={settingsSection ?? undefined}
                onBack={() => closeTab(tab.id)}
              />
            </Suspense>
          </ErrorBoundary>
        )}
        {extensionRenderer && (
          <ErrorBoundary key={`ext:${tab.app}:${repository.repository?.localPath ?? ''}`}>
            <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
              {extensionRenderer()}
            </Suspense>
          </ErrorBoundary>
        )}
      </section>
    );
  };

  return (
    <div className="app-shell">
      <TabStrip
        tabs={session.tabs}
        activeId={session.activeId}
        titleOf={titleOf}
        onActivate={activate}
        onClose={closeTab}
        onCloseOthers={onCloseOthers}
        onCloseTabsToTheRight={onCloseTabsToTheRight}
        onReorder={reorder}
        onDetach={(id, at) => void detachTab(id, at)}
        onNewTab={newTab}
        aiOpen={dock.open}
        onToggleAi={dock.toggle}
        onOpenPalette={() => openPalette('quick')}
        onOpenSettings={openSettings}
      />
      <GitMissingBanner />
      <ErrorBoundary>
        <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
          {activeApp?.app !== 'editor' && activeApp?.app !== 'github' && (
            <ErrorBanner screen={activeScreen} onNavigate={navigateScreen} />
          )}
          <div className="app-shell__body">
            <div className="app-shell__tabs">{session.tabs.map(renderTab)}</div>
            {dockVisible && <ResizeHandle orientation="v" label="Resize AI chat" onDelta={dock.resize} />}
            {dockVisible && (
              <AiDock
                width={dock.width}
                expanded={dock.expanded}
                onToggleExpanded={dock.toggleExpanded}
                onResize={dock.resize}
                onClose={dock.close}
                fileName={chatFile}
                defaultTeam={activeTeam}
                context={editorContext}
                onOpenFile={openFile}
              />
            )}
          </div>
          {paletteOpen && (
            <CommandPalette
              mode={paletteMode}
              commands={commands}
              files={paletteFiles && paletteFiles.id === filesRequestId ? paletteFiles.files : []}
              filesLoading={
                paletteFiles?.id !== filesRequestId &&
                (paletteMode === 'files' || paletteMode === 'quick')
              }
              onOpenFile={openFile}
              onSwitchToFiles={() => openPalette('files')}
              onSwitchToCommands={() => setPaletteMode('commands')}
              recentlyOpened={recentlyOpened}
              activeEditorPath={activeEditorPath}
              readFile={readFileForPalette}
              onSearchText={(searchQuery) => {
                setPaletteOpen(false);
                whenEditorReady(() =>
                  window.dispatchEvent(new CustomEvent('pigry:focus-file-search', { detail: { query: searchQuery } })),
                );
              }}
              initialQuery={paletteSeed}
              onClose={() => setPaletteOpen(false)}
            />
          )}
          {settingsOpen && <SettingsModal onClose={() => setSettingsOpen(false)} notify={notify} />}
          {shortcutsOpen && <ShortcutSheet onClose={() => setShortcutsOpen(false)} />}
          {helpOpen && repoOpen && activeScreen && activeScreen !== 'app-settings' && (
            <HelpDialog key={activeScreen} screen={activeScreen as GuideNavId} onClose={() => setHelpOpen(false)} />
          )}
          {rebaseBase && <RebaseModal baseOid={rebaseBase} onClose={() => setRebaseBase(null)} />}
          <ToastContainer toasts={repository.toasts} />
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}

export function AppShell() {
  return (
    <RepositoryProvider>
      <AppShellInner />
    </RepositoryProvider>
  );
}
