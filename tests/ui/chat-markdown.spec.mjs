import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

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

const dock = (page) => page.getByRole('complementary', { name: 'AI chat' });
const userMessages = (page) => dock(page).locator('.explorer-ai__msg--user');

async function openChat(page) {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await installBackend(page);
  await openFixture(page);
  await page.getByRole('button', { name: 'Show AI chat' }).click();
  await expect(dock(page).getByRole('toolbar', { name: 'Markdown formatting' })).toBeVisible();
  return {
    panel: dock(page),
    box: dock(page).getByRole('textbox', { name: 'Ask AI' }),
    tools: dock(page).getByRole('toolbar', { name: 'Markdown formatting' }),
  };
}

test('the chat composer writes markdown: toolbar, shortcuts, lists, fences and the preview', async ({ page }) => {
  await seedProvider(page);
  const { panel, box, tools } = await openChat(page);
  await expect(page.locator('.file-tree').first()).toBeVisible();

  // The toolbar wraps the selection and leaves the focus and the caret in the field.
  await box.fill('tab session');
  await box.evaluate((field) => field.setSelectionRange(0, 3));
  await tools.getByTitle('Bold **…**').click();
  await expect(box).toHaveValue('**tab** session');
  await expect(box).toBeFocused();

  // The shortcuts do the same — and the app's own Ctrl+B and Ctrl+K never reach the sidebar and the palette.
  await box.evaluate((field) => field.setSelectionRange(8, 15));
  await box.press('Control+i');
  await expect(box).toHaveValue('**tab** _session_');
  await box.press('Control+b');
  await expect(box).toHaveValue('**tab** _**session**_');
  await box.press('Control+k');
  await expect(box).toHaveValue('**tab** _**[session](https://)**_');
  await expect(box).toBeFocused();
  // The file tree is still open and no palette came up: the app's shortcuts didn't fire.
  await expect(page.locator('.file-tree').first()).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);

  // Enter continues a list instead of sending; an empty item ends it. Tab moves an item in and out.
  await box.fill('- one');
  await box.press('Enter');
  await expect(box).toHaveValue('- one\n- ');
  await box.pressSequentially('two');
  await box.press('Tab');
  await expect(box).toHaveValue('- one\n  - two');
  await box.press('Shift+Tab');
  await expect(box).toHaveValue('- one\n- two');
  await box.press('Enter');
  await box.press('Enter');
  await expect(box).toHaveValue('- one\n- two\n');
  await box.fill('1. one');
  await box.press('Enter');
  await expect(box).toHaveValue('1. one\n2. ');
  await box.press('Enter');
  await expect(box).toHaveValue('1. one\n');
  await expect(userMessages(page)).toHaveCount(0);

  // Inside a code fence Enter is a newline and Tab indents.
  await box.fill('```\nconst a');
  await box.press('Enter');
  await box.press('Tab');
  await expect(box).toHaveValue('```\nconst a\n  ');
  await expect(userMessages(page)).toHaveCount(0);

  // The syntax layer paints the markers under the very same characters.
  await box.fill('**bold** and `code` — see https://example.com');
  const layer = panel.locator('.ai-composer__highlight');
  await expect(layer).toHaveText('**bold** and `code` — see https://example.com');
  await expect(layer.locator('.mdh-strong')).toHaveText('bold');
  await expect(layer.locator('.mdh-code')).toHaveText('`code`');
  await expect(layer.locator('.mdh-url')).toHaveText('https://example.com');
  const fieldBox = await box.boundingBox();
  const layerBox = await layer.boundingBox();
  expect(Math.abs(layerBox.width - fieldBox.width)).toBeLessThan(2);
  expect(Math.abs(layerBox.height - fieldBox.height)).toBeLessThan(2);

  // The preview shows what will be sent; Write brings the text back as it was.
  const mode = panel.getByRole('group', { name: 'Composer mode' });
  await mode.getByRole('button', { name: 'Preview' }).click();
  const preview = panel.locator('.ai-composer__preview');
  await expect(preview.locator('strong')).toHaveText('bold');
  await expect(preview.locator('code')).toHaveText('code');
  await expect(preview.getByRole('link', { name: 'https://example.com' })).toHaveAttribute('href', 'https://example.com');
  await expect(box).toBeHidden();
  await mode.getByRole('button', { name: 'Write' }).click();
  await expect(box).toHaveValue('**bold** and `code` — see https://example.com');
  await expect(box).toBeFocused();

  // The switch turns list continuation off: Enter sends again, and nothing went out before.
  await mockReply(page, '**Done** so far');
  const lists = panel.getByRole('button', { name: 'Continue lists with Enter' });
  await expect(lists).toHaveAttribute('aria-pressed', 'true');
  await lists.click();
  await expect(lists).toHaveAttribute('aria-pressed', 'false');
  await box.fill('- one');
  await box.press('Enter');
  await expect(userMessages(page)).toHaveCount(1);
  await expect(userMessages(page).locator('li')).toHaveText('one');
  await expect(panel.locator('.explorer-ai__msg:not(.explorer-ai__msg--user) strong')).toHaveText('Done');

  // A message is edited with the same toolbar.
  await panel.getByRole('button', { name: 'Edit message' }).click();
  const editor = panel.locator('.explorer-ai__msg-editor-input');
  await expect(editor).toHaveValue('- one');
  await editor.evaluate((field) => field.setSelectionRange(2, 5));
  await panel.locator('.explorer-ai__msg-editor').getByTitle('Bold **…**').click();
  await expect(editor).toHaveValue('- **one**');
  await editor.press('Escape');
  await expect(editor).toHaveCount(0);
});

test('chat messages render markdown: headings, alerts, tables, task lists, code, math and emoji', async ({ page }) => {
  await seedProvider(page);
  const { panel, box } = await openChat(page);
  await mockReply(page, [
    '## Plan',
    '',
    '> [!NOTE]',
    '> Useful **info**.',
    '',
    '| Name | Qty |',
    '| :-- | --: |',
    '| A | 2 |',
    '',
    '- [ ] todo',
    '- [x] done',
    '',
    '```ts',
    'export const n: number = 1;',
    '```',
    '',
    'Area: $a^2 + b^2$ :sparkles:',
  ].join('\n'));

  const mine = userMessages(page);
  const reply = panel.locator('.explorer-ai__msg:not(.explorer-ai__msg--user)');
  await box.fill('**mine** with `code` and :heart:');
  await box.press('Enter');
  await expect(mine.locator('strong')).toHaveText('mine');
  await expect(mine.locator('code')).toHaveText('code');
  await expect(mine).toContainText('❤️');

  await expect(reply.locator('h2')).toHaveText('Plan');
  await expect(reply.locator('.md-alert--note')).toContainText('Useful info');
  await expect(reply.locator('table th')).toHaveText(['Name', 'Qty']);
  await expect(reply.locator('table td')).toHaveText(['A', '2']);
  await expect(reply.locator('li input[type=checkbox]')).toHaveCount(2);
  await expect(reply.locator('li input[type=checkbox]:checked')).toHaveCount(1);
  await expect(reply.locator('.md-code')).toContainText('export const n: number = 1;');
  await expect(reply.locator('.md-code .hljs-keyword').first()).toHaveText('export');
  await expect(reply.locator('.md-code__lang')).toHaveText('ts');
  await expect(reply.locator('.katex').first()).toBeVisible();
  await expect(reply).toContainText('✨');

  // The code block's copy button.
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await reply.getByRole('button', { name: 'Copy code' }).click();
  await expect(reply.getByRole('button', { name: 'Copied' })).toBeVisible();
});

test('rich text pastes into the chat composer as markdown', async ({ page }) => {
  const { box } = await openChat(page);
  await box.focus();
  await page.evaluate(() => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/html', '<p>Plan <b>v2</b> with <a href="https://example.com/a?b=1">a link</a> and <code>inline()</code>.</p><ul><li>one</li><li><input type="checkbox" checked disabled> done</li></ul>');
    clipboardData.setData('text/plain', 'Plan v2 with a link and inline().\none\n[x] done');
    document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(box).toHaveValue('Plan **v2** with [a link](https://example.com/a?b=1) and `inline()`.\n\n- one\n- [x] done');
});
