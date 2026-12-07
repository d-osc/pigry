import { ChevronDown, FolderOpen, GitBranch, UserRound } from 'lucide-react';
import { WORKSPACE_PICKER } from '../../app/tabs/tabSession';
import { isTauri } from '../../lib/tauriClient';
import { isUserWorkspace, useUserProfile } from '../../lib/userProfile';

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
  /** The repository the page's applications open in: a folder, `WORKSPACE_PICKER`, or undefined for
   * the user's own workspace. */
  value?: string;
  /** Recent repositories, offered after the user's own workspace. */
  recent?: readonly string[];
  /** The user's workspace is being created for the application that is opening. */
  busy?: boolean;
  onChange: (workspace: string | undefined) => void;
  /** "Choose folder…": the page opens its applications in the folder picked. */
  onChooseFolder: () => void;
}

/** The repository a new-tab page opens its applications in. */
export function RepositorySelect({
  value,
  recent = [],
  busy = false,
  onChange,
  onChooseFolder,
}: RepositorySelectProps) {
  const profile = useUserProfile();
  const userLabel = profile ? `My workspace (${profile.username})` : 'My workspace';
  const isRepo = value !== undefined && value !== WORKSPACE_PICKER;
  const repos = recent.filter((path) => !isUserWorkspace(path, profile));
  // A folder picked with "Choose folder…" is not among the recent ones until the backend lists it.
  if (isRepo && !repos.includes(value)) repos.push(value);
  const labels = repoLabels(repos);
  const Icon = value === WORKSPACE_PICKER ? FolderOpen : value === undefined ? UserRound : GitBranch;
  const current =
    value === WORKSPACE_PICKER
      ? 'Open your workspace…'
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
          if (next === FOLDER) onChooseFolder();
          else onChange(next === USER ? undefined : next);
        }}
      >
        <option value={USER}>{userLabel}</option>
        {repos.map((path, index) => (
          <option key={path} value={path} title={path}>
            {labels[index]}
          </option>
        ))}
        {isTauri() && <option value={FOLDER}>Choose folder…</option>}
        <option value={WORKSPACE_PICKER}>Open your workspace…</option>
      </select>
    </label>
  );
}
