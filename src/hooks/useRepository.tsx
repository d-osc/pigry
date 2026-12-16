import { useRequestGate } from './useRequestGate';
/** Repository state provider — bridges the Rust backend and the UI. */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useRef,
  type ReactNode,
} from 'react';
import { listen } from '@tauri-apps/api/event';
import * as client from '../lib/tauriClient';
import { launchAppId, unknownAppMessage } from '../app/launch';
import type { AppId } from '../app/tabs/applications';
import type { LaunchIntent } from '../app/tabs/tabSession';
import { useToasts, type Toast } from '../app/Toast';
import type { AppStatePayload, RebaseStep } from '../types/repository';

let notificationSeq = 0;

export type BackendMode = 'tauri' | 'browser';

/** One entry of the status-bar notification log (kept after toasts dismiss). */
export interface NotificationItem {
  id: number;
  message: string;
  type: Toast['type'];
  time: number;
}

/** Per-tab repository isolation: each Editor or Github tab owns its own
 * folder path and state rather than sharing one workspace across all tabs. */
export interface TabRepoScope {
  /** True while this tab is the visible tab of the window. */
  active: boolean;
  /** Repository folder (or ssh:// URI) owned by this tab, or null if not picked yet. */
  repoPath: string | null;
  /** Initial payload when already fetched (avoids an extra round-trip on mount). */
  seedPayload?: AppStatePayload | null;
  /** Called whenever this tab opens, switches, refreshes or closes its repository. */
  onRepoChange: (path: string | null, payload: AppStatePayload | null) => void;
  /** Routes toasts into the shell's single ToastContainer. */
  notify: (message: string, type?: Toast['type']) => void;
}

export interface RepositoryContextValue {
  mode: BackendMode;
  state: AppStatePayload | null;
  busy: boolean;
  error: string | null;
  netSummary: string | null;
  toasts: Toast[];
  notify: (message: string, type?: Toast['type']) => void;
  /** Toast history for the status-bar bell (newest first, max 20). */
  notifications: NotificationItem[];
  clearNotifications: () => void;
  repository: NonNullable<AppStatePayload['repository']> | null;
  /** What the command line asked for (`pigry [<folder>] [--<application>]`): read once at
   * startup, and kept for the tabs that open on it; null without a request. */
  launch: LaunchIntent | null;
  /** Mirrors an active tab's payload into the outer shell context (for Copilot / palette). */
  syncState: (payload: AppStatePayload) => void;
  openRepository: (path: string) => Promise<boolean | void>;
  /** These three give the folder they opened (`ssh://…` for a server's), or false when none did. */
  openSshWorkspace: (id: number, isCurrent: () => boolean) => Promise<string | false>;
  closeRepository: () => Promise<boolean>;
  pickRepository: () => Promise<string | false>;
  refresh: () => Promise<boolean | void>;
  stage: (paths: string[]) => Promise<boolean | void>;
  unstage: (paths: string[]) => Promise<boolean | void>;
  discard: (path: string) => Promise<boolean | void>;
  commit: (title: string, body: string, amend: boolean) => Promise<boolean>;
  stash: (message?: string) => Promise<boolean | void>;
  stageHunk: (path: string, hunkIndex: number) => Promise<boolean | void>;
  unstageHunk: (path: string, hunkIndex: number) => Promise<boolean | void>;
  discardHunk: (path: string, hunkIndex: number) => Promise<boolean | void>;
  stageLines: (
    path: string,
    side: 'staged' | 'unstaged',
    selectedOld: number[],
    selectedNew: number[],
  ) => Promise<boolean | void>;
  cloneRepo: (url: string, target: string) => Promise<string | false>;
  rebaseOnto: (base: string) => Promise<boolean | void>;
  interactiveRebase: (base: string, steps: RebaseStep[]) => Promise<boolean | void>;
  resetCommit: (branch: string, headOid: string, target: string, mode: client.ResetMode) => Promise<boolean>;
  squashCommits: (branch: string, headOid: string, oids: string[], message: string) => Promise<boolean>;
  startCommitEdit: (branch: string, headOid: string, oid: string) => Promise<boolean>;
  continueCommitEdit: () => Promise<boolean>;
  abortRebase: () => Promise<boolean | void>;
  revertCommit: (oid: string) => Promise<boolean | void>;
  cherryPick: (oid: string) => Promise<boolean | void>;
  duplicateCommit: (sourceBranch: string, destinationBranch: string, oid: string) => Promise<boolean>;
  /** Finishes a duplicate that conflicted, with every conflicted file resolved. */
  duplicateCommitResolved: (
    sourceBranch: string,
    destinationBranch: string,
    oid: string,
    destinationOid: string,
    resolutions: client.DuplicateResolution[],
  ) => Promise<boolean>;
  mergeBranch: (branch: string, strategy?: string) => Promise<boolean>;
  mergeAbort: () => Promise<boolean | void>;
  /** Finishes or abandons whatever merge, rebase, cherry-pick or revert stopped with conflicts. */
  conflictContinue: () => Promise<boolean | void>;
  conflictAbort: () => Promise<boolean | void>;
  stashApply: (index: number) => Promise<boolean | void>;
  stashPop: (index: number) => Promise<boolean | void>;
  stashDrop: (index: number) => Promise<boolean | void>;
  createTag: (name: string) => Promise<boolean | void>;
  deleteTag: (name: string) => Promise<boolean | void>;
  createBranch: (name: string, checkout: boolean) => Promise<boolean | void>;
  checkoutBranch: (name: string) => Promise<boolean | void>;
  /** Creates (or switches to) the local branch tracking `remote/name`. */
  checkoutRemoteBranch: (remote: string, name: string) => Promise<boolean>;
  /** Checks out a tag as a detached HEAD. */
  checkoutTag: (name: string) => Promise<boolean>;
  deleteBranch: (name: string) => Promise<boolean | void>;
  fetchRemote: () => Promise<boolean>;
  pullRemote: () => Promise<boolean>;
  pushRemote: () => Promise<boolean>;
  /** Undo, drop or redo unpushed commits — resolves with what moved, or null on failure (already toasted). */
  undoUnpushed: (headOid: string, oid: string | null) => Promise<client.UnpushedChange | null>;
  dropUnpushed: (headOid: string, oid: string) => Promise<client.UnpushedChange | null>;
  redoUnpushed: (headOid: string, restore: string) => Promise<client.UnpushedChange | null>;
}

const RepositoryContext = createContext<RepositoryContextValue | null>(null);

export function RepositoryProvider({
  children,
  tabScope,
}: {
  children: ReactNode;
  tabScope?: TabRepoScope;
}) {
  const isScoped = tabScope !== undefined;
  const scopeActive = tabScope?.active ?? true;
  const scopeRepoPath = tabScope?.repoPath ?? null;

  const stateGate = useRequestGate();
  const operationInFlight = useRef(false);
  const queuedWatcherRefresh = useRef(false);
  const [mode] = useState<BackendMode>(() =>
    client.isTauri() ? 'tauri' : 'browser',
  );
  const [state, setState] = useState<AppStatePayload | null>(() => {
    if (tabScope?.seedPayload && tabScope.seedPayload.activePath === tabScope.repoPath) {
      return tabScope.seedPayload;
    }
    return null;
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [netSummary, setNetSummary] = useState<string | null>(null);
  const [launch, setLaunch] = useState<LaunchIntent | null>(null);
  const { toasts, push } = useToasts();

  const onRepoChangeRef = useRef(tabScope?.onRepoChange);
  const scopeNotifyRef = useRef(tabScope?.notify);
  const scopeActiveRef = useRef(scopeActive);
  const scopeRepoPathRef = useRef(scopeRepoPath);
  // Tracks a path we just opened while active so the activation effect does not
  // fire a duplicate `select_repository` call on the immediately following render.
  const justOpenedPathRef = useRef<string | null>(null);
  useEffect(() => {
    onRepoChangeRef.current = tabScope?.onRepoChange;
    scopeNotifyRef.current = tabScope?.notify;
    scopeActiveRef.current = scopeActive;
    scopeRepoPathRef.current = scopeRepoPath;
  });

  // Toasts vanish after 3.5s — keep a log for the status-bar bell.
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const notifyAndLog = useCallback(
    (message: string, type: Toast['type'] = 'success') => {
      if (scopeNotifyRef.current) scopeNotifyRef.current(message, type);
      else push(message, type);
      setNotifications((prev) =>
        [{ id: ++notificationSeq, message, type, time: Date.now() }, ...prev].slice(0, 20),
      );
    },
    [push],
  );
  const clearNotifications = useCallback(() => setNotifications([]), []);
  const syncState = useCallback((payload: AppStatePayload) => {
    setState(payload);
  }, []);

  // Outer (unscoped) provider startup: reads initial app state and the command line.
  useEffect(() => {
    if (isScoped) return;
    const current = stateGate.begin();
    client
      .getAppState()
      .then(async (payload) => {
        // The command line — `pigry [<folder>] [--<application>]`. The folder opens like one picked,
        // and the tabs open on it once the backend has named its place (a relative `./` comes
        // back absolute). A name that is no application, or a folder that cannot be opened, is
        // said with a toast; the window then starts as if it had not been given.
        let intent: LaunchIntent | null = null;
        let app: AppId | null = null;
        let folderAsked = false;
        try {
          const request = await client.getLaunchRequest();
          if (!current()) return;
          let opened = payload;
          if (request) {
            app = request.app ? launchAppId(request.app) : null;
            if (request.app && !app) notifyAndLog(unknownAppMessage(request.app), 'error');
            if (request.folder) {
              folderAsked = true;
              try {
                opened = await client.openRepository(request.folder);
              } catch (failure) {
                throw new Error(
                  `Could not open "${request.folder}": ${failure instanceof Error ? failure.message : String(failure)}`,
                );
              }
              if (!current()) return;
              intent = { app, folder: opened.activePath ?? request.folder };
            } else if (app) {
              intent = { app, folder: null };
            }
          }
          if (current()) {
            setLaunch(intent);
            setState(opened);
          }
        } catch (e: unknown) {
          if (!current()) return;
          // Said with a toast, which goes by itself — the banner would stay over every application.
          notifyAndLog(e instanceof Error ? e.message : String(e), 'error');
          setState(payload);
          // An application asked for with a folder that cannot be opened starts on its workspace picker.
          if (app && folderAsked) setLaunch({ app, folder: null, failed: true });
        }
      })
      .catch((e: unknown) => {
        if (current()) setError(String(e));
      });
    return () => stateGate.invalidate();
  }, [isScoped, mode, stateGate, notifyAndLog]);

  // Scoped (per-tab) provider activation:
  // - When this tab has no repoPath yet, loads only the `recent` list for WorkspacePicker.
  // - When this tab becomes active with a local repoPath, points the backend at THIS
  //   tab's folder and refreshes THIS tab's state without touching any other tab.
  useEffect(() => {
    if (!isScoped || !scopeActive) return;
    if (scopeRepoPath === null) {
      const current = stateGate.begin();
      client
        .getAppState()
        .then((payload) => {
          if (current()) setState({ activePath: null, recent: payload.recent, repository: null });
        })
        .catch(() => {
          // keep picker usable even if initial recent fetch fails
        });
      return () => stateGate.invalidate();
    }
    if (justOpenedPathRef.current === scopeRepoPath) {
      justOpenedPathRef.current = null;
      return;
    }
    if (scopeRepoPath.startsWith('ssh://')) {
      return;
    }
    const current = stateGate.begin();
    client
      .selectRepository(scopeRepoPath)
      .then((payload) => {
        if (!current()) return;
        setState(payload);
        setError(null);
        onRepoChangeRef.current?.(payload.activePath, payload);
      })
      .catch((e: unknown) => {
        if (current()) setError(String(e));
      });
    return () => stateGate.invalidate();
  }, [isScoped, scopeActive, scopeRepoPath, stateGate]);

  // Focusing a window with an active local tab re-syncs the backend to that
  // window's folder (e.g. when switching between detached windows on different repos).
  useEffect(() => {
    if (!isScoped || !scopeActive || !scopeRepoPath || scopeRepoPath.startsWith('ssh://')) return;
    const onFocus = () => {
      if (operationInFlight.current) return;
      const current = stateGate.begin();
      client
        .selectRepository(scopeRepoPath)
        .then((payload) => {
          if (!current()) return;
          setState(payload);
          onRepoChangeRef.current?.(payload.activePath, payload);
        })
        .catch(() => {
          // ignore transient focus refresh error
        });
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [isScoped, scopeActive, scopeRepoPath, stateGate]);

  const refreshFromWatcher = useCallback(() => {
    if (isScoped && (!scopeActiveRef.current || !scopeRepoPathRef.current)) return;
    if (operationInFlight.current) {
      queuedWatcherRefresh.current = true;
      return;
    }
    queuedWatcherRefresh.current = false;
    const current = stateGate.begin();
    client
      .refresh()
      .then((payload) => {
        if (!current()) return;
        // Ignore a watcher tick whose backend path belongs to another tab.
        if (isScoped && scopeRepoPathRef.current && payload.activePath !== scopeRepoPathRef.current) return;
        setState(payload);
        if (isScoped) onRepoChangeRef.current?.(payload.activePath, payload);
      })
      .catch((e: unknown) => {
        if (current()) setError(String(e));
      });
  }, [isScoped, stateGate]);

  // Apply changes that arrived while a repository operation was running.
  useEffect(() => {
    if (!busy && queuedWatcherRefresh.current) refreshFromWatcher();
  }, [busy, refreshFromWatcher]);

  // Auto-refresh when the file watcher detects external changes.
  useEffect(() => {
    if (mode !== 'tauri') return;
    if (isScoped && (!scopeActive || !scopeRepoPath)) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen('repo-changed', refreshFromWatcher)
      .then((off) => {
        if (disposed) off();
        else unlisten = off;
      })
      .catch((e: unknown) => {
        if (!disposed) setError(String(e));
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [isScoped, scopeActive, scopeRepoPath, mode, refreshFromWatcher]);

  // Outer shell only: stay aware of external repo switches when no scoped tab is overriding.
  useEffect(() => {
    if (mode !== 'tauri' || isScoped) return;
    let disposed = false;
    let unlisten: (() => void) | null = null;
    listen('repo-switched', () => {
      const current = stateGate.begin();
      client
        .refresh()
        .then((payload) => {
          if (current()) setState(payload);
        })
        .catch((e: unknown) => {
          if (current()) setError(String(e));
        });
    })
      .then((off) => {
        if (disposed) off();
        else unlisten = off;
      })
      .catch((e: unknown) => {
        if (!disposed) setError(String(e));
      });
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [isScoped, mode, stateGate]);

  const run = useCallback(
    async <T,>(
      action: () => Promise<T>,
      extract: (result: T) => AppStatePayload | null,
      successMsg?: string,
      notifyTabRepo = false,
    ) => {
      if (operationInFlight.current) {
        notifyAndLog('Another repository operation is still running. Please wait.', 'error');
        return false;
      }
      operationInFlight.current = true;
      stateGate.invalidate();
      setBusy(true);
      setError(null);
      try {
        const result = await action();
        const payload = extract(result);
        if (payload) {
          setState(payload);
          if (isScoped) {
            if (notifyTabRepo) {
              justOpenedPathRef.current = payload.activePath;
              onRepoChangeRef.current?.(payload.activePath, payload);
            } else if (scopeActiveRef.current) {
              onRepoChangeRef.current?.(scopeRepoPathRef.current, payload);
            }
          }
        }
        if (successMsg && payload) notifyAndLog(successMsg, 'success');
        return true;
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setError(message);
        notifyAndLog(message, 'error');
        return false;
      } finally {
        operationInFlight.current = false;
        setBusy(false);
      }
    },
    [isScoped, notifyAndLog, stateGate],
  );

  /** `run` an opening, giving the folder it ended at — what a repository picker reports as the
   * workspace chosen — or false when nothing opened. */
  const runToPath = useCallback(
    async (action: () => Promise<AppStatePayload | null>, successMsg?: string) => {
      let path = '';
      const ok = await run(action, (payload) => {
        path = payload?.activePath ?? '';
        return payload;
      }, successMsg, true);
      return ok && path ? path : false;
    },
    [run],
  );

  const runNet = useCallback(
    async (action: () => Promise<client.NetResultLike>) => {
      if (operationInFlight.current) return false;
      operationInFlight.current = true;
      stateGate.invalidate();
      setBusy(true);
      setError(null);
      let ok = false;
      try {
        const result = await action();
        setNetSummary(result.summary);
        notifyAndLog(result.summary, 'success');
        ok = true;
        const payload = await client.refresh();
        setState(payload);
        if (isScoped && scopeActiveRef.current) {
          onRepoChangeRef.current?.(scopeRepoPathRef.current, payload);
        }
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        setError(message);
        notifyAndLog(message, 'error');
      } finally {
        operationInFlight.current = false;
        setBusy(false);
      }
      return ok;
    },
    [isScoped, notifyAndLog, stateGate],
  );

  const runUnpushed = useCallback(
    async (action: () => Promise<client.UnpushedOutcome>) => {
      const box: { change: client.UnpushedChange | null } = { change: null };
      const ok = await run(action, (outcome) => {
        box.change = outcome.change;
        return outcome.state;
      });
      return ok ? box.change : null;
    },
    [run],
  );

  const value = useMemo<RepositoryContextValue>(
    () => ({
      mode,
      state,
      busy,
      error,
      netSummary,
      toasts,
      notify: notifyAndLog,
      notifications,
      clearNotifications,
      repository: state?.repository ?? null,
      launch,
      syncState,
      openRepository: (path) => run(() => client.openRepository(path), (p) => p, 'Repository opened', true),
      openSshWorkspace: (id, isCurrent) =>
        runToPath(
          async () => {
            try {
              return await client.openSshWorkspace(id);
            } catch (error) {
              if (isCurrent()) throw error;
              return null;
            }
          },
          'Server workspace opened',
        ),
      closeRepository: () => run(() => client.closeRepository(), (payload) => payload, undefined, true),
      pickRepository: async () => {
        if (!client.isTauri()) return false;
        return runToPath(() => client.pickRepository(), 'Repository opened');
      },
      refresh: () => run(() => client.refresh(), (p) => p),
      stage: (paths) =>
        run(() => client.stagePaths(paths), (p) => p, `Staged ${paths.length} file${paths.length === 1 ? '' : 's'}`),
      unstage: (paths) =>
        run(() => client.unstagePaths(paths), (p) => p, `Unstaged ${paths.length} file${paths.length === 1 ? '' : 's'}`),
      discard: (path) => run(() => client.discardFile(path), (p) => p, 'Changes discarded'),
      commit: async (title, body, amend) => {
        return run(
          () => client.commitChanges(title, body, amend),
          (outcome) => outcome.state,
          amend ? 'Commit amended' : 'Commit created',
        );
      },
      stash: (message) => run(() => client.stashChanges(message), (p) => p, 'Changes stashed'),
      stageHunk: (path, hunkIndex) => run(() => client.stageHunk(path, hunkIndex), (p) => p, 'Hunk staged'),
      unstageHunk: (path, hunkIndex) => run(() => client.unstageHunk(path, hunkIndex), (p) => p, 'Hunk unstaged'),
      discardHunk: (path, hunkIndex) => run(() => client.discardHunk(path, hunkIndex), (p) => p, 'Hunk discarded'),
      stageLines: (path, side, selectedOld, selectedNew) =>
        run(
          () => client.stageLines(path, side, selectedOld, selectedNew),
          (p) => p,
          side === 'staged' ? 'Selected lines unstaged' : 'Selected lines staged',
        ),
      cloneRepo: (url, target) => runToPath(() => client.cloneRepo(url, target), 'Repository cloned'),
      rebaseOnto: (base) => run(() => client.rebaseOnto(base), (p) => p, `Rebased onto ${base}`),
      interactiveRebase: (base, steps) =>
        run(
          () => client.interactiveRebase(base, steps),
          (p) => p,
          `Rebase applied: ${steps.length} commit${steps.length === 1 ? '' : 's'} replayed`,
        ),
      resetCommit: (branch, headOid, target, mode) =>
        run(() => client.resetCommit(branch, headOid, target, mode), (payload) => payload, `Reset ${branch} to ${target.slice(0, 7)}`),
      squashCommits: (branch, headOid, oids, message) =>
        run(() => client.squashCommits(branch, headOid, oids, message), (payload) => payload, 'Commits squashed'),
      startCommitEdit: (branch, headOid, oid) =>
        run(() => client.startCommitEdit(branch, headOid, oid), (payload) => payload),
      continueCommitEdit: () =>
        run(() => client.continueCommitEdit(), (payload) => {
          if (!payload.repository?.commitEdit) notifyAndLog('Commit edit complete', 'success');
          return payload;
        }),
      abortRebase: () => run(() => client.abortRebase(), (p) => p, 'Rebase aborted'),
      revertCommit: (oid) => run(() => client.revertCommit(oid), (p) => p, 'Commit reverted'),
      cherryPick: (oid) => run(() => client.cherryPick(oid), (p) => p, 'Commit cherry-picked'),
      duplicateCommit: (source, destination, oid) =>
        run(() => client.duplicateCommit(source, destination, oid), (p) => p, `Duplicated ${oid.slice(0, 7)} onto ${destination}`),
      duplicateCommitResolved: (source, destination, oid, destinationOid, resolutions) =>
        run(
          () => client.duplicateCommitResolved(source, destination, oid, destinationOid, resolutions),
          (p) => p,
          `Duplicated ${oid.slice(0, 7)} onto ${destination} with ${resolutions.length} resolved file${resolutions.length === 1 ? '' : 's'}`,
        ),
      mergeBranch: (branch, strategy) => run(() => client.mergeBranch(branch, strategy), (p) => p, `Merged ${branch}`),
      mergeAbort: () => run(() => client.mergeAbort(), (p) => p, 'Merge aborted'),
      conflictContinue: () => run(() => client.conflictContinue(), (p) => p, 'Conflicts resolved — operation finished'),
      conflictAbort: () => run(() => client.conflictAbort(), (p) => p, 'Operation aborted'),
      stashApply: (index) => run(() => client.stashApply(index), (p) => p, 'Stash applied'),
      stashPop: (index) => run(() => client.stashPop(index), (p) => p, 'Stash popped'),
      stashDrop: (index) => run(() => client.stashDrop(index), (p) => p, 'Stash dropped'),
      createTag: (name) => run(() => client.createTag(name), (p) => p, `Tag "${name}" created`),
      deleteTag: (name) => run(() => client.deleteTag(name), (p) => p, `Tag "${name}" deleted`),
      createBranch: (name, checkout) =>
        run(
          () => client.createBranch(name, checkout),
          (p) => p,
          checkout ? `Switched to new branch "${name}"` : `Branch "${name}" created`,
        ),
      checkoutBranch: (name) => run(() => client.checkoutBranch(name), (p) => p, `Switched to "${name}"`),
      checkoutRemoteBranch: (remote, name) =>
        run(() => client.checkoutRemoteBranch(remote, name), (p) => p, `Switched to "${name}" (tracking ${remote}/${name})`),
      checkoutTag: (name) => run(() => client.checkoutTag(name), (p) => p, `Checked out tag "${name}" (detached HEAD)`),
      deleteBranch: (name) => run(() => client.deleteBranch(name), (p) => p, `Branch "${name}" deleted`),
      fetchRemote: () => runNet(() => client.gitFetch()),
      pullRemote: () => runNet(() => client.gitPull()),
      pushRemote: () => runNet(() => client.gitPush()),
      undoUnpushed: (headOid, oid) => runUnpushed(() => client.undoUnpushedCommits(headOid, oid)),
      dropUnpushed: (headOid, oid) => runUnpushed(() => client.dropUnpushedCommit(headOid, oid)),
      redoUnpushed: (headOid, restore) => runUnpushed(() => client.redoUnpushedChange(headOid, restore)),
    }),
    [mode, state, busy, error, netSummary, toasts, launch, run, runToPath, runNet, runUnpushed, notifyAndLog, notifications, clearNotifications, syncState],
  );

  return <RepositoryContext.Provider value={value}>{children}</RepositoryContext.Provider>;
}

export function useRepository(): RepositoryContextValue {
  const context = useContext(RepositoryContext);
  if (!context) {
    throw new Error('useRepository must be used within a RepositoryProvider');
  }
  return context;
}
