import { expect, test } from '@playwright/test';
import { demoTree } from '../../src/lib/demoWorkspace.ts';
import { installBackend, openFixture } from './backend.mjs';

async function installMovieBackend(page) {
  await installBackend(page, { entries: [...demoTree.entries, 'stills/station.png'] });
  await page.addInitScript(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const files = new Map();
    window.movieFiles = files;
    bridge.invoke = async (cmd, args) => {
      if (cmd === 'write_worktree_file') {
        files.set(args.path, args.content);
        return null;
      }
      if (cmd === 'read_worktree_file' && files.has(args.path)) return { path: args.path, content: files.get(args.path), binary: false, tooLarge: false };
      if (cmd === 'get_file_tree') {
        const tree = await invoke(cmd, args);
        return { ...tree, entries: [...tree.entries, ...files.keys()] };
      }
      return invoke(cmd, args);
    };
  });
}

test('plans a series episode, approves a keyframe, then opens a Video Editor timeline', async ({ page }) => {
  await installMovieBackend(page);
  await openFixture(page);
  await page.getByRole('button', { name: 'The Movie', exact: true }).click();
  await page.getByRole('textbox', { name: 'Title', exact: true }).fill('The Last Signal');
  await page.getByRole('combobox', { name: 'Format', exact: true }).selectOption('series');
  await page.getByRole('button', { name: 'Create production' }).click();
  await page.getByRole('textbox', { name: 'Logline' }).fill('A radio picks up a call from the past.');
  await page.getByRole('button', { name: 'Add episode' }).click();
  await page.getByRole('textbox', { name: 'Episode title' }).fill('Night Shift');
  const steps = page.getByRole('navigation', { name: 'Production workflow' });
  await steps.getByRole('button', { name: /Script & Shot List/ }).click();
  await page.getByRole('button', { name: 'Add shot' }).click();
  await page.getByRole('textbox', { name: 'Scene', exact: true }).fill('Station');
  await page.getByRole('textbox', { name: 'On-screen action' }).fill('Mira listens to the radio.');
  await steps.getByRole('button', { name: /Keyframes & Animatic/ }).click();
  await page.getByRole('button', { name: /Shot 1 Station/ }).click();
  await page.getByRole('combobox', { name: 'Keyframe', exact: true }).selectOption('stills/station.png');
  await page.getByRole('checkbox', { name: 'Approve keyframe' }).check();
  await page.getByRole('button', { name: 'Open animatic in Video Editor' }).click();
  await expect(page.locator('.nav-item--active')).toContainText('Video Editor');
  await expect(page.getByLabel('Video preview', { exact: true })).toBeVisible();
  const saved = await page.evaluate(() => [...window.movieFiles].map(([path, content]) => ({ path, data: JSON.parse(content) })));
  const movieFile = saved.find(file => file.path.endsWith('.movie.json'));
  const movie = movieFile.data;
  expect(movie.episodes[0].title).toBe('Night Shift');
  expect(movie.shots[0]).toMatchObject({ episode: movie.episodes[0].id, scene: 'Station', approved: true, keyframe: 'stills/station.png' });
  const timeline = saved.find(file => file.path.endsWith('.video.json')).data;
  expect(timeline.tracks[0].clips[0]).toMatchObject({ kind: 'image', start: 0, duration: 6 });

  await page.getByRole('button', { name: 'The Movie', exact: true }).click();
  const production = page.getByRole('combobox', { name: 'Production', exact: true });
  await production.selectOption('');
  await production.selectOption(movieFile.path);
  await expect(page.getByRole('textbox', { name: 'Episode title' })).toHaveValue('Night Shift');
});

test('both movie agents edit the live production, protect drafts and hand off a timeline', async ({ page }) => {
  await installMovieBackend(page);
  await page.addInitScript(() => localStorage.setItem('pigry:ai-providers', JSON.stringify([{
    id: 'movie-fixture', name: 'Movie fixture', type: 'custom', apiFormat: 'openai',
    baseUrl: 'https://fixture.invalid/v1/chat/completions', apiKey: 'fixture', enabled: true,
    model: 'fixture-model', models: [{ id: 'fixture-model', name: 'fixture-model', enabled: true }],
  }])));
  await openFixture(page);
  await page.evaluate(() => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    window.movieToolResults = [];
    const edits = [
      { op: 'set', values: { script: 'INT. STATION — NIGHT' } },
      { op: 'episode_set', id: 'night', values: { title: 'Night Shift' } },
      { op: 'shot_set', id: 'station', values: { episode: 'night', scene: 'Station', keyframe: 'stills/station.png', approved: true } },
    ];
    const steps = {
      create: ['movie_create', { title: 'Night Signal', kind: 'series' }],
      edit: ['movie_edit', { ops: edits }],
      blocked: ['movie_edit', { ops: [{ op: 'set', values: { logline: 'Do not overwrite' } }] }],
      save: ['movie_save', {}],
      open: ['movie_open', { step: 'frames', shot: 'station' }],
      timeline: ['movie_timeline', { kind: 'animatic', scope: 'night', open: true }],
    };
    const inspection = [
      ['movie_list', {}],
      ['movie_read', {}],
      ['movie_media', { kind: 'image' }],
      ['movie_prompt', { shot: 'station', kind: 'motion' }],
      ['movie_review', {}],
    ];
    bridge.invoke = async (cmd, args) => {
      const reply = await invoke(cmd, args);
      if (cmd !== 'ai_chat' || args.body.includes('[session-end task]')) return reply;
      const payload = JSON.parse(args.body);
      const last = payload.messages.at(-1);
      const marker = String(payload.messages.findLast(message => message.role === 'user')?.content).match(/movie-test-(\w+)/)?.[1];
      if (!marker) return reply;
      const calls = marker === 'inspect' ? inspection : [steps[marker]];
      const unavailable = calls.find(([name]) => !payload.tools?.some(tool => tool.function.name === name));
      let message;
      if (last.role === 'tool') {
        const results = payload.messages.slice(-calls.length).map(result => result.content);
        window.movieToolResults.push(...results);
        message = { content: `Result ${marker}: ${results.join('\n')}` };
      } else if (unavailable) {
        message = { content: `Missing tool: ${unavailable[0]}` };
      } else {
        message = { tool_calls: calls.map(([name, input], index) => ({
          id: `${marker}-${index}`, type: 'function', function: { name, arguments: JSON.stringify(input) },
        })) };
      }
      return { ...reply, body: JSON.stringify({ choices: [{ message }] }) };
    };
  });
  const movie = page.getByRole('button', { name: 'The Movie', exact: true });
  await movie.click();
  await page.locator('.ai-rail-strip:visible').click();
  const send = async (marker, director = false) => {
    const composer = page.getByRole('textbox', { name: 'Ask AI' }).and(page.locator(':visible'));
    await composer.fill(`${director ? '@film-director ' : ''}movie-test-${marker}`);
    await composer.press('Enter');
  };
  const result = marker => page.getByText(new RegExp(`^Result ${marker}:`));
  await send('create');
  await expect(result('create')).toContainText('Saved production');
  await expect(page.getByRole('textbox', { name: 'Production title' })).toHaveValue('Night Signal');
  await send('edit', true);
  await expect(result('edit')).toContainText('1 episodes, 0 references, 1 shots');
  await expect(page.getByRole('textbox', { name: 'Episode title' })).toHaveValue('Night Shift');
  await page.getByRole('textbox', { name: 'Logline' }).fill('User draft');
  await send('blocked');
  await expect(result('blocked')).toContainText('Save the unsaved production changes');
  await expect(page.getByRole('textbox', { name: 'Logline' })).toHaveValue('User draft');
  await send('save');
  await expect(result('save')).toContainText('Saved');
  await send('open', true);
  await expect(result('open')).toContainText('at frames');
  await expect(page.getByRole('button', { name: /Shot 1 Station/ })).toHaveAttribute('aria-expanded', 'true');
  await send('inspect', true);
  // The reply lists five results on separate lines; the first line is its own element in the chat.
  await expect(result('inspect')).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.movieToolResults.slice(-5))).toEqual([
    expect.stringContaining('.movie.json'),
    expect.stringContaining('INT. STATION'),
    expect.stringContaining('stills/station.png'),
    expect.stringContaining('Duration: 6 seconds'),
    expect.stringContaining('no selected motion take'),
  ]);
  await send('timeline');
  await expect(page.locator('.nav-item--active')).toContainText('Video Editor');
  await expect(page.getByLabel('Video preview', { exact: true })).toBeVisible();
  await movie.click();
  await expect(result('timeline')).toContainText('Saved 1-shot timeline');
  const files = await page.evaluate(() => [...window.movieFiles].map(([path, content]) => ({ path, data: JSON.parse(content) })));
  expect(files.find(file => file.path.endsWith('.movie.json')).data.logline).toBe('User draft');
  expect(files.find(file => file.path.endsWith('.video.json')).data.tracks[0].clips[0].kind).toBe('image');
});
