import { CommitAccordionButton } from '../commit-preview/CommitAccordionButton';
import { AuthorAvatar, useCommitAvatars } from '../../lib/AuthorAvatar';
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { AlertTriangle, CheckCircle2, FileDiff, FileText, GitCommitHorizontal, GitCompareArrows, GitMerge } from 'lucide-react';
import { refsFromState } from '../../app/RefPicker';
import { useRepository } from '../../hooks/useRepository';
import { relativeTime } from '../../lib/relativeTime';
import { shareCommitWithChat } from '../../lib/chatBridge';
import {
  getCommitFileDiff, listCheckoutRefs, mergeBranch as runMerge, mergePreview, mergeStatus, readFileAtCommit,
  type CheckoutRefInfo, type MergePreview, type MergeStatusInfo,
} from '../../lib/tauriClient';
import type { CommitDetail } from '../../types/repository';
import { describeRef, fullRefName, RefCombobox } from '../compare-branch/RefCombobox';
import { NprCommitDetails } from '../pull-requests/NprCommitDetails';
import { diffContent, RefDiffDialog, versionsContent } from '../pull-requests/RefDiffDialog';
import { MergeConflictPanel } from './MergeConflictPanel';
import '../commit-preview/CommitListControls.css';
import '../pull-requests/NewPullRequest.css';
import './MergeBranchScreen.css';

type MergeStrategy = 'ff' | 'no-ff' | 'squash';

const STRATEGIES: Array<{ id: MergeStrategy; title: string; detail: string }> = [
  { id: 'ff', title: 'Fast-forward only', detail: 'Moves the branch pointer when possible — fails when both branches diverged.' },
  { id: 'no-ff', title: 'Always merge commit', detail: 'Creates a merge commit even when a fast-forward is possible.' },
  { id: 'squash', title: 'Squash', detail: 'Stages the branch changes as one set — you commit to finish.' },
];

type Preview = { key: string; data: MergePreview } | { key: string; error: string };
type DiffView = Omit<ComponentProps<typeof RefDiffDialog>, 'onClose'>;

export function MergeBranchScreen() {
  const avatarMap = useCommitAvatars();
  const { repository, refresh, notify, checkoutBranch, mergeAbort, conflictContinue, busy } = useRepository();
  const currentBranch = repository?.currentBranch ?? '';
  const localPath = repository?.localPath;
  const headOid = repository?.headOid;
  const targetRef = repository?.branches.some(branch => branch.isHead && branch.name === currentBranch)
    ? fullRefName({ kind: 'local', name: currentBranch }) : '';
  const [loadedRefs, setLoadedRefs] = useState<{ path: string; refs: CheckoutRefInfo[] } | null>(null);
  const knownRefs = useMemo(() => repository ? refsFromState(repository) : [], [repository]);
  const refs = loadedRefs && loadedRefs.path === localPath ? loadedRefs.refs : knownRefs;
  const targets = refs.filter(ref => ref.kind === 'local');
  const sources = refs.filter(ref => ref.kind !== 'tag' && fullRefName(ref) !== targetRef);
  const [source, setSource] = useState('');
  const sourceRef = sources.some(ref => fullRefName(ref) === source)
    ? source : sources[0] ? fullRefName(sources[0]) : '';
  const effectiveSource = describeRef(sourceRef).name;
  const [strategy, setStrategy] = useState<MergeStrategy>('no-ff');
  const [merging, setMerging] = useState(false);
  const [conflict, setConflict] = useState<MergeStatusInfo | null>(null);
  const [log, setLog] = useState<Array<{ text: string; kind: 'info' | 'success' | 'error' }>>([]);
  const [tab, setTab] = useState<'commits' | 'files'>('commits');
  const [expandedCommit, setExpandedCommit] = useState<string | null>(null);
  const [diffView, setDiffView] = useState<DiffView | null>(null);
  const [previewResult, setPreviewResult] = useState<Preview | null>(null);
  const [revision, setRevision] = useState(0);
  const previewKey = JSON.stringify([localPath, headOid, targetRef, sourceRef, revision]);
  const result = previewResult?.key === previewKey ? previewResult : null;
  const preview = result && 'data' in result ? result.data : null;
  const canMerge = Boolean(targetRef && sourceRef && preview && !preview.upToDate && !conflict
    && !busy && !merging && !repository?.rebaseInProgress);

  useEffect(() => {
    if (!localPath) return;
    let active = true;
    listCheckoutRefs().then(
      items => { if (active) setLoadedRefs({ path: localPath, refs: items }); },
      () => { /* Fall back to the refs already in the workspace state. */ },
    );
    return () => { active = false; };
  }, [localPath, headOid]);

  useEffect(() => {
    if (!sourceRef || !targetRef) return;
    let active = true;
    mergePreview(sourceRef).then(
      data => { if (active) setPreviewResult({ key: previewKey, data }); },
      error => { if (active) setPreviewResult({ key: previewKey, error: String(error) }); },
    );
    return () => { active = false; };
  }, [sourceRef, targetRef, previewKey]);

  const resetDetails = () => {
    setExpandedCommit(null);
    setDiffView(null);
  };

  const openCommitFile = (detail: CommitDetail, initialPath: string) => setDiffView({
    title: `Commit ${detail.shortOid}`,
    files: detail.files,
    initialPath,
    headRef: detail.oid,
    load: async path => diffContent(await getCommitFileDiff(detail.oid, path, detail.files.find(file => file.path === path)?.previousPath)),
  });

  const openBranchFile = (initialPath: string) => {
    if (!preview) return;
    setDiffView({
      title: `Incoming changes from ${effectiveSource}`,
      files: preview.files,
      initialPath,
      headRef: preview.sourceOid,
      load: async path => {
        const file = preview.files.find(entry => entry.path === path);
        const [before, after] = await Promise.all([
          file?.status === 'A' ? null : readFileAtCommit(path, preview.baseOid),
          file?.status === 'D' ? null : readFileAtCommit(path, preview.sourceOid),
        ]);
        return versionsContent(before, after);
      },
    });
  };

  // Poll merge state while the screen is open (conflicts show live).
  useEffect(() => {
    if (merging) return;
    let cancelled = false;
    const tick = () => {
      void (async () => {
        try {
          const status = await mergeStatus();
          if (cancelled) return;
          const next = status.inProgress ? status : null;
          setConflict((prev) => {
            const same =
              (prev === null && next === null) ||
              (prev !== null &&
                next !== null &&
                prev.inProgress === next.inProgress &&
                prev.squash === next.squash &&
                prev.conflicted.join("|") === next.conflicted.join("|"));
            return same ? prev : next;
          });
        } catch {
          // merge state unreadable — keep the last known state
        }
      })();
    };
    tick();
    const timer = window.setInterval(tick, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [localPath, merging]);

  const addLog = (text: string, kind: 'info' | 'success' | 'error') => {
    setLog((entries) => [...entries, { text, kind }]);
  };

  const doMerge = async () => {
    if (!canMerge || !preview) return;
    setMerging(true);
    try {
      // Called directly (not through the repository context) so a conflict opens the editor below instead of being
      // reported as an error.
      await runMerge(sourceRef, strategy, {
        targetRef, targetOid: preview.targetOid, sourceOid: preview.sourceOid,
      });
      const message = strategy === 'squash'
        ? `Staged changes from ${effectiveSource}. Commit them in Working changes to finish.`
        : `Merged ${effectiveSource} into ${currentBranch}.`;
      addLog(message, 'success');
      setConflict(null);
      await refresh();
      notify(message, 'success');
      setRevision(value => value + 1);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const status = await mergeStatus().catch(() => null);
      setRevision(value => value + 1);
      await refresh();
      if (status?.inProgress && status.conflicted.length > 0) {
        setConflict(status);
        addLog(`Merge stopped on conflicts in ${status.conflicted.length} file${status.conflicted.length === 1 ? '' : 's'} — resolve them below.`, 'info');
        showConflicts();
      } else {
        if (status?.inProgress) setConflict(status);
        addLog(message, 'error');
        notify(message, 'error');
      }
    } finally {
      setMerging(false);
    }
  };

  const showConflicts = () =>
    window.requestAnimationFrame(() =>
      document.querySelector('.merge-branch__conflict')?.scrollIntoView({ block: 'start', behavior: 'smooth' }));

  const finishMerge = async () => {
    if (await conflictContinue()) {
      setRevision(value => value + 1);
      addLog(`Merge committed on ${currentBranch}.`, 'success');
      setConflict(null);
    }
  };

  const doAbort = async () => {
    try {
      await mergeAbort();
      addLog('Merge aborted — repository restored.', 'info');
      setConflict(null);
      await refresh();
      notify('Merge aborted', 'success');
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    }
  };

  const adds = preview?.files.reduce((total, file) => total + file.additions, 0) ?? 0;
  const deletes = preview?.files.reduce((total, file) => total + file.deletions, 0) ?? 0;

  return (
    <div className="npr merge-branch-page">
      <h2 className="npr-title">Merge branch</h2>
      <p className="npr-lead">Review incoming commits and files before merging. Choosing a target switches the checked-out branch.</p>

      <div className="npr-compare">
        <GitCompareArrows size={16} className="npr-compare__icon" aria-hidden="true" />
        <RefCombobox label="Target branch" refs={targets} value={targetRef} disabled={!targets.length || busy || merging || !!conflict || repository?.rebaseInProgress}
          onChange={ref => {
            resetDetails();
            void checkoutBranch(describeRef(ref).name);
          }} />
        <span className="npr-compare__arrow" aria-hidden="true">←</span>
        <RefCombobox label="Source branch" refs={sources} value={sourceRef} disabled={!sources.length || busy || merging || !!conflict}
          onChange={ref => { resetDetails(); setSource(ref); }} />
        <span className="npr-compare__status" role="status">
          {!targetRef ? 'Check out a local target branch.'
            : !sourceRef ? 'No other branches available.'
              : result && 'error' in result ? <span className="npr-compare__bad">{result.error}</span>
                : !preview ? 'Comparing…'
                  : preview.upToDate ? 'Already up to date.'
                    : <>{preview.commits.length} commits, {preview.files.length} files changed <span className="npr-add">+{adds}</span> <span className="npr-del">−{deletes}</span></>}
        </span>
      </div>

      <div className="merge-branch__review-actions">
        <label>
          Strategy{' '}
          <select className="commit-list-sort" value={strategy} onChange={event => setStrategy(event.target.value as MergeStrategy)} disabled={merging || !!conflict}>
            {STRATEGIES.map(entry => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
          </select>
        </label>
        <span className="npr-muted">{STRATEGIES.find(entry => entry.id === strategy)?.detail}</span>
        <button type="button" className="merge-branch__run-btn" disabled={!canMerge} onClick={() => void doMerge()}>
          <GitMerge size={14} />{merging ? 'Merging…' : `Merge ${effectiveSource || '…'} into ${currentBranch || '…'}`}
        </button>
        {conflict && conflict.conflicted.length === 0 && (
          <button type="button" className="merge-branch__abort-btn" onClick={() => void doAbort()}>Abort merge</button>
        )}
      </div>

      {conflict && (
        <section className={`merge-branch__section merge-branch__conflict${conflict.conflicted.length ? ' merge-branch__conflict--editor' : ''}`}>
          {conflict.conflicted.length === 0 ? (
            <>
              <h3 className="merge-branch__section-title">
                <CheckCircle2 size={13} strokeWidth={1.5} />
                Conflicts resolved
              </h3>
              <p className="merge-branch__conflict-resolved">
                Every conflicted file is staged — commit to finish the merge.
              </p>
              <button type="button" className="merge-branch__run-btn" disabled={busy} onClick={() => void finishMerge()}>
                <CheckCircle2 size={14} strokeWidth={1.5} /> Commit merge
              </button>
            </>
          ) : (
            <MergeConflictPanel
              conflicted={conflict.conflicted}
              currentBranch={currentBranch}
              fallbackSource={effectiveSource}
              squash={!!conflict.squash}
              onFinished={(incoming) => {
                const message = conflict.squash
                  ? 'Conflicts resolved and staged. Commit them in Working changes to finish the squash merge.'
                  : `Merged ${incoming} into ${currentBranch} — conflicts resolved.`;
                addLog(message, 'success');
                if (conflict.squash) notify(message, 'success');
                setConflict(null);
                setRevision(value => value + 1);
              }}
              onAbort={doAbort}
            />
          )}
        </section>
      )}

      {log.length > 0 && (
        <section className="merge-branch__section">
          <h3 className="merge-branch__section-title">Log</h3>
          <ul className="merge-branch__log">
            {log
              .slice()
              .reverse()
              .map((entry, index) => (
                <li key={index} className={`merge-branch__log-row merge-branch__log-row--${entry.kind}`}>
                  {entry.kind === 'success' && <CheckCircle2 size={12} strokeWidth={1.5} />}
                  {entry.kind === 'error' && <AlertTriangle size={12} strokeWidth={1.5} />}
                  <span>{entry.text}</span>
                </li>
              ))}
          </ul>
        </section>
      )}

      <div className="npr-changes">
        <div className="npr-tabs npr-tabs--page" role="tablist" aria-label="Incoming changes">
          <button type="button" role="tab" aria-selected={tab === 'commits'} className={tab === 'commits' ? 'is-active' : ''} onClick={() => setTab('commits')}>
            <GitCommitHorizontal size={13} /> Commits <span className="npr-count">{preview?.commits.length ?? 0}</span>
          </button>
          <button type="button" role="tab" aria-selected={tab === 'files'} className={tab === 'files' ? 'is-active' : ''} onClick={() => setTab('files')}>
            <FileText size={13} /> Files changed <span className="npr-count">{preview?.files.length ?? 0}</span>
          </button>
        </div>
        {preview && (tab === 'commits' ? (
          preview.commits.length === 0 ? <p className="npr-muted npr-none">No incoming commits.</p> : (
            <ul className="npr-list" aria-label="Incoming commits">
              {preview.commits.map(commit => {
                const open = expandedCommit === commit.oid;
                return (
                  <li key={commit.oid}>
                    <CommitAccordionButton className="npr-list__row" expanded={open} title={commit.summary}
                      onClick={() => {
                        setExpandedCommit(open ? null : commit.oid);
                        if (!open) shareCommitWithChat({ oid: commit.oid, summary: commit.summary });
                      }}>
                      <span className="npr-list__main">{commit.summary}</span>
                      <span className="npr-list__meta"><AuthorAvatar row={commit} avatarMap={avatarMap} className="author-avatar--compact" size={32} decorative />{' '}{commit.authorName} · {relativeTime(commit.timeSeconds)}</span>
                      <code>{commit.shortOid}</code>
                    </CommitAccordionButton>
                    {open && <NprCommitDetails oid={commit.oid} onOpenFile={openCommitFile} />}
                  </li>
                );
              })}
            </ul>
          )
        ) : (
          preview.files.length === 0 ? <p className="npr-muted npr-none">No incoming file changes.</p> : (
            <ul className="npr-list" aria-label="Incoming files">
              {preview.files.map(file => (
                <li key={file.path}>
                  <button type="button" className="npr-list__row" title={`Compare ${file.path}`} onClick={() => openBranchFile(file.path)}>
                    <span className={`npr-status npr-status--${file.status}`}>{file.status}</span>
                    <span className="npr-list__main">{file.path}</span>
                    <span className="npr-list__meta"><span className="npr-add">+{file.additions}</span> <span className="npr-del">−{file.deletions}</span></span>
                    <FileDiff size={13} className="npr-open-icon" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )
        ))}
      </div>
      {diffView && <RefDiffDialog {...diffView} onClose={() => setDiffView(null)} />}
    </div>
  );
}
