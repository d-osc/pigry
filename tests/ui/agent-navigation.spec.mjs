import { expect, test } from '@playwright/test';
import { workspaceNav } from '../../src/app/navigation.ts';
import { installBackend, openFixture } from './backend.mjs';

for (const group of ['workspace', 'extension']) {
  test(`running agent replies survive navigation from every ${group} menu`, async ({ page }) => {
    test.setTimeout(180_000);
    await installBackend(page, {
      branchComparison: { baseOid: '1'.repeat(40), compareOid: '2'.repeat(40), baseOnly: 0, compareOnly: 0, files: [] },
    });
    await page.addInitScript(() => {
      localStorage.setItem('pigry:ai-providers', JSON.stringify([{
        id: 'fixture', name: 'Fixture', type: 'custom', apiFormat: 'openai',
        baseUrl: 'https://fixture.invalid/v1/chat/completions', apiKey: 'fixture',
        enabled: true, model: 'fixture-model',
        models: [{ id: 'fixture-model', name: 'fixture-model', enabled: true }],
      }]));
      const bridge = window.__TAURI_INTERNALS__;
      const invoke = bridge.invoke;
      window.resumeAgentReplies = {};
      bridge.invoke = async (cmd, args) => {
        if (cmd === 'merge_preview') return { upToDate: true, fastForward: false, commits: [], files: [] };
        if (cmd === 'gh_delivery_stats' || cmd === 'get_insights') throw new Error('No analytics in this fixture');
        const result = await invoke(cmd, args);
        const screen = cmd === 'ai_chat' && !args.body.includes('[session-end task]')
          ? args.body.match(/agent-navigation-marker:([a-z0-9-]+)/)?.[1]
          : null;
        if (!screen) return result;
        return new Promise(resolve => {
          window.resumeAgentReplies[screen] = () => {
            delete window.resumeAgentReplies[screen];
            resolve({
              ...result,
              body: JSON.stringify({ choices: [{ message: { content: `Finished while away: ${screen}` } }] }),
            });
          };
        });
      };
    });
    await openFixture(page);
    const nav = (label) => page.locator('.nav-item').filter({
      has: page.getByText(label, { exact: true }),
    });
    const composer = page.getByRole('textbox', { name: 'Ask AI' }).and(page.locator(':visible'));
    const otherMenu = group === 'workspace' ? 'Extension Store' : 'Working changes';
    const menus = workspaceNav.filter(item => (item.group ?? 'workspace') === group);
    for (const { id, label } of menus) {
      await nav(label).click();
      if (id !== 'ai-agent' && await composer.count() === 0) {
        await page.locator('.ai-rail-strip:visible').click();
      }
      await composer.fill(`Please return the response for agent-navigation-marker:${id}`);
      await composer.press('Enter');
      await expect.poll(() => page.evaluate(id => typeof window.resumeAgentReplies[id], id), { message: label }).toBe('function');

      await nav(otherMenu).click();
      await expect(nav(otherMenu)).toHaveClass(/nav-item--active/);
      const reply = page.getByText(`Finished while away: ${id}`, { exact: true });
      await page.evaluate(id => window.resumeAgentReplies[id](), id);
      await expect(reply).toHaveCount(1);
      await expect(reply).toBeHidden();

      await nav(label).click();
      await expect(reply).toBeVisible();
    }
  });
}
