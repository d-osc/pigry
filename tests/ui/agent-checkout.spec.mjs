import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

test('checkout keeps the running agent and asks it to revalidate stale edits', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('pigry:ai-providers', JSON.stringify([{
      id: 'fixture', name: 'Fixture', type: 'custom', apiFormat: 'openai',
      baseUrl: 'https://fixture.invalid/v1/chat/completions', apiKey: 'fixture',
      enabled: true, model: 'fixture-model',
      models: [{ id: 'fixture-model', name: 'fixture-model', enabled: true }],
    }]));
  });
  await installBackend(page);
  await openFixture(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    let requests = 0;
    bridge.invoke = async (cmd, args) => {
      const result = await invoke(cmd, args);
      if (cmd !== 'ai_chat') return result;
      if (requests++ === 0) {
        return new Promise(resolve => {
          window.testBackend.resumeAfterCheckout = () => resolve({
            ...result,
            body: JSON.stringify({ choices: [{ message: { tool_calls: [{
              id: 'old-branch-edit',
              function: { name: 'write_file', arguments: JSON.stringify({ path: 'README.md', content: 'stale edit' }) },
            }] } }] }),
          });
        });
      }
      return { ...result, body: JSON.stringify({ choices: [{ message: { content: 'Kept working after checkout.' } }] }) };
    };
  });
  const composer = page.getByRole('textbox', { name: 'Ask AI' });
  if (await composer.count() === 0) await page.getByRole('button', { name: 'Show AI chat' }).click();
  await composer.fill('@coder Update the README.');
  await composer.press('Enter');
  await expect.poll(() => page.evaluate(() => typeof window.testBackend.resumeAfterCheckout)).toBe('function');
  await page.evaluate(async () => {
    await window.__TAURI_INTERNALS__.invoke('checkout_branch', { name: 'feat/graph-search' });
    window.testBackend.emit('repo-changed', {});
  });
  await expect(page.locator('.tree-root__branch')).toHaveText('feat/graph-search');
  await expect(page.locator('.explorer-ai__msg--user').getByText('@coder Update the README.')).toBeVisible();
  await page.evaluate(() => window.testBackend.resumeAfterCheckout());
  await expect(page.getByText('Kept working after checkout.')).toBeVisible();
  const calls = await page.evaluate(() => window.testBackend.calls);
  expect(calls.some(({ cmd, args }) => cmd === 'write_worktree_file' && args.path === 'README.md')).toBe(false);
  expect(calls.filter(({ cmd }) => cmd === 'ai_chat').at(-1).args.body).toContain('Workspace branch changed from main to feat/graph-search');
});
