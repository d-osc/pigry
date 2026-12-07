import { CommitAccordionButton } from '../commit-preview/CommitAccordionButton';
import { CommitFilters, CommitSortSelect } from '../commit-preview/CommitListControls';
import { browseCommits, useCommitTimeRange, type CommitSort } from '../commit-preview/commitList';
import { useCommitDetails } from '../commit-preview/CommitDetailsHost';
/** Shared screen behind Cherry Pick and Revert commit — browse recent commits, inspect one, and apply an action to
 * it on the current branch. Conflicted runs surface the conflicted files with an abort action. */
import { useEffect, useState } from 'react';
import { CircleAlert, Undo2, type LucideIcon } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { getBranchCommits, getCommitHistory, mergeStatus } from '../../lib/tauriClient';
import type { CommitRow } from '../../types/repository';
import { relativeTime } from '../../lib/relativeTime';
import { CommitSyncIcon } from '../../lib/CommitSyncIcon';
import { AuthorAvatar, useCommitAvatars } from '../../lib/AuthorAvatar';
import { shareCommitWithChat } from '../../lib/chatBridge';
import './CherryPickScreen.css';

const MAX_ROWS = 40;

/** What differs between the screens that share this layout. */
export interface CommitActionConfig {
  title: string;
  Icon: LucideIcon;
  /** Header hint, given the checked-out branch name. */
  subtitle: (branch: string) => string;
  /** Browse only the checked-out branch (a revert needs a commit reachable from HEAD). */
  currentBranchOnly?: boolean;
  actionLabel: (shortOid: string) => string;
  actionBusyLabel: string;
  actionTooltip: (shortOid: string, branch: string) => string;
  mergeTooltip: string;
  success: (shortOid: string) => string;
  run: (oid: string) => Promise<unknown>;
  conflictTitle: string;
  conflictNotice: string;
  conflictHint: string;
  isConflict: (message: string) => boolean;
  abortLabel: string;
  abortDone: string;
  abort: () => Promise<unknown>;
}

export function CommitActionScreen({ config }: { config: CommitActionConfig }) {
  const { Icon } = config;
  const { repository, refresh, notify } = useRepository();
  const details = useCommitDetails();
  const avatarMap = useCommitAvatars();
  const headOid = repository?.headOid ?? '';
  const currentBranch = repository?.currentBranch ?? '';
  const [rows, setRows] = useState<CommitRow[]>([]);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<CommitSort>('newest');
  const [account, setAccount] = useState('');
  const { range, setRange, cutoff } = useCommitTimeRange();
  /** '' = every branch (full history); otherwise a branch ref to browse. */
  const [branchFilter, setBranchFilter] = useState('');
  /** How many rows are shown before "Show more" (search shows all matches). */
  const [visibleCount, setVisibleCount] = useState(MAX_ROWS);
  const [picking, setPicking] = useState(false);
  const [conflicted, setConflicted] = useState<string[] | null>(null);
  const matchingRows = browseCommits(rows, sort, query, account, cutoff);
  const visibleRows = query.trim() ? matchingRows : matchingRows.slice(0, visibleCount);

  // Reload the browse list whenever HEAD moves or the branch filter changes.
  useEffect(() => {
    let cancelled = false;
    const listed = config.currentBranchOnly ? currentBranch : branchFilter;
    const load = listed
      ? getBranchCommits(listed)
      : getCommitHistory(false);
    load
      .then((history) => {
        if (!cancelled) setRows(history.commits);
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      });
    return () => {
      cancelled = true;
    };
  }, [headOid, branchFilter, currentBranch, config.currentBranchOnly]);

  /** A row docks the details of its commit under the screen; the button beside the row applies the action to it. */
  const showCommit = (row: CommitRow) => {
    details.show(row.oid);
    if (details.oid !== row.oid) shareCommitWithChat({ oid: row.oid, summary: row.summary });
  };

  const doPick = async (row: CommitRow) => {
    if (picking) return;
    setPicking(true);
    try {
      await config.run(row.oid);
      notify(config.success(row.shortOid), 'success');
      refresh();
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      if (config.isConflict(messageText)) {
        try {
          const status = await mergeStatus();
          setConflicted(status.conflicted);
        } catch {
          setConflicted([]);
        }
        notify(config.conflictNotice, 'error');
      } else {
        notify(messageText, 'error');
      }
    } finally {
      setPicking(false);
    }
  };

  const doAbort = async () => {
    try {
      await config.abort();
      notify(config.abortDone, 'success');
      setConflicted(null);
      refresh();
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    }
  };

  return (
    <div className="cherry-screen">
      <section className="cherry__header">
        <span className="cherry__branch">
          <Icon size={13} strokeWidth={1.5} />
          {config.subtitle(currentBranch || 'the current branch')}
        </span>
      </section>

      {conflicted !== null && (
        <section className="cherry__conflict">
          <p className="cherry__conflict-title">
            <CircleAlert size={13} strokeWidth={1.5} />
            {config.conflictTitle}
          </p>
          <ul className="cherry__conflict-files">
            {conflicted.map((file) => (
              <li key={file} className="cherry__conflict-file">
                {file}
              </li>
            ))}
          </ul>
          <div className="cherry__conflict-actions">
            <button
              type="button"
              className="cherry__abort-btn"
              onClick={() => void doAbort()}
            >
              <Undo2 size={12} strokeWidth={1.5} />
              {config.abortLabel}
            </button>
            <span className="cherry__conflict-hint">
              {config.conflictHint}
            </span>
          </div>
        </section>
      )}

      <section className="cherry__browse">
        <h4 className="cherry__section-title">Recent commits</h4>
        {!config.currentBranchOnly && <div className="cherry__branch-row">
          <label className="cherry__branch-label">
            Branch
            <select
              className="cherry__branch-select"
              value={branchFilter}
              onChange={(event) => {
                setBranchFilter(event.target.value);
                // New list source — collapse back to the first page.
                setVisibleCount(MAX_ROWS);
                details.close();
              }}
            >
              <option value="">All branches</option>
              {(repository?.branches ?? []).map((b) => (
                <option key={b.name} value={b.name}>
                  {b.name}
                  {b.isHead ? '  (checked out)' : ''}
                </option>
              ))}
            </select>
          </label>
        </div>}
        <div className="cherry__search">
          <input
            type="text"
            className="cherry__search-input"
            placeholder="Search commits — sha or message"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <button
              type="button"
              className="cherry__search-clear"
              title="Clear search"
              onClick={() => setQuery('')}
            >
              ×
            </button>
          )}
        </div>
        <div className="commit-list-controls">
          <CommitFilters commits={rows} account={account} range={range}
            onAccountChange={value => { setAccount(value); setVisibleCount(MAX_ROWS); }}
            onRangeChange={value => { setRange(value); setVisibleCount(MAX_ROWS); }} />
          <CommitSortSelect sort={sort} onChange={value => { setSort(value); setVisibleCount(MAX_ROWS); }} />
        </div>
        <ul className="cherry__rows commit-accordion__list">
          {visibleRows.map((row) => {
            const isSelected = details.oid === row.oid;
            return (
              <li key={row.oid} className="cherry__row-item">
                <div className="cherry__row-wrap">
                  <CommitAccordionButton expanded={isSelected}
                    className={`cherry__row${isSelected ? ' is-selected' : ''}`}
                    data-commit-oid={row.oid}
                    onClick={() => showCommit(row)}
                  >
                    <span className="cherry__row-sha">{row.shortOid}</span>
                    <span className="cherry__row-summary">{row.summary}</span>
                    <AuthorAvatar row={row} avatarMap={avatarMap} />
                    <span className="cherry__row-meta">
                      {row.authorName} · {relativeTime(row.timeSeconds)}
                    </span>
                    <CommitSyncIcon pushed={row.pushed} />
                  </CommitAccordionButton>
                  <button
                    type="button"
                    className="cherry__pick-btn"
                    disabled={picking || row.isMerge}
                    title={row.isMerge ? config.mergeTooltip : config.actionTooltip(row.shortOid, currentBranch)}
                    onClick={() => void doPick(row)}
                  >
                    <Icon size={13} strokeWidth={1.5} />
                    {picking ? config.actionBusyLabel : config.actionLabel(row.shortOid)}
                  </button>
                </div>
              </li>
            );
          })}
          {!query.trim() && !account.trim() && rows.length === 0 && (
            <li className="cherry__empty">Loading commits…</li>
          )}
          {(query.trim() || account.trim()) && visibleRows.length === 0 && (
            <li className="cherry__empty">No commits match the search.</li>
          )}
        </ul>
        {!query.trim() && visibleCount < matchingRows.length && (
          <button
            type="button"
            className="cherry__show-more"
            onClick={() => setVisibleCount((count) => count + MAX_ROWS)}
          >
            Show more — {matchingRows.length - visibleCount} remaining commits
          </button>
        )}
      </section>

    </div>
  );
}
