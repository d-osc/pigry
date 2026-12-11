import { test, expect } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

// A tab dragged out of its strip is followed by the backend, which tells every window where the
// pointer is and where the button is let go (src-tauri/src/tab_drag.rs). The browser preview has
// no pointer to follow, so these tests play the backend: they emit what it would, and read what
// the windows answer.
const EDITOR = expect.stringMatching(/Editor$/);
const WORKING = 'Working changes – Github';
/** The tab of the strip in front. */
const inFront = (page) => page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab', { selected: true });
/** Every tab of the strip, the one being dragged included — it is not shown, but it is still there. */
const tabsIn = (page) => page.locator('[role="tablist"][aria-label="Open tabs"] > [role="tab"]');
/** The tabs of `page`'s strip, once they are `expected`. */
const shown = (page, expected) =>
  expect.poll(() => tabsIn(page).evaluateAll((list) => list.map((tab) => tab.getAttribute('aria-label')))).toEqual(expected);
/** What the backend tells the windows of the app (`pages`), as it does: it names the window an
 * event is for — `target`, none for every window — and each window keeps only what was sent to
 * it, though a listener hears every window unless it is told otherwise. */
const tell = (pages, event, payload, target = null) => Promise.all([pages].flat().map((page) =>
  page.evaluate(([event, payload, target]) => window.testBackend.emit(event, payload, target), [event, payload, target])));
/** The window a detached tab gets. */
const DETACHED = 'tab-1';
/** What a window asked the backend. */
const asks = (page, command) =>
  page.evaluate((command) => window.testBackend.calls.filter((call) => call.cmd === command).map((call) => call.args), command);

/** Presses `tab` and drags it out of the strip; the button stays down. The backend is asked to
 * follow the tab and does: the tab leaves its place, waiting to land. */
async function dragOutOfStrip(page, tab) {
  const box = await tab.boundingBox();
  const before = (await asks(page, 'begin_tab_drag')).length;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 260, { steps: 10 });
  await expect.poll(async () => (await asks(page, 'begin_tab_drag')).length).toBe(before + 1);
  await expect(tab).toBeHidden();
  // What the strip asked the backend to follow is what the backend tells every window.
  const { payload, grabX, grabY } = (await asks(page, 'begin_tab_drag')).at(-1);
  expect(JSON.parse(decodeURIComponent(payload))).toBeTruthy();
  return { payload, grabX, grabY };
}

test.afterEach(async ({ page }) => {
  await expect(page.locator('.error-boundary')).toHaveCount(0);
});

test('a tab dragged out of a window lands in the strip of the window it is let go over', async ({ page }) => {
  await installBackend(page, { tabDrag: true });
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  // The Github tab gets a window of its own…
  const opened = page.context().waitForEvent('page');
  await tabsIn(page).nth(1).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move tab to new window' }).click();
  const popup = await opened;
  await popup.waitForLoadState();
  const windows = [page, popup];
  await shown(popup, [WORKING]);
  await shown(page, [EDITOR]);

  // …and is dragged back out of it.
  const carried = await dragOutOfStrip(popup, tabsIn(popup).first());
  // The pointer is over the other window's strip, past its last tab.
  const move = (where) => ({ x: where === 'page' ? 220 : 0, y: where === 'page' ? 12 : 0, inside: where === 'page', grabX: carried.grabX, grabY: carried.grabY, payload: carried.payload });
  await tell(windows, 'tab-drag-move', move('page'), 'main');
  await tell(windows, 'tab-drag-move', move('popup'), DETACHED);
  // That strip makes room, and shows the tab where it would land; the other one shows nothing.
  await expect(page.locator('.tab-strip__slot')).toBeVisible();
  await expect(page.locator('.tab-strip__ghost')).toHaveText(WORKING);
  await expect(popup.locator('.tab-strip__slot')).toHaveCount(0);
  await expect(popup.locator('.tab-strip__ghost')).toHaveCount(0);
  const [editorBox, slotBox] = await Promise.all([
    tabsIn(page).first().boundingBox(),
    page.locator('.tab-strip__slot').boundingBox(),
  ]);
  expect(slotBox.x).toBeGreaterThanOrEqual(editorBox.x + editorBox.width);
  expect(slotBox.y).toBe(editorBox.y);

  // Let go: the window the tab came from hands it to the window under the pointer…
  await tell(windows, 'tab-drag-release', { target: 'main', own: false }, DETACHED);
  await expect.poll(async () => (await asks(popup, 'resolve_tab_drag')).map((args) => args.outcome)).toEqual(['merge']);
  // …which takes it and says so — and only then does the first window let it go. It is told the
  // same, and takes nothing: the news is for the other window.
  await tell(windows, 'tab-dropped', { payload: carried.payload }, 'main');
  await shown(page, [EDITOR, WORKING]);
  await expect(inFront(page)).toHaveAttribute('aria-label', WORKING);
  await expect(page.locator('.tab-pane:not(.tab-pane--hidden) .status-bar')).toBeVisible();
  await expect.poll(async () => (await asks(page, 'answer_tab_drop')).map((args) => args.accepted)).toEqual([true]);
  expect(await asks(popup, 'answer_tab_drop')).toEqual([]);
  await shown(popup, [WORKING]);
  await expect(tabsIn(popup).first()).toBeHidden();
  await tell(windows, 'tab-drag-taken', null, DETACHED);
  await shown(popup, []);

  // The drag is over for every window.
  await popup.mouse.up();
  await tell(windows, 'tab-drag-end', null);
  await expect(page.locator('.tab-strip__slot')).toHaveCount(0);
  await expect(page.locator('.tab-strip__ghost')).toHaveCount(0);
});

test('a tab let go over the strip it came from goes back where the pointer is', async ({ page }) => {
  await installBackend(page, { tabDrag: true });
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  const carried = await dragOutOfStrip(page, tabsIn(page).nth(1));
  await shown(page, [EDITOR, WORKING]);

  // Over its own strip, before the Editor tab: that is where it would land.
  const track = await page.locator('.tab-strip__track').boundingBox();
  await tell(page, 'tab-drag-move', { x: track.x + 4, y: 12, inside: true, grabX: carried.grabX, grabY: carried.grabY, payload: carried.payload }, 'main');
  const slot = page.locator('.tab-strip__slot');
  await expect(slot).toBeVisible();
  expect(Math.round((await slot.boundingBox()).x)).toBe(Math.round(track.x));
  await expect(page.locator('.tab-strip__ghost')).toHaveText(WORKING);

  // Let go there: it goes back into its strip, nowhere else — and, as before the drag, not in front.
  expect(await asks(page, 'resolve_tab_drag')).toEqual([]);
  await tell(page, 'tab-drag-release', { target: 'main', own: true }, 'main');
  await shown(page, [WORKING, EDITOR]);
  await expect(inFront(page)).toHaveAttribute('aria-label', EDITOR);
  await expect.poll(async () => (await asks(page, 'resolve_tab_drag')).map((args) => args.outcome)).toEqual(['cancel']);
  await page.mouse.up();
  await tell(page, 'tab-drag-end');
  await expect(slot).toHaveCount(0);
  await expect(page.locator('.tab-strip__ghost')).toHaveCount(0);
  // The tab is a tab again.
  await tabsIn(page).first().click();
  await expect(inFront(page)).toHaveAttribute('aria-label', WORKING);
});

test('a tab let go over no window gets a window of its own, and is still there when none opens', async ({ page }) => {
  await installBackend(page, { tabDrag: true });
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();

  // The window cannot be opened: the tab never left, and it is said why.
  const carried = await dragOutOfStrip(page, tabsIn(page).nth(1));
  const away = (drag) => ({ x: 0, y: 0, inside: false, grabX: drag.grabX, grabY: drag.grabY, payload: drag.payload });
  await tell(page, 'tab-drag-move', away(carried), 'main');
  await page.evaluate(() => { window.testBackend.failures.resolve_tab_drag = 'The window could not be created.'; });
  await tell(page, 'tab-drag-release', { target: null, own: false }, 'main');
  await expect(page.getByText('The tab could not be dropped: The window could not be created.')).toBeVisible();
  await expect(tabsIn(page).nth(1)).toBeVisible();
  await shown(page, [EDITOR, WORKING]);
  await page.mouse.up();
  await tell(page, 'tab-drag-end', null);

  // A window can be opened, and only once it is does the tab leave.
  await page.evaluate(() => {
    delete window.testBackend.failures.resolve_tab_drag;
    window.testBackend.delay.resolve_tab_drag = 700;
  });
  const again = await dragOutOfStrip(page, tabsIn(page).nth(1));
  expect(again.payload).toBe(carried.payload);
  await tell(page, 'tab-drag-move', away(again), 'main');
  await tell(page, 'tab-drag-release', { target: null, own: false }, 'main');
  // The backend is opening the window; the tab waits, and the drag ending changes nothing yet.
  await expect.poll(async () => (await asks(page, 'resolve_tab_drag')).length).toBe(2);
  await tell(page, 'tab-drag-end', null);
  await expect(tabsIn(page).nth(1)).toBeHidden();
  await shown(page, [EDITOR, WORKING]);
  await shown(page, [EDITOR]);
  expect((await asks(page, 'resolve_tab_drag')).map((args) => args.outcome)).toEqual(['window', 'window']);
  await page.mouse.up();
  await expect(page.locator('.tab-strip__ghost')).toHaveCount(0);
});

test('an Editor with unsaved files is asked about before it leaves its window', async ({ page }) => {
  await installBackend(page, { entries: ['alpha.ts'], tabDrag: true });
  await openFixture(page);
  const pane = page.locator('.tab-pane:not(.tab-pane--hidden)');
  await pane.locator('.tree-row[data-path="alpha.ts"]').click();
  await pane.locator('.editor-pane__editor .monaco-editor .view-lines').first().click();
  await page.keyboard.press('Control+End');
  // insertText skips Monaco's suggest widget, which would eat keystrokes.
  await page.keyboard.insertText('UNSAVED_EDIT();');
  await expect(pane.locator('.editor-pane__dirty')).toBeVisible();

  /** Drags the Editor out of its strip again and lets it go where `release` says. What the
   * window answers to the question about its unsaved file is said by `answer`. */
  const letGo = async (release, answer) => {
    const carried = await dragOutOfStrip(page, tabsIn(page).first());
    await tell(page, 'tab-drag-move', { x: 0, y: 0, inside: false, grabX: carried.grabX, grabY: carried.grabY, payload: carried.payload }, 'main');
    const question = page.waitForEvent('dialog');
    // The page stands still behind the question, so this is not waited for before it is answered.
    const told = tell(page, 'tab-drag-release', release, 'main');
    const dialog = await question;
    expect(dialog.message()).toBe('The Editor has 1 unsaved file. Close it anyway?');
    await dialog[answer]();
    await told;
    await page.mouse.up();
    await tell(page, 'tab-drag-end', null);
  };

  // Over no window, and over another window: not said to go — it stays, unsaved file and all.
  await letGo({ target: null, own: false }, 'dismiss');
  await letGo({ target: DETACHED, own: false }, 'dismiss');
  await expect.poll(async () => (await asks(page, 'resolve_tab_drag')).map((args) => args.outcome)).toEqual(['cancel', 'cancel']);
  await expect(tabsIn(page).first()).toBeVisible();
  await expect(pane.locator('.editor-pane__dirty')).toBeVisible();

  // Said to go: a window of its own.
  await letGo({ target: null, own: false }, 'accept');
  await expect.poll(async () => (await asks(page, 'resolve_tab_drag')).map((args) => args.outcome)).toEqual(['cancel', 'cancel', 'window']);
  await shown(page, [WORKING]);
  await expect(page.locator('.tab-strip__ghost')).toHaveCount(0);
});

test('a window that already has the one tab of an application does not take a second one', async ({ page }) => {
  await installBackend(page, { tabDrag: true });
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  // The Editor gets a window of its own, and the first window opens another Editor.
  const opened = page.context().waitForEvent('page');
  await tabsIn(page).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move tab to new window' }).click();
  const popup = await opened;
  await popup.waitForLoadState();
  await shown(popup, [EDITOR]);
  await page.keyboard.press('Control+t');
  await page.locator('.home__app[data-app="editor"]').click();
  await shown(page, [WORKING, EDITOR]);

  // The first Editor is dragged over the first window and let go there.
  const carried = await dragOutOfStrip(popup, tabsIn(popup).first());
  const windows = [page, popup];
  await tell(windows, 'tab-drag-move', { x: 220, y: 12, inside: true, grabX: carried.grabX, grabY: carried.grabY, payload: carried.payload }, 'main');
  await tell(windows, 'tab-drag-move', { x: 0, y: 0, inside: false, grabX: carried.grabX, grabY: carried.grabY, payload: carried.payload }, DETACHED);
  await tell(windows, 'tab-drag-release', { target: 'main', own: false }, DETACHED);
  await tell(windows, 'tab-dropped', { payload: carried.payload }, 'main');
  await expect.poll(async () => (await asks(page, 'answer_tab_drop')).map((args) => args.accepted)).toEqual([false]);
  await expect(page.getByText('is already open in this window, so the tab stays where it was.')).toBeVisible();

  // The window keeps its Editor; the tab stays in the window it came from.
  await shown(page, [WORKING, EDITOR]);
  await popup.mouse.up();
  await tell(windows, 'tab-drag-end', null);
  await shown(popup, [EDITOR]);
  await expect(tabsIn(popup).first()).toBeVisible();
  await expect(page.locator('.tab-strip__slot')).toHaveCount(0);
});

test('a window takes no notice of what the backend tells another window', async ({ page }) => {
  await installBackend(page, { tabDrag: true });
  await openFixture(page);
  await expect(page.locator('.monaco-editor').first()).toBeVisible();

  // Another window drags a Github tab, and lets it go over a third window: the pointer is over
  // that third window's strip as far as its news goes…
  const payload = encodeURIComponent(JSON.stringify({ app: 'github', section: 'working-changes', repoPath: '/fixtures/workspace' }));
  await tell(page, 'tab-drag-move', { x: 220, y: 12, inside: true, grabX: 60, grabY: 18, payload }, 'tab-2');
  await tell(page, 'tab-drag-release', { target: 'tab-2', own: false }, DETACHED);
  await tell(page, 'tab-dropped', { payload }, 'tab-2');
  await tell(page, 'tab-drag-taken', null, DETACHED);
  await tell(page, 'tab-drag-end', null);

  // …which is no business of this one: nothing lands here, nothing is asked of the backend.
  await shown(page, [EDITOR, WORKING]);
  for (const command of ['answer_tab_drop', 'resolve_tab_drag', 'begin_tab_drag']) expect(await asks(page, command)).toEqual([]);
  await expect(page.locator('.tab-strip__slot')).toHaveCount(0);
  await expect(page.locator('.tab-strip__ghost')).toHaveCount(0);
  await expect(tabsIn(page).nth(1)).toBeVisible();
});
