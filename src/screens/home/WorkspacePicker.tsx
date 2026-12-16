import { useId, useState } from 'react';
import {
  ArrowUpRight,
  ChevronRight,
  Download,
  FolderOpen,
  GitBranch,
  History,
  Monitor,
  Server,
  UserRound,
  X,
} from 'lucide-react';
import { AppIcon } from '../../app/tabs/AppIcon';
import { appById, type AppId } from '../../app/tabs/applications';
import { useRepository } from '../../hooks/useRepository';
import { SshWorkspace } from './SshWorkspace';
import {
  computerWorkspaceLabel,
  ensureUserWorkspace,
  isComputerWorkspace,
  isUserWorkspace,
  useUserProfile,
  userWorkspaceLabel,
} from '../../lib/userProfile';
import { readCachedProfile } from '../../lib/ghProfile';
import './WorkspacePicker.css';

/** Where a workspace comes from: a local repository, a server over SSH, or the user's own
 * workspace in `~/.pigry/users/<username>`. */
export type WorkspaceType = 'local' | 'server' | 'user';

interface WorkspacePickerProps {
  /** Application hosting this workspace picker; none when it is the new-tab page's own. */
  app?: AppId;
  /** Heading of the card. */
  title?: string;
  workspaceType?: WorkspaceType;
  onWorkspaceTypeChange?: (type: WorkspaceType) => void;
  /** Called once the user picks or confirms a workspace in this tab, with its folder — `ssh://…`
   * for one on a server. */
  onWorkspaceReady?: (workspace: string) => void;
  /** Turns the card into a dialog over a tab that already holds a repository. */
  onClose?: () => void;
}

/** `folder` + separator + `name`, with the separator the folder already uses. */
function joinPath(folder: string, name: string): string {
  const separator = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
  return folder.replace(/[\\/]+$/, '') + separator + name;
}

/**
 * Repository picker shown inside Editor and Github until a workspace is chosen
 * for that tab — or, as a dialog, when switching repositories, or over the
 * new-tab page for its "Connect to a server…".
 */
export function WorkspacePicker({
  app,
  title = 'Open your workspace',
  workspaceType = 'local',
  onWorkspaceTypeChange,
  onWorkspaceReady,
  onClose,
}: WorkspacePickerProps) {
  const [cloneUrl, setCloneUrl] = useState('');
  const [cloneTarget, setCloneTarget] = useState('');
  const [cloneOpen, setCloneOpen] = useState(false);
  const titleId = useId();
  const { state, pickRepository, openRepository, cloneRepo, busy, error, refresh, notify } =
    useRepository();
  const profile = useUserProfile();
  // The gh account's name and avatar, when the cache holds the account that names the folder.
  const cachedGh = readCachedProfile();
  const ghUser = profile?.login && cachedGh?.login === profile.login ? cachedGh : null;
  const [openingUser, setOpeningUser] = useState(false);
  const [openingComputer, setOpeningComputer] = useState(false);

  const recent = state?.recent ?? [];
  const activePath = state?.activePath ?? null;
  const appDef = app ? appById(app) : undefined;

  const repoName = (path: string) => {
    if (isUserWorkspace(path, profile)) return userWorkspaceLabel(profile);
    if (isComputerWorkspace(path, profile)) return computerWorkspaceLabel(profile);
    const parts = path.split(/[\\/]/).filter(Boolean);
    return parts[parts.length - 1] ?? path;
  };

  const userOpen = isUserWorkspace(activePath, profile);
  const computerOpen = isComputerWorkspace(activePath, profile);
  // The computer account's workspace is offered under Local — unless it is the one User offers:
  // no account is signed in, or the one that is is named like the computer's.
  const userIsComputer = profile?.login === null || isComputerWorkspace(profile?.workspacePath, profile);

  // The workspace already open is the one to go on with.
  const keep = (path: string | null) => {
    if (path) onWorkspaceReady?.(path);
    onClose?.();
  };

  // The user's own workspace opens like any repository; it is created on first use.
  const handleOpenUser = async () => {
    if (userOpen) {
      keep(activePath);
      return;
    }
    setOpeningUser(true);
    try {
      const path = await ensureUserWorkspace();
      if (await openRepository(path)) onWorkspaceReady?.(path);
    } catch (failure) {
      notify(failure instanceof Error ? failure.message : String(failure), 'error');
    } finally {
      setOpeningUser(false);
    }
  };

  // The computer account's workspace opens the same way, and is created on first use too.
  const handleOpenComputer = async () => {
    if (computerOpen) {
      keep(activePath);
      return;
    }
    setOpeningComputer(true);
    try {
      const path = await ensureUserWorkspace('computer');
      if (await openRepository(path)) onWorkspaceReady?.(path);
    } catch (failure) {
      notify(failure instanceof Error ? failure.message : String(failure), 'error');
    } finally {
      setOpeningComputer(false);
    }
  };

  const handlePick = async () => {
    const picked = await pickRepository();
    if (picked) onWorkspaceReady?.(picked);
  };

  const handleClone = async () => {
    if (!cloneUrl || !cloneTarget) return;
    const cloned = await cloneRepo(cloneUrl, cloneTarget);
    if (cloned) onWorkspaceReady?.(cloned);
  };

  const handleOpenRecent = async (path: string, isOpen: boolean) => {
    if (isOpen) {
      keep(path);
      return;
    }
    const ok = await openRepository(path);
    if (ok) onWorkspaceReady?.(path);
  };

  return (
    <div
      className={`workspace-picker${onClose ? ' workspace-picker--dialog' : ''}`}
      role={onClose ? 'dialog' : undefined}
      aria-modal={onClose ? true : undefined}
      aria-labelledby={onClose ? titleId : undefined}
    >
      <div className="workspace-picker__wrap">
        <div className={`home__card${workspaceType === 'server' ? ' home__card--server' : ''}`}>
          <div className="home__card-top">
            <div className="home__card-heading">
              {app && appDef && (
                <span className="home__eyebrow workspace-picker__app">
                  <AppIcon app={app} size={13} />
                  {appDef.label.toUpperCase()}
                </span>
              )}
              <h2 id={onClose ? titleId : undefined}>{title}</h2>
              <p>
                {workspaceType === 'local'
                  ? 'Open or clone a local repository.'
                  : workspaceType === 'user'
                    ? 'Work in your own workspace, with your data kept under your name.'
                    : 'Connect over SSH and choose a server folder.'}
              </p>
            </div>
            {onClose && (
              // The app behind the dialog is inert, so the dialog takes the focus when it opens.
              <button
                type="button"
                className="icon-button"
                aria-label="Close"
                title="Close"
                autoFocus
                onClick={onClose}
              >
                <X size={14} strokeWidth={1.5} />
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
              <button
                type="button"
                className={`segmented__item${workspaceType === 'user' ? ' is-active' : ''}`}
                aria-pressed={workspaceType === 'user'}
                onClick={() => onWorkspaceTypeChange('user')}
              >
                <UserRound size={14} /> User
              </button>
            </div>
          )}

          {workspaceType === 'server' ? (
            <SshWorkspace onWorkspaceReady={onWorkspaceReady} />
          ) : workspaceType === 'user' ? (
            <div className="workspace-user">
              <div className="workspace-user__who">
                {ghUser?.avatarUrl ? (
                  <img className="workspace-user__avatar" src={ghUser.avatarUrl} alt="" />
                ) : (
                  <span className="workspace-user__avatar workspace-user__avatar--icon">
                    <UserRound size={16} strokeWidth={1.5} />
                  </span>
                )}
                <span className="workspace-user__text">
                  <strong>{ghUser?.name || profile?.login || profile?.username || 'You'}</strong>
                  <span>
                    {profile?.login
                      ? `GitHub · ${profile.login}`
                      : 'Not signed in to GitHub — using your computer account name'}
                  </span>
                </span>
              </div>
              <dl className="workspace-user__paths">
                <dt>Workspace</dt>
                <dd title={profile?.workspacePath}>{profile?.workspacePath ?? '…'}</dd>
                <dt>Data</dt>
                <dd title={profile ? joinPath(profile.storagePath, 'data') : undefined}>
                  {profile ? joinPath(profile.storagePath, 'data') : '…'}
                </dd>
              </dl>
              <p className="workspace-user__hint">
                Chats, notes, drawings and everything else Pigry keeps go to your data folder whenever no
                repository is selected, too.
              </p>
              <div className="home__actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => void handleOpenUser()}
                  disabled={busy || openingUser || openingComputer || !profile}
                >
                  <UserRound size={13} strokeWidth={1.5} />
                  {userOpen ? 'Keep my workspace' : 'Open my workspace'} <ArrowUpRight size={15} />
                </button>
              </div>
            </div>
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

              {/* "My computer", under Local as the user's own workspace is under User — unless that is
                  this one: no account of the user's is signed in, or it is named like the computer's. */}
              {profile && !userIsComputer && (
                <div className="workspace-user workspace-computer">
                  <p className="home__recent-heading">
                    <Monitor size={11} strokeWidth={1.5} />
                    My computer
                  </p>
                  <dl className="workspace-user__paths">
                    <dt>Account</dt>
                    <dd>{profile.computerUsername}</dd>
                    <dt>Workspace</dt>
                    <dd title={profile.computerWorkspacePath}>{profile.computerWorkspacePath}</dd>
                    <dt>Data</dt>
                    <dd title={joinPath(profile.computerStoragePath, 'data')}>
                      {joinPath(profile.computerStoragePath, 'data')}
                    </dd>
                  </dl>
                  <div className="home__actions">
                    <button
                      type="button"
                      className="outline-button"
                      onClick={() => void handleOpenComputer()}
                      disabled={busy || openingComputer || openingUser}
                    >
                      <Monitor size={13} strokeWidth={1.5} />
                      {computerOpen ? 'Keep my computer' : 'Open my computer'} <ArrowUpRight size={15} />
                    </button>
                  </div>
                </div>
              )}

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
