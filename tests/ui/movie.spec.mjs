import { expect, test } from '@playwright/test';
import { demoTree } from '../../src/lib/demoWorkspace.ts';
import { installBackend, openFixture } from './backend.mjs';

test('plans a series episode, approves a keyframe, then opens a Video Editor timeline', async ({ page }) => {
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
