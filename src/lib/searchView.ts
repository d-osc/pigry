/**
 * The Search view's arithmetic, as VS Code's search view has it: how a match is shown on its
 * row, how results are counted and worded, and how they are ordered and grouped. Pure — nothing
 * here reads the workspace or the screen.
 */

/** A line of the workspace with matches, as the backend lists it: every match on the line, in the
 * UTF-16 units of `text`, which starts at `offset` (1-based) on the line. */
export interface SearchLine {
  path: string;
  line: number;
  text: string;
  offset: number;
  ranges: [number, number][];
}

export interface SearchOutcome {
  lines: SearchLine[];
  /** The search stopped at its limit: there may be more matches. */
  limitHit: boolean;
}

/** How a query is matched: as a regular expression or for what it says; by upper and lower case;
 * as a whole word (literal queries only). */
export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

/** One row of the Search view: one match. `start` and `end` are in `text`, which starts at
 * `offset` (1-based) on the line; `column` is where the match starts on its line in the file. */
export interface MatchRow {
  id: string;
  path: string;
  line: number;
  text: string;
  offset: number;
  start: number;
  end: number;
  column: number;
}

export interface FileResults {
  kind: 'file';
  id: string;
  path: string;
  /** The file's name, and the folder it is in — from the root of the workspace, with the
   * system's separator: what the list mode shows after the name. */
  name: string;
  dir: string;
  matches: MatchRow[];
}

/** A folder of the tree mode: `names` are the folders compressed into one row, from the outside in. */
export interface FolderNode {
  kind: 'folder';
  id: string;
  names: string[];
  path: string;
  /** The matches under the folder. */
  count: number;
  children: TreeNode[];
}

export type TreeNode = FolderNode | FileResults;

/** A row as the tree is walked: a folder, a file, or a match of a file. */
export type SearchRow =
  | { kind: 'folder'; node: FolderNode; depth: number }
  | { kind: 'file'; node: FileResults; depth: number }
  | { kind: 'match'; node: MatchRow; file: FileResults; depth: number };

export type ViewMode = 'list' | 'tree';

const MATCH_PREVIEW_CHARS = 250;
const MATCH_CONTEXT_CHARS = 26;

/**
 * VS Code's `lcut`: the last `keep` characters of `text`, cut at a word, with `prefix` in front
 * when something was cut.
 */
export function lcut(text: string, keep: number, prefix = ''): string {
  const trimmed = text.trimStart();
  if (trimmed.length < keep) return trimmed;
  const re = /\b/g;
  let at = 0;
  while (re.test(trimmed)) {
    if (trimmed.length - re.lastIndex < keep) break;
    at = re.lastIndex;
    re.lastIndex += 1;
  }
  if (at === 0) return trimmed;
  return prefix + trimmed.substring(at).trimStart();
}

/** How a match is shown on its row: the match, what comes before it — its last 26 characters,
 * cut at a word, `…` in front when something was — and what follows, as far as 250 characters
 * allow from the start of what comes before. */
export function matchPreview(
  text: string,
  start: number,
  end: number,
): { before: string; inside: string; after: string } {
  const before = lcut(text.slice(0, start), MATCH_CONTEXT_CHARS, '…');
  let remaining = MATCH_PREVIEW_CHARS - before.length;
  const inside = text.slice(start, end).slice(0, Math.max(0, remaining));
  remaining -= inside.length;
  const after = text.slice(end).slice(0, Math.max(0, remaining));
  return { before, inside, after };
}

/** `1 result in 1 file`, `1 result in 3 files`, `2 results in 1 file`, `2 results in 3 files`. */
export function resultCountMessage(results: number, files: number): string {
  const result = `${results} ${results === 1 ? 'result' : 'results'}`;
  return `${result} in ${files} ${files === 1 ? 'file' : 'files'}`;
}

/** Why nothing was found, by what the search was limited to; each ends where its links begin. */
export function noResultsMessage(include: string, exclude: string): string {
  if (include.trim() && exclude.trim()) return `No results found in '${include.trim()}' excluding '${exclude.trim()}' - `;
  if (include.trim()) return `No results found in '${include.trim()}' - `;
  if (exclude.trim()) return `No results found excluding '${exclude.trim()}' - `;
  return 'No results found. Review your configured exclusions and check your gitignore files - ';
}

export const LIMIT_HIT_MESSAGE =
  'The result set only contains a subset of all matches. Be more specific in your search to narrow down the results.';

const occurrences = (count: number) => `${count} occurrence${count === 1 ? '' : 's'}`;
const acrossFiles = (count: number) => `across ${count} file${count === 1 ? '' : 's'}`;

/** "Preserve Case", as VS Code does it: the replacement takes the case of the match — all upper
 * case, all lower case, that of its first character — and segment by segment when both are
 * joined by `-`, or by `_`. */
export function inTheCaseOf(match: string, replacement: string): string {
  if (!match) return replacement;
  const joinedBy = (joiner: string) =>
    match.includes(joiner) && replacement.includes(joiner) && match.split(joiner).length === replacement.split(joiner).length;
  const bySegments = (joiner: string) => {
    const matchParts = match.split(joiner);
    return replacement
      .split(joiner)
      .map((part, index) => `${inTheCaseOf(matchParts[index] ?? '', part)}${joiner}`)
      .join('')
      .slice(0, -1);
  };
  if (joinedBy('-') && !joinedBy('_')) return bySegments('-');
  if (joinedBy('_') && !joinedBy('-')) return bySegments('_');
  const first = match[0];
  if (match.toUpperCase() === match) return replacement.toUpperCase();
  if (match.toLowerCase() === match) return replacement.toLowerCase();
  if (first !== first.toLowerCase() && replacement.length > 0) return replacement[0].toUpperCase() + replacement.slice(1);
  if (first.toUpperCase() !== first && replacement.length > 0) return replacement[0].toLowerCase() + replacement.slice(1);
  return replacement;
}

/** What a match is replaced with: the replace text — with the groups of a regular expression
 * put in where `$1`, `$<name>`, `$&` and `$$` stand — in the case of the match when that is kept. */
export function replacementFor(
  match: MatchRow,
  options: SearchOptions,
  query: string,
  replace: string,
  preserveCase: boolean,
): string {
  let text = replace;
  if (options.regex) {
    try {
      const source = query.trim();
      const pattern = new RegExp(source, `${options.caseSensitive ? '' : 'i'}g`);
      pattern.lastIndex = match.start;
      const found = pattern.exec(match.text);
      if (found && found.index === match.start && found[0].length === match.end - match.start) {
        text = found[0].replace(new RegExp(source, options.caseSensitive ? '' : 'i'), (...args: unknown[]) => {
          const parts = args.slice(1, -2) as string[];
          const named = (args[args.length - 1] ?? undefined) as Record<string, string | undefined> | undefined;
          return replace.replace(/\$(\$|&|\d{1,2}|<[^>]+>)/g, (_, ref: string) => {
            if (ref === '$') return '$';
            if (ref === '&') return found[0];
            if (ref.startsWith('<')) return named?.[ref.slice(1, -1)] ?? '';
            return parts[Number(ref) - 1] ?? '';
          });
        });
      }
    } catch {
      // Not a pattern JavaScript knows: the replace text goes in as it says.
    }
  }
  return preserveCase ? inTheCaseOf(match.text.slice(match.start, match.end), text) : text;
}

/** The content with the given matches replaced, each by what `replacement` gives for it. A match
 * whose text is no longer on its line — the file changed since the search — is left alone. */
export function replaceMatches(
  content: string,
  matches: readonly MatchRow[],
  replacement: (match: MatchRow) => string,
): { content: string; count: number } {
  const lines = content.split('\n');
  let count = 0;
  // From the end of the file to its start, and on a line from its end: what is replaced no
  // longer shifts what is left.
  const ordered = [...matches].sort((a, b) => b.line - a.line || b.start - a.start);
  for (const match of ordered) {
    const line = lines[match.line - 1];
    if (line === undefined) continue;
    const at = match.column - 1;
    const was = match.text.slice(match.start, match.end);
    if (line.slice(at, at + was.length) !== was) continue;
    lines[match.line - 1] = line.slice(0, at) + replacement(match) + line.slice(at + was.length);
    count += 1;
  }
  return { content: lines.join('\n'), count };
}

/** `Replace 2 occurrences across 1 file with 'x'?` */
export function replaceAllQuestion(results: number, files: number, replace: string): string {
  return `Replace ${occurrences(results)} ${acrossFiles(files)} with '${replace}'?`;
}

/** `Replaced 2 occurrences across 1 file with 'x'.` */
export function replaceAllDone(results: number, files: number, replace: string): string {
  return `Replaced ${occurrences(results)} ${acrossFiles(files)} with '${replace}'.`;
}

const compareNames = (a: string, b: string) =>
  a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** The lines of a search as the rows of the Search view: one by match, under their files, in the
 * order of the files and their lines. A file's folder is shown with `separator`, the one of the
 * system, as VS Code shows it. */
export function resultsOf(
  lines: readonly SearchLine[],
  separator: '/' | '\\' = '/',
): { matches: MatchRow[]; files: FileResults[] } {
  const files: FileResults[] = [];
  const matches: MatchRow[] = [];
  for (const line of lines) {
    let file = files[files.length - 1];
    if (!file || file.path !== line.path) {
      const parts = line.path.split('/');
      file = {
        kind: 'file',
        id: `file:${line.path}`,
        path: line.path,
        name: parts[parts.length - 1] ?? line.path,
        dir: parts.slice(0, -1).join(separator),
        matches: [],
      };
      files.push(file);
    }
    for (const [start, end] of line.ranges) {
      const match: MatchRow = {
        id: `match:${line.path}:${line.line}:${start}`,
        path: line.path,
        line: line.line,
        text: line.text,
        offset: line.offset,
        start,
        end,
        column: line.offset + start,
      };
      file.matches.push(match);
      matches.push(match);
    }
  }
  return { matches, files };
}

interface MutableFolder {
  names: string[];
  path: string;
  folders: Map<string, MutableFolder>;
  files: FileResults[];
}

const folderCount = (folder: MutableFolder): number =>
  folder.files.reduce((sum, file) => sum + file.matches.length, 0) +
  [...folder.folders.values()].reduce((sum, child) => sum + folderCount(child), 0);

const toNode = (folder: MutableFolder, compress: boolean): FolderNode => {
  // A folder with nothing but one folder in it is shown with it: `src\app\inbox` as one row —
  // except at the top, where a folder of the workspace stands by itself, as in the Explorer.
  const names = [...folder.names];
  let inner = folder;
  while (compress && inner.folders.size === 1 && inner.files.length === 0) {
    const only = [...inner.folders.values()][0];
    names.push(...only.names);
    inner = only;
  }
  return {
    kind: 'folder',
    id: `folder:${inner.path}`,
    names,
    path: inner.path,
    count: folderCount(folder),
    children: [...[...inner.folders.values()].map((child) => toNode(child, true)), ...inner.files].sort(compareNodes),
  };
};

const compareNodes = (a: TreeNode, b: TreeNode): number => {
  // Folders come before files; among themselves, by name.
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
  return compareNames(a.kind === 'folder' ? a.names[a.names.length - 1] : a.name, b.kind === 'folder' ? b.names[b.names.length - 1] : b.name);
};

/** The files of a search under their folders: the tree mode's roots — folders, and files at the
 * top — folders first. */
export function folderTreeOf(files: readonly FileResults[]): TreeNode[] {
  const root: MutableFolder = { names: [], path: '', folders: new Map(), files: [] };
  for (const file of files) {
    let folder = root;
    let path = '';
    for (const segment of file.path.split('/').slice(0, -1)) {
      path = path ? `${path}/${segment}` : segment;
      let child = folder.folders.get(segment);
      if (!child) {
        child = { names: [segment], path, folders: new Map(), files: [] };
        folder.folders.set(segment, child);
      }
      folder = child;
    }
    folder.files.push(file);
  }
  // A workspace whose results all sit in one folder does not show that folder: what is in it is
  // the top.
  const top: TreeNode[] = [...[...root.folders.values()].map((folder) => toNode(folder, false)), ...root.files].sort(compareNodes);
  return top.length === 1 && top[0].kind === 'folder' ? top[0].children : top;
}

/** The roots of the tree by the view's mode: the files, or their folders. */
export function rootsOf(files: readonly FileResults[], mode: ViewMode): TreeNode[] {
  const sorted = [...files].sort((a, b) => compareNames(a.path, b.path));
  return mode === 'list' ? sorted : folderTreeOf(sorted);
}

/** Every row the tree shows with these folders and files open, from top to bottom. */
export function visibleRows(roots: readonly TreeNode[], open: ReadonlySet<string>): SearchRow[] {
  const rows: SearchRow[] = [];
  const walk = (nodes: readonly TreeNode[], depth: number) => {
    for (const node of nodes) {
      if (node.kind === 'folder') {
        rows.push({ kind: 'folder', node, depth });
        if (open.has(node.id)) walk(node.children, depth + 1);
      } else {
        rows.push({ kind: 'file', node, depth });
        if (open.has(node.id)) {
          for (const match of node.matches) rows.push({ kind: 'match', node: match, file: node, depth: depth + 1 });
        }
      }
    }
  };
  walk(roots, 0);
  return rows;
}

/** Every folder and file with matches that can be opened, from top to bottom. */
export const openableOf = (roots: readonly TreeNode[]): string[] => {
  const ids: string[] = [];
  const walk = (nodes: readonly TreeNode[]) => {
    for (const node of nodes) {
      if (node.kind === 'folder') {
        ids.push(node.id);
        walk(node.children);
      } else if (node.matches.length > 0) {
        ids.push(node.id);
      }
    }
  };
  walk(roots);
  return ids;
};

/** "Collapse All" as VS Code does it, one step at a time. Gives what stays open. While a match
 * shows, every file closes — and the folders stay as they are. Otherwise nothing: what is
 * open is under what is closed, and it closes too. */
export function collapseAllStep(roots: readonly TreeNode[], open: ReadonlySet<string>): Set<string> {
  const rows = visibleRows(roots, open);
  if (rows.some((row) => row.kind === 'match')) {
    // Every file closes; the folders stay as they are.
    return new Set([...open].filter((id) => !rows.some((row) => row.kind === 'file' && row.node.id === id)));
  }
  return new Set();
}

/** A file pattern as VS Code takes it — `*` within a folder, two stars across folders, `?` one
 * character — as a regular expression: two stars and a slash are any number of folders, or none. */
function globRegExp(pattern: string): RegExp | null {
  const letters = pattern.replace(/^\.\//, '');
  let source = '';
  for (let at = 0; at < letters.length; ) {
    const letter = letters[at];
    if (letter === '*') {
      if (letters[at + 1] === '*' && letters[at + 2] === '/') {
        source += '(?:.*/)?';
        at += 3;
        continue;
      }
      if (letters[at + 1] === '*') {
        source += '.*';
        at += 2;
        continue;
      }
      source += '[^/]*';
      at += 1;
      continue;
    }
    if (letter === '?') {
      source += '[^/]';
    } else if ('\\^$.|+()[]{}'.includes(letter)) {
      source += `\\${letter}`;
    } else {
      source += letter;
    }
    at += 1;
  }
  try {
    return new RegExp(`^${source}$`, 'i');
  } catch {
    return null;
  }
}

/** Whether a path is of a file pattern: with a `/` in it, for the path from the root; without,
 * for the file's name — or any folder's — anywhere. As the backend reads them; this is for what
 * runs without it: the browser preview, and the tests' stand-in. */
export function filePatternMatches(path: string, pattern: string): boolean {
  const re = globRegExp(pattern);
  if (!re) return false;
  return re.test(path) || (!pattern.includes('/') && path.split('/').some((part) => re.test(part)));
}

/** Whether a file is in the search's scope: of one of `files to include` when there are any, and
 * of none of `files to exclude` — patterns comma-separated, as they are typed. */
export function fileInScope(path: string, scope: { include: string; exclude: string }): boolean {
  const split = (value: string) => value.split(',').map((part) => part.trim()).filter(Boolean);
  if (split(scope.exclude).some((pattern) => filePatternMatches(path, pattern))) return false;
  const include = split(scope.include);
  return include.length === 0 || include.some((pattern) => filePatternMatches(path, pattern));
}
