import test from 'node:test';
import assert from 'node:assert/strict';
import { launchAppId, launchNames, unknownAppMessage } from '../src/app/launch.ts';
import {
  launchSession,
  serializeSession,
  sessionOf,
  tabTitle,
} from '../src/app/tabs/tabSession.ts';

const counter = () => { let n = 0; return () => `t${++n}`; };
/** Every tab as "title @ repository", or "New tab: <repository chosen>". */
const listing = (session) => session.tabs.map((tab) => (tab.kind === 'newtab' ? `New tab: ${tab.workspace}` : `${tabTitle(tab)} @ ${tab.repoPath}`));
const front = (session) => listing(session)[session.tabs.findIndex((tab) => tab.id === session.activeId)];
const savedFrom = (tabs) => serializeSession(sessionOf(tabs));

test('every name of the command line opens its application', () => {
  const named = {
    code: 'editor', git: 'github', chat: 'copilot', diagram: 'diagram', design: 'design', drawing: 'drawing',
    '3d-model': 'model3d', 'game-engine': 'gameengine', 'the-movie': 'the-movie', 'video-editor': 'videoeditor',
    'audio-editor': 'audioeditor', sheet: 'sheet', docs: 'docs', slides: 'slides', pdf: 'pdf', 'pdf-editor': 'pdf', note: 'notes',
    'novel-maker': 'novel', 'restful-api': 'api', board: 'board', 'e2e-testing': 'e2e', report: 'reports', browser: 'browser',
  };
  for (const [name, app] of Object.entries(named)) {
    assert.equal(launchAppId(name), app, name);
    assert.ok(launchNames().includes(name), name);
  }
  // Other spellings, and an application's own id.
  assert.equal(launchAppId('notes'), 'notes');
  assert.equal(launchAppId('reports'), 'reports');
  assert.equal(launchAppId('model3d'), 'model3d');
  assert.equal(launchAppId('e2e'), 'e2e');
  // No application at all, one that is not opened from the command line, or a name inherited by every object.
  for (const none of ['', 'nope', 'constructor', 'settings', 'extensions', '__proto__']) {
    assert.equal(launchAppId(none), null, none);
  }
  assert.equal(unknownAppMessage('doc'), 'Unknown application "--doc". The applications are: code, git, chat, diagram, design, drawing, 3d-model, game-engine, the-movie, video-editor, audio-editor, sheet, docs, slides, pdf, pdf-editor, note, novel-maker, restful-api, board, e2e-testing, report, browser.');
});

test('pigry <folder>: the new-tab page with that repository chosen', () => {
  const session = launchSession(null, '/repos/alpha', null, counter(), 'explorer');
  assert.deepEqual(listing(session), ['New tab: /repos/alpha']);
  // The saved tabs are not what was asked for.
  const saved = savedFrom([{ id: 'a', kind: 'app', app: 'editor', repoPath: '/repos/other' }]);
  assert.deepEqual(listing(launchSession(null, '/repos/alpha', saved, counter(), 'explorer')), ['New tab: /repos/alpha']);
});

test('pigry <folder> --<application>: any application but the Editor and Github opens alone', () => {
  for (const app of ['docs', 'copilot', 'diagram', 'the-movie']) {
    const session = launchSession(app, '/repos/alpha', null, counter(), 'explorer');
    assert.deepEqual(listing(session).map((item) => item.replace(/ @ .*$/, '')), [tabTitle({ id: 'x', kind: 'app', app })], app);
    assert.equal(front(session), `${tabTitle({ id: 'x', kind: 'app', app })} @ /repos/alpha`, app);
    assert.equal(session.activeId, session.tabs[0].id);
  }
});

test('pigry <folder> --code and --git: the Editor and Github open on it, the one asked for in front', () => {
  const code = launchSession('editor', '/repos/alpha', null, counter(), 'explorer');
  assert.deepEqual(listing(code), ['Editor @ /repos/alpha', 'Working changes – Github @ /repos/alpha']);
  assert.equal(front(code), 'Editor @ /repos/alpha');

  const git = launchSession('github', '/repos/alpha', null, counter(), 'explorer');
  assert.deepEqual(listing(git), ['Editor @ /repos/alpha', 'Working changes – Github @ /repos/alpha']);
  assert.equal(front(git), 'Working changes – Github @ /repos/alpha');

  // The start screen setting names the Github screen.
  const graph = launchSession('github', '/repos/alpha', null, counter(), 'commit-graph');
  assert.deepEqual(listing(graph), ['Editor @ /repos/alpha', 'Commit graph – Github @ /repos/alpha']);
  assert.equal(front(graph), 'Commit graph – Github @ /repos/alpha');
});

test('with saved tabs, the Editor and Github asked for open on the folder given', () => {
  // Tabs saved before each tab had its own folder get this one.
  const bare = savedFrom([{ id: 'a', kind: 'app', app: 'editor' }, { id: 'b', kind: 'app', app: 'docs', repoPath: '/repos/other' }]);
  const filled = launchSession('editor', '/repos/alpha', bare, counter(), 'explorer');
  assert.deepEqual(listing(filled), ['Editor @ /repos/alpha', 'Docs @ /repos/other']);
  assert.equal(front(filled), 'Editor @ /repos/alpha');

  // An Editor open on another repository moves to this one — it is one tab per window — and the
  // other tabs stay as they were.
  const elsewhere = savedFrom([{ id: 'a', kind: 'app', app: 'editor', repoPath: '/repos/other' }, { id: 'b', kind: 'app', app: 'docs', repoPath: '/repos/other' }]);
  const code = launchSession('editor', '/repos/alpha', elsewhere, counter(), 'explorer');
  assert.deepEqual(listing(code), ['Editor @ /repos/alpha', 'Docs @ /repos/other']);
  assert.equal(front(code), 'Editor @ /repos/alpha');

  // The Github application is not among them: it is added, on this folder.
  const git = launchSession('github', '/repos/alpha', elsewhere, counter(), 'explorer');
  assert.deepEqual(listing(git), ['Editor @ /repos/other', 'Docs @ /repos/other', 'Working changes – Github @ /repos/alpha']);
  assert.equal(front(git), 'Working changes – Github @ /repos/alpha');

  // Already open on this folder: it comes to front, and nothing is added.
  const same = savedFrom([{ id: 'a', kind: 'app', app: 'editor', repoPath: '/repos/alpha' }, { id: 'b', kind: 'app', app: 'github', section: 'branches', repoPath: '/repos/alpha' }]);
  const shown = launchSession('github', '/repos/alpha', same, counter(), 'explorer');
  assert.deepEqual(listing(shown), ['Editor @ /repos/alpha', 'Branches – Github @ /repos/alpha']);
  assert.equal(front(shown), 'Branches – Github @ /repos/alpha');

  // A stored session that is none (unknown applications only) opens the first tabs.
  const broken = JSON.stringify({ version: 1, active: 0, tabs: [{ app: 'nope' }] });
  assert.deepEqual(listing(launchSession('editor', '/repos/alpha', broken, counter(), 'explorer')), ['Editor @ /repos/alpha', 'Working changes – Github @ /repos/alpha']);
});

test('an application launched on a folder is saved like any session; the page alone is not worth saving', () => {
  const docs = launchSession('docs', '/repos/alpha', null, counter(), 'explorer');
  assert.equal(serializeSession(docs), JSON.stringify({ version: 1, active: 0, tabs: [{ app: 'docs', repoPath: '/repos/alpha' }] }));
  assert.equal(serializeSession(launchSession(null, '/repos/alpha', null, counter(), 'explorer')), JSON.stringify({ version: 1, active: -1, tabs: [] }));
});
