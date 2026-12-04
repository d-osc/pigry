import { useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  ChevronRight,
  Download,
  FolderOpen,
  GitBranch,
  History,
  Server,
} from 'lucide-react';
import { AppIcon } from '../../app/tabs/AppIcon';
import { appById, type AppId } from '../../app/tabs/applications';
import { useRepository } from '../../hooks/useRepository';
import { SshWorkspace } from './SshWorkspace';
import './WorkspacePicker.css';

interface WorkspacePickerProps {
  /** Application hosting this workspace picker (Editor or Github). */
  app: Extract<AppId, 'editor' | 'github'>;
  workspaceType?: 'local' | 'server';
  onWorkspaceTypeChange?: (type: 'local' | 'server') => void;
  /** Called once the user picks or confirms a workspace in this tab. */
  onWorkspaceReady?: () => void;
  /** Shown when a repository is already open and the user can return to it. */
  onBack?: () => void;
}

/**
 * Repository picker shown inside Editor and Github until a workspace is chosen
 * for that tab (or when switching repositories / connecting over SSH).
 */
export function WorkspacePicker({
  app,
  workspaceType = 'local',
  onWorkspaceTypeChange,
  onWorkspaceReady,
  onBack,
}: WorkspacePickerProps) {
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneTarget, setCloneTarget] = useState('');
  const [cloneOpen, setCloneOpen] = useState(false);
  const { state, pickRepository, openRepository, cloneRepo, busy, error, refresh } =
    useRepository();

  const recent = state?.recent ?? [];
  const activePath = state?.activePath ?? null;
  const appDef = appById(app);

  const repoName = (path: string) => {
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? path;
  };

  const handlePick = async () => {
    const ok = await pickRepository();
    if (ok) onWorkspaceReady?.();
  };

  const handleClone = async () => {
    if (!cloneUrl || !cloneTarget) return;
    const ok = await cloneRepo(cloneUrl, cloneTarget);
    if (ok) onWorkspaceReady?.();
  };

  const handleOpenRecent = async (path: string, isOpen: boolean) => {
    if (isOpen) {
      onWorkspaceReady?.();
      onBack?.();
      return;
    }
    const ok = await openRepository(path);
    if (ok) onWorkspaceReady?.();
  };

  return (
    <div className="workspace-picker">
      <div className="workspace-picker__wrap">
        <div className={`home__card${workspaceType === 'server' ? ' home__card--server' : ''}`}>
          <div className="home__card-top">
            <div className="home__card-heading">
              <span className="home__eyebrow workspace-picker__app">
                <AppIcon app={app} size={13} />
                {appDef.label.toUpperCase()}
              </span>
              <h2>Open your workspace</h2>
              <p>
                {workspaceType === 'local'
                  ? 'Open or clone a local repository.'
                  : 'Connect over SSH and choose a server folder.'}
              </p>
            </div>
            {onBack && (
              <button
                type="button"
                className="outline-button home__back"
                onClick={onBack}
              >
                <ArrowLeft size={12} strokeWidth={1.5} />
                Back to {appDef.label}
              </button>
            )}
          </div>

          {onWorkspaceTypeChange && (
            <div className="segmented home__workspace-types" role="group" aria-label="Workspace type">
              <button
                type="button"
                className={`segmented__item${workspaceType === 'local' ? ' is-active' : ''}`}
                aria-pressed={workspaceType === 'local'}
                onClick={() => onWorkspaceTypeChange('local')}
              >
                <FolderOpen size={14} /> Local
              </button>
              <button
                type="button"
                className={`segmented__item${workspaceType === 'server' ? ' is-active' : ''}`}
                aria-pressed={workspaceType === 'server'}
                onClick={() => onWorkspaceTypeChange('server')}
              >
                <Server size={14} /> Server
              </button>
            </div>
          )}

          {workspaceType === 'server' ? (
            <SshWorkspace onWorkspaceReady={onWorkspaceReady} />
          ) : (
            <>
              <div className="home__actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void handlePick()}
                  disabled={busy}
                >
                  <FolderOpen size={13} strokeWidth={1.5} />
                  Open repository <ArrowUpRight size={15} />
                </button>
                <button
                  type="button"
                  className="outline-button"
                  aria-expanded={cloneOpen}
                  onClick={() => setCloneOpen((open) => !open)}
                  disabled={busy}
                >
                  <Download size={12} strokeWidth={1.5} />
                  Clone repository
                </button>
              </div>

              {cloneOpen && (
                <div className="home__clone">
                  <input
                    className="home__clone-input"
                    aria-label="Repository URL"
                    placeholder="Repository URL…"
                    value={cloneUrl}
                    onChange={(event) => setCloneUrl(event.target.value)}
                    spellCheck={false}
                  />
                  <input
                    className="home__clone-input"
                    aria-label="Target directory"
                    placeholder="Target directory…"
                    value={cloneTarget}
                    onChange={(event) => setCloneTarget(event.target.value)}
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className="primary-button"
                    onClick={() => void handleClone()}
                    disabled={busy || !cloneUrl || !cloneTarget}
                  >
                    <Download size={12} strokeWidth={1.5} />
                    Clone
                  </button>
                  <p className="home__clone-hint">
                    The cloned repository opens automatically when finished.
                  </p>
                </div>
              )}

              {error && (
                <p className="home__error" role="alert">
                  {error}{' '}
                  <button type="button" onClick={() => void refresh()}>
                    Retry
                  </button>
                </p>
              )}

              <div className="home__recent">
                <p className="home__recent-heading">
                  <History size={11} strokeWidth={1.5} />
                  Recent repositories
                </p>
                {recent.length === 0 ? (
                  <p className="home__recent-empty">
                    No repositories yet — open a folder above to get started.
                  </p>
                ) : (
                  recent.map((path, index) => {
                    const isOpen = path === activePath;
                    const chip = isOpen
                      ? 'Open now'
                      : index === 0 && !activePath
                        ? 'Last opened'
                        : null;
                    return (
                      <button
                        key={path}
                        type="button"
                        className="home__recent-item"
                        onClick={() => void handleOpenRecent(path, isOpen)}
                        disabled={busy}
                        title={path}
                      >
                        <span className="home__recent-icon">
                          <GitBranch size={13} strokeWidth={1.25} />
                        </span>
                        <span className="home__recent-text">
                          <span className="home__recent-name">
                            {repoName(path)}
                            {chip && <em className="home__recent-chip">{chip}</em>}
                          </span>
                          <span className="home__recent-path">{path}</span>
                        </span>
                        <ChevronRight size={13} strokeWidth={1.25} className="home__recent-go" />
                      </button>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
