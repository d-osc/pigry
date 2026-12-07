import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activateTab,
  closeOtherTabs,
  closeTab,
  closeTabsAfter,
  decodeTabPayload,
  encodeTabPayload,
  firstSession,
  moveTab,
  openTab,
  replaceTab,
  restoreSession,
  reusableTab,
  serializeSession,
  sessionOf,
  setPageWorkspace,
  setSection,
  setTabRepo,
  tabTitle,
  WORKSPACE_PICKER,
} from '../src/app/tabs/tabSession.ts';
import { SINGLETON_APPS } from '../src/app/tabs/applications.ts';

const counter = () => { let n = 0; return () => `t${++n}`; };
const ids = counter();
const editor = () => ({ id: ids(), kind: 'app', app: 'editor' });
const settings = () => ({ id: ids(), kind: 'app', app: 'settings' });
const github = section => ({ id: ids(), kind: 'app', app: 'github', section });
const page = () => ({ id: ids(), kind: 'newtab' });
const open = (session, tab) => openTab(session, tab, { singletons: SINGLETON_APPS });
const replace = (session, id, tab) => replaceTab(session, id, tab, { singletons: SINGLETON_APPS });
const titles = session => session.tabs.map(tab => tabTitle(tab));

test('a new tab shows the application it launched in place, keeping its position', () => {
  const first = github('pull-requests');
  const launcher = page();
  const session = activateTab(open(open(sessionOf([first]), launcher), settings()), launcher.id);
  const next = replace(session, launcher.id, editor());
  assert.deepEqual(next.tabs.map(tab => tab.app), ['github', 'editor', 'settings']);
  assert.equal(next.activeId, next.tabs[1].id);
});

test('a window without saved tabs opens the Editor and Github, the chosen one in front', () => {
  const editorFirst = firstSession('explorer', counter());
  assert.deepEqual(editorFirst.tabs.map(tab => [tab.app, tab.section]), [['editor', undefined], ['github', 'working-changes']]);
  assert.equal(editorFirst.activeId, editorFirst.tabs[0].id);
  assert.deepEqual(editorFirst.mounted, [editorFirst.tabs[0].id]);
  const graphFirst = firstSession('commit-graph', counter());
  assert.equal(graphFirst.tabs[1].section, 'commit-graph');
  assert.equal(graphFirst.activeId, graphFirst.tabs[1].id);
  assert.deepEqual(graphFirst.mounted, [graphFirst.tabs[1].id]);
});

test('a singleton application opens once per window and is focused when opened again', () => {
  const first = editor();
  const session = open(open(sessionOf([]), first), github('issues'));
  const again = open(session, editor());
  assert.equal(again.tabs.length, 2);
  assert.equal(again.activeId, first.id);
  const third = open(session, settings());
  const twice = open(third, settings());
  assert.equal(twice.tabs.length, 3);
  assert.equal(twice.tabs.filter(tab => tab.app === 'settings').length, 1);
});

test('launching an application that is already open replaces the new-tab page with its tab', () => {
  const [existing, launcher] = [editor(), page()];
  const session = activateTab(open(sessionOf([existing]), launcher), launcher.id);
  const next = replace(session, launcher.id, editor());
  assert.deepEqual(next.tabs, [existing]);
  assert.equal(next.activeId, existing.id);
});

test('the Github application may have several tabs, one per screen', () => {
  const session = open(open(sessionOf([]), github('pull-requests')), github('actions'));
  assert.equal(session.tabs.length, 2);
  assert.deepEqual(titles(session), ['Pull requests – Github', 'Actions – Github']);
});

test('closing the visible tab shows its right neighbour, then its left one', () => {
  const tabs = [editor(), github('issues'), settings()];
  const left = closeTab(activateTab(sessionOf(tabs), tabs[0].id), tabs[0].id);
  assert.equal(left.activeId, tabs[1].id);
  const right = closeTab(activateTab(sessionOf(tabs), tabs[1].id), tabs[1].id);
  assert.equal(right.activeId, tabs[2].id);
  const background = closeTab(activateTab(sessionOf(tabs), tabs[2].id), tabs[0].id);
  assert.equal(background.activeId, tabs[2].id);
  const only = editor();
  const last = closeTab(sessionOf([only]), only.id);
  assert.deepEqual(last.tabs, []);
  assert.equal(last.activeId, null);
  assert.deepEqual(last.mounted, []);
});

test('a tab that was shown stays mounted while another one is visible', () => {
  const [first, second] = [editor(), github('issues')];
  // Both were visible for a moment, so both keep their content in the background.
  const session = activateTab(open(sessionOf([first]), second), first.id);
  assert.deepEqual(session.mounted, [first.id, second.id]);
  const switched = activateTab(session, second.id);
  assert.deepEqual(switched.mounted, [first.id, second.id]);
  assert.deepEqual(closeTab(switched, second.id).mounted, [first.id]);
  assert.deepEqual(closeTab(closeTab(switched, second.id), first.id).mounted, []);
});

test('tabs reorder by clamped index and a missing tab leaves the strip alone', () => {
  const tabs = [editor(), github('issues'), settings()];
  const session = sessionOf(tabs, tabs[0].id);
  const moved = moveTab(session, tabs[2].id, 0);
  assert.deepEqual(moved.tabs.map(tab => tab.app), ['settings', 'editor', 'github']);
  assert.equal(moved.activeId, tabs[0].id);
  assert.deepEqual(moveTab(session, tabs[0].id, 0), session);
  assert.equal(moveTab(session, tabs[0].id, 99).tabs[2].id, tabs[0].id);
  assert.equal(moveTab(session, 'missing', 1), session);
});

test('closing the rest of the strip keeps the chosen tab and what is left of it', () => {
  const tabs = [editor(), github('issues'), github('actions'), settings()];
  const session = sessionOf(tabs, tabs[2].id);
  // The visible third tab sits right of the second, so it goes too.
  const after = closeTabsAfter(session, tabs[1].id);
  assert.deepEqual(after.tabs.map(tab => tab.id), [tabs[0].id, tabs[1].id]);
  assert.equal(after.activeId, tabs[1].id);
  // The second tab had never been shown; now that it takes over it is.
  assert.deepEqual(after.mounted, [tabs[1].id]);
  // A visible tab to the left stays visible; the last tab has nothing to its right.
  assert.equal(closeTabsAfter(activateTab(session, tabs[0].id), tabs[1].id).activeId, tabs[0].id);
  assert.equal(closeTabsAfter(session, tabs[3].id), session);
  assert.equal(closeTabsAfter(session, 'missing'), session);

  const others = closeOtherTabs(session, tabs[1].id);
  assert.deepEqual(others.tabs.map(tab => tab.id), [tabs[1].id]);
  assert.equal(others.activeId, tabs[1].id);
  assert.deepEqual(others.mounted, [tabs[1].id]);
  assert.equal(closeOtherTabs(session, 'missing'), session);
});

test('a go-to request reuses the visible tab of that application before any other', () => {
  const first = github('issues');
  const second = github('actions');
  const session = activateTab(open(sessionOf([editor(), first]), second), first.id);
  const editorTab = session.tabs[0];
  assert.equal(reusableTab(session, 'github').id, first.id);
  assert.equal(reusableTab(activateTab(session, second.id), 'github').id, second.id);
  assert.equal(reusableTab(activateTab(session, editorTab.id), 'github').id, first.id);
  assert.equal(reusableTab(activateTab(session, editorTab.id), 'editor').id, editorTab.id);
  assert.equal(reusableTab(sessionOf([]), 'github'), undefined);
  assert.equal(setSection(session, first.id, 'releases').tabs[1].section, 'releases');
  assert.equal(setSection(session, 'missing', 'releases'), session);
});

test('strip titles name the screen or file first, like a browser page title', () => {
  assert.equal(tabTitle(page()), 'New tab');
  assert.equal(tabTitle(editor()), 'Editor');
  assert.equal(tabTitle(editor(), 'src/app/App.tsx'), 'App.tsx – Editor');
  assert.equal(tabTitle(settings()), 'Settings');
  assert.equal(tabTitle(github('security')), 'Security and quality – Github');
});

test('a session survives a restart without its new-tab page and with valid screens only', () => {
  const [first, second] = [github('pull-requests'), editor()];
  const session = activateTab(open(open(sessionOf([first]), second), page()), second.id);
  const raw = serializeSession(session);
  const restored = restoreSession(raw, counter());
  assert.deepEqual(restored.tabs.map(tab => [tab.app, tab.section]), [['github', 'pull-requests'], ['editor', undefined]]);
  assert.equal(restored.activeId, restored.tabs[1].id);
  assert.notEqual(restored.activeId, second.id);

  const stale = restoreSession(JSON.stringify({
    version: 1, active: 3, tabs: [
      { app: 'editor' }, { app: 'editor', section: 'nope' }, { app: 'github', section: 'gone' },
      { app: 'github', section: 'wiki' }, { app: 'unknown' }, 'text', null,
    ],
  }), counter());
  assert.deepEqual(stale.tabs.map(tab => [tab.app, tab.section]), [['editor', undefined], ['editor', undefined], ['github', undefined], ['github', 'wiki']]);
  assert.equal(stale.activeId, stale.tabs[3].id);
});

test('corrupt or foreign stored sessions are ignored', () => {
  const nextId = counter();
  for (const raw of ['null', '{', '[]', '42', '{"version":2,"tabs":[]}', '{"version":1,"active":0}', '{"version":1,"tabs":["x"]}']) {
    assert.equal(restoreSession(raw, nextId), null, raw);
  }
  assert.equal(restoreSession(null, nextId), null);
});

test('a detached window boots from the encoded tab and rejects anything else', () => {
  const payload = encodeTabPayload(github('releases'));
  const decoded = decodeTabPayload(payload, counter());
  assert.deepEqual([decoded.app, decoded.section], ['github', 'releases']);
  assert.deepEqual(decodeTabPayload(encodeTabPayload(editor()), counter()).section, undefined);
  // A screen this build no longer has still opens the application, on its first screen.
  const stale = decodeTabPayload(encodeTabPayload(github('removed-screen')), counter());
  assert.deepEqual([stale.app, stale.section], ['github', undefined]);
  for (const bad of [null, '', 'editor', '%7B%22app%22%3A%22nope%22%7D', '%7B%22app%22%3A%22github%22', '%ZZ']) {
    assert.equal(decodeTabPayload(bad, counter()), null, String(bad));
  }
});

test('each tab keeps and persists its own repository path independently', () => {
  const first = { ...editor(), needsWorkspace: true };
  const second = { ...editor(), needsWorkspace: true };
  let session = sessionOf([first, second], first.id);
  session = setTabRepo(session, first.id, '/repos/alpha');
  session = setTabRepo(session, second.id, '/repos/beta');
  assert.equal(session.tabs[0].repoPath, '/repos/alpha');
  assert.equal(session.tabs[0].needsWorkspace, undefined);
  assert.equal(session.tabs[1].repoPath, '/repos/beta');

  const restored = restoreSession(serializeSession(session), counter());
  assert.deepEqual(restored.tabs.map((tab) => [tab.app, tab.repoPath]), [
    ['editor', '/repos/alpha'],
    ['editor', '/repos/beta'],
  ]);

  const detached = decodeTabPayload(encodeTabPayload(session.tabs[1]), counter());
  assert.equal(detached.repoPath, '/repos/beta');
});

test('a new-tab page keeps the repository its applications open in', () => {
  const [editorTab, launcher] = [editor(), page()];
  const session = activateTab(open(sessionOf([editorTab]), launcher), launcher.id);
  // No choice is the user's own workspace.
  assert.equal(session.tabs[1].workspace, undefined);

  const chosen = setPageWorkspace(session, launcher.id, '/repos/alpha');
  assert.equal(chosen.tabs[1].workspace, '/repos/alpha');
  assert.equal(session.tabs[1].workspace, undefined);
  const picker = setPageWorkspace(chosen, launcher.id, WORKSPACE_PICKER);
  assert.equal(picker.tabs[1].workspace, 'picker');

  // Back to the user's own workspace: the page holds no repository again.
  const reset = setPageWorkspace(picker, launcher.id, undefined);
  assert.deepEqual(reset.tabs[1], { id: launcher.id, kind: 'newtab' });

  // The choice again, an application tab or a missing tab leaves the session as it is.
  assert.equal(setPageWorkspace(reset, launcher.id, undefined), reset);
  assert.equal(setPageWorkspace(chosen, launcher.id, '/repos/alpha'), chosen);
  assert.equal(setPageWorkspace(chosen, editorTab.id, '/repos/beta'), chosen);
  assert.equal(setPageWorkspace(chosen, 'missing', '/repos/beta'), chosen);

  // Everything else about the session stays, and the page is still not worth restoring.
  assert.equal(chosen.activeId, session.activeId);
  assert.deepEqual(chosen.mounted, session.mounted);
  assert.deepEqual(restoreSession(serializeSession(chosen), counter()).tabs.map(tab => tab.app), ['editor']);
});
