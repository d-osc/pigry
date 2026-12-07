import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTree, flattenVisibleTree, folderPaths } from '../src/lib/fileTree.ts';

test('large sibling folders preserve sorted paths without duplicate nodes', () => {
  const paths = Array.from({ length: 20000 }, (_, i) => `files/file-${String(i).padStart(5, '0')}.txt`);
  const nodes = buildTree(paths);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].children.length, 20000);
  assert.equal(nodes[0].children[19999].path, paths[19999]);
  assert.equal(flattenVisibleTree(nodes, new Set()).length, 1);
  const expanded = flattenVisibleTree(nodes, new Set(['files']));
  assert.equal(expanded.length, 20001);
  assert.equal(expanded[1].depth, 1);
});

test('ignored folders are listed as childless folder rows, next to real files', () => {
  const nodes = buildTree(['src/a.ts', 'debug.log'], ['node_modules', 'packages/app/dist']);
  assert.deepEqual(nodes.map((n) => n.name), ['node_modules', 'packages/app/dist', 'src', 'debug.log']);
  const dist = nodes.find((n) => n.name === 'packages/app/dist');
  assert.equal(dist.path, 'packages/app/dist');
  assert.deepEqual(dist.children, []);
  assert.equal(nodes.find((n) => n.name === 'node_modules').children.length, 0);
});

test('the folders above paths are what the tree takes as expanded to show them all', () => {
  const paths = ['README.md', 'src/devlang/interop.rs', 'src/devlang/npm/install.js', 'docs/guide.md'];
  assert.deepEqual([...folderPaths(paths)], ['src', 'src/devlang', 'src/devlang/npm', 'docs']);
  assert.equal(folderPaths(['README.md']).size, 0);
  // A chain of single folders is one row, which its deepest folder opens.
  assert.deepEqual(buildTree(paths).map((n) => n.path), ['docs', 'src/devlang', 'README.md']);
  const listed = flattenVisibleTree(buildTree(paths), folderPaths(paths));
  assert.deepEqual(listed.filter(({ node }) => node.kind === 'file').map(({ node }) => node.path), [
    'docs/guide.md',
    'src/devlang/npm/install.js',
    'src/devlang/interop.rs',
    'README.md',
  ]);
});
