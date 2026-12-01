import { CommitAccordionButton } from '../commit-preview/CommitAccordionButton';
import { AuthorAvatar, useCommitAvatars } from '../../lib/AuthorAvatar';
import { useEffect, useState } from 'react';
import { GitCommitHorizontal } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { getBranchCommits } from '../../lib/tauriClient';
import type { CommitRow } from '../../types/repository';
import { CommitFilters, CommitSortSelect } from '../commit-preview/CommitListControls';
import { browseCommits, useCommitTimeRange, type CommitSort } from '../commit-preview/commitList';
import { InlineCommitDetails } from '../commit-preview/InlineCommitDetails';
import '../cherry-pick/CherryPickScreen.css';
import './SquashCommitScreen.css';

const PAGE_SIZE = 40;

export function SquashCommitScreen() {
  const { repository, mode } = useRepository();
  if (!repository) return null;
  const { currentBranch, headOid, localPath, branches, rebaseInProgress } = repository;
  const attached = branches.some(branch => branch.isHead && branch.name === currentBranch);

  return (
    <section className="cherry-screen">
      <h2 className="cherry__title"><GitCommitHorizontal size={15} /> Squash Commit</h2>
      {mode !== 'tauri' ? <p role="status">Open the Pigry desktop app to squash commits.</p>
        : rebaseInProgress ? <p role="status">Finish the rebase in progress before squashing commits.</p>
          : attached && headOid ? (
            <SquashPicker key={JSON.stringify([localPath, currentBranch, headOid])} branch={currentBranch} headOid={headOid} />
          ) : <p role="status">Check out a local branch with commits to begin.</p>}
    </section>
  );
}

function SquashPicker({ branch, headOid }: { branch: string; headOid: string }) {
  const avatarMap = useCommitAvatars();
  const { busy, squashCommits } = useRepository();
  const [history, setHistory] = useState<CommitRow[] | null>(null);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [openCommit, setOpenCommit] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [account, setAccount] = useState('');
  const [sort, setSort] = useState<CommitSort>('newest');
  const { range, setRange, cutoff } = useCommitTimeRange();
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [message, setMessage] = useState('');
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let active = true;
    getBranchCommits(headOid, true).then(
      ({ commits }) => { if (active) setHistory(commits); },
      (err) => { if (active) setError(String(err)); },
    );
    return () => { active = false; };
  }, [headOid]);

  const mergeIndex = history?.findIndex(commit => commit.isMerge) ?? -1;
  const eligible = (mergeIndex === -1 ? history : history?.slice(0, mergeIndex)) ?? [];
  const chosen = eligible.filter(commit => selected.has(commit.oid));
  const matches = browseCommits(eligible, sort, query, account, cutoff);
  const canSquash = chosen.length >= 2 && !busy;

  const toggle = (oid: string) => {
    setSelected(previous => {
      const next = new Set(previous);
      if (!next.delete(oid)) next.add(oid);
      return next;
    });
    setConfirming(false);
  };

  return (
    <>
      <div className="cherry__header">
        <strong>{branch}</strong>
        <p className="cherry__branch">Check two or more commits to combine them into one. Squashing rewrites branch history.</p>
        {mergeIndex !== -1 && <p className="cherry__branch">Only commits after the latest merge are available.</p>}
      </div>
      {error ? <p role="alert">Could not load commits. {error}</p> : !history ? <p role="status">Loading commits…</p> : (
        <>
          <div className="cherry__search">
            <input type="search" className="cherry__search-input" aria-label="Search commits"
              placeholder="Search by message, SHA, or author" value={query}
              onChange={(event) => { setQuery(event.target.value); setVisible(PAGE_SIZE); }} />
            <span role="status">{chosen.length} selected</span>
            <button type="button" className="settings__btn settings__btn--primary" disabled={!canSquash || confirming}
              onClick={() => {
                setMessage([...chosen].reverse().map(commit => commit.summary).join('\n\n'));
                setConfirming(true);
              }}>Squash selected commits</button>
          </div>
          <div className="commit-list-controls">
            <CommitFilters commits={eligible} account={account} range={range}
              onAccountChange={value => { setAccount(value); setVisible(PAGE_SIZE); }}
              onRangeChange={value => { setRange(value); setVisible(PAGE_SIZE); }} />
            <CommitSortSelect sort={sort} onChange={value => { setSort(value); setVisible(PAGE_SIZE); }} />
          </div>
          {confirming && (
            <section className="squash__confirm" aria-label="Confirm squash">
              <p>Combine {chosen.length} commits on <strong>{branch}</strong> into one?</p>
              {eligible.slice(0, eligible.findIndex(commit => commit.oid === chosen[chosen.length - 1]?.oid) + 1)
                .some(commit => commit.pushed) && <p role="alert">This rewrites commits that are already on a remote.</p>}
              <label htmlFor="squash-message">Commit message</label>
              <textarea id="squash-message" rows={4} value={message} disabled={busy}
                onChange={(event) => setMessage(event.target.value)} />
              <div className="cherry__search">
                <button type="button" className="outline-button" disabled={busy} onClick={() => setConfirming(false)}>Cancel</button>
                <button type="button" className="settings__btn settings__btn--primary" disabled={!canSquash || !message.trim()}
                  onClick={() => void squashCommits(branch, headOid, chosen.map(commit => commit.oid), message)}>
                  Confirm squash
                </button>
              </div>
            </section>
          )}
          {matches.length === 0 ? <p role="status">No commits to show.</p> : (
            <ul className="squash__commits commit-accordion__list" aria-label="Commits to squash">
              {matches.slice(0, visible).map(commit => {
                const expanded = openCommit === commit.oid;
                return (
                  <li key={commit.oid}>
                    <div className="squash__row">
                      <input type="checkbox" checked={selected.has(commit.oid)} disabled={busy}
                        aria-label={`Select ${commit.summary} (${commit.shortOid}) for squash`}
                        onChange={() => toggle(commit.oid)} />
                      <CommitAccordionButton className="squash__row-toggle" expanded={expanded}
                        title={commit.summary} onClick={() => setOpenCommit(expanded ? null : commit.oid)}>
                        <span className="squash__summary">{commit.summary}</span>
                        <code>{commit.shortOid}</code>
                        <small><AuthorAvatar row={commit} avatarMap={avatarMap} className="author-avatar--compact" size={32} decorative />{' '}{commit.authorName} · {new Date(commit.timeSeconds * 1000).toLocaleDateString()}</small>
                      </CommitAccordionButton>
                    </div>
                    {expanded && <InlineCommitDetails oid={commit.oid} source="Squash Commit" />}
                  </li>
                );
              })}
            </ul>
          )}
          {matches.length > visible && (
            <button type="button" className="outline-button" onClick={() => setVisible(count => count + PAGE_SIZE)}>Show more</button>
          )}
        </>
      )}
    </>
  );
}
