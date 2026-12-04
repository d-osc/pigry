import { expect, test } from '@playwright/test';
import { installBackend, openFixture, pickWorkspace } from './backend.mjs';

/** A provider with no real endpoint; every turn is answered by `mockReply`. */
async function seedProvider(page) {
  await page.addInitScript(() => {
    localStorage.setItem('pigry:ai-providers', JSON.stringify([{
      id: 'fixture', name: 'Fixture', type: 'custom', apiFormat: 'openai',
      baseUrl: 'https://fixture.invalid/v1/chat/completions', apiKey: 'fixture',
      enabled: true, model: 'fixture-model',
      models: [{ id: 'fixture-model', name: 'fixture-model', enabled: true }],
    }]));
  });
}

async function mockReply(page, text) {
  await page.evaluate((reply) => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    bridge.invoke = async (cmd, args) => {
      const result = await invoke(cmd, args);
      if (cmd !== 'ai_chat') return result;
      return { ...result, body: JSON.stringify({ choices: [{ message: { content: reply } }] }) };
    };
  }, text);
}

const lastChatBody = (page) => page.evaluate(() => window.testBackend.calls.filter(({ cmd }) => cmd === 'ai_chat').at(-1)?.args.body);
/** The window's selected tab — the chat has tab buttons of its own inside the page. */
const selectedTab = (page) => page.locator('[data-tab-id][aria-selected="true"]');
const dock = (page) => page.getByRole('complementary', { name: 'AI chat' });
const copilotPage = (page) => page.getByRole('region', { name: 'Copilot', exact: true });

test('the new-tab page starts a Copilot chat with the text typed into it', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await seedProvider(page);
  await installBackend(page);
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await mockReply(page, 'Answered from the new tab.');

  await page.keyboard.press('Control+t');
  const box = page.getByRole('textbox', { name: 'Start a chat with Copilot' });
  // The box has the focus: a new tab is ready for the question.
  await expect(box).toBeFocused();
  await expect(copilotPage(page)).toHaveCount(0);

  // Shift+Enter adds a line without sending; Enter starts the chat.
  await box.fill('Explain the tab session');
  await box.press('Shift+Enter');
  await box.pressSequentially('in two lines');
  await expect(copilotPage(page)).toHaveCount(0);
  await box.press('Enter');

  // The launcher's tab became the Copilot application and the text went out from it.
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Copilot');
  const copilot = copilotPage(page);
  await expect(copilot.locator('.explorer-ai__msg--user')).toContainText('Explain the tab session');
  await expect(copilot.locator('.explorer-ai__msg--user')).toContainText('in two lines');
  await expect(copilot.getByText('Answered from the new tab.')).toBeVisible();
  expect(await lastChatBody(page)).toContain('in two lines');

  // Exactly one chat in view: the page is the chat, so there is no side panel and no pill beside it.
  await expect(page.locator('.explorer-ai:visible')).toHaveCount(1);
  await expect(dock(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show AI chat' })).toHaveCount(0);
});

test('the new-tab chat box is the Copilot composer: markdown, mode, images and model go with the chat', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await seedProvider(page);
  await installBackend(page);
  await openFixture(page);
  await mockReply(page, 'Asked and answered.');

  await page.keyboard.press('Control+t');
  const chat = page.getByRole('region', { name: 'Start a chat' });
  const box = chat.getByRole('textbox', { name: 'Start a chat with Copilot' });
  // The same toolbar, tools, mode, context and model as the chat's own composer.
  await expect(chat.getByRole('toolbar', { name: 'Markdown formatting' })).toBeVisible();
  await expect(chat.getByRole('combobox', { name: 'Chat mode' })).toHaveValue('normal');
  await expect(chat.locator('.ai-composer__ctx')).toContainText('0%');
  await expect(chat.locator('.explorer-ai__model-pill-name')).toHaveText('fixture-model');
  await expect(chat.getByRole('button', { name: 'Start chat' })).toBeDisabled();

  // Bold wraps the selection.
  await box.fill('tab session');
  await box.evaluate((field) => field.setSelectionRange(0, 3));
  await chat.getByTitle('Bold **…**').click();
  await expect(box).toHaveValue('**tab** session');

  // An image attaches as a chip and can be removed again.
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  await chat.locator('input[type="file"][accept="image/*"]').setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: png });
  await expect(chat.getByRole('button', { name: 'Remove shot.png' })).toBeVisible();

  // Ask mode, then send: the Copilot chat takes the mode and the image with the text.
  await chat.getByRole('combobox', { name: 'Chat mode' }).selectOption('ask');
  await box.press('Enter');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Copilot');
  const copilot = copilotPage(page);
  await expect(copilot.getByText('Asked and answered.')).toBeVisible();
  await expect(copilot.getByRole('combobox', { name: 'Chat mode' })).toHaveValue('ask');
  await expect(copilot.locator('.explorer-ai__msg-images img')).toHaveCount(1);
  const body = await lastChatBody(page);
  expect(body).toContain('**tab** session');
  expect(body).toContain('data:image/png;base64');
});

test('Copilot is a Workspace application that opens as the chat at full width', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await installBackend(page, { entries: ['alpha.ts', 'README.md'] });
  await openFixture(page);
  // The side panel is open on the Editor; the application replaces nothing, it is another tab.
  await page.getByRole('button', { name: 'Show AI chat' }).click();
  await expect(dock(page)).toBeVisible();

  await page.keyboard.press('Control+t');
  const tile = page.locator('.home__grid--workspace .home__app[data-app="copilot"]');
  await expect(tile).toContainText('Copilot');
  await tile.click();
  // Like every application, it starts on "Open your workspace".
  await expect(page.getByRole('region', { name: 'Copilot', exact: true }).locator('.workspace-picker')).toBeVisible();
  await pickWorkspace(page);

  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Copilot');
  const copilot = copilotPage(page);
  const panel = copilot.locator('.explorer-ai');
  await expect(panel).toBeVisible();
  // Full width: the panel spans its tab instead of a column at the side.
  const pane = await copilot.boundingBox();
  const box = await panel.boundingBox();
  expect(Math.abs(box.width - pane.width)).toBeLessThan(2);
  // It answers as the Copilot menu's own team, and is the only chat in view.
  await expect(copilot).toContainText(/default\s*@copilot answers/);
  await expect(page.locator('.explorer-ai:visible')).toHaveCount(1);
  await expect(dock(page)).toHaveCount(0);

  // The status bar of the repository the chat works in sits under it.
  const status = copilot.locator('.status-bar');
  await expect(status).toBeVisible();
  await expect(status.getByRole('button', { name: /^Switch repository \(current: / })).toBeVisible();
  await expect(status.getByRole('button', { name: /^Checkout branch or tag/ })).toBeVisible();
  await expect(status.getByRole('button', { name: 'Notifications' })).toBeVisible();
  const statusBox = await status.boundingBox();
  expect(Math.abs(statusBox.y + statusBox.height - (pane.y + pane.height))).toBeLessThan(2);
  expect(statusBox.y).toBeGreaterThanOrEqual(box.y + box.height - 1);

  // The side panel was only waiting: it is back beside the Editor, with the Copilot tab still open.
  await page.getByRole('tab', { name: /^alpha\.ts – Editor$|Editor$/ }).first().click();
  await expect(dock(page)).toBeVisible();
  await expect(page.locator('.explorer-ai:visible')).toHaveCount(1);
});

test('the status-bar path on the Copilot page opens the Switch repository dialog over it', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await installBackend(page, {
    entries: ['alpha.ts'],
    extraRepos: [{ path: '/fixtures/second-repo', name: 'second-repo', entries: ['beta.rs'] }],
  });
  await openFixture(page);
  await page.keyboard.press('Control+t');
  await page.locator('.home__grid--workspace .home__app[data-app="copilot"]').click();
  await pickWorkspace(page);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Copilot');

  const copilot = copilotPage(page);
  const path = copilot.getByRole('button', { name: /^Switch repository/ });
  const dialog = page.getByRole('dialog', { name: 'Switch repository' });

  // A dialog over the page: Copilot stays in front, and the app behind it steps back.
  await path.click();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('COPILOT');
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Copilot');
  await expect(page.locator('#root')).toHaveAttribute('inert', '');

  // Escape and the Close button close it, leaving the page as it was.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#root')).not.toHaveAttribute('inert');
  await path.click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Copilot');

  // Choosing another repository moves the chat there.
  await path.click();
  await dialog.locator('.home__recent-item', { hasText: 'second-repo' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(copilot.locator('.status-bar')).toContainText('/fixtures/second-repo');
  await expect(copilot).toContainText(/Ask AI about\s*second-repo/);
  await expect(selectedTab(page)).toHaveAttribute('aria-label', 'Copilot');
});
