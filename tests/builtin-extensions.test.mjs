import test from 'node:test';
import assert from 'node:assert/strict';
import { readDisabledMenus } from '../src/lib/builtinExtensions.ts';
import { isWorkspaceApp, SINGLETON_APPS } from '../src/app/tabs/applications.ts';
import { workspaceNav } from '../src/app/navigation.ts';

const storageOf = (value) => ({ getItem: () => value });

test('the menus that are built-in extensions are the ones that left the Workspace group', () => {
  assert.deepEqual(workspaceNav.filter((item) => item.group === 'extension').map((item) => item.id), ['diagram', 'design', 'drawing', 'model3d', 'gameengine', 'the-movie', 'videoeditor', 'audioeditor', 'sheet', 'docs', 'slides', 'pdf', 'notes', 'novel', 'api', 'board', 'e2e', 'reports', 'browser']);
});

test('the Browser is an application that needs no repository, as Settings and the Extension Store do not', () => {
  assert.equal(isWorkspaceApp('browser'), false);
  assert.equal(isWorkspaceApp('pdf'), true);
});

test('the Browser keeps a tab per page, as a browser does; every other single-screen application keeps one tab a window', () => {
  assert.equal(SINGLETON_APPS.includes('browser'), false);
  assert.ok(SINGLETON_APPS.includes('settings'));
  assert.ok(SINGLETON_APPS.includes('extensions'));
  assert.ok(SINGLETON_APPS.includes('pdf'));
});

test('the switched-off menus are read defensively from storage', () => {
  assert.deepEqual([...readDisabledMenus(storageOf('["board","e2e"]'))], ['board', 'e2e']);
  assert.deepEqual([...readDisabledMenus(storageOf(null))], []);
  assert.deepEqual([...readDisabledMenus(storageOf('{broken'))], []);
  assert.deepEqual([...readDisabledMenus(storageOf('{"a":1}'))], []);
  assert.deepEqual([...readDisabledMenus(storageOf('["board",3,null]'))], ['board']);
  assert.deepEqual([...readDisabledMenus(undefined)], []);
});
