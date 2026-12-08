import { expect, test } from '@playwright/test';
import { installBackend, launchFromNewTab } from './backend.mjs';

/** Settings › Copilot — the section AI Provider was, with pages under it in the menu. Provider is the provider
 *  manager; Tools, MCP, Plugins, Agents, Hooks and Instructions are what the AI chat dock shows under the tab of
 *  the same name, and a page and its tab read and write one list. */

const settings = (page) => page.locator('.app-settings');
const menu = (page) => settings(page).locator('.app-settings__menu');
const pages = (page) => menu(page).locator('.app-settings__menu-item--page');
const activePage = (page) => menu(page).locator('.app-settings__menu-item--page.app-settings__menu-item--active');
const pageButton = (page, name) => menu(page).getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { level: 2, name: `Copilot › ${name}` });
const dock = (page) => page.getByRole('complementary', { name: 'AI chat' });
const tab = (page, name) => page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab', { name });

async function openSettings(page) {
  await installBackend(page, { clean: true });
  await page.goto('/');
  await page.locator('.home__app[data-app="settings"]').click();
  await expect(settings(page)).toBeVisible();
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('the menu has Copilot where AI Provider was, and its pages are listed under it', async ({ page }) => {
  await openSettings(page);
  await expect(menu(page).getByRole('button', { name: 'AI Provider' })).toHaveCount(0);
  const copilot = pageButton(page, 'Copilot');
  // Folded until it is opened.
  await expect(copilot).toBeVisible();
  await expect(menu(page).getByRole('button', { name: 'Expand Copilot' })).toHaveAttribute('aria-expanded', 'false');
  await expect(pages(page)).toHaveCount(0);

  await copilot.click();
  await expect(pages(page)).toHaveText(['Provider', 'Tools', 'MCP', 'Plugins', 'Agents', 'Hooks', 'Instructions']);
  await expect(heading(page, 'Provider')).toBeVisible();
  await expect(settings(page).getByText('No providers configured.')).toBeVisible();
  const branch = menu(page).locator('.app-settings__branch-row');
  await expect(branch).toHaveClass(/app-settings__branch-row--active/);
  await expect(activePage(page)).toHaveText('Provider');

  // Another page: Copilot stays the section on show, and the page is the one marked.
  await pageButton(page, 'Hooks').click();
  await expect(heading(page, 'Hooks')).toBeVisible();
  await expect(settings(page).getByRole('button', { name: 'Add hook' })).toBeVisible();
  await expect(activePage(page)).toHaveText('Hooks');

  // The twisty folds the pages away and lists them again; the page on show does not change.
  await menu(page).getByRole('button', { name: 'Collapse Copilot' }).click();
  await expect(pages(page)).toHaveCount(0);
  await expect(heading(page, 'Hooks')).toBeVisible();
  await expect(menu(page).getByRole('button', { name: 'Expand Copilot' })).toHaveAttribute('aria-expanded', 'false');
  await menu(page).getByRole('button', { name: 'Expand Copilot' }).click();
  await expect(pages(page)).toHaveCount(7);

  // Another section, then back: Copilot opens on the page seen last.
  await pageButton(page, 'Appearance').click();
  await expect(page.getByRole('heading', { level: 2, name: 'Appearance' })).toBeVisible();
  await expect(branch).not.toHaveClass(/app-settings__branch-row--active/);
  await copilot.click();
  await expect(heading(page, 'Hooks')).toBeVisible();
});

test('every page shows what the AI chat dock shows under the tab of the same name', async ({ page }) => {
  await openSettings(page);
  await pageButton(page, 'Copilot').click();

  await pageButton(page, 'Tools').click();
  await expect(heading(page, 'Tools')).toBeVisible();
  // One card per group of tools; Novel Maker's holds its seven.
  await expect(settings(page).locator('.apanel__group')).toHaveCount(23);
  await expect(settings(page).locator('.apanel__group').filter({ hasText: 'Novel Maker' }).getByRole('checkbox')).toHaveCount(7);
  await expect(settings(page).getByRole('checkbox', { name: /search_code/ })).toBeChecked();
  await expect(settings(page).getByRole('checkbox', { name: /novel_write/ })).toBeChecked();

  await pageButton(page, 'MCP').click();
  await expect(heading(page, 'MCP')).toBeVisible();
  // The list starts with Claude Code and Codex as servers of their own.
  await expect(settings(page).getByRole('button', { name: 'Edit claude-code' })).toBeVisible();
  await expect(settings(page).getByRole('button', { name: 'Edit codex' })).toBeVisible();

  await pageButton(page, 'Plugins').click();
  await expect(heading(page, 'Plugins')).toBeVisible();
  await expect(settings(page).getByRole('button', { name: 'New plugin' })).toBeVisible();
  await expect(settings(page).getByText('No plugins yet — bundle agents and hooks to make one.')).toBeVisible();

  await pageButton(page, 'Agents').click();
  await expect(heading(page, 'Agents')).toBeVisible();
  await expect(settings(page).getByRole('button', { name: 'Add agent' })).toBeVisible();
  await expect(settings(page).getByText('Built-in — default agents')).toBeVisible();
  // Every agent is a card: what it is, what it does, and what it may use.
  const explorer = settings(page).locator('.apanel__agent-card').filter({ hasText: '@explorer' });
  await expect(explorer).toContainText('Code explorer');
  await expect(explorer).toContainText(/\d+ tools · \d+ skills/);
  await expect(explorer.getByRole('button', { name: 'Details', exact: true })).toBeVisible();
  await expect(explorer.getByRole('button', { name: 'Edit Explorer', exact: true })).toBeVisible();
  await expect(settings(page).locator('.apanel__server')).toHaveCount(0);

  await pageButton(page, 'Hooks').click();
  await expect(heading(page, 'Hooks')).toBeVisible();
  await expect(settings(page).getByText('No hooks configured.')).toBeVisible();

  await pageButton(page, 'Instructions').click();
  await expect(heading(page, 'Instructions')).toBeVisible();
  await expect(settings(page).getByText('Always included with every message.')).toBeVisible();
});

test('a page and the tab of the dock with the same name are one list: what one saves, the other shows', async ({ page }) => {
  await openSettings(page);
  await pageButton(page, 'Copilot').click();

  // A hook added on the page.
  await pageButton(page, 'Hooks').click();
  await settings(page).getByRole('button', { name: 'Add hook' }).click();
  const dialog = page.getByRole('dialog', { name: 'Hook' });
  await dialog.getByRole('textbox').fill('npm test -- --silent');
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  const onPage = settings(page).locator('.apanel__server');
  await expect(onPage).toContainText('$ npm test -- --silent');

  // It is in the Hooks tab of the dock beside the Editor.
  await launchFromNewTab(page, 'editor');
  if (!(await dock(page).isVisible())) await page.getByRole('button', { name: 'Show AI chat' }).click();
  await dock(page).getByRole('tab', { name: 'Hooks', exact: true }).click();
  const inDock = dock(page).locator('.apanel__server');
  await expect(inDock).toContainText('npm test -- --silent');

  // Switched off there, it is switched off on the page, which stayed open in its own tab.
  await inDock.getByRole('checkbox').uncheck();
  await tab(page, /Settings/).click();
  await expect(onPage).toHaveClass(/apanel__server--off/);

  // The other way round: a tool switched off on the page is switched off in the dock's Tools tab.
  await pageButton(page, 'Tools').click();
  const onPageTool = settings(page).getByRole('checkbox', { name: /run_command/ });
  await onPageTool.uncheck();
  await tab(page, /Editor/).first().click();
  if (!(await dock(page).isVisible())) await page.getByRole('button', { name: 'Show AI chat' }).click();
  await dock(page).getByRole('tab', { name: 'Tools', exact: true }).click();
  await expect(dock(page).getByRole('checkbox', { name: /run_command/ })).not.toBeChecked();

  // And one switched off in the dock is switched off on the Tools page that is open in the other tab.
  await dock(page).getByRole('checkbox', { name: /search_code/ }).uncheck();
  await tab(page, /Settings/).click();
  await expect(settings(page).getByRole('checkbox', { name: /search_code/ })).not.toBeChecked();
  await expect(onPageTool).not.toBeChecked();
});

test('the Agents page lists the agents as cards; the tab of the dock keeps its rows', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('pigry:agents', JSON.stringify([{
      id: 'agent-test-runner', name: 'Test Runner', username: 'test-runner', role: 'Senior QA Engineer', team: 'Explorer',
      description: 'Runs the test suite after every change.', enabled: true, tools: ['terminal-run'], skills: [], mcpServers: [],
    }]));
  });
  await openSettings(page);
  await pageButton(page, 'Copilot').click();
  await pageButton(page, 'Agents').click();

  // A built-in agent: its tier, its job, its team, and what it may use.
  const cards = settings(page).locator('.apanel__agent-card');
  const explorer = cards.filter({ hasText: '@explorer' });
  await expect(explorer).toContainText('default');
  await expect(explorer).toContainText('Code explorer');
  await expect(explorer).toContainText('Explorer');
  await expect(explorer).not.toHaveClass(/apanel__agent-card--off/);

  // An agent of an extension: its switch, and what was given to it.
  const runner = cards.filter({ hasText: 'Test Runner' });
  await expect(runner).toContainText('Senior QA Engineer');
  await expect(runner).toContainText('1 tool');
  await expect(runner.getByRole('checkbox')).toBeChecked();
  await expect(runner.getByRole('button', { name: 'Delete Test Runner' })).toBeVisible();

  // Switched off on the card, it is switched off.
  await runner.getByRole('checkbox').uncheck();
  await expect(runner).toHaveClass(/apanel__agent-card--off/);
  expect(JSON.parse(await page.evaluate(() => localStorage.getItem('pigry:agents')))[0].enabled).toBe(false);

  // The dock is narrow: its Agents tab lists the same agents as rows.
  await launchFromNewTab(page, 'editor');
  if (!(await dock(page).isVisible())) await page.getByRole('button', { name: 'Show AI chat' }).click();
  await dock(page).getByRole('tab', { name: 'Agents', exact: true }).click();
  await expect(dock(page).locator('.apanel__agent-card')).toHaveCount(0);
  await expect(dock(page).locator('.apanel__server').filter({ hasText: 'Test Runner' })).toHaveClass(/apanel__server--off/);
  await expect(dock(page).locator('.apanel__server').filter({ hasText: '@explorer' })).toBeVisible();
});

test('the settings search finds the pages of Copilot by what they hold', async ({ page }) => {
  await openSettings(page);
  const search = settings(page).getByRole('textbox', { name: 'Search settings' });
  const listed = () => menu(page).getByRole('button').allTextContents();

  // A plugin holds hooks, so it is found with them.
  await search.fill('hook');
  await expect.poll(listed).toEqual(['Copilot', 'Plugins', 'Hooks', 'Extensions']);
  await expect(heading(page, 'Hooks')).toBeVisible();
  await expect(heading(page, 'Plugins')).toBeVisible();
  await expect(heading(page, 'Provider')).toHaveCount(0);

  await search.fill('mcp');
  await expect.poll(listed).toEqual(['Copilot', 'MCP', 'Extensions']);
  await expect(heading(page, 'MCP')).toBeVisible();
  await expect(heading(page, 'Hooks')).toHaveCount(0);

  await search.fill('nothing-is-called-this');
  await expect(menu(page).getByRole('button')).toHaveCount(0);

  // A page found by the search opens from the menu.
  await search.fill('instructions');
  await expect.poll(listed).toEqual(['Copilot', 'Instructions']);
  await pageButton(page, 'Instructions').click();
  await expect(search).toHaveValue('');
  await expect(heading(page, 'Instructions')).toBeVisible();
  await expect(pages(page)).toHaveText(['Provider', 'Tools', 'MCP', 'Plugins', 'Agents', 'Hooks', 'Instructions']);
  await expect(activePage(page)).toHaveText('Instructions');
});

test('Escape in a dialog over a page closes that dialog and stays in the settings', async ({ page }) => {
  await openSettings(page);
  await pageButton(page, 'Copilot').click();

  await pageButton(page, 'Hooks').click();
  await settings(page).getByRole('button', { name: 'Add hook' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Hook' })).toHaveCount(0);
  await expect(heading(page, 'Hooks')).toBeVisible();

  // The details of an agent close the same way.
  await pageButton(page, 'Agents').click();
  await settings(page).getByRole('button', { name: 'Details', exact: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Agent details' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Agent details' })).toHaveCount(0);
  await expect(heading(page, 'Agents')).toBeVisible();

  // With nothing over them, Escape leaves the settings.
  await page.keyboard.press('Escape');
  await expect(settings(page)).toHaveCount(0);
});
