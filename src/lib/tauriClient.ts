/** Typed wrappers around the Tauri commands defined in src-tauri/src/commands.rs. */
import { Channel, invoke } from '@tauri-apps/api/core';
import { memoryScope } from './teamStore';
import type { LaunchRequest } from '../app/launch';
import type { PrDraftContext } from './prDescription';
import { fileInScope, type SearchLine, type SearchOutcome } from './searchView';
import type {
  AppStatePayload,
  CodeSearchHit,
  TerminalOutput,
  CommitDetail,
  CommitHistory,
  CommitOutcome,
  FileCommitEntry,
  FileDiffContent,
  FileTree,
  BlameLine,
  HunkInfo,
  LineChange,
  RepoStats,
  NetResult,
  GitUserInfo,
  RemoteEntry,
  RebaseStep,
  ComposedCommitMessage,
  WorktreeFileContent,
  GhAccount,
  GhPrDetail,
  GhPrFile,
  GhPrCommit,
  GhReleaseDetail,
  GhAuthStatus,
  GhIssue,
  GhIssueDetail,
  GhPullRequest,
  GhRelease,
  GhProject,
  GhProjectItem,
  GhCodeAlert,
  GhDependabotAlert,
  GhSecretAlert,
  GhCheckRun,
  GhWorkflow,
  GhRunPage,
  GhRunDetail,
  GhRunArtifact,
  WikiCommit,
  WikiPage,
  WikiPageContent,
  WikiStatus,
  InsightsData,
  GhDeliveryStats,
  GhTraffic,
} from '../types/repository';
import {
  demoAppState,
  demoSearchCode,
  demoCommitDetail,
  demoFileContent,
  demoHistory,
  demoStats,
  demoTree,
} from './demoWorkspace';

/** True when running inside the Tauri webview (false in a plain browser). */
export function isTauri(): boolean {
  return '__TAURI_INTERNALS__' in window;
}

/**
 * In a plain browser the Tauri bridge does not exist. Read endpoints return
 * the demo fixture from the design file so `npm run dev` previews the UI;
 * mutating endpoints resolve as no-ops against the same fixture.
 */
export async function getAppState(): Promise<AppStatePayload> {
  if (!isTauri()) return demoAppState;
  return invoke('get_app_state');
}

export async function openRepository(path: string): Promise<AppStatePayload> {
  return invoke('open_repository', { path });
}

let repoSyncChain: Promise<unknown> = Promise.resolve();

/** Switches the active backend repository context when changing between tabs
 * that hold different folders. Serialized so rapid tab switches always settle
 * on the final active tab's folder in order. */
export function selectRepository(path: string): Promise<AppStatePayload> {
  if (!isTauri()) return Promise.resolve(demoAppState);
  const run = async () => invoke<AppStatePayload>('select_repository', { path });
  const next = repoSyncChain.then(run, run);
  repoSyncChain = next.catch(() => {});
  return next;
}

export async function openSshWorkspace(id: number): Promise<AppStatePayload> {
  return invoke('open_ssh_workspace', { id });
}

export async function closeRepository(): Promise<AppStatePayload> {
  return invoke('close_repository');
}

/** What the command line asked for — `pigry [<folder>] [--<application>]`; null in the browser preview. */
export async function getLaunchRequest(): Promise<LaunchRequest | null> {
  if (!isTauri()) return null;
  return invoke('get_launch_request');
}

/** Opens the OS folder picker; null when the user cancels. */
export async function pickRepository(): Promise<AppStatePayload | null> {
  return invoke('pick_repository');
}

export async function refresh(): Promise<AppStatePayload> {
  if (!isTauri()) return demoAppState;
  return invoke('refresh');
}

export async function stagePaths(paths: string[]): Promise<AppStatePayload> {
  return invoke('stage_paths', { paths });
}

export async function unstagePaths(paths: string[]): Promise<AppStatePayload> {
  return invoke('unstage_paths', { paths });
}

export async function discardFile(path: string): Promise<AppStatePayload> {
  return invoke('discard_file', { path });
}

export async function commitChanges(
  title: string,
  body: string,
  amend: boolean,
): Promise<CommitOutcome> {
  return invoke('commit', { title, body, amend });
}

export async function stashChanges(message?: string): Promise<AppStatePayload> {
  return invoke('stash_changes', { message: message ?? null });
}

export async function getFileDiff(
  path: string,
  staged: boolean,
): Promise<FileDiffContent> {
  return invoke('get_file_diff', { path, staged });
}

export async function getCommitHistory(
  includeRemotes: boolean,
): Promise<CommitHistory> {
  if (!isTauri()) return demoHistory;
  return invoke('get_commit_history', { includeRemotes });
}

/** `limit` raises (or lowers) the default 500-row cap so a screen can page further back. */
export async function getBranchCommits(refName: string, firstParent?: boolean, limit?: number): Promise<CommitHistory> {
  if (!isTauri()) return demoHistory;
  return invoke('get_branch_commits', { refName, firstParent, limit });
}

export type ResetMode = 'soft' | 'mixed' | 'hard';

export async function resetCommit(branch: string, headOid: string, target: string, mode: ResetMode): Promise<AppStatePayload> {
  return invoke('reset_commit', { branch, headOid, target, mode });
}

export async function squashCommits(branch: string, headOid: string, oids: string[], message: string): Promise<AppStatePayload> {
  return invoke('squash_commits', { branch, headOid, oids, message });
}

export async function startCommitEdit(branch: string, headOid: string, oid: string): Promise<AppStatePayload> {
  return invoke('start_commit_edit', { branch, headOid, oid });
}

export async function continueCommitEdit(): Promise<AppStatePayload> {
  return invoke('continue_commit_edit');
}

export async function getFileTree(): Promise<FileTree> {
  if (!isTauri()) return demoTree;
  return invoke('get_file_tree');
}

export async function listWorktreeDirectory(path: string): Promise<string[]> {
  return invoke('list_worktree_directory', { path });
}

export function worktreeAbsolutePath(path: string): Promise<string> {
  return invoke('worktree_absolute_path', { path });
}

export async function ghPrList(): Promise<GhPullRequest[]> {
  if (!isTauri()) return [];
  return invoke('gh_pr_list');
}

/** How many pull requests are open (gh) — the side bar badge. */
export async function ghOpenPrCount(): Promise<number> {
  if (!isTauri()) throw new Error('Pull request count requires the desktop app');
  return invoke<number>('gh_open_pr_count');
}

// ---- GitHub Actions (workflow runs via gh) ----

export async function ghWorkflowList(): Promise<GhWorkflow[]> {
  if (!isTauri()) return [];
  return invoke('gh_workflow_list');
}

export async function ghRunList(limit = 50): Promise<GhRunPage> {
  if (!isTauri()) return { runs: [], total: 0 };
  return invoke('gh_run_list', { limit });
}

export async function ghRunView(runId: number): Promise<GhRunDetail | null> {
  if (!isTauri()) return null;
  return invoke('gh_run_view', { runId });
}

/** Full log of the run, or of a single job (jobId omitted → whole run). */
export async function ghRunLogs(runId: number, jobId?: number): Promise<string> {
  if (!isTauri()) return '';
  return invoke<string>('gh_run_logs', { runId, jobId: jobId ?? null });
}

export async function ghRunRerun(runId: number, failedOnly: boolean): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot re-run workflows — run the desktop app');
  return invoke('gh_run_rerun', { runId, failedOnly });
}

export async function ghRunCancel(runId: number): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot cancel runs — run the desktop app');
  return invoke('gh_run_cancel', { runId });
}

/** Triggers a `workflow_dispatch` event for the workflow file on the given ref. */
export async function ghWorkflowDispatch(workflowPath: string, refName: string): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot run workflows — run the desktop app');
  return invoke('gh_workflow_dispatch', { workflowPath, refName });
}

export async function ghRunArtifacts(runId: number): Promise<GhRunArtifact[]> {
  if (!isTauri()) return [];
  return invoke('gh_run_artifacts', { runId });
}

/** Downloads one artifact into the OS temp folder; resolves to the folder path. */
export async function ghRunDownloadArtifact(runId: number, name: string): Promise<string> {
  if (!isTauri()) throw new Error('Browser preview cannot download artifacts — run the desktop app');
  return invoke<string>('gh_run_download_artifact', { runId, name });
}

export async function ghIssueList(): Promise<GhIssue[]> {
  if (!isTauri()) return [];
  return invoke('gh_issue_list');
}

export async function ghIssueView(number: number): Promise<GhIssueDetail> {
  if (!isTauri()) throw new Error('Browser preview cannot view issues — run the desktop app');
  return invoke('gh_issue_view', { number });
}

export async function ghIssueComment(number: number, body: string): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot post comments — run the desktop app');
  return invoke('gh_issue_comment', { number, body });
}

export async function ghIssueCreate(title: string, body: string): Promise<string> {
  if (!isTauri()) throw new Error('Browser preview cannot create issues — run the desktop app');
  return invoke<string>('gh_issue_create', { title, body });
}

export async function ghIssueClose(number: number): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot close issues — run the desktop app');
  return invoke('gh_issue_close', { number });
}

export async function ghIssueReopen(number: number): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot reopen issues — run the desktop app');
  return invoke('gh_issue_reopen', { number });
}

/* ---- Wiki (git repo at <origin>.wiki.git) ---- */

export async function wikiCheck(): Promise<WikiStatus> {
  if (!isTauri()) return { supported: false, hasWiki: false, url: '', cached: false };
  return invoke('wiki_check');
}

export async function wikiSync(): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot sync the wiki — run the desktop app');
  return invoke('wiki_sync');
}

export async function wikiList(): Promise<WikiPage[]> {
  if (!isTauri()) return [];
  return invoke('wiki_list');
}

export async function wikiRead(file: string): Promise<WikiPageContent> {
  if (!isTauri()) throw new Error('Browser preview cannot read the wiki — run the desktop app');
  return invoke('wiki_read', { file });
}

export async function wikiPageHistory(file: string): Promise<WikiCommit[]> {
  if (!isTauri()) return [];
  return invoke('wiki_page_history', { file });
}

export async function wikiCommitDetail(oid: string): Promise<CommitDetail> {
  return invoke('wiki_commit_detail', { oid });
}

export async function wikiCommitFileDiff(oid: string, path: string, previousPath?: string): Promise<FileDiffContent> {
  return invoke('wiki_commit_file_diff', { oid, path, previousPath });
}

export async function wikiSave(
  file: string,
  content: string,
  message: string,
): Promise<string> {
  if (!isTauri()) throw new Error('Browser preview cannot edit the wiki — run the desktop app');
  return invoke<string>('wiki_save', { file, content, message });
}

export async function wikiCreate(
  file: string,
  content: string,
  message: string,
): Promise<string> {
  if (!isTauri()) throw new Error('Browser preview cannot create the wiki — run the desktop app');
  return invoke<string>('wiki_create', { file, content, message });
}

export async function ghReleaseList(): Promise<GhRelease[]> {
  if (!isTauri()) return [];
  return invoke('gh_release_list');
}

export async function ghProjectList(): Promise<GhProject[]> {
  if (!isTauri()) return [];
  return invoke('gh_project_list');
}

export async function ghProjectItemList(projectNumber: number): Promise<GhProjectItem[]> {
  if (!isTauri()) return [];
  return invoke('gh_project_item_list', { projectNumber });
}

export async function ghCodeScanningAlerts(): Promise<GhCodeAlert[]> {
  if (!isTauri()) return [];
  return invoke('gh_code_scanning_alerts');
}

export async function ghDismissCodeAlert(number: number, reason: string): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot dismiss alerts — run the desktop app');
  return invoke('gh_code_alert_dismiss', { number, reason });
}

export async function ghDependabotAlerts(): Promise<GhDependabotAlert[]> {
  if (!isTauri()) return [];
  return invoke('gh_dependabot_alerts');
}

export async function ghSecretScanningAlerts(): Promise<GhSecretAlert[]> {
  if (!isTauri()) return [];
  return invoke('gh_secret_scanning_alerts');
}

export async function ghBranchCheckRuns(branch: string): Promise<GhCheckRun[]> {
  if (!isTauri()) return [];
  return invoke('gh_branch_check_runs', { branch });
}

export async function getCommitOidSet(
  refName?: string | null,
  path?: string | null,
  exclude?: string | null,
): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<string[]>('get_commit_oid_set', {
    refName: refName ?? null,
    path: path ?? null,
    exclude: exclude ?? null,
  });
}

export async function ghReleaseView(tag: string): Promise<GhReleaseDetail | null> {
  if (!isTauri()) return null;
  return invoke('gh_release_view', { tag });
}

export async function ghReleaseCreate(
  tag: string,
  title: string,
  notes: string,
  target: string,
  draft: boolean,
  prerelease: boolean,
): Promise<string> {
  if (!isTauri()) throw new Error('Browser preview cannot create releases — run the desktop app');
  return invoke<string>('gh_release_create', { tag, title, notes, target, draft, prerelease });
}

export async function ghReleaseEdit(tag: string, title: string, notes: string): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot edit releases — run the desktop app');
  return invoke('gh_release_edit', { tag, title, notes });
}

export async function ghReleaseDelete(tag: string): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot delete releases — run the desktop app');
  return invoke('gh_release_delete', { tag });
}

export async function invalidateGhCache(): Promise<void> {
  if (isTauri()) await invoke('gh_invalidate_cache');
}

export async function ghPrItemsPage<K extends 'files' | 'commits'>(
  number: number, kind: K, cursor: string | null,
): Promise<{ items: { files: GhPrFile; commits: GhPrCommit }[K][]; nextCursor: string | null }> {
  return invoke('gh_pr_items_page', { number, kind, cursor });
}

export async function ghPrDetail(number: number): Promise<GhPrDetail | null> {
  if (!isTauri()) return null;
  return invoke('gh_pr_detail', { number });
}

export async function ghPrDiff(number: number): Promise<string> {
  if (!isTauri()) return '';
  return invoke<string>('gh_pr_diff', { number });
}

export async function ghPrCommitDiff(oid: string): Promise<string> {
  return invoke('gh_pr_commit_diff', { oid });
}

export async function ghPrFilePatches(number: number): Promise<Array<{ path: string; patch: string | null }>> {
  return invoke('gh_pr_file_patches', { number });
}

export async function ghPrComment(number: number, body: string): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot post comments — run the desktop app');
  return invoke('gh_pr_comment', { number, body });
}

export async function ghPrReview(
  number: number,
  event: 'APPROVE' | 'REQUEST_CHANGES' | 'COMMENT',
  body?: string,
): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot submit reviews — run the desktop app');
  return invoke('gh_pr_review', { number, event, body: body ?? null });
}

export async function ghPrCheckout(number: number): Promise<string> {
  if (!isTauri()) throw new Error('Browser preview cannot check out PRs — run the desktop app');
  return invoke<string>('gh_pr_checkout', { number });
}

export interface PrCreateOptions {
  /** Open it as a draft: it cannot be merged until it is marked ready for review. */
  draft?: boolean;
  /** GitHub usernames or org/team slugs. */
  reviewers?: string[];
  /** GitHub usernames, or @me. */
  assignees?: string[];
  labels?: string[];
}

export async function ghPrCreate(
  title: string,
  body: string,
  head: string,
  base: string,
  options: PrCreateOptions = {},
): Promise<string> {
  if (!isTauri()) throw new Error('Browser preview cannot create PRs — run the desktop app');
  return invoke<string>('gh_pr_create', {
    title, body, head, base,
    draft: options.draft ?? false,
    reviewers: options.reviewers ?? [],
    assignees: options.assignees ?? [],
    labels: options.labels ?? [],
  });
}

export async function ghPrClose(number: number): Promise<void> {
  if (!isTauri()) throw new Error('Browser preview cannot close PRs — run the desktop app');
  return invoke('gh_pr_close', { number });
}

export interface GhDeviceStart {
  userCode: string;
  verificationUri: string;
  deviceCode: string;
  interval: number;
}

export interface GhDevicePoll {
  status: 'pending' | 'success' | 'error';
  account: string;
  error: string;
}

export async function ghDeviceFlowStart(scopes: string[]): Promise<GhDeviceStart> {
  if (!isTauri()) throw new Error('Browser preview cannot update gh scopes — run the desktop app');
  return invoke('gh_device_flow_start', { scopes });
}

export async function ghDeviceFlowPoll(deviceCode: string): Promise<GhDevicePoll> {
  return invoke('gh_device_flow_poll', { deviceCode });
}

export async function ghInstall(): Promise<string> {
  return invoke<string>('gh_install');
}

export async function ghTokenScopes(): Promise<string[]> {
  if (!isTauri()) return [];
  return invoke<{ scopes: string[] }>('gh_token_scopes').then((result) => result.scopes);
}

export async function ghOpenUrl(url: string): Promise<void> {
  if (!isTauri()) return;
  return invoke('gh_open_url', { url });
}

/** One detected CLI coding agent (also the provider `type` on the frontend). */
export interface CliAppInfo {
  binary: string;
  name: string;
  version: string;
  /** Default model read from the app's own config, if any. */
  model: string;
  /** Default reasoning effort read from the app's own config, if any. */
  effort: string;
  /** Whether chat turns can actually run through this CLI right now. */
  usable: boolean;
  /** Models read from the app's own config (builtinModelIds for zcode). */
  models: string[];
  /** How to launch the interactive app ("cli" runs launchTarget in a console). */
  launchKind: string;
  launchTarget: string;
}

/** One desktop AI app (inventory — no local chat API). */
export interface DesktopAppInfo {
  id: string;
  name: string;
  version: string;
  path: string;
  launchKind: string;
  launchTarget: string;
}

/** One provider derived from Claude's own data (account model catalog). */
export interface ClaudeProviderInfo {
  id: string;
  name: string;
  baseUrl: string;
  models: string[];
}

/** One provider derived from the ChatGPT/Codex ecosystem's own config. */
export interface ChatgptProviderInfo {
  id: string;
  name: string;
  baseUrl: string;
  models: string[];
}

/** One provider template from ZCode desktop's own config. */
export interface ZcodeProviderTemplate {
  templateId: string;
  name: string;
  accessType: string;
  apiType: string;
  baseUrl: string;
  models: string[];
}

/** Launches a detected app (exe / CLI console / MSIX Start entry). */
export async function launchApp(kind: string, target: string): Promise<string> {
  if (!isTauri()) throw new Error('Launching apps requires the desktop app');
  return invoke<string>('launch_app', { kind, target });
}

/** Fetches the z.ai coding-plan subscription/quota report (raw JSON body). */
export async function zcodePlanSubscription(apiKey: string): Promise<string> {
  if (!isTauri()) throw new Error('Plan subscription requires the desktop app');
  return invoke<string>('zcode_plan_subscription', { apiKey });
}

/** email/name → GitHub avatar URL for the repo's recent commits (gh api). */
export interface CommitAuthorAvatar {
  email: string;
  name: string;
  avatarUrl: string;
}

/** Fetches commit-author avatar urls from GitHub via the gh CLI. */
export async function commitAvatars(): Promise<CommitAuthorAvatar[]> {
  if (!isTauri()) throw new Error('avatars require the desktop app');
  return invoke<CommitAuthorAvatar[]>('commit_avatars');
}

/** Aggregates Claude Code's own session-log usage (raw JSON body). */
export async function claudeUsage(): Promise<string> {
  if (!isTauri()) throw new Error('Usage scan requires the desktop app');
  return invoke<string>('claude_usage');
}

/** Proxies an OpenAI-compatible chat completion through the Rust/curl bridge. */
export interface CliDetectResult {
  claude: boolean;
  codex: boolean;
  copilot: boolean;
  claudeVersion: string;
  codexVersion: string;
  copilotVersion: string;
  /** Default model read from each app's own config (empty when unset). */
  claudeModel: string;
  codexModel: string;
  /** Every detected CLI coding agent — the generic scan result. */
  apps: CliAppInfo[];
  /** Detected desktop AI apps. */
  desktop: DesktopAppInfo[];
  /** Providers derived from Claude's own data. */
  claudeProviders: ClaudeProviderInfo[];
  /** Providers derived from the ChatGPT/Codex ecosystem's own config. */
  chatgptProviders: ChatgptProviderInfo[];
  /** Provider templates shipped in ZCode desktop's own config. */
  zcodeProviders: ZcodeProviderTemplate[];
}

const NO_CLI_DETECT: CliDetectResult = {
  claude: false,
  codex: false,
  copilot: false,
  claudeVersion: '',
  codexVersion: '',
  copilotVersion: '',
  claudeModel: '',
  codexModel: '',
  apps: [],
  desktop: [],
  zcodeProviders: [],
  claudeProviders: [],
  chatgptProviders: [],
};

/** Detect installed CLI coding agents + desktop AI apps. */
export async function cliDetect(): Promise<CliDetectResult> {
  if (!isTauri())
    return {
      ...NO_CLI_DETECT,
      apps: [],
      desktop: [],
      zcodeProviders: [],
      claudeProviders: [],
      chatgptProviders: [],
    };
  const result = (await invoke('cli_detect')) as CliDetectResult;
  return {
    ...NO_CLI_DETECT,
    ...result,
    apps: (result.apps ?? []).map((a) => ({
      ...a,
      effort: a.effort ?? '',
      usable: a.usable !== false,
      models: a.models ?? [],
    })),
    desktop: result.desktop ?? [],
    zcodeProviders: result.zcodeProviders ?? [],
    claudeProviders: (result.claudeProviders ?? []).map((p) => ({
      ...p,
      models: p.models ?? [],
    })),
    chatgptProviders: (result.chatgptProviders ?? []).map((p) => ({
      ...p,
      models: p.models ?? [],
    })),
  };
}

/** Runs a prompt through an installed CLI coding agent (blocking until it finishes).
 * `model` is forwarded to CLIs with a documented model flag (claude/codex). */
export async function cliAgentRun(cli: string, prompt: string, model?: string): Promise<string> {
  if (!isTauri()) throw new Error('CLI agents require the desktop app');
  return invoke<string>('cli_agent_run', { cli, prompt, model: model ?? null });
}

/** One chat turn through the Claude Code CLI as a plain model (built-in tools off). `message` is a stream-json user line; returns JSON {text, isError, inputTokens, outputTokens}. */
export async function cliChatRun(cli: string, message: string, model?: string, effort?: string): Promise<string> {
  if (!isTauri()) throw new Error('CLI agents require the desktop app');
  return invoke<string>('cli_chat', { cli, message, model: model ?? null, effort: effort ?? null });
}

/** A coding agent CLI that takes Pigry's MCP servers (`claude`, `codex`): whether it is on this computer, and what starts it. */
export interface McpCliStatus {
  id: string;
  found: boolean;
  program: string;
}

/** Which of those CLIs are installed. Nothing is started: the PATH is read. Empty outside the desktop app. */
export async function mcpCliStatus(): Promise<McpCliStatus[]> {
  if (!isTauri()) return [];
  try {
    return (await invoke<McpCliStatus[]>('mcp_cli_status')) ?? [];
  } catch {
    return [];
  }
}

/** What one call of such a CLI came back with. */
export interface McpCliRun {
  ok: boolean;
  output: string;
}

/** Runs the `mcp` arguments of one of those CLIs, started without cmd.exe in between so that
 * every character of a server's arguments arrives as it was written. */
export async function mcpCliRun(cli: string, args: readonly string[]): Promise<McpCliRun> {
  if (!isTauri()) throw new Error('Adding MCP servers to other agents needs the desktop app');
  return invoke<McpCliRun>('mcp_cli_run', { cli, args });
}

export interface ImportFile { path: string; text: string }
export interface ImportRead { agent: string; root: string; found: boolean; files: ImportFile[]; skipped: string[] }
/** What another coding agent (claude-code, codex, antigravity) keeps in the home folder — an allowlist of files, never credentials. */
export async function agentImportRead(agent: string): Promise<ImportRead> {
  if (!isTauri()) throw new Error('Importing from other agents needs the desktop app');
  return invoke<ImportRead>('agent_import_read', { agent });
}

export interface ZcodeEntry {
  key: string;
  iv: string;
  tag: string;
  ct: string;
}

export interface ZcodeCreds {
  secret: string;
  entries: ZcodeEntry[];
  exeFound: boolean;
}

/** Reads ZCode's encrypted credential entries (decrypt in the frontend). */
export async function zcodeCredentials(): Promise<ZcodeCreds | null> {
  if (!isTauri()) return null;
  return invoke('zcode_credentials');
}

export async function aiChat(
  url: string,
  apiKey: string,
  body: string,
  auth?: 'bearer' | 'anthropic',
): Promise<{ ok: boolean; status: number; body: string; error: string }> {
  if (!isTauri()) throw new Error('AI requires the desktop app — browser preview has no backend');
  return invoke('ai_chat', { url, apiKey, body, auth: auth ?? null });
}

export async function ghAccountList(): Promise<GhAccount[]> {
  if (!isTauri()) return [];
  return invoke('gh_account_list');
}

export async function ghSwitchAccount(account: string): Promise<void> {
  return invoke('gh_switch_account', { account });
}

export async function ghLoginWithToken(token: string): Promise<GhAuthStatus> {
  return invoke('gh_login_with_token', { token });
}

export async function ghLogout(account: string): Promise<void> {
  return invoke('gh_logout', { account });
}

export async function ghAuthStatus(): Promise<GhAuthStatus> {
  if (!isTauri()) return { loggedIn: false, account: '' };
  return invoke('gh_auth_status');
}

export async function searchCode(query: string): Promise<CodeSearchHit[]> {
  if (!isTauri()) return demoSearchCode(query);
  return invoke('search_code', { query });
}

/** The Search view's search of the worktree: every match on every line of every text file, with
 * the place of each on its line, in the files of the scope — `files to include` and `files to
 * exclude` as they are typed, and whether the usual exclusions are in use. What the scope leaves
 * out is left out before anything is read, so that the limit is of what was asked for. */
export async function searchWorktree(
  query: string,
  options: { caseSensitive: boolean; wholeWord: boolean; regex: boolean },
  scope: { include: string; exclude: string; useExclusions: boolean },
): Promise<SearchOutcome> {
  if (!isTauri()) return demoSearchOutcome(query, scope);
  return invoke('search_worktree', {
    query,
    caseSensitive: options.caseSensitive,
    wholeWord: options.wholeWord,
    regex: options.regex,
    include: scope.include,
    exclude: scope.exclude,
    useExclusions: scope.useExclusions,
  });
}

/** The browser preview's search: what the demo workspace holds, each line with what it matched. */
function demoSearchOutcome(query: string, scope: { include: string; exclude: string }): SearchOutcome {
  const needle = query.trim().toLowerCase();
  const lines: SearchLine[] = demoSearchCode(query).filter((hit) => fileInScope(hit.path, scope)).map((hit) => {
    const text = hit.text;
    const ranges: [number, number][] = [];
    for (let at = text.toLowerCase().indexOf(needle); at !== -1 && needle; at = text.toLowerCase().indexOf(needle, at + needle.length)) {
      ranges.push([at, at + needle.length]);
    }
    return { path: hit.path, line: hit.line, text, offset: 1, ranges };
  });
  return { lines, limitHit: false };
}

export async function terminalRun(command: string, cwd: string): Promise<TerminalOutput> {
  if (!isTauri()) {
    return {
      stdout: `Browser preview cannot run commands — launch the desktop app.
$ ${command}`,
      stderr: '',
      code: 0,
      cwd,
    };
  }
  return invoke('terminal_run', { command, cwd });
}

// --- Real PTY terminal (VS Code-style, ConPTY-backed) ---

/** A shell the integrated terminal can be spawned with. */
export interface ShellProfile {
  id: string;
  name: string;
  exe: string;
  args: string[];
}

export interface PtySessionInfo {
  id: number;
  label: string;
  shellName: string;
}

/** `pty-output` event payload — one decoded chunk of terminal output. */
export interface PtyChunkEvent {
  id: number;
  data: string;
}

/** `pty-exit` event payload — the session's shell process ended. */
export interface PtyExitEvent {
  id: number;
  code: number | null;
  output?: string;
}

export async function ptyListShells(): Promise<ShellProfile[]> {
  if (!isTauri()) return [];
  return invoke('pty_list_shells');
}

export async function ptyCreate(shellId: string | null, cwd: string, startupCommand?: string): Promise<PtySessionInfo> {
  if (!isTauri()) throw new Error('The integrated terminal needs the desktop app.');
  return invoke('pty_create', { shellId, cwd, ...(startupCommand ? { startupCommand } : {}) });
}

export async function ptyCreateSsh(host: string, username: string | null, port: number | null, browseFolders: boolean): Promise<PtySessionInfo> {
  return invoke('pty_create_ssh', { host, username, port, browseFolders });
}

export async function ptyStartSshWorkspace(id: number, path: string): Promise<PtySessionInfo> {
  return invoke('pty_start_ssh_workspace', { id, path });
}

export async function cancelSshWorkspaceStart(id: number): Promise<void> {
  return invoke('cancel_ssh_workspace_start', { id });
}

export async function ptyWrite(id: number, data: string): Promise<void> {
  if (!isTauri()) return;
  return invoke('pty_write', { id, data });
}

export async function ptyResize(id: number, cols: number, rows: number): Promise<void> {
  if (!isTauri()) return;
  return invoke('pty_resize', { id, cols, rows });
}

export async function ptyKill(id: number): Promise<void> {
  if (!isTauri()) return;
  return invoke('pty_kill', { id });
}

/** Output of one agent `run_command` — captured PTY transcript, plain text. */
export interface AgentShellOutput {
  output: string;
  code: number;
  timedOut: boolean;
}

/** Run one command through a private Pigry Bash session (agent terminal tool). */
export async function agentShellRun(command: string, timeoutSecs?: number, onOutput?: (text: string) => void): Promise<AgentShellOutput> {
  if (!isTauri()) {
    return {
      output: `Browser preview cannot run commands — launch the desktop app.\n$ ${command}`,
      code: 0,
      timedOut: false,
    };
  }
  return invoke('agent_shell_run', { command, timeoutSecs, onOutput: new Channel<string>(onOutput) });
}

export async function readBinaryFile(
  path: string,
): Promise<{ data: string; mime: string; size: number }> {
  return invoke('read_binary_file', { path });
}

export async function openPathExternal(path: string): Promise<void> {
  return invoke('open_path_external', { path });
}

export async function readWorktreeFile(path: string): Promise<WorktreeFileContent> {
  if (!isTauri()) return demoFileContent;
  return invoke('read_worktree_file', { path });
}

export async function writeWorktreeFile(path: string, content: string): Promise<void> {
  if (!isTauri()) return;
  await invoke('write_worktree_file', { path, content });
  if (path.startsWith('.pigry/') && !path.startsWith('.pigry/chat/')) {
    window.dispatchEvent(new Event('pigry:project-files-changed'));
  }
}

/** Writes an image/video (base64) — the backend only accepts paths under .pigry/. */
export async function writeWorktreeBinary(path: string, dataBase64: string): Promise<void> {
  if (!isTauri()) return;
  return invoke('write_worktree_binary', { path, data: dataBase64 });
}

/** Largest file the chunked audio reader and writer accept (matches the backend limit). */
export const MAX_AUDIO_FILE_BYTES = 500_000_000;
/** Largest PDF the backend saves. */
export const MAX_PDF_FILE_BYTES = 200_000_000;
const CHUNK_RAW = 6 * 1024 * 1024;

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
}

/** Writes a PDF (up to 200 MB) anywhere in the worktree, in 6 MB pieces. The pieces go to a file beside the target and
 * replace it in one step at the end, so a save that fails halfway leaves the original as it was. */
export async function writeWorktreePdf(path: string, bytes: Uint8Array, onProgress?: (fraction: number) => void): Promise<void> {
  if (!isTauri()) return;
  if (bytes.length > MAX_PDF_FILE_BYTES) throw new Error(`file too large (over ${MAX_PDF_FILE_BYTES / 1_000_000} MB)`);
  const target = path.trim();
  const partial = `${target.replace(/\.pdf$/i, '')}.pigry-save.pdf`;
  try {
    let offset = 0;
    do {
      const end = Math.min(bytes.length, offset + CHUNK_RAW);
      await invoke('write_worktree_binary_chunk', { path: partial, data: bytesToBase64(bytes.subarray(offset, end)), append: offset > 0 });
      offset = end;
      onProgress?.(bytes.length ? offset / bytes.length : 1);
    } while (offset < bytes.length);
    await invoke('finish_worktree_pdf', { partial, path: target });
  } catch (error) {
    await deleteWorktreeFile(partial).catch(() => undefined);
    throw error;
  }
}

/** Writes a large binary (up to 500 MB for audio under .pigry/audio/) in 6 MB pieces so no single call carries the whole file. */
export async function writeWorktreeBinaryChunked(path: string, bytes: Uint8Array, onProgress?: (fraction: number) => void): Promise<void> {
  if (!isTauri()) return;
  if (bytes.length > MAX_AUDIO_FILE_BYTES) throw new Error(`file too large (over ${MAX_AUDIO_FILE_BYTES / 1_000_000} MB)`);
  let offset = 0;
  do {
    const end = Math.min(bytes.length, offset + CHUNK_RAW);
    await invoke('write_worktree_binary_chunk', { path, data: bytesToBase64(bytes.subarray(offset, end)), append: offset > 0 });
    offset = end;
    onProgress?.(bytes.length ? offset / bytes.length : 1);
  } while (offset < bytes.length);
}

/** Reads a large binary file (up to 500 MB) in 6 MB pieces into one Uint8Array. */
export async function readBinaryChunked(path: string, onProgress?: (fraction: number) => void): Promise<Uint8Array> {
  const first = await invoke<{ data: string; size: number }>('read_binary_chunk', { path, offset: 0, length: CHUNK_RAW });
  const out = new Uint8Array(first.size);
  let offset = 0;
  let piece = first;
  for (;;) {
    const bin = atob(piece.data);
    for (let i = 0; i < bin.length; i++) out[offset + i] = bin.charCodeAt(i);
    offset += bin.length;
    onProgress?.(out.length ? offset / out.length : 1);
    if (offset >= out.length || bin.length === 0) break;
    piece = await invoke<{ data: string; size: number }>('read_binary_chunk', { path, offset, length: CHUNK_RAW });
  }
  return out;
}

export async function deleteWorktreeFile(path: string): Promise<void> {  if (!isTauri()) return;
  return invoke('delete_worktree_file', { path });
}

export async function renameWorktreeFile(oldPath: string, newPath: string): Promise<void> {
  if (!isTauri()) return;
  return invoke('rename_worktree_file', { oldPath, newPath });
}

export async function deleteWorktreeFolder(path: string): Promise<void> {
  if (!isTauri()) return;
  return invoke('delete_worktree_folder', { path });
}

/** Copies a file or folder inside the repository (never overwrites). */
export async function copyWorktreePath(oldPath: string, newPath: string): Promise<void> {
  if (!isTauri()) return;
  return invoke('copy_worktree_path', { oldPath, newPath });
}

/** Shows a file or folder in the operating system's file manager; '' is the repository folder. */
export async function revealWorktreePath(path: string): Promise<void> {
  if (!isTauri()) throw new Error('Showing a file in the file manager needs the desktop app.');
  return invoke('reveal_worktree_path', { path });
}

export async function renameWorktreeFolder(oldPath: string, newPath: string): Promise<void> {
  if (!isTauri()) return;
  return invoke('rename_worktree_folder', { oldPath, newPath });
}

export async function getFileHistory(
  path: string,
  refName?: string | null,
): Promise<FileCommitEntry[]> {
  if (!isTauri()) return [];
  return invoke('get_file_history', { path, refName: refName ?? null });
}

export async function readFileAtCommit(
  path: string,
  oid: string,
): Promise<WorktreeFileContent> {
  if (!isTauri()) return demoFileContent;
  return invoke('read_file_at_commit', { path, oid });
}

export interface RestoredFile {
  /** Path the content came from in the commit (the old name after a rename). */
  sourcePath: string;
  shortOid: string;
  binary: boolean;
}

/** Writes `path` in the working tree with its content at `oid` (an unstaged
 * change, like `git restore --source=<oid> -- <path>`). */
export async function restoreFileFromCommit(
  path: string,
  oid: string,
  sourcePath?: string | null,
): Promise<RestoredFile> {
  if (!isTauri()) throw new Error('Restoring a file needs the desktop app.');
  return invoke('restore_file_from_commit', { path, oid, sourcePath: sourcePath ?? null });
}

export type NetResultLike = NetResult;

export async function gitFetch(): Promise<NetResult> {
  return invoke('git_fetch');
}

export async function gitPull(): Promise<NetResult> {
  return invoke('git_pull');
}

export async function gitPush(): Promise<NetResult> {
  return invoke('git_push');
}

export async function getCommitDetail(oid: string): Promise<CommitDetail> {
  if (!isTauri()) return demoCommitDetail(oid);
  return invoke('get_commit_detail', { oid });
}

export async function getCommitFileDiff(
  oid: string,
  path: string,
  previousPath?: string,
): Promise<FileDiffContent> {
  if (!isTauri()) {
    // Design fixture: the keyboard.ts shortcut refactor from the Figma file.
    const filler = [
      '',
      'const isMac = () => navigator.platform.toLowerCase().includes("mac");',
      '',
      'function matchesShortcut(event: KeyboardEvent, shortcut: string) {',
      '  const parts = shortcut.split("+");',
      '  const key = parts[parts.length - 1].toLowerCase();',
      '  const wantsMeta = parts.includes("Mod");',
      '  const modifier = isMac() ? event.metaKey : event.ctrlKey;',
      '  return key === event.key.toLowerCase() && modifier === wantsMeta;',
      '}',
      '',
      'export function shortcutLabel(shortcut: string) {',
      '  return isMac() ? shortcut.replace("Mod", "⌘") : shortcut.replace("Mod", "Ctrl");',
      '}',
      '',
    ];
    const original = [
      'export function isCommandShortcut(event: KeyboardEvent) {',
      '  return event.ctrlKey && event.key === "k";',
      '}',
      ...filler,
      'export function registerShortcuts(commands: Command[]) {',
      '  const handleKeyDown = (event: KeyboardEvent) => {',
      '    if (event.target instanceof HTMLInputElement) return;',
      '    const command = commands.find(({ shortcut }) =>',
      '      matchesShortcut(event, shortcut)',
      '    );',
      '    if (!command) return;',
      '    command.execute();',
      '  };',
      '}',
    ].join('\n');
    const modified = [
      'export function isCommandShortcut(event: KeyboardEvent) {',
      '  const modifier = isMac() ? event.metaKey : event.ctrlKey;',
      '  return modifier && event.key.toLowerCase() === "k";',
      '}',
      ...filler,
      'export function registerShortcuts(commands: Command[]) {',
      '  const handleKeyDown = (event: KeyboardEvent) => {',
      '    const target = event.target as HTMLElement;',
      '    const isEditing = target.matches("input, textarea")',
      '      || target.isContentEditable;',
      '    if (isEditing && !isCommandShortcut(event)) return;',
      '    const command = commands.find(({ shortcut }) =>',
      '      matchesShortcut(event, shortcut)',
      '    );',
      '    if (!command) return;',
      '    event.preventDefault();',
      '    command.execute();',
      '  };',
      '}',
    ].join('\n');
    return {
      original,
      modified,
      binary: false,
      tooLarge: false,
      language: 'typescript',
    };
  }
  return invoke('get_commit_file_diff', { oid, path, previousPath });
}

export async function createBranch(
  name: string,
  checkout: boolean,
  fromRef?: string,
): Promise<AppStatePayload> {
  if (!isTauri()) return demoAppState; // browser preview — pretend it worked
  return invoke('create_branch', { name, checkout, fromRef: fromRef ?? null });
}

export async function checkoutBranch(name: string): Promise<AppStatePayload> {
  if (!isTauri()) return demoAppState;
  return invoke('checkout_branch', { name });
}

export async function deleteBranch(name: string): Promise<AppStatePayload> {
  return invoke('delete_branch', { name });
}

export async function renameBranch(oldName: string, newName: string): Promise<AppStatePayload> {
  if (!isTauri()) return demoAppState;
  return invoke('rename_branch', { oldName, newName });
}

/** A branch or tag the status-bar picker can check out. */
export interface CheckoutRefInfo {
  kind: 'local' | 'remote' | 'tag';
  /** "main", "origin/feature/x", "v1.2.0". */
  name: string;
  remote: string | null;
  /** Remote branch name without the remote ("feature/x"). */
  branch: string | null;
  shortOid: string;
  subject: string;
  timeSeconds: number;
  isHead: boolean;
}

/** Every local branch, remote branch and tag, newest commit first. */
export async function listCheckoutRefs(): Promise<CheckoutRefInfo[]> {
  return invoke('list_checkout_refs');
}

/** Checks out a tag as a detached HEAD. */
export async function checkoutTag(name: string): Promise<AppStatePayload> {
  return invoke('checkout_tag', { name });
}

export async function checkoutRemoteBranch(remote: string, name: string): Promise<AppStatePayload> {
  if (!isTauri()) return demoAppState;
  return invoke('checkout_remote_branch', { remote, name });
}

export async function deleteRemoteBranch(remote: string, name: string): Promise<AppStatePayload> {
  if (!isTauri()) return demoAppState;
  return invoke('delete_remote_branch', { remote, name });
}

export async function createTag(name: string): Promise<AppStatePayload> {
  return invoke('create_tag', { name });
}

export async function deleteTag(name: string): Promise<AppStatePayload> {
  return invoke('delete_tag', { name });
}

export async function stashApply(index: number): Promise<AppStatePayload> {
  return invoke("stash_apply", { index });
}

export async function stashPop(index: number): Promise<AppStatePayload> {
  return invoke("stash_pop", { index });
}

export async function stashDrop(index: number): Promise<AppStatePayload> {
  return invoke("stash_drop", { index });
}

export interface StashPreviewFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface StashPreview {
  index: number;
  oid: string;
  /** The base commit the stash applies onto (compare base). */
  parentOid: string | null;
  message: string;
  files: StashPreviewFile[];
}

export async function stashPreview(index: number): Promise<StashPreview> {
  return invoke('stash_preview', { index });
}

/** ---- Web tools for the agent loop ---- */

export interface WebHit {
  title: string;
  url: string;
  snippet: string;
}

export interface WebSearchResult {
  query: string;
  hits: WebHit[];
}

export async function webSearch(query: string): Promise<WebSearchResult> {
  return invoke('web_search', { query });
}

/** ---- RESTful API menu: HTTP requests sent from the backend (no CORS), cancellable by id ---- */
export interface HttpSendRequest {
  id: string; method: string; url: string; headers: Array<{ key: string; value: string }>;
  body?: string; bodyBase64?: string; timeoutMs?: number; followRedirects?: boolean; verifyTls?: boolean;
}
export interface HttpSendResponse {
  status: number; statusText: string; httpVersion: string; headers: Array<{ key: string; value: string }>;
  body: string; encoding: 'utf8' | 'base64'; timeMs: number;
  timings: { dnsMs: number; connectMs: number; tlsMs: number; firstByteMs: number; totalMs: number };
  bodySize: number; headersSize: number; url: string; redirects: number; truncated: boolean;
}
export async function httpSend(request: HttpSendRequest): Promise<HttpSendResponse> {
  return invoke('http_send', { request });
}
export async function httpCancel(id: string): Promise<boolean> {
  return invoke('http_cancel', { id });
}
export async function yamlToJson(text: string): Promise<unknown> {
  return invoke('api_yaml_to_json', { text });
}

export interface BrowserPage {
  url: string;
  title: string;
  text: string;
}

export async function browserPage(url: string, waitMs?: number): Promise<BrowserPage> {
  return invoke('browser_page', { url, waitMs: waitMs ?? null });
}

export type DevtoolsAction =
  | 'open' | 'eval' | 'console' | 'screenshot' | 'dom' | 'network' | 'close'
  | 'network_export' | 'record_start' | 'record_stop' | 'viewport' | 'color_scheme' | 'init_script'
  | 'input' | 'cookies' | 'set_cookie' | 'clear_cookies' | 'headers' | 'websecurity' | 'browser';

/** A browser installed on this machine that the E2E runner can drive: `family` "chromium", "firefox" or "webkit";
 * `engine` "cdp" (Chromium browsers), "bidi" (Firefox over WebDriver BiDi) or "playwright" (Playwright's own builds). */
export interface InstalledBrowser {
  id: string;
  name: string;
  family: string;
  channel: string;
  displayName: string;
  version: string;
  path: string;
  engine?: 'cdp' | 'bidi' | 'playwright';
}

export async function listInstalledBrowsers(): Promise<InstalledBrowser[]> {
  return invoke('e2e_browsers');
}

export async function openInBrowser(url: string): Promise<string> {
  return invoke('browser', { url });
}

export async function readPdfText(path: string, limit?: number): Promise<string> {
  return invoke('read_pdf_text', { path, limit: limit ?? null });
}

export async function browserDevtools(
  action: DevtoolsAction,
  opts?: { url?: string; js?: string; waitMs?: number },
): Promise<string> {
  return invoke('browser_devtools', {
    action,
    url: opts?.url ?? null,
    js: opts?.js ?? null,
    waitMs: opts?.waitMs ?? null,
  });
}

export async function getFileHunks(
  path: string,
  staged: boolean,
): Promise<HunkInfo[]> {
  return invoke("get_file_hunks", { path, staged });
}

export async function stageHunk(path: string, hunkIndex: number): Promise<AppStatePayload> {
  return invoke('stage_hunk', { path, hunkIndex });
}

export async function unstageHunk(
  path: string,
  hunkIndex: number,
): Promise<AppStatePayload> {
  return invoke('unstage_hunk', { path, hunkIndex });
}

export async function discardHunk(
  path: string,
  hunkIndex: number,
): Promise<AppStatePayload> {
  return invoke('discard_hunk', { path, hunkIndex });
}

export async function getFileBlame(
  path: string,
  refName?: string | null,
): Promise<BlameLine[]> {
  if (!isTauri()) return [];
  return invoke('get_file_blame', { path, refName: refName ?? null });
}

export async function getLineChanges(path: string): Promise<LineChange[]> {
  return invoke('get_line_changes', { path });
}

export async function revertCommit(oid: string): Promise<AppStatePayload> {
  return invoke('revert_commit', { oid });
}

export async function revertAbort(): Promise<AppStatePayload> {
  return invoke('revert_abort');
}

export async function cherryPick(oid: string): Promise<AppStatePayload> {
  return invoke('cherry_pick', { oid });
}

export async function cherryPickAbort(): Promise<AppStatePayload> {
  return invoke('cherry_pick_abort');
}

export async function duplicateCommit(
  sourceBranch: string,
  destinationBranch: string,
  oid: string,
): Promise<AppStatePayload> {
  return invoke('duplicate_commit', { sourceBranch, destinationBranch, oid });
}

export async function getDuplicateCommitCandidates(
  sourceBranch: string,
  destinationBranch: string,
): Promise<string[]> {
  return invoke('duplicate_commit_candidates', { sourceBranch, destinationBranch });
}

/** One file a duplicated commit conflicts on. Ours is the destination branch, theirs is the commit,
 * base is the commit's parent. `merged` has diff3-style conflict markers; it is null when a side
 * deleted the file or a version is binary. */
export interface DuplicateConflictFile {
  path: string;
  base: string | null;
  ours: string | null;
  theirs: string | null;
  merged: string | null;
  binary: boolean;
}

export interface DuplicateConflicts {
  /** The destination tip the conflicts were computed against. */
  destinationOid: string;
  commitOid: string;
  commitSummary: string;
  /** Empty when the commit applies cleanly. */
  files: DuplicateConflictFile[];
}

/** How one conflicted file is resolved: either a whole version (`side`; a version that does not exist
 * deletes the file) or the new text (`content`; null deletes the file). */
export interface ConflictFileResolution {
  path: string;
  content?: string | null;
  side?: 'ours' | 'theirs';
}

export type DuplicateResolution = ConflictFileResolution;

/** Replays the commit in memory and lists its conflicts with the destination. Writes nothing. */
export async function getDuplicateCommitConflicts(
  sourceBranch: string,
  destinationBranch: string,
  oid: string,
): Promise<DuplicateConflicts> {
  return invoke('duplicate_commit_conflicts', { sourceBranch, destinationBranch, oid });
}

/** Commits the duplicate with every conflicted file resolved. Fails without changing anything when
 * the destination moved past `destinationOid`. */
export async function duplicateCommitResolved(
  sourceBranch: string,
  destinationBranch: string,
  oid: string,
  destinationOid: string,
  resolutions: DuplicateResolution[],
): Promise<AppStatePayload> {
  return invoke('duplicate_commit_resolved', { sourceBranch, destinationBranch, oid, destinationOid, resolutions });
}

/** A pull request's conflicts: the base merged into the compare branch in memory. "Ours" is the
 * compare branch, "theirs" the base. Empty `files` = it merges cleanly. */
export interface PrMergeConflicts {
  baseOid: string;
  compareOid: string;
  files: DuplicateConflictFile[];
}

/** Merges `baseRef` into the local `compareBranch` in memory and lists the conflicted files. Writes nothing. */
export async function prMergeConflicts(baseRef: string, compareBranch: string): Promise<PrMergeConflicts> {
  return invoke('pr_merge_conflicts', { baseRef, compareBranch });
}

/** Commits the merge of the base into the compare branch with every conflicted file resolved. Fails without
 * changing anything when either branch moved past the oids the conflicts were computed against. */
export async function prMergeResolved(
  baseRef: string,
  compareBranch: string,
  baseOid: string,
  compareOid: string,
  resolutions: ConflictFileResolution[],
): Promise<AppStatePayload> {
  return invoke('pr_merge_resolved', { baseRef, compareBranch, baseOid, compareOid, resolutions });
}

export async function mergeBranch(
  branch: string,
  strategy?: string,
  review?: { targetRef: string; targetOid: string; sourceOid: string },
): Promise<AppStatePayload> {
  return invoke('merge_branch', { branch, strategy: strategy ?? null, review: review ?? null });
}

export async function mergeAbort(): Promise<AppStatePayload> {
  return invoke('merge_abort');
}

export interface MergeStatusInfo {
  inProgress: boolean;
  squash?: boolean;
  conflicted: string[];
}

export interface MergePreviewCommitFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface BranchComparison {
  baseOid: string;
  compareOid: string;
  baseOnly: number;
  compareOnly: number;
  files: MergePreviewCommitFile[];
}

export async function compareBranches(baseRef: string, compareRef: string): Promise<BranchComparison> {
  return invoke('compare_branches', { baseRef, compareRef });
}

/** Commits, per-file patches from the merge base and the PR template for an AI-written pull request description. */
export async function prDraftContext(baseRef: string, compareRef: string): Promise<PrDraftContext> {
  return invoke('pr_draft_context', { baseRef, compareRef });
}

export interface MergePreviewFileCommit {
  shortOid: string;
  summary: string;
}

export interface MergePreviewCommit {
  oid: string;
  shortOid: string;
  summary: string;
  body: string;
  authorName: string;
  authorEmail?: string;
  timeSeconds: number;
  /** First parent (null for root commits) — the compare base. */
  parentOid: string | null;
  files: MergePreviewCommitFile[];
}

export interface MergePreviewFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
  commits: MergePreviewFileCommit[];
}

export interface MergeFileVersions {
  ours: string | null;
  incoming: string | null;
  workdir: string | null;
}

export async function mergeFileVersions(
  path: string,
  branch: string,
): Promise<MergeFileVersions> {
  return invoke('merge_file_versions', { path, branch });
}

export interface MergePreview {
  baseOid: string;
  targetOid: string;
  sourceOid: string;
  upToDate: boolean;
  commits: MergePreviewCommit[];
  files: MergePreviewFile[];
}

export async function mergePreview(branch: string): Promise<MergePreview> {
  return invoke('merge_preview', { branch });
}

export interface PushPreviewCommitFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface PushPreviewCommit {
  oid: string;
  shortOid: string;
  summary: string;
  body: string;
  authorName: string;
  authorEmail?: string;
  timeSeconds: number;
  /** First parent (null for root commits) — the compare base. */
  parentOid: string | null;
  files: PushPreviewCommitFile[];
}

export interface PushPreview {
  branch: string;
  /** Upstream ref like "origin/main" (null when the branch has none yet). */
  upstream: string | null;
  ahead: number;
  commits: PushPreviewCommit[];
}

/** What an undo, drop or redo of unpushed commits moved. */
export interface UnpushedChange {
  /** HEAD before the action — what Redo restores. */
  oldHead: string;
  /** HEAD after the action — what Redo expects to find. */
  newHead: string;
  count: number;
}

export interface UnpushedOutcome {
  change: UnpushedChange;
  state: AppStatePayload;
}

/** Soft-resets to before `oid` (all unpushed commits when `oid` is null);
 * the undone changes stay staged in Working changes. */
export async function undoUnpushedCommits(headOid: string, oid: string | null): Promise<UnpushedOutcome> {
  return invoke('undo_unpushed_commits', { headOid, oid });
}

/** Removes one unpushed commit and its changes, keeping the later commits. */
export async function dropUnpushedCommit(headOid: string, oid: string): Promise<UnpushedOutcome> {
  return invoke('drop_unpushed_commit', { headOid, oid });
}

/** Restores the branch tip an undo or drop moved away from. */
export async function redoUnpushedChange(headOid: string, restore: string): Promise<UnpushedOutcome> {
  return invoke('redo_unpushed_change', { headOid, restore });
}

export async function pushPreview(): Promise<PushPreview> {
  if (!isTauri()) {
    throw new Error('Open the Pigry desktop app to preview and push commits from a local repository.');
  }
  return invoke('push_preview');
}

export async function pullPreview(): Promise<PushPreviewCommit[]> {
  if (!isTauri()) return [];
  return invoke('pull_preview');
}

export interface ConflictStateInfo {
  /** 'merge' | 'rebase' | 'cherry-pick' | 'revert', or null (conflicts from a stash, a --no-commit pick…). */
  operation: 'merge' | 'rebase' | 'cherry-pick' | 'revert' | null;
  branch: string | null;
  currentLabel: string;
  incomingLabel: string;
  incomingCommit: string | null;
  conflicted: string[];
  step: [number, number] | null;
}

export interface ConflictVersionsInfo {
  base: string | null;
  current: string | null;
  incoming: string | null;
  binary: boolean;
}

export async function conflictState(): Promise<ConflictStateInfo> {
  return invoke('conflict_state');
}

export async function conflictVersions(path: string): Promise<ConflictVersionsInfo> {
  return invoke('conflict_versions', { path });
}

/** Resolves one conflicted working-tree file and stages it (see ConflictFileResolution). */
export async function conflictResolveFile(resolution: ConflictFileResolution): Promise<void> {
  return invoke('conflict_resolve_file', {
    path: resolution.path,
    side: resolution.side ?? null,
    content: resolution.side ? null : resolution.content ?? null,
  });
}

export async function conflictContinue(): Promise<AppStatePayload> {
  return invoke('conflict_continue');
}

export async function conflictAbort(): Promise<AppStatePayload> {
  return invoke('conflict_abort');
}

export async function mergeStatus(): Promise<MergeStatusInfo> {
  return invoke('merge_status');
}

export async function cloneRepo(url: string, target: string): Promise<AppStatePayload> {
  return invoke('clone_repo', { url, target });
}

export async function rebaseOnto(base: string): Promise<AppStatePayload> {
  return invoke('rebase_onto', { base });
}

export async function getRepoStats(): Promise<RepoStats> {
  if (!isTauri()) return demoStats;
  return invoke('get_repo_stats');
}

export async function verifyCommitSig(oid: string): Promise<string> {
  return invoke('verify_commit_sig', { oid });
}

export async function getUserInfo(): Promise<GitUserInfo> {
  return invoke('get_user_info');
}

export async function setUserInfo(name: string, email: string): Promise<AppStatePayload> {
  return invoke('set_user_info', { name, email });
}

export async function listRemotes(): Promise<RemoteEntry[]> {
  return invoke('list_remotes');
}

export async function addRemote(name: string, url: string): Promise<AppStatePayload> {
  return invoke('add_remote', { name, url });
}

export async function removeRemote(name: string): Promise<AppStatePayload> {
  return invoke('remove_remote', { name });
}

export async function setRemoteUrl(name: string, url: string): Promise<AppStatePayload> {
  return invoke('set_remote_url', { name, url });
}

export async function interactiveRebase(
  base: string,
  steps: RebaseStep[],
): Promise<AppStatePayload> {
  return invoke('interactive_rebase', { base, steps });
}

export async function abortRebase(): Promise<AppStatePayload> {
  return invoke('abort_rebase');
}

export async function stageLines(
  path: string,
  side: 'staged' | 'unstaged',
  selectedOld: number[],
  selectedNew: number[],
): Promise<AppStatePayload> {
  return invoke('stage_lines', { path, side, selectedOld, selectedNew });
}

export async function composeCommitMessage(): Promise<ComposedCommitMessage> {
  return invoke('compose_commit_message');
}

/** Unified diff of the staged changes, truncated — AI commit-message input. */
export async function getStagedDiffPreview(maxChars = 16_000): Promise<string> {
  if (!isTauri()) throw new Error('staged diff requires the desktop app');
  return invoke<string>('staged_diff_preview', { maxChars });
}

export interface GitCliStatus {
  found: boolean;
  version: string;
}

/** External git CLI presence — the app shells out to the user's own git. */
export async function gitCliStatus(): Promise<GitCliStatus> {
  if (!isTauri()) return { found: true, version: 'browser-preview' };
  return invoke<GitCliStatus>('git_cli_status');
}

// ---- Insights ----

/** Git-history analytics for the Insights screen (local, offline). */
export async function getInsights(days = 28): Promise<InsightsData> {
  if (!isTauri()) {
    // Browser preview has no git bridge — an empty payload shows the
    // screen's real empty state instead of fixture numbers.
    return {
      headBranch: '',
      nowSeconds: Date.now() / 1000,
      periodDays: days,
      commits: 0,
      prevCommits: 0,
      contributors: 0,
      prevContributors: 0,
      additions: 0,
      deletions: 0,
      weekly: [],
      prevWeekly: [],
      days: [],
      people: [],
      recent: [],
      lineCommitsScanned: 0,
      lineCommitsTotal: 0,
    };
  }
  return invoke('get_insights', { days });
}

/** PR/issue delivery metrics via gh; throws when gh is unavailable. */
export async function ghDeliveryStats(days = 28): Promise<GhDeliveryStats> {
  if (!isTauri()) throw new Error('gh not available in browser preview');
  return invoke('gh_delivery_stats', { days });
}

/** Repository traffic (views/clones, 14 days); needs a GitHub remote + push access. */
export async function ghTraffic(): Promise<GhTraffic> {
  if (!isTauri()) throw new Error('gh not available in browser preview');
  return invoke('gh_traffic');
}

/** ---- Vector-backed memory: text in .pigry/memory.json (committed), vectors in the SQLite index .pigry/cache/memory.db (local) ---- */

export interface MemoryEntry {
  id: string;
  text: string;
  /** Not sent any more: the vectors stay in the backend's SQLite index. */
  vector?: number[];
  createdAt: number;
}

export interface MemoryHit {
  id: string;
  text: string;
  score: number;
  createdAt: number;
}

export async function memoryList(team?: string, agent?: string): Promise<MemoryEntry[]> {
  return invoke('memory_list', { scope: memoryScope(team, agent) ?? null });
}

export async function memoryAdd(
  text: string,
  team?: string,
  agent?: string,
): Promise<MemoryEntry> {
  return invoke('memory_add', { scope: memoryScope(team, agent) ?? null, text });
}

export async function memoryRemove(id: string, team?: string, agent?: string): Promise<void> {
  return invoke('memory_remove', { scope: memoryScope(team, agent) ?? null, id });
}

export async function memorySearch(
  query: string,
  limit = 5,
  team?: string,
  agent?: string,
): Promise<MemoryHit[]> {
  return invoke('memory_search', { scope: memoryScope(team, agent) ?? null, query, limit });
}

/** Debug-only startup probe; the backend writes only inside an isolated test config. */
export async function reportValidationReady(): Promise<void> {
  if (import.meta.env.DEV && isTauri()) await invoke('validation_ready');
}
