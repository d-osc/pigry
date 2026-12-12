/** Built-in agent tool registry — the app's real capabilities that the AI
 * agent may use, with per-tool toggles stored in `pigry:agent-tools`. The
 * enabled set is announced to the model on every send (see AiAgentPanel),
 * and MCP servers add their own tools on top (see mcpServers.ts).
 */
import { announceChange, onChange } from './storedChange.ts';

export interface AgentTool {
  id: string;
  name: string;
  group: 'Files' | 'Search' | 'Terminal' | 'Git' | 'GitHub' | 'Web' | 'Diagram' | 'Design' | 'Drawing' | '3D Model' | 'Game Engine' | 'The Movie' | 'Video Editor' | 'Audio Editor' | 'Sheet' | 'Docs' | 'Slides' | 'Notes' | 'Novel Maker' | 'RESTful API' | 'Board' | 'E2E' | 'Agents';
  description: string;
}

export interface ToolSpec {
  id: string;
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  run: (input: Record<string, unknown>) => Promise<string>;
}

export const AGENT_TOOLS: AgentTool[] = [
  // Files (read/write/delete/rename_worktree_file, get_file_tree)
  { id: 'files-read', name: 'read_file', group: 'Files', description: 'Read a file from the working tree' },
  { id: 'files-image', name: 'read_image', group: 'Files', description: 'Read an image from the working tree and attach it to the next model turn' },
  { id: 'files-write', name: 'write_file', group: 'Files', description: 'Create or overwrite a file in the working tree' },
  { id: 'files-delete', name: 'delete_file', group: 'Files', description: 'Delete a specific working-tree file when the user asks to remove it' },
  { id: 'files-rename', name: 'rename_file', group: 'Files', description: 'Rename or move a file' },
  { id: 'files-list', name: 'list_files', group: 'Files', description: 'List the repository file tree' },
  { id: 'files-diff', name: 'read_diff', group: 'Files', description: 'Read staged/unstaged diffs of a file' },
  // Search (search_code)
  { id: 'search-code', name: 'search_code', group: 'Search', description: 'Full-text search across tracked files' },
  // Terminal (agent_shell_run — private Pigry Bash PTY session per call)
  { id: 'terminal-run', name: 'run_command', group: 'Terminal', description: 'Run a shell command in the repository root (Pigry Bash: busybox built-ins + shell fallback) and read its captured output' },
  // Git (stage/unstage/discard/commit/stash, commit history)
  { id: 'git-stage', name: 'stage_changes', group: 'Git', description: 'Stage or unstage working-tree changes' },
  { id: 'git-commit', name: 'commit', group: 'Git', description: 'Commit staged changes' },
  { id: 'git-stash', name: 'stash', group: 'Git', description: 'Stash, apply or pop changes' },
  { id: 'git-history', name: 'read_history', group: 'Git', description: 'Browse local commit history or the history of a specific ref' },
  { id: 'git-status', name: 'git_status', group: 'Git', description: 'Inspect working changes, branch refs, upstream status and an active commit edit' },
  { id: 'git-commit-detail', name: 'read_commit', group: 'Git', description: 'Read a commit and its file changes or compare a file with its first parent' },
  { id: 'git-compare-branches', name: 'compare_branches', group: 'Git', description: 'Compare two branch tips and inspect their per-file changes' },
  { id: 'git-preview-sync', name: 'preview_sync_commits', group: 'Git', description: 'Preview fetched upstream commits or commits waiting to be pushed' },
  { id: 'git-preview-merge', name: 'preview_merge', group: 'Git', description: 'Preview the commits and files a merge into the current branch would bring in' },
  { id: 'git-conflict-list', name: 'conflict_list', group: 'Git', description: 'List the conflicted files and the merge, rebase, cherry-pick or revert that stopped with conflicts' },
  { id: 'git-conflict-read', name: 'conflict_read', group: 'Git', description: 'Read the conflict blocks of a file: each side, the common ancestor and nearby lines' },
  { id: 'git-conflict-resolve', name: 'conflict_resolve', group: 'Git', description: 'Resolve conflict blocks of a file (current, incoming, both or your own text) and optionally stage it' },
  { id: 'git-preview-stash', name: 'preview_stash', group: 'Git', description: 'Inspect a stash entry and its changed files' },
  { id: 'git-check-duplicate', name: 'check_duplicate_commit', group: 'Git', description: 'Check a source commit for duplicate eligibility on a local destination branch' },
  { id: 'repo-insights', name: 'repo_insights', group: 'Git', description: 'Read repository activity, GitHub delivery metrics or traffic' },
  // GitHub (gh CLI)
  { id: 'gh-pr', name: 'github_pull_requests', group: 'GitHub', description: 'List pull requests and inspect their details, file patches or a commit diff' },
  { id: 'gh-issue', name: 'github_issues', group: 'GitHub', description: 'List issues or read an issue and its comments' },
  { id: 'gh-release', name: 'github_releases', group: 'GitHub', description: 'List releases or inspect release notes and assets' },
  { id: 'gh-actions', name: 'github_actions', group: 'GitHub', description: 'List workflow runs or read a run, job logs or artifacts' },
  { id: 'gh-projects', name: 'github_projects', group: 'GitHub', description: 'Read GitHub Projects boards and items' },
  { id: 'gh-security', name: 'github_security', group: 'GitHub', description: 'Read code scanning, Dependabot and secret alerts' },
  // Web (web_search + headless browser)
  { id: 'web-search', name: 'web_search', group: 'Web', description: 'Search the web (DuckDuckGo) and read top results' },
  { id: 'web-browser', name: 'playwright', group: 'Web', description: 'Open a URL in headless Edge/Chrome and read the rendered page text' },
  { id: 'web-devtools', name: 'browser_devtools', group: 'Web', description: 'Persistent browser session — open URLs, eval JavaScript, read console logs, screenshots and DOM' },
  { id: 'web-panel', name: 'browser_panel', group: 'Web', description: 'Open a URL in the default external browser' },
  { id: 'web-e2e', name: 'browser_e2e', group: 'Web', description: 'Run and verify E2E steps in a visible external test browser' },
  { id: 'browser-screenshot', name: 'browser_screenshot', group: 'Web', description: 'Screenshot the live page shown in the in-app browser panel (PNG, saved to disk)' },
  { id: 'browser-pdf', name: 'browser_pdf', group: 'Web', description: 'Save the live page shown in the in-app browser panel as PDF' },
  { id: 'browser-network', name: 'browser_network_requests', group: 'Web', description: 'List network requests captured from the in-app browser panel page' },
  { id: 'app-browser', name: 'browser_app', group: 'Web', description: 'Drive the Browser application itself — its tabs beside the chat: open and read pages, click, type, upload, answer dialogs, screenshots, console and network' },
  // Documents (text extraction for the agent)
  { id: 'doc-pdf', name: 'read_pdf', group: 'Files', description: 'Extract the text of a PDF in the working tree' },
  { id: 'doc-word', name: 'read_word', group: 'Files', description: 'Extract the text of a .docx Word document' },
  { id: 'doc-excel', name: 'read_excel', group: 'Files', description: 'Extract every sheet of an .xlsx as CSV rows' },

  // Diagram (the Diagram editor — files under .pigry/diagrams/)
  { id: 'diagram_list', name: 'diagram_list', group: 'Diagram', description: 'List the diagrams saved in the workspace' },
  { id: 'diagram_read', name: 'diagram_read', group: 'Diagram', description: 'Read a diagram as a summary, JSON or Mermaid' },
  { id: 'diagram_write', name: 'diagram_write', group: 'Diagram', description: 'Create a diagram from nodes and edges with automatic layout' },
  { id: 'diagram_edit', name: 'diagram_edit', group: 'Diagram', description: 'Add, change, connect or remove nodes and edges in a diagram' },
  { id: 'diagram_export', name: 'diagram_export', group: 'Diagram', description: 'Export a diagram as SVG or Mermaid for reports' },
  { id: 'diagram_open', name: 'diagram_open', group: 'Diagram', description: 'Open a diagram in the Diagram editor' },
  // Design (the Design editor — files under .pigry/designs/<agent>/)
  { id: 'design_list', name: 'design_list', group: 'Design', description: 'List the designs saved in the workspace' },
  { id: 'design_read', name: 'design_read', group: 'Design', description: 'Read a design as an outline or JSON' },
  { id: 'design_write', name: 'design_write', group: 'Design', description: 'Create a design from a tree of frames, shapes and text with auto layout' },
  { id: 'design_edit', name: 'design_edit', group: 'Design', description: 'Add, change, move, group or remove layers in a design' },
  { id: 'design_check', name: 'design_check', group: 'Design', description: 'UX/UI review: contrast, text size, touch targets, overflow, spacing grid' },
  { id: 'design_preview', name: 'design_preview', group: 'Design', description: 'Render a frame to an image you can see on the next turn' },
  { id: 'design_export', name: 'design_export', group: 'Design', description: 'Export a design as SVG, PNG or static HTML + CSS' },
  { id: 'design_open', name: 'design_open', group: 'Design', description: 'Open a design in the Design editor' },
  // Drawing (the Drawing editor — raster paintings under .pigry/drawings/<agent>/)
  { id: 'drawing_list', name: 'drawing_list', group: 'Drawing', description: 'List the drawings saved in the workspace' },
  { id: 'drawing_read', name: 'drawing_read', group: 'Drawing', description: 'Read a drawing: size, background and every layer' },
  { id: 'drawing_write', name: 'drawing_write', group: 'Drawing', description: 'Create a drawing of a given size and paint on it with brush strokes, shapes, text, fills and filters' },
  { id: 'drawing_edit', name: 'drawing_edit', group: 'Drawing', description: 'Paint on a drawing: layers, brush strokes, shapes, text, gradients, fills, selections and filters' },
  { id: 'drawing_preview', name: 'drawing_preview', group: 'Drawing', description: 'Render a drawing to an image you can see on the next turn' },
  { id: 'drawing_export', name: 'drawing_export', group: 'Drawing', description: 'Export a drawing as PNG, JPEG or WebP' },
  { id: 'drawing_open', name: 'drawing_open', group: 'Drawing', description: 'Open a drawing in the Drawing editor' },
  // 3D Model (the 3D Model editor — three.js scenes under .pigry/models/<agent>/)
  { id: 'model_list', name: 'model_list', group: '3D Model', description: 'List the 3D models saved in the workspace' },
  { id: 'model_read', name: 'model_read', group: '3D Model', description: 'Read a 3D model: every object with its transform, size and material' },
  { id: 'model_write', name: 'model_write', group: '3D Model', description: 'Create a 3D scene of primitives, lights and cameras and build it with operations' },
  { id: 'model_edit', name: 'model_edit', group: '3D Model', description: 'Add, move, rotate, scale, colour, parent, duplicate or remove objects in a 3D scene' },
  { id: 'model_preview', name: 'model_preview', group: '3D Model', description: 'Render a 3D scene to an image you can see on the next turn' },
  { id: 'model_export', name: 'model_export', group: '3D Model', description: 'Export a 3D scene as GLB, OBJ or STL' },
  { id: 'model_open', name: 'model_open', group: '3D Model', description: 'Open a 3D scene in the 3D Model editor' },
  // Game Engine (the Game Engine editor — Godot-style games under .pigry/games/<agent>/)
  { id: 'game_list', name: 'game_list', group: 'Game Engine', description: 'List the games saved in the workspace' },
  { id: 'game_read', name: 'game_read', group: 'Game Engine', description: 'Read a game: settings, scenes as outlines, scripts and their source' },
  { id: 'game_write', name: 'game_write', group: 'Game Engine', description: 'Create a game (3D, 2D or empty template) and build it with operations' },
  { id: 'game_edit', name: 'game_edit', group: 'Game Engine', description: 'Add nodes, scenes, scripts, signals, input actions and settings to a game' },
  { id: 'game_run', name: 'game_run', group: 'Game Engine', description: 'Run the game headlessly in a sandbox with scripted input and report output, errors and node state' },
  { id: 'game_preview', name: 'game_preview', group: 'Game Engine', description: 'Run the game and take a screenshot you can see on the next turn' },
  { id: 'game_export', name: 'game_export', group: 'Game Engine', description: 'Export the game as one standalone HTML file' },
  { id: 'game_open', name: 'game_open', group: 'Game Engine', description: 'Open a game in the Game Engine editor' },
  // Audio Editor (the Audio Editor — Audacity-style projects under .pigry/audio/<agent>/)
  { id: 'audio_list', name: 'audio_list', group: 'Audio Editor', description: 'List the audio projects saved in the workspace' },
  { id: 'audio_read', name: 'audio_read', group: 'Audio Editor', description: 'Read an audio project: tracks, clips, effect chains, labels, master chain and review warnings' },
  { id: 'audio_write', name: 'audio_write', group: 'Audio Editor', description: 'Create an audio project (blank, podcast or music template) and build it with operations' },
  { id: 'audio_edit', name: 'audio_edit', group: 'Audio Editor', description: 'Cut, fade, apply effects (EQ, compressor, noise reduction, reverb…), generate sound, label and set the master chain' },
  { id: 'audio_preview', name: 'audio_preview', group: 'Audio Editor', description: 'Render waveform and spectrogram pictures you can see on the next turn' },
  { id: 'audio_analyze', name: 'audio_analyze', group: 'Audio Editor', description: 'Measure peak, true peak, loudness (LUFS), noise floor, clipping, silence and hum' },
  { id: 'audio_export', name: 'audio_export', group: 'Audio Editor', description: 'Export the mix as WAV (16/24/32-bit) or WebM/Opus' },
  { id: 'audio_open', name: 'audio_open', group: 'Audio Editor', description: 'Open an audio project in the Audio Editor' },
  // Sheet (Google Sheets-style workbooks under .pigry/sheets/<agent>/)
  { id: 'sheet_list', name: 'sheet_list', group: 'Sheet', description: 'List the spreadsheets saved in the workspace' },
  { id: 'sheet_read', name: 'sheet_read', group: 'Sheet', description: 'Read a workbook: sheet outline, cells with values and formulas, review warnings' },
  { id: 'sheet_write', name: 'sheet_write', group: 'Sheet', description: 'Create a spreadsheet (blank, template, data or imported CSV/XLSX) and build it with operations' },
  { id: 'sheet_edit', name: 'sheet_edit', group: 'Sheet', description: 'Set values and formulas, format, insert/delete rows and columns, validation, conditional formatting, sort, filter, pivot and charts' },
  { id: 'sheet_query', name: 'sheet_query', group: 'Sheet', description: 'Evaluate formulas, read computed ranges and trace precedents/dependents without changing the file' },
  { id: 'sheet_preview', name: 'sheet_preview', group: 'Sheet', description: 'Render a picture of a sheet range and its charts you can see on the next turn' },
  { id: 'sheet_export', name: 'sheet_export', group: 'Sheet', description: 'Export CSV, TSV, XLSX, print-friendly HTML or PNG' },
  { id: 'sheet_open', name: 'sheet_open', group: 'Sheet', description: 'Open a spreadsheet in the Sheet menu' },
  // Docs (Google Docs-style documents under .pigry/docs/<agent>/)
  { id: 'docs_list', name: 'docs_list', group: 'Docs', description: 'List the documents saved in the workspace' },
  { id: 'docs_read', name: 'docs_read', group: 'Docs', description: 'Read a document: numbered blocks as Markdown, comments, suggestions, footnotes and a writing review' },
  { id: 'docs_write', name: 'docs_write', group: 'Docs', description: 'Create a document (template, Markdown, HTML, text or an imported .md/.html/.docx file) and edit it with operations' },
  { id: 'docs_edit', name: 'docs_edit', group: 'Docs', description: 'Insert, replace, move and style blocks, format text, tables, images, footnotes, comments and suggested edits' },
  { id: 'docs_preview', name: 'docs_preview', group: 'Docs', description: 'Render pictures of document pages you can see on the next turn' },
  { id: 'docs_export', name: 'docs_export', group: 'Docs', description: 'Export Word (.docx), Markdown, print-friendly HTML or plain text' },
  { id: 'docs_open', name: 'docs_open', group: 'Docs', description: 'Open a document in the Docs menu' },
  // Slides (Google Slides-style presentations under .pigry/slides/<agent>/)
  { id: 'slides_list', name: 'slides_list', group: 'Slides', description: 'List the presentations saved in the workspace' },
  { id: 'slides_read', name: 'slides_read', group: 'Slides', description: 'Read a presentation: slides, elements with positions, notes, animations, comments and a design review' },
  { id: 'slides_write', name: 'slides_write', group: 'Slides', description: 'Create a presentation (template, theme or a Markdown outline) and edit it with operations' },
  { id: 'slides_edit', name: 'slides_edit', group: 'Slides', description: 'Add, change, arrange and animate slides and elements, themes, transitions, notes and comments' },
  { id: 'slides_preview', name: 'slides_preview', group: 'Slides', description: 'Render pictures of slides you can see on the next turn' },
  { id: 'slides_export', name: 'slides_export', group: 'Slides', description: 'Export PowerPoint (.pptx), PDF, PNG per slide, an HTML presentation or a Markdown outline' },
  { id: 'slides_open', name: 'slides_open', group: 'Slides', description: 'Open a presentation in the Slides menu' },
  // Notes (Google Keep-style notebooks under .pigry/notes/<agent>/)
  { id: 'notes_list', name: 'notes_list', group: 'Notes', description: 'List the notebooks saved in the workspace' },
  { id: 'notes_read', name: 'notes_read', group: 'Notes', description: 'Read a notebook: notes and checklists with ids, labels, colours, reminders and state' },
  { id: 'notes_search', name: 'notes_search', group: 'Notes', description: 'Search notes across every notebook by text, label, colour and type' },
  { id: 'notes_write', name: 'notes_write', group: 'Notes', description: 'Create a notebook, optionally with notes' },
  { id: 'notes_edit', name: 'notes_edit', group: 'Notes', description: 'Add, change, check, label, pin, archive, trash, copy and reorder notes and list items' },
  { id: 'notes_open', name: 'notes_open', group: 'Notes', description: 'Open a notebook or a note in the Notes menu' },
  // Novel Maker (novels of chapters under .pigry/novels/<agent>/)
  { id: 'novel_list', name: 'novel_list', group: 'Novel Maker', description: 'List the novels saved in the workspace' },
  { id: 'novel_read', name: 'novel_read', group: 'Novel Maker', description: 'Read a novel: its details, its chapter outline, or the numbered paragraphs of one chapter' },
  { id: 'novel_search', name: 'novel_search', group: 'Novel Maker', description: 'Search the text of every novel for paragraphs that hold the words' },
  { id: 'novel_write', name: 'novel_write', group: 'Novel Maker', description: 'Create a novel: blank, from text / Markdown / chapters, or by importing a .txt, .md or .epub file' },
  { id: 'novel_edit', name: 'novel_edit', group: 'Novel Maker', description: 'Change a novel: its details; add, rewrite, insert, move and remove chapters; replace exact text' },
  { id: 'novel_export', name: 'novel_export', group: 'Novel Maker', description: 'Export a novel as txt, Markdown or a web page into the workspace' },
  { id: 'novel_open', name: 'novel_open', group: 'Novel Maker', description: 'Open a novel in the Novel Maker menu, at its writing desk or in the reader' },
  // RESTful API (Postman-style collections under .pigry/apis/<agent>/)
  { id: 'api_list', name: 'api_list', group: 'RESTful API', description: 'List the API collections and environments' },
  { id: 'api_read', name: 'api_read', group: 'RESTful API', description: 'Read a collection or one request: URL, params, headers, auth, body and scripts' },
  { id: 'api_write', name: 'api_write', group: 'RESTful API', description: 'Create a collection, or import Postman, OpenAPI or cURL' },
  { id: 'api_edit', name: 'api_edit', group: 'RESTful API', description: 'Add, change, move, duplicate and delete requests and folders; auth, scripts and variables' },
  { id: 'api_env', name: 'api_env', group: 'RESTful API', description: 'Create, read, change and select environments and global variables' },
  { id: 'api_send', name: 'api_send', group: 'RESTful API', description: 'Send an HTTP request and get the status, headers, body and test results' },
  { id: 'api_run', name: 'api_run', group: 'RESTful API', description: 'Run a collection or folder and collect the test results' },
  { id: 'api_export', name: 'api_export', group: 'RESTful API', description: 'Export Postman Collection v2.1 JSON or a request as cURL, fetch or Python code' },
  { id: 'api_open', name: 'api_open', group: 'RESTful API', description: 'Open a collection or a request in the RESTful API menu' },
  // The Movie productions and Video Editor timelines
  { id: 'movie_list', name: 'movie_list', group: 'The Movie', description: 'List productions and identify the active one' },
  { id: 'movie_read', name: 'movie_read', group: 'The Movie', description: 'Read the production and its shot, reference and episode IDs' },
  { id: 'movie_create', name: 'movie_create', group: 'The Movie', description: 'Create and open a film or series' },
  { id: 'movie_edit', name: 'movie_edit', group: 'The Movie', description: 'Update story, script, episodes, references, shots, media and review status' },
  { id: 'movie_save', name: 'movie_save', group: 'The Movie', description: 'Save the active production draft when requested' },
  { id: 'movie_open', name: 'movie_open', group: 'The Movie', description: 'Open a production at a specified workflow step' },
  { id: 'movie_media', name: 'movie_media', group: 'The Movie', description: 'Find workspace media for references or shots' },
  { id: 'movie_prompt', name: 'movie_prompt', group: 'The Movie', description: 'Build a keyframe or motion prompt for a shot' },
  { id: 'movie_review', name: 'movie_review', group: 'The Movie', description: 'Find missing assets and review production readiness' },
  { id: 'movie_timeline', name: 'movie_timeline', group: 'The Movie', description: 'Create an animatic or rough-cut timeline for Video Editor' },
  { id: 'video_list', name: 'video_list', group: 'Video Editor', description: 'List the video projects saved in the workspace' },
  { id: 'video_read', name: 'video_read', group: 'Video Editor', description: 'Read a video project: format, media, tracks, clips and review warnings' },
  { id: 'video_write', name: 'video_write', group: 'Video Editor', description: 'Create a video project (blank, promo or title template) and build it with operations' },
  { id: 'video_edit', name: 'video_edit', group: 'Video Editor', description: 'Add clips, text, shapes, stickers, synthesised sound, transitions, animation, keyframes, captions and ducking to a video' },
  { id: 'video_preview', name: 'video_preview', group: 'Video Editor', description: 'Render a contact sheet of frames you can see on the next turn' },
  { id: 'video_export', name: 'video_export', group: 'Video Editor', description: 'Export the video as WebM (real time) or one frame as PNG' },
  { id: 'video_open', name: 'video_open', group: 'Video Editor', description: 'Open a video in the Video Editor' },
  // Board (the Board editor — files under .pigry/boards/<agent>/)
  { id: 'board_list', name: 'board_list', group: 'Board', description: 'List the boards saved in the workspace' },
  { id: 'board_read', name: 'board_read', group: 'Board', description: 'Read a board as an outline, Markdown or JSON' },
  { id: 'board_write', name: 'board_write', group: 'Board', description: 'Create a board of sections, sticky notes, shapes and connectors with automatic placement' },
  { id: 'board_edit', name: 'board_edit', group: 'Board', description: 'Add, change, move, group, connect, vote on or remove items on a board' },
  { id: 'board_preview', name: 'board_preview', group: 'Board', description: 'Render a board to an image you can see on the next turn' },
  { id: 'board_export', name: 'board_export', group: 'Board', description: 'Export a board as Markdown, SVG or PNG' },
  { id: 'board_open', name: 'board_open', group: 'Board', description: 'Open a board in the Board editor' },
  // E2E (the E2E Testing menu — Cypress-style specs under .pigry/e2e/specs/<agent>/)
  { id: 'e2e_list', name: 'e2e_list', group: 'E2E', description: 'List E2E specs with their last result, fixtures and settings' },
  { id: 'e2e_read', name: 'e2e_read', group: 'E2E', description: 'Read a spec with line numbers (optionally with its last run)' },
  { id: 'e2e_write', name: 'e2e_write', group: 'E2E', description: 'Create a Cypress-style spec (cy.visit/get/click/type/intercept…) in your own folder' },
  { id: 'e2e_edit', name: 'e2e_edit', group: 'E2E', description: 'Change a spec by exact text replacement' },
  { id: 'e2e_run', name: 'e2e_run', group: 'E2E', description: 'Run a spec or all specs in the test browser: PASS/FAIL per test with errors, code frames and evidence' },
  { id: 'e2e_results', name: 'e2e_results', group: 'E2E', description: 'Last run of a spec: summary, command log of one test, or JSON' },
  { id: 'e2e_stats', name: 'e2e_stats', group: 'E2E', description: 'Analytics over stored runs: failing, flaky and slowest tests' },
  { id: 'e2e_selector', name: 'e2e_selector', group: 'E2E', description: 'Selector playground: count matches in the open page and suggest a stable selector' },
  { id: 'e2e_fixture', name: 'e2e_fixture', group: 'E2E', description: 'Write a JSON fixture for cy.fixture() and cy.intercept()' },
  { id: 'e2e_config', name: 'e2e_config', group: 'E2E', description: 'Read or change E2E settings: baseUrl, viewport, timeouts, retries, video, env' },
  { id: 'e2e_open', name: 'e2e_open', group: 'E2E', description: 'Open a spec in the E2E editor, optionally starting the run' },
  // Agents (agent_lookup — registry introspection for the agent itself)
  { id: 'agents-lookup', name: 'agent_lookup', group: 'Agents', description: "Look up agent profiles — list every agent or read one agent's full details by @username" },
  { id: 'agents-contacts', name: 'agent_contacts', group: 'Agents', description: 'The workspace contact book — every enabled agent grouped by team, one line each' },
  { id: 'agent-message', name: 'send_message', group: 'Agents', description: 'Send a teammate a task or question and get its reply in the same turn' },
  { id: 'gh-wiki', name: 'github_wiki', group: 'GitHub', description: 'List wiki pages or read a page and its history' },
];

const toolIdsByName = new Map(AGENT_TOOLS.map(({ name, id }) => [name, id]));

/** Existing agent profiles may store callable names or settings IDs. */
export function agentToolId(key: string): string {
  return toolIdsByName.get(key) ?? key;
}

const TOOLS_KEY = 'pigry:agent-tools';

/** Stored as the DISABLED list (not the enabled one) so the announced tool
 * surface can never drift stale: tools added to the registry later default
 * ON, removed tools vanish on their own, and the user's explicit toggles
 * still persist. */
interface StoredTools {
  version: 2;
  disabled: string[];
}

export function loadEnabledTools(): Set<string> {
  const all = new Set(AGENT_TOOLS.map((tool) => tool.id));
  try {
    const raw = localStorage.getItem(TOOLS_KEY);
    if (!raw) return all; // default: all on
    const parsed: unknown = JSON.parse(raw);
    // Legacy format (a plain array of enabled ids): ignore it and start
    // from all-on — old sets can reference tools that no longer exist and
    // miss ones added since, which confuses the model's tool summary.
    if (Array.isArray(parsed)) return all;
    const disabled = ((parsed as StoredTools)?.disabled ?? []).filter((id) =>
      AGENT_TOOLS.some((tool) => tool.id === id),
    );
    for (const id of disabled) all.delete(id);
    return all;
  } catch {
    return all;
  }
}

export function saveEnabledTools(enabled: Set<string>) {
  try {
    const disabled: StoredTools['disabled'] = AGENT_TOOLS.map((tool) => tool.id).filter(
      (id) => !enabled.has(id),
    );
    const payload: StoredTools = { version: 2, disabled };
    localStorage.setItem(TOOLS_KEY, JSON.stringify(payload));
    announceChange(TOOLS_KEY);
  } catch {
    // session-only
  }
}

/** Says the enabled tools were saved — by any panel that shows them. */
export const onToolsChanged = (listener: () => void) => onChange(TOOLS_KEY, listener);

/** Groups in display order. */
export const TOOL_GROUPS: AgentTool['group'][] = ['Files', 'Search', 'Terminal', 'Git', 'GitHub', 'Web', 'Diagram', 'Design', 'Drawing', '3D Model', 'Game Engine', 'The Movie', 'Video Editor', 'Audio Editor', 'Sheet', 'Docs', 'Slides', 'Notes', 'Novel Maker', 'RESTful API', 'Board', 'E2E', 'Agents'];

/** Teamwork tools every agent gets: look up, list and message other agents. */
const TEAM_TOOL_IDS = ['agents-lookup', 'agents-contacts', 'agent-message'];

export function selectAgentTools(
  tools: ToolSpec[],
  allowlist: string[],
  team?: string,
): ToolSpec[] {
  const enabled = loadEnabledTools();
  const allowed = new Set(allowlist.map(agentToolId));
  // Every agent can find and message its teammates, whatever its own tool list
  // (the Tools switches still apply). send_message has no registry entry.
  if (allowed.size > 0) for (const id of TEAM_TOOL_IDS) allowed.add(id);
  return tools.filter(tool => {
    const registeredId = toolIdsByName.get(tool.name);
    return (!registeredId || enabled.has(registeredId))
      && (allowed.size === 0 || allowed.has(registeredId ?? tool.id))
      && (team !== 'Browser' || (tool.name !== 'playwright' && tool.name !== 'browser'));
  });
}
