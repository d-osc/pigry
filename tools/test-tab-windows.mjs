import { chromium, expect } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:net';

// Use a debug binary and the running dev server. The process gets an isolated profile
// and two small repositories of its own, so nothing of the user's is touched.
const exe = resolve(process.argv[2] ?? 'src-tauri/target/debug/pigry.exe');
const root = mkdtempSync(join(tmpdir(), 'pigry-tab-windows-'));
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };
writeFileSync(join(root, 'gitconfig'), '');
const makeRepository = (name) => {
  const dir = join(root, name);
  mkdirSync(dir);
  const run = (...args) => {
    const result = spawnSync('git', ['-c', 'user.name=Pigry validation', '-c', 'user.email=validation@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, env: gitEnv, windowsHide: true, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${result.stderr}`);
  };
  run('init', '-b', 'main');
  writeFileSync(join(dir, 'README.md'), `# ${name}\n`);
  run('add', '.');
  run('commit', '-m', `Initial commit of ${name}`);
  return dir;
};
const first = makeRepository('Tab windows alpha');
const second = makeRepository('Tab windows beta');
const profile = join(root, 'profile');
mkdirSync(profile);
writeFileSync(join(profile, 'config.json'), JSON.stringify({ recent: [first, second], active: null }));

const server = createServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
await new Promise(resolve => server.close(resolve));
const child = spawn(exe, [], {
  windowsHide: true, stdio: 'ignore',
  env: { ...process.env, PIGRY_TEST_CONFIG_DIR: profile, WEBVIEW2_USER_DATA_FOLDER: join(profile, 'webview'), WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` },
});
let browser;
try {
  const deadline = Date.now() + 60000;
  while (!browser && Date.now() < deadline) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); }
    catch { await new Promise(resolve => setTimeout(resolve, 500)); }
  }
  if (!browser) throw new Error('Native WebView did not start');
  const context = browser.contexts()[0];
  // Outside the test runner an action would otherwise wait forever.
  context.setDefaultTimeout(15000);
  const main = context.pages()[0];
  const errors = [];
  const watch = (page) => page.on('pageerror', error => errors.push(error.message));
  watch(main);
  // Every other window is a detached tab, known by the `?tab=` it was booted with.
  const detachedWindows = () => context.pages().filter(page => page !== main && page.url().includes('?tab='));
  const stripTabs = (page) => page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab');
  const statusBar = (page) => page.locator('footer, [role="contentinfo"]');
  const windowLabel = (page) => page.evaluate(() => window.__TAURI_INTERNALS__.metadata.currentWindow.label);
  const invoke = (page, command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args]);

  await expect(main.locator('.home__apps')).toBeVisible({ timeout: 45000 });
  // The launcher opens an application right in the user workspace; "Open your workspace…" keeps the picker.
  await main.getByRole('combobox', { name: 'Repository' }).selectOption('picker');
  await main.locator('.home__app[data-app="editor"]').click();
  await expect(main.locator('.home__card')).toBeVisible({ timeout: 30000 });
  await main.locator('.home__recent-item').first().click();
  await expect(stripTabs(main)).toHaveCount(2, { timeout: 30000 });
  await expect(statusBar(main)).toContainText('Tab windows alpha', { timeout: 30000 });

  // The tab menu moves a tab to a window of its own.
  await stripTabs(main).filter({ hasText: 'Github' }).click({ button: 'right' });
  await main.getByRole('menuitem', { name: 'Move tab to new window' }).click();
  await expect.poll(() => detachedWindows().length, { timeout: 20000 }).toBe(1);
  const detached = detachedWindows()[0];
  watch(detached);
  await detached.waitForLoadState();
  expect(await windowLabel(detached)).toMatch(/^tab-\d+$/);
  expect(JSON.parse(new URL(detached.url()).searchParams.get('tab'))).toEqual({ app: 'github', section: 'working-changes' });
  await expect(stripTabs(detached)).toHaveCount(1);
  await expect(detached.locator('.github-app')).toBeVisible({ timeout: 30000 });
  await expect(stripTabs(main)).toHaveCount(1);
  console.log('PASS: a tab continues in a window of its own');

  // The new window has the main window's permissions: its own controls work.
  await detached.getByRole('button', { name: 'Maximize', exact: true }).click();
  await expect(detached.getByRole('button', { name: 'Restore', exact: true })).toBeVisible({ timeout: 10000 });
  await detached.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(detached.getByRole('button', { name: 'Maximize', exact: true })).toBeVisible({ timeout: 10000 });
  console.log('PASS: a detached window has the window permissions');

  // Both windows work on one repository: switching it in one switches the other.
  await expect(statusBar(detached)).toContainText('Tab windows alpha');
  await invoke(detached, 'open_repository', { path: second });
  await expect(statusBar(detached)).toContainText('Tab windows beta', { timeout: 30000 });
  await expect(statusBar(main)).toContainText('Tab windows beta', { timeout: 30000 });
  await expect(stripTabs(main)).toHaveCount(1);
  await expect(detached.locator('.github-app')).toBeVisible();
  console.log('PASS: switching the repository in one window switches the other');

  // A detached window goes with its last tab.
  await detached.keyboard.press('Control+w');
  await expect.poll(() => detached.isClosed(), { timeout: 15000 }).toBe(true);
  expect(detachedWindows()).toHaveLength(0);
  console.log('PASS: a detached window closes with its last tab');

  // Dropping a tab outside the strip opens its window where the tab was let go.
  const payload = encodeURIComponent(JSON.stringify({ app: 'settings' }));
  await main.evaluate(payload => window.__TAURI_INTERNALS__.invoke('open_tab_window', { payload, x: 120, y: 90, width: null, height: null }), payload);
  await expect.poll(() => detachedWindows().length, { timeout: 20000 }).toBe(1);
  const placed = detachedWindows()[0];
  await placed.waitForLoadState();
  await expect(stripTabs(placed)).toHaveCount(1);
  await expect(stripTabs(placed)).toHaveAttribute('aria-label', 'Settings');
  await expect(placed.locator('.app-settings')).toBeVisible({ timeout: 30000 });
  const [position, scale] = await Promise.all([invoke(placed, 'plugin:window|outer_position', { label: await windowLabel(placed) }), invoke(placed, 'plugin:window|scale_factor', { label: await windowLabel(placed) })]);
  const logical = { x: Math.round(position.x / scale), y: Math.round(position.y / scale) };
  if (Math.abs(logical.x - 120) > 20 || Math.abs(logical.y - 90) > 20) throw new Error(`Detached window opened at ${JSON.stringify(logical)}, expected about {"x":120,"y":90}`);
  console.log('PASS: a dragged-out tab opens its window where it was dropped', logical);
  await placed.getByRole('button', { name: 'Close', exact: true }).click();
  await expect.poll(() => placed.isClosed(), { timeout: 15000 }).toBe(true);

  expect(errors).toEqual([]);
  console.log('PASS: no page errors');
} finally {
  if (browser) {
    const page = browser.contexts()[0]?.pages()[0];
    if (page) await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' })).catch(() => {});
    await browser.close().catch(() => {});
  }
  if (child.exitCode === null) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
}
