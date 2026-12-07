import { CommitAccordionButton } from './CommitAccordionButton';
import { AuthorAvatar, useCommitAvatars } from '../../lib/AuthorAvatar';
import type { MouseEvent, ReactNode } from 'react';
import { shareCommitWithChat } from '../../lib/chatBridge';
import { relativeTime } from '../../lib/relativeTime';
import type { PushPreviewCommit } from '../../lib/tauriClient';
import { useCommitDetails } from './CommitDetailsHost';
import '../push-commits/PushCommitsScreen.css';

interface CommitPreviewListProps {
  commits: PushPreviewCommit[];
  /** Extra buttons shown beside each commit row. */
  renderActions?: (commit: PushPreviewCommit) => ReactNode;
  /** Right-click on a commit row. */
  onRowContextMenu?: (commit: PushPreviewCommit, event: MouseEvent) => void;
}

/** The commits a push or a pull would bring: a row docks the details of its commit under the screen. */
export function CommitPreviewList({ commits, renderActions, onRowContextMenu }: CommitPreviewListProps) {
  const avatarMap = useCommitAvatars();
  const details = useCommitDetails();

  return (
    <ul className="push__commits commit-accordion__list">
      {commits.map((commit) => {
        const open = details.oid === commit.oid;
        const row = (
          <CommitAccordionButton
            className={`push__commit-row${open ? ' is-open' : ''}`}
            expanded={open}
            data-commit-oid={commit.oid}
            title="Show commit detail"
            onContextMenu={onRowContextMenu ? (event) => {
              event.preventDefault();
              onRowContextMenu(commit, event);
            } : undefined}
            onClick={() => {
              details.show(commit.oid);
              if (!open) shareCommitWithChat({ oid: commit.oid, summary: commit.summary });
            }}
          >
            <span className="push__commit-sha">{commit.shortOid}</span>
            <span className="push__commit-summary">{commit.summary}</span>
            <span className="push__commit-meta">
              <AuthorAvatar row={commit} avatarMap={avatarMap} className="author-avatar--compact" size={32} decorative />{' '}{commit.authorName} · {relativeTime(commit.timeSeconds)}
            </span>
          </CommitAccordionButton>
        );
        return (
          <li key={commit.oid} className="push__commit">
            {renderActions ? (
              <div className="push__commit-head">
                {row}
                <span className="push__commit-actions">{renderActions(commit)}</span>
              </div>
            ) : row}
          </li>
        );
      })}
    </ul>
  );
}
