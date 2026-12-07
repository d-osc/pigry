import { lazy, Suspense, useEffect, useState, type ReactElement } from 'react';
import { ChevronsRight } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { ErrorBoundary } from '../ErrorBoundary';
import type { NavId } from '../navigation';
import { CommitDetailsHost } from '../../screens/commit-preview/CommitDetailsHost';
import { GithubSidebar } from './GithubSidebar';
import './GithubApp.css';

const WorkingChangesScreen = lazy(() => import('../../screens/working-changes/WorkingChangesScreen').then((module) => ({ default: module.WorkingChangesScreen })));
const CommitGraphScreen = lazy(() => import('../../screens/commit-graph/CommitGraphScreen').then((module) => ({ default: module.CommitGraphScreen })));
const BranchesScreen = lazy(() => import('../../screens/branches/BranchesScreen').then((module) => ({ default: module.BranchesScreen })));
const PushCommitsScreen = lazy(() => import('../../screens/push-commits/PushCommitsScreen').then((module) => ({ default: module.PushCommitsScreen })));
const PullCommitsScreen = lazy(() => import('../../screens/pull-commits/PullCommitsScreen').then((module) => ({ default: module.PullCommitsScreen })));
const MergeBranchScreen = lazy(() => import('../../screens/merge-branch/MergeBranchScreen').then((module) => ({ default: module.MergeBranchScreen })));
const MergeConflictsScreen = lazy(() => import('../../screens/merge-conflicts/MergeConflictsScreen').then((module) => ({ default: module.MergeConflictsScreen })));
const CompareBranchScreen = lazy(() => import('../../screens/compare-branch/CompareBranchScreen').then((module) => ({ default: module.CompareBranchScreen })));
const RebaseBranchScreen = lazy(() => import('../../screens/rebase-branch/RebaseBranchScreen').then((module) => ({ default: module.RebaseBranchScreen })));
const CherryPickScreen = lazy(() => import('../../screens/cherry-pick/CherryPickScreen').then((module) => ({ default: module.CherryPickScreen })));
const RevertCommitScreen = lazy(() => import('../../screens/revert-commit/RevertCommitScreen').then((module) => ({ default: module.RevertCommitScreen })));
const DuplicateCommitScreen = lazy(() => import('../../screens/duplicate-commit/DuplicateCommitScreen').then((module) => ({ default: module.DuplicateCommitScreen })));
const ResetCommitScreen = lazy(() => import('../../screens/reset-commit/ResetCommitScreen').then((module) => ({ default: module.ResetCommitScreen })));
const SquashCommitScreen = lazy(() => import('../../screens/squash-commit/SquashCommitScreen').then((module) => ({ default: module.SquashCommitScreen })));
const EditCommitScreen = lazy(() => import('../../screens/edit-commit/EditCommitScreen').then((module) => ({ default: module.EditCommitScreen })));
const StashesScreen = lazy(() => import('../../screens/stashes/StashesScreen').then((module) => ({ default: module.StashesScreen })));
const PullRequestsScreen = lazy(() => import('../../screens/pull-requests/PullRequestsScreen').then((module) => ({ default: module.PullRequestsScreen })));
const IssuesScreen = lazy(() => import('../../screens/issues/IssuesScreen').then((module) => ({ default: module.IssuesScreen })));
const ActionsScreen = lazy(() => import('../../screens/actions/ActionsScreen').then((module) => ({ default: module.ActionsScreen })));
const ReleasesScreen = lazy(() => import('../../screens/releases/ReleasesScreen').then((module) => ({ default: module.ReleasesScreen })));
const SecurityScreen = lazy(() => import('../../screens/security/SecurityScreen').then((module) => ({ default: module.SecurityScreen })));
const ProjectsScreen = lazy(() => import('../../screens/projects/ProjectsScreen').then((module) => ({ default: module.ProjectsScreen })));
const WikiScreen = lazy(() => import('../../screens/wiki/WikiScreen').then((module) => ({ default: module.WikiScreen })));
const InsightsScreen = lazy(() => import('../../screens/insights/InsightsScreen').then((module) => ({ default: module.InsightsScreen })));

/** The screens that need nothing but to be shown. */
const SCREENS: Partial<Record<NavId, () => ReactElement>> = {
  'working-changes': () => <WorkingChangesScreen />,
  branches: () => <BranchesScreen />,
  'push-commits': () => <PushCommitsScreen />,
  'pull-commits': () => <PullCommitsScreen />,
  'merge-branch': () => <MergeBranchScreen />,
  'merge-conflicts': () => <MergeConflictsScreen />,
  'compare-branch': () => <CompareBranchScreen />,
  'rebase-branch': () => <RebaseBranchScreen />,
  'cherry-pick': () => <CherryPickScreen />,
  'revert-commit': () => <RevertCommitScreen />,
  'duplicate-commit': () => <DuplicateCommitScreen />,
  'reset-commit': () => <ResetCommitScreen />,
  'squash-commit': () => <SquashCommitScreen />,
  'edit-commit': () => <EditCommitScreen />,
  stashes: () => <StashesScreen />,
  'pull-requests': () => <PullRequestsScreen />,
  issues: () => <IssuesScreen />,
  actions: () => <ActionsScreen />,
  releases: () => <ReleasesScreen />,
  security: () => <SecurityScreen />,
  projects: () => <ProjectsScreen />,
  wiki: () => <WikiScreen />,
  insights: () => <InsightsScreen />,
};

interface GithubAppProps {
  /** Screen the tab shows — one of the application's sections. */
  section: NavId;
  /** The tab is the visible one: only then does it react to window shortcuts. */
  active: boolean;
  onSectionChange: (section: NavId) => void;
  /** Shows the screen in a tab of its own (Ctrl+click / middle-click). */
  onOpenInNewTab: (section: NavId) => void;
  /** Commit the graph scrolls to when it opens. */
  focusCommit: string | null;
  /** Changes on every jump to a commit — the graph remounts to select it. */
  graphNonce: number;
  onStartRebase: (oid: string) => void;
  onOpenSettings: () => void;
}

/** The Github application: every Git and GitHub screen behind one side bar. */
export function GithubApp({
  section,
  active,
  onSectionChange,
  onOpenInNewTab,
  focusCommit,
  graphNonce,
  onStartRebase,
  onOpenSettings,
}: GithubAppProps) {
  // Left side bar folds away — default open, remembered across restarts.
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return localStorage.getItem('pigry:sidebar-collapsed') !== '1';
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('pigry:sidebar-collapsed', sidebarOpen ? '0' : '1');
    } catch {
      // storage unavailable — session-only state
    }
  }, [sidebarOpen]);

  // Ctrl+B toggles the side bar of whichever tab is visible.
  useEffect(() => {
    if (!active) return;
    const onToggle = () => setSidebarOpen((open) => !open);
    window.addEventListener('pigry:toggle-sidebar', onToggle);
    return () => window.removeEventListener('pigry:toggle-sidebar', onToggle);
  }, [active]);

  const repository = useRepository().repository;
  // A different repository or branch starts every screen from scratch.
  const boundaryKey = `${repository?.localPath ?? ''}:${repository?.currentBranch ?? ''}:${section}`;
  const screenKey = section === 'commit-graph' ? `${boundaryKey}:${graphNonce}` : boundaryKey;

  let screen: ReactElement;
  if (section === 'commit-graph') {
    screen = <CommitGraphScreen onStartRebase={onStartRebase} focusCommit={focusCommit} />;
  } else if (SCREENS[section]) {
    screen = SCREENS[section]!();
  } else {
    return <div className="github-app__unknown">This screen does not belong to the Github application.</div>;
  }

  return (
    <div className="github-app">
      {sidebarOpen ? (
        <GithubSidebar
          activeSection={section}
          onNavigate={onSectionChange}
          onOpenInNewTab={onOpenInNewTab}
          onOpenSettings={onOpenSettings}
          onCollapse={() => setSidebarOpen(false)}
        />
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
      <main className="app-shell__workspace github-app__main">
        <CommitDetailsHost scope={boundaryKey} onStartRebase={onStartRebase}>
          <ErrorBoundary key={screenKey}>
            <Suspense fallback={<div className="screen-loading" role="status">Loading…</div>}>
              {screen}
            </Suspense>
          </ErrorBoundary>
        </CommitDetailsHost>
      </main>
    </div>
  );
}
