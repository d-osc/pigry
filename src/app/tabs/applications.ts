import type { NavId } from '../navigation';

/** Built-in extension applications — every menu from the Extensions group. */
export type ExtensionAppId =
  | 'diagram'
  | 'design'
  | 'drawing'
  | 'model3d'
  | 'gameengine'
  | 'the-movie'
  | 'videoeditor'
  | 'audioeditor'
  | 'sheet'
  | 'docs'
  | 'slides'
  | 'pdf'
  | 'notes'
  | 'novel'
  | 'api'
  | 'board'
  | 'e2e'
  | 'reports'
  | 'browser';

/** The applications a tab can show. Copilot is the AI chat at full width; on
 * every other tab the same chat is the side panel next to whatever is open. */
export type AppId = 'editor' | 'github' | 'settings' | 'extensions' | 'copilot' | ExtensionAppId;

/** One screen inside an application that has several. */
export interface AppSection {
  id: NavId;
  label: string;
  /** Sidebar heading the section is listed under. */
  group: string;
}

export interface AppDefinition {
  id: AppId;
  label: string;
  /** One-line pitch shown on the new-tab page. */
  description: string;
  /** 'workspace' = core apps (Editor, Github, Settings); 'extension' = apps from the Extensions group. */
  category: 'workspace' | 'extension';
  /** True when this application is a toggleable built-in extension (respects `pigry:disabled-menus`). */
  builtinExtension?: boolean;
  /** An application with several screens opens on the first one. */
  sections?: readonly AppSection[];
}

/** Every application, in the order the new-tab page lists them. */
export const applications: readonly AppDefinition[] = [
  {
    id: 'editor',
    label: 'Editor',
    description: 'Browse, search and edit the files of the open repository.',
    category: 'workspace',
  },
  {
    id: 'github',
    label: 'Github',
    description: 'Every Git and GitHub screen, behind one side bar.',
    category: 'workspace',
    sections: [
      { id: 'working-changes', label: 'Working changes', group: 'Repository' },
      { id: 'commit-graph', label: 'Commit graph', group: 'Repository' },
      { id: 'branches', label: 'Branches', group: 'Repository' },
      { id: 'push-commits', label: 'Push Commits', group: 'Repository' },
      { id: 'pull-commits', label: 'Pull commit', group: 'Repository' },
      { id: 'merge-branch', label: 'Merge branch', group: 'Repository' },
      { id: 'merge-conflicts', label: 'Merge conflicts', group: 'Repository' },
      { id: 'compare-branch', label: 'Compare branch', group: 'Repository' },
      { id: 'rebase-branch', label: 'Rebase Branch', group: 'Repository' },
      { id: 'cherry-pick', label: 'Cherry Pick', group: 'Repository' },
      { id: 'revert-commit', label: 'Revert commit', group: 'Repository' },
      { id: 'duplicate-commit', label: 'Duplicate commit', group: 'Repository' },
      { id: 'reset-commit', label: 'Reset Commit', group: 'Repository' },
      { id: 'squash-commit', label: 'Squash Commit', group: 'Repository' },
      { id: 'edit-commit', label: 'Edit commit', group: 'Repository' },
      { id: 'stashes', label: 'Stashes Code', group: 'Repository' },
      { id: 'pull-requests', label: 'Pull requests', group: 'GitHub' },
      { id: 'issues', label: 'Issues', group: 'GitHub' },
      { id: 'actions', label: 'Actions', group: 'GitHub' },
      { id: 'releases', label: 'Releases', group: 'GitHub' },
      { id: 'security', label: 'Security and quality', group: 'GitHub' },
      { id: 'projects', label: 'Projects', group: 'GitHub' },
      { id: 'wiki', label: 'Wiki', group: 'GitHub' },
      { id: 'insights', label: 'Insights', group: 'GitHub' },
    ],
  },
  {
    id: 'copilot',
    label: 'Copilot',
    description: 'The AI chat at full width: ask, plan and let your agents work.',
    category: 'workspace',
  },
  {
    id: 'settings',
    label: 'Settings',
    description: 'Appearance, editor, Copilot, extensions and GitHub accounts.',
    category: 'workspace',
  },
  {
    id: 'diagram',
    label: 'Diagram',
    description: 'Architecture diagrams, flowcharts and sequence maps.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'design',
    label: 'Design',
    description: 'Interface layouts, frames and vector design.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'drawing',
    label: 'Drawing',
    description: 'Freehand sketches, wireframes and illustrations.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'model3d',
    label: '3D Model',
    description: 'Build, light and inspect 3D scenes and meshes.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'gameengine',
    label: 'Game Engine',
    description: 'Build, test and play 2D and 3D game scenes.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'the-movie',
    label: 'The Movie',
    description: 'Direct storyboards, scenes and timelines with agents.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'videoeditor',
    label: 'Video Editor',
    description: 'Cut, arrange and export multi-track video timelines.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'audioeditor',
    label: 'Audio Editor',
    description: 'Record, mix and master multi-track audio.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'sheet',
    label: 'Sheet',
    description: 'Spreadsheets, formulas and structured data tables.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'docs',
    label: 'Docs',
    description: 'Write and format rich project documents.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'slides',
    label: 'Slides',
    description: 'Create, organize and present slide decks.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'pdf',
    label: 'PDF Editor',
    description: 'Annotate PDFs and rearrange their pages.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'notes',
    label: 'Notes',
    description: 'Notebooks, meeting notes and quick ideas.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'novel',
    label: 'Novel Maker',
    description: 'Write novels chapter by chapter and read them in comfort.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'api',
    label: 'RESTful API',
    description: 'Send HTTP requests and test API collections.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'board',
    label: 'Board',
    description: 'Organize tasks, cards and commits on a board.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'e2e',
    label: 'E2E Testing',
    description: 'Author and run end-to-end browser test suites.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'reports',
    label: 'Reports',
    description: 'Review generated project and validation reports.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'browser',
    label: 'Browser',
    description: 'Browse the web: every tab is a page, with bookmarks and history.',
    category: 'extension',
    builtinExtension: true,
  },
  {
    id: 'extensions',
    label: 'Extension Store',
    description: 'Browse, install and manage built-in and community extensions.',
    category: 'extension',
  },
];

export function appById(id: AppId): AppDefinition {
  return applications.find((app) => app.id === id) ?? applications[0];
}

export function isAppId(value: unknown): value is AppId {
  return typeof value === 'string' && applications.some((app) => app.id === value);
}

/** At most one tab per window — every single-screen application keeps state
 * (open files, canvas, settings section) that makes no sense twice in one window.
 * The Browser is not among them: each of its tabs is one page, as in a browser. */
export const SINGLETON_APPS: readonly AppId[] = applications
  .filter((app) => !app.sections?.length && app.id !== 'browser')
  .map((app) => app.id);

/** Applications that work in a repository of their own, picked per tab on "Open your
 * workspace" (Local, Server or User). Settings, the Extension Store and the Browser need none. */
export function isWorkspaceApp(app: AppId): boolean {
  return app !== 'settings' && app !== 'extensions' && app !== 'browser';
}

export function isSingleton(app: AppId): boolean {
  return SINGLETON_APPS.includes(app);
}

export function sectionLabel(app: AppId, section: string | undefined): string | undefined {
  return appById(app).sections?.find((item) => item.id === section)?.label;
}

/** `section` when the application has it, otherwise its first screen. */
export function defaultSection(app: AppId, section?: string): string | undefined {
  const sections = appById(app).sections;
  if (!sections || sections.length === 0) return undefined;
  return sections.some((item) => item.id === section) ? section : sections[0].id;
}

/** Maps any legacy `NavId` to the application (and optional section) that hosts it. */
export function appForNav(nav: NavId): { app: AppId; section?: string } | null {
  if (nav === 'explorer') return { app: 'editor' };
  if (nav === 'app-settings') return { app: 'settings' };
  if (nav === 'ai-agent') return { app: 'copilot' };
  if (isAppId(nav)) return { app: nav };
  const githubSections = appById('github').sections ?? [];
  if (githubSections.some((item) => item.id === nav)) return { app: 'github', section: nav };
  return null;
}

/** Maps an application (and optional section) back to its `NavId` for guides,
 * agent teams and legacy commands. */
export function navForApp(app: AppId, section?: string): NavId {
  if (app === 'editor') return 'explorer';
  if (app === 'settings') return 'app-settings';
  if (app === 'copilot') return 'ai-agent';
  if (app === 'github') return (defaultSection('github', section) ?? 'working-changes') as NavId;
  return app;
}
