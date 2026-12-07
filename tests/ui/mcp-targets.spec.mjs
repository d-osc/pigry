import { expect, test } from '@playwright/test';
import { installBackend, launchFromNewTab, openFixture } from './backend.mjs';

/** The MCP tab of the AI chat dock. The list starts with Claude Code and Codex as servers of their
 * own; its servers are added to those coding agents through their own commands, after a confirmation. */

const filesystem = { id: 'mcp-filesystem', name: 'filesystem', transport: 'stdio', command: 'npx', args: '-y @modelcontextprotocol/server-filesystem "C:\\My Files"', url: '', env: 'API_TOKEN=a&b', enabled: true };
const docs = { id: 'mcp-docs', name: 'docs', transport: 'http', command: '', args: '', url: 'https://example.com/mcp?x=1&y=2', env: '', enabled: true };
const off = { id: 'mcp-off', name: 'off', transport: 'stdio', command: 'node', args: 'server.js', url: '', env: '', enabled: false };

const dock = (page) => page.getByRole('complementary', { name: 'AI chat' });
const sendButton = (page, agent) => dock(page).locator('.apanel__send').getByRole('button', { name: agent, exact: true });

/** The MCP tab of the AI chat dock beside the Editor, the Editor opened from a new tab. */
async function showMcpTab(page) {
  await launchFromNewTab(page, 'editor');
  if (!(await dock(page).isVisible())) await page.getByRole('button', { name: 'Show AI chat' }).click();
  await dock(page).getByRole('tab', { name: 'MCP', exact: true }).click();
  await expect(dock(page).getByRole('button', { name: 'Add server' })).toBeVisible();
}

/** The Editor with that tab in front. `servers` is a list that has had the servers Pigry starts
 * with; left out, the list never had them. `installed` are the coding agents found on the computer. */
async function openMcpTab(page, servers, installed = ['claude', 'codex']) {
  if (servers) {
    await page.addInitScript((list) => {
      localStorage.setItem('pigry:mcp-servers', JSON.stringify(list));
      localStorage.setItem('pigry:mcp-servers-defaults', '1');
    }, servers);
  }
  await installBackend(page);
  await openFixture(page);
  await page.evaluate((found) => { window.testBackend.mcpClis = found; }, installed);
  if (!(await dock(page).isVisible())) await page.getByRole('button', { name: 'Show AI chat' }).click();
  await dock(page).getByRole('tab', { name: 'MCP', exact: true }).click();
  await expect(dock(page).getByRole('button', { name: 'Add server' })).toBeVisible();
}

/** Every call of a coding agent's command, in order. */
const runs = (page) => page.evaluate(() => window.testBackend.calls.filter(({ cmd }) => cmd === 'mcp_cli_run').map(({ args }) => args));

const serverNames = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('pigry:mcp-servers')).map(({ name, command, args, enabled }) => [name, command, args, enabled]));

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the list starts with Claude Code and Codex as servers of their own', async ({ page }) => {
  await openMcpTab(page, null);
  await expect(dock(page).locator('.apanel__server-detail')).toHaveText(['claude mcp serve', 'codex mcp-server']);
  await expect(dock(page).locator('.apanel__server--off')).toHaveCount(0);
  await expect(dock(page).locator('.apanel__export-toggle')).toHaveText('.mcp.json · 2 enabled');
  expect(await serverNames(page)).toEqual([
    ['claude-code', 'claude', 'mcp serve', true],
    ['codex', 'codex', 'mcp-server', true],
  ]);

  // Ordinary servers: both are in the export.
  await dock(page).locator('.apanel__export-toggle').click();
  expect(JSON.parse(await dock(page).locator('.apanel__config').innerText())).toEqual({
    mcpServers: {
      'claude-code': { command: 'claude', args: ['mcp', 'serve'] },
      codex: { command: 'codex', args: ['mcp-server'] },
    },
  });

  // One that is in the list already is not offered twice…
  await dock(page).getByRole('button', { name: 'Add server' }).click();
  let dialog = page.getByRole('dialog', { name: 'MCP server' });
  await expect(dialog.getByRole('button', { name: 'Claude Code', exact: true })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Codex', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  // …and one removed stays removed, even after a reload: Quick add brings it back when wanted.
  await dock(page).getByRole('button', { name: 'Delete codex' }).click();
  await dock(page).getByRole('button', { name: 'Yes' }).click();
  await expect(dock(page).locator('.apanel__server')).toHaveCount(1);
  await page.reload();
  await showMcpTab(page);
  await expect(dock(page).locator('.apanel__server-detail')).toHaveText(['claude mcp serve']);
  await dock(page).getByRole('button', { name: 'Add server' }).click();
  dialog = page.getByRole('dialog', { name: 'MCP server' });
  await dialog.getByRole('button', { name: 'Codex', exact: true }).click();
  await expect(dialog.getByRole('textbox', { name: 'Command' })).toHaveValue('codex');
  await expect(dialog.getByRole('textbox', { name: 'Arguments' })).toHaveValue('mcp-server');
  await dialog.getByRole('button', { name: 'Add server', exact: true }).click();
  await expect(dock(page).locator('.apanel__server-detail')).toHaveText(['claude mcp serve', 'codex mcp-server']);
});

test('the enabled servers go to Claude Code after a confirmation, each with one call of its command', async ({ page }) => {
  await openMcpTab(page, [filesystem, docs, off]);
  await expect(sendButton(page, 'Claude Code')).toBeEnabled();
  await expect(sendButton(page, 'Codex')).toBeEnabled();

  // Nothing runs before the confirmation, which lists the enabled servers only.
  await sendButton(page, 'Claude Code').click();
  const dialog = page.getByRole('dialog', { name: 'Add to Claude Code' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toHaveCount(2);
  await expect(dialog.getByText('off', { exact: true })).toHaveCount(0);
  await expect(dialog).toContainText('A server that has the same name there is replaced');
  expect(await runs(page)).toEqual([]);

  // A server unticked is left out.
  await dialog.getByRole('checkbox', { name: /docs/ }).uncheck();
  await expect(dialog.getByRole('button', { name: 'Add 1 server' })).toBeEnabled();
  await dialog.getByRole('checkbox', { name: /docs/ }).check();
  await dialog.getByRole('button', { name: 'Add 2 servers' }).click();

  // What the command answered is shown for each server.
  const report = page.getByRole('dialog', { name: 'Added to Claude Code' });
  await expect(report).toContainText('filesystem — added');
  await expect(report).toContainText('docs — added');
  await report.getByRole('button', { name: 'Done' }).click();
  await expect(report).toHaveCount(0);

  // A local command as the entry of a .mcp.json file, an endpoint by URL: both for every project.
  const calls = await runs(page);
  expect(calls.map((call) => call.cli)).toEqual(['claude', 'claude']);
  expect(calls[0].args).toEqual(['mcp', 'add-json', 'filesystem', JSON.stringify({
    type: 'stdio',
    command: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', 'C:\\My Files'],
    env: { API_TOKEN: 'a&b' },
  }), '-s', 'user']);
  expect(calls[1].args).toEqual(['mcp', 'add', '--transport', 'http', 'docs', 'https://example.com/mcp?x=1&y=2', '-s', 'user']);
});

test('Codex takes them the same way: a name that is taken there is removed first, and a refusal is shown', async ({ page }) => {
  await openMcpTab(page, [filesystem, docs]);
  await page.evaluate(() => {
    window.testBackend.mcpAnswers = {
      filesystem: [
        { ok: false, output: 'MCP server filesystem already exists in user config' },
        { ok: true, output: 'Removed MCP server filesystem' },
      ],
      docs: { ok: false, output: 'invalid server name' },
    };
  });
  await sendButton(page, 'Codex').click();
  await page.getByRole('dialog', { name: 'Add to Codex' }).getByRole('button', { name: 'Add 2 servers' }).click();

  const report = page.getByRole('dialog', { name: 'Added to Codex' });
  await expect(report).toContainText('filesystem — replaced the server of that name');
  await expect(report).toContainText('docs — could not be added');
  await expect(report).toContainText('invalid server name');
  // The others went through although one was refused.
  expect(await runs(page)).toHaveLength(4);

  const calls = await runs(page);
  expect(calls.map((call) => call.args.slice(0, 3))).toEqual([
    ['mcp', 'add', 'filesystem'],
    ['mcp', 'remove', 'filesystem'],
    ['mcp', 'add', 'filesystem'],
    ['mcp', 'add', 'docs'],
  ]);
  expect(calls.every((call) => call.cli === 'codex')).toBe(true);
  // The second add is the very call the first one was: the command after --, its environment before.
  expect(calls[2]).toEqual(calls[0]);
  expect(calls[0].args).toEqual(['mcp', 'add', 'filesystem', '--env', 'API_TOKEN=a&b', '--', 'npx', '-y', '@modelcontextprotocol/server-filesystem', 'C:\\My Files']);
  expect(calls[3].args).toEqual(['mcp', 'add', 'docs', '--url', 'https://example.com/mcp?x=1&y=2']);
});

test('adding to a coding agent leaves out that agent itself', async ({ page }) => {
  await openMcpTab(page, null);
  await sendButton(page, 'Claude Code').click();
  const toClaude = page.getByRole('dialog', { name: 'Add to Claude Code' });
  await expect(toClaude.getByRole('checkbox', { name: /^claude-code/ })).not.toBeChecked();
  await expect(toClaude.getByRole('checkbox', { name: /^codex/ })).toBeChecked();
  await expect(toClaude).toContainText('Claude Code itself is not ticked');
  await toClaude.getByRole('button', { name: 'Add 1 server' }).click();
  await page.getByRole('dialog', { name: 'Added to Claude Code' }).getByRole('button', { name: 'Done' }).click();

  // The other way round as well.
  await sendButton(page, 'Codex').click();
  const toCodex = page.getByRole('dialog', { name: 'Add to Codex' });
  await expect(toCodex.getByRole('checkbox', { name: /^codex/ })).not.toBeChecked();
  await expect(toCodex.getByRole('checkbox', { name: /^claude-code/ })).toBeChecked();
  await toCodex.getByRole('button', { name: 'Add 1 server' }).click();
  await page.getByRole('dialog', { name: 'Added to Codex' }).getByRole('button', { name: 'Done' }).click();

  // Each got the other one: Claude Code may ask Codex, Codex may ask Claude Code.
  expect(await runs(page)).toEqual([
    { cli: 'claude', args: ['mcp', 'add-json', 'codex', '{"type":"stdio","command":"codex","args":["mcp-server"]}', '-s', 'user'] },
    { cli: 'codex', args: ['mcp', 'add', 'claude-code', '--', 'claude', 'mcp', 'serve'] },
  ]);
});

test('a coding agent that is not installed is not offered', async ({ page }) => {
  await openMcpTab(page, [filesystem, docs], ['claude']);
  await expect(sendButton(page, 'Claude Code')).toBeEnabled();
  await expect(sendButton(page, 'Codex')).toBeDisabled();
  await expect(sendButton(page, 'Codex')).toHaveAttribute('title', 'Codex is not installed: its codex command was not found');
});

test('with nothing enabled there is nothing to send', async ({ page }) => {
  await openMcpTab(page, [{ ...filesystem, enabled: false }, { ...docs, enabled: false }]);
  for (const agent of ['Claude Code', 'Codex']) {
    await expect(sendButton(page, agent)).toBeDisabled();
    await expect(sendButton(page, agent)).toHaveAttribute('title', 'Enable a server first');
  }
  await sendButton(page, 'Claude Code').click({ force: true });
  await expect(page.getByRole('dialog', { name: 'Add to Claude Code' })).toHaveCount(0);
  expect(await runs(page)).toEqual([]);
});
