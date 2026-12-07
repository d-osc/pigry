import test from 'node:test';
import assert from 'node:assert/strict';
import { parseUnifiedByFile, prCommitReader } from '../src/lib/ghData.ts';

const PATCH = [
  'diff --git a/src/app.ts b/src/app.ts',
  'index 1111111..2222222 100644',
  '--- a/src/app.ts',
  '+++ b/src/app.ts',
  '@@ -1 +1 @@',
  '-const a = 1;',
  '+const a = 2;',
  'diff --git a/notes.txt b/notes.txt',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/notes.txt',
  '@@ -0,0 +1 @@',
  '+release notes',
  'diff --git a/old/name.ts b/src/name.ts',
  'similarity index 100%',
  'rename from old/name.ts',
  'rename to src/name.ts',
  'diff --git a/logo.png b/logo.png',
  'index 4444444..5555555 100644',
  'Binary files a/logo.png and b/logo.png differ',
].join('\n');

test('a patch tells what became of each of its files', () => {
  const [changed, added, renamed, logo] = parseUnifiedByFile(PATCH);
  assert.equal(changed.status, undefined, 'a modified file has no header saying so');
  assert.deepEqual([changed.original, changed.modified], ['const a = 1;', 'const a = 2;']);
  assert.equal(added.status, 'A');
  assert.deepEqual({ status: renamed.status, previousPath: renamed.previousPath }, { status: 'R', previousPath: 'old/name.ts' });
  assert.equal(logo.binary, true);

  const [gone] = parseUnifiedByFile('diff --git a/gone.txt b/gone.txt\ndeleted file mode 100644\n--- a/gone.txt\n+++ /dev/null\n@@ -1 +0,0\n-bye');
  assert.deepEqual({ status: gone.status, original: gone.original, deletions: gone.deletions }, { status: 'D', original: 'bye', deletions: 1 });

  // A file whose diff has no line saying what became of it — GitHub gives the hunks of a file alone — is told
  // by its first hunk: nothing before it, the file was added; nothing after it, the file was deleted.
  const [fresh, vanished, edited] = parseUnifiedByFile([
    'diff --git a/fresh.txt b/fresh.txt',
    '@@ -0,0 +1,2 @@',
    '+one',
    '+two',
    'diff --git a/vanished.txt b/vanished.txt',
    '@@ -1,3 +0,0 @@',
    '-old',
    'diff --git a/edited.txt b/edited.txt',
    '@@ -1,3 +1,4 @@ let me count the lines',
    ' kept',
    '+added',
    '-removed',
  ].join('\n'));
  assert.deepEqual([fresh.status, vanished.status, edited.status], ['A', 'D', undefined]);
});

test('a commit of a pull request is read from its entry in the list and from its patch', async () => {
  const oid = 'a'.repeat(40);
  const commits = [
    { oid, message: 'Update feature files', body: 'Document the feature changes.', authorName: 'Pat Author', authorLogin: 'pat', date: '2026-11-15T00:00:00Z' },
  ];
  const fetched = [];
  const reader = prCommitReader(commits, async (asked) => {
    fetched.push(asked);
    return PATCH;
  });

  const detail = await reader.detail(oid);
  assert.equal(detail.summary, 'Update feature files');
  assert.equal(detail.message, 'Update feature files\n\nDocument the feature changes.');
  assert.equal(detail.authorName, 'Pat Author');
  assert.equal(detail.authorInitials, 'PA');
  assert.equal(detail.timeSeconds, Date.parse('2026-11-15T00:00:00Z') / 1000);
  assert.equal(detail.isMerge, false);
  assert.deepEqual(
    detail.files.map(({ path, status, additions, deletions }) => [path, status, additions, deletions]),
    [['src/app.ts', 'M', 1, 1], ['notes.txt', 'A', 1, 0], ['src/name.ts', 'R', 0, 0], ['logo.png', 'M', 0, 0]],
  );
  assert.deepEqual([detail.files[2].previousPath, detail.files[0].name, detail.files[0].directory], ['old/name.ts', 'app.ts', 'src']);

  assert.deepEqual(await reader.diff(oid, 'src/app.ts'), {
    original: 'const a = 1;', modified: 'const a = 2;', binary: false, tooLarge: false, language: 'typescript',
  });
  assert.equal((await reader.diff(oid, 'logo.png')).binary, true);
  await assert.rejects(reader.diff(oid, 'elsewhere.ts'), /not changed by commit/);
  // The patch of a commit is asked for once, for everything read of the commit.
  assert.deepEqual(fetched, [oid]);
});

test('what the list does not tell is made do without, and a failed patch is asked for again', async () => {
  const oid = 'b'.repeat(40);
  let failing = true;
  const reader = prCommitReader([{ oid, message: 'Fix', body: '', authorLogin: 'sam' }], async () => {
    if (failing) throw new Error('HTTP 502: Bad gateway');
    return PATCH;
  });
  await assert.rejects(reader.detail(oid), /502/);

  failing = false;
  const detail = await reader.detail(oid);
  assert.equal(detail.authorName, 'sam');
  assert.equal(detail.authorInitials, 'SA');
  assert.equal(detail.message, 'Fix');
  assert.ok(Math.abs(detail.timeSeconds - Date.now() / 1000) < 5, 'a commit without a date counts as of now');
  assert.equal(detail.files.length, 4);

  const unknown = await prCommitReader([], async () => PATCH).detail('c'.repeat(40));
  assert.equal(unknown.authorName, 'Unknown author');
  assert.equal(unknown.summary, '');
});
