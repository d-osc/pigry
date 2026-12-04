import {
  Archive,
  ArrowDown,
  ArrowUp,
  CloudDownload,
  ExternalLink,
  FileDiff,
  FolderOpen,
  FolderTree,
  ListChecks,
  ListMinus,
  GitBranchPlus,
  Keyboard,
  Network,
  Plus,
  RefreshCw,
  Server,
  Settings,
  Terminal,
  X,
  type LucideIcon,
} from 'lucide-react';
import { invoke } from '@tauri-apps/api/core';
import { isMac } from '../lib/platform';
import { navIcons, type NavId } from './navigation';
import { applications, navForApp } from './tabs/applications';
import { readDisabledMenus } from '../lib/builtinExtensions';
import type { RepositoryContextValue } from '../hooks/useRepository';

export interface Command {
  id: string;
  title: string;
  section: 'Navigate' | 'Repository' | 'Sync' | 'Tabs';
  icon: LucideIcon;
  hint?: string;
  /** Target screen for navigation commands. */
  nav?: NavId;
  /** Disabled commands stay visible with reduced opacity. */
  enabled: boolean;
  run: () => void | Promise<void>;
}

/** Window-level tab actions the palette can trigger. */
export interface TabCommands {
  newTab: () => void;
  closeTab: () => void;
  /** Moves the visible tab to a window of its own. */
  detachTab: () => void;
}

interface CommandDeps {
  navigate: (screen: NavId) => void;
  /** Screen of the visible tab, when it shows one. */
  activeScreen: NavId | null;
  repository: RepositoryContextValue;
  openSettings: () => void;
  openShortcuts: () => void;
  connectSsh: () => void;
  tabs?: TabCommands;
}

/** Builds the palette command list from current app state. */
export function buildCommands({
  navigate,
  activeScreen,
  repository,
  openSettings,
  openShortcuts,
  connectSsh,
  tabs,
}: CommandDeps): Command[] {
  const { repository: repo, refresh, stage, unstage, stash, fetchRemote, pullRemote, pushRemote, pickRepository } =
    repository;

  const disabledMenus = readDisabledMenus();

  // Every enabled application, then each screen of the ones that have several.
  const navigation: Command[] = applications.flatMap((app) => {
    if (app.builtinExtension && disabledMenus.has(app.id)) return [];
    if (!app.sections) {
      const nav = navForApp(app.id);
      return [{
        id: `nav:${nav}`,
        title: `Go to ${app.label}`,
        section: 'Navigate' as const,
        icon: navIcons[nav],
        nav,
        enabled: true,
        run: () => navigate(nav),
      }];
    }
    return app.sections.map((section) => ({
      id: `nav:${section.id}`,
      title: `Go to ${section.label}`,
      section: 'Navigate' as const,
      icon: navIcons[section.id],
      nav: section.id,
      enabled: true,
      run: () => navigate(section.id),
    }));
  });

  const tabCommands: Command[] = tabs
    ? [
        {
          id: 'tab:new',
          title: 'New tab',
          section: 'Tabs',
          icon: Plus,
          hint: 'Ctrl T',
          enabled: true,
          run: tabs.newTab,
        },
        {
          id: 'tab:close',
          title: 'Close tab',
          section: 'Tabs',
          icon: X,
          hint: 'Ctrl W',
          enabled: true,
          run: tabs.closeTab,
        },
        {
          id: 'tab:detach',
          title: 'Move tab to new window',
          section: 'Tabs',
          icon: ExternalLink,
          enabled: true,
          run: tabs.detachTab,
        },
      ]
    : [];

  const repoCommands: Command[] = [
    ...(isMac && repository.mode === 'tauri' ? [{
      id: 'app:install-cli',
      title: 'Install pigry command in PATH…',
      section: 'Repository' as const,
      icon: Terminal,
      enabled: true,
      run: async () => {
        try {
          const path = await invoke<string>('install_launch_command');
          repository.notify(`Installed ${path}. Add ~/.local/bin to your shell PATH if needed.`, 'success');
        } catch (error) {
          repository.notify(String(error), 'error');
        }
      },
    }] : []),
    {
      id: 'repo:open',
      title: 'Open repository…',
      section: 'Repository',
      icon: FolderOpen,
      enabled: true,
      run: () => void pickRepository(),
    },
    {
      id: 'repo:connect-ssh',
      title: 'Connect to SSH host…',
      section: 'Repository',
      icon: Server,
      enabled: repository.mode === 'tauri',
      run: connectSsh,
    },
    {
      id: 'repo:refresh',
      title: 'Refresh repository status',
      section: 'Repository',
      icon: RefreshCw,
      enabled: true,
      run: () => void refresh(),
    },
    {
      id: 'repo:settings',
      title: 'Open repository settings',
      section: 'Repository',
      icon: Settings,
      enabled: true,
      run: openSettings,
    },
    {
      id: 'app:shortcuts',
      title: 'Show keyboard shortcuts',
      section: 'Navigate',
      icon: Keyboard,
      enabled: true,
      run: openShortcuts,
    },
    {
      id: 'repo:stage-all',
      title: 'Stage all changes',
      section: 'Repository',
      icon: ListChecks,
      hint: repo ? `${repo.files.filter((f) => !f.staged).length} unstaged` : undefined,
      enabled: (repo?.files.filter((f) => !f.staged).length ?? 0) > 0,
      run: () => {
        if (!repo) return;
        void stage(repo.files.filter((f) => !f.staged).map((f) => f.path));
      },
    },
    {
      id: 'repo:unstage-all',
      title: 'Unstage all changes',
      section: 'Repository',
      icon: ListMinus,
      hint: repo ? `${repo.files.filter((f) => f.staged).length} staged` : undefined,
      enabled: (repo?.files.filter((f) => f.staged).length ?? 0) > 0,
      run: () => {
        if (!repo) return;
        void unstage(repo.files.filter((f) => f.staged).map((f) => f.path));
      },
    },
    {
      id: 'repo:stash',
      title: 'Stash changes',
      section: 'Repository',
      icon: Archive,
      enabled: (repo?.files.length ?? 0) > 0,
      run: () => void stash(),
    },
    {
      id: 'screen:working-changes-dirty',
      title: 'Review working changes',
      section: 'Navigate',
      icon: FileDiff,
      hint: repo ? `${repo.files.length} file${repo.files.length === 1 ? '' : 's'}` : undefined,
      enabled: true,
      run: () => navigate('working-changes'),
    },
  ];

  const upstream = repo?.upstream ?? null;
  const hasRemote = (repo?.remotes.length ?? 0) > 0;
  const branchCommands: Command[] = (repo?.branches ?? [])
    .filter((branch) => !branch.isHead)
    .map((branch) => ({
      id: `branch:checkout:${branch.name}`,
      title: `Checkout branch ${branch.name}`,
      section: 'Repository' as const,
      icon: FolderTree,
      enabled: true,
      run: () => void repository.checkoutBranch(branch.name),
    }));
  const deleteCommands: Command[] = (repo?.branches ?? [])
    .filter((branch) => !branch.isHead)
    .map((branch) => ({
      id: `branch:delete:${branch.name}`,
      title: `Delete branch ${branch.name} (merged)`,
      section: 'Repository' as const,
      icon: ListMinus,
      enabled: true,
      run: () => void repository.deleteBranch(branch.name),
    }));
  const createCommand: Command = {
    id: 'branch:create',
    title: 'Create branch from HEAD…',
    section: 'Repository' as const,
    icon: FolderTree,
    hint: repo?.currentBranch,
    enabled: true,
    run: () => {
      const name = window.prompt('New branch name');
      if (name && name.trim()) void repository.createBranch(name.trim(), true);
    },
  };

  const tagCommands: Command[] = [
    {
      id: 'tag:create',
      title: 'Create tag at HEAD…',
      section: 'Repository' as const,
      icon: FolderTree,
      hint: repo?.currentBranch,
      enabled: true,
      run: () => {
        const name = window.prompt('Tag name');
        if (name && name.trim()) void repository.createTag(name.trim());
      },
    },
    ...(repo?.tags ?? []).map((tag) => ({
      id: `tag:delete:${tag.name}`,
      title: `Delete tag ${tag.name}`,
      section: 'Repository' as const,
      icon: ListMinus,
      enabled: true,
      run: () => void repository.deleteTag(tag.name),
    })),
  ];

  const stashCommands: Command[] = (repo?.stashes ?? []).map((stash) => ({
    id: `stash:pop:${stash.index}`,
    title: `Pop stash ${stash.message}`,
    section: 'Repository' as const,
    icon: Archive,
    hint: `#${stash.index}`,
    enabled: true,
    run: () => void repository.stashPop(stash.index),
  }));

  const cloneCommand: Command = {
    id: 'repo:clone',
    title: 'Clone repository from URL…',
    section: 'Repository' as const,
    icon: FolderOpen,
    enabled: true,
    run: () => {
      const url = window.prompt('Repository URL');
      const target = url ? window.prompt('Target directory') : null;
      if (url && target && target.trim()) void repository.cloneRepo(url, target.trim());
    },
  };

  const rebaseCommands: Command[] = (repo?.branches ?? [])
    .filter((branch) => !branch.isHead)
    .map((branch) => ({
      id: `branch:rebase:${branch.name}`,
      title: `Rebase onto ${branch.name}`,
      section: 'Repository' as const,
      icon: FolderTree,
      enabled: true,
      run: () => void repository.rebaseOnto(branch.name),
    }));

  const opCommands: Command[] = (repo?.branches ?? [])
    .filter((branch) => !branch.isHead)
    .map((branch) => ({
      id: `branch:merge:${branch.name}`,
      title: `Merge branch ${branch.name}`,
      section: 'Sync' as const,
      icon: GitBranchPlus,
      enabled: true,
      run: () => void repository.mergeBranch(branch.name, undefined),
    }));

  const syncCommands: Command[] = [
    {
      id: 'sync:fetch',
      title: 'Fetch from remote',
      section: 'Sync',
      icon: CloudDownload,
      hint: repo?.remotes[0]?.remote,
      enabled: hasRemote,
      run: () => void fetchRemote(),
    },
    {
      id: 'sync:pull',
      title: upstream ? `Pull (behind ${upstream.behind})` : 'Pull',
      section: 'Sync',
      icon: ArrowDown,
      hint: upstream?.name,
      enabled: upstream !== null && upstream.behind > 0,
      run: () => void pullRemote(),
    },
    {
      id: 'sync:push',
      title: upstream
        ? upstream.ahead > 0
          ? `Push (ahead ${upstream.ahead})`
          : 'Push'
        : 'Publish branch to origin',
      section: 'Sync',
      icon: ArrowUp,
      enabled: true,
      run: () => void pushRemote(),
    },
    {
      id: 'sync:graph',
      title: 'Review commit graph',
      section: 'Sync',
      icon: Network,
      hint: activeScreen === 'commit-graph' ? 'current' : undefined,
      enabled: true,
      run: () => navigate('commit-graph'),
    },
    {
      id: 'nav:explorer-tree',
      title: 'Browse files',
      section: 'Navigate',
      icon: FolderTree,
      enabled: true,
      run: () => navigate('explorer'),
    },
  ];

  return [
    ...navigation,
    ...tabCommands,
    ...repoCommands,
    createCommand,
    cloneCommand,
    ...branchCommands,
    ...deleteCommands,
    ...tagCommands,
    ...stashCommands,
    ...rebaseCommands,
    ...opCommands,
    ...syncCommands,
  ];
}
