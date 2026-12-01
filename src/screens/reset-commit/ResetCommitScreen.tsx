import { CommitAccordionButton } from '../commit-preview/CommitAccordionButton';
import { AuthorAvatar, useCommitAvatars } from '../../lib/AuthorAvatar';
import { useEffect, useState } from 'react';
import { Undo2 } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { getBranchCommits, type ResetMode } from '../../lib/tauriClient';
import type { CommitHistory } from '../../types/repository';
import { CommitFilters, CommitSearch, CommitSortSelect } from '../commit-preview/CommitListControls';
import { browseCommits, useCommitTimeRange, type CommitSort } from '../commit-preview/commitList';
import { InlineCommitDetails } from '../commit-preview/InlineCommitDetails';
import '../cherry-pick/CherryPickScreen.css';

const PAGE_SIZE = 40;
const MODES = {
  soft: { label: 'Soft', description: 'Move the branch pointer and keep the index and working files as they are.' },
  mixed: { label: 'Mixed', description: 'Move the branch pointer and unstage changes while keeping working files.' },
  hard: { label: 'Hard', description: 'Restore tracked files to the selected commit and discard uncommitted changes. Untracked files in the way may be removed.' },
} as const;

export function ResetCommitScreen() {
  const { repository, mode } = useRepository();
  if (!repository) return null;
  const { currentBranch, headOid, branches, localPath, rebaseInProgress } = repository;
  const attached = branches.some(branch => branch.isHead && branch.name === currentBranch);

  return (
    <section className="cherry-screen">
      <h2 className="cherry__title"><Undo2 size={15} /> Reset Commit</h2>
      {mode !== 'tauri' ? <p role="status">Open the Pigry desktop app to reset commits.</p>
        : rebaseInProgress ? <p role="status">Finish the rebase in progress before resetting.</p>
          : attached && headOid ? (
            <ResetPicker key={JSON.stringify([localPath, currentBranch, headOid])} branch={currentBranch} headOid={headOid} />
          ) : <p role="status">Check out a local branch with commits to begin.</p>}
    </section>
  );
}

function ResetPicker({ branch, headOid }: { branch: string; headOid: string }) {
  const avatarMap = useCommitAvatars();
  const { busy, resetCommit } = useRepository();
  const [history, setHistory] = useState<CommitHistory | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [account, setAccount] = useState('');
  const [sort, setSort] = useState<CommitSort>('newest');
  const { range, setRange, cutoff } = useCommitTimeRange();
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [mode, setMode] = useState<ResetMode>('mixed');
  const [confirming, setConfirming] = useState(false);
  const [acceptLoss, setAcceptLoss] = useState(false);

  useEffect(() => {
    let active = true;
    getBranchCommits(headOid, true).then(
      data => { if (active) setHistory(data); },
      err => { if (active) setError(String(err)); },
    );
    return () => { active = false; };
  }, [headOid, retry]);

  const commits = history?.commits ?? [];
  const matching = browseCommits(commits, sort, query, account, cutoff);
  const target = commits.find(commit => commit.oid === selected);
  const cancel = () => {
    setConfirming(false);
    setAcceptLoss(false);
  };

  return (
    <>
      <p>Choose the commit that <strong>{branch}</strong> should point to after reset.</p>
      {error ? (
        <p role="alert">Could not load commits. {error}{' '}
          <button type="button" className="outline-button" onClick={() => { setError(''); setRetry(value => value + 1); }}>Try again</button>
        </p>
      ) : !history ? <p role="status">Loading commits…</p> : (
        <>
          <div className="commit-list-controls">
            <CommitSearch query={query} onChange={value => { setQuery(value); setVisible(PAGE_SIZE); }} />
            <CommitFilters commits={commits} account={account} range={range}
              onAccountChange={value => { setAccount(value); setVisible(PAGE_SIZE); }}
              onRangeChange={value => { setRange(value); setVisible(PAGE_SIZE); }} />
            <CommitSortSelect sort={sort} onChange={value => { setSort(value); setVisible(PAGE_SIZE); }} />
          </div>
          <div className="cherry__search">
            <label>
              Reset mode{' '}
              <select className="commit-list-sort" value={mode} disabled={busy}
                onChange={event => { setMode(event.target.value as ResetMode); cancel(); }}>
                {Object.entries(MODES).map(([id, option]) => <option key={id} value={id}>{option.label}</option>)}
              </select>
            </label>
            <span className="cherry__branch">{MODES[mode].description}</span>
            <button type="button" className="settings__btn settings__btn--primary"
              disabled={busy || !target || confirming} onClick={() => setConfirming(true)}>Review reset</button>
          </div>
          {confirming && target && (
            <section className="cherry__conflict" aria-label="Confirm reset">
              <p>{MODES[mode].label} reset <strong>{branch}</strong> to <code>{target.shortOid}</code> · {target.summary}</p>
              {target.oid !== headOid && <p>Later commits will leave this branch’s history, including any already pushed.</p>}
              {mode === 'hard' && (
                <label>
                  <input type="checkbox" checked={acceptLoss} disabled={busy}
                    onChange={event => setAcceptLoss(event.target.checked)} /> Discard uncommitted changes
                </label>
              )}
              <div className="cherry__conflict-actions">
                <button type="button" className="outline-button" disabled={busy} onClick={cancel}>Cancel</button>
                <button type="button" className="settings__btn settings__btn--primary"
                  disabled={busy || (mode === 'hard' && !acceptLoss)}
                  onClick={async () => { if (await resetCommit(branch, headOid, target.oid, mode)) cancel(); }}>
                  Confirm reset
                </button>
              </div>
            </section>
          )}
          {matching.length === 0 && <p role="status">No commits match.</p>}
          <ul className="cherry__rows commit-accordion__list" aria-label="Reset targets">
            {matching.slice(0, visible).map(commit => {
              const open = selected === commit.oid;
              return (
                <li key={commit.oid} className="cherry__row-item">
                  <CommitAccordionButton className={`cherry__row${open ? ' is-selected' : ''}`}
                    expanded={open} title={commit.summary} disabled={busy}
                    onClick={() => { setSelected(open ? null : commit.oid); cancel(); }}>
                    <code className="cherry__row-sha">{commit.shortOid}</code>
                    <span className="cherry__row-summary">{commit.summary}</span>
                    <span className="cherry__row-meta"><AuthorAvatar row={commit} avatarMap={avatarMap} className="author-avatar--compact" size={32} decorative />{' '}{commit.authorName} · {new Date(commit.timeSeconds * 1000).toLocaleDateString()}</span>
                  </CommitAccordionButton>
                  {open && <InlineCommitDetails oid={commit.oid} source="Reset Commit" />}
                </li>
              );
            })}
          </ul>
          {matching.length > visible && (
            <button type="button" className="cherry__show-more" onClick={() => setVisible(value => value + PAGE_SIZE)}>
              Show more commits ({matching.length - visible} remaining)
            </button>
          )}
          {history.truncated && <p className="cherry__branch">Loaded {commits.length} of {history.total} commits.</p>}
        </>
      )}
    </>
  );
}
