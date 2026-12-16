import { ChevronDown, FolderOpen, GitBranch, Monitor, Server, UserRound } from 'lucide-react';
import {
  WORKSPACE_COMPUTER,
  WORKSPACE_PICKER,
  WORKSPACE_SERVER,
} from '../../app/tabs/tabSession';
import { isTauri } from '../../lib/tauriClient';
import {
  computerWorkspaceLabel,
  isComputerWorkspace,
  isUserWorkspace,
  useUserProfile,
  userWorkspaceLabel,
} from '../../lib/userProfile';

/** The select's value for the user's own workspace; the new-tab page keeps no choice for it. */
const USER = 'user';
/** The select's value of "Choose folder…", which picks a repository instead of choosing one. */
const FOLDER = 'folder';

/** A repository's name in the list: its folder, with the folder above it in front while another
 * listed repository lives in a folder of the same name. */
function repoLabels(paths: readonly string[]): string[] {
  const segments = (path: string) => path.split(/[\\/]/).filter(Boolean);
  const name = (path: string) => segments(path).pop() ?? path;
  const counts = new Map<string, number>();
  for (const path of paths) counts.set(name(path), (counts.get(name(path)) ?? 0) + 1);
  return paths.map((path) => {
    const folders = segments(path);
    // Two repositories in folders of the same name: the folder above each tells them apart.
    return counts.get(name(path)) === 1 ? name(path) : `${folders[folders.length - 2] ?? ''}/${name(path)}`;
  });
}

interface RepositorySelectProps {
  /** The repository the page's applications open in: a folder, `WORKSPACE_PICKER` to choose inside
   * the application, `WORKSPACE_COMPUTER` for the computer account's own workspace, or undefined for
   * the user's own workspace. */
  value?: string;
  /** Recent repositories, offered under Local after the computer account's workspace. */
  recent?: readonly string[];
  /** The user's workspace is being created for the application that is opening. */
  busy?: boolean;
  onChange: (workspace: string | undefined) => void;
  /** "Choose folder…": the page opens its applications in the folder picked. */
  onChooseFolder: () => void;
  /** "Connect to a server…": the workspace picker comes up as a dialog over the page, at its
   * Server side, and the folder chosen there becomes the page's choice. */
  onConnectServer: () => void;
}

/** What a server workspace is called in the list: its address, without the `ssh://`. */
function serverLabel(uri: string): string {
  return uri.replace(/^ssh:\/\//, '');
}

/** The repository a new-tab page opens its applications in, offered by kind of workspace as the
 * "Open your workspace" picker inside the applications offers it: the user's own under User, this
 * computer's under Local with its repositories, and a server's under Server. */
export function RepositorySelect({
  value,
  recent = [],
  busy = false,
  onChange,
  onChooseFolder,
  onConnectServer,
}: RepositorySelectProps) {
  const profile = useUserProfile();
  const signedOut = profile?.login === null;
  // The user is the computer's account while no account is signed in, or when the account is named
  // like it: the two workspaces are one then, and offered once.
  const oneWorkspace = signedOut || isComputerWorkspace(profile?.workspacePath, profile);
  const userLabel = signedOut ? computerWorkspaceLabel(profile) : userWorkspaceLabel(profile);
  const computerLabel = computerWorkspaceLabel(profile);
  // The server folder the page's dialog connected to: offered under Server while it is the choice.
  const server = value?.startsWith('ssh://') ? value : null;
  const isRepo =
    value !== undefined && !server && value !== WORKSPACE_PICKER && value !== WORKSPACE_COMPUTER;
  // Each of the two workspaces has an option of its own, so neither is a recent repository.
  const repos = recent.filter((path) => !isUserWorkspace(path, profile) && !isComputerWorkspace(path, profile));
  // A folder picked with "Choose folder…" is not among the recent ones until the backend lists it.
  if (isRepo && !repos.includes(value)) repos.push(value);
  const labels = repoLabels(repos);
  const Icon =
    value === WORKSPACE_PICKER
      ? FolderOpen
      : server
        ? Server
        : value === WORKSPACE_COMPUTER
          ? Monitor
          : value === undefined
            ? UserRound
            : GitBranch;
  const current =
    value === WORKSPACE_PICKER
      ? 'Open your workspace…'
      : server
        ? serverLabel(server)
        : value === WORKSPACE_COMPUTER
          ? computerLabel
          : value === undefined
            ? userLabel
            : labels[repos.indexOf(value)];

  return (
    <label className="home__repo" title="The repository this tab's applications open in">
      <span className="home__repo-label">Repository</span>
      <span className="home__repo-value">
        <Icon size={13} strokeWidth={1.5} aria-hidden="true" />
        <span className="home__repo-name">{current}</span>
      </span>
      <ChevronDown className="home__repo-chevron" size={12} strokeWidth={1.75} aria-hidden="true" />
      <select
        className="home__repo-input"
        aria-label="Repository"
        value={value ?? USER}
        disabled={busy}
        onChange={(event) => {
          const next = event.target.value;
          // Each of the two asks for its repository somewhere else; neither is kept as the choice.
          if (next === FOLDER) onChooseFolder();
          else if (next === WORKSPACE_SERVER) onConnectServer();
          else onChange(next === USER ? undefined : next);
        }}
      >
        {/* The page's default is the user's own workspace: under User while an account is signed
            in, and the first of Local without one — the user is the computer's account then. */}
        {!signedOut && (
          <optgroup label="User">
            <option value={USER}>{userLabel}</option>
          </optgroup>
        )}
        <optgroup label="Local">
          {signedOut && <option value={USER}>{userLabel}</option>}
          {/* Kept while it is the page's choice, though the user has since signed out. */}
          {(!oneWorkspace || value === WORKSPACE_COMPUTER) && (
            <option value={WORKSPACE_COMPUTER}>{computerLabel}</option>
          )}
          {repos.map((path, index) => (
            <option key={path} value={path} title={path}>
              {labels[index]}
            </option>
          ))}
          {isTauri() && <option value={FOLDER}>Choose folder…</option>}
        </optgroup>
        {isTauri() && (
          <optgroup label="Server">
            {server && (
              <option value={server} title={server}>
                {serverLabel(server)}
              </option>
            )}
            <option value={WORKSPACE_SERVER}>Connect to a server…</option>
          </optgroup>
        )}
        <option value={WORKSPACE_PICKER}>Open your workspace…</option>
      </select>
    </label>
  );
}
