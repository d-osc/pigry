import { expect, test } from '@playwright/test';
import { installBackend, openFixture } from './backend.mjs';

const BASE_OID = '1'.repeat(40);
const TARGET_OID = '2'.repeat(40);
const SOURCE_OID = '3'.repeat(40);
const FILE = { path: 'src/app.ts', status: 'M', additions: 2, deletions: 2, commits: [] };

const APP = [
  'import { theme } from "./theme";',
  '<<<<<<< HEAD', 'const color = "red";', '=======', 'const color = "green";', '>>>>>>> feat/graph-search',
  'const size = 10;',
  '<<<<<<< HEAD', 'export const mode = "dark";', '=======', 'export const mode = "light";', '>>>>>>> feat/graph-search',
  '',
].join('\n');

/** A merge of feat/graph-search into main that stops on two conflicted files: src/app.ts (two conflicts) and
 * notes.md (deleted on main, changed on the incoming branch). */
async function installMergeConflicts(page) {
  await page.addInitScript(({ app }) => {
    const bridge = window.__TAURI_INTERNALS__;
    const invoke = bridge.invoke;
    const files = { 'src/app.ts': app, 'notes.md': 'notes\nfrom the branch\n' };
    const versions = {
      'src/app.ts': { base: null, current: 'current app\n', incoming: 'incoming app\n', binary: false },
      'notes.md': { base: 'notes\n', current: null, incoming: 'notes\nfrom the branch\n', binary: false },
    };
    const sim = { inProgress: false, conflicted: new Set(), resolved: [], continued: false, aborted: false };
    window.__merge = sim;
    bridge.invoke = async (cmd, args = {}) => {
      switch (cmd) {
        case 'merge_preview': return {
          baseOid: args.branch.endsWith('graph-search') ? '1'.repeat(40) : '4'.repeat(40),
          targetOid: '2'.repeat(40), sourceOid: '3'.repeat(40), upToDate: false,
          commits: [{ oid: '3'.repeat(40), shortOid: '3333333', summary: 'Incoming change', authorName: 'Dev', timeSeconds: 1700000000 }],
          files: [{ path: 'src/app.ts', status: 'M', additions: 2, deletions: 2, commits: [] }],
        };
        case 'merge_status': {
          const squash = sim.request?.strategy === 'squash';
          return { inProgress: sim.inProgress && (!squash || sim.conflicted.size > 0), squash, conflicted: [...sim.conflicted] };
        }
        case 'merge_branch':
          sim.request = args;
          sim.inProgress = true;
          sim.conflicted = new Set(Object.keys(files));
          throw 'CONFLICT: merge has unresolved conflicts';
        case 'conflict_state':
          return {
            operation: sim.inProgress ? 'merge' : null, branch: 'main', currentLabel: 'your branch (main)',
            incomingLabel: "Merge branch 'feat/graph-search' into main", incomingCommit: 'c4b82e6 feat: highlight', conflicted: [...sim.conflicted].sort(), step: null,
          };
        case 'conflict_versions': return versions[args.path];
        case 'read_worktree_file':
          if (files[args.path] !== undefined) return { path: args.path, content: files[args.path], binary: false, tooLarge: false, language: 'plaintext' };
          break;
        case 'conflict_resolve_file':
          sim.resolved.push(args);
          sim.conflicted.delete(args.path);
          return null;
        case 'conflict_continue':
          if (sim.conflicted.size) throw `${sim.conflicted.size} file(s) are still conflicted`;
          sim.continued = true; sim.inProgress = false;
          return invoke('refresh', {});
        case 'merge_abort':
          sim.aborted = true; sim.inProgress = false; sim.conflicted.clear();
          return invoke('refresh', {});
        default: break;
      }
      return invoke(cmd, args);
    };
  }, { app: APP });
}

async function startConflictedMerge(page, strategy = 'no-ff') {
  await page.setViewportSize({ width: 1400, height: 950 });
  await installBackend(page);
  await installMergeConflicts(page);
  await openFixture(page);
  await page.locator('.nav-item').filter({ hasText: 'Merge branch' }).first().click();
  const picker = page.locator('.npr-compare');
  await picker.getByRole('button', { name: 'Source branch', exact: true }).click();
  await picker.getByRole('combobox', { name: 'Search source branch' }).fill('graph');
  await picker.getByRole('option').filter({ hasText: /^feat\/graph-search/ }).click();
  await expect(picker.getByRole('button', { name: 'Target branch', exact: true })).toHaveAttribute('data-value', 'refs/heads/main');
  await page.getByRole('button', { name: /Incoming change/ }).click();
  await expect(page.getByTitle('Commit SHA')).toHaveText(SOURCE_OID);
  await page.getByRole('tab', { name: /Files changed/ }).click();
  await page.getByRole('list', { name: 'Incoming files' }).getByTitle(`Compare ${FILE.path}`).click();
  const dialog = page.getByRole('dialog', { name: 'Incoming changes from feat/graph-search' });
  await expect(dialog).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.testBackend.calls
    .filter(({ cmd, args }) => cmd === 'read_file_at_commit' && args.path === 'src/app.ts')
    .map(({ args }) => args.oid))).toEqual([BASE_OID, SOURCE_OID]);
  await dialog.getByRole('button', { name: 'Close compare view' }).click();
  await page.getByRole('combobox', { name: 'Strategy' }).selectOption(strategy);
  await page.getByRole('button', { name: 'Merge feat/graph-search into main' }).click();
  expect((await merge(page)).request).toMatchObject({
    branch: 'refs/heads/feat/graph-search', strategy,
    review: { targetRef: 'refs/heads/main', targetOid: TARGET_OID, sourceOid: SOURCE_OID },
  });
  const editor = page.getByRole('region', { name: 'Merge conflicts' });
  await expect(editor).toBeVisible();
  return editor;
}

const merge = (page) => page.evaluate(() => ({ ...window.__merge, conflicted: [...window.__merge.conflicted] }));

test('a conflicted merge opens the conflict editor and Commit merge writes every resolution', async ({ page }) => {
  const editor = await startConflictedMerge(page);
  await expect(editor.getByText('Merging feat/graph-search into main needs your help')).toBeVisible();
  await expect(page.getByText(/CONFLICT: merge has unresolved conflicts/)).toHaveCount(0);
  await expect(page.getByText('Merge stopped on conflicts in 2 files — resolve them below.')).toBeVisible();
  await expect(editor.getByText('0 of 2 files resolved')).toBeVisible();
  const files = editor.getByRole('navigation', { name: 'Conflicted files' });
  await expect(files.getByRole('button')).toHaveCount(2);
  const commit = editor.getByRole('button', { name: 'Commit merge' });
  await expect(commit).toBeDisabled();

  // notes.md comes first: main deleted it, the incoming branch changed it.
  await expect(editor.getByText('main deleted this file, but feat/graph-search changes it')).toBeVisible();
  await expect(editor.getByLabel('Remaining version')).toContainText('from the branch');
  await editor.getByRole('button', { name: "Take feat/graph-search's version" }).click();
  await expect(files.getByRole('button', { name: /notes\.md.*Resolved/ })).toBeVisible();

  await editor.getByRole('button', { name: 'Next file' }).click();
  const first = editor.getByRole('region', { name: 'Conflict 1 of 2' });
  await expect(first.getByText('Current — main (your branch)')).toBeVisible();
  await expect(first.getByText('Incoming — feat/graph-search (being merged)')).toBeVisible();
  await first.getByRole('button', { name: 'Accept incoming' }).click();
  await editor.getByRole('region', { name: 'Conflict 2 of 2' }).getByRole('button', { name: 'Accept current' }).click();
  await expect(editor.getByText('All files resolved')).toBeVisible();
  await editor.getByRole('button', { name: 'Edit whole file' }).click();
  await expect(editor.getByRole('textbox', { name: 'Result for src/app.ts' }))
    .toHaveValue('import { theme } from "./theme";\nconst color = "green";\nconst size = 10;\nexport const mode = "dark";\n');

  // Nothing is written until Commit merge.
  expect((await merge(page)).resolved).toEqual([]);
  await commit.click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByText('Merged feat/graph-search into main — conflicts resolved.')).toBeVisible();
  const state = await merge(page);
  expect(state.resolved).toEqual([
    { path: 'notes.md', side: 'theirs', content: null },
    { path: 'src/app.ts', side: null, content: 'import { theme } from "./theme";\nconst color = "green";\nconst size = 10;\nexport const mode = "dark";\n' },
  ]);
  expect(state.continued).toBe(true);
  const calls = await page.evaluate(() => window.testBackend.calls.map(({ cmd }) => cmd));
  expect(calls).not.toContain('stage_paths');
  expect(calls).not.toContain('write_worktree_file');
});

test('aborting from the conflict editor runs merge --abort and closes it', async ({ page }) => {
  const editor = await startConflictedMerge(page);
  await editor.getByRole('button', { name: "Take feat/graph-search's version" }).click();
  await editor.getByRole('button', { name: 'Abort', exact: true }).click();
  await expect(editor.getByRole('alert')).toContainText('main goes back to how it was before the merge');
  await editor.getByRole('button', { name: 'Abort merge' }).click();
  await expect(editor).toHaveCount(0);
  const state = await merge(page);
  expect(state.aborted).toBe(true);
  expect(state.resolved).toEqual([]);
  await expect(page.getByText('Merge aborted — repository restored.')).toBeVisible();
});


test('squash conflict resolutions are staged for a later commit', async ({ page }) => {
  const editor = await startConflictedMerge(page, 'squash');
  await editor.getByRole('button', { name: "Take feat/graph-search's version" }).click();
  await editor.getByRole('button', { name: 'Next file' }).click();
  await editor.getByRole('button', { name: 'All incoming' }).click();
  await editor.getByRole('button', { name: 'Stage resolutions' }).click();
  await expect(editor).toHaveCount(0);
  await expect(page.getByText('Conflicts resolved and staged. Commit them in Working changes to finish the squash merge.').first()).toBeVisible();
  const state = await merge(page);
  expect(state.resolved).toHaveLength(2);
  expect(state.continued).toBe(false);
});
