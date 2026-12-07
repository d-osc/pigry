/** MCP (Model Context Protocol) server store — shared by the MCP screen and
 * the Tools screen. Servers live in localStorage under `pigry:mcp-servers`;
 * the list exports to the standard `.mcp.json` shape used by Claude Desktop
 * and other MCP clients. A list that never had them starts with the coding
 * agents as servers of their own (DEFAULT_MCP_SERVERS in lib/mcpTargets.ts).
 */
import { newId } from './aiProviders';
import { parseArgs, parseEnv } from './mcpArgs.ts';
import { DEFAULT_MCP_SERVERS, withDefaultMcpServers } from './mcpTargets.ts';
import { readWorktreeFile, writeWorktreeFile } from './tauriClient';
import { announceChange, onChange } from './storedChange.ts';

export { parseArgs, parseEnv };

export type McpTransport = 'stdio' | 'http';

export interface McpServer {
  id: string;
  name: string;
  transport: McpTransport;
  /** stdio: executable to spawn. */
  command: string;
  /** stdio: whitespace-separated arguments (quotes preserved). */
  args: string;
  /** http: streamable-HTTP / SSE endpoint. */
  url: string;
  /** One VAR=value per line. */
  env: string;
  enabled: boolean;
  /** Id of the installed extension that added this server. */
  extensionId?: string;
}

const LIST_KEY = 'pigry:mcp-servers';
/** Set once the list has been given the servers Pigry starts with. */
const DEFAULTS_KEY = 'pigry:mcp-servers-defaults';

export function loadMcpServers(): McpServer[] {
  try {
    const raw = localStorage.getItem(LIST_KEY);
    const stored = raw ? normalizeMcpServers(JSON.parse(raw)) : [];
    // A list that has not had the servers Pigry starts with gets them, once: removed, they stay removed.
    const defaults = withDefaultMcpServers(stored, localStorage.getItem(DEFAULTS_KEY) === '1');
    if (defaults.changed) {
      localStorage.setItem(DEFAULTS_KEY, '1');
      saveMcpServers(defaults.list);
    }
    return defaults.list;
  } catch {
    // No storage to keep a list in: the servers Pigry starts with, for this session.
    return DEFAULT_MCP_SERVERS.map((server) => ({ ...server }));
  }
}

export function normalizeMcpServers(list: unknown[]): McpServer[] {
  return (list as Partial<McpServer>[])
    .map(migrateServer)
    .filter((server): server is McpServer => server !== null);
}

const MCP_FILE = '.pigry/mcp/mcp.json';

/** Reads the repo-file store (.pigry/mcp/mcp.json); null when absent. */
export async function hydrateMcpServers(): Promise<McpServer[] | null> {
  try {
    const raw = await readWorktreeFile(MCP_FILE);
    return normalizeMcpServers(JSON.parse(raw.content));
  } catch {
    return null;
  }
}

/** Mirrors the store into the repo so MCP servers are versionable. */
export async function mirrorMcpServers(list: McpServer[]): Promise<void> {
  try {
    // MCP servers start programs: the ones an extension installed stay on this computer, never in the repository.
    await writeWorktreeFile(MCP_FILE, JSON.stringify(list.filter((server) => !server.extensionId), null, 2));
  } catch {
    // read-only repo — localStorage remains the source of truth
  }
}

function migrateServer(raw: Partial<McpServer>): McpServer | null {
  const name = String(raw?.name ?? '').trim();
  if (!name) return null;
  return {
    id: String(raw?.id ?? newId('mcp')),
    name,
    transport: raw?.transport === 'http' ? 'http' : 'stdio',
    command: String(raw?.command ?? ''),
    args: String(raw?.args ?? ''),
    url: String(raw?.url ?? ''),
    env: String(raw?.env ?? ''),
    enabled: raw?.enabled !== false,
    extensionId: typeof raw?.extensionId === 'string' && raw.extensionId ? raw.extensionId : undefined,
  };
}

export function saveMcpServers(servers: McpServer[]) {
  try {
    localStorage.setItem(LIST_KEY, JSON.stringify(servers));
    announceChange(LIST_KEY);
  } catch {
    // session-only
  }
}

/** Says the servers were saved — by any panel that shows them. */
export const onMcpServersChanged = (listener: () => void) => onChange(LIST_KEY, listener);

/** Standard `.mcp.json` shape (Claude Desktop / MCP clients). */
export function mcpJsonExport(servers: McpServer[]): string {
  const map: Record<string, Record<string, unknown>> = {};
  for (const server of servers.filter((s) => s.enabled)) {
    if (server.transport === 'http') {
      map[server.name] = { type: 'http', url: server.url };
    } else {
      const entry: Record<string, unknown> = { command: server.command };
      const args = parseArgs(server.args);
      if (args.length > 0) entry.args = args;
      const env = parseEnv(server.env);
      if (Object.keys(env).length > 0) entry.env = env;
      map[server.name] = entry;
    }
  }
  return JSON.stringify({ mcpServers: map }, null, 2);
}

/** Per-server JSON snippet (same shape, single entry). */
export function mcpServerSnippet(server: McpServer): string {
  return mcpJsonExport([server]).replace(/^\{\n\s*"mcpServers":\s*/, '').replace(/\n\}$/, '\n}');
}
