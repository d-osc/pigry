import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LIMIT_HIT_MESSAGE,
  collapseAllStep,
  fileInScope,
  filePatternMatches,
  folderTreeOf,
  lcut,
  matchPreview,
  noResultsMessage,
  openableOf,
  replaceAllDone,
  replaceAllQuestion,
  resultCountMessage,
  resultsOf,
  rootsOf,
  visibleRows,
} from '../src/lib/searchView.ts';

const line = (path, number, text, ranges, offset = 1) => ({ path, line: number, text, offset, ranges });

test('a match is shown with what comes before and after it as VS Code shows it: 26 characters before, cut at a word, 250 in all', () => {
  const text = '<app-export-inbox [roleUser]="roleUser" flagUserType="flagUserType"></app-export-inbox>';
  const size = 'app-export-inbox'.length;
  const first = text.indexOf('app-export-inbox');
  const last = text.lastIndexOf('app-export-inbox');
  // Near the start of the line: everything before it, and as much as 250 characters allow after.
  assert.deepEqual(matchPreview(text, first, first + size), {
    before: '<',
    inside: 'app-export-inbox',
    after: text.slice(first + size),
  });
  // Further along: what comes before it is cut to the 26 characters before it and the word they
  // end in, `…` in front.
  const far = matchPreview(text, last, last + size);
  assert.equal(far.inside, 'app-export-inbox');
  assert.equal(far.after, '>');
  assert.ok(far.before.startsWith('…'), far.before);
  assert.ok(text.slice(0, last).endsWith(far.before.slice(1)), far.before);
  assert.ok(far.before.length < last);
  // A long line keeps its budget: the match takes what is left after what comes before.
  const long = 'word '.repeat(70) + 'needle' + ' tail'.repeat(80);
  const at = long.indexOf('needle');
  const preview = matchPreview(long, at, at + 6);
  assert.ok(preview.before.startsWith('…') && preview.before.length <= 32, preview.before);
  assert.equal(preview.inside, 'needle');
  assert.ok(preview.before.length + preview.inside.length + preview.after.length <= 250);
  assert.equal(preview.after.length, 250 - preview.before.length - 6);
  // One long word before the match has no word to cut at: VS Code shows all of it.
  const word = 'x'.repeat(120) + 'needle';
  const inWord = matchPreview(word, 120, 126);
  assert.equal(inWord.before.length, 120);
  assert.equal(inWord.inside, 'needle');
});

test('lcut keeps the last characters of a text, cut at a word, with a prefix when something was cut', () => {
  assert.equal(lcut('short', 26, '…'), 'short');
  assert.equal(lcut('   trimmed', 26, '…'), 'trimmed');
  assert.equal(lcut('one two three four', 6, '…'), '…three four');
});

test('results are counted as VS Code words them', () => {
  assert.equal(resultCountMessage(1, 1), '1 result in 1 file');
  assert.equal(resultCountMessage(1, 3), '1 result in 3 files');
  assert.equal(resultCountMessage(2, 1), '2 results in 1 file');
  assert.equal(resultCountMessage(2, 3), '2 results in 3 files');
  assert.equal(noResultsMessage('', ''), 'No results found. Review your configured exclusions and check your gitignore files - ');
  assert.equal(noResultsMessage(' *.ts ', ''), "No results found in '*.ts' - ");
  assert.equal(noResultsMessage('', 'dist'), "No results found excluding 'dist' - ");
  assert.equal(noResultsMessage('*.ts', 'dist'), "No results found in '*.ts' excluding 'dist' - ");
  assert.equal(replaceAllQuestion(2, 1, 'x'), "Replace 2 occurrences across 1 file with 'x'?");
  assert.equal(replaceAllQuestion(1, 3, 'x'), "Replace 1 occurrence across 3 files with 'x'?");
  assert.equal(replaceAllDone(2, 1, 'x'), "Replaced 2 occurrences across 1 file with 'x'.");
  assert.equal(LIMIT_HIT_MESSAGE, 'The result set only contains a subset of all matches. Be more specific in your search to narrow down the results.');
});

test('every match on a line is a row of its own, under its file, with its place in the file', () => {
  const { matches, files } = resultsOf([
    line('src/app.ts', 2, '// TOKEN token tokentype', [[3, 8], [9, 14], [15, 20]]),
    line('src/app.ts', 4, 'padded token', [[7, 12]], 3),
    line('src/notes.md', 1, 'token', [[0, 5]]),
  ]);
  assert.deepEqual(files.map((file) => [file.path, file.name, file.dir, file.matches.length]), [
    ['src/app.ts', 'app.ts', 'src', 4],
    ['src/notes.md', 'notes.md', 'src', 1],
  ]);
  assert.deepEqual(matches.map((match) => [match.line, match.start, match.end, match.column]), [
    [2, 3, 8, 4], [2, 9, 14, 10], [2, 15, 20, 16], [4, 7, 12, 10], [1, 0, 5, 1],
  ]);
  assert.equal(new Set(matches.map((match) => match.id)).size, 5);
  // The folder the list mode shows is written with the system's separator.
  assert.equal(resultsOf([line('src/app.ts', 1, 'token', [[0, 5]])], '\\').files[0].dir, 'src');
  assert.equal(resultsOf([line('src/deep/app.ts', 1, 'token', [[0, 5]])], '\\').files[0].dir, 'src\\deep');
});

test('the list mode is the files by name; the tree mode their folders, a chain of them one row, a lone top folder not shown', () => {
  const files = resultsOf([
    line('src/inbox/b.ts', 1, 'x x', [[0, 1], [2, 3]]),
    line('src/inbox/a.ts', 1, 'x', [[0, 1]]),
    line('docs/readme.md', 1, 'x', [[0, 1]]),
  ]).files;
  assert.deepEqual(rootsOf(files, 'list').map((file) => file.path), ['docs/readme.md', 'src/inbox/a.ts', 'src/inbox/b.ts']);

  // A folder of the top stands by itself, as in the Explorer; the folders under one another are one row.
  const shape = (nodes) => nodes.map((node) => (node.kind === 'folder' ? [node.names, node.count, shape(node.children)] : node.path));
  assert.deepEqual(shape(rootsOf(files, 'tree')), [
    [['docs'], 1, ['docs/readme.md']],
    [['src'], 3, [[['inbox'], 3, ['src/inbox/a.ts', 'src/inbox/b.ts']]]],
  ]);
  assert.deepEqual(
    shape(folderTreeOf(resultsOf([line('src/app/inbox/deep/a.ts', 1, 'x', [[0, 1]]), line('src/app/inbox/other/b.ts', 1, 'x', [[0, 1]])]).files)),
    [[['app', 'inbox'], 2, [[['deep'], 1, ['src/app/inbox/deep/a.ts']], [['other'], 1, ['src/app/inbox/other/b.ts']]]]],
  );

  // All in one folder: that folder is not a row; what is in it is the top.
  const nested = resultsOf([line('src/inbox/deep/a.ts', 1, 'x', [[0, 1]]), line('src/inbox/other/b.ts', 1, 'x', [[0, 1]])]).files;
  assert.deepEqual(shape(folderTreeOf(nested)), [[['inbox'], 2, [[['deep'], 1, ['src/inbox/deep/a.ts']], [['other'], 1, ['src/inbox/other/b.ts']]]]]);
  assert.deepEqual(folderTreeOf(resultsOf([line('readme.md', 1, 'x', [[0, 1]])]).files).map((node) => node.path), ['readme.md']);
});

test('the rows a tree shows follow what is open; Collapse All closes one level at a time', () => {
  const files = resultsOf([line('src/inbox/a.ts', 1, 'x x', [[0, 1], [2, 3]]), line('readme.md', 1, 'x', [[0, 1]])]).files;
  const roots = rootsOf(files, 'tree');
  const all = new Set(openableOf(roots));
  assert.deepEqual([...all], ['folder:src', 'folder:src/inbox', 'file:src/inbox/a.ts', 'file:readme.md']);
  const kindsOf = (of, open) => visibleRows(of, open).map((row) => `${'  '.repeat(row.depth)}${row.kind}`);
  const kinds = (open) => kindsOf(roots, open);
  assert.deepEqual(kinds(new Set()), ['folder', 'file']);
  assert.deepEqual(kinds(new Set(['folder:src'])), ['folder', '  folder', 'file']);
  assert.deepEqual(kinds(new Set(['folder:src', 'folder:src/inbox'])), ['folder', '  folder', '    file', 'file']);
  assert.deepEqual(kinds(all), ['folder', '  folder', '    file', '      match', '      match', 'file', '  match']);
  // Collapse All, one step at a time, as VS Code's: while a match shows, every file closes; then
  // — a folder under a folder still showing — everything closes.
  const filesClosed = collapseAllStep(roots, all);
  assert.deepEqual(kinds(filesClosed), ['folder', '  folder', '    file', 'file']);
  assert.deepEqual(kinds(collapseAllStep(roots, filesClosed)), ['folder', 'file']);
  assert.deepEqual(kinds(collapseAllStep(roots, new Set(['folder:src']))), ['folder', 'file']);
  // In the list mode there are only the files to close.
  const flat = rootsOf(files, 'list');
  assert.deepEqual(kindsOf(flat, collapseAllStep(flat, new Set(openableOf(flat)))), ['file', 'file']);
  // Nothing open: nothing to close.
  assert.deepEqual(kinds(collapseAllStep(roots, new Set())), ['folder', 'file']);
});

test('the file patterns of "files to include" and "files to exclude" are read as VS Code reads them', () => {
  // A name's extension, anywhere — whatever the case.
  assert.ok(filePatternMatches('app.ts', '*.ts') && filePatternMatches('src/app.ts', '*.ts') && filePatternMatches('SRC/App.TS', '*.ts'));
  assert.ok(!filePatternMatches('src/app.tsx', '*.ts'));
  // `**/` is any number of folders — or none; `**` is what is under a folder.
  assert.ok(filePatternMatches('a/b/c.ts', '**/*.ts') && filePatternMatches('c.ts', '**/*.ts') && filePatternMatches('a/b/c.ts', '**/c.ts'));
  assert.ok(filePatternMatches('src/app/deep/x.ts', 'src/**') && filePatternMatches('src/x/y.ts', 'src/**/*.ts') && filePatternMatches('src/a.ts', 'src/**/*.ts'));
  assert.ok(!filePatternMatches('other/x/y.ts', 'src/**/*.ts'));
  // `?` is one character, within a folder; a dot is a dot.
  assert.ok(filePatternMatches('src/a.ts', 'src/?.ts') && !filePatternMatches('src/ab.ts', 'src/?.ts') && !filePatternMatches('src/x/y.ts', 'src/?.ts'));
  assert.ok(filePatternMatches('src/a.ts', './src/*.ts') && !filePatternMatches('srcxa.ts', 'src/*.ts'));
  // A folder's name: everything under it.
  assert.ok(filePatternMatches('src/app/deep/x.ts', 'src'));

  // A file is in the scope when it is of one of the patterns to include — when there are any —
  // and of none to exclude; as they are typed, comma-separated.
  assert.ok(fileInScope('src/app.ts', { include: '', exclude: '' }));
  assert.ok(fileInScope('src/app.ts', { include: '*.ts, *.js', exclude: '' }) && !fileInScope('src/app.tsx', { include: '*.ts, *.js', exclude: '' }));
  assert.ok(!fileInScope('vendor/dep.ts', { include: '*.ts', exclude: 'vendor' }));
  assert.ok(fileInScope('src/app.ts', { include: '*.ts', exclude: 'vendor' }));
  // What is left out wins over what is asked for.
  assert.ok(!fileInScope('src/app.ts', { include: 'src/**', exclude: '*.ts' }));
});
