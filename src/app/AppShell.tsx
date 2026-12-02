import { useAppUpdate } from '../hooks/useAppUpdate';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { TitleBar } from './TitleBar';
import { HelpDialog } from './HelpDialog';
import { OPEN_SETTINGS_EVENT } from '../lib/builtinExtensions';
import { requestOpenExtension } from '../lib/extensions';
import type { SectionId } from '../screens/settings/AppSettingsScreen';
import { NavSidebar } from './NavSidebar';
import { StatusBar, type EditorStatusInfo } from './StatusBar';
import { ToastContainer } from './Toast';
import { SettingsModal } from './settings/SettingsModal';
import { RebaseModal } from './rebase/RebaseModal';
import { ShortcutSheet } from './ShortcutSheet';
import { ChevronLeft, ChevronsRight, Undo2 } from 'lucide-react';
import { workspaceNav, type NavId } from './navigation';
import { buildCommands } from './commands';
import { CommandPalette, type PaletteMode } from './commandPalette/CommandPalette';
import { getFileTree, gitCliStatus, openInBrowser, readWorktreeFile, reportValidationReady } from '../lib/tauriClient';
import { AiAgentPanel } from '../screens/explorer/AiAgentPanel';
import { ResizeHandle } from './ResizeHandle';
import { teamForScreen } from '../lib/agentExtras';
import {
  useRepository,
  RepositoryProvider,
  type RepositoryContextValue,
} from '../hooks/useRepository';
const MergeConflictsScreen = lazy(() => import('../screens/merge-conflicts/MergeConflictsScreen').then((module) => ({ default: module.MergeConflictsScreen })));
const MergeBranchScreen = lazy(() => import('../screens/merge-branch/MergeBranchScreen').then((module) => ({ default: module.MergeBranchScreen })));
const CompareBranchScreen = lazy(() => import('../screens/compare-branch/CompareBranchScreen').then((module) => ({ default: module.CompareBranchScreen })));
const RebaseBranchScreen = lazy(() => import('../screens/rebase-branch/RebaseBranchScreen').then((module) => ({ default: module.RebaseBranchScreen })));
const PushCommitsScreen = lazy(() => import('../screens/push-commits/PushCommitsScreen').then((module) => ({ default: module.PushCommitsScreen })));
const PullCommitsScreen = lazy(() => import('../screens/pull-commits/PullCommitsScreen').then((module) => ({ default: module.PullCommitsScreen })));
const StashesScreen = lazy(() => import('../screens/stashes/StashesScreen').then((module) => ({ default: module.StashesScreen })));
const RevertCommitScreen = lazy(() => import('../screens/revert-commit/RevertCommitScreen').then((module) => ({ default: module.RevertCommitScreen })));
const CherryPickScreen = lazy(() => import('../screens/cherry-pick/CherryPickScreen').then((module) => ({ default: module.CherryPickScreen })));
const DuplicateCommitScreen = lazy(() => import('../screens/duplicate-commit/DuplicateCommitScreen').then((module) => ({ default: module.DuplicateCommitScreen })));
const ResetCommitScreen = lazy(() => import('../screens/reset-commit/ResetCommitScreen').then((module) => ({ default: module.ResetCommitScreen })));
const SquashCommitScreen = lazy(() => import('../screens/squash-commit/SquashCommitScreen').then((module) => ({ default: module.SquashCommitScreen })));
const EditCommitScreen = lazy(() => import('../screens/edit-commit/EditCommitScreen').then((module) => ({ default: module.EditCommitScreen })));
const BranchesScreen = lazy(() => import('../screens/branches/BranchesScreen').then((module) => ({ default: module.BranchesScreen })));
const WorkingChangesScreen = lazy(() => import('../screens/working-changes/WorkingChangesScreen').then((module) => ({ default: module.WorkingChangesScreen })));
const AppSettingsScreen = lazy(() => import('../screens/settings/AppSettingsScreen').then((module) => ({ default: module.AppSettingsScreen })));
const CommitGraphScreen = lazy(() => import('../screens/commit-graph/CommitGraphScreen').then((module) => ({ default: module.CommitGraphScreen })));
const E2eScreen = lazy(() => import('../extensions/e2e/E2eScreen').then((module) => ({ default: module.E2eScreen })));
const BoardScreen = lazy(() => import('../extensions/board/BoardScreen').then((module) => ({ default: module.BoardScreen })));
const DocsScreen = lazy(() => import('../extensions/docs/DocsScreen').then((module) => ({ default: module.DocsScreen })));
const SlidesScreen = lazy(() => import('../extensions/slides/SlidesScreen').then((module) => ({ default: module.SlidesScreen })));
const NotesScreen = lazy(() => import('../extensions/notes/NotesScreen').then((module) => ({ default: module.NotesScreen })));
const ApiScreen = lazy(() => import('../extensions/api/ApiScreen').then((module) => ({ default: module.ApiScreen })));
const SheetScreen = lazy(() => import('../extensions/sheet/SheetScreen').then((module) => ({ default: module.SheetScreen })));
const AudioScreen = lazy(() => import('../extensions/audioeditor/AudioScreen').then((module) => ({ default: module.AudioScreen })));
const MovieScreen = lazy(() => import('../extensions/movie/MovieScreen').then((module) => ({ default: module.MovieScreen })));
const VideoScreen = lazy(() => import('../extensions/videoeditor/VideoScreen').then((module) => ({ default: module.VideoScreen })));
const GameScreen = lazy(() => import('../extensions/gameengine/GameScreen').then((module) => ({ default: module.GameScreen })));
const Model3DScreen = lazy(() => import('../extensions/model3d/Model3DScreen').then((module) => ({ default: module.Model3DScreen })));
const DrawingScreen = lazy(() => import('../extensions/drawing/DrawingScreen').then((module) => ({ default: module.DrawingScreen })));
const DesignScreen = lazy(() => import('../extensions/design/DesignScreen').then((module) => ({ default: module.DesignScreen })));
const DiagramScreen = lazy(() => import('../extensions/diagram/DiagramScreen').then((module) => ({ default: module.DiagramScreen })));
const ExplorerScreen = lazy(() => import('../screens/explorer/ExplorerScreen').then((module) => ({ default: module.ExplorerScreen })));
const ProjectsScreen = lazy(() => import('../screens/projects/ProjectsScreen').then((module) => ({ default: module.ProjectsScreen })));
const PullRequestsScreen = lazy(() => import('../screens/pull-requests/PullRequestsScreen').then((module) => ({ default: module.PullRequestsScreen })));
const ExtensionsScreen = lazy(() => import('../screens/extensions/ExtensionsScreen').then((module) => ({ default: module.ExtensionsScreen })));
const ReportsScreen = lazy(() => import('../extensions/reports/ReportsScreen').then((module) => ({ default: module.ReportsScreen })));
const AiAgentScreen = lazy(() => import('../screens/ai-agent/AiAgentScreen').then((module) => ({ default: module.AiAgentScreen })));
const ReleasesScreen = lazy(() => import('../screens/releases/ReleasesScreen').then((module) => ({ default: module.ReleasesScreen })));
const IssuesScreen = lazy(() => import('../screens/issues/IssuesScreen').then((module) => ({ default: module.IssuesScreen })));
const ActionsScreen = lazy(() => import('../screens/actions/ActionsScreen').then((module) => ({ default: module.ActionsScreen })));
const InsightsScreen = lazy(() => import('../screens/insights/InsightsScreen').then((module) => ({ default: module.InsightsScreen })));
const WikiScreen = lazy(() => import('../screens/wiki/WikiScreen').then((module) => ({ default: module.WikiScreen })));
const SecurityScreen = lazy(() => import('../screens/security/SecurityScreen').then((module) => ({ default: module.SecurityScreen })));
const HomeScreen = lazy(() => import('../screens/home/HomeScreen').then((module) => ({ default: module.HomeScreen })));
import { ErrorBoundary } from './ErrorBoundary';
import './AppShell.css';

const SIDEBAR_WIDTH_KEY = 'pigry:sidebar-width';
const MIN_SIDEBAR_WIDTH = 160;
const MAX_SIDEBAR_WIDTH = 420;

const EMBEDDED_AI_SCREENS = new Set<NavId>([
  'explorer', 'commit-graph', 'ai-agent', 'diagram', 'design', 'drawing', 'model3d', 'gameengine',
  'videoeditor', 'audioeditor', 'sheet', 'docs', 'slides', 'notes', 'api', 'board', 'e2e',
]);

/** Screens without an embedded panel use the shell rail for their own chat. */
const AI_RAIL_SCREENS = new Set<NavId>(
  workspaceNav.map(({ id }) => id).filter(id => !EMBEDDED_AI_SCREENS.has(id)),
);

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
        // not running inside the desktop app — fall back to the browser itself
        window.open(href, '_blank', 'noopener');
      });
    };
    document.addEventListener('click', onClick);
    return () => document.removeEventListener('click', onClick);
  }, []);
}

function ErrorBanner({ screen, onNavigate }: { screen: NavId; onNavigate: (next: NavId) => void }) {
  const { error } = useRepository();
  if (!error) return null;
  // A fast-forward-only pull fails when the branch is both ahead and behind.
  const diverged = /diverging branches|not possible to fast-forward/i.test(error);
  return (
    <div className="error-banner" role="alert">
      {error}
      {diverged && (
        <p className="error-banner__hint">
          Your branch and its upstream have diverged.{' '}
          {screen === 'push-commits'
            ? 'Rebase or merge the upstream below, or undo your local commits.'
            : (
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

function RebaseBanner({ screen, hasUnsavedFiles, onNavigate }: {
  screen: NavId;
  hasUnsavedFiles: boolean;
  onNavigate: (screen: NavId) => void;
}) {
  const { repository, busy, abortRebase, continueCommitEdit } = useRepository();
  if (!repository?.rebaseInProgress) return null;
  const edit = repository.commitEdit;
  if (edit) {
    const conflicts = repository.files.some(file => file.status === 'C');
    const unstaged = repository.files.some(file => !file.staged && !file.untracked);
    const staged = repository.files.some(file => file.staged);
    return (
      <div className="rebase-banner rebase-banner--edit" role="region" aria-label="Commit edit in progress">
        <span role="status">
          <strong>{edit.editing ? 'Editing' : 'Replaying'} {edit.oid.slice(0, 7)} on {edit.branch}</strong>
          {' · '}
          {conflicts ? 'Resolve and stage conflicts to continue.' : 'Save your files in Explorer, then stage the changes to include.'}
        </span>
        <div className="rebase-banner__actions">
          {screen !== 'explorer' && (
            <button type="button" className="settings__btn settings__btn--small" onClick={() => onNavigate('explorer')} disabled={busy}>
              Open Explorer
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
              if (window.confirm('Abort the edit and restore the original branch? Tracked changes made during the edit will be discarded.')) {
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
      <button type="button" className="settings__btn settings__btn--small" onClick={() => void abortRebase()} disabled={busy}>
        <Undo2 size={11} />
        Abort rebase
      </button>
    </div>
  );
}

function renderScreen(
  screen: NavId,
  explorerOpenPath: string | null,
  startRebase: (oid: string) => void,
  focusCommit: string | null,
  jumpToCommit: (oid: string) => void,
  openFilePalette: () => void,
  terminalOpen: boolean,
  onToggleTerminal: () => void,
  editorCallbacks: {
    onEditorStatus?: (status: EditorStatusInfo | null) => void;
    onUnsavedFilesChange: (unsaved: boolean) => void;
  },
) {
  switch (screen) {
    case 'working-changes':
      return <WorkingChangesScreen />;
    case 'merge-branch':
      return <MergeBranchScreen />;
    case 'merge-conflicts':
      return <MergeConflictsScreen />;
    case 'compare-branch':
      return <CompareBranchScreen />;
    case 'rebase-branch':
      return <RebaseBranchScreen />;
    case 'push-commits':
      return <PushCommitsScreen />;
    case 'pull-commits':
      return <PullCommitsScreen />;
    case 'stashes':
      return <StashesScreen />;
    case 'cherry-pick':
      return <CherryPickScreen />;
    case 'revert-commit':
      return <RevertCommitScreen />;
    case 'duplicate-commit':
      return <DuplicateCommitScreen />;
    case 'reset-commit':
      return <ResetCommitScreen />;
    case 'squash-commit':
      return <SquashCommitScreen />;
    case 'edit-commit':
      return <EditCommitScreen />;
    case 'branches':
      return <BranchesScreen />;
    case 'commit-graph':
      return <CommitGraphScreen onStartRebase={startRebase} focusCommit={focusCommit} />;
    case 'explorer':
      return (
        <ExplorerScreen
          openPath={explorerOpenPath}
          onJumpToCommit={jumpToCommit}
          onOpenFilePalette={openFilePalette}
          terminalOpen={terminalOpen}
          onToggleTerminal={onToggleTerminal}
          {...editorCallbacks}
        />
      );
    case 'projects':
      return <ProjectsScreen />;
    case 'pull-requests':
      return <PullRequestsScreen />;
    case 'board':
      return <BoardScreen />;
    case 'e2e':
      return <E2eScreen />;
    case 'reports':
      return <ReportsScreen />;
    case 'extensions':
      return <ExtensionsScreen />;
    case 'design':
      return <DesignScreen />;
    case 'drawing':
      return <DrawingScreen />;
    case 'model3d':
      return <Model3DScreen />;
    case 'gameengine':
      return <GameScreen />;
    case 'the-movie':
      return <MovieScreen />;
    case 'videoeditor':
      return <VideoScreen />;
    case 'audioeditor':
      return <AudioScreen />;
    case 'sheet':
      return <SheetScreen />;
    case 'docs':
      return <DocsScreen />;
    case 'slides':
      return <SlidesScreen />;
    case 'notes':
      return <NotesScreen />;
    case 'api':
      return <ApiScreen />;
    case 'diagram':
      return <DiagramScreen />;
    case 'ai-agent':
      return <AiAgentScreen />;
    case 'releases':
      return <ReleasesScreen />;
    case 'issues':
      return <IssuesScreen />;
    case 'actions':
      return <ActionsScreen />;
    case 'insights':
      return <InsightsScreen />;
    case 'wiki':
      return <WikiScreen />;
    case 'security':
      return <SecurityScreen />;
    default:
      return null;
  }
}

function AppShellInner() {
  useExternalLinks();
  const appUpdate = useAppUpdate();
  const [screen, setScreen] = useState<NavId>(() => {
    try {
      const stored = localStorage.getItem('pigry:default-screen');
      if (stored === 'explorer' || stored === 'commit-graph' || stored === 'working-changes') {
        return stored;
      }
    } catch {
      // storage unavailable — default
    }
    return 'explorer';
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [visitedAgentScreens, setVisitedAgentScreens] = useState<NavId[]>([]);
  const keepAgentScreen = EMBEDDED_AI_SCREENS.has(screen) || screen === 'the-movie';
  // Adjusting state while rendering (not in an effect) keeps visited screens mounted without a cascading render.
  if (keepAgentScreen && !visitedAgentScreens.includes(screen)) setVisitedAgentScreens([...visitedAgentScreens, screen]);
  // Section the settings page should open on (null = default). Set by
  // TitleBar account actions like "Add account" so users land on the
  // Accounts section instead of the Appearance section.
  const [settingsSection, setSettingsSection] = useState<SectionId | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<PaletteMode>('commands');
  const [paletteFilesRequest, setPaletteFilesRequest] = useState<{
    id: number;
    files: string[];
  } | null>(null);
  const [filesRequestId, setFilesRequestId] = useState(0);
  const [explorerOpenPath, setExplorerOpenPath] = useState<string | null>(null);
  // diagram_open (agent tool) asks the shell to show the Diagram editor.
  useEffect(() => {
    const onOpenDiagram = () => setScreen('diagram');
    const onOpenDesign = () => setScreen('design');
    const onOpenDrawing = () => setScreen('drawing');
    const onOpenModel3d = () => setScreen('model3d');
    const onOpenGame = () => setScreen('gameengine');
    const onOpenVideo = () => setScreen('videoeditor');
    const onOpenAudio = () => setScreen('audioeditor');
    const onOpenSheet = () => setScreen('sheet');
    const onOpenDocs = () => setScreen('docs');
    const onOpenSlides = () => setScreen('slides');
    const onOpenNotes = () => setScreen('notes');
    const onOpenApi = () => setScreen('api');
    const onOpenBoard = () => setScreen('board');
    const onOpenE2e = () => setScreen('e2e');
    const onGoScreen = (event: Event) => {
      const target = String((event as CustomEvent<string>).detail ?? '');
      if (target === 'extensions' || workspaceNav.some(({ id }) => id === target)) setScreen(target as NavId);
    };
    const onOpenSettings = (event: Event) => {
      const detail = (event as CustomEvent<{ section?: SectionId; extensionId?: string }>).detail;
      if (detail?.extensionId) requestOpenExtension(detail.extensionId);
      setSettingsSection(detail?.section ?? null);
      setScreen('app-settings');
    };
    window.addEventListener('pigry:go-screen', onGoScreen);
    window.addEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
    window.addEventListener('pigry:open-diagram', onOpenDiagram);
    window.addEventListener('pigry:open-design', onOpenDesign);
    window.addEventListener('pigry:open-drawing', onOpenDrawing);
    window.addEventListener('pigry:open-model3d', onOpenModel3d);
    window.addEventListener('pigry:open-game', onOpenGame);
    window.addEventListener('pigry:open-video', onOpenVideo);
    window.addEventListener('pigry:open-audio', onOpenAudio);
    window.addEventListener('pigry:open-sheet', onOpenSheet);
    window.addEventListener('pigry:open-docs', onOpenDocs);
    window.addEventListener('pigry:open-slides', onOpenSlides);
    window.addEventListener('pigry:open-notes', onOpenNotes);
    window.addEventListener('pigry:open-api', onOpenApi);
    window.addEventListener('pigry:open-board', onOpenBoard);
    window.addEventListener('pigry:open-e2e', onOpenE2e);
    return () => {
      window.removeEventListener('pigry:open-diagram', onOpenDiagram);
      window.removeEventListener('pigry:open-design', onOpenDesign);
      window.removeEventListener('pigry:open-drawing', onOpenDrawing);
      window.removeEventListener('pigry:open-model3d', onOpenModel3d);
      window.removeEventListener('pigry:open-game', onOpenGame);
      window.removeEventListener('pigry:open-video', onOpenVideo);
      window.removeEventListener('pigry:open-audio', onOpenAudio);
      window.removeEventListener('pigry:open-sheet', onOpenSheet);
      window.removeEventListener('pigry:open-docs', onOpenDocs);
      window.removeEventListener('pigry:open-slides', onOpenSlides);
      window.removeEventListener('pigry:open-notes', onOpenNotes);
      window.removeEventListener('pigry:open-api', onOpenApi);
      window.removeEventListener('pigry:open-board', onOpenBoard);
      window.removeEventListener('pigry:open-e2e', onOpenE2e);
      window.removeEventListener('pigry:go-screen', onGoScreen);
      window.removeEventListener(OPEN_SETTINGS_EVENT, onOpenSettings);
    };
  }, []);
  // Chat panels without their own navigation (e.g. the Copilot page) ask the
  // shell to open a file link in the Explorer.
  useEffect(() => {
    const onGoto = (event: Event) => {
      const { path, line } = (event as CustomEvent<{ path: string; line?: number }>).detail;
      setScreen('explorer');
      setExplorerOpenPath(path);
      window.setTimeout(() => window.dispatchEvent(new CustomEvent('pigry:open-file', { detail: { path, line } })), 400);
    };
    window.addEventListener('pigry:goto-file', onGoto);
    return () => window.removeEventListener('pigry:goto-file', onGoto);
  }, []);
  const [recentlyOpened, setRecentlyOpened] = useState<string[]>([]);
  const [paletteSeed, setPaletteSeed] = useState('');
  // Left side bar folds away — default open, remembered across restarts.
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem('pigry:sidebar-collapsed') !== '1';
    } catch {
      return true;
    }
  });
  const [sidebarWidth, setSidebarWidth] = useState<number | undefined>(() => {
    try {
      const width = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
      if (width >= MIN_SIDEBAR_WIDTH && width <= MAX_SIDEBAR_WIDTH) return width;
    } catch {
      // Storage may be unavailable.
    }
    return undefined;
  });
  const sidebarRef = useRef<HTMLElement>(null);
  useEffect(() => {
    try {
      if (sidebarWidth === undefined) localStorage.removeItem(SIDEBAR_WIDTH_KEY);
      else localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      // Storage may be unavailable.
    }
  }, [sidebarWidth]);
  const [activeEditorPath, setActiveEditorPath] = useState<string | null>(null);
  const [focusCommit, setFocusCommit] = useState<string | null>(null);
  const [rebaseBase, setRebaseBase] = useState<string | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  // Live info of the focused editor — merged into the single status bar.
  const [editorStatus, setEditorStatus] = useState<EditorStatusInfo | null>(null);
  const [hasUnsavedFiles, setHasUnsavedFiles] = useState(false);
  // Shared AI Agent rail — shown on the workspace screens listed above.
  // One instance, so chats persist while hopping between those screens.
  const [railOpen, setRailOpen] = useState(false);
  const [railWidth, setRailWidth] = useState(340);
  const repository = useRepository();
  const workspacePath = repository.state?.activePath ?? repository.repository?.localPath;
  const activeRail = repository.repository && railOpen && AI_RAIL_SCREENS.has(screen) ? screen : null;
  const [visitedRails, setVisitedRails] = useState<{ workspace: string | undefined; screens: NavId[] }>({
    workspace: workspacePath, screens: [],
  });
  // Preserve each opened chat and its running turn while navigating within this repository.
  if (visitedRails.workspace !== workspacePath) {
    setVisitedRails({ workspace: workspacePath, screens: activeRail ? [activeRail] : [] });
  } else if (activeRail && !visitedRails.screens.includes(activeRail)) {
    setVisitedRails({ workspace: workspacePath, screens: [...visitedRails.screens, activeRail] });
  }
  const { mode } = repository;
  const readyReported = useRef(false);
  useEffect(() => {
    if (!repository.state || readyReported.current) return;
    readyReported.current = true;
    // Wait until Home's deferred module has rendered, rather than measuring only the shell.
    const observer = new MutationObserver(() => {
      if (document.querySelector('.home__card')) {
        observer.disconnect(); void reportValidationReady().catch(() => {});
      }
    });
    if (document.querySelector('.home__card')) void reportValidationReady().catch(() => {});
    else observer.observe(document.getElementById('root')!, { subtree: true, childList: true });
    return () => observer.disconnect();
  }, [repository.state]);
  // The landing screen (repository picker) shows at startup; "Go home"
  // re-opens it mid-session while the workspace stays loaded behind it.
  const [showHome, setShowHome] = useState(() => mode === 'tauri');
  const [homeWorkspace, setHomeWorkspace] = useState<'local' | 'server'>('local');
  // Active path at the moment Home was entered; opening a *different*
  // repository from the picker dismisses it (cancel and watcher refreshes
  // keep the same path, so they don't).
  const homePathRef = useRef<string | null>(repository.state?.activePath ?? null);

  useEffect(() => {
    if (!showHome) return;
    homePathRef.current = repository.state?.activePath ?? null;
    // Snapshot only when Home is entered — activePath at that moment is the
    // baseline the dismissal effect compares against.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showHome]);

  useEffect(() => {
    if (!showHome) return;
    const path = repository.state?.activePath ?? null;
    if (path !== null && path !== homePathRef.current) setShowHome(false);
  }, [repository.state, showHome]);

  useEffect(() => {
    try {
      localStorage.setItem('pigry:sidebar-collapsed', sidebarOpen ? '0' : '1');
    } catch {
      // storage unavailable — session-only state
    }
  }, [sidebarOpen]);

  const jumpToCommit = useCallback((oid: string) => {
    setFocusCommit(oid);
    setScreen('commit-graph');
  }, []);

  // The Board's code cards open their commit in the Commit graph.
  useEffect(() => {
    const onGotoCommit = (event: Event) => jumpToCommit((event as CustomEvent<{ oid: string }>).detail.oid);
    window.addEventListener('pigry:goto-commit', onGotoCommit);
    return () => window.removeEventListener('pigry:goto-commit', onGotoCommit);
  }, [jumpToCommit]);

  // App Settings (gh sign-in) can pop the integrated terminal open.
  useEffect(() => {
    const onToggle = () => setTerminalOpen((open) => !open);
    window.addEventListener('pigry:toggle-terminal', onToggle);
    const show = () => setTerminalOpen(true);
    window.addEventListener('pigry:show-terminal', show);
    return () => {
      window.removeEventListener('pigry:toggle-terminal', onToggle);
      window.removeEventListener('pigry:show-terminal', show);
    };
  }, []);

  // Editor reports its active file so the palette's '@' symbol search knows
  // which file to scan.
  useEffect(() => {
    const onActiveEditor = (event: Event) => {
      const detail = (event as CustomEvent<{ path?: string | null }>).detail;
      setActiveEditorPath(detail?.path ?? null);
    };
    window.addEventListener('pigry:active-editor', onActiveEditor);
    return () => window.removeEventListener('pigry:active-editor', onActiveEditor);
  }, []);

  const readFileForPalette = useCallback(
    (path: string) =>
      readWorktreeFile(path)
        .then((content) => (content.binary || content.tooLarge ? '' : content.content))
        .catch(() => ''),
    [],
  );

  const navigate = useCallback((next: NavId) => {
    setScreen(next);
  }, []);

  // Integrated terminal lives inside the Explorer editor layout.
  const toggleTerminal = useCallback(() => {
    setTerminalOpen((open) => !open);
    setScreen((current) => {
      if (current !== 'explorer') {
        setTerminalOpen(true);
        return 'explorer' as NavId;
      }
      return current;
    });
  }, []);

  // Ctrl/Cmd+K toggles the command palette; Ctrl/Cmd+P opens file search;
  // Ctrl/Cmd+, opens repository settings; Ctrl/Cmd+/ shows the shortcut sheet;
  // Ctrl/Cmd+` toggles the integrated terminal; Ctrl/Cmd+1..3 jumps screens.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const cmd = event.ctrlKey || event.metaKey;
      if (!cmd) return;
      const key = event.key.toLowerCase();
      if (key === 'k') {
        event.preventDefault();
        setPaletteSeed('');
        setPaletteMode('quick');
        setPaletteOpen((open) => !open);
      } else if (key === 'p' && event.shiftKey) {
        event.preventDefault();
        setPaletteSeed('');
        setPaletteMode('commands');
        setPaletteOpen(true);
      } else if (key === 'p') {
        event.preventDefault();
        setPaletteSeed('');
        setPaletteMode('files');
        setFilesRequestId((id) => id + 1);
        setPaletteOpen(true);
      } else if (event.key === ',') {
        event.preventDefault();
        setSettingsOpen(true);
      } else if (key === '/') {
        event.preventDefault();
        setShortcutsOpen((open) => !open);
      } else if (key === 'g' && !event.shiftKey) {
        // VS Code-style Go to Line/Column.
        event.preventDefault();
        setPaletteSeed(':');
        setPaletteMode('quick');
        setPaletteOpen(true);
      } else if (event.shiftKey && key === 'f') {
        // VS Code-style Search for Text.
        event.preventDefault();
        setScreen('explorer');
        setPaletteSeed('');
        setPaletteMode('quick');
        setPaletteOpen(false);
        window.setTimeout(
          () => window.dispatchEvent(new CustomEvent('pigry:focus-file-search')),
          150,
        );
      } else if (event.shiftKey && key === 'o') {
        // VS Code-style Go to Symbol in Editor.
        event.preventDefault();
        setPaletteSeed('@');
        setPaletteMode('quick');
        setPaletteOpen(true);
      } else if (key === 't') {
        // VS Code-style Go to Symbol in Workspace.
        event.preventDefault();
        setPaletteSeed('#');
        setPaletteMode('quick');
        setPaletteOpen(true);
      } else if (key === 'b') {
        // VS Code-style toggle of the primary side bar.
        event.preventDefault();
        setSidebarOpen((open) => !open);
      } else if (event.code === 'Backquote') {
        // VS Code-style integrated terminal: Ctrl+` toggles the panel,
        // Ctrl+Shift+` spawns a new terminal session.
        event.preventDefault();
        if (event.shiftKey) window.dispatchEvent(new CustomEvent('pigry:terminal-new'));
        else toggleTerminal();
      } else if (key === '1') {
        event.preventDefault();
        setScreen('working-changes');
      } else if (key === '2') {
        event.preventDefault();
        setScreen('commit-graph');
      } else if (key === '3') {
        event.preventDefault();
        setScreen('explorer');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleTerminal]);

  // Files are (re)loaded each time file-search mode is entered; the request
  // id marks which load is current.
  useEffect(() => {
    if ((paletteMode !== 'files' && paletteMode !== 'quick') || !paletteOpen) return;
    let cancelled = false;
    getFileTree()
      .then((tree) => {
        if (!cancelled) setPaletteFilesRequest({ id: filesRequestId, files: tree.entries });
      })
      .catch(() => {
        if (!cancelled) setPaletteFilesRequest({ id: filesRequestId, files: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [paletteOpen, paletteMode, filesRequestId]);

  const handleOpenFile = useCallback(
    (path: string) => {
      setScreen('explorer');
      setExplorerOpenPath(path);
      setRecentlyOpened((recent) => [
        path,
        ...recent.filter((item) => item !== path),
      ].slice(0, 8));
    },
    [],
  );

  const handleSwitchToFiles = useCallback(() => {
    setPaletteMode('files');
    setFilesRequestId((id) => id + 1);
  }, []);

  const handleOpenFilePalette = useCallback(() => {
    setPaletteMode('files');
    setFilesRequestId((id) => id + 1);
    setPaletteOpen(true);
  }, []);

  const commands = useMemo(
    () =>
      buildCommands({
        navigate,
        activeScreen: screen,
        repository: repository as RepositoryContextValue,
        openSettings: () => setSettingsOpen(true),
        openShortcuts: () => setShortcutsOpen(true),
        connectSsh: () => {
          setHomeWorkspace('server');
          setShowHome(true);
          if (screen === 'app-settings') setScreen('explorer');
        },
      }),
    [navigate, screen, repository],
  );

  const showWorkspace = repository.repository !== null;
  // The app settings page replaces the whole body — remember where to go back.
  const [prevScreen, setPrevScreen] = useState<NavId>('explorer');
  useEffect(() => {
    if (screen === 'app-settings') return;
    const t = window.setTimeout(() => setPrevScreen(screen), 0);
    return () => window.clearTimeout(t);
  }, [screen]);

  return (
    <div className="app-shell">
      <TitleBar
        updateVersion={appUpdate.version}
        onGoHome={() => {
          setHomeWorkspace('local');
          setShowHome(true);
        }}
        onOpenSettings={(section) => {
          setSettingsSection(section ?? null);
          setScreen('app-settings');
        }}
        onOpenPalette={() => {
          setPaletteSeed('');
          setPaletteMode('quick');
          setPaletteOpen(true);
        }}
        onOpenHelp={!showHome && showWorkspace && screen !== 'app-settings' ? () => setHelpOpen(true) : undefined}
      />
      <GitMissingBanner />
      <ErrorBoundary><Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
      {screen === 'app-settings' && (
        // The app settings page is repo-agnostic — it takes over the whole
        // body from wherever it was opened (workspace or Home picker).
        <main className="app-shell__workspace app-shell__workspace--full">
          <AppSettingsScreen
            appUpdate={appUpdate}
            key={settingsSection ?? 'default'}
            initialSection={settingsSection ?? undefined}
            onBack={() => {
              setSettingsSection(null);
              setScreen(prevScreen);
            }}
          />
        </main>
      )}
        <div style={{ display: screen === 'app-settings' ? 'none' : 'contents' }}>
          {(showHome || !repository.repository) && (
            <HomeScreen
              workspaceType={homeWorkspace}
              onWorkspaceTypeChange={setHomeWorkspace}
              onBackToWorkspace={
                repository.repository ? () => setShowHome(false) : undefined
              }
            />
          )}
          {!showHome && showWorkspace && (
            <>
              <div className="app-shell__body">
                {sidebarOpen ? (
                  <>
                    <NavSidebar
                      ref={sidebarRef}
                      width={sidebarWidth}
                      activeScreen={screen}
                      onNavigate={setScreen}
                      onOpenSettings={() => setSettingsOpen(true)}
                      onCollapse={() => setSidebarOpen(false)}
                      onOpenExtension={() => {
                        setSettingsSection('extensions');
                        setScreen('app-settings');
                      }}
                      onOpenGuide={(id) => {
                        setScreen(id);
                        setHelpOpen(true);
                      }}
                    />
                    <ResizeHandle
                      orientation="v"
                      label="Resize workspace sidebar"
                      onDelta={(dx) => {
                        const width = sidebarRef.current?.offsetWidth;
                        if (width !== undefined) {
                          setSidebarWidth((current) => Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, (current ?? width) + dx)));
                        }
                      }}
                      onReset={() => setSidebarWidth(undefined)}
                    />
                  </>
                ) : (
                  <button
                    type="button"
                    className="sidebar-strip"
                    aria-label="Show side bar"
                    title="Show side bar (Ctrl+B)"
                    onClick={() => setSidebarOpen(true)}
                  >
                    <ChevronsRight size={14} strokeWidth={1.5} />
                  </button>
                )}
                <main className="app-shell__workspace">
                  <RebaseBanner screen={screen} hasUnsavedFiles={hasUnsavedFiles} onNavigate={navigate} />
                  <ErrorBanner screen={screen} onNavigate={navigate} />
                  {[...new Set([...visitedAgentScreens, screen])].filter((id) => id !== 'app-settings').map((id) => (
                    <div
                      key={`${repository.state?.activePath ?? repository.repository?.localPath}:${visitedAgentScreens.includes(id) ? '' : repository.repository?.currentBranch}:${id}`}
                      style={{ display: id === screen ? 'contents' : 'none' }}
                    >
                      <ErrorBoundary>
                        <Suspense fallback={<div className="screen-loading" role="status">Loading workspace…</div>}>
                          {renderScreen(id, explorerOpenPath, setRebaseBase, focusCommit, jumpToCommit, handleOpenFilePalette, terminalOpen, toggleTerminal, {
                            onEditorStatus: id === screen ? setEditorStatus : undefined,
                            onUnsavedFilesChange: setHasUnsavedFiles,
                          })}
                        </Suspense>
                      </ErrorBoundary>
                    </div>
                  ))}
                </main>
                {AI_RAIL_SCREENS.has(screen) && railOpen && (
                  <ResizeHandle
                    orientation="v"
                    label="Resize AI panel"
                    onDelta={(dx) => setRailWidth((w) => Math.min(window.innerWidth * 0.65, Math.max(280, w - dx)))}
                  />
                )}
                {visitedRails.screens.map(id => (
                  <div key={`${workspacePath}:${id}`} style={{ display: id === activeRail ? 'contents' : 'none' }}>
                    <AiAgentPanel
                      width={railWidth}
                      fileName={repository.repository?.name ?? 'pigry'}
                      defaultTeam={teamForScreen(id)}
                      onCollapse={() => setRailOpen(false)}
                      onOpenFile={(path, line) => {
                        setScreen('explorer');
                        setExplorerOpenPath(path);
                        // The explorer mounts with the file open; the line
                        // reveal is applied by its open-file listener once
                        // the editor is ready.
                        window.setTimeout(
                          () =>
                            window.dispatchEvent(
                              new CustomEvent('pigry:open-file', { detail: { path, line } }),
                            ),
                          400,
                        );
                      }}
                    />
                  </div>
                ))}
                {AI_RAIL_SCREENS.has(screen) && !railOpen && (
                    <button
                      type="button"
                      className="ai-rail-strip"
                      title="Show AI Agent panel"
                      onClick={() => setRailOpen(true)}
                    >
                      <ChevronLeft size={14} strokeWidth={1.5} />
                      <span>AI Agent</span>
                    </button>
                )}
              </div>
              <StatusBar editorStatus={editorStatus} terminalOpen={terminalOpen} onToggleTerminal={toggleTerminal}
                onDisconnectSsh={() => {
                  if (hasUnsavedFiles) {
                    repository.notify('Save or close unsaved files before disconnecting.', 'error');
                    return;
                  }
                  void repository.closeRepository().then((closed) => {
                    if (closed) setShowHome(true);
                  });
                }} />
            </>
          )}
        </div>
      {paletteOpen && (
        <CommandPalette
          mode={paletteMode}
          commands={commands}
          files={
            paletteFilesRequest && paletteFilesRequest.id === filesRequestId
              ? paletteFilesRequest.files
              : []
          }
          filesLoading={
            paletteFilesRequest?.id !== filesRequestId &&
            (paletteMode === 'files' || paletteMode === 'quick')
          }
          onOpenFile={handleOpenFile}
          onSwitchToFiles={handleSwitchToFiles}
          onSwitchToCommands={() => setPaletteMode('commands')}
          recentlyOpened={recentlyOpened}
          activeEditorPath={activeEditorPath}
          readFile={readFileForPalette}
          onSearchText={(searchQuery) => {
            setScreen('explorer');
            window.setTimeout(
              () => window.dispatchEvent(new CustomEvent('pigry:focus-file-search', { detail: { query: searchQuery } })),
              150,
            );
          }}
          initialQuery={paletteSeed}
          onClose={() => setPaletteOpen(false)}
        />
      )}
      {settingsOpen && (
        <SettingsModal onClose={() => setSettingsOpen(false)} notify={repository.notify} />
      )}
      {shortcutsOpen && <ShortcutSheet onClose={() => setShortcutsOpen(false)} />}
      {helpOpen && !showHome && showWorkspace && screen !== 'app-settings' && <HelpDialog key={screen} screen={screen} onClose={() => setHelpOpen(false)} />}
      {rebaseBase && <RebaseModal baseOid={rebaseBase} onClose={() => setRebaseBase(null)} />}
      <ToastContainer toasts={repository.toasts} />
      </Suspense></ErrorBoundary>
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
