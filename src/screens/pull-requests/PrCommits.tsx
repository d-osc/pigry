import { CommitAccordionButton } from '../commit-preview/CommitAccordionButton';
import { useMemo } from 'react';
import { GitCommitHorizontal, UserRound } from 'lucide-react';
import { ghPrCommitDiff } from '../../lib/tauriClient';
import { prCommitReader } from '../../lib/ghData';
import type { GhPrCommit } from '../../types/repository';
import { useCommitDetails } from '../commit-preview/CommitDetailsHost';
import { PrShowMore, usePrItems } from './PrShowMore';

const formatCommitDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** The commits of a pull request, as GitHub lists them. A row docks the details of its commit under the screen, as
 *  every list of commits does — read from GitHub, since the commit may not be in the repository. */
export function PrCommits({ number, commits: initial }: { number: number; commits: GhPrCommit[] }) {
  const page = usePrItems(number, 'commits', initial, (commit) => commit.oid);
  const commits = useMemo(
    () =>
      page.items.map((commit) => {
        const timestamp = Date.parse(commit.date ?? '');
        return { ...commit, timestamp: Number.isFinite(timestamp) ? timestamp : null };
      }).sort((a, b) => {
        const aTime = a.timestamp ?? -Infinity;
        const bTime = b.timestamp ?? -Infinity;
        return aTime === bTime ? 0 : bTime - aTime;
      }),
    [page.items],
  );
  const details = useCommitDetails();
  const reader = useMemo(() => prCommitReader(commits, ghPrCommitDiff), [commits]);

  return (
    <section className="pr-section">
      <h3>{commits.length} {commits.length === 1 ? 'commit' : 'commits'}</h3>
      {commits.map(({ oid, message, authorName, authorLogin, avatarUrl, date, timestamp }) => {
        const author = authorLogin || authorName || 'Unknown author';
        return (
          <div key={oid}>
            <CommitAccordionButton
              className="pr-file pr-file--clickable pr-commit__row"
              title={message}
              expanded={details.oid === oid}
              data-commit-oid={oid}
              onClick={() => details.show(oid, reader)}
            >
              <GitCommitHorizontal size={12} className="pr-file__icon" />
              <span className="pr-file__path">{message}</span>
              <span className="pr-commit__author" title={authorName || author}>
                <span className="pr-commit__avatar" aria-hidden="true">
                  <UserRound size={11} />
                  {avatarUrl && <img src={avatarUrl} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />}
                </span>
                <span className="pr-commit__account">{author}</span>
              </span>
              {timestamp !== null && (
                <time dateTime={date} title={new Date(timestamp).toLocaleString()}>
                  {formatCommitDate.format(timestamp)}
                </time>
              )}
              <span className="pr-file__stat">{oid.slice(0, 7)}</span>
            </CommitAccordionButton>
          </div>
        );
      })}
      <PrShowMore kind="commits" {...page} />
    </section>
  );
}
