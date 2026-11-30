import { useScopedState } from '../../hooks/useScopedState';
/** Push Commits screen — the local commits waiting for the upstream, each
 * expandable with its message and files, files open as before/after compares,
 * plus the push action itself. The list sorts by date (toggle) and reveals
 * older commits in batches. Each unpushed commit can be undone (soft reset,
 * changes kept) or dropped (changes discarded), with a Redo afterwards. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CommitPreviewList } from '../commit-preview/CommitPreviewList';
import {
  ArrowDown, ArrowUp, ArrowUpCircle, CheckCircle2, CloudUpload, GitBranch, Redo2, Trash2, Undo2, X,
} from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { CanvasContextMenu, type CanvasMenuEntry } from '../../app/CanvasContextMenu';
import {
  pushPreview,
  type PushPreview,
  type PushPreviewCommit,
  type UnpushedChange,
} from '../../lib/tauriClient';
import './PushCommitsScreen.css';
import { canPushPreview, commitCount, isDiverged, parsePushSort, pushErrorMessage, undoCount } from './pushState';

/** A destructive or multi-commit action waiting for the user's confirmation. */
interface PendingAction {
  kind: 'undo' | 'undo-all' | 'drop';
  commit: PushPreviewCommit | null;
  count: number;
}

/** The last undo or drop, kept so it can be redone while HEAD stays put. */
interface LastChange {
  kind: 'undo' | 'drop';
  change: UnpushedChange;
  commit: PushPreviewCommit | null;
}

const PAGE_SIZE = 40;
const SORT_KEY = 'pigry:push-sort-v2'; // v2: resets stale persisted orders

function loadSortDir(): 'desc' | 'asc' {
  try {
    return parsePushSort(localStorage.getItem(SORT_KEY));
  } catch {
    // corrupt cache — default
  }
  return 'desc';
}

export function PushCommitsScreen() {
  const {
    repository, pushRemote, busy, notify, undoUnpushed, dropUnpushed, redoUnpushed, rebaseOnto, mergeBranch,
  } = useRepository();
  const headOid = repository?.headOid ?? '';
  const [reload, setReload] = useState(0);
  const previewScope = `${headOid}:${repository?.localPath}:${repository?.currentBranch}:${reload}`;
  const [preview, setPreview] = useScopedState<PushPreview | null>(previewScope, null);
  const [pushing, setPushing] = useState(false);
  const [previewError, setPreviewError] = useScopedState<string | null>(previewScope, null);
  /** Commit list order — newest first by default, toggle to oldest first. */
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>(loadSortDir);
  /** How many commits are shown before "Show more". */
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  /** Commit search — sha, message, or author. */
  const [commitQuery, setCommitQuery] = useState('');
  /** Confirmation and right-click menu belong to the HEAD they were opened on. */
  const [pending, setPending] = useScopedState<PendingAction | null>(previewScope, null);
  const [menu, setMenu] = useScopedState<{ x: number; y: number; commit: PushPreviewCommit } | null>(previewScope, null);
  const [lastChange, setLastChange] = useState<LastChange | null>(null);
  const [acting, setActing] = useState(false);
  const closeMenu = useCallback(() => setMenu(null), [setMenu]);

  useEffect(() => {
    try {
      localStorage.setItem(SORT_KEY, sortDir);
    } catch {
      // storage full — skip persist
    }
  }, [sortDir]);

  // Reload whenever HEAD moves or the screen remounts.
  useEffect(() => {
    let cancelled = false;
    pushPreview()
      .then((result) => {
        if (!cancelled) setPreview(result);
      })
      .catch((error: unknown) => {
        if (!cancelled) setPreviewError(pushErrorMessage(error));
      });
    return () => {
      cancelled = true;
    };
  }, [headOid, repository?.localPath, repository?.currentBranch, reload, setPreview, setPreviewError]);

  const doPush = async () => {
    if (pushing || busy) return;
    setPushing(true);
    try {
      if (!(await pushRemote())) return;
      setReload((value) => value + 1);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    } finally {
      setPushing(false);
    }
  };

  /** Search + date-sorted view of the unpushed commits. The backend walk
   * delivers oldest-first, so BOTH directions sort explicitly — desc puts
   * the newest commit on top. */
  const sortedCommits = useMemo(() => {
    const commits = preview?.commits ?? [];
    const query = commitQuery.trim().toLowerCase();
    const filtered = query
      ? commits.filter(
          (commit) =>
            commit.oid.toLowerCase().includes(query) ||
            commit.shortOid.toLowerCase().includes(query) ||
            commit.summary.toLowerCase().includes(query) ||
            commit.authorName.toLowerCase().includes(query),
        )
      : commits;
    return [...filtered].sort((a, b) =>
      sortDir === 'asc' ? a.timeSeconds - b.timeSeconds : b.timeSeconds - a.timeSeconds,
    );
  }, [preview, sortDir, commitQuery]);
  const shownCommits = sortedCommits.slice(0, visibleCount);
  const hasMore = sortedCommits.length > visibleCount;

  if (!preview) {
    return (
      <div className="push-screen">
        {previewError ? (
          <section className="push__load-error" role="alert">
            <h2>Could not load push preview</h2>
            <p>{previewError}</p>
            <button type="button" className="outline-button" onClick={() => setReload((value) => value + 1)}>
              Try again
            </button>
          </section>
        ) : <p className="push__empty" role="status">Loading push preview…</p>}
      </div>
    );
  }

  const hasUpstream = preview.upstream !== null;
  const upToDate = hasUpstream && preview.ahead === 0;
  const canPush = hasUpstream && preview.ahead > 0;
  const locked = pushing || busy || acting;
  const upstream = hasUpstream ? repository?.upstream ?? null : null;
  const diverged = isDiverged(upstream);
  // Redo stays safe only while HEAD is exactly where the undo left it.
  const redoable = lastChange !== null && lastChange.change.newHead === headOid;

  const undo = async (commit: PushPreviewCommit | null) => {
    setPending(null);
    setActing(true);
    try {
      const change = await undoUnpushed(headOid, commit?.oid ?? null);
      if (!change) return;
      // Undos in a row redo together: a soft reset back to the first old HEAD restores them all.
      const chained = redoable && lastChange.kind === 'undo'
        ? { ...change, oldHead: lastChange.change.oldHead, count: lastChange.change.count + change.count }
        : change;
      setLastChange({ kind: 'undo', change: chained, commit });
      notify(`Undone ${commitCount(change.count)} — the changes are staged in Working changes`);
    } finally {
      setActing(false);
    }
  };

  const dropCommit = async (commit: PushPreviewCommit) => {
    setPending(null);
    setActing(true);
    try {
      const change = await dropUnpushed(headOid, commit.oid);
      if (!change) return;
      setLastChange({ kind: 'drop', change, commit });
      notify(`Dropped ${commit.shortOid} — its changes were discarded`);
    } finally {
      setActing(false);
    }
  };

  const redo = async () => {
    if (!lastChange) return;
    setActing(true);
    try {
      const change = await redoUnpushed(headOid, lastChange.change.oldHead);
      if (!change) return;
      setLastChange(null);
      notify(lastChange.kind === 'drop'
        ? `Restored ${lastChange.commit?.shortOid ?? 'the dropped commit'}`
        : `Redone — ${commitCount(lastChange.change.count)} restored`);
    } finally {
      setActing(false);
    }
  };

  /** Undoing only the newest commit needs no confirmation — Redo covers it. */
  const requestUndo = (commit: PushPreviewCommit) => {
    const count = undoCount(preview.commits, commit.oid);
    if (count <= 1) void undo(commit);
    else setPending({ kind: 'undo', commit, count });
  };
  const requestDrop = (commit: PushPreviewCommit) => setPending({ kind: 'drop', commit, count: 1 });
  const requestUndoAll = () => setPending({ kind: 'undo-all', commit: null, count: preview.ahead });

  const menuEntries = (commit: PushPreviewCommit): CanvasMenuEntry[] => {
    const count = undoCount(preview.commits, commit.oid);
    return [
      {
        label: count > 1 ? `Undo ${commitCount(count)} (keep changes)` : 'Undo commit (keep changes)',
        onSelect: () => requestUndo(commit),
        disabled: locked,
      },
      { label: 'Drop commit (discard changes)', onSelect: () => requestDrop(commit), danger: true, disabled: locked },
      { separator: true },
      { label: `Undo all ${commitCount(preview.ahead)} (keep changes)`, onSelect: requestUndoAll, disabled: locked },
    ];
  };

  return (
    <div className="push-screen">
      <section className="push__section push__header">
        <div className="push__title-row">
          <h3 className="push__title">
            <CloudUpload size={14} strokeWidth={1.5} />
            Push Commits
          </h3>
          <span className="push__branch">
            {preview.branch} {hasUpstream ? `→ ${preview.upstream}` : '→ (no upstream yet)'}
          </span>
        </div>
        <button
          type="button"
          className="push__push-btn"
          disabled={pushing || busy || !canPushPreview(preview.upstream, preview.ahead)}
          title={
            hasUpstream
              ? `Push ${preview.ahead} commit${preview.ahead === 1 ? '' : 's'} to ${preview.upstream}`
              : `Publish ${preview.branch} — pushes and sets upstream`
          }
          onClick={() => void doPush()}
        >
          <ArrowUpCircle size={14} strokeWidth={1.5} />
          {pushing
            ? 'Pushing…'
            : hasUpstream
              ? `Push ${preview.ahead} commit${preview.ahead === 1 ? '' : 's'}`
              : 'Publish branch'}
        </button>
      </section>

      {diverged && upstream && (
        <section className="push__section push__diverged" role="note" aria-label="Branch has diverged">
          <p className="push__notice-text">
            <GitBranch size={13} strokeWidth={1.5} />
            <span>
              {preview.branch} has diverged from {upstream.name}: {commitCount(upstream.ahead)} here and{' '}
              {commitCount(upstream.behind)} only on the remote. A push will be rejected and a fast-forward pull
              can not apply — bring the remote commits in first, or undo your local commits below.
            </span>
          </p>
          <div className="push__notice-actions">
            <button
              type="button"
              className="outline-button"
              disabled={locked}
              title={`Replay your ${commitCount(upstream.ahead)} on top of ${upstream.name}`}
              onClick={() => void rebaseOnto(upstream.name)}
            >
              Rebase onto {upstream.name}
            </button>
            <button
              type="button"
              className="outline-button"
              disabled={locked}
              title={`Create a merge commit that joins ${upstream.name} into ${preview.branch}`}
              onClick={() => void mergeBranch(upstream.name, 'no-ff')}
            >
              Merge {upstream.name}
            </button>
          </div>
        </section>
      )}

      {redoable && lastChange && (
        <section className="push__section push__redo" role="status" aria-label="Undo result">
          <p className="push__notice-text">
            {lastChange.kind === 'drop' ? <Trash2 size={13} strokeWidth={1.5} /> : <Undo2 size={13} strokeWidth={1.5} />}
            <span>
              {lastChange.kind === 'drop'
                ? `Dropped ${lastChange.commit?.shortOid ?? 'commit'} — its changes were discarded.`
                : `Undone ${commitCount(lastChange.change.count)} — the changes are staged in Working changes.`}
              {' '}The old commits stay in git reflog too.
            </span>
          </p>
          <div className="push__notice-actions">
            <button type="button" className="outline-button" disabled={locked} onClick={() => void redo()}>
              <Redo2 size={12} strokeWidth={1.6} /> Redo
            </button>
            <button
              type="button"
              className="push__icon-btn"
              aria-label="Dismiss"
              title="Dismiss"
              onClick={() => setLastChange(null)}
            >
              <X size={12} strokeWidth={1.6} />
            </button>
          </div>
        </section>
      )}

      {pending && (
        <section
          className={`push__section push__confirm${pending.kind === 'drop' ? ' is-danger' : ''}`}
          role="alertdialog"
          aria-label={pending.kind === 'drop' ? 'Confirm drop' : 'Confirm undo'}
        >
          {pending.kind === 'drop' && pending.commit ? (
            <>
              <h4>Drop {pending.commit.shortOid}?</h4>
              <p>
                Removes “{pending.commit.summary}” from {preview.branch} and <strong>discards its changes</strong>.
                Later commits are kept. If a later commit depends on it, or your working changes overlap,
                nothing is changed. You can Redo right after.
              </p>
            </>
          ) : (
            <>
              <h4>
                {pending.kind === 'undo-all'
                  ? `Undo all ${commitCount(pending.count)}?`
                  : `Undo ${commitCount(pending.count)}?`}
              </h4>
              <p>
                {pending.kind === 'undo-all' || !pending.commit
                  ? `Every unpushed commit on ${preview.branch} is undone`
                  : `Undoing ${pending.commit.shortOid} also undoes the ${commitCount(pending.count - 1)} made after it`}
                {' '}— {commitCount(pending.count)} in all. Their changes stay staged in Working changes; nothing is lost.
              </p>
            </>
          )}
          <div className="push__notice-actions">
            <button
              type="button"
              className={pending.kind === 'drop' ? 'push__danger-btn' : 'outline-button'}
              disabled={locked}
              onClick={() => {
                if (pending.kind === 'drop' && pending.commit) void dropCommit(pending.commit);
                else void undo(pending.kind === 'undo-all' ? null : pending.commit);
              }}
            >
              {pending.kind === 'drop' ? 'Drop commit' : `Undo ${commitCount(pending.count)}`}
            </button>
            <button type="button" className="outline-button" onClick={() => setPending(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}

      {!hasUpstream && (
        <section className="push__section">
          <p className="push__empty">
            {preview.branch} has no upstream yet — publishing pushes the branch and sets{' '}
            {`origin/${preview.branch}`} as its upstream.
          </p>
        </section>
      )}

      {hasUpstream && upToDate && (
        <section className="push__section push__up-to-date">
          <p className="push__empty">
            <CheckCircle2 size={13} strokeWidth={1.5} /> Everything is pushed — {preview.branch} is
            up to date with {preview.upstream}.
          </p>
        </section>
      )}

      {canPush && (
        <section className="push__section">
          <div className="push__list-head">
            <h3 className="push__section-title">
              Commits to push ({preview.ahead}
              {commitQuery.trim() && ` · ${sortedCommits.length} match`})
            </h3>
            <span className="push__list-tools">
            <button
              type="button"
              className="push__sort-btn"
              disabled={locked}
              title={`Undo all ${commitCount(preview.ahead)} — the changes stay in Working changes`}
              onClick={requestUndoAll}
            >
              <Undo2 size={11} strokeWidth={1.6} />
              Undo all
            </button>
            <button
              type="button"
              className="push__sort-btn"
              title={sortDir === 'desc' ? 'Newest first — click for oldest first' : 'Oldest first — click for newest first'}
              onClick={() => {
                setSortDir(sortDir === 'desc' ? 'asc' : 'desc');
                setVisibleCount(PAGE_SIZE);
              }}
            >
              {sortDir === 'desc' ? (
                <>
                  <ArrowDown size={11} strokeWidth={1.6} />
                  Newest first
                </>
              ) : (
                <>
                  <ArrowUp size={11} strokeWidth={1.6} />
                  Oldest first
                </>
              )}
            </button>
            </span>
          </div>
          <input
            type="text"
            className="push__search"
            placeholder="Search commits — sha, message, or author"
            value={commitQuery}
            onChange={(event) => {
              setCommitQuery(event.target.value);
              setVisibleCount(PAGE_SIZE);
            }}
          />
          <CommitPreviewList
            key={previewScope}
            commits={shownCommits}
            source="Push Commits"
            onRowContextMenu={(commit, event) => setMenu({ x: event.clientX, y: event.clientY, commit })}
            renderActions={(commit) => {
              const count = undoCount(preview.commits, commit.oid);
              return (
                <>
                  <button
                    type="button"
                    className="push__icon-btn"
                    aria-label={`Undo commit ${commit.shortOid}`}
                    title={count > 1
                      ? `Undo ${commit.shortOid} and the ${commitCount(count - 1)} after it — changes stay in Working changes`
                      : `Undo ${commit.shortOid} — its changes go back to Working changes`}
                    disabled={locked}
                    onClick={() => requestUndo(commit)}
                  >
                    <Undo2 size={13} strokeWidth={1.6} />
                  </button>
                  <button
                    type="button"
                    className="push__icon-btn is-danger"
                    aria-label={`Drop commit ${commit.shortOid}`}
                    title={`Drop ${commit.shortOid} — remove it and discard its changes, keep later commits`}
                    disabled={locked}
                    onClick={() => requestDrop(commit)}
                  >
                    <Trash2 size={13} strokeWidth={1.6} />
                  </button>
                </>
              );
            }}
          />
          {hasMore && (
            <button
              type="button"
              className="push__show-more"
              onClick={() => setVisibleCount((count) => count + PAGE_SIZE)}
            >
              Show more — {sortedCommits.length - visibleCount} older commits
            </button>
          )}
        </section>
      )}
      {menu && (
        <CanvasContextMenu
          x={menu.x}
          y={menu.y}
          entries={menuEntries(menu.commit)}
          label={`Commit ${menu.commit.shortOid} actions`}
          onClose={closeMenu}
        />
      )}
    </div>
  );
}
