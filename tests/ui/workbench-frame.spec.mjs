import { expect, test } from '@playwright/test';
import { installBackend, openFixture, showApp } from './backend.mjs';

/**
 * The workbench frame, VS Code's: every application is a rounded panel inset from the window's
 * edges, its side bar a gap from its screens and the status bar a gap below them, flush with
 * the bottom of the window.
 */
const pane = (page) => page.locator('.tab-pane:not(.tab-pane--hidden)');

/** The frame's measures, as the stylesheet names them. */
const frame = (page) =>
  page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    const px = (name) => parseFloat(style.getPropertyValue(name));
    return { inset: px('--frame-inset'), gap: px('--frame-gap'), radius: px('--frame-radius') };
  });

async function setUp(page) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installBackend(page);
  await openFixture(page);
}

test('the Editor floats its file tree, its editor and the status bar on the frame', async ({ page }) => {
  await setUp(page);
  const { inset, gap, radius } = await frame(page);
  const tab = await pane(page).boundingBox();
  const tree = await pane(page).locator('.explorer-screen__tree').boundingBox();
  const editor = await pane(page).locator('.explorer-screen__editor').boundingBox();
  const status = await pane(page).locator('.status-bar').boundingBox();

  // Inset from the window's edges, and from each other.
  expect(tree.x - tab.x).toBeCloseTo(inset, 1);
  expect(tab.x + tab.width - editor.x - editor.width).toBeCloseTo(inset, 1);
  expect(editor.x - tree.x - tree.width).toBeCloseTo(gap, 1);
  // The status bar: a gap below the panels, as wide as the two of them, on the window's bottom edge.
  expect(status.y - tree.y - tree.height).toBeCloseTo(gap, 1);
  expect(status.x).toBe(tree.x);
  expect(status.x + status.width).toBeCloseTo(editor.x + editor.width, 1);
  expect(tab.y + tab.height - status.y - status.height).toBeCloseTo(0, 1);

  for (const panel of ['.explorer-screen__tree', '.explorer-screen__editor', '.status-bar']) {
    expect(await pane(page).locator(panel).evaluate((el) => getComputedStyle(el).borderRadius)).toBe(`${radius}px`);
  }
});

test("the Editor's file tabs are VS Code's: the active one continues into the editor", async ({ page }) => {
  await setUp(page);
  await pane(page).getByText('package.json', { exact: true }).first().click();
  const bar = pane(page).locator('.explorer-tabs');
  await expect(bar.locator('.explorer-tab--active')).toBeVisible();

  const colors = await bar.evaluate((el) => {
    const color = (node) => getComputedStyle(node).backgroundColor;
    return {
      bar: color(el),
      frame: color(el.closest('.app-shell')),
      tab: color(el.querySelector('.explorer-tab--active')),
      editor: color(el.closest('.explorer-screen__editor')),
    };
  });
  // The bar takes the frame's colour and the active tab the editor's, so that the tab
  // continues into the editor; it is rounded on top, with no line of its own below.
  expect(colors.bar).toBe(colors.frame);
  expect(colors.tab).toBe(colors.editor);
  expect(colors.tab).not.toBe(colors.bar);
  const active = bar.locator('.explorer-tab--active');
  const { radius } = await frame(page);
  expect(await active.evaluate((el) => getComputedStyle(el).borderRadius)).toBe(`${radius}px ${radius}px 0px 0px`);
});

test('Github floats its side bar and its screen the same way', async ({ page }) => {
  await setUp(page);
  await showApp(page, 'Github');
  const { inset, gap } = await frame(page);
  const tab = await pane(page).boundingBox();
  const side = await pane(page).locator('.nav-sidebar').boundingBox();
  const main = await pane(page).locator('.github-app__main').boundingBox();
  const status = await pane(page).locator('.status-bar').boundingBox();

  expect(side.x - tab.x).toBeCloseTo(inset, 1);
  expect(tab.x + tab.width - main.x - main.width).toBeCloseTo(inset, 1);
  expect(main.x - side.x - side.width).toBeCloseTo(gap, 1);
  expect(status.y - side.y - side.height).toBeCloseTo(gap, 1);
  expect(tab.y + tab.height - status.y - status.height).toBeCloseTo(0, 1);
});
