import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');
/** The places and widths of the Editor's body, the Files panel, the editor and the handle between them. */
const measure = async (page) => {
  const box = async (locator) => locator.boundingBox();
  const [body, tree, editor, handle] = await Promise.all([
    box(pane(page).locator('.explorer-screen__body')),
    box(pane(page).locator('.explorer-screen__tree')),
    box(pane(page).locator('.explorer-screen__editor')),
    box(pane(page).getByRole('separator', { name: 'Resize file tree' })),
  ]);
  return { body, tree, editor, handle };
};

/** Drags the handle between the Files panel and the editor to `x`. */
async function drag(page, x) {
  const box = await pane(page).getByRole('separator', { name: 'Resize file tree' }).boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, box.y + box.height / 2, { steps: 10 });
  await page.mouse.up();
}

test('the Files panel grows as far as it is dragged, with no fixed limit — the editor keeps a strip of its own', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await installBackend(page);
  await openFixture(page);
  await expect(page.locator('.file-tree').first()).toBeVisible();
  expect((await measure(page)).tree.width).toBe(288);

  // Far to the right: far beyond the 440px it stopped at, almost the whole window.
  await drag(page, 1590);
  let now = await measure(page);
  expect(now.tree.width).toBeGreaterThan(1000);
  expect(now.editor.width).toBeGreaterThanOrEqual(239);
  // The frame's gap (4px) is all that is between the panel and the editor.
  expect(Math.abs(now.tree.width + now.editor.width + 4 - now.body.width)).toBeLessThan(2);

  // A window made narrower: the panel gives way, so the editor keeps its strip and the handle stays within reach.
  await page.setViewportSize({ width: 900, height: 700 });
  now = await measure(page);
  expect(now.editor.width).toBeGreaterThanOrEqual(239);
  expect(now.tree.width).toBeLessThan(700);
  expect(now.handle.x + now.handle.width).toBeLessThanOrEqual(900);
  expect(await pane(page).getByRole('separator', { name: 'Resize file tree' }).isVisible()).toBe(true);

  // Widened again, the panel is as wide as it was dragged.
  await page.setViewportSize({ width: 1600, height: 1000 });
  expect((await measure(page)).tree.width).toBeGreaterThan(1000);

  // Far to the left it stops at a readable minimum.
  await drag(page, 2);
  expect((await measure(page)).tree.width).toBe(200);
});
