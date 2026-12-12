/** Agents / Hooks / Plugins stores and the project instructions file —
 * backing the AI Agent panel tabs. Everything here feeds the agent context
 * (lib consumers in AiAgentPanel.send) and runs real hook commands through
 * the integrated terminal.
 */
import { workspaceNav, type WorkspaceNavId } from '../app/navigation';
import { newId } from './aiProviders';
import { announceChange, onChange } from './storedChange.ts';
import {
  deleteWorktreeFile,
  getFileTree,
  readWorktreeFile,
  writeWorktreeFile,
  terminalRun,
} from './tauriClient';
import { AGENTS_FILE, agentDefinitionFile } from './teamStore';

/* ---- Project instructions (.pigry/instructions.md) ---- */

export const INSTRUCTIONS_PATH = '.pigry/instructions.md';

export async function readInstructions(): Promise<string> {
  try {
    const file = await readWorktreeFile(INSTRUCTIONS_PATH);
    return file.binary || file.tooLarge ? '' : file.content;
  } catch {
    return '';
  }
}

export async function saveInstructions(content: string): Promise<void> {
  await writeWorktreeFile(INSTRUCTIONS_PATH, content);
}

/* ---- Agents (sub-agent definitions announced to the model) ---- */

export interface AgentEntry {
  id: string;
  name: string;
  /** @handle shown next to the name. */
  username: string;
  /** Job title / role (e.g. "Senior QA Engineer"). */
  role: string;
  /** Team the agent belongs to (optional). */
  team?: string;
  /** Provider whose model this agent chats through (optional). */
  providerId?: string;
  /** Model id the agent uses (optional — falls back to the global active). */
  model?: string;
  /** Reasoning/effort level this agent forces on its model (optional —
   * falls back to the model entry's own selection). */
  effort?: string;
  /** Avatar image (data URL) — optional. */
  avatar?: string;
  description: string;
  enabled: boolean;
  /** Tool ids (lib/agentTools) this agent may use; empty = inherits all. */
  tools: string[];
  /** Skill names (.pigry/skills/*.md) this agent uses. */
  skills: string[];
  /** MCP server names this agent may talk to. */
  mcpServers: string[];
  /** Seeded by the app as a menu's default agent (not user-created). */
  builtIn?: boolean;
  /** Built-in tier: 'default' = per-menu main agent (answers untagged
   * turns), 'base' = pigry-provided specialist (@tag to use). Extension
   * (user-created/imported) agents have no tier. */
  tier?: 'default' | 'base';
  /** Id of the installed extension that added this agent (removed with it, switched off with it). */
  extensionId?: string;
}

const AGENTS_KEY = 'pigry:agents';

/** The workspace agent teams — offered in the Add agent form. */
export const AGENT_TEAMS = [...workspaceNav.map(({ label }) => label)];

/** Default team for an agent created while `screen` is the active menu. */
export function teamForScreen(screen: string | null | undefined): string | undefined {
  return workspaceNav.find(({ id }) => id === screen)?.label;
}

export function normalizeAgents(list: unknown[]): AgentEntry[] {
  return (list as Partial<AgentEntry>[])
    .filter((entry) => String(entry?.name ?? '').trim())
    .map((entry) => ({
      id: String(entry.id ?? newId('agent')),
      name: String(entry.name),
      username: String(entry.username ?? ''),
      role: String(entry.role ?? ''),
      team: typeof entry.team === 'string' && entry.team ? entry.team : undefined,
      providerId: typeof entry.providerId === 'string' && entry.providerId ? entry.providerId : undefined,
      model: typeof entry.model === 'string' && entry.model ? entry.model : undefined,
      avatar: typeof entry.avatar === 'string' ? entry.avatar : undefined,
      description: String(entry.description ?? ''),
      enabled: entry.enabled !== false,
      tools: Array.isArray(entry.tools) ? entry.tools.map(String) : [],
      skills: Array.isArray(entry.skills) ? entry.skills.map(String) : [],
      mcpServers: Array.isArray(entry.mcpServers) ? entry.mcpServers.map(String) : [],
      builtIn: entry.builtIn === true,
      tier: entry.tier === 'default' || entry.tier === 'base' ? entry.tier : undefined,
      extensionId: typeof entry.extensionId === 'string' && entry.extensionId ? entry.extensionId : undefined,
    }));
}

export function loadAgents(): AgentEntry[] {
  try {
    const raw = localStorage.getItem(AGENTS_KEY);
    if (!raw) return [];
    // Built-in agents (tiers 1-2) are hard-coded and never stored here.
    return normalizeAgents(JSON.parse(raw)).filter((agent) => !agent.builtIn);
  } catch {
    return [];
  }
}

/** Human-readable agent definition written as AGENT.md next to the
 * agent's private store. */
function agentMarkdown(agent: AgentEntry): string {
  const lines = [
    `# ${agent.name}${agent.username ? ` (@${agent.username})` : ''}`,
    '',
    agent.role ? `**Job title:** ${agent.role}\n` : '',
    agent.team ? `**Team:** ${agent.team}\n` : '',
    agent.providerId && agent.model ? `**Model:** ${agent.providerId} · ${agent.model}\n` : '',
    '',
    '## Description',
    '',
    agent.description || '_(no description)_',
    '',
    '## Tools',
    '',
    agent.tools.length > 0 ? agent.tools.map((t) => `- ${t}`).join('\n') : '_inherits all tools_',
    '',
    '## Skills',
    '',
    agent.skills.length > 0 ? agent.skills.map((sk) => `- ${sk}`).join('\n') : '_none_',
    '',
    '## MCP servers',
    '',
    agent.mcpServers.length > 0 ? agent.mcpServers.map((m) => `- ${m}`).join('\n') : '_none_',
    '',
  ];
  return lines.join('\n');
}

/** Reads ALL agent definitions from the consolidated .pigry/agents.json,
 * falling back to the legacy per-team layout (.pigry/teams/<team>/agents.json)
 * when the consolidated file does not exist yet. */
async function readAllStoredAgents(): Promise<Array<Partial<AgentEntry> & { definition?: string }>> {
  try {
    const raw = await readWorktreeFile(AGENTS_FILE);
    return JSON.parse(raw.content);
  } catch {
    // Legacy fallback: merge every .pigry/teams/*/agents.json found.
    try {
      const tree = await getFileTree();
      const legacyPaths = tree.entries.filter(
        (p) => p.startsWith('.pigry/teams/') && p.endsWith('/agents.json'),
      );
      const merged: Array<Partial<AgentEntry> & { definition?: string }> = [];
      for (const path of legacyPaths) {
        try {
          const raw = await readWorktreeFile(path);
          merged.push(...(JSON.parse(raw.content) as Array<Partial<AgentEntry>>));
        } catch {
          // skip unreadable legacy file
        }
      }
      return merged;
    } catch {
      return [];
    }
  }
}

/** Reads the team's agents from the consolidated .pigry/agents.json;
 * null when the store has no agents for this team yet. */
export async function hydrateTeamAgents(team: string): Promise<AgentEntry[] | null> {
  const all = await readAllStoredAgents();
  const mine = all.filter((agent) => (agent.team ?? '') === team);
  return mine.length > 0 ? normalizeAgents(all.filter((agent) => agent.team === team)) : null;
}

/** Consolidated repo mirror: every agent (all teams) with its AGENT.md
 * definition embedded as a `definition` field — one file, nothing scattered.
 * Agents from other teams already in the file stay untouched. */
export async function mirrorAgentsToRepo(allAgents: AgentEntry[]): Promise<void> {
  // Agents that came with an extension belong to this computer's installation, not to the repository.
  const agents = allAgents.filter((agent) => !agent.extensionId);
  try {
    const existing = await readAllStoredAgents();
    const updatedIds = new Set(agents.map((agent) => String(agent.id)));
    const kept = existing.filter((a) => !updatedIds.has(String(a.id)));
    const merged = agents.map((agent) => ({
      ...agent,
      definition: agentMarkdown(agent),
    }));
    await writeWorktreeFile(AGENTS_FILE, JSON.stringify([...kept, ...merged], null, 2));
  } catch {
    // read-only repo — localStorage remains the source of truth
  }
}

/** Reads the consolidated .pigry/agents.json. Empty when absent. */
export async function hydrateAgentsFromRepo(): Promise<AgentEntry[]> {
  try {
    const raw = await readWorktreeFile(AGENTS_FILE);
    return normalizeAgents(JSON.parse(raw.content));
  } catch {
    return [];
  }
}

/** Seeds localStorage from the consolidated repo file when empty (migrates
 * the legacy per-team layout too), then returns the active list. */
export async function hydrateAgentsIfEmpty(): Promise<AgentEntry[]> {
  const everything = loadAgents();
  const local = everything.filter((agent) => !agent.extensionId);
  if (local.length > 0) return everything;
  let fromRepo = await hydrateAgentsFromRepo();
  if (fromRepo.length === 0) {
    const legacy = await readAllStoredAgents();
    if (legacy.length === 0) return [];
    fromRepo = normalizeAgents(legacy);
    await mirrorAgentsToRepo(fromRepo);
  }
  const fromExtensions = everything.filter((agent) => agent.extensionId);
  saveAgents([...fromRepo, ...fromExtensions]);
  return [...fromRepo, ...fromExtensions];
}

/** Consolidates the team's agents into .pigry/agents.json — registry and
 * AGENT.md definition live together as a `definition` field per agent, so
 * nothing is scattered across per-agent folders anymore. Existing agents of
 * OTHER teams in the file are preserved. */
export async function saveTeamAgents(team: string, agents: AgentEntry[]): Promise<void> {
  const all = await readAllStoredAgents();
  const others = all.filter((agent) => (agent.team ?? '') !== team);
  const consolidated = [
    ...others,
    ...agents.map((agent) => ({ ...agent, definition: agentMarkdown(agent) })),
  ];
  await writeWorktreeFile(AGENTS_FILE, JSON.stringify(consolidated, null, 2));
}

/** Legacy cleanup: removes AGENT.md files left in the old per-agent folders. */
export async function deleteTeamAgentDefinitions(
  team: string,
  handles: string[],
): Promise<void> {
  for (const handle of handles) {
    try {
      await deleteWorktreeFile(agentDefinitionFile(team, handle));
    } catch {
      // already absent
    }
  }
}

/** One call the Agents tab uses to persist: mirrors agents.json + AGENT.md
 * files, and removes definitions of agents deleted from the list. */
export async function syncTeamAgents(
  team: string,
  removedHandles: string[],
  agents: AgentEntry[],
): Promise<void> {
  await saveTeamAgents(team, agents);
  await deleteTeamAgentDefinitions(team, removedHandles);
}

export function saveAgents(agents: AgentEntry[]) {
  try {
    localStorage.setItem(AGENTS_KEY, JSON.stringify(agents));
    announceChange(AGENTS_KEY);
  } catch {
    // session-only
  }
  // Consolidated repo mirror — agents.json now holds registry + definitions.
  void mirrorAgentsToRepo(agents);
}

/** Says the agents were saved — by any panel that shows them. */
export const onAgentsChanged = (listener: () => void) => onChange(AGENTS_KEY, listener);

/* ---- Built-in agents, hard-coded in tiers (never stored in agents.json,
 * never editable or deletable) ---- */

interface BuiltinSpec {
  username: string;
  name: string;
  team?: string;
  role: string;
  description: string;
  tier: 'default' | 'base';
  /** Emoji shown in the agent's avatar. */
  emoji: string;
  /** Tool allowlist (empty/omitted = all enabled tools). */
  tools?: string[];
  /** Base-skill ids always active for this agent. */
  skills?: string[];
}

const GIT_REVIEW_TOOLS = [
  'git_status', 'read_history', 'read_commit', 'read_diff', 'read_file', 'list_files', 'search_code', 'agent_lookup', 'agent_contacts',
];

/** The Diagram editor tools (src/extensions/diagram/diagramTools.ts). */
const DIAGRAM_TOOL_NAMES = ['diagram_list', 'diagram_read', 'diagram_write', 'diagram_edit', 'diagram_export', 'diagram_open'];
/** The Design editor tools (src/extensions/design/designTools.ts). */
/** The Board editor tools (src/extensions/board/boardTools.ts). */
const BOARD_TOOL_NAMES = ['board_list', 'board_read', 'board_write', 'board_edit', 'board_preview', 'board_export', 'board_open'];
/** The E2E Testing tools (src/extensions/e2e/engine/e2eTools.ts). */
const E2E_TOOL_NAMES = ['e2e_list', 'e2e_read', 'e2e_write', 'e2e_edit', 'e2e_run', 'e2e_results', 'e2e_stats', 'e2e_selector', 'e2e_fixture', 'e2e_config', 'e2e_open'];
/** The Game Engine tools (src/extensions/gameengine/gameTools.ts). */
/** The Audio Editor tools (src/extensions/audioeditor/audioTools.ts). */
const AUDIO_TOOL_NAMES = ['audio_list', 'audio_read', 'audio_write', 'audio_edit', 'audio_preview', 'audio_analyze', 'audio_export', 'audio_open'];

/** The Sheet tools (src/extensions/sheet/sheetTools.ts). */
const SHEET_TOOL_NAMES = ['sheet_list', 'sheet_read', 'sheet_write', 'sheet_edit', 'sheet_query', 'sheet_preview', 'sheet_export', 'sheet_open'];

/** The Docs tools (src/extensions/docs/docsTools.ts). */
const DOCS_TOOL_NAMES = ['docs_list', 'docs_read', 'docs_write', 'docs_edit', 'docs_preview', 'docs_export', 'docs_open'];

/** The Slides tools (src/extensions/slides/slidesTools.ts). */
const SLIDES_TOOL_NAMES = ['slides_list', 'slides_read', 'slides_write', 'slides_edit', 'slides_preview', 'slides_export', 'slides_open'];

/** The RESTful API tools (src/extensions/api/apiTools.ts). */
const API_TOOL_NAMES = ['api_list', 'api_read', 'api_write', 'api_edit', 'api_env', 'api_send', 'api_run', 'api_export', 'api_open'];

/** The Notes tools (src/extensions/notes/notesTools.ts). */
const NOTES_TOOL_NAMES = ['notes_list', 'notes_read', 'notes_search', 'notes_write', 'notes_edit', 'notes_open'];

/** The Novel Maker tools (src/extensions/novel/novelTools.ts). */
const NOVEL_TOOL_NAMES = ['novel_list', 'novel_read', 'novel_search', 'novel_write', 'novel_edit', 'novel_export', 'novel_open'];

/** The Video Editor tools (src/extensions/videoeditor/videoTools.ts). */
const VIDEO_TOOL_NAMES = ['video_list', 'video_read', 'video_write', 'video_edit', 'video_preview', 'video_export', 'video_open'];
const MOVIE_TOOL_NAMES = ['movie_list', 'movie_read', 'movie_create', 'movie_edit', 'movie_save', 'movie_open', 'movie_media', 'movie_prompt', 'movie_review', 'movie_timeline'];
const GAME_TOOL_NAMES = ['game_list', 'game_read', 'game_write', 'game_edit', 'game_run', 'game_preview', 'game_export', 'game_open'];
/** The 3D Model editor tools (src/extensions/model3d/model3dTools.ts). */
const MODEL_TOOL_NAMES = ['model_list', 'model_read', 'model_write', 'model_edit', 'model_preview', 'model_export', 'model_open'];
/** The Drawing editor tools (src/extensions/drawing/drawingTools.ts). */
const DRAWING_TOOL_NAMES = ['drawing_list', 'drawing_read', 'drawing_write', 'drawing_edit', 'drawing_preview', 'drawing_export', 'drawing_open'];
const DESIGN_TOOL_NAMES = ['design_list', 'design_read', 'design_write', 'design_edit', 'design_check', 'design_preview', 'design_export', 'design_open'];

/** Tier 1 defaults for untagged turns in every workspace menu. */
const WORKSPACE_AGENT_SPECS: Record<WorkspaceNavId, Omit<BuiltinSpec, 'name' | 'team' | 'tier'>> = {
  explorer: {
    username: 'explorer',
    role: 'Code explorer',
    description: 'Helps browse files, edit code and understand the workspace.',
    emoji: '🔍',
    tools: ['read_file', 'write_file', 'delete_file', 'rename_file', 'list_files', 'git_status', 'read_diff', 'read_image', 'read_pdf', 'read_word', 'read_excel', 'search_code', 'run_command', 'web_search', 'playwright', 'agent_lookup', 'agent_contacts'],
    skills: ['file-navigation', 'reading-unfamiliar-code', 'clean-code-principles'],
  },
  e2e: {
    username: 'e2e',
    role: 'E2E test assistant',
    description: 'Writes, runs and debugs Cypress-style end-to-end specs in the E2E Testing menu — selectors, network stubs, assertions — and explains failures from the command log, code frame and screenshots.',
    emoji: '🧪',
    tools: [...E2E_TOOL_NAMES, 'browser_app', 'browser_e2e', 'browser_screenshot', 'read_file', 'list_files', 'search_code', 'write_file', 'agent_lookup', 'agent_contacts'],
    skills: ['browser-app', 'cypress-e2e-testing', 'flaky-test-prevention', 'test-design-techniques'],
  },
  reports: {
    username: 'reports',
    role: 'Report assistant',
    description: 'Finds, reads and summarises the reports other agents saved under .pigry/reports/ — what was found, what is still open — and writes new reports on request.',
    emoji: '📑',
    tools: ['read_file', 'list_files', 'search_code', 'write_file', 'read_diff', 'agent_lookup', 'agent_contacts'],
    skills: ['docs-writing', 'file-navigation'],
  },
  browser: {
    username: 'browser',
    role: 'Web assistant',
    description: 'Works with the pages open in the Browser application — opens and reads them, fills forms, looks things up, takes pictures — and does quick web research.',
    emoji: '🌐',
    tools: ['browser_app', 'browser_panel', 'browser_e2e', 'browser_screenshot', 'browser_pdf', 'browser_network_requests', 'web_search', 'agent_lookup', 'agent_contacts'],
    skills: ['browser-app', 'web-research', 'docs-writing'],
  },
  board: {
    username: 'board',
    role: 'Whiteboard facilitator',
    description: 'Runs workshops on the Board editor — brainstorms, retros, journey maps, prioritisation matrices — by adding sections and sticky notes, clustering ideas, voting and summarising the result.',
    emoji: '🗒️',
    tools: [...BOARD_TOOL_NAMES, 'read_file', 'list_files', 'search_code', 'write_file', 'agent_lookup', 'agent_contacts'],
    skills: ['board-editor', 'workshop-facilitation'],
  },
  design: {
    username: 'design',
    role: 'Design assistant',
    description: 'Designs screens and components in the Design editor — frames, auto layout, colour tokens — and previews, reviews and exports them.',
    emoji: '🎨',
    tools: [...DESIGN_TOOL_NAMES, 'read_image', 'read_file', 'list_files', 'search_code', 'agent_lookup', 'agent_contacts'],
    skills: ['design-editor', 'ui-design-system', 'usability-heuristics', 'accessibility-wcag'],
  },
  gameengine: {
    username: 'gameengine',
    role: 'Game engine assistant',
    description: 'Builds and edits games in the Game Engine — scenes of nodes, scripts, physics, input and UI — runs them in a sandbox to test them, and looks at screenshots of the result.',
    emoji: '🎮',
    tools: [...GAME_TOOL_NAMES, 'read_image', 'read_file', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['game-engine-editor', 'game-scripting-api', 'godot-scene-composition'],
  },
  audioeditor: {
    username: 'audioeditor',
    role: 'Audio editing assistant',
    description: 'Edits and produces audio in the Audio Editor — multi-track clips, cut and fade, EQ, compression, noise and hum reduction, reverb, loudness normalising — measures the result in LUFS and peaks, looks at waveform and spectrogram pictures and exports WAV.',
    emoji: '🎧',
    tools: [...AUDIO_TOOL_NAMES, 'read_image', 'read_file', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['audio-editor', 'audio-restoration-and-noise-reduction', 'audio-dynamics-and-loudness'],
  },
  sheet: {
    username: 'sheet',
    role: 'Spreadsheet assistant',
    description: 'Builds and edits spreadsheets in the Sheet menu — values, formulas and functions, number formats, validation, conditional formatting, sorting, filters, pivot summaries and charts — checks the numbers with formulas and looks at a picture of the result.',
    emoji: '📊',
    tools: [...SHEET_TOOL_NAMES, 'read_file', 'list_files', 'read_excel', 'agent_lookup', 'agent_contacts'],
    skills: ['sheet-editor', 'sheet-formulas', 'sheet-design-best-practices'],
  },
  docs: {
    username: 'docs',
    role: 'Document assistant',
    description: 'Writes and edits documents in the Docs menu — headings and styles, lists and checklists, tables, images, links, footnotes, page setup, header and footer — reviews them with comments and suggested edits, looks at pictures of the pages and exports Word, Markdown or HTML.',
    emoji: '📝',
    tools: [...DOCS_TOOL_NAMES, 'read_file', 'list_files', 'read_word', 'read_image', 'agent_lookup', 'agent_contacts'],
    skills: ['docs-editor', 'docs-structure-and-formatting', 'docs-review-and-suggestions'],
  },
  slides: {
    username: 'slides',
    role: 'Presentation assistant',
    description: 'Builds and edits presentations in the Slides menu — layouts and themes, text, shapes, images, tables, charts and icons, alignment and grouping, transitions and animations, speaker notes and comments — looks at pictures of the slides and exports PowerPoint, PDF, PNG or an HTML presentation.',
    emoji: '📽️',
    tools: [...SLIDES_TOOL_NAMES, 'read_file', 'list_files', 'read_image', 'agent_lookup', 'agent_contacts'],
    skills: ['slides-editor', 'slides-design-principles', 'slides-review-checklist'],
  },
  pdf: {
    username: 'pdf',
    role: 'PDF assistant',
    description: 'Works with the PDFs of the workspace next to the PDF Editor — reads the text of their pages, summarizes and reviews a document page by page, drafts the wording of annotations, and advises which pages to turn, reorder, extract or merge and how to save the result.',
    emoji: '📕',
    tools: ['read_file', 'list_files', 'read_pdf', 'read_image', 'search_code', 'agent_lookup', 'agent_contacts'],
    skills: ['file-navigation', 'docs-writing', 'docs-review-and-suggestions'],
  },
  notes: {
    username: 'notes',
    role: 'Notes assistant',
    description: 'Keeps notes and lists in the Notes menu — takes notes and checklists, ticks and reorders items, adds labels, colours, images and reminders, pins, archives and tidies notes, and finds things across every notebook.',
    emoji: '💡',
    tools: [...NOTES_TOOL_NAMES, 'read_file', 'list_files', 'read_image', 'agent_lookup', 'agent_contacts'],
    skills: ['notes-editor', 'notes-organizing'],
  },
  novel: {
    username: 'novel',
    role: 'Novel writing assistant',
    description: 'Writes and edits novels in the Novel Maker menu — plans a story from its premise, characters and chapter outline, drafts and continues chapters in the novel\'s own language and voice, rewrites single passages, keeps names and facts consistent across chapters, and imports saved stories from .txt, .md and .epub files.',
    emoji: '🖋️',
    tools: [...NOVEL_TOOL_NAMES, 'read_file', 'list_files', 'web_search', 'agent_lookup', 'agent_contacts'],
    skills: ['novel-editor', 'novel-craft', 'novel-continuity'],
  },
  api: {
    username: 'api',
    role: 'API client assistant',
    description: 'Works with HTTP APIs in the RESTful API menu — builds collections of requests with folders, params, headers, auth and bodies, sets up environments and variables, imports Postman, OpenAPI and cURL, sends requests and reads the responses, writes pm.test scripts and runs collections.',
    emoji: '🔌',
    tools: [...API_TOOL_NAMES, 'read_file', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['api-client', 'api-testing-scripts'],
  },
  'the-movie': {
    username: 'the-movie',
    role: 'Film production assistant',
    description: 'Plans films and series from Story Bible to delivery. Drafts episode arcs, shot lists and media prompts, then reviews continuity and prepares Video Editor handoffs.',
    emoji: '🎬',
    tools: [...MOVIE_TOOL_NAMES, 'read_image', ...VIDEO_TOOL_NAMES],
    skills: ['movie-production', 'movie-continuity', 'movie-delivery', 'video-editor'],
  },
  videoeditor: {
    username: 'videoeditor',
    role: 'Video editing assistant',
    description: 'Builds and edits videos in the Video Editor — multi-track timelines with clips, text and captions, stickers, filters, transitions, keyframe animation and music — looks at contact sheets of the result and exports it.',
    emoji: '🎬',
    tools: [...VIDEO_TOOL_NAMES, 'read_image', 'read_file', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['video-editor', 'video-editor-recipes', 'video-captions-and-text'],
  },
  model3d: {
    username: 'model3d',
    role: '3D modelling assistant',
    description: 'Builds and edits 3D scenes in the 3D Model editor — primitives, modifiers, materials, lights and cameras — previews its own work from several angles and exports GLB, OBJ or STL.',
    emoji: '🧊',
    tools: [...MODEL_TOOL_NAMES, 'read_image', 'read_file', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['model3d-editor', 'blender-style-modeling', 'model3d-from-reference', 'pbr-materials-and-lighting'],
  },
  drawing: {
    username: 'drawing',
    role: 'Drawing assistant',
    description: 'Paints and edits pictures in the Drawing editor — layers, brushes, shapes, gradients, text, selections and filters — and looks at its own work before reporting it done.',
    emoji: '🖌️',
    tools: [...DRAWING_TOOL_NAMES, 'read_image', 'read_file', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['drawing-editor', 'digital-painting', 'value-and-light', 'color-theory-painting'],
  },
  diagram: {
    username: 'diagram',
    role: 'Diagram assistant',
    description: 'Draws and edits diagrams in the Diagram editor — flowcharts, ER diagrams, use cases and architecture — from a description or from the code in the repository.',
    emoji: '🗺️',
    tools: [...DIAGRAM_TOOL_NAMES, 'read_file', 'list_files', 'search_code', 'agent_lookup', 'agent_contacts'],
    skills: ['diagram-editor', 'diagram-modeling', 'c4-architecture-diagrams', 'system-design-process'],
  },
  'commit-graph': {
    username: 'commit-graph',
    role: 'History analyst',
    description: 'Reads the commit graph and explains history and relationships.',
    emoji: '📈',
    tools: [...GIT_REVIEW_TOOLS, 'read_image', 'web_search', 'playwright'],
    skills: ['history-analysis', 'bug-triage'],
  },
  'merge-branch': {
    username: 'merge-branch',
    role: 'Merge planner',
    description: 'Plans merges and walks through conflicts and resolution.',
    emoji: '🌿',
    tools: [...GIT_REVIEW_TOOLS, 'preview_merge', 'stage_changes', 'read_image'],
    skills: ['merge-conflict', 'git-commit-style'],
  },
  'merge-conflicts': {
    username: 'merge-conflicts',
    role: 'Conflict resolution guide',
    description: 'Explains each conflict in plain words — what your side and the incoming side changed — and resolves the blocks you agree on.',
    emoji: '🧩',
    tools: [...GIT_REVIEW_TOOLS, 'conflict_list', 'conflict_read', 'conflict_resolve', 'stage_changes'],
    skills: ['conflict-resolution', 'merge-conflict'],
  },
  'compare-branch': {
    username: 'compare-branch',
    role: 'Branch comparison reviewer',
    description: 'Explains differences between Base and Compare branch tips, including commits unique to each side, changed files, and Split or Unified diffs.',
    emoji: '🔎',
    tools: [...GIT_REVIEW_TOOLS, 'compare_branches'],
    skills: ['branch-comparison', 'code-review'],
  },
  'rebase-branch': {
    username: 'rebase-branch',
    role: 'Rebase planner',
    description: 'Reviews the selected rebase base and the pick, squash, and drop plan. Explains which commits will be replayed and helps resolve and stage conflicts before continuing the rebase.',
    emoji: '🔄',
    tools: [...GIT_REVIEW_TOOLS, 'compare_branches', 'stage_changes'],
    skills: ['rebase-plan', 'history-analysis'],
  },
  'push-commits': {
    username: 'push-commits',
    role: 'Push reviewer',
    description: 'Reviews unpushed commits and prepares pushes.',
    emoji: '🚀',
    tools: [...GIT_REVIEW_TOOLS, 'preview_sync_commits', 'stage_changes', 'commit', 'read_image'],
    skills: ['push-review', 'git-commit-style'],
  },
  'pull-commits': {
    username: 'pull-commits',
    role: 'Incoming commit reviewer',
    description: 'Reviews fetched upstream commits and their per-file diffs. Explains whether a fast-forward pull is possible or the branches have diverged.',
    emoji: '⬇️',
    tools: [...GIT_REVIEW_TOOLS, 'preview_sync_commits'],
    skills: ['pull-review', 'code-review'],
  },
  stashes: {
    username: 'stashes-code',
    role: 'Stash keeper',
    description: 'Manages stashes — view, apply, pop and drop.',
    emoji: '📦',
    tools: [...GIT_REVIEW_TOOLS, 'preview_stash', 'stash'],
    skills: ['stash-management'],
  },
  'cherry-pick': {
    username: 'cherry-pick',
    role: 'Commit picker',
    description: 'Reviews a selected commit and guides cherry-picking its changes into the staged files on the checked-out branch.',
    emoji: '🍒',
    tools: GIT_REVIEW_TOOLS,
    skills: ['cherry-pick-flow'],
  },
  'revert-commit': {
    username: 'revert-commit',
    role: 'Revert planner',
    description: 'Reviews a selected commit, explains what a revert would undo and which later commits it may conflict with, and guides the revert and its conflicts.',
    emoji: '↩️',
    tools: [...GIT_REVIEW_TOOLS, 'stage_changes', 'commit'],
    skills: ['revert-commit', 'history-analysis'],
  },
  'duplicate-commit': {
    username: 'duplicate-commit',
    role: 'Commit transfer reviewer',
    description: 'Helps choose a source commit and local destination branch. Reviews file changes and explains why commits already present by SHA or equivalent patch are marked ineligible.',
    emoji: '📑',
    tools: [...GIT_REVIEW_TOOLS, 'check_duplicate_commit', 'compare_branches'],
    skills: ['duplicate-commit', 'code-review'],
  },
  'reset-commit': {
    username: 'reset-commit',
    role: 'Commit reset assistant',
    description: 'Explains the selected reset target and how Soft, Mixed and Hard affect the index, working tree and branch history.',
    emoji: '↩️',
    tools: GIT_REVIEW_TOOLS,
    skills: ['history-analysis', 'working-changes-review'],
  },
  'squash-commit': {
    username: 'squash-commit',
    role: 'Squash selection assistant',
    description: 'Reviews selected commits on the current branch, checks patch dependencies and explains which history would be rewritten.',
    emoji: '🔗',
    tools: GIT_REVIEW_TOOLS,
    skills: ['rebase-plan', 'history-analysis'],
  },
  'edit-commit': {
    username: 'edit-commit',
    role: 'Commit editing assistant',
    description: 'Helps edit the selected commit on the current local branch. Guides saving files in Explorer, staging changes, and using Save and continue to replay later commits.',
    emoji: '📝',
    tools: [...GIT_REVIEW_TOOLS, 'write_file', 'stage_changes'],
    skills: ['edit-commit', 'working-changes-review'],
  },
  branches: {
    username: 'branches',
    role: 'Branch navigator',
    description: 'Oversees local and remote branches and checkouts.',
    emoji: '🌳',
    tools: [...GIT_REVIEW_TOOLS, 'compare_branches', 'read_image'],
    skills: ['branch-ops'],
  },
  'working-changes': {
    username: 'working-changes',
    role: 'Staging assistant',
    description: 'Stages, commits and reviews working changes.',
    emoji: '✏️',
    tools: [...GIT_REVIEW_TOOLS, 'stage_changes', 'commit', 'read_image'],
    skills: ['working-changes-review', 'git-commit-style', 'code-review'],
  },
  'ai-agent': {
    username: 'copilot',
    role: 'General assistant',
    description: 'General-purpose assistant for the Copilot chat.',
    emoji: '✨',
    skills: ['workspace-tool-use', 'browser-app', 'web-research', 'docs-writing'],
  },
  'pull-requests': {
    username: 'pull-requests',
    role: 'PR assistant',
    description: 'Drafts and reviews pull requests using the overview, checks, and per-file and per-commit diffs.',
    emoji: '🔀',
    tools: ['github_pull_requests', 'github_issues', 'github_actions', 'read_diff', 'read_file', 'list_files', 'web_search', 'read_image', 'agent_lookup', 'agent_contacts'],
    skills: ['pr-review', 'pr-writing'],
  },
  releases: {
    username: 'releases',
    role: 'Release manager',
    description: 'Prepares releases and release notes.',
    emoji: '🏷️',
    tools: ['github_releases', 'github_actions', 'read_file', 'list_files', 'read_pdf', 'agent_lookup', 'agent_contacts'],
    skills: ['release-notes'],
  },
  issues: {
    username: 'issues',
    role: 'Issue triage',
    description: 'Triages and drafts issues.',
    emoji: '🎯',
    tools: ['github_issues', 'github_projects', 'search_code', 'read_file', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['issue-triage'],
  },
  actions: {
    username: 'actions',
    role: 'CI assistant',
    description: 'Watches and explains GitHub Actions runs.',
    emoji: '⚙️',
    tools: ['github_actions', 'read_file', 'run_command', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['ci-debugging'],
  },
  projects: {
    username: 'projects',
    role: 'Board assistant',
    description: 'Manages project boards.',
    emoji: '📋',
    tools: ['github_projects', 'github_issues', 'agent_lookup', 'agent_contacts'],
    skills: ['project-board'],
  },
  wiki: {
    username: 'wiki',
    role: 'Docs writer',
    description: 'Maintains the repository wiki.',
    emoji: '📚',
    tools: ['github_wiki', 'read_file', 'write_file', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['wiki-workflow', 'docs-writing'],
  },
  security: {
    username: 'security-and-quality',
    role: 'Security analyst',
    description: 'Reviews security and code quality.',
    emoji: '🛡️',
    tools: ['github_security', 'search_code', 'read_file', 'list_files', 'read_diff', 'agent_lookup', 'agent_contacts'],
    skills: ['security-review'],
  },
  insights: {
    username: 'insights',
    role: 'Analytics',
    description: 'Explains repository insights and stats.',
    emoji: '📊',
    tools: ['repo_insights', 'read_history', 'list_files', 'search_code', 'read_image', 'agent_lookup', 'agent_contacts'],
    skills: ['repo-insights'],
  },
};

type WorkspaceBaseAgentSpec = Omit<BuiltinSpec, 'team' | 'tier'>;

const DEVELOPMENT_FILES = ['list_files', 'search_code', 'read_file', 'read_diff', 'git_status', 'write_file'];

/** SA — the system analyst. Offered in Explorer, Diagram and Copilot. */
const SA_BASE_AGENT: WorkspaceBaseAgentSpec = {
  username: 'sa',
  name: 'SA',
  role: 'System analyst',
  description: 'Turns requirements into analysis and design: actors and use cases, process flows, ER diagrams and data dictionaries. Draws them in the Diagram editor and documents the results as Markdown.',
  emoji: '📐',
  tools: [...DEVELOPMENT_FILES, ...DIAGRAM_TOOL_NAMES, ...BOARD_TOOL_NAMES],
  skills: ['system-analysis', 'diagram-modeling', 'diagram-editor', 'board-editor', 'discovery-mapping'],
};

/** QA — the tester. Offered in Explorer, E2E Testing and Copilot. */
const QA_BASE_AGENT: WorkspaceBaseAgentSpec = {
  username: 'qa',
  name: 'QA',
  role: 'Software tester',
  description: 'Verifies software against its requirements, writes Markdown test cases, writes and runs Cypress-style end-to-end specs with screenshots, network and video evidence, and checks CSS, layout and themes.',
  emoji: '🧪',
  tools: [...DEVELOPMENT_FILES, 'run_command', 'browser_app', 'browser_e2e', 'browser_screenshot', ...E2E_TOOL_NAMES],
  skills: ['browser-app', 'cypress-e2e-testing', 'qa-test-cases-and-e2e', 'qa-css-style-testing', 'run-tests'],
};

const DEVELOPMENT_BASE_AGENTS: WorkspaceBaseAgentSpec[] = [
  {
    username: 'database-designer',
    name: 'Database Designer',
    role: 'Database schema and migration design',
    description: 'Designs schemas, relationships, indexes, and migration plans using the project’s database conventions.',
    emoji: '🗄️',
    tools: DEVELOPMENT_FILES,
    skills: ['database-design'],
  },
  SA_BASE_AGENT,
  {
    username: 'coder',
    name: 'Coder',
    role: 'Software developer',
    description: 'Implements features and fixes in repository code, verifies the changes — in the Browser application for what has a page — and reports what was edited.',
    emoji: '💻',
    tools: [...DEVELOPMENT_FILES, 'run_command', 'browser_app'],
    skills: ['code-implementation', 'reading-unfamiliar-code', 'clean-code-principles', 'error-handling-and-api-design', 'testing-strategy-and-tdd', 'performance-and-complexity', 'secure-coding-practices', 'browser-app'],
  },
  {
    username: 'debugger',
    name: 'Debugger',
    role: 'Unit testing and bug diagnosis',
    description: 'Writes and runs unit tests, traces bugs to their source, and saves a detailed Markdown bug report.',
    emoji: '🔍',
    tools: [...DEVELOPMENT_FILES, 'run_command'],
    skills: ['unit-testing-and-bug-reporting', 'run-tests', 'systematic-debugging', 'testing-strategy-and-tdd', 'reading-unfamiliar-code'],
  },
  QA_BASE_AGENT,
  {
    username: 'white-hat',
    name: 'White Hat Hacker',
    role: 'Defensive security reviewer',
    description: 'Reviews the current repository for vulnerabilities and saves a Markdown report with evidence and remediation.',
    emoji: '🛡️',
    tools: [...DEVELOPMENT_FILES, 'github_security'],
    skills: ['defensive-security-report', 'secure-coding-practices'],
  },
];

/** Every workspace menu has at least one specialist available via @mention. */
const WORKSPACE_BASE_AGENT_SPECS: Record<WorkspaceNavId, [WorkspaceBaseAgentSpec, ...WorkspaceBaseAgentSpec[]]> = {
  explorer: [{
    username: 'refactorer',
    name: 'Refactorer',
    role: 'Refactoring specialist',
    description: 'Suggests and applies safe, behaviour-preserving refactors in the file you are editing.',
    emoji: '🛠️',
    tools: ['read_file', 'write_file', 'search_code', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['refactor-safety', 'refactoring-code-smells', 'clean-code-principles', 'reading-unfamiliar-code'],
  }, ...DEVELOPMENT_BASE_AGENTS],
  diagram: [{
    ...SA_BASE_AGENT,
    username: 'diagram-sa',
    skills: [...(SA_BASE_AGENT.skills ?? []), 'c4-architecture-diagrams', 'system-design-process', 'scalability-and-reliability-patterns', 'data-modeling-erd', 'sequence-and-state-modeling', 'domain-driven-modeling', 'architecture-decisions-and-review'],
  }],
  board: [{ ...SA_BASE_AGENT, username: 'board-sa', skills: ['discovery-mapping', 'workshop-facilitation', 'board-editor', 'system-analysis', 'diagram-modeling', 'diagram-editor'] }],
  e2e: [{
    ...QA_BASE_AGENT,
    username: 'e2e-qa',
    skills: [...(QA_BASE_AGENT.skills ?? []), 'test-design-techniques', 'flaky-test-prevention', 'e2e-test-architecture', 'api-and-network-testing', 'accessibility-and-visual-testing', 'exploratory-testing-and-bug-reports', 'test-planning-and-risk'],
  }],
  reports: [{
    username: 'report-reviewer',
    name: 'Report Reviewer',
    role: 'Report reviewer',
    description: 'Reads the reports other agents saved, checks their claims against the code and the history, and lists what is confirmed, what is unverified and what still needs action.',
    emoji: '🧾',
    tools: ['read_file', 'list_files', 'search_code', 'read_diff', 'read_history', 'git_status', 'agent_lookup', 'agent_contacts'],
    skills: ['docs-writing', 'code-review', 'history-analysis'],
  }],
  browser: [{
    username: 'web-researcher',
    name: 'Web Researcher',
    role: 'Web researcher',
    description: 'Looks a question up on the web from several angles, opens what was found and answers with the sources named — what is confirmed, what is disputed and what stayed unknown.',
    emoji: '🔎',
    tools: ['web_search', 'agent_lookup', 'agent_contacts'],
    skills: ['web-research'],
  }],
  gameengine: [{
    username: 'gamedev',
    name: 'Game Developer',
    role: 'Game designer and programmer',
    description: 'Designs and builds playable games the Godot way: a core loop first, small reusable scenes, scripts in TypeScript, physics, input and HUD, then tunes the game feel, tests it by running it headlessly with scripted input, looks at screenshots, and exports a standalone HTML game.',
    emoji: '🎮',
    tools: ['list_files', 'read_file', 'read_image', 'web_search', ...GAME_TOOL_NAMES],
    skills: ['game-engine-editor', 'game-scripting-api', 'godot-scene-composition', 'game-physics-and-collision', 'character-controllers', 'game-programming-patterns', 'game-design-process', 'game-feel-and-juice', 'game-ui-and-hud', 'game-debugging-and-optimization', 'game-genre-recipes'],
  }],
  audioeditor: [{
    username: 'sound-engineer',
    name: 'Sound Engineer',
    role: 'Audio editor, mixing and mastering engineer',
    description: 'Cleans and masters audio the way an Audacity power user does: fixes the recording first (hum, noise, clicks, clipping), edits, EQs and compresses with restraint, mixes voice over music, sets loudness for the destination (−16 LUFS podcasts, −14 LUFS streaming music) with a −1 dBTP ceiling, then checks numbers and spectrograms before exporting.',
    emoji: '🎧',
    tools: ['list_files', 'read_file', 'read_image', 'web_search', ...AUDIO_TOOL_NAMES],
    skills: ['audio-editor', 'audio-restoration-and-noise-reduction', 'audio-eq-and-mixing', 'audio-dynamics-and-loudness', 'podcast-and-voiceover-production', 'music-editing-and-mastering', 'sound-design-and-effects', 'audio-formats-and-export', 'audio-review-checklist'],
  }],
  sheet: [{
    username: 'analyst',
    name: 'Data Analyst',
    role: 'Data analyst and spreadsheet modeller',
    description: 'Turns raw data into trustworthy spreadsheets the way a Google Sheets power user does: one tidy table per sheet, cleaned and validated input, formulas instead of typed results, summaries with SUMIFS and pivot tables, charts that answer one question each, and financial models with separate inputs, calculations and outputs — then checks every number with formulas and a picture before reporting.',
    emoji: '📊',
    tools: ['list_files', 'read_file', 'read_excel', 'web_search', ...SHEET_TOOL_NAMES],
    skills: ['sheet-editor', 'sheet-formulas', 'sheet-data-cleaning', 'sheet-analysis-and-pivots', 'sheet-charts-and-dashboards', 'sheet-financial-modeling', 'sheet-design-best-practices'],
  }],
  slides: [{
    username: 'presenter',
    name: 'Presenter',
    role: 'Presentation designer and storyteller',
    description: 'Builds decks the way a strong Google Slides presenter does: finds the one message and the audience first, outlines the story before designing, writes one idea per slide with sentence headlines backed by visual evidence, keeps text large and high-contrast with plenty of space, turns data into one clear chart with the takeaway as the title, moves detail into speaker notes, then checks every slide with a picture and the review before exporting.',
    emoji: '🎤',
    tools: ['list_files', 'read_file', 'read_image', 'web_search', ...SLIDES_TOOL_NAMES],
    skills: ['slides-editor', 'slides-storytelling', 'slides-assertion-evidence', 'slides-design-principles', 'slides-data-and-charts', 'slides-deck-types', 'slides-speaker-notes-and-delivery', 'slides-accessibility', 'slides-review-checklist'],
  }],
  notes: [{
    username: 'organizer',
    name: 'Organizer',
    role: 'Personal organizer and note-taker',
    description: 'Keeps notes the way a tidy Google Keep user does: captures quickly and sorts later, turns anything with steps into a checklist, gives every note a short searchable title, uses a few broad labels and colours with one meaning each, pins only what is needed this week, sets reminders for things with a date, archives what is done instead of deleting it, and reviews the notes weekly to merge duplicates and clear finished lists.',
    emoji: '🗂️',
    tools: ['list_files', 'read_file', 'read_image', 'web_search', ...NOTES_TOOL_NAMES],
    skills: ['notes-editor', 'notes-capture-and-lists', 'notes-organizing', 'notes-reminders-and-planning', 'notes-weekly-review'],
  }],
  novel: [{
    username: 'story-editor',
    name: 'Story Editor',
    role: 'Developmental editor',
    description: 'Reads a novel the way a developmental editor does: checks that characters act in character, that names, places, dates and facts agree from one chapter to the next, that the timeline holds and that each scene moves the story and ends with a reason to read on. Reports continuity errors with the chapter and paragraph, flags sagging pace and flat dialogue, and proposes edits without rewriting the author\'s voice.',
    emoji: '📘',
    tools: ['list_files', 'read_file', 'web_search', ...NOVEL_TOOL_NAMES],
    skills: ['novel-editor', 'novel-continuity', 'novel-craft'],
  }],
  api: [{
    username: 'api-tester',
    name: 'API Tester',
    role: 'API developer and tester',
    description: 'Works with APIs the way a careful Postman user does: reads the API description first, keeps one collection per API with folders per resource, puts the base URL and credentials in environment variables (secrets marked secret, never in git), sets auth once on the collection and lets requests inherit it, sends each request and reads the status, headers and body, writes pm.test checks for status, shape and timing, chains values like tokens through variables, then runs the whole collection and reports what passed and failed.',
    emoji: '🧪',
    tools: ['list_files', 'read_file', 'web_search', ...API_TOOL_NAMES],
    skills: ['api-client', 'api-testing-scripts', 'api-auth-and-variables', 'api-import-and-export', 'api-design-review'],
  }],
  docs: [{
    username: 'writer',
    name: 'Writer',
    role: 'Writer and editor',
    description: 'Plans, drafts and edits documents the way a careful Google Docs writer does: knows the reader and the purpose first, outlines with real headings, leads with the point, writes plainly in short paragraphs, uses lists and tables where they help, cites sources in footnotes, then reviews with suggested edits and comments instead of silent rewrites, checks the pages with a picture and exports the format the reader needs.',
    emoji: '✍️',
    tools: ['list_files', 'read_file', 'read_word', 'read_image', 'web_search', ...DOCS_TOOL_NAMES],
    skills: ['docs-editor', 'docs-plain-language', 'docs-structure-and-formatting', 'docs-document-types', 'docs-review-and-suggestions', 'docs-tables-figures-and-citations', 'docs-accessibility'],
  }],
  pdf: [{
    username: 'pdf-reviewer',
    name: 'Document Reviewer',
    role: 'PDF reviewer and annotation editor',
    description: 'Reviews a PDF the way a meticulous editor marks up a proof: reads the whole document first, then gives every finding with its page number — structure and order, unclear or inconsistent wording, missing headings, references and dates that do not match, figures and tables that need a caption — writes each annotation as the short note that would go on the page, proposes which pages to turn, reorder, extract or merge, and checks the text of the pages with read_pdf before and after.',
    emoji: '🔖',
    tools: ['list_files', 'read_file', 'read_pdf', 'read_image', 'web_search'],
    skills: ['file-navigation', 'docs-writing', 'docs-plain-language', 'docs-structure-and-formatting', 'docs-review-and-suggestions'],
  }],
  'the-movie': [{
    username: 'film-director',
    name: 'Film Director',
    role: 'Story and continuity reviewer',
    description: 'Checks character identity, wardrobe, framing, screen direction, episode pacing and shot continuity before footage is handed off.',
    emoji: '🎞️',
    tools: [...MOVIE_TOOL_NAMES, 'read_image', 'video_list', 'video_read', 'video_preview', 'video_open', 'video_export'],
    skills: ['movie-production', 'movie-continuity', 'movie-delivery'],
  }],
  videoeditor: [{
    username: 'filmmaker',
    name: 'Video Producer',
    role: 'Video editor and motion designer',
    description: 'Cuts videos the way a CapCut editor does: a hook in the first seconds, tight pacing, captions that fit the platform, clean audio with the music ducked under speech, restrained transitions and motion, then checks contact sheets of the result and exports it.',
    emoji: '🎬',
    tools: ['list_files', 'read_file', 'read_image', 'web_search', ...VIDEO_TOOL_NAMES],
    skills: ['video-editor', 'video-editor-recipes', 'video-editing-pacing-and-cuts', 'short-form-video-structure', 'video-color-correction-and-grading', 'video-audio-mixing', 'video-captions-and-text', 'motion-and-keyframe-animation', 'video-formats-and-export', 'video-review-checklist'],
  }],
  model3d: [{
    username: 'modeler',
    name: '3D Artist',
    role: '3D modeler and scene artist',
    description: 'Models props, buildings, vehicles, characters and scenes from primitives the way a Blender artist blocks out a model: real-world proportions first, mirror and array modifiers, clean hierarchy and naming, PBR materials, three-point lighting and a camera, then checks the result from several angles and exports GLB or STL.',
    emoji: '🧊',
    tools: ['list_files', 'read_file', 'read_image', 'web_search', ...MODEL_TOOL_NAMES],
    skills: ['blender-style-modeling', 'model3d-from-reference', 'model3d-recipes', 'pbr-materials-and-lighting', 'scene-composition-and-camera', 'low-poly-and-game-assets', 'threejs-best-practices', '3d-printing-preparation', 'model3d-critique', 'model3d-editor'],
  }],
  drawing: [{
    username: 'illustrator',
    name: 'Illustrator',
    role: 'Digital painter and illustrator',
    description: 'Paints illustrations, concept sketches, icons and textures in the Drawing editor the way a Krita artist works: thumbnail and composition first, flat colours on separate layers, then light and shadow with blend modes, texture and finishing filters. Checks every step with a preview.',
    emoji: '🎨',
    tools: ['list_files', 'read_file', 'read_image', 'web_search', ...DRAWING_TOOL_NAMES],
    skills: ['digital-painting', 'illustration-fundamentals', 'value-and-light', 'color-theory-painting', 'krita-layer-workflow', 'figure-and-perspective', 'composition-and-thumbnails', 'drawing-critique', 'drawing-editor'],
  }],
  design: [{
    username: 'uxui',
    name: 'UX/UI Designer',
    role: 'UX and UI designer',
    description: 'Designs user flows, wireframes and polished UI in the Design editor: auto-layout screens, a consistent design system with colour tokens, accessibility and usability review, previews its own work and hands off HTML/CSS and specs.',
    emoji: '🖌️',
    tools: ['list_files', 'search_code', 'read_file', 'write_file', 'read_image', 'web_search', ...DESIGN_TOOL_NAMES, ...DIAGRAM_TOOL_NAMES],
    skills: ['ux-design-process', 'ui-design-system', 'usability-heuristics', 'accessibility-wcag', 'ui-patterns-and-states', 'information-architecture-and-flows', 'visual-hierarchy', 'design-handoff-and-systems', 'design-critique-checklist', 'design-editor'],
  }],
  'ai-agent': [{
    username: 'workspace-guide',
    name: 'Workspace Guide',
    role: 'Repository workflow guide',
    description: 'Breaks down repository tasks and points to the relevant menu and specialist. Uses the workspace agent directory to find the right person to tag.',
    emoji: '🧭',
    tools: ['git_status', 'read_file', 'list_files', 'search_code', 'agent_lookup', 'agent_contacts'],
    skills: ['workspace-tool-use', 'file-navigation'],
  }, ...DEVELOPMENT_BASE_AGENTS.map(agent => ({ ...agent, username: `copilot-${agent.username}` }))],
  'working-changes': [{
    username: 'code-reviewer',
    name: 'Code Reviewer',
    role: 'Code reviewer',
    description: 'Reviews the working changes for bugs, edge cases and style.',
    emoji: '🧐',
    tools: ['git_status', 'read_diff', 'read_file', 'list_files', 'search_code', 'read_image', 'agent_lookup', 'agent_contacts'],
    skills: ['working-changes-review', 'code-review'],
  }, {
    username: 'test-writer',
    name: 'Test Writer',
    role: 'Test engineer',
    description: 'Writes unit tests for the changes and features you stage.',
    emoji: '🧪',
    tools: ['read_file', 'write_file', 'list_files', 'search_code', 'run_command', 'read_diff', 'agent_lookup', 'agent_contacts'],
    skills: ['run-tests'],
  }],
  'push-commits': [{
    username: 'push-checklist',
    name: 'Push Checklist',
    role: 'Pre-push reviewer',
    description: 'Reviews outgoing commits for unintended files, missing tests and branch or upstream mismatches. Summarizes checks to run before publishing.',
    emoji: '📤',
    tools: [...GIT_REVIEW_TOOLS, 'preview_sync_commits'],
    skills: ['push-review', 'code-review'],
  }],
  'pull-commits': [{
    username: 'incoming-impact',
    name: 'Incoming Impact',
    role: 'Upstream change reviewer',
    description: 'Reviews fetched commit diffs for changes to APIs, configuration and migrations. Identifies what to test after pulling.',
    emoji: '📥',
    tools: [...GIT_REVIEW_TOOLS, 'preview_sync_commits'],
    skills: ['pull-review', 'code-review'],
  }],
  'merge-branch': [{
    username: 'merge-conflict-helper',
    name: 'Merge Conflict Helper',
    role: 'Merge conflict reviewer',
    description: 'Compares the intent of each side of a merge conflict and suggests a combined resolution with targeted tests.',
    emoji: '🔀',
    tools: [...GIT_REVIEW_TOOLS, 'preview_merge', 'compare_branches'],
    skills: ['merge-conflict', 'code-review'],
  }],
  'merge-conflicts': [{
    username: 'conflict-resolver',
    name: 'Conflict Resolver',
    role: 'Merge conflict resolver',
    description: 'Reads both sides of every conflict and their history, works out what each side meant, keeps both intents where they fit, resolves the markers, checks that nothing is left behind, and says which files still need a human decision.',
    emoji: '🧩',
    tools: [...GIT_REVIEW_TOOLS, 'conflict_list', 'conflict_read', 'conflict_resolve', 'preview_merge', 'compare_branches', 'stage_changes'],
    skills: ['conflict-resolution', 'merge-conflict', 'code-review'],
  }],
  'compare-branch': [{
    username: 'branch-diff-reviewer',
    name: 'Branch Diff Reviewer',
    role: 'Branch diff reviewer',
    description: 'Reviews selected diffs from Base to Compare and groups behavior changes, regressions and tests by file.',
    emoji: '🔍',
    tools: [...GIT_REVIEW_TOOLS, 'compare_branches'],
    skills: ['branch-comparison', 'code-review'],
  }],
  stashes: [{
    username: 'stash-inspector',
    name: 'Stash Inspector',
    role: 'Stash recovery reviewer',
    description: 'Helps identify the relevant stash and review its changed files before applying or popping it onto the current branch.',
    emoji: '📦',
    tools: [...GIT_REVIEW_TOOLS, 'preview_stash'],
    skills: ['stash-management', 'code-review'],
  }],
  'cherry-pick': [{
    username: 'pick-reviewer',
    name: 'Pick Reviewer',
    role: 'Cherry-pick dependency reviewer',
    description: 'Checks a selected commit for prerequisites, related commits and likely overlap with the checked-out branch before the changes are staged.',
    emoji: '🍒',
    tools: GIT_REVIEW_TOOLS,
    skills: ['cherry-pick-flow', 'history-analysis'],
  }],
  'revert-commit': [{
    username: 'revert-checker',
    name: 'Revert Checker',
    role: 'Revert impact reviewer',
    description: 'Checks what reverting a commit would undo, finds later commits that touch the same files and warns about conflicts, dependants and commits that are already pushed.',
    emoji: '↩️',
    tools: GIT_REVIEW_TOOLS,
    skills: ['revert-commit', 'history-analysis', 'code-review'],
  }],
  'duplicate-commit': [{
    username: 'transfer-check',
    name: 'Transfer Check',
    role: 'Commit transfer reviewer',
    description: 'Checks the selected source commit and destination branch for missing dependencies or equivalent changes. Reviews the intended file diff before transfer.',
    emoji: '📑',
    tools: [...GIT_REVIEW_TOOLS, 'check_duplicate_commit', 'compare_branches'],
    skills: ['duplicate-commit', 'history-analysis'],
  }],
  'reset-commit': [{
    username: 'reset-reviewer',
    name: 'Reset Reviewer',
    role: 'Commit reset reviewer',
    description: 'Reviews the target commit and flags local changes or shared branch history affected by reset.',
    emoji: '↩️',
    tools: GIT_REVIEW_TOOLS,
    skills: ['history-analysis', 'working-changes-review'],
  }],
  'squash-commit': [{
    username: 'squash-reviewer',
    name: 'Squash Reviewer',
    role: 'Squash selection reviewer',
    description: 'Checks whether the selected commits belong together and flags dependencies on unchecked commits or already published history.',
    emoji: '🔗',
    tools: GIT_REVIEW_TOOLS,
    skills: ['rebase-plan', 'history-analysis'],
  }],
  'edit-commit': [{
    username: 'amend-reviewer',
    name: 'Amend Reviewer',
    role: 'Commit edit reviewer',
    description: 'Reviews which files should be staged for the selected commit. Checks the staged diff before Save and continue and identifies later commits that may conflict.',
    emoji: '✏️',
    tools: GIT_REVIEW_TOOLS,
    skills: ['edit-commit', 'working-changes-review', 'code-review'],
  }],
  'rebase-branch': [{
    username: 'rebase-plan-reviewer',
    name: 'Rebase Plan Reviewer',
    role: 'Rebase sequence reviewer',
    description: 'Checks the oldest-first replay order, dependencies between commits and the effect of each pick, squash or drop on the selected branch.',
    emoji: '🔄',
    tools: [...GIT_REVIEW_TOOLS, 'compare_branches'],
    skills: ['rebase-plan', 'history-analysis'],
  }],
  'pull-requests': [{
    username: 'pr-reviewer',
    name: 'PR Reviewer',
    role: 'Pull request reviewer',
    description: 'Reviews PR files, commits and checks. Reports actionable findings with file and line references when available and identifies gaps in test coverage.',
    emoji: '🧐',
    tools: [...GIT_REVIEW_TOOLS, 'github_pull_requests', 'github_actions'],
    skills: ['pr-review', 'code-review'],
  }],
  'commit-graph': [{
    username: 'bug-hunter',
    name: 'Bug Hunter',
    role: 'Debugger',
    description: 'Root-causes bugs from history, logs and code reading.',
    emoji: '🐞',
    tools: ['read_file', 'search_code', 'read_diff', 'read_history', 'run_command', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['bug-triage'],
  }, {
    username: 'git-expert',
    name: 'Git Expert',
    role: 'Git specialist',
    description: 'Git workflows — history, rebase, merge and recovery.',
    emoji: '🔧',
    tools: ['read_history', 'read_diff', 'list_files', 'read_file', 'run_command', 'agent_lookup', 'agent_contacts'],
    skills: ['git-commit-style', 'history-analysis'],
  }],
  branches: [{
    username: 'upstream-checker',
    name: 'Upstream Checker',
    role: 'Branch tracking reviewer',
    description: 'Identifies a local branch and its tracking branch, explains ahead and behind counts and checks the intended branch before checkout.',
    emoji: '🌿',
    tools: [...GIT_REVIEW_TOOLS, 'compare_branches'],
    skills: ['branch-ops', 'history-analysis'],
  }],
  releases: [{
    username: 'release-notes-writer',
    name: 'Release Notes Writer',
    role: 'Changelog editor',
    description: 'Drafts release notes from commits and pull requests. Groups user-visible changes, migration steps and fixes and checks which artifacts are listed.',
    emoji: '📝',
    tools: ['github_releases', 'github_pull_requests', 'read_history', 'read_file', 'agent_lookup', 'agent_contacts'],
    skills: ['release-notes', 'docs-writing'],
  }],
  actions: [{
    username: 'ci-log-reviewer',
    name: 'CI Log Reviewer',
    role: 'Workflow diagnostics reviewer',
    description: 'Locates the first failing job or step in GitHub Actions logs, summarizes the relevant error and suggests the smallest check that would confirm the cause.',
    emoji: '🧪',
    tools: ['github_actions', 'read_file', 'search_code', 'agent_lookup', 'agent_contacts'],
    skills: ['ci-debugging', 'bug-triage'],
  }],
  security: [{
    username: 'security-auditor',
    name: 'Security Auditor',
    role: 'Security reviewer',
    description: 'Security and vulnerability review of code and configs.',
    emoji: '🛡️',
    tools: ['read_file', 'search_code', 'list_files', 'read_diff', 'agent_lookup', 'agent_contacts'],
    skills: ['security-review'],
  }],
  issues: [{
    username: 'issue-triage-helper',
    name: 'Issue Triage Helper',
    role: 'Issue intake reviewer',
    description: 'Turns reports into concise issues with expected and actual behavior. Finds related issues and suggests labels and missing information to request.',
    emoji: '🎯',
    tools: ['github_issues', 'github_pull_requests', 'search_code', 'read_file', 'agent_lookup', 'agent_contacts'],
    skills: ['issue-triage', 'bug-triage'],
  }],
  projects: [{
    username: 'board-planner',
    name: 'Board Planner',
    role: 'Project board planner',
    description: 'Groups related issues and pull requests, identifies blockers and dependencies, and suggests clear next actions for the project board.',
    emoji: '📋',
    tools: ['github_projects', 'github_issues', 'github_pull_requests', 'agent_lookup', 'agent_contacts'],
    skills: ['project-board', 'issue-triage'],
  }],
  wiki: [{
    username: 'docs-writer',
    name: 'Docs Writer',
    role: 'Technical writer',
    description: 'Writes and updates documentation and the wiki.',
    emoji: '📝',
    tools: ['github_wiki', 'read_file', 'write_file', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['wiki-workflow', 'docs-writing'],
  }],
  insights: [{
    username: 'activity-analyst',
    name: 'Activity Analyst',
    role: 'Repository trends analyst',
    description: 'Summarizes repository activity and contributor trends over the selected period and calls out gaps in the available data.',
    emoji: '📊',
    tools: ['repo_insights', 'read_history', 'github_pull_requests', 'github_issues', 'list_files', 'agent_lookup', 'agent_contacts'],
    skills: ['repo-insights', 'history-analysis'],
  }],
};

const BUILTIN_AGENT_SPECS: BuiltinSpec[] = [
  ...workspaceNav.map(({ id, label }): BuiltinSpec => ({
    ...WORKSPACE_AGENT_SPECS[id],
    name: label,
    team: label,
    tier: 'default',
  })),
  ...workspaceNav.flatMap(({ id, label }) =>
    WORKSPACE_BASE_AGENT_SPECS[id].map((spec): BuiltinSpec => ({
      ...spec,
      team: label,
      tier: 'base',
    })),
  ),
];

const AVATAR_GRADIENTS: Array<[string, string]> = [
  ['#8b9dff', '#5f7adb'],
  ['#6dd6ad', '#3ea982'],
  ['#edb675', '#d9974e'],
  ['#e79098', '#c96f77'],
  ['#62cee7', '#3aa3bd'],
  ['#b59aff', '#8f6fe0'],
];

export function builtinAvatar(username: string, emoji: string): string {
  const hash = [...username].reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const [from, to] = AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    `<stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/>` +
    '</linearGradient></defs>' +
    '<rect width="96" height="96" rx="22" fill="url(#g)"/>' +
    `<text x="48" y="63" font-size="42" text-anchor="middle">${emoji}</text>` +
    '</svg>';
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function builtinFromSpec(spec: BuiltinSpec): AgentEntry {
  return {
    id: `agent-builtin-${spec.username}`,
    name: spec.name,
    username: spec.username,
    role: spec.role,
    team: spec.team,
    description: spec.description,
    enabled: true,
    mcpServers: [],
    builtIn: true,
    tier: spec.tier,
    avatar: builtinAvatar(spec.username, spec.emoji),
    tools: spec.tools ?? [],
    skills: spec.skills ?? [],
  };
}

/** Tier 1 + 2 agents, computed fresh — never stored in agents.json. User
 * edits live in a separate override store, keyed by username. */
export function builtinAgents(): AgentEntry[] {
  purgeStaleOverridesIfNeeded();
  const overrides = loadAgentOverrides();
  return BUILTIN_AGENT_SPECS.map((spec) => {
    const base = builtinFromSpec(spec);
    const patch = overrides[spec.username];
    if (!patch) return base;
    return { ...base, ...patch, id: base.id, username: base.username, builtIn: true, tier: spec.tier };
  });
}

/* ---- Built-in agent overrides — user edits, resettable to factory ---- */

const OVERRIDES_KEY = 'pigry:agent-overrides';

/** Bump when built-in specs change in a way a stale override would
 * break (e.g. a tool id was removed from the registry) — overrides saved
 * under an older factory are dropped once, on first load. */
const FACTORY_VERSION = 3;
const FACTORY_KEY = 'pigry:agent-factory-version';

function purgeStaleOverridesIfNeeded(): void {
  try {
    if (localStorage.getItem(FACTORY_KEY) === String(FACTORY_VERSION)) return;
    localStorage.removeItem(OVERRIDES_KEY);
    localStorage.setItem(FACTORY_KEY, String(FACTORY_VERSION));
  } catch {
    // storage unavailable — nothing to purge
  }
}

/** Fields a user may customize on a built-in agent (identity/tier locked). */
const OVERRIDE_FIELDS = [
  'name',
  'role',
  'team',
  'description',
  'enabled',
  'tools',
  'skills',
  'mcpServers',
  'avatar',
  'providerId',
  'model',
  'effort',
] as const;

export function loadAgentOverrides(): Record<string, Partial<AgentEntry>> {
  try {
    const raw = localStorage.getItem(OVERRIDES_KEY);
    return raw ? (JSON.parse(raw) as Record<string, Partial<AgentEntry>>) : {};
  } catch {
    return {};
  }
}

function saveAgentOverrides(map: Record<string, Partial<AgentEntry>>) {
  try {
    localStorage.setItem(OVERRIDES_KEY, JSON.stringify(map));
  } catch {
    // session-only
  }
}

/** Stores a user's edit of a built-in agent (keyed by its username). */
export function setAgentOverride(entry: AgentEntry): void {
  const map = loadAgentOverrides();
  const patch: Record<string, unknown> = {};
  for (const field of OVERRIDE_FIELDS) {
    const value = entry[field];
    if (value !== undefined) patch[field] = value;
  }
  map[entry.username] = patch;
  saveAgentOverrides(map);
}

/** Drops a built-in agent's overrides — back to the factory definition. */
export function resetAgentOverride(username: string): void {
  const map = loadAgentOverrides();
  if (!(username in map)) return;
  delete map[username];
  saveAgentOverrides(map);
}

export function hasAgentOverride(username: string): boolean {
  return username in loadAgentOverrides();
}

/** Every agent: built-in (tiers 1-2) first, then the user's extension
 * agents (tier 3). Usernames colliding with a built-in are hidden. */
export function allAgents(): AgentEntry[] {
  const builtins = builtinAgents();
  const users = loadAgents().filter(
    (agent) =>
      !agent.builtIn && !builtins.some((b) => b.username === agent.username),
  );
  return [...builtins, ...users];
}

/** Removes previously-seeded default agents from the store — tiers 1-2 are
 * hard-coded in the app now and must not live in agents.json. */
export function purgeSeededDefaults(): void {
  try {
    const raw = localStorage.getItem(AGENTS_KEY);
    if (!raw) return;
    const stored = normalizeAgents(JSON.parse(raw));
    const kept = stored.filter((agent) => !agent.builtIn);
    if (kept.length !== stored.length) saveAgents(kept);
  } catch {
    // nothing to purge
  }
}

/* ---- Hooks (lifecycle commands run around agent sends) ---- */

export type HookEvent = 'before-send' | 'after-reply';

export interface HookEntry {
  id: string;
  event: HookEvent;
  /** Shell command run in the repository root when the event fires. */
  command: string;
  enabled: boolean;
  /** Id of the installed extension that added this hook. */
  extensionId?: string;
}

const HOOKS_KEY = 'pigry:hooks';

export function normalizeHooks(list: unknown[]): HookEntry[] {
  return (list as Partial<HookEntry>[])
    .filter((entry) => String(entry?.command ?? '').trim())
    .map((entry) => ({
      id: String(entry.id ?? newId('hook')),
      event: entry.event === 'after-reply' ? 'after-reply' : 'before-send',
      command: String(entry.command),
      enabled: entry.enabled !== false,
      extensionId: typeof entry.extensionId === 'string' && entry.extensionId ? entry.extensionId : undefined,
    }));
}

export function loadHooks(): HookEntry[] {
  try {
    const raw = localStorage.getItem(HOOKS_KEY);
    if (!raw) return [];
    return normalizeHooks(JSON.parse(raw));
  } catch {
    return [];
  }
}

const HOOKS_FILE = '.pigry/hooks/hooks.json';

export async function hydrateHooks(): Promise<HookEntry[] | null> {
  try {
    const raw = await readWorktreeFile(HOOKS_FILE);
    return normalizeHooks(JSON.parse(raw.content));
  } catch {
    return null;
  }
}

export async function mirrorHooks(list: HookEntry[]): Promise<void> {
  try {
    // Hooks run commands: the ones an extension installed stay on this computer, never in the repository.
    await writeWorktreeFile(HOOKS_FILE, JSON.stringify(list.filter((hook) => !hook.extensionId), null, 2));
  } catch {
    // read-only repo — localStorage remains the source of truth
  }
}

export function saveHooks(hooks: HookEntry[]) {
  try {
    localStorage.setItem(HOOKS_KEY, JSON.stringify(hooks));
    announceChange(HOOKS_KEY);
  } catch {
    // session-only
  }
}

/** Says the hooks were saved — by any panel that shows them. */
export const onHooksChanged = (listener: () => void) => onChange(HOOKS_KEY, listener);

/** Runs every enabled hook for `event` in the repository root. Failures are
 * swallowed per-hook — a broken hook must not break the chat. */
export async function runEventHooks(event: HookEvent, cwd: string): Promise<void> {
  const hooks = loadHooks().filter((hook) => hook.enabled && hook.event === event);
  for (const hook of hooks) {
    try {
      await terminalRun(hook.command, cwd);
    } catch {
      // skip failing hook
    }
  }
}

/* ---- Plugins (named bundles that toggle agents + hooks together) ---- */

export interface PluginEntry {
  id: string;
  name: string;
  description: string;
  enabled: boolean;
  /** Member ids applied when the plugin is toggled on. */
  agentIds: string[];
  hookIds: string[];
}

const PLUGINS_KEY = 'pigry:plugins';

export function normalizePlugins(list: unknown[]): PluginEntry[] {
  return (list as Partial<PluginEntry>[])
    .filter((entry) => String(entry?.name ?? '').trim())
    .map((entry) => ({
      id: String(entry.id ?? newId('plugin')),
      name: String(entry.name),
      description: String(entry.description ?? ''),
      enabled: entry.enabled !== false,
      agentIds: Array.isArray(entry.agentIds) ? entry.agentIds.map(String) : [],
      hookIds: Array.isArray(entry.hookIds) ? entry.hookIds.map(String) : [],
    }));
}

export function loadPlugins(): PluginEntry[] {
  try {
    const raw = localStorage.getItem(PLUGINS_KEY);
    if (!raw) return [];
    return normalizePlugins(JSON.parse(raw));
  } catch {
    return [];
  }
}

const PLUGINS_FILE = '.pigry/plugins/plugins.json';

export async function hydratePlugins(): Promise<PluginEntry[] | null> {
  try {
    const raw = await readWorktreeFile(PLUGINS_FILE);
    return normalizePlugins(JSON.parse(raw.content));
  } catch {
    return null;
  }
}

export async function mirrorPlugins(list: PluginEntry[]): Promise<void> {
  try {
    await writeWorktreeFile(PLUGINS_FILE, JSON.stringify(list, null, 2));
  } catch {
    // read-only repo — localStorage remains the source of truth
  }
}

export function savePlugins(plugins: PluginEntry[]) {
  try {
    localStorage.setItem(PLUGINS_KEY, JSON.stringify(plugins));
    announceChange(PLUGINS_KEY);
  } catch {
    // session-only
  }
}

/** Says the plugins were saved — by any panel that shows them. */
export const onPluginsChanged = (listener: () => void) => onChange(PLUGINS_KEY, listener);

/** Applies a plugin toggle to its member agents and hooks (existing values
 * of non-member entries stay untouched). */
export function applyPlugin(plugin: PluginEntry, on: boolean) {
  const agents = loadAgents().map((agent) =>
    plugin.agentIds.includes(agent.id) ? { ...agent, enabled: on } : agent,
  );
  saveAgents(agents);
  const hooks = loadHooks().map((hook) =>
    plugin.hookIds.includes(hook.id) ? { ...hook, enabled: on } : hook,
  );
  saveHooks(hooks);
}
