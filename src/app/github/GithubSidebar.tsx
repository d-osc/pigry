import { useMemo, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsLeft,
  Cloud,
  FolderGit2,
  GitBranch,
  Plus,
  Search,
  Settings,
  Tag as TagIcon,
  X,
} from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { useOpenPrCount } from '../../lib/prCount';
import { navIcons, type NavId } from '../navigation';
import { appById, type AppSection } from '../tabs/applications';
import './GithubSidebar.css';

/** Branch lane colors, cycled in list order (matches the commit graph lanes). */
export const laneColor = (index: number) =>
  `var(--lane-${(index % 4) + 1})`;

function Section({
  title,
  count,
  defaultOpen = true,
  action,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="nav-section">
      <div className="nav-section__head-row">
        <button className="nav-section__head" type="button" onClick={() => setOpen(!open)}>
          {open ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
          <span className="nav-section__title">{title}</span>
          {count !== undefined && <span className="nav-section__count">{count}</span>}
        </button>
        {action && <div className="nav-section__action">{action}</div>}
      </div>
      {open && <div className="nav-section__body">{children}</div>}
    </section>
  );
}

interface GithubSidebarProps {
  activeSection: NavId;
  onNavigate: (section: NavId) => void;
  /** Shows the screen in a tab of its own (Ctrl+click or middle-click). */
  onOpenInNewTab: (section: NavId) => void;
  onOpenSettings: () => void;
  /** Folds the whole side bar away (GithubApp keeps the state). */
  onCollapse?: () => void;
}

/** Side bar of the Github application: its screens, then the repository's
 * branches, remotes, tags and stashes. */
export function GithubSidebar({
  activeSection,
  onNavigate,
  onOpenInNewTab,
  onOpenSettings,
  onCollapse,
}: GithubSidebarProps) {
  const {
    repository,
    checkoutBranch,
    createBranch,
    deleteBranch,
    createTag,
    deleteTag,
    stashApply,
    stashPop,
    stashDrop,
    stash,
    openRepository,
    busy,
  } = useRepository();
  const openPrCount = useOpenPrCount(repository?.localPath);
  const [creating, setCreating] = useState(false);
  const [tagCreating, setTagCreating] = useState(false);
  const [newTagName, setNewTagName] = useState('');
  const [newName, setNewName] = useState('');
  const [query, setQuery] = useState('');

  // The screens, grouped under the headings of the application definition.
  const groups = useMemo(() => {
    const byGroup = new Map<string, AppSection[]>();
    for (const section of appById('github').sections ?? []) {
      byGroup.set(section.group, [...(byGroup.get(section.group) ?? []), section]);
    }
    return [...byGroup];
  }, []);

  if (!repository) return null;

  const q = query.trim().toLowerCase();
  const filteredGroups = q
    ? groups
        .map(([group, sections]) => [group, sections.filter((s) => s.label.toLowerCase().includes(q))] as const)
        .filter(([, sections]) => sections.length > 0)
    : groups;
  const firstMatch = filteredGroups[0]?.[1][0];
  const conflictedCount = new Set(repository.files.filter((f) => f.status === 'C').map((f) => f.path)).size;

  const submitNewBranch = () => {
    const trimmed = newName.trim();
    setCreating(false);
    setNewName('');
    if (trimmed) void createBranch(trimmed, true);
  };

  const submitNewTag = () => {
    const trimmed = newTagName.trim();
    setTagCreating(false);
    setNewTagName('');
    if (trimmed) void createTag(trimmed);
  };

  const handleBranchClick = (event: React.MouseEvent, name: string) => {
    if (busy) return;
    if (event.shiftKey) {
      void deleteBranch(name);
    } else {
      void checkoutBranch(name);
    }
  };

  return (
    <aside className="nav-sidebar">
      <div className="nav-sidebar__topbar">
        <span className="nav-sidebar__app">Github</span>
        {onCollapse && (
          <button
            type="button"
            className="nav-sidebar__collapse"
            aria-label="Collapse side bar"
            title="Collapse side bar (Ctrl+B)"
            onClick={onCollapse}
          >
            <ChevronsLeft size={13} strokeWidth={1.5} />
          </button>
        )}
      </div>

      <div className="nav-search" role="search">
        <Search size={12} strokeWidth={1.5} className="nav-search__icon" />
        <input
          className="nav-search__input"
          type="text"
          value={query}
          placeholder="Search menu…"
          aria-label="Search the Github menu"
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') setQuery('');
            if (event.key === 'Enter' && firstMatch) onNavigate(firstMatch.id);
          }}
        />
        {query && (
          <button
            type="button"
            className="nav-search__clear"
            aria-label="Clear search"
            title="Clear (Esc)"
            onClick={() => setQuery('')}
          >
            <X size={11} strokeWidth={1.75} />
          </button>
        )}
      </div>

      <nav className="nav-sidebar__screens">
        {filteredGroups.length === 0 ? (
          <p className="nav-search__empty">No match for “{query.trim()}”</p>
        ) : (
          filteredGroups.map(([group, sections]) => (
            <div key={group} className="nav-sidebar__group">
              <p className="nav-sidebar__group-title">{group}</p>
              <nav>
                {sections.map(({ id, label }) => {
                  const Icon = navIcons[id];
                  const changed = id === 'working-changes' ? repository.files.length : 0;
                  return (
                    <button
                      key={id}
                      type="button"
                      className={`nav-item${activeSection === id ? ' nav-item--active' : ''}`}
                      onClick={(event) =>
                        event.ctrlKey || event.metaKey ? onOpenInNewTab(id) : onNavigate(id)
                      }
                      onAuxClick={(event) => {
                        if (event.button === 1) onOpenInNewTab(id);
                      }}
                      title={`${label} (Ctrl+click opens it in a new tab)`}
                    >
                      <Icon size={13} className="nav-item__icon" strokeWidth={1.25} />
                      <span className="nav-item__label">{label}</span>
                      {changed > 0 && <span className="nav-item__badge">{changed}</span>}
                      {id === 'merge-conflicts' && conflictedCount > 0 && (
                        <span
                          className="nav-item__badge nav-item__badge--warn"
                          aria-label={`${conflictedCount} conflicted file${conflictedCount === 1 ? '' : 's'}`}
                        >
                          {conflictedCount}
                        </span>
                      )}
                      {id === 'pull-commits' && repository.upstream && repository.upstream.behind > 0 && (
                        <span className="nav-item__badge">{repository.upstream.behind}</span>
                      )}
                      {id === 'pull-requests' && openPrCount !== null && openPrCount > 0 && (
                        <span
                          className="nav-item__badge"
                          aria-label={`${openPrCount} open pull request${openPrCount === 1 ? '' : 's'}`}
                        >
                          {openPrCount}
                        </span>
                      )}
                    </button>
                  );
                })}
              </nav>
            </div>
          ))
        )}
      </nav>

      <div className="nav-sidebar__refs">
        <Section
          title="Local branches"
          count={repository.branches.length}
          action={
            <button
              type="button"
              className="nav-section__add"
              aria-label="Create branch"
              onClick={() => setCreating(true)}
            >
              <Plus size={7} />
            </button>
          }
        >
          {creating && (
            <div className="nav-branch-create">
              <input
                autoFocus
                className="nav-branch-create__input"
                placeholder="branch name…"
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') submitNewBranch();
                  if (event.key === 'Escape') {
                    setCreating(false);
                    setNewName('');
                  }
                }}
                onBlur={submitNewBranch}
                aria-label="New branch name"
                spellCheck={false}
              />
            </div>
          )}
          {repository.branches.map((branch, index) => (
            <button
              key={branch.name}
              type="button"
              className={`nav-branch${branch.isHead ? ' nav-branch--active' : ''}`}
              onClick={(event) => handleBranchClick(event, branch.name)}
              title={
                branch.isHead
                  ? branch.name
                  : `Click to checkout — Shift+click to delete ${branch.name}`
              }
            >
              <GitBranch
                size={10.5}
                className="nav-branch__icon"
                strokeWidth={1.25}
                style={{ color: branch.isHead ? 'var(--accent-text)' : laneColor(index) }}
              />
              <span className="nav-branch__name">{branch.name}</span>
              {branch.isHead && <Check size={10} className="nav-branch__check" />}
            </button>
          ))}
        </Section>

        {repository.remotes.length > 0 && (
          <Section title="Remotes" count={repository.remotes.length}>
            {repository.remotes.map(({ remote, branches }) => (
              <div key={remote} className="nav-remote">
                <div className="nav-remote__head">
                  <Cloud size={11} strokeWidth={1.25} />
                  <span>{remote}</span>
                </div>
                {branches.map((branch) => (
                  <button
                    key={`${remote}/${branch}`}
                    type="button"
                    className="nav-branch nav-branch--remote"
                  >
                    <GitBranch
                      size={10.5}
                      className="nav-branch__icon"
                      strokeWidth={1.25}
                      style={{
                        color: laneColor(repository.branches.findIndex((b) => b.name === branch)),
                      }}
                    />
                    <span className="nav-branch__name">{branch}</span>
                  </button>
                ))}
              </div>
            ))}
          </Section>
        )}

        <Section
          title="Tags"
          count={repository.tagTotal}
          action={
            <button
              type="button"
              className="nav-section__add"
              aria-label="Create tag"
              onClick={() => setTagCreating(true)}
            >
              <Plus size={7} />
            </button>
          }
        >
          {tagCreating && (
            <div className="nav-branch-create">
              <input
                autoFocus
                className="nav-branch-create__input"
                placeholder="tag name…"
                value={newTagName}
                onChange={(event) => setNewTagName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') submitNewTag();
                  if (event.key === 'Escape') {
                    setTagCreating(false);
                    setNewTagName('');
                  }
                }}
                onBlur={submitNewTag}
                aria-label="New tag name"
                spellCheck={false}
              />
            </div>
          )}
          {repository.tags.map((tag) => (
            <button
              key={tag.name}
              type="button"
              className="nav-branch nav-branch--tag"
              onClick={() => {
                if (!busy) void deleteTag(tag.name);
              }}
              title={`Tag on ${tag.commitOid ? tag.commitOid.slice(0, 7) : '?'} — click to delete`}
            >
              <TagIcon size={10.5} className="nav-branch__icon" strokeWidth={1.25} />
              <span className="nav-branch__name">{tag.name}</span>
            </button>
          ))}
        </Section>

        <Section
          title="Stashes"
          count={repository.stashes.length}
          action={
            <button
              type="button"
              className="nav-section__add"
              aria-label="Stash changes"
              title="Stash working changes"
              disabled={busy || repository.files.length === 0}
              onClick={() => void stash()}
            >
              <Plus size={7} />
            </button>
          }
        >
          {repository.stashes.map((stash) => (
            <div key={stash.index} className="nav-stash">
              <span className="nav-stash__icon">
                <Archive size={12} strokeWidth={1.25} />
              </span>
              <span className="nav-branch__name" title={stash.message}>
                {stash.message}
              </span>
              <span className="nav-stash__actions">
                <button
                  type="button"
                  className="nav-stash__btn"
                  title="Apply stash (keep entry)"
                  disabled={busy}
                  onClick={() => void stashApply(stash.index)}
                >
                  A
                </button>
                <button
                  type="button"
                  className="nav-stash__btn"
                  title="Pop stash (apply and remove)"
                  disabled={busy}
                  onClick={() => void stashPop(stash.index)}
                >
                  P
                </button>
                <button
                  type="button"
                  className="nav-stash__btn nav-stash__btn--danger"
                  title="Drop stash"
                  disabled={busy}
                  onClick={() => void stashDrop(stash.index)}
                >
                  ✕
                </button>
              </span>
            </div>
          ))}
        </Section>

        {repository.worktrees.length > 0 && (
          <Section title="Worktrees" count={repository.worktrees.length}>
            {repository.worktrees.map((tree) => (
              <button
                key={tree.name}
                type="button"
                className={`nav-branch${tree.isCurrent ? ' nav-branch--current' : ''}`}
                onClick={() => {
                  if (!tree.isCurrent && !busy) void openRepository(tree.path);
                }}
                title={`${tree.path} — branch ${tree.branch}${tree.isCurrent ? ' (open)' : ' — click to open as workspace'}`}
              >
                <GitBranch size={10.5} className="nav-branch__icon" strokeWidth={1.25} />
                <span className="nav-branch__name">{tree.name}</span>
                <span className="nav-worktree__branch">{tree.branch}</span>
              </button>
            ))}
          </Section>
        )}

        {repository.submodules.length > 0 && (
          <Section title="Submodules" count={repository.submodules.length}>
            {repository.submodules.map((sub) => (
              <button
                key={sub.name}
                type="button"
                className="nav-branch"
                onClick={() => {
                  if (!busy) void openRepository(sub.absPath);
                }}
                title={`${sub.path}\n${sub.url} — click to open as workspace`}
              >
                <FolderGit2 size={12} className="nav-branch__icon" strokeWidth={1.25} />
                <span className="nav-branch__name">{sub.name}</span>
                <span
                  className={`nav-submodule__dot${sub.dirty ? ' nav-submodule__dot--dirty' : ''}`}
                  title={sub.dirty ? 'Checked-out commit differs from the index' : 'In sync'}
                />
              </button>
            ))}
          </Section>
        )}
      </div>

      <div className="nav-sidebar__footer">
        <button type="button" className="nav-preferences" onClick={onOpenSettings}>
          <Settings size={15} strokeWidth={1.25} />
          <span>Preferences</span>
          <kbd>⌘,</kbd>
        </button>
      </div>
    </aside>
  );
}
