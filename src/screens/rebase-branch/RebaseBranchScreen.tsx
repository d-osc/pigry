import { CommitAccordionButton } from '../commit-preview/CommitAccordionButton';
import { CommitFilters, CommitSortSelect, CommitSearch } from '../commit-preview/CommitListControls';
import { browseCommits, useCommitTimeRange, type CommitSort } from '../commit-preview/commitList';
import { useCommitDetails } from '../commit-preview/CommitDetailsHost';
/** Rebase Branch screen — replay the current branch onto another branch.
 * Pick a base, optionally edit the plan (reorder / squash / drop), then
 * rebase. A conflicted rebase surfaces its files with an abort action. */
import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, CircleAlert, History, Undo2 } from 'lucide-react';
import { CommitSyncIcon } from '../../lib/CommitSyncIcon';
import { shareCommitWithChat } from '../../lib/chatBridge';
import { AuthorAvatar, useCommitAvatars } from '../../lib/AuthorAvatar';
import { useRepository } from '../../hooks/useRepository';
import {
  abortRebase,
  getBranchCommits,
  getCommitHistory,
  interactiveRebase,
  mergeStatus,
  rebaseOnto,
} from '../../lib/tauriClient';
import type { RebaseAction, RebaseStep } from '../../types/repository';
import { relativeTime } from '../../lib/relativeTime';
import './RebaseBranchScreen.css';

interface PlanRow {
  oid: string;
  shortOid: string;
  summary: string;
  authorName: string;
  authorEmail?: string;
  authorInitials?: string;
  timeSeconds: number;
  /** True when the commit is reachable from a remote branch (on the cloud). */
  pushed: boolean;
  action: RebaseAction;
}

/** Plan load result, tagged with the base/head it was computed for so a
 * switch renders as "loading" instead of showing the previous branch's rows. */
interface PlanState {
  base: string;
  head: string;
  rows: PlanRow[];
  error: string | null;
}

const NEXT_ACTION: Record<RebaseAction, RebaseAction> = {
  pick: 'squash',
  squash: 'drop',
  drop: 'pick',
};

export function RebaseBranchScreen() {
  const details = useCommitDetails();
  const { repository, refresh, notify } = useRepository();
  const avatarMap = useCommitAvatars();
  const currentBranch = repository?.currentBranch ?? '';
  const rebaseRunning = repository?.rebaseInProgress ?? false;
  const headOid = repository?.headOid ?? '';
  const others = (repository?.branches ?? []).filter((b) => !b.isHead);

  /** The chosen base branch; falls back to the first other branch. */
  const [baseBranch, setBaseBranch] = useState('');
  const base = baseBranch || others[0]?.name || '';
  const [plan, setPlan] = useState<PlanState | null>(null);
  /** Conflicted files for the rebase mid-flight (null = none loaded). */
  const [conflictFiles, setConflictFiles] = useState<string[] | null>(null);
  const [running, setRunning] = useState(false);

  const [sort, setSort] = useState<CommitSort>('replay');
  const [account, setAccount] = useState('');
  const { range, setRange, cutoff } = useCommitTimeRange();
  const [query, setQuery] = useState('');

  const planCurrent = plan !== null && plan.base === base && plan.head === headOid;
  const rows = planCurrent ? plan.rows : null;
  const planError = planCurrent ? plan.error : null;
  const isReplayView = sort === 'replay' && !query.trim() && !account && range === 'all';
  const visibleRows = browseCommits((rows ?? []).map((row, index) => ({ ...row, index })), sort, query, account, cutoff);
  const planValid = rows !== null && rows.length > 0 && rows[rows.length - 1].action !== 'squash';

  // The plan is the commits between the base branch and HEAD (base excluded),
  // newest first — the same rows the commit-graph rebase modal edits. The
  // base tip comes from its own branch history; when the branches diverged
  // (or the tip is outside the loaded history window) the tip has no position
  // in HEAD's listing and the editable plan is unavailable — the plain rebase
  // still works, git only replays HEAD's side.
  useEffect(() => {
    if (!base) return;
    let cancelled = false;
    Promise.all([getCommitHistory(false), getBranchCommits(base)])
      .then(([history, branchHistory]) => {
        if (cancelled) return;
        const tip = branchHistory.commits[0]?.oid ?? '';
        const index = tip ? history.commits.findIndex((c) => c.oid === tip) : -1;
        if (index === -1) {
          setPlan({
            base,
            head: headOid,
            rows: [],
            error: `${base} is outside the loaded history of ${currentBranch || 'HEAD'} — the branches may have diverged. The plain rebase still works.`,
          });
          return;
        }
        setPlan({
          base,
          head: headOid,
          rows: history.commits.slice(0, index).map((row) => ({
            oid: row.oid,
            shortOid: row.shortOid,
            summary: row.summary,
            authorName: row.authorName,
            authorEmail: row.authorEmail,
            authorInitials: row.authorInitials,
            timeSeconds: row.timeSeconds,
            pushed: row.pushed,
            action: 'pick' as RebaseAction,
          })),
          error: null,
        });
      })
      .catch(() => {
        if (!cancelled) {
          setPlan({ base, head: headOid, rows: [], error: 'Could not load the commit history for the rebase plan.' });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [base, headOid, currentBranch]);

  // A rebase left mid-flight (started here or in a terminal) — load its
  // conflicted files for the abort card.
  useEffect(() => {
    if (!rebaseRunning) return;
    let cancelled = false;
    mergeStatus()
      .then((status) => {
        if (!cancelled) setConflictFiles(status.conflicted);
      })
      .catch(() => {
        if (!cancelled) setConflictFiles([]);
      });
    return () => {
      cancelled = true;
    };
  }, [rebaseRunning]);

  const move = (index: number, delta: number) => {
    setPlan((prev) => {
      if (!prev || prev.base !== base || prev.head !== headOid) return prev;
      const target = index + delta;
      if (target < 0 || target >= prev.rows.length) return prev;
      const nextRows = [...prev.rows];
      [nextRows[index], nextRows[target]] = [nextRows[target], nextRows[index]];
      return { ...prev, rows: nextRows };
    });
  };

  const cycleAction = (index: number) => {
    setPlan((prev) => {
      if (!prev || prev.base !== base || prev.head !== headOid) return prev;
      const nextRows = [...prev.rows];
      const row = nextRows[index];
      // The oldest selected row cannot squash into the base — cycle pick/drop only.
      const nextAction =
        index === nextRows.length - 1 && row.action === 'pick' ? 'drop' : NEXT_ACTION[row.action];
      nextRows[index] = { ...row, action: nextAction };
      return { ...prev, rows: nextRows };
    });
  };

  /** Click a plan row — dock the file changes of its commit under the screen. */
  const showCommit = (row: PlanRow) => {
    details.show(row.oid);
    if (details.oid !== row.oid) shareCommitWithChat({ oid: row.oid, summary: row.summary });
  };

  const handleRebaseError = async (error: unknown) => {
    const messageText = error instanceof Error ? error.message : String(error);
    if (messageText.includes('CONFLICT') || messageText.includes('could not apply')) {
      try {
        const status = await mergeStatus();
        setConflictFiles(status.conflicted);
      } catch {
        setConflictFiles([]);
      }
      notify('Rebase conflicts — resolve the files or abort', 'error');
    } else {
      notify(messageText, 'error');
    }
    // The failed rebase may still be mid-flight on the git side; a refresh
    // flips rebaseInProgress so the conflict card and banner appear.
    refresh();
  };

  const doRebase = async () => {
    if (running || rebaseRunning || !base) return;
    setRunning(true);
    try {
      await rebaseOnto(base);
      notify(`Rebased ${currentBranch || 'HEAD'} onto ${base}`, 'success');
      refresh();
    } catch (error) {
      await handleRebaseError(error);
    } finally {
      setRunning(false);
    }
  };

  const doInteractive = async () => {
    if (running || rebaseRunning || !base || !planValid || rows === null) return;
    // Display order is newest first; the todo list git applies is the reverse.
    const steps: RebaseStep[] = [...rows].reverse().map(({ oid, action }) => ({ oid, action }));
    setRunning(true);
    try {
      await interactiveRebase(base, steps);
      notify(
        `Rebase applied: ${steps.length} commit${steps.length === 1 ? '' : 's'} replayed`,
        'success',
      );
      refresh();
    } catch (error) {
      await handleRebaseError(error);
    } finally {
      setRunning(false);
    }
  };

  const doAbort = async () => {
    try {
      await abortRebase();
      notify('Rebase aborted — branch restored', 'success');
      setConflictFiles(null);
      refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    }
  };

  const hasOthers = others.length > 0;

  return (
    <div className="rb-screen">
      <section className="rb__header">
        <span className="rb__branch">
          <History size={13} strokeWidth={1.5} />
          replays {currentBranch || 'the current branch'} onto the branch you pick — rewrite
          history before pushing
        </span>
      </section>

      {rebaseRunning && (
        <section className="rb__conflict">
          <p className="rb__conflict-title">
            <CircleAlert size={13} strokeWidth={1.5} />
            Rebase in progress on {currentBranch || 'the current branch'}
          </p>
          {conflictFiles !== null && conflictFiles.length > 0 && (
            <ul className="rb__conflict-files">
              {conflictFiles.map((file) => (
                <li key={file} className="rb__conflict-file">
                  {file}
                </li>
              ))}
            </ul>
          )}
          <div className="rb__conflict-actions">
            <button type="button" className="rb__abort-btn" onClick={() => void doAbort()}>
              <Undo2 size={12} strokeWidth={1.5} />
              Abort rebase
            </button>
            <span className="rb__conflict-hint">
              resolve the files in Working changes, then continue in a terminal — or abort to
              restore the branch
            </span>
          </div>
        </section>
      )}

      <section className="rb__browse">
        <h4 className="rb__section-title">Base branch</h4>
        <div className="rb__branch-row">
          <label className="rb__branch-label">
            Rebase {currentBranch || 'HEAD'} onto
            <select
              className="rb__branch-select"
              value={base}
              disabled={!hasOthers || rebaseRunning}
              onChange={(event) => setBaseBranch(event.target.value)}
            >
              {hasOthers ? (
                others.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name}
                  </option>
                ))
              ) : (
                <option value="">no other branches</option>
              )}
            </select>
          </label>
        </div>

        <h4 className="rb__section-title">
          Commits to replay{rows !== null ? ` (${rows.length})` : ''}
        </h4>
        {rows === null && !planError && <p className="rb__empty">Loading commits…</p>}
        {planError && <p className="rb__plan-error">{planError}</p>}
        {rows !== null && rows.length === 0 && !planError && (
          <p className="rb__empty">
            No commits between {base} and HEAD — nothing to rebase.
          </p>
        )}
        {!!rows?.length && (
          <div className="commit-list-controls">
            <CommitSearch query={query} onChange={setQuery} />
            <CommitFilters commits={rows} account={account} range={range}
              onAccountChange={setAccount}
              onRangeChange={setRange} />
            <CommitSortSelect sort={sort} onChange={setSort} replay />
            {!isReplayView && <button type="button" className="outline-button" onClick={() => {
              setSort('replay');
              setQuery('');
              setAccount('');
              setRange('all');
            }}>Show replay order</button>}
          </div>
        )}
        {!!rows?.length && !visibleRows.length && <p className="rb__empty" role="status">No commits match the search.</p>}
        {rows !== null && visibleRows.length > 0 && (
          <ul className="rb__list commit-accordion__list">
            {visibleRows.map(row => (
              <li
                key={row.oid}
                className={`rb__row${row.action === 'drop' ? ' rb__row--drop' : ''}${details.oid === row.oid ? ' rb__row--open' : ''}`}
              >
                <button
                  type="button"
                  className="rb__action"
                  onClick={() => cycleAction(row.index)}
                  title="Click to cycle pick → squash → drop"
                  data-action={row.action}
                >
                  {row.action}
                </button>
                <CommitAccordionButton expanded={details.oid === row.oid}
                  className="rb__row-main"
                  data-commit-oid={row.oid}
                  title={details.oid === row.oid ? 'Collapse commit' : 'Show file changes'}
                  onClick={() => showCommit(row)}
                >
                  <span className="rb__oid">{row.shortOid}</span>
                  <span className="rb__summary" title={row.summary}>
                    {row.summary}
                  </span>
                  <AuthorAvatar row={row} avatarMap={avatarMap} />
                  {Number.isFinite(row.timeSeconds) && (
                    <span
                      className="rb__meta"
                      title={new Date(row.timeSeconds * 1000).toLocaleString()}
                    >
                      {row.authorName} · {relativeTime(row.timeSeconds)}
                    </span>
                  )}
                  <CommitSyncIcon pushed={row.pushed} />
                </CommitAccordionButton>
                {isReplayView && <span className="rb__move">
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => move(row.index, -1)}
                    disabled={row.index === 0}
                    aria-label="Move commit up (applied later)"
                  >
                    <ArrowUp size={11} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    onClick={() => move(row.index, 1)}
                    disabled={row.index === rows.length - 1}
                    aria-label="Move commit down (applied earlier)"
                  >
                    <ArrowDown size={11} />
                  </button>
                </span>}
              </li>
            ))}
          </ul>
        )}

        <div className="rb__actions">
          <button
            type="button"
            className="rb__rebase-btn"
            disabled={!hasOthers || !base || running || rebaseRunning}
            onClick={() => void doRebase()}
          >
            <History size={13} strokeWidth={1.5} />
            {running ? 'Rebasing…' : `Rebase onto ${base || '…'}`}
          </button>
          <button
            type="button"
            className="rb__plan-btn"
            disabled={!planValid || running || rebaseRunning}
            title="Apply the edited plan (reorder / squash / drop)"
            onClick={() => void doInteractive()}
          >
            Start rebase with plan
          </button>
        </div>
        <p className="rb__hint">
          Click the action chip to cycle pick → squash → drop. Use Replay order to reorder commits with the arrows. The plain rebase
          replays every commit untouched. Cloud = pushed to a remote; disk = local only.
        </p>
      </section>
    </div>
  );
}
