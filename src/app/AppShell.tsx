import { Fragment, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Undo2 } from 'lucide-react';
import { useAppUpdate } from '../hooks/useAppUpdate';
import { OPEN_SETTINGS_EVENT } from '../lib/builtinExtensions';
import { ensureUserWorkspace, workspaceTypeFor } from '../lib/userProfile';
import type { StartChatRequest } from '../screens/home/StartChatComposer';
import type { WorkspaceType } from '../screens/home/WorkspacePicker';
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
import { getFileTree, gitCliStatus, isTauri, openInBrowser, openRepository, pickRepository, readWorktreeFile, reportValidationReady } from '../lib/tauriClient';
import { ResizeHandle } from './ResizeHandle';
import { ErrorBoundary } from './ErrorBoundary';
import { GithubApp } from './github/GithubApp';
import { AiDock } from './tabs/AiDock';
import { CanvasPublishProvider, CanvasTabProvider } from './tabs/chatCanvas';
import { TabStrip } from './tabs/TabStrip';
import { defaultSection, isWorkspaceApp, navForApp, type AppId, type ExtensionAppId } from './tabs/applications';
import { isAppTab, pageWorkspace, tabTitle, WORKSPACE_COMPUTER, WORKSPACE_PICKER, type AppTab, type Tab } from './tabs/tabSession';
import { useAiDock } from './tabs/useAiDock';
import { useTabDrag } from './tabs/useTabDrag';
import { useTabSession } from './tabs/useTabSession';
import type { CanvasSelection, EditorPrompt } from '../screens/explorer/AiAgentPanel';
import { AiAgentPanel } from '../screens/explorer/AiAgentPanel';
import type { EditorChatContext } from '../screens/explorer/ExplorerScreen';
import { useRepository, RepositoryProvider, type RepositoryContextValue } from '../hooks/useRepository';
import { browserPrune } from '../lib/browserWebview';
import { BrowserNoticeBar, type BrowserNotice } from '../extensions/browser/BrowserNotice';
import { browserBridge } from '../extensions/browser/agentBridge';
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
const PdfScreen = lazy(() => import('../extensions/pdf/PdfScreen').then((module) => ({ default: module.PdfScreen })));
const NotesScreen = lazy(() => import('../extensions/notes/NotesScreen').then((module) => ({ default: module.NotesScreen })));
const NovelScreen = lazy(() => import('../extensions/novel/NovelScreen').then((module) => ({ default: module.NovelScreen })));
const ApiScreen = lazy(() => import('../extensions/api/ApiScreen').then((module) => ({ default: module.ApiScreen })));
const BoardScreen = lazy(() => import('../extensions/board/BoardScreen').then((module) => ({ default: module.BoardScreen })));
const E2eScreen = lazy(() => import('../extensions/e2e/E2eScreen').then((module) => ({ default: module.E2eScreen })));
const ReportsScreen = lazy(() => import('../extensions/reports/ReportsScreen').then((module) => ({ default: module.ReportsScreen })));
const BrowserScreen = lazy(() => import('../extensions/browser/BrowserScreen').then((module) => ({ default: module.BrowserScreen })));

/** The applications an extension contributes — the only screens that run without a repository
 * (the Browser among them: it needs its tab, and the shell draws it itself below). */
const EXTENSION_SCREENS: Record<Exclude<ExtensionAppId, 'browser'> | 'extensions', () => ReactElement> = {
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
  pdf: () => <PdfScreen />,
  notes: () => <NotesScreen />,
  novel: () => <NovelScreen />,
  api: () => <ApiScreen />,
  board: () => <BoardScreen />,
  e2e: () => <E2eScreen />,
  reports: () => <ReportsScreen />,
  extensions: () => <ExtensionsScreen />,
};

/** The applications an extension contributes — the only screens that run without a repository. */
const isExtensionApp = (app: AppId | undefined): boolean =>
  app !== undefined && app !== 'editor' && app !== 'github' && app !== 'settings' && app !== 'extensions' && app !== 'copilot';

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
  ['pigry:open-pdf', 'pdf'],
  ['pigry:open-notes', 'notes'],
  ['pigry:open-novel', 'novel'],
  ['pigry:open-api', 'api'],
  ['pigry:open-board', 'board'],
  ['pigry:open-e2e', 'e2e'],
  ['pigry:open-browser', 'browser'],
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

/** Whether the webviews the Browser left behind before this page of the application was swept. */
let swept = false;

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

/** Stands in for the tab when the SSH command asks for the picker from outside Editor and Github. */
const ANY_TAB = Symbol('any tab');

interface TabWorkspacePaneProps {
  tab: AppTab;
  /** The body of any application other than Editor and Github, once the tab has its repository. */
  renderApp?: () => ReactNode;
  isActive: boolean;
  /** This tab asked for the repository picker (its status bar or the SSH command). */
  pickingWorkspace: boolean;
  homeWorkspace: WorkspaceType;
  onWorkspaceTypeChange: (type: WorkspaceType) => void;
  /** Opens the repository picker for this tab, on its Local or Server side. */
  onPickWorkspace: (mode: WorkspaceType) => void;
  onFinishWorkspacePick: () => void;
  onCancelWorkspacePick: () => void;
  onNavigateScreen: (screen: NavId) => void;
  // Editor props
  jumpToCommit: (oid: string) => void;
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
  /** The file tree's "Open in New Tab" on a folder, given by its place on disk. */
  onOpenFolderInNewTab: (folder: string) => void;
  /** Github for this tab's repository, from its mark in the Editor: a tab of its own on it. */
  onOpenGithub: () => void;
  /** "Open Settings" when the Search view found nothing. */
  onOpenSettings?: () => void;
  // Github props
  onSectionChange: (section: NavId) => void;
  onOpenGithubScreenApart: (section: NavId) => void;
  focusCommit: string | null;
  graphNonce: number;
  onStartRebase: (oid: string) => void;
  onOpenRepoSettings: () => void;
}

/** The Copilot application's page: the chat at full width, on this tab's repository. */
function CopilotPage({
  onCollapse,
  onOpenFile,
  onStartProject,
  prompt,
  onPromptSent,
}: {
  onCollapse: () => void;
  onOpenFile: (path: string, line?: number) => void;
  onStartProject: EditorChatContext['onStartProject'];
  prompt: EditorPrompt | null;
  onPromptSent: (id: number) => void;
}) {
  const { repository } = useRepository();
  return (
    <div className="copilot-page">
      <AiAgentPanel
        fileName={repository?.name ?? 'pigry'}
        width={0}
        onCollapse={onCollapse}
        selection={null}
        defaultTeam={teamForScreen('ai-agent')}
        onOpenFile={onOpenFile}
        historySelection={null}
        onStartProject={onStartProject}
        editorPrompt={prompt}
        onEditorPromptSent={onPromptSent}
      />
    </div>
  );
}

/** The workspace picker as a dialog: "Switch repository" over a tab that already holds a
 * repository, or the new-tab page's own for "Connect to a server…". It is the picker of the
 * provider around it, portalled past the app, which steps back until it closes. */
function RepoSwitchDialog({
  app,
  title = 'Switch repository',
  tabId,
  workspaceType,
  onWorkspaceTypeChange,
  onWorkspaceReady,
  onClose,
}: {
  /** The application hosting the picker; none over the new-tab page. */
  app?: AppId;
  title?: string;
  tabId: string;
  workspaceType: WorkspaceType;
  onWorkspaceTypeChange: (type: WorkspaceType) => void;
  /** With the folder chosen — `ssh://…` for one on a server. */
  onWorkspaceReady: (workspace: string) => void;
  onClose: () => void;
}) {
  useEffect(() => {
    // The dialog is portalled past the app, so the app steps back — no clicks, focus
    // or screen-reader access — until the dialog closes.
    const root = document.getElementById('root');
    if (root) root.inert = true;
    // Escape closes it, except inside the SSH terminal, where vim and friends need the key.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest('.xterm, .home__ssh-terminal')) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      if (root) root.inert = false;
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);

  return createPortal(
    // A press on the dimmed area outside the card closes the dialog.
    <div
      className="repo-dialog"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <ErrorBoundary key={`switcher:${tabId}`}>
        <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
          <WorkspacePicker
            app={app}
            title={title}
            workspaceType={workspaceType}
            onWorkspaceTypeChange={onWorkspaceTypeChange}
            onWorkspaceReady={onWorkspaceReady}
            onClose={onClose}
          />
        </Suspense>
      </ErrorBoundary>
    </div>,
    document.body,
  );
}

/** Body of one workspace tab (Editor, Github, Copilot or an extension), running inside its
 * own RepositoryProvider so two tabs can keep two completely different repositories open
 * side by side. Until the tab has one, it shows "Open your workspace". */
function TabWorkspacePane({
  tab,
  renderApp,
  isActive,
  pickingWorkspace,
  homeWorkspace,
  onWorkspaceTypeChange,
  onPickWorkspace,
  onFinishWorkspacePick,
  onCancelWorkspacePick,
  onNavigateScreen,
  jumpToCommit,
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
  onOpenFolderInNewTab,
  onOpenGithub,
  onOpenSettings,
  onSectionChange,
  onOpenGithubScreenApart,
  focusCommit,
  graphNonce,
  onStartRebase,
  onOpenRepoSettings,
}: TabWorkspacePaneProps) {
  const tabRepo = useRepository();
  const hasRepo = Boolean(tab.repoPath) && tabRepo.repository !== null;
  // A tab that already holds a repository keeps it mounted under the picker dialog,
  // so closing the dialog returns to the editor exactly as it was (open files, terminal, scroll).
  const switching = pickingWorkspace && hasRepo && !tab.needsWorkspace;
  const showPicker = !tab.repoPath || Boolean(tab.needsWorkspace) || (pickingWorkspace && !hasRepo);
  const screen: NavId = navForApp(tab.app, tab.section);

  // This is the picker only while the tab has no repository of its own yet.
  if (showPicker) {
    return (
      <ErrorBoundary key={`picker:${tab.app}:${tab.id}`}>
        <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
          <WorkspacePicker
            app={tab.app}
            workspaceType={homeWorkspace}
            onWorkspaceTypeChange={onWorkspaceTypeChange}
            onWorkspaceReady={onFinishWorkspacePick}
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
                terminalOpen={terminalOpen}
                onToggleTerminal={toggleTerminal}
                onEditorStatus={isActive ? setEditorStatus : undefined}
                active={isActive}
                onReady={onEditorReady}
                onActiveFileChange={onActiveFileChange}
                onChatContextChange={onChatContextChange}
                onOpenAiChat={onOpenAiChat}
                onUnsavedChange={onUnsavedChange}
                onOpenFolderInNewTab={onOpenFolderInNewTab}
                onOpenGithub={onOpenGithub}
                onOpenSettings={onOpenSettings}
              />
            </Suspense>
          </ErrorBoundary>
        ) : tab.app === 'github' ? (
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
        ) : (
          <ErrorBoundary key={`${tab.app}:${tab.id}:${boundaryKey}`}>
            <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
              {renderApp?.()}
            </Suspense>
          </ErrorBoundary>
        )}
      </div>
      <StatusBar
        editorStatus={tab.app === 'editor' && isActive ? editorStatus : null}
        terminalOpen={terminalOpen}
        onToggleTerminal={toggleTerminal}
        onSwitchRepository={() => {
          if (unsavedCount > 0) {
            tabRepo.notify('Save or close unsaved files before switching repositories.', 'error');
            return;
          }
          onPickWorkspace(workspaceTypeFor(tabRepo.state?.activePath, Boolean(tabRepo.state?.sshWorkspace)));
        }}
        onDisconnectSsh={() => {
          if (unsavedCount > 0) {
            tabRepo.notify('Save or close unsaved files before disconnecting.', 'error');
            return;
          }
          void tabRepo.closeRepository();
        }}
      />
      {switching && (
        <RepoSwitchDialog
          app={tab.app}
          tabId={tab.id}
          workspaceType={homeWorkspace}
          onWorkspaceTypeChange={onWorkspaceTypeChange}
          onWorkspaceReady={onFinishWorkspacePick}
          onClose={onCancelWorkspacePick}
        />
      )}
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
  const [homeWorkspace, setHomeWorkspace] = useState<WorkspaceType>('local');
  // The new-tab page whose "Connect to a server…" dialog is open.
  const [serverPickFor, setServerPickFor] = useState<string | null>(null);
  // The tab whose repository picker is open, so it stays with that tab when another one
  // comes to the front — or ANY_TAB, when the SSH command asked from elsewhere.
  const [pickingWorkspaceFor, setPickingWorkspaceFor] = useState<typeof ANY_TAB | string | null>(null);
  const cancelWorkspacePick = useCallback(() => setPickingWorkspaceFor(null), []);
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
  // Text sent from the new-tab page's chat box: the Copilot application sends
  // it once it is open, then hands the id back so a remount cannot send it twice.
  const [startPrompt, setStartPrompt] = useState<EditorPrompt | null>(null);
  // What the canvas applications (Design, Diagram, Board) have selected, kept
  // per tab — the dock attaches the selection of the tab in front.
  const [canvasByTab, setCanvasByTab] = useState<Record<string, CanvasSelection | null>>({});
  const publishCanvas = useCallback((tabId: string, selection: CanvasSelection | null) => {
    setCanvasByTab((current) => (current[tabId] === selection ? current : { ...current, [tabId]: selection }));
  }, []);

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
  } = useTabSession(activePath, {
    mayCloseEditors,
    onDetachError,
    launch: repository.launch,
    // A repository the page's dialog opens is the page's choice: the window does not start on it.
    pagePickFor: serverPickFor,
  });
  // What a reload of the application's own page left behind — the webviews of the Browser tabs
  // there were before, which nobody closes or moves — is swept once here, before any Browser tab
  // is mounted: its screen loads apart, and makes its webview after.
  useLayoutEffect(() => {
    // Once for every page of the application (a development build mounts twice over).
    if (swept) return;
    swept = true;
    void browserPrune([]).catch(() => undefined);
  }, []);
  // What the Browser has to say is said once, for the window — under its strip — whichever tab
  // is in front: a page behind asks for a file as well as one in front.
  const [browserNotice, setBrowserNotice] = useState<BrowserNotice | null>(null);
  const tellBrowser = useCallback((text: string, action?: BrowserNotice['action']) => {
    setBrowserNotice((last) => ({ id: (last?.id ?? 0) + 1, text, action }));
  }, []);
  const dismissBrowserNotice = useCallback(() => setBrowserNotice(null), []);
  // What the agent's Browser tool needs of this window (agentBridge.ts): which Browser tabs there
  // are, and how one is opened, shown and closed — the shell owns them.
  const browserTabs = useMemo(() => appTabs.filter((tab) => tab.app === 'browser'), [appTabs]);
  useEffect(
    () =>
      browserBridge.registerSource({
        tabs: () => browserTabs.map((tab) => ({ tab: tab.id, url: tab.page?.url ?? '', title: tab.page?.title ?? '', inFront: tab.id === session.activeId })),
        beside: () => session.activeId ?? '',
        count: () => session.tabs.length,
        open: openBrowserPage,
        activate,
        close: closeTab,
        tell: tellBrowser,
      }),
    [browserTabs, session.activeId, session.tabs.length, openBrowserPage, activate, closeTab, tellBrowser],
  );
  // A tab dragged out of its strip is followed from window to window until it is let go. The strip
  // and its row of tabs are measured while a dragged tab hovers over this window.
  const tabStripRef = useRef<HTMLElement | null>(null);
  const tabTrackRef = useRef<HTMLDivElement | null>(null);
  const tabDrag = useTabDrag({
    strip: tabStripRef,
    track: tabTrackRef,
    canLeave: canReleaseTab,
    letGo: letTabGo,
    take: takeTab,
    keep: reorder,
    notify,
  });

  useEffect(() => {
    unsavedByTabRef.current = unsavedByTab;
  }, [unsavedByTab]);

  // The new-tab page whose repository is being opened for the application it is opening.
  const [launchingFrom, setLaunchingFrom] = useState<string | null>(null);
  const launching = useRef(false);

  /** Opens an application from the new-tab page `from`, in the repository chosen there: the user's
   * own workspace, created when it is missing, until another one is picked — `WORKSPACE_COMPUTER`
   * chooses the computer account's, created the same way. `WORKSPACE_PICKER` starts the
   * application on "Open your workspace" instead, at its Local side, to choose the repository
   * inside it. A folder on a server — connected from the page's dialog — is not opened again: the
   * application starts from the workspace still open in the window.
   * The repository is opened like one picked there — the backend keeps it as the active one — and a
   * repository that cannot be opened leaves the choice to the application's picker. */
  const launchFromPage = useCallback(
    async (app: AppId, from: string, choice: string | undefined) => {
      let repoPath: string | undefined;
      if (isWorkspaceApp(app) && choice !== WORKSPACE_PICKER) {
        // The browser preview has no backend to create or open a workspace: its applications show the demo workspace.
        if (!isTauri()) repoPath = repository.state?.activePath ?? undefined;
        else if (choice?.startsWith('ssh://')) {
          // A folder on a server is open only while it is still the window's workspace, from the
          // dialog that connected to it: the application starts from that state. Once another
          // repository has taken its place, it opens on "Open your workspace" at its Server side.
          if (repository.state?.activePath === choice) repoPath = choice;
          else {
            notify('That server workspace is no longer connected. Connect to it again.', 'error');
            setHomeWorkspace('server');
          }
        } else {
          // One at a time: a second click while the repository opens opens nothing.
          if (launching.current) return;
          launching.current = true;
          setLaunchingFrom(from);
          try {
            let folder: string;
            if (choice === WORKSPACE_COMPUTER) folder = await ensureUserWorkspace('computer');
            else if (choice === undefined) folder = await ensureUserWorkspace();
            else folder = choice;
            await openRepository(folder);
            repoPath = folder;
          } catch (failure) {
            notify(failure instanceof Error ? failure.message : String(failure), 'error');
            // The application's picker offers the workspace that failed, to try again from there.
            if (choice === undefined) setHomeWorkspace('user');
          } finally {
            launching.current = false;
            setLaunchingFrom(null);
          }
        }
      }
      // "Open your workspace" starts the application on the Local side of its picker.
      if (choice === WORKSPACE_PICKER) setHomeWorkspace('local');
      launchApp(app, undefined, from, repoPath);
    },
    [launchApp, notify, repository.state?.activePath],
  );

  /** "Connect to a server…" of a new-tab page: the workspace picker comes up as a dialog over the
   * page, at its Server side. The folder chosen there — on the server, or elsewhere in the picker —
   * becomes the page's choice, and the page stays to choose the application that opens in it. */
  const connectServerFrom = useCallback((from: string) => {
    setHomeWorkspace('server');
    setServerPickFor(from);
  }, []);
  const closeServerPick = useCallback(() => setServerPickFor(null), []);

  // `pigry --<application>` without a folder: the application opens from the new-tab page like one
  // clicked there — in the user's own workspace, or, when the folder given could not be opened, on
  // "Open your workspace". A folder that did open is the tab session's (see `useTabSession`).
  // It is for the new-tab page a window starts on. A window that starts on the tabs it kept shows
  // them, and the application is not kept in wait: it would open over the first new-tab page to
  // come in front after all, a new tab or the one that takes over when the last tab closes.
  const launchSettled = useRef(false);
  useEffect(() => {
    const intent = repository.launch;
    if (intent === null || intent.app === null || intent.folder !== null || launchSettled.current) return;
    if (active?.kind !== 'newtab') {
      launchSettled.current = true;
      return;
    }
    launchSettled.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- once, for the launch the command line asked for
    void launchFromPage(intent.app, active.id, intent.failed ? WORKSPACE_PICKER : undefined);
  }, [active, repository.launch, launchFromPage]);

  /** "Choose folder…" of a new-tab page's repository select: the applications of that page open in
   * the folder picked. */
  const choosePageFolder = useCallback(
    async (from: string) => {
      try {
        const picked = await pickRepository();
        if (picked?.activePath) choosePageWorkspace(from, picked.activePath);
      } catch (failure) {
        notify(failure instanceof Error ? failure.message : String(failure), 'error');
      }
    },
    [choosePageWorkspace, notify],
  );

  /** The new-tab page's chat box: Copilot opens in that page's place, in the page's repository, and sends the text. */
  const startChat = useCallback(
    (request: StartChatRequest, from: string, choice: string | undefined) => {
      // Nothing while another application of a new-tab page is still opening its repository.
      const prompt = request.text.trim();
      if (!prompt || launching.current) return;
      setStartPrompt((previous) => ({
        id: (previous?.id ?? 0) + 1,
        text: prompt,
        selection: null,
        mode: request.mode,
        images: request.images,
      }));
      void launchFromPage('copilot', from, choice);
    },
    [launchFromPage],
  );
  const startPromptSent = useCallback((id: number) => {
    setStartPrompt((current) => (current?.id === id ? null : current));
  }, []);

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

  const openSettings = useCallback(
    (section?: SectionId) => {
      setSettingsSection(section ?? null);
      launchApp('settings');
    },
    [launchApp],
  );

  /** A screen id from the palette or an agent: the tab that already shows its
   * application, otherwise a new one. */
  const navigateScreen = useCallback(
    (screen: NavId) => {
      navigate(screen);
    },
    [navigate],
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

  /** A shortcut of the application pressed inside a page of the Browser: the webviews of its
   * pages have a keyboard of their own, so the window does not see the key itself. */
  const browserShortcut = useCallback(
    (name: string) => {
      if (name === 'ctrl+k') openPalette('quick');
      else if (name === 'ctrl+tab') cycleTab(1);
      else if (name === 'ctrl+shift+tab') cycleTab(-1);
      else if (/^ctrl+[1-9]$/.test(name)) selectTabAt(Number(name.slice(5)) - 1);
    },
    [openPalette, cycleTab, selectTabAt],
  );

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

  // Extension applications work without a repository, so their chat does too.
  const extensionInFront = isExtensionApp(activeApp?.app);
  // The Copilot application is the chat itself at full width — no second copy at the side.
  const copilotInFront = activeApp?.app === 'copilot';
  const dockVisible = dock.open && !copilotInFront && (repoOpen || extensionInFront);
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
    (mode: WorkspaceType) => {
      setHomeWorkspace(mode);
      // From a workspace tab the picker belongs to that tab and switches its repository;
      // from anywhere else (Settings, the Extension Store) it waits for a workspace tab.
      const activeAppKind = activeApp?.app;
      const holdsWorkspace = activeAppKind !== undefined && isWorkspaceApp(activeAppKind);
      setPickingWorkspaceFor(holdsWorkspace ? activeAppId : ANY_TAB);
      if (!holdsWorkspace) goHome();
    },
    [activeAppId, activeApp?.app, goHome],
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
      const workspace = pageWorkspace(tab);
      return (
        <Fragment key={tab.id}>
          <section className="tab-pane" aria-label="New tab">
            <HomeScreen
              onBackToWorkspace={appTabs.length > 0 ? backToWorkspace : undefined}
              onOpenApp={(app) => void launchFromPage(app, tab.id, workspace)}
              openApps={appTabs.map((item) => item.app)}
              onStartChat={(request) => startChat(request, tab.id, workspace)}
              workspace={workspace}
              recent={repository.state?.recent}
              busy={launchingFrom === tab.id}
              onWorkspaceChange={(workspace) => choosePageWorkspace(tab.id, workspace)}
              onChooseFolder={() => void choosePageFolder(tab.id)}
              onConnectServer={() => connectServerFrom(tab.id)}
            />
          </section>
          {/* The page keeps its place under the dialog: closing it without a workspace changes nothing. */}
          {serverPickFor === tab.id && (
            <RepoSwitchDialog
              key={tab.id}
              title={homeWorkspace === 'server' ? 'Connect to a server' : 'Open your workspace'}
              tabId={tab.id}
              workspaceType={homeWorkspace}
              onWorkspaceTypeChange={setHomeWorkspace}
              onWorkspaceReady={(chosen) => {
                // The page keeps the repository for the application picked on it.
                choosePageWorkspace(tab.id, chosen);
                setServerPickFor(null);
              }}
              onClose={closeServerPick}
            />
          )}
        </Fragment>
      );
    }
    if (!session.mounted.includes(tab.id)) return null;

    if (isWorkspaceApp(tab.app)) {
      const workspaceTab = tab;
      const extensionRenderer = tab.app in EXTENSION_SCREENS ? EXTENSION_SCREENS[tab.app as keyof typeof EXTENSION_SCREENS] : undefined;
      // Copilot: the chat panel at the full width of its tab, its header button leaving the
      // page like the Back button of Settings. An extension: its own screen.
      const renderApp =
        tab.app === 'copilot'
          ? () => (
              <CopilotPage
                onCollapse={() => closeTab(tab.id)}
                onOpenFile={openFile}
                onStartProject={editorContext.onStartProject}
                prompt={startPrompt}
                onPromptSent={startPromptSent}
              />
            )
          : extensionRenderer
            ? () => (
                <CanvasPublishProvider value={publishCanvas}>
                  <CanvasTabProvider value={tab.id}>{extensionRenderer()}</CanvasTabProvider>
                </CanvasPublishProvider>
              )
            : undefined;
      const seedPayload =
        seedPayloads[tab.id] ??
        (tab.repoPath && repository.state?.activePath === tab.repoPath ? repository.state : null);
      return (
        <section
          key={tab.id}
          className={`tab-pane${isActive ? '' : ' tab-pane--hidden'}`}
          aria-hidden={!isActive}
          aria-label={tab.app === 'copilot' ? 'Copilot' : undefined}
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
                // Only a different folder ends the pick: this tab stays mounted under the
                // picker, so a refresh of the repository already open must not close it.
                if (path !== null && path !== tab.repoPath) setPickingWorkspaceFor(null);
              },
            }}
          >
            <TabWorkspacePane
              tab={workspaceTab}
              renderApp={renderApp}
              isActive={isActive}
              pickingWorkspace={pickingWorkspaceFor === tab.id || (pickingWorkspaceFor === ANY_TAB && isActive)}
              homeWorkspace={homeWorkspace}
              onWorkspaceTypeChange={setHomeWorkspace}
              onPickWorkspace={openWorkspacePicker}
              onFinishWorkspacePick={() => {
                markWorkspaceReady(tab.id);
                setPickingWorkspaceFor(null);
              }}
              onCancelWorkspacePick={cancelWorkspacePick}
              onNavigateScreen={navigateScreen}
              jumpToCommit={jumpToCommit}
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
              onOpenFolderInNewTab={newTabIn}
              onOpenGithub={() => {
                if (tab.repoPath) openGithubOf(tab.repoPath);
              }}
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
              onOpenSettings={() => openSettings()}
            />
          </RepositoryProvider>
        </section>
      );
    }

    // Settings, the Extension Store and the Browser: no repository of their own.
    const extensionRenderer = tab.app === 'extensions' ? EXTENSION_SCREENS.extensions : undefined;
    return (
      <section
        key={tab.id}
        className={`tab-pane${isActive ? '' : ' tab-pane--hidden'}`}
        aria-hidden={!isActive}
      >
        {tab.app === 'browser' && (
          <ErrorBoundary key={`browser:${tab.id}`}>
            <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
              <BrowserScreen
                tabId={tab.id}
                kept={tab.page}
                inFront={isActive}
                onClose={() => closeTab(tab.id)}
                onAppShortcut={browserShortcut}
                onOpenPage={(url, behind) => openBrowserPage(tab.id, url, behind)}
                canReopen={hasClosedPage}
                onReopen={reopenClosedPage}
                onKeepPage={(page) => keepTabPage(tab.id, page)}
                onTell={tellBrowser}
              />
            </Suspense>
          </ErrorBoundary>
        )}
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
              <CanvasPublishProvider value={publishCanvas}>
                <CanvasTabProvider value={tab.id}>
                  {extensionRenderer()}
                </CanvasTabProvider>
              </CanvasPublishProvider>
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
        aiAvailable={repoOpen || extensionInFront}
        aiPillHidden={copilotInFront}
        onToggleAi={dock.toggle}
        onOpenPalette={() => openPalette('quick')}
        onOpenSettings={openSettings}
        updateVersion={appUpdate.version}
        drag={tabDrag}
        stripRef={tabStripRef}
        trackRef={tabTrackRef}
      />
      <GitMissingBanner />
      <BrowserNoticeBar notice={browserNotice} onDismiss={dismissBrowserNotice} />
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
                canvasSelection={active ? canvasByTab[active.id] ?? null : null}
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
