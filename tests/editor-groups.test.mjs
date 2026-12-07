import test from 'node:test';
import assert from 'node:assert/strict';
import {
  dropOnZone,
  dropTab,
  dropZone,
  sameTabDrop,
  stripDropAt,
} from '../src/screens/explorer/editorGroups.ts';

const group = (active, ...tabs) => ({ tabs, active });
const drag = (path, from = 0) => ({ path, from });

test('a drop zone is the third of the editor the pointer is over', () => {
  assert.equal(dropZone(0), 'before');
  assert.equal(dropZone(1 / 3 - 0.001), 'before');
  assert.equal(dropZone(1 / 3), 'into');
  assert.equal(dropZone(0.5), 'into');
  assert.equal(dropZone(2 / 3), 'into');
  assert.equal(dropZone(2 / 3 + 0.001), 'after');
  assert.equal(dropZone(1), 'after');
});

test('a tab lands past every tab whose middle is left of the pointer', () => {
  const middles = [50, 150, 250];
  assert.equal(stripDropAt(middles, 0), 0);
  assert.equal(stripDropAt(middles, 50), 0);
  assert.equal(stripDropAt(middles, 51), 1);
  assert.equal(stripDropAt(middles, 249), 2);
  assert.equal(stripDropAt(middles, 251), 3);
  assert.equal(stripDropAt([], 400), 0);
});

test('dragging a tab along its own strip puts it at the pointer', () => {
  const row = dropTab([group('c', 'a', 'b', 'c')], [1], drag('a'), { kind: 'strip', group: 0, at: 2 });
  assert.deepEqual(row.groups, [group('a', 'b', 'c', 'a')]);
  assert.equal(row.active, 0);
  assert.deepEqual(row.widths, [1]);
});

test('a tab dropped back where it was changes nothing, unless it was not the selected one', () => {
  assert.equal(dropTab([group('b', 'a', 'b', 'c')], [1], drag('b'), { kind: 'strip', group: 0, at: 1 }), null);
  const row = dropTab([group('c', 'a', 'b', 'c')], [1], drag('b'), { kind: 'strip', group: 0, at: 1 });
  assert.deepEqual(row.groups, [group('b', 'a', 'b', 'c')]);
  assert.equal(row.active, 0);
});

test('a tab dropped on another group takes the place of the pointer in its strip', () => {
  const row = dropTab([group('b', 'a', 'b'), group('c', 'c', 'd')], [2, 1], drag('b'), { kind: 'strip', group: 1, at: 1 });
  assert.deepEqual(row.groups, [group('a', 'a'), group('b', 'c', 'b', 'd')]);
  assert.equal(row.active, 1);
  // Out of range: the end of the strip.
  const end = dropTab([group('b', 'a', 'b'), group('c', 'c', 'd')], [2, 1], drag('b'), { kind: 'strip', group: 1, at: 9 });
  assert.deepEqual(end.groups, [group('a', 'a'), group('b', 'c', 'd', 'b')]);
});

test('dropping a tab on the middle of an editor moves it into that group', () => {
  const row = dropTab([group('b', 'a', 'b'), group('c', 'c')], [1, 1], drag('a'), { kind: 'zone', group: 1, zone: 'into' });
  assert.deepEqual(row.groups, [group('b', 'b'), group('a', 'c', 'a')]);
  assert.equal(row.active, 1);
  // The group it leaves keeps its share of the width.
  assert.deepEqual(row.widths, [1, 1]);
});

test('into its own group, a tab only becomes the selected one', () => {
  assert.equal(dropTab([group('b', 'a', 'b')], [1], drag('b'), { kind: 'zone', group: 0, zone: 'into' }), null);
  const row = dropTab([group('b', 'a', 'b')], [1], drag('a'), { kind: 'zone', group: 0, zone: 'into' });
  assert.deepEqual(row.groups, [group('a', 'a', 'b')]);
});

test('a file open in two groups leaves the first for the second', () => {
  const row = dropTab([group('a', 'a', 'b'), group('c', 'a', 'c')], [1, 1], drag('a'), { kind: 'zone', group: 1, zone: 'into' });
  assert.deepEqual(row.groups, [group('b', 'b'), group('a', 'a', 'c')]);
});

test('dropping a tab on the side of another group splits it off there, and the group it leaves folds away', () => {
  const groups = [group('a', 'a'), group('b', 'b')];
  const drop = dropOnZone(groups, drag('a'), 1, 'after');
  assert.deepEqual(drop, { kind: 'zone', group: 1, zone: 'after' });
  const row = dropTab(groups, [3, 1], drag('a'), drop);
  assert.deepEqual(row.groups, [group('b', 'b'), group('a', 'a')]);
  assert.equal(row.active, 1);
  // The new group takes half of the one it split.
  assert.deepEqual(row.widths, [0.5, 0.5]);

  // The drop counts the groups as they were: the target is found after the source folded.
  const three = [group('l', 'l'), group('m', 'm'), group('r', 'r')];
  const last = dropTab(three, [1, 1, 1], drag('l'), { kind: 'zone', group: 2, zone: 'after' });
  assert.deepEqual(last.groups, [group('m', 'm'), group('r', 'r'), group('l', 'l')]);
  assert.equal(last.active, 2);
  const before = dropTab(three, [1, 1, 1], drag('l'), { kind: 'zone', group: 2, zone: 'before' });
  assert.deepEqual(before.groups, [group('m', 'm'), group('l', 'l'), group('r', 'r')]);
  assert.equal(before.active, 1);
  assert.deepEqual(before.widths, [1, 0.5, 0.5]);
});

test('a tab splits off its own group when others stay in it', () => {
  const row = dropTab([group('b', 'a', 'b', 'c')], [1], drag('b'), { kind: 'zone', group: 0, zone: 'before' });
  assert.deepEqual(row.groups, [group('b', 'b'), group('c', 'a', 'c')]);
  assert.equal(row.active, 0);
  const right = dropTab([group('c', 'a', 'b', 'c')], [1], drag('b'), { kind: 'zone', group: 0, zone: 'after' });
  assert.deepEqual(right.groups, [group('c', 'a', 'c'), group('b', 'b')]);
  assert.equal(right.active, 1);
});

test("the side of a group offers no split when the tab is alone in it or the row has no room", () => {
  assert.equal(dropOnZone([group('a', 'a')], drag('a'), 0, 'after'), null);
  assert.deepEqual(dropOnZone([group('a', 'a')], drag('a'), 0, 'into'), { kind: 'zone', group: 0, zone: 'into' });
  // A full row: a tab that leaves others behind has nowhere to split off to…
  const full = [group('b', 'a', 'b'), group('c', 'c'), group('d', 'd')];
  assert.equal(dropOnZone(full, drag('a'), 2, 'before'), null);
  assert.equal(dropOnZone(full, drag('a'), 2, 'after'), null);
  assert.equal(dropTab(full, [1, 1, 1], drag('a'), { kind: 'zone', group: 2, zone: 'after' }), null);
  const into = dropTab(full, [1, 1, 1], drag('a'), { kind: 'zone', group: 2, zone: 'into' });
  assert.deepEqual(into.groups, [group('b', 'b'), group('c', 'c'), group('a', 'd', 'a')]);
  // …but a tab alone in its group makes room by leaving it.
  assert.deepEqual(dropOnZone(full, drag('c', 1), 2, 'after'), { kind: 'zone', group: 2, zone: 'after' });
  const folded = dropTab(full, [1, 1, 1], drag('c', 1), { kind: 'zone', group: 2, zone: 'after' });
  assert.deepEqual(folded.groups, [group('b', 'a', 'b'), group('d', 'd'), group('c', 'c')]);
  assert.equal(folded.active, 2);
});

test('nothing comes of a tab its group does not hold', () => {
  assert.equal(dropTab([group('a', 'a')], [1], drag('zz'), { kind: 'zone', group: 0, zone: 'into' }), null);
  assert.equal(dropTab([group('a', 'a')], [1], drag('a', 3), { kind: 'strip', group: 0, at: 0 }), null);
});

test('two drops are the same when they land in the same place', () => {
  assert.equal(sameTabDrop(null, null), true);
  assert.equal(sameTabDrop({ kind: 'strip', group: 0, at: 1 }, { kind: 'strip', group: 0, at: 1 }), true);
  assert.equal(sameTabDrop({ kind: 'strip', group: 0, at: 1 }, { kind: 'strip', group: 0, at: 2 }), false);
  assert.equal(sameTabDrop({ kind: 'zone', group: 0, zone: 'into' }, { kind: 'zone', group: 0, zone: 'after' }), false);
  assert.equal(sameTabDrop({ kind: 'strip', group: 0, at: 0 }, { kind: 'zone', group: 0, zone: 'into' }), false);
});
