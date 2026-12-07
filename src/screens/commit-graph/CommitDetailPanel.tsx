import { useScopedState } from '../../hooks/useScopedState';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  CircleX,
  ExternalLink,
  FileCode2,
  GitCommitVertical,
  GitMerge,
  ListTree,
  Maximize2,
  MoreHorizontal,
  Search,
  ShieldCheck,
  Undo2,
  UnfoldVertical,
  X,
} from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { verifyCommitSig, getCommitDetail, getCommitFileDiff } from '../../lib/tauriClient';
import { relativeTime } from '../../lib/relativeTime';
import type { CommitDetail, CommitDetailReader, CommitFileEntry, FileDiffContent } from '../../types/repository';
import { AuthorAvatar, useCommitAvatars } from '../../lib/AuthorAvatar';
import { ResizeHandle } from '../../app/ResizeHandle';
import { buildHunks } from './diffModel';
import { buildTree, flattenVisibleTree } from '../../lib/fileTree';
import { FileTree } from '../explorer/FileTree';
import { useOpenFolders } from '../explorer/useOpenFolders';
import './CommitDetailPanel.css';

interface CommitDetailPanelProps {
  oid: string;
  onClose: () => void;
  /** Opens the interactive rebase planner with this commit as the base. */
  onStartRebase: (oid: string) => void;
  /** Height in px the panel was dragged to; null = the CSS default for the open tab. The screen
   * keeps it, so that the panel does not change size from one commit to the next. */
  height: number | null;
  onHeightChange: (height: number | null) => void;
  /** Where the commit and the diff of its files are read: the repository, unless the commit is known from elsewhere,
   *  as a commit of a pull request on GitHub is. Such a commit may not be in the repository, so the panel offers no
   *  action on the repository for it, and tells no signature. */
  reader?: CommitDetailReader;
}

const repositoryReader: CommitDetailReader = { detail: getCommitDetail, diff: getCommitFileDiff };

const TOTAL_UNITS = 5;

/** Five-block distribution strip: green units for additions, orange for deletions. */
function ChangeDistribution({ additions, deletions }: { additions: number; deletions: number }) {
  const total = additions + deletions;
  const green = total > 0 ? Math.max(1, Math.round((additions / total) * TOTAL_UNITS)) : 0;
  return (
    <span className="commit-detail__units" aria-hidden="true">
      {Array.from({ length: TOTAL_UNITS }, (_, i) => (
        <i key={i} className={i < green ? 'commit-detail__unit--add' : 'commit-detail__unit--del'} />
      ))}
    </span>
  );
}

export function CommitDetailPanel({
  oid,
  onClose,
  onStartRebase,
  height,
  onHeightChange,
  reader = repositoryReader,
}: CommitDetailPanelProps) {
  const { revertCommit, cherryPick, busy } = useRepository();
  const inRepository = reader === repositoryReader;
  const [diffRetry, setDiffRetry] = useState(0);
  const [retry, setRetry] = useState(0);
  const [detail, setDetail] = useState<CommitDetail | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useScopedState(`${oid}:${retry}`, false);
  const [tab, setTab] = useState<'overview' | 'changes'>('overview');
  const [selectedFile, setSelectedFile] = useState<CommitFileEntry | null>(null);
  const [fileFilter, setFileFilter] = useState('');
  const [splitView, setSplitView] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fileDiff, setFileDiff] = useState<{
    path: string;
    diff: FileDiffContent | null;
  } | null>(null);
  const panelRef = useRef<HTMLElement | null>(null);

  // Load commit metadata once per mount (parent remounts us via key={oid}).
  useEffect(() => {
    let cancelled = false;
    reader
      .detail(oid)
      .then((result) => {
        if (!cancelled) setDetail(result);
        if (!inRepository) return;
        verifyCommitSig(result.oid).then((sig) => {
          if (!cancelled) setSignature(sig);
        }).catch(() => {});
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [oid, retry, setLoadFailed, reader, inRepository]);

  // Load the selected file's diff.
  useEffect(() => {
    if (!selectedFile) return;
    let cancelled = false;
    reader
      .diff(oid, selectedFile.path, selectedFile.previousPath)
      .then((diff) => {
        if (!cancelled) setFileDiff({ path: selectedFile.path, diff });
      })
      .catch(() => {
        if (!cancelled) setFileDiff({ path: selectedFile.path, diff: null });
      });
    return () => {
      cancelled = true;
    };
  }, [oid, selectedFile, diffRetry, reader]);

  const filter = fileFilter.trim().toLowerCase();
  /** The commit's files, as the Editor's file tree lists them. */
  const changedTree = useMemo(
    () =>
      detail
        ? {
            entries: detail.files.map((file) => file.path),
            changed: detail.files.map((file) => ({
              path: file.path,
              status: file.status,
              additions: file.additions,
              deletions: file.deletions,
            })),
            unpushedPaths: [],
          }
        : null,
    [detail],
  );
  const fileByPath = useMemo(
    () => new Map((detail?.files ?? []).map((file): [string, CommitFileEntry] => [file.path, file])),
    [detail],
  );
  // Every folder stands open until it is closed; a filter opens them all again.
  const { expanded: expandedFolders, toggle: toggleFolder } = useOpenFolders(changedTree?.entries, filter);
  /** The files the tree lists, in its order: what the arrow keys and the arrows step through. */
  const listedPaths = useMemo(
    () =>
      flattenVisibleTree(
        buildTree((changedTree?.entries ?? []).filter((path) => path.toLowerCase().includes(filter))),
        expandedFolders,
      ).flatMap(({ node }) => (node.kind === 'file' ? [node.path] : [])),
    [changedTree, filter, expandedFolders],
  );

  /** To the file `step` places away in the tree's list, around at its ends. */
  const stepFile = (step: number) => {
    if (!selectedFile || listedPaths.length === 0) return;
    const index = listedPaths.indexOf(selectedFile.path);
    const next =
      index < 0
        ? step > 0
          ? 0
          : listedPaths.length - 1
        : (index + step + listedPaths.length) % listedPaths.length;
    setSelectedFile(fileByPath.get(listedPaths[next]) ?? null);
  };

  // ↑/↓ moves between the files the tree lists, in its order, while the Changes tab is open.
  useEffect(() => {
    if (tab !== 'changes') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      event.preventDefault();
      setSelectedFile((current) => {
        if (listedPaths.length === 0) return current;
        const index = current ? listedPaths.indexOf(current.path) : -1;
        const next =
          event.key === 'ArrowDown'
            ? Math.min(listedPaths.length - 1, index + 1)
            : Math.max(0, index - 1);
        return fileByPath.get(listedPaths[next]) ?? current;
      });
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab, listedPaths, fileByPath]);

  const totals = detail
    ? detail.files.reduce(
        (acc, file) => ({ add: acc.add + file.additions, del: acc.del + file.deletions }),
        { add: 0, del: 0 },
      )
    : null;

  const avatarMap = useCommitAvatars();

  const hunks = useMemo(() => {
    if (!fileDiff?.diff || fileDiff.path !== selectedFile?.path) return [];
    if (fileDiff.diff.binary || fileDiff.diff.tooLarge) return [];
    return buildHunks(fileDiff.diff.original ?? '', fileDiff.diff.modified ?? '');
  }, [fileDiff, selectedFile]);

  const selectedFileIndex = selectedFile ? listedPaths.indexOf(selectedFile.path) + 1 : 0;

  return (
    <aside
      ref={panelRef}
      className={`commit-detail${tab === 'changes' ? ' commit-detail--tall' : ''}`}
      style={height ? { height } : undefined}
      aria-label="Commit details"
    >
      <ResizeHandle
        orientation="h"
        label="Resize commit details"
        onDelta={(_dx, dy) => {
          // From the height the panel has, not the height asked for: held back by the list, it
          // still follows the pointer back down. Measured exactly, so that pointer moves of a
          // fraction of a pixel (a scaled display) do not add up.
          const now =
            panelRef.current?.getBoundingClientRect().height ?? height ?? (tab === 'changes' ? 460 : 280);
          onHeightChange(Math.min(760, Math.max(180, now - dy)));
        }}
        onReset={() => onHeightChange(null)}
      />
      <nav className="commit-detail__tabs">
        <button
          type="button"
          className={`commit-detail__tab${tab === 'overview' ? ' commit-detail__tab--active' : ''}`}
          onClick={() => setTab('overview')}
        >
          Overview
        </button>
        <button
          type="button"
          className={`commit-detail__tab${tab === 'changes' ? ' commit-detail__tab--active' : ''}`}
          onClick={() => setTab('changes')}
        >
          Changes
          {detail && (
            <span className="commit-detail__tab-count">{detail.files.length}</span>
          )}
        </button>

        <div className="commit-detail__actions">
          {inRepository && (
            <>
              <button
                type="button"
                title="Cherry-pick this commit onto the current branch"
                onClick={() => void cherryPick(oid)}
                disabled={busy}
              >
                <CircleX size={13} strokeWidth={1.5} />
                Cherry-pick
              </button>
              <button
                type="button"
                title="Revert this commit"
                onClick={() => void revertCommit(oid)}
                disabled={busy}
              >
                <Undo2 size={13} strokeWidth={1.5} />
                Revert
              </button>
              <div className="commit-detail__more">
                <button
                  type="button"
                  aria-label="More actions"
                  title="More actions"
                  onClick={() => setMenuOpen((open) => !open)}
                >
                  <MoreHorizontal size={15} strokeWidth={1.5} />
                </button>
                {menuOpen && (
                  <div className="commit-detail__menu" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        onStartRebase(oid);
                      }}
                      disabled={busy}
                    >
                      <ListTree size={13} strokeWidth={1.5} />
                      Rebase from here…
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
          <button
            type="button"
            className="commit-detail__close"
            onClick={onClose}
            aria-label="Close commit details"
          >
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>
      </nav>

      {tab === 'overview' ? (
        <div className="commit-detail__overview">
          <div className="commit-detail__summary">
            {loadFailed ? (
              <div className="commit-detail__loading" role="alert">Failed to load commit<button className="outline-button" onClick={() => setRetry((n) => n + 1)}>Try again</button></div>
            ) : !detail ? (
              <p className="commit-detail__loading">Loading…</p>
            ) : (
              <>
                <div className="commit-detail__identity">
                  {detail.isMerge ? (
                    <GitMerge size={15} strokeWidth={1.5} />
                  ) : (
                    <GitCommitVertical size={15} strokeWidth={1.5} />
                  )}
                  <span className="commit-detail__sha">{detail.shortOid}</span>
                  <span className="commit-detail__kind">
                    {detail.isMerge ? 'Merge commit' : 'Commit'}
                  </span>
                  {signature === 'good' && (
                    <span className="commit-detail__signed" title="GPG signature verified">
                      <ShieldCheck size={11} strokeWidth={1.5} /> Signed
                    </span>
                  )}
                  {signature === 'bad' && (
                    <span
                      className="commit-detail__signed commit-detail__signed--bad"
                      title="GPG signature invalid"
                    >
                      Invalid signature
                    </span>
                  )}
                </div>

                <p className="commit-detail__title">{detail.summary}</p>
                {detail.message !== detail.summary && (
                  <p className="commit-detail__message">{detail.message}</p>
                )}

                <div className="commit-detail__author">
                  <AuthorAvatar row={detail} avatarMap={avatarMap} className="commit-detail__avatar" size={48} />
                  <strong>{detail.authorName}</strong>
                  <span className="commit-detail__time">
                    {relativeTime(detail.timeSeconds)}
                  </span>
                </div>
              </>
            )}
          </div>

          <div className="commit-detail__files">
            {detail && (
              <>
                <div className="commit-detail__files-head">
                  <span>{detail.files.length} files changed</span>
                  {totals && (
                    <>
                      <span className="commit-detail__add">+{totals.add}</span>
                      <span className="commit-detail__del">−{totals.del}</span>
                    </>
                  )}
                  <span className="commit-detail__files-note">Compared to first parent</span>
                </div>
                <div className="commit-detail__overview-files">
                  {detail.files.map((file) => (
                    <button
                      key={file.path}
                      type="button"
                      className="commit-detail__overview-file"
                      onClick={() => {
                        setSelectedFile(file);
                        setTab('changes');
                      }}
                      title={file.path}
                    >
                      <FileCode2 size={13} strokeWidth={1.25} className="commit-detail__file-icon" />
                      <span className="commit-detail__overview-path">{file.path}</span>
                      <span className="commit-detail__file-add">+{file.additions}</span>
                      <span className="commit-detail__file-del">−{file.deletions}</span>
                      <ChangeDistribution additions={file.additions} deletions={file.deletions} />
                      <span className={`commit-detail__letter commit-detail__letter--${file.status === 'A' ? 'added' : file.status === 'D' ? 'deleted' : 'modified'}`}>
                        {file.status}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        <>
          <div className="commit-detail__controlbar">
            {detail?.isMerge ? (
              <GitMerge size={14} strokeWidth={1.5} />
            ) : (
              <GitCommitVertical size={14} strokeWidth={1.5} />
            )}
            <span className="commit-detail__controlbar-sha">{detail?.shortOid ?? '…'}</span>
            <span className="commit-detail__controlbar-summary">{detail?.summary ?? ''}</span>
            {detail && (
              <span className="commit-detail__controlbar-totals">
                <span>{detail.files.length} files changed</span>
                {totals && (
                  <>
                    <span className="commit-detail__add">+{totals.add}</span>
                    <span className="commit-detail__del">−{totals.del}</span>
                  </>
                )}
              </span>
            )}
            <div className="commit-detail__viewoptions">
              <span className="commit-detail__parent">
                Compared to first parent
                {detail?.parents?.[0] && (
                  <span className="commit-detail__parent-sha">{detail.parents[0]}</span>
                )}
              </span>
              <div className="commit-detail__viewswitch" role="group" aria-label="Diff view">
                <button
                  type="button"
                  className={`commit-detail__viewoption${!splitView ? ' commit-detail__viewoption--active' : ''}`}
                  onClick={() => setSplitView(false)}
                >
                  Unified
                </button>
                <button
                  type="button"
                  className={`commit-detail__viewoption${splitView ? ' commit-detail__viewoption--active' : ''}`}
                  onClick={() => setSplitView(true)}
                >
                  Split
                </button>
              </div>
              <Maximize2 size={14} strokeWidth={1.5} className="commit-detail__expand" />
            </div>
          </div>

          <div className="commit-detail__split">
            <div className="commit-detail__filenav">
              <div className="commit-detail__filenav-head">
                <span>Changed files</span>
                <ListTree size={14} strokeWidth={1.5} />
              </div>
              <div className="commit-detail__filenav-filter">
                <Search size={12} strokeWidth={1.5} />
                <input
                  placeholder="Filter files…"
                  value={fileFilter}
                  onChange={(event) => setFileFilter(event.target.value)}
                  aria-label="Filter changed files"
                />
              </div>
              <FileTree
                tree={changedTree}
                selectedPath={selectedFile?.path ?? null}
                onSelect={(path) => setSelectedFile(fileByPath.get(path) ?? null)}
                filter={filter}
                expanded={expandedFolders}
                onToggleFolder={toggleFolder}
                emptyMessage="No files changed in this commit"
              />
              <div className="commit-detail__filenav-hint">
                <span className="commit-detail__hint-keys">↑ ↓</span>
                <span>Navigate changed files</span>
              </div>
            </div>

            <div className="commit-detail__codediff">
              {selectedFile ? (
                <>
                  <div className="commit-detail__diffbar">
                    <FileCode2 size={14} strokeWidth={1.25} />
                    <span className="commit-detail__diffbar-path">{selectedFile.path}</span>
                    <span className="commit-detail__add">+{selectedFile.additions}</span>
                    <span className="commit-detail__del">−{selectedFile.deletions}</span>
                    <div className="commit-detail__diffbar-actions">
                      {selectedFileIndex > 0 && (
                        <span>
                          {selectedFileIndex} of {listedPaths.length} files
                        </span>
                      )}
                      <button
                        type="button"
                        aria-label="Previous file"
                        onClick={() => stepFile(-1)}
                      >
                        <ChevronUp size={12} strokeWidth={1.5} />
                      </button>
                      <button
                        type="button"
                        aria-label="Next file"
                        onClick={() => stepFile(1)}
                      >
                        <ChevronDown size={12} strokeWidth={1.5} />
                      </button>
                      <button type="button" className="commit-detail__open-file">
                        Open file
                        <ExternalLink size={12} strokeWidth={1.5} />
                      </button>
                      <MoreHorizontal size={15} strokeWidth={1.5} />
                    </div>
                  </div>

                  <div className="commit-detail__diffscroll">
                    {!fileDiff || fileDiff.path !== selectedFile.path ? (
                      <div className="commit-detail__diff-notice">Loading diff…</div>
                    ) : fileDiff.diff === null ? (<div className="commit-detail__diff-notice" role="alert">Could not load diff.<button className="outline-button" onClick={() => { setFileDiff(null); setDiffRetry((n) => n + 1); }}>Try again</button></div>) : fileDiff.diff?.binary ? (
                      <div className="commit-detail__diff-notice">Binary file</div>
                    ) : fileDiff.diff?.tooLarge ? (
                      <div className="commit-detail__diff-notice">File too large to display</div>
                    ) : hunks.length === 0 ? (
                      <div className="commit-detail__diff-notice">No changes</div>
                    ) : (
                      hunks.map((hunk, hunkIndex) => (
                        <div key={hunk.header}>
                          <div className="commit-detail__hunkhead">
                            <UnfoldVertical size={12} strokeWidth={1.5} />
                            <span className="commit-detail__hunkrange">{hunk.header}</span>
                            {hunk.section && (
                              <span className="commit-detail__hunksection">{hunk.section}</span>
                            )}
                            <span className="commit-detail__hunkindex">
                              Hunk {hunkIndex + 1} of {hunks.length}
                            </span>
                          </div>
                          {splitView ? (
                            <div className="commit-detail__diffrows commit-detail__diffrows--split">
                              <div className="commit-detail__splitcol">
                                {hunk.rows
                                  .filter((row) => row.type !== 'add')
                                  .map((row, index) => (
                                    <DiffRowView key={`${row.oldLine}-${index}`} row={row} side="old" />
                                  ))}
                              </div>
                              <div className="commit-detail__splitcol">
                                {hunk.rows
                                  .filter((row) => row.type !== 'del')
                                  .map((row, index) => (
                                    <DiffRowView key={`${row.newLine}-${index}`} row={row} side="new" />
                                  ))}
                              </div>
                            </div>
                          ) : (
                            <div className="commit-detail__diffrows">
                              {hunk.rows.map((row, index) => (
                                <DiffRowView key={`${row.type}-${row.oldLine ?? row.newLine}-${index}`} row={row} />
                              ))}
                            </div>
                          )}
                          {hunkIndex < hunks.length - 1 && (
                            <div className="commit-detail__nexthunkrow">
                              <span className="commit-detail__nexthunkrow-label">
                                <ChevronsDown size={12} strokeWidth={1.5} />
                                Show next hunk
                              </span>
                              <span className="commit-detail__nexthunkrow-range">
                                {hunks[hunkIndex + 1].header}
                              </span>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </>
              ) : (
                <div className="commit-detail__diff-notice">Select a file to view its diff</div>
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}

function DiffRowView({ row, side }: { row: { type: string; oldLine?: number; newLine?: number; text: string }; side?: 'old' | 'new' }) {
  if (side === 'old' && row.type === 'add') return null;
  if (side === 'new' && row.type === 'del') return null;
  const typeClass = row.type === 'add' ? 'commit-detail__drow--add' : row.type === 'del' ? 'commit-detail__drow--del' : '';
  return (
    <div className={`commit-detail__drow ${typeClass}`}>
      <span className="commit-detail__dnum commit-detail__dnum--old">
        {row.type === 'add' ? '' : row.oldLine}
      </span>
      <span className="commit-detail__dnum commit-detail__dnum--new">
        {row.type === 'del' ? '' : row.newLine}
      </span>
      <span className="commit-detail__dsign">
        {row.type === 'del' ? '−' : row.type === 'add' ? '+' : ''}
      </span>
      <code className="commit-detail__dcode">{row.text || ' '}</code>
    </div>
  );
}
