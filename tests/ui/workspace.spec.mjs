import { test, expect } from '@playwright/test';
import { extensionsNav, workspaceNav } from '../../src/app/navigation.ts';
import { installBackend, openFixture } from './backend.mjs';

const pages = [...workspaceNav, extensionsNav].map(({ label }) => label);

for (const theme of ['light', 'dark', 'neumorphism']) {
  test(`${theme}: every workspace page renders at minimum width`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1024, height: 680 });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(theme => localStorage.setItem('pigry:theme', theme), theme);
    await page.goto('/');
    for (const name of pages) {
      const nav = page.locator('.nav-item').filter({ has: page.locator('.nav-item__label', { hasText: new RegExp(`^${name}$`, 'i') }) });
      await nav.click();
      await expect(nav).toHaveClass(/nav-item--active/);
      await expect(page.locator('.screen-loading')).toHaveCount(0);
      await expect(page.locator('.error-boundary')).toHaveCount(0);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    expect(errors).toEqual([]);
  });
}

test('Neumorphism applies from Appearance, themes Monaco and survives a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await installBackend(page);
  await openFixture(page);
  const openSettings = async () => {
    await page.locator('.profile-button').click();
    await page.getByRole('menuitem', { name: 'Settings', exact: true }).click();
  };
  await openSettings();
  await page.getByRole('textbox', { name: 'Search settings' }).fill('Neumorphism');
  const theme = page.getByRole('radiogroup', { name: 'Theme' });
  await theme.getByRole('radio', { name: 'Neumorphism' }).click();
  await expect(theme.getByRole('radio', { name: 'Neumorphism' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'neumorphism');
  await expect(page.locator('html')).toHaveCSS('color-scheme', 'light');
  await expect(page.locator('.app-settings__layout')).toHaveCSS('box-shadow', /rgb.*rgb/);
  await expect(theme).toHaveCSS('box-shadow', /inset/);
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.locator('.monaco-editor-background').first()).toHaveCSS('background-color', 'rgb(239, 243, 248)');

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'neumorphism');
  await openSettings();
  await expect(theme.getByRole('radio', { name: 'Neumorphism' })).toHaveAttribute('aria-checked', 'true');
  await theme.getByRole('radio', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(theme).not.toHaveCSS('box-shadow', /inset/);
});

test('command palette can navigate with the keyboard and close', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Control+k');
  await expect(page.locator('.command-palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.command-palette')).toHaveCount(0);
});

test('every workspace menu has a default agent and a mentionable base agent', async ({ page }) => {
  // Walks every menu (33 and counting, several of them heavy editors): a cold dev server needs more than the default 45 s.
  test.setTimeout(120_000);
  const overrides = {
    explorer: { name: 'My Explorer', model: 'custom-explorer-model' },
    refactorer: { name: 'My Refactorer' },
  };
  await page.addInitScript((overrides) => {
    localStorage.setItem('pigry:agent-factory-version', '3');
    localStorage.setItem('pigry:agent-overrides', JSON.stringify(overrides));
  }, overrides);
  await page.goto('/');
  const handleByScreen = {
    'ai-agent': 'copilot',
    stashes: 'stashes-code',
    security: 'security-and-quality',
  };
  const baseHandleByScreen = {
    explorer: 'refactorer',
    diagram: 'diagram-sa',
    design: 'uxui',
    drawing: 'illustrator',
    model3d: 'modeler',
    gameengine: 'gamedev',
    'the-movie': 'film-director',
    videoeditor: 'filmmaker',
    audioeditor: 'sound-engineer',
    sheet: 'analyst',
    docs: 'writer',
    slides: 'presenter',
    notes: 'organizer',
    api: 'api-tester',
    board: 'board-sa',
    e2e: 'e2e-qa',
    reports: 'report-reviewer',
    'ai-agent': 'workspace-guide',
    'working-changes': 'code-reviewer',
    'push-commits': 'push-checklist',
    'pull-commits': 'incoming-impact',
    'merge-branch': 'merge-conflict-helper',
    'merge-conflicts': 'conflict-resolver',
    'compare-branch': 'branch-diff-reviewer',
    stashes: 'stash-inspector',
    'cherry-pick': 'pick-reviewer',
    'revert-commit': 'revert-checker',
    'duplicate-commit': 'transfer-check',
    'edit-commit': 'amend-reviewer',
    'squash-commit': 'squash-reviewer',
    'reset-commit': 'reset-reviewer',
    'rebase-branch': 'rebase-plan-reviewer',
    'pull-requests': 'pr-reviewer',
    'commit-graph': 'bug-hunter',
    branches: 'upstream-checker',
    releases: 'release-notes-writer',
    actions: 'ci-log-reviewer',
    security: 'security-auditor',
    issues: 'issue-triage-helper',
    projects: 'board-planner',
    wiki: 'docs-writer',
    insights: 'activity-analyst',
  };
  // Screens that keep their agent panel mounted while hidden: only the visible one counts.
  const hint = page.locator('.ai-composer__hint:visible');
  const composer = page.getByRole('textbox', { name: 'Ask AI' }).and(page.locator(':visible'));
  const picker = page.getByRole('listbox', { name: 'Mention an agent' });
  for (const { id, label } of workspaceNav) {
    await page.locator('.nav-item').filter({
      has: page.locator('.nav-item__label', { hasText: new RegExp(`^${label}$`, 'i') }),
    }).click();
    if (id !== 'ai-agent' && await hint.count() === 0) {
      await page.locator('.ai-rail-strip:visible').click();
    }
    await expect(hint).toContainText(`default @${handleByScreen[id] ?? id} answers`);
    await composer.fill('@');
    const handle = baseHandleByScreen[id];
    const baseAgent = picker.getByRole('option', { name: new RegExp(`@${handle}\\b`) });
    await expect(baseAgent).toContainText(label);
    await baseAgent.click();
    await expect(composer).toHaveValue(`@${handle} `);
    await composer.clear();
  }
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('pigry:agent-overrides')));
  expect(stored).toEqual(overrides);
});

test('workspace sidebar resizes, remembers its width and resets on double-click', async ({ page }) => {
  await page.goto('/');
  const sidebar = page.locator('.nav-sidebar');
  const handle = page.getByRole('separator', { name: 'Resize workspace sidebar' });
  const original = await sidebar.evaluate(element => element.offsetWidth);
  const bounds = await handle.boundingBox();
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 70, y, { steps: 7 });
  await page.mouse.up();
  await expect.poll(() => sidebar.evaluate(element => element.offsetWidth)).toBe(original + 70);

  await page.getByRole('button', { name: 'Collapse side bar' }).click();
  await expect(handle).toHaveCount(0);
  await page.getByRole('button', { name: 'Show side bar' }).click();
  await expect.poll(() => sidebar.evaluate(element => element.offsetWidth)).toBe(original + 70);

  await page.reload();
  await expect.poll(() => sidebar.evaluate(element => element.offsetWidth)).toBe(original + 70);
  await handle.dblclick();
  await expect.poll(() => sidebar.evaluate(element => element.offsetWidth)).toBe(original);
});

test('workspace text can be selected with a mouse drag', async ({ page }) => {
  await page.goto('/');
  await page.locator('.nav-item').filter({ has: page.locator('.nav-item__label', { hasText: /^Pull requests$/ }) }).click();
  const heading = page.getByRole('heading', { name: 'Pull requests', exact: true });
  await expect(heading).toBeVisible();
  const text = await heading.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const { left, right, top, height } = range.getBoundingClientRect();
    return { left, right, y: top + height / 2 };
  });
  await page.mouse.move(text.left + 1, text.y);
  await page.mouse.down();
  await page.mouse.move(text.right - 1, text.y, { steps: 12 });
  await page.mouse.up();
  await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe('Pull requests');
});

test('long repository names leave the search and window controls usable at minimum width', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await installBackend(page);
  await page.addInitScript(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (!['open_repository', 'refresh'].includes(command) || !result?.repository) return result;
      return {
        ...result,
        activePath: '/fixtures/' + 'long-path-segment/'.repeat(14),
        repository: {
          ...result.repository,
          name: 'very-long-repository-name-for-the-title-bar-'.repeat(6),
          organization: 'long-organization-name-for-testing',
        },
      };
    };
  });
  await openFixture(page);
  const repo = page.getByTitle('Switch repository', { exact: true });
  const search = page.getByRole('button', { name: 'Open command palette', exact: true });
  const titleBar = page.locator('.title-bar');
  const close = titleBar.getByRole('button', { name: 'Close', exact: true });
  await expect(repo).toContainText('very-long-repository-name');
  const [repoBox, searchBox, closeBox] = await Promise.all([repo.boundingBox(), search.boundingBox(), close.boundingBox()]);
  expect(repoBox.x + repoBox.width).toBeLessThanOrEqual(searchBox.x);
  expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(1024);
  await expect(close).toHaveCSS('height', await titleBar.evaluate(element => `${element.clientHeight}px`));

  await search.click();
  await expect(page.locator('.command-palette')).toBeVisible();
  await page.keyboard.press('Escape');
  await repo.click();
  await expect(page.getByRole('searchbox', { name: 'Search recent repositories' })).toBeVisible();
});

test('pull request details reflow inside a compact workspace', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await installBackend(page);
  await openFixture(page);
  await page.locator('.nav-item').filter({ has: page.locator('.nav-item__label', { hasText: /^Pull requests$/ }) }).click();
  await expect(page.locator('.pr-detail__title')).toBeVisible();
  await expect(page.locator('.pr-detail__body')).toHaveCSS('flex-direction', 'column');
  const body = await page.locator('.pr-detail__body').boundingBox();
  const aside = await page.locator('.pr-detail__rail').boundingBox();
  expect(aside.x + aside.width).toBeLessThanOrEqual(body.x + body.width + 1);
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(page.locator('.pr-detail__body')).toHaveCSS('flex-direction', 'row');
});
