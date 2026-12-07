import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

/**
 * File tabs drag the VS Code way: along a strip a tab takes the place of the pointer; dropped
 * on the side of an editor it opens in a group of its own there, on the middle of an editor
 * it joins that group.
 */
const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
const groups = (page) => pane(page).locator('.explorer-screen__editor-col');
const group = (page, index) => groups(page).nth(index);
const strip = (page, index) => group(page, index).locator('.explorer-tabs');
const tab = (page, index, path) => group(page, index).locator(`.explorer-tab[data-path="${path}"]`);
const tabPaths = (page, index) => group(page, index).locator('.explorer-tab').evaluateAll((tabs) => tabs.map((element) => element.dataset.path));
const lines = (page, index) => strip(page, index).locator('.explorer-tabs__drop');
const lit = (page, index) => group(page, index).locator('.explorer-screen__drop-zone--active');
const overlays = (page) => pane(page).locator('.explorer-screen__drop');

/** Presses `locator` and moves twice: Chromium starts a drag on the second move. */
async function grab(page, locator) {
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 14, box.y + box.height / 2 + 6);
  await page.mouse.move(box.x + box.width / 2 + 28, box.y + box.height / 2 + 8);
}

/** Carries the drag on to a point of `box`, a fraction into it. */
async function carry(page, box, fx, fy) {
  const x = box.x + box.width * fx;
  const y = box.y + box.height * fy;
  await page.mouse.move(x - 4, y - 3);
  await page.mouse.move(x, y);
}

async function openFiles(page, ...names) {
  for (const name of names) await pane(page).getByRole('button', { name, exact: true }).click();
  // The last one opened is the selected tab of the first group.
  await expect(group(page, 0).locator('.explorer-tab--active')).toHaveAttribute('data-path', names[names.length - 1]);
}

async function setUp(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackend(page, { entries: ['alpha.ts', 'beta.ts', 'gamma.ts', 'delta.ts'] });
  await openFixture(page);
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('a tab dragged along the strip takes the place of the pointer', async ({ page }) => {
  await setUp(page);
  await openFiles(page, 'alpha.ts', 'beta.ts', 'gamma.ts');
  expect(await tabPaths(page, 0)).toEqual(['alpha.ts', 'beta.ts', 'gamma.ts']);

  // While the drag is on, the tab is out of its strip and a line marks where it would go.
  await grab(page, tab(page, 0, 'gamma.ts'));
  const alpha = await tab(page, 0, 'alpha.ts').boundingBox();
  await carry(page, alpha, 0.1, 0.5);
  await expect(tab(page, 0, 'gamma.ts')).toBeHidden();
  await expect(strip(page, 0).locator('.explorer-tab:visible')).toHaveCount(2);
  await expect(lines(page, 0)).toHaveCount(1);
  const front = await lines(page, 0).boundingBox();
  expect(Math.abs(front.x - alpha.x)).toBeLessThan(2);

  // Before the second of the others.
  const beta = await tab(page, 0, 'beta.ts').boundingBox();
  await carry(page, beta, 0.2, 0.5);
  await expect(lines(page, 0)).toHaveCount(1);
  const between = await lines(page, 0).boundingBox();
  expect(between.x).toBeGreaterThan(alpha.x + alpha.width - 1);
  expect(between.x + between.width).toBeLessThan(beta.x + 1);

  // Past the last of the others is where it came from: nothing is offered there, and let
  // go there it is back where it was, still the selected tab.
  await carry(page, beta, 0.9, 0.5);
  await expect(lines(page, 0)).toHaveCount(0);
  await expect(pane(page).locator('.explorer-screen__drop--active')).toHaveCount(0);
  await page.mouse.up();
  expect(await tabPaths(page, 0)).toEqual(['alpha.ts', 'beta.ts', 'gamma.ts']);
  await expect(tab(page, 0, 'gamma.ts')).toBeVisible();
  await expect(tab(page, 0, 'gamma.ts')).toHaveAttribute('aria-selected', 'true');

  // Dropped before the second one, it takes that place.
  await grab(page, tab(page, 0, 'gamma.ts'));
  await carry(page, beta, 0.2, 0.5);
  await page.mouse.up();
  expect(await tabPaths(page, 0)).toEqual(['alpha.ts', 'gamma.ts', 'beta.ts']);

  // Dropped at the front instead, it leads the strip.
  await grab(page, tab(page, 0, 'gamma.ts'));
  await carry(page, alpha, 0.1, 0.5);
  await page.mouse.up();
  expect(await tabPaths(page, 0)).toEqual(['gamma.ts', 'alpha.ts', 'beta.ts']);
  await expect(lines(page, 0)).toHaveCount(0);
  await expect(overlays(page)).toHaveCount(0);
});

test('a tab dropped on the side of its editor opens in a group of its own beside it', async ({ page }) => {
  await setUp(page);
  await openFiles(page, 'alpha.ts', 'beta.ts');

  await grab(page, tab(page, 0, 'beta.ts'));
  const editor = await group(page, 0).boundingBox();
  await carry(page, editor, 0.9, 0.6);
  // The third of the editor under the pointer lights up, and the other two with it.
  await expect(group(page, 0).locator('.explorer-screen__drop')).toHaveClass(/explorer-screen__drop--active/);
  await expect(group(page, 0).locator('.explorer-screen__drop-zone')).toHaveCount(3);
  await expect(lit(page, 0)).toHaveCount(1);
  const zone = await lit(page, 0).boundingBox();
  expect(zone.x).toBeGreaterThan(editor.x + editor.width * 0.6);
  expect(editor.x + editor.width - (zone.x + zone.width)).toBeLessThan(12);

  await page.mouse.up();
  await expect(groups(page)).toHaveCount(2);
  expect(await tabPaths(page, 0)).toEqual(['alpha.ts']);
  expect(await tabPaths(page, 1)).toEqual(['beta.ts']);
  // The new group takes half of the editor it split, and is the focused one.
  const [left, right] = [await group(page, 0).boundingBox(), await group(page, 1).boundingBox()];
  expect(right.width / left.width).toBeCloseTo(1, 1);
  await expect(group(page, 1)).toHaveClass(/explorer-screen__editor-col--focused/);
  await expect(overlays(page)).toHaveCount(0);
});

test('the side of another group splits it there, and the middle of it takes the tab in', async ({ page }) => {
  await setUp(page);
  await openFiles(page, 'alpha.ts', 'beta.ts', 'gamma.ts');

  // Before its own group, the others staying in it: the tab opens in a group of its own.
  await grab(page, tab(page, 0, 'beta.ts'));
  const first = await group(page, 0).boundingBox();
  await carry(page, first, 0.1, 0.5);
  await expect(lit(page, 0)).toHaveCount(1);
  expect((await lit(page, 0).boundingBox()).x).toBeLessThan(first.x + first.width / 2);
  await page.mouse.up();
  await expect(groups(page)).toHaveCount(2);
  expect(await tabPaths(page, 0)).toEqual(['beta.ts']);
  expect(await tabPaths(page, 1)).toEqual(['alpha.ts', 'gamma.ts']);

  // The middle of the other group: the tab joins it at the end of its strip, and the group
  // it leaves folds away.
  await grab(page, tab(page, 0, 'beta.ts'));
  const second = await group(page, 1).boundingBox();
  await carry(page, second, 0.5, 0.5);
  await expect(group(page, 1).locator('.explorer-screen__drop--active')).toHaveCount(1);
  await expect(lit(page, 1)).toHaveCount(1);
  const middle = await lit(page, 1).boundingBox();
  expect(middle.x).toBeGreaterThan(second.x + second.width * 0.3);
  expect(middle.x + middle.width).toBeLessThan(second.x + second.width * 0.7);
  await page.mouse.up();
  await expect(groups(page)).toHaveCount(1);
  expect(await tabPaths(page, 0)).toEqual(['alpha.ts', 'gamma.ts', 'beta.ts']);
  await expect(tab(page, 0, 'beta.ts')).toHaveAttribute('aria-selected', 'true');
});

test('a tab dropped on another group’s strip takes a place among its tabs', async ({ page }) => {
  await setUp(page);
  await openFiles(page, 'alpha.ts', 'beta.ts');

  await grab(page, tab(page, 0, 'beta.ts'));
  await carry(page, await group(page, 0).boundingBox(), 0.9, 0.6);
  await page.mouse.up();
  await expect(groups(page)).toHaveCount(2);

  // A file opened now goes to the focused group, the new one.
  await pane(page).getByRole('button', { name: 'gamma.ts', exact: true }).click();
  expect(await tabPaths(page, 1)).toEqual(['beta.ts', 'gamma.ts']);

  // From the first group into the second one, before its first tab; with nothing left in
  // the first, it folds away.
  await grab(page, tab(page, 0, 'alpha.ts'));
  const before = await tab(page, 1, 'beta.ts').boundingBox();
  await carry(page, before, 0.1, 0.5);
  await expect(tab(page, 0, 'alpha.ts')).toBeHidden();
  await expect(lines(page, 1)).toHaveCount(1);
  await expect(lit(page, 1)).toHaveCount(0);
  await page.mouse.up();
  await expect(groups(page)).toHaveCount(1);
  expect(await tabPaths(page, 0)).toEqual(['alpha.ts', 'beta.ts', 'gamma.ts']);
  await expect(tab(page, 0, 'alpha.ts')).toHaveAttribute('aria-selected', 'true');
});

test('nothing is offered where the drop would change nothing, and a drop elsewhere puts the tab back', async ({ page }) => {
  await setUp(page);
  await openFiles(page, 'alpha.ts');

  // Alone in its group, a tab has no side to split off to.
  await grab(page, tab(page, 0, 'alpha.ts'));
  await carry(page, await group(page, 0).boundingBox(), 0.95, 0.5);
  await expect(pane(page).locator('.explorer-screen__drop--active')).toHaveCount(0);
  await page.mouse.up();
  await expect(groups(page)).toHaveCount(1);
  expect(await tabPaths(page, 0)).toEqual(['alpha.ts']);

  // Dropped outside the editor, the tab is back in its strip and nothing stays on screen.
  await grab(page, tab(page, 0, 'alpha.ts'));
  await page.mouse.move(150, 500);
  await page.mouse.move(160, 510);
  await expect(tab(page, 0, 'alpha.ts')).toBeHidden();
  await page.mouse.up();
  await expect(tab(page, 0, 'alpha.ts')).toBeVisible();
  await expect(overlays(page)).toHaveCount(0);
  expect(await tabPaths(page, 0)).toEqual(['alpha.ts']);

  // Three groups fill the row, one of them with two tabs.
  await openFiles(page, 'beta.ts', 'gamma.ts', 'delta.ts');
  for (const [path, side] of [['beta.ts', 0.95], ['gamma.ts', 0.05]]) {
    await grab(page, tab(page, 0, path));
    await carry(page, await group(page, 0).boundingBox(), side, 0.5);
    await page.mouse.up();
  }
  await expect(groups(page)).toHaveCount(3);
  expect(await Promise.all([0, 1, 2].map((index) => tabPaths(page, index)))).toEqual([['gamma.ts'], ['alpha.ts', 'delta.ts'], ['beta.ts']]);
  // A tab that leaves others behind has no side to split off to…
  await grab(page, tab(page, 1, 'alpha.ts'));
  await carry(page, await group(page, 2).boundingBox(), 0.05, 0.5);
  await expect(pane(page).locator('.explorer-screen__drop--active')).toHaveCount(0);
  // …the middle still takes it in.
  await carry(page, await group(page, 2).boundingBox(), 0.5, 0.5);
  await expect(group(page, 2).locator('.explorer-screen__drop--active')).toHaveCount(1);
  await page.mouse.up();
  await expect(groups(page)).toHaveCount(3);
  expect(await Promise.all([0, 1, 2].map((index) => tabPaths(page, index)))).toEqual([['gamma.ts'], ['delta.ts'], ['beta.ts', 'alpha.ts']]);
});
