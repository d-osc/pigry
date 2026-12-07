/** Pigry's MCP servers and the coding agents Claude Code and Codex.
 * Pure planning: the calls are made elsewhere (mcpCliRun in lib/tauriClient.ts), and nothing here
 * reads or writes the list (lib/mcpServers.ts does).
 *
 * Each agent's `mcp add` writes that agent's own configuration, so a server works there as if it
 * had been added by hand:
 *  - claude mcp add-json <name> <json> --scope user            a local command
 *    claude mcp add --transport http <name> <url> --scope user an endpoint
 *  - codex mcp add <name> [--env KEY=VALUE…] -- <command> [args…]
 *    codex mcp add <name> --url <url>
 * Claude Code refuses a name that exists in that scope already: the old server is removed first,
 * then the add runs again.
 * The other way round, each coding agent is an MCP server of its own (`claude mcp serve`,
 * `codex mcp-server`), and the list starts with both of them. */
import { parseArgs, parseEnv } from './mcpArgs.ts';

export type McpCli = 'claude' | 'codex';

/** The fields of a Pigry MCP server that are sent (McpServer in lib/mcpServers.ts). */
export interface McpServerLike {
  name: string;
  transport: 'stdio' | 'http';
  command: string;
  args: string;
  url: string;
  env: string;
}

export interface McpCliTarget {
  id: McpCli;
  label: string;
  /** The CLI on the PATH. */
  command: string;
  /** Where it keeps its servers. */
  where: string;
}

export const MCP_TARGETS: readonly McpCliTarget[] = [
  {
    id: 'claude',
    label: 'Claude Code',
    command: 'claude',
    where: 'your user configuration, so every project can use them',
  },
  { id: 'codex', label: 'Codex', command: 'codex', where: '~/.codex/config.toml' },
];

/** The command line a server runs, as the list shows it. */
export function mcpCommandLine(server: McpServerLike): string {
  if (server.transport === 'http') return server.url;
  return [server.command, server.args].filter(Boolean).join(' ');
}

/** Why a server cannot be sent to an agent at all; null when it can. */
export function mcpSendProblem(cli: McpCli, server: McpServerLike): string | null {
  const name = server.name.trim();
  if (!name) return 'it has no name';
  // Codex reads the name as a TOML table: [mcp_servers.<name>].
  if (cli === 'codex' && !/^[\w.:@/-]+$/.test(name)) {
    return 'Codex allows only letters, digits and - _ : @ / . in a server name';
  }
  if (server.transport === 'http') return server.url.trim() ? null : 'it has no URL';
  return server.command.trim() ? null : 'it has no command';
}

/** The calls that put a server in an agent's configuration: `add` adds it, and `remove` takes
 * out the server of that name. */
export interface McpAddCalls {
  add: string[];
  remove: string[];
}

export function mcpAddCalls(cli: McpCli, server: McpServerLike): McpAddCalls {
  const name = server.name.trim();
  if (cli === 'claude') {
    const scope = ['-s', 'user'];
    if (server.transport === 'http') {
      return {
        add: ['mcp', 'add', '--transport', 'http', name, server.url.trim(), ...scope],
        remove: ['mcp', 'remove', name, ...scope],
      };
    }
    // The entry of a .mcp.json file, which is what Claude Code stores.
    const entry: Record<string, unknown> = { type: 'stdio', command: server.command.trim() };
    const args = parseArgs(server.args);
    const env = parseEnv(server.env);
    if (args.length > 0) entry.args = args;
    if (Object.keys(env).length > 0) entry.env = env;
    return {
      add: ['mcp', 'add-json', name, JSON.stringify(entry), ...scope],
      remove: ['mcp', 'remove', name, ...scope],
    };
  }
  if (server.transport === 'http') {
    return { add: ['mcp', 'add', name, '--url', server.url.trim()], remove: ['mcp', 'remove', name] };
  }
  const env = Object.entries(parseEnv(server.env)).flatMap(([key, value]) => ['--env', `${key}=${value}`]);
  return {
    add: ['mcp', 'add', name, ...env, '--', server.command.trim(), ...parseArgs(server.args)],
    remove: ['mcp', 'remove', name],
  };
}

/* ---------------------------------------------------------------- sending */

/** What one call of an agent's CLI came back with. */
export interface CliRunResult {
  ok: boolean;
  /** What the CLI printed. */
  output: string;
}

/** Runs arguments with an agent's CLI; a rejected promise means the CLI could not run at all. */
export type CliRunner = (cli: McpCli, args: readonly string[]) => Promise<CliRunResult>;

export interface McpSendResult {
  ok: boolean;
  /** A server of that name was there already, and this one took its place. */
  replaced: boolean;
  /** What the CLI answered. */
  output: string;
}

/** Whether an agent's answer means a server of that name exists there already. */
export const saysAlreadyExists = (output: string): boolean => /already exists/i.test(output);

/** Adds one server to an agent's configuration. A server that cannot be sent is not run at all;
 * an add refused because the name is taken removes that server and adds again. */
export async function sendMcpServer(cli: McpCli, server: McpServerLike, run: CliRunner): Promise<McpSendResult> {
  const problem = mcpSendProblem(cli, server);
  if (problem) return { ok: false, replaced: false, output: `Not sent: ${problem}.` };
  const { add, remove } = mcpAddCalls(cli, server);
  const first = await run(cli, add);
  if (first.ok || !saysAlreadyExists(first.output)) {
    return { ok: first.ok, replaced: false, output: first.output };
  }
  await run(cli, remove);
  const again = await run(cli, add);
  return { ok: again.ok, replaced: again.ok, output: again.output };
}

/* ---------------------------------------------------------------- ready to add */

/** Coding agents that are MCP servers of their own: added to Pigry's list, its agent can ask them. */
export interface McpPreset {
  id: string;
  label: string;
  /** Name the server gets in Pigry's list. */
  name: string;
  command: string;
  args: string;
}

export const MCP_PRESETS: readonly McpPreset[] = [
  { id: 'claude-code', label: 'Claude Code', name: 'claude-code', command: 'claude', args: 'mcp serve' },
  { id: 'codex', label: 'Codex', name: 'codex', command: 'codex', args: 'mcp-server' },
];

/* ---------------------------------------------------------------- the servers the list starts with */

/** A server of Pigry's list, as far as this goes (McpServer in lib/mcpServers.ts). */
export interface McpEntryLike extends McpServerLike {
  id: string;
  enabled: boolean;
}

/** The servers the MCP list starts with: the coding agents as MCP servers of their own, switched on. */
export const DEFAULT_MCP_SERVERS: readonly McpEntryLike[] = MCP_PRESETS.map((preset) => ({
  id: `mcp-default-${preset.id}`,
  name: preset.name,
  transport: 'stdio',
  command: preset.command,
  args: preset.args,
  url: '',
  env: '',
  enabled: true,
}));

/** `stored` with those servers added, for a list that has not had them (`hadDefaults` false). One
 * that is there under that name already is kept as it is. `changed` says whether any was added. */
export function withDefaultMcpServers(
  stored: readonly McpEntryLike[],
  hadDefaults: boolean,
): { list: McpEntryLike[]; changed: boolean } {
  if (hadDefaults) return { list: [...stored], changed: false };
  const names = new Set(stored.map((server) => server.name));
  const missing = DEFAULT_MCP_SERVERS.filter((server) => !names.has(server.name));
  return { list: [...stored, ...missing], changed: missing.length > 0 };
}

const PRESET_OF: Record<McpCli, string> = { claude: 'claude-code', codex: 'codex' };

/** Whether a server is the coding agent itself, run as an MCP server (`claude mcp serve` for Claude Code). */
export function isAgentItself(cli: McpCli, server: McpServerLike): boolean {
  const preset = MCP_PRESETS.find((one) => one.id === PRESET_OF[cli]);
  return (
    !!preset &&
    server.transport === 'stdio' &&
    server.command.trim() === preset.command &&
    server.args.trim() === preset.args
  );
}
