import { useState } from 'react';
import { AuthorAvatar, useCommitAvatars } from '../../lib/AuthorAvatar';
import { shareCommitWithChat } from '../../lib/chatBridge';
import { relativeTime } from '../../lib/relativeTime';
import { CommitAccordionButton } from './CommitAccordionButton';
import { InlineCommitDetails, type CommitDetailReader } from './InlineCommitDetails';

interface CommitListEntry {
  oid: string;
  summary: string;
  authorName: string;
  authorEmail?: string;
  authorInitials?: string;
  timeSeconds?: number;
  isMerge?: boolean;
}

export function CommitAccordionList({ commits, source, label, reader }: {
  commits: readonly CommitListEntry[];
  source: string;
  label: string;
  reader?: CommitDetailReader;
}) {
  const [openOid, setOpenOid] = useState<string | null>(null);
  const avatarMap = useCommitAvatars();
  return (
    <ul className="commit-accordion__list" aria-label={label}>
      {commits.map(commit => {
        const open = commit.oid === openOid;
        const date = Number.isFinite(commit.timeSeconds) && commit.timeSeconds !== undefined
          ? new Date(commit.timeSeconds * 1000)
          : null;
        return (
          <li key={commit.oid}>
            <CommitAccordionButton className="commit-accordion__row" expanded={open} title={commit.summary} onClick={() => {
              setOpenOid(open ? null : commit.oid);
              if (!open && !reader) shareCommitWithChat({ oid: commit.oid, summary: commit.summary });
            }}>
              <span className="commit-accordion__summary">{commit.summary}</span>
              {commit.isMerge && <span className="commit-accordion__meta">Merge</span>}
              {(commit.authorName || date) && (
                <span className="commit-accordion__meta">
                  {commit.authorName && (
                    <><AuthorAvatar author={{
                      name: commit.authorName,
                      email: commit.authorEmail,
                      initials: commit.authorInitials || commit.authorName.slice(0, 2).toUpperCase(),
                    }} avatarMap={avatarMap} className="author-avatar--compact" size={32} decorative />{' '}{commit.authorName}</>
                  )}
                  {commit.authorName && date && ' · '}
                  {date && <time dateTime={date.toISOString()} title={date.toLocaleString()}>{relativeTime(date.getTime() / 1000)}</time>}
                </span>
              )}
              <code className="commit-accordion__sha">{commit.oid.slice(0, 7)}</code>
            </CommitAccordionButton>
            {open && <InlineCommitDetails oid={commit.oid} source={source} reader={reader} />}
          </li>
        );
      })}
    </ul>
  );
}
