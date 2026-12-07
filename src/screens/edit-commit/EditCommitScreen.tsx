import { CommitAccordionButton } from '../commit-preview/CommitAccordionButton';
import { AuthorAvatar, useCommitAvatars } from '../../lib/AuthorAvatar';
import { CommitFilters, CommitSortSelect } from '../commit-preview/CommitListControls';
import { browseCommits, useCommitTimeRange, type CommitSort } from '../commit-preview/commitList';
import { useEffect, useState } from 'react';
import { Pencil } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { relativeTime } from '../../lib/relativeTime';
import { getBranchCommits } from '../../lib/tauriClient';
import type { CommitHistory } from '../../types/repository';
import { useCommitDetails } from '../commit-preview/CommitDetailsHost';
import { InlineCommitDetails } from '../commit-preview/InlineCommitDetails';
import '../cherry-pick/CherryPickScreen.css';

const PAGE_SIZE = 40;

export function EditCommitScreen() {
  const { repository, mode } = useRepository();
  if (!repository) return null;
  const { commitEdit, currentBranch, headOid, files, localPath, rebaseInProgress } = repository;
  const attached = repository.branches.some(branch => branch.isHead && branch.name === currentBranch);

  return (
    <div className="cherry-screen">
      {mode !== 'tauri' ? (
        <p role="status">Open the Pigry desktop app to edit commits.</p>
      ) : commitEdit ? (
        <InlineCommitDetails key={commitEdit.oid} oid={commitEdit.oid} source="Edit commit" />
      ) : rebaseInProgress ? (
        <p role="status">Finish the rebase in progress before editing a commit.</p>
      ) : attached && headOid ? (
        <CommitPicker
          key={JSON.stringify([localPath, currentBranch, headOid])}
          branch={currentBranch}
          headOid={headOid}
          dirty={files.length > 0}
        />
      ) : (
        <p role="status">Check out a local branch with commits to begin.</p>
      )}
    </div>
  );
}

function CommitPicker({ branch, headOid, dirty }: { branch: string; headOid: string; dirty: boolean }) {
  const avatarMap = useCommitAvatars();
  const { busy, startCommitEdit } = useRepository();
  const [history, setHistory] = useState<CommitHistory | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const details = useCommitDetails();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<CommitSort>('newest');
  const [account, setAccount] = useState('');
  const { range, setRange, cutoff } = useCommitTimeRange();
  const [visible, setVisible] = useState(PAGE_SIZE);

  useEffect(() => {
    let active = true;
    getBranchCommits(`refs/heads/${branch}`, true).then(
      result => { if (active) setHistory(result); },
      error => { if (active) setError(String(error)); },
    );
    return () => { active = false; };
  }, [branch, retry]);

  const commits = history && browseCommits(history.commits, sort, query, account, cutoff);
  // The commit on show under the screen is the one to edit.
  const selected = details.oid;

  return (
    <section className="cherry__browse" aria-label="Editable commits">
      <div className="cherry__header">
        <strong>{branch}</strong>
        <p className="cherry__branch">Editing rewrites the selected commit and replays later commits on this branch.</p>
        {dirty && <p className="cherry__branch" role="status">Commit or stash your working changes to begin.</p>}
      </div>
      {error ? (
        <p role="alert">
          Could not load commits. {error}{' '}
          <button type="button" className="outline-button" onClick={() => {
            setError('');
            setRetry(attempt => attempt + 1);
          }}>Try again</button>
        </p>
      ) : !commits ? (
        <p className="cherry__empty" role="status">Loading commits…</p>
      ) : (
        <>
          <div className="cherry__search">
            <input
              type="search"
              className="cherry__search-input"
              aria-label="Search commits"
              placeholder="Search commit message or SHA"
              value={query}
              onChange={event => {
              setQuery(event.target.value);
              details.close();
              setVisible(PAGE_SIZE);
              }}
            />
            <button
              type="button"
              className="settings__btn settings__btn--primary"
              disabled={!selected || busy || dirty}
              onClick={() => { details.close(); if (selected) void startCommitEdit(branch, headOid, selected); }}
            >
              <Pencil size={13} /> Start editing
            </button>
          </div>
          <div className="commit-list-controls">
            <CommitFilters commits={history?.commits ?? []} account={account} range={range}
              onAccountChange={value => { setAccount(value); details.close(); setVisible(PAGE_SIZE); }}
              onRangeChange={value => { setRange(value); details.close(); setVisible(PAGE_SIZE); }} />
            <CommitSortSelect sort={sort} onChange={value => { setSort(value); setVisible(PAGE_SIZE); }} />
          </div>
          {history?.truncated && (
            <p className="cherry__empty">Showing {history.commits.length} of {history.total} commits on this branch.</p>
          )}
          {commits.length === 0 && <p className="cherry__empty" role="status">No commits match.</p>}
          <ul className="cherry__rows commit-accordion__list">
            {commits.slice(0, visible).map(commit => {
              const expanded = commit.oid === selected;
              return (
                <li className="cherry__row-item" key={commit.oid}>
                  <CommitAccordionButton
                    className={`cherry__row${expanded ? ' is-selected' : ''}`}
                    data-commit-oid={commit.oid}
                    title={commit.summary}
                    expanded={expanded}
                    disabled={busy}
                    onClick={() => details.show(commit.oid)}
                  >
                    <span className="cherry__row-sha">{commit.shortOid}</span>
                    <span className="cherry__row-summary">{commit.summary}</span>
                    <span className="cherry__row-meta"><AuthorAvatar row={commit} avatarMap={avatarMap} className="author-avatar--compact" size={32} decorative />{' '}{commit.authorName} · {relativeTime(commit.timeSeconds)}</span>
                </CommitAccordionButton>
              </li>
              );
            })}
          </ul>
          {visible < commits.length && (
            <button type="button" className="cherry__show-more" onClick={() => setVisible(count => count + PAGE_SIZE)}>
              Show more commits ({commits.length - visible} remaining)
            </button>
          )}
        </>
      )}
    </section>
  );
}
