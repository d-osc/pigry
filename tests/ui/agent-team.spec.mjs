import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

/** A fake model: each agent's reply is chosen by a function of the request it receives. */
async function setup(page, script) {
  await page.addInitScript(() => {
    localStorage.setItem('pigry:ai-providers', JSON.stringify([{
      id: 'team-fixture', name: 'Team fixture', type: 'custom', apiFormat: 'openai',
      baseUrl: 'https://fixture.invalid/v1/chat/completions', apiKey: 'fixture', enabled: true,
      model: 'team-model', models: [{ id: 'team-model', name: 'team-model', enabled: true }],
    }]));
  });
  await installBackend(page);
  await openFixture(page);
  await page.evaluate((script) => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const reply = new Function('payload', 'round', script);
    window.teamRequests = [];
    bridge.invoke = async (cmd, args) => {
      const result = await invoke(cmd, args);
      if (cmd !== 'ai_chat' || args.body.includes('[session-end task]')) return result;
      const payload = JSON.parse(args.body);
      window.teamRequests.push(payload);
      const message = reply(payload, window.teamRequests.length);
      return { ...result, body: JSON.stringify({ choices: [{ message }] }) };
    };
  }, script);
  const composer = page.getByRole('textbox', { name: 'Ask AI' }).and(page.locator(':visible'));
  if (await composer.count() === 0) await page.getByRole('button', { name: 'Show AI chat' }).click();
  return composer;
}

const requests = (page) => page.evaluate(() => window.teamRequests.map((payload) => ({
  tools: (payload.tools ?? []).map((tool) => tool.function.name),
  text: payload.messages.map((message) => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n'),
  last: payload.messages.at(-1),
})));

test('an agent hands work to a teammate by @mention in normal chat', async ({ page }) => {
  const composer = await setup(page, `
    const text = payload.messages.map(m => typeof m.content === 'string' ? m.content : '').join('\\n');
    if (text.includes('was tagged by @qa')) return { content: 'Coder: fixed the failing login test.' };
    return { content: 'QA: found a failing login test. @coder please fix it.' };
  `);
  await composer.fill('@qa check the login flow');
  await composer.press('Enter');
  await expect(page.getByText('Coder: fixed the failing login test.')).toBeVisible();
  const calls = await requests(page);
  expect(calls).toHaveLength(2);
  expect(calls[1].text).toContain('was tagged by @qa');
});

test('in Goal mode a team agent can message a teammate and use the reply', async ({ page }) => {
  const composer = await setup(page, `
    const text = payload.messages.map(m => typeof m.content === 'string' ? m.content : '').join('\\n');
    const last = payload.messages.at(-1);
    // The teammate answers the direct message in its own turn.
    if (text.includes('Please fix the login test')) return { content: 'Coder: login test fixed and passing.' };
    if (last.role === 'tool') return { content: 'QA: coder fixed it and I verified the result.\\nGoal status: complete' };
    if (!(payload.tools ?? []).some(tool => tool.function.name === 'send_message')) {
      return { content: 'QA: I cannot reach my teammates.\\nGoal status: blocked' };
    }
    return { tool_calls: [{ id: 'dm-1', type: 'function', function: {
      name: 'send_message', arguments: JSON.stringify({ to: 'coder', message: 'Please fix the login test' }),
    } }] };
  `);
  await page.getByRole('combobox', { name: 'Chat mode' }).and(page.locator(':visible')).selectOption('goal');
  await composer.fill('@qa make the login tests pass');
  await composer.press('Enter');
  await expect(page.getByText('QA: coder fixed it and I verified the result.')).toBeVisible();
  const calls = await requests(page);
  expect(calls[0].tools).toEqual(expect.arrayContaining(['send_message', 'agent_contacts', 'agent_lookup']));
  const delegated = calls.find((call) => call.text.includes('Please fix the login test'));
  expect(delegated, 'the coder received the message').toBeTruthy();
  expect(calls.at(-1).last.content).toContain('login test fixed and passing');
});
