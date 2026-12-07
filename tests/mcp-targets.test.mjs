import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, parseEnv } from '../src/lib/mcpArgs.ts';
import {
  DEFAULT_MCP_SERVERS,
  MCP_PRESETS,
  MCP_TARGETS,
  isAgentItself,
  mcpAddCalls,
  mcpCommandLine,
  mcpSendProblem,
  sendMcpServer,
  withDefaultMcpServers,
} from '../src/lib/mcpTargets.ts';

const stdio = { name: 'filesystem', transport: 'stdio', command: 'npx', args: '-y @modelcontextprotocol/server-filesystem "C:\\My Files" & more', url: '', env: 'API_TOKEN=a&b|c\nMODE=read only\n# a comment\nbroken' };
const http = { name: 'docs', transport: 'http', command: '', args: '', url: 'https://example.com/mcp?x=1&y=2', env: 'IGNORED=1' };

test('the command line and the environment are read as the server form types them', () => {
  assert.deepEqual(parseArgs('a "b c" d'), ['a', 'b c', 'd']);
  assert.deepEqual(parseArgs(''), []);
  assert.deepEqual(parseEnv('A=1\nB=x=y\n\n# skip\nnoequals'), { A: '1', B: 'x=y' });
});

test('each agent is added through its own CLI', () => {
  assert.deepEqual(MCP_TARGETS.map((target) => [target.id, target.command]), [['claude', 'claude'], ['codex', 'codex']]);
});

test('Claude Code takes a local command as the entry of a .mcp.json file, for every project', () => {
  const { add, remove } = mcpAddCalls('claude', stdio);
  assert.deepEqual(add.slice(0, 3), ['mcp', 'add-json', 'filesystem']);
  assert.deepEqual(add.slice(-2), ['-s', 'user']);
  assert.deepEqual(JSON.parse(add[3]), {
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\My Files', '&', 'more'],
    env: { API_TOKEN: 'a&b|c', MODE: 'read only' },
  });
  assert.deepEqual(remove, ['mcp', 'remove', 'filesystem', '-s', 'user']);
});

test('a server without arguments or environment variables stays a short entry', () => {
  const { add } = mcpAddCalls('claude', { ...stdio, args: '', env: '' });
  assert.deepEqual(JSON.parse(add[3]), { type: 'stdio', command: 'npx' });
});

test('Claude Code takes an endpoint with the http transport', () => {
  const { add, remove } = mcpAddCalls('claude', http);
  assert.deepEqual(add, ['mcp', 'add', '--transport', 'http', 'docs', 'https://example.com/mcp?x=1&y=2', '-s', 'user']);
  assert.deepEqual(remove, ['mcp', 'remove', 'docs', '-s', 'user']);
});

test('Codex takes the command after --, with its environment before it', () => {
  const { add, remove } = mcpAddCalls('codex', stdio);
  assert.deepEqual(add, ['mcp', 'add', 'filesystem', '--env', 'API_TOKEN=a&b|c', '--env', 'MODE=read only', '--', 'npx', '-y', '@modelcontextprotocol/server-filesystem', 'C:\\My Files', '&', 'more']);
  assert.deepEqual(remove, ['mcp', 'remove', 'filesystem']);
});

test('Codex takes an endpoint by URL', () => {
  assert.deepEqual(mcpAddCalls('codex', http).add, ['mcp', 'add', 'docs', '--url', 'https://example.com/mcp?x=1&y=2']);
});

test('the command line shown for a server', () => {
  assert.equal(mcpCommandLine(stdio), 'npx -y @modelcontextprotocol/server-filesystem "C:\\My Files" & more');
  assert.equal(mcpCommandLine({ ...stdio, args: '' }), 'npx');
  assert.equal(mcpCommandLine(http), 'https://example.com/mcp?x=1&y=2');
});

test('a server that cannot be sent says why, before anything is run', () => {
  assert.equal(mcpSendProblem('claude', stdio), null);
  assert.equal(mcpSendProblem('claude', http), null);
  assert.match(mcpSendProblem('claude', { ...stdio, name: ' ' }), /no name/);
  assert.match(mcpSendProblem('claude', { ...stdio, command: '' }), /no command/);
  assert.match(mcpSendProblem('claude', { ...http, url: '' }), /no URL/);
  assert.match(mcpSendProblem('codex', { ...stdio, name: 'my files' }), /Codex allows only/);
  assert.equal(mcpSendProblem('codex', { ...stdio, name: 'files:v1@org/tool.set' }), null);
});

/** A CLI that answers in turn with what `answers` holds; every call is kept. */
const fakeCli = (answers = []) => {
  const calls = [];
  const run = async (cli, args) => {
    calls.push([cli, ...args]);
    const next = answers.shift() ?? { ok: true, output: 'Added' };
    if (next.throw) throw next.throw;
    return next;
  };
  return { calls, run };
};

test('a server is added with one call', async () => {
  const cli = fakeCli([{ ok: true, output: 'Added stdio MCP server filesystem to user config' }]);
  assert.deepEqual(await sendMcpServer('claude', stdio, cli.run), { ok: true, replaced: false, output: 'Added stdio MCP server filesystem to user config' });
  assert.deepEqual(cli.calls.map((call) => call.slice(0, 3)), [['claude', 'mcp', 'add-json']]);
});

test('a name that is taken there already: the old server is removed and the add runs again', async () => {
  const cli = fakeCli([
    { ok: false, output: 'MCP server filesystem already exists in user config' },
    { ok: true, output: 'Removed stdio MCP server filesystem from user config' },
    { ok: true, output: 'Added stdio MCP server filesystem to user config' },
  ]);
  assert.deepEqual(await sendMcpServer('claude', stdio, cli.run), { ok: true, replaced: true, output: 'Added stdio MCP server filesystem to user config' });
  assert.deepEqual(cli.calls.map((call) => [call[0], call[1], call[2], call.at(-1)]), [
    ['claude', 'mcp', 'add-json', 'user'],
    ['claude', 'mcp', 'remove', 'user'],
    ['claude', 'mcp', 'add-json', 'user'],
  ]);
  // The second add is the very call the first one was.
  assert.deepEqual(cli.calls[2], cli.calls[0]);
});

test('a refusal for any other reason is passed on as it is, with nothing removed', async () => {
  const cli = fakeCli([{ ok: false, output: 'invalid server name' }]);
  assert.deepEqual(await sendMcpServer('codex', stdio, cli.run), { ok: false, replaced: false, output: 'invalid server name' });
  assert.equal(cli.calls.length, 1);
});

test('when the add fails again after the removal, that is the answer', async () => {
  const cli = fakeCli([
    { ok: false, output: 'MCP server filesystem already exists in user config' },
    { ok: true, output: 'Removed' },
    { ok: false, output: 'Invalid configuration: : Invalid input' },
  ]);
  assert.deepEqual(await sendMcpServer('claude', stdio, cli.run), { ok: false, replaced: false, output: 'Invalid configuration: : Invalid input' });
});

test('a server that cannot be sent is not run at all', async () => {
  const cli = fakeCli();
  assert.deepEqual(await sendMcpServer('codex', { ...http, url: '' }, cli.run), { ok: false, replaced: false, output: 'Not sent: it has no URL.' });
  assert.deepEqual(await sendMcpServer('codex', { ...stdio, name: 'my files' }, cli.run), { ok: false, replaced: false, output: 'Not sent: Codex allows only letters, digits and - _ : @ / . in a server name.' });
  assert.equal(cli.calls.length, 0);
});

test('the coding agents are ready to be added as servers of their own', () => {
  assert.deepEqual(MCP_PRESETS.map((preset) => [preset.name, preset.command, preset.args]), [
    ['claude-code', 'claude', 'mcp serve'],
    ['codex', 'codex', 'mcp-server'],
  ]);
  for (const preset of MCP_PRESETS) {
    const server = { ...preset, transport: 'stdio', url: '', env: '' };
    assert.equal(mcpSendProblem('claude', server), null);
    assert.equal(mcpSendProblem('codex', server), null);
  }
});

const own = (name) => DEFAULT_MCP_SERVERS.find((server) => server.name === name);
const filesystem = { id: 'mcp-1', ...stdio, enabled: true };

test('a list that never had them starts with the coding agents as servers, switched on', () => {
  const fresh = withDefaultMcpServers([], false);
  assert.equal(fresh.changed, true);
  assert.deepEqual(fresh.list, [...DEFAULT_MCP_SERVERS]);
  assert.deepEqual(
    DEFAULT_MCP_SERVERS.map((server) => [server.id, server.name, mcpCommandLine(server), server.enabled]),
    [
      ['mcp-default-claude-code', 'claude-code', 'claude mcp serve', true],
      ['mcp-default-codex', 'codex', 'codex mcp-server', true],
    ],
  );
  // Ordinary servers: they can be sent on to the other agent.
  assert.deepEqual(mcpAddCalls('codex', own('claude-code')).add, ['mcp', 'add', 'claude-code', '--', 'claude', 'mcp', 'serve']);
});

test('a list with servers already keeps them first, and one of them that has the same name as it is', () => {
  const kept = withDefaultMcpServers([filesystem, { ...own('codex'), enabled: false, args: 'mcp-server --other' }], false);
  assert.deepEqual(kept.list.map((server) => server.name), ['filesystem', 'codex', 'claude-code']);
  assert.equal(kept.list[1].args, 'mcp-server --other');
  assert.equal(kept.list[1].enabled, false);
});

test('once the list has had them they are not added again: removed, they stay removed', () => {
  assert.deepEqual(withDefaultMcpServers([filesystem], true), { list: [filesystem], changed: false });
});

test('a coding agent is itself when it is run as an MCP server', () => {
  assert.equal(isAgentItself('claude', own('claude-code')), true);
  assert.equal(isAgentItself('codex', own('codex')), true);
  assert.equal(isAgentItself('claude', own('codex')), false);
  assert.equal(isAgentItself('codex', own('claude-code')), false);
  // Renamed, it still is; another command under the name is not.
  assert.equal(isAgentItself('claude', { ...own('claude-code'), name: 'anthropic' }), true);
  assert.equal(isAgentItself('claude', { ...own('claude-code'), command: 'node' }), false);
  assert.equal(isAgentItself('claude', { ...http, name: 'claude-code' }), false);
});
