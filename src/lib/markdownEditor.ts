/**
 * The markdown editor behind every markdown field in the app (the chat
 * composer, the message editor, agent and repo descriptions): toolbar actions,
 * keyboard shortcuts, list continuation. Pure text in → text + caret out, so
 * nothing here touches the DOM and node tests cover it; `markdownComposer.tsx`
 * binds it to textareas.
 */

/** A field's text and its selection (`start`..`end`, equal when collapsed). */
export interface Range {
  value: string;
  start: number;
  end: number;
}

/** A change: the new text and where the selection goes. */
export type Edit = Range;

export type MdActionName =
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'codeBlock'
  | 'heading'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'heading4'
  | 'paragraph'
  | 'link'
  | 'image'
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'quote'
  | 'table'
  | 'math'
  | 'mathBlock'
  | 'divider'
  | 'clearFormatting';

const lineStartIndex = (value: string, pos: number): number =>
  pos === 0 ? 0 : value.lastIndexOf('\n', pos - 1) + 1;

const lineEndIndex = (value: string, pos: number): number => {
  const index = value.indexOf('\n', pos);
  return index === -1 ? value.length : index;
};

const isBlank = (line: string): boolean => line.trim() === '';

interface Block {
  from: number;
  to: number;
  lines: string[];
}

/** The whole lines a selection touches. A selection ending right after a
 * newline doesn't include the line that follows. */
function blockOf(range: Range): Block {
  const from = lineStartIndex(range.value, range.start);
  let end = range.end;
  if (end > range.start && end > from && range.value[end - 1] === '\n') end -= 1;
  const to = lineEndIndex(range.value, end);
  return { from, to, lines: range.value.slice(from, to).split('\n') };
}

/** Rewrites lines (a `null` keeps the line) and moves the selection with
 * them: whatever each line's block marker gained or lost shifts the caret,
 * and a caret inside the marker lands right after it. Null when no line
 * changed. */
function applyLines(range: Range, transform: (line: string, index: number) => string | null): Edit | null {
  const block = blockOf(range);
  const lines = block.lines.map((line, index) => {
    const next = transform(line, index);
    return next ?? line;
  });
  if (lines.every((line, index) => line === block.lines[index])) return null;
  const value = range.value.slice(0, block.from) + lines.join('\n') + range.value.slice(block.to);
  const remap = (pos: number): number => {
    let oldOffset = block.from;
    let newOffset = block.from;
    for (let index = 0; index < block.lines.length; index += 1) {
      const length = block.lines[index].length;
      const last = index === block.lines.length - 1;
      if (pos <= oldOffset + length + (last ? 0 : 1)) {
        const column = pos - oldOffset;
        const before = markerWidth(block.lines[index]);
        const after = markerWidth(lines[index]);
        return newOffset + (column <= before ? after : column + after - before);
      }
      oldOffset += length + 1;
      newOffset += lines[index].length + 1;
    }
    return newOffset;
  };
  return { value, start: remap(range.start), end: remap(range.end) };
}

/** The indentation, list marker, heading hashes, quote signs and task box a
 * line starts with — everything before its text. */
const MARKER = /^(\s*)(?:(>|#{1,6}|[-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?)?/;

function markerWidth(line: string): number {
  return MARKER.exec(line)?.[0].length ?? 0;
}

/* ---------- inline ---------- */

/** Wraps the selection in a marker (`**`, `_`, `~~`, `` ` ``, `$`); wraps it
 * again and the markers come off. With nothing selected, an empty pair goes in
 * with the caret between the markers, ready for the text. */
export function toggleWrap(range: Range, marker: string): Edit {
  const { value, start, end } = range;
  const size = marker.length;
  const selected = value.slice(start, end);
  if (value.slice(start - size, start) === marker && value.slice(end, end + size) === marker) {
    return { value: value.slice(0, start - size) + selected + value.slice(end + size), start: start - size, end: end - size };
  }
  if (selected.length >= size * 2 && selected.startsWith(marker) && selected.endsWith(marker)) {
    return { value: value.slice(0, start) + selected.slice(size, -size) + value.slice(end), start, end: end - size * 2 };
  }
  if (!selected) {
    return { value: value.slice(0, start) + marker + marker + value.slice(end), start: start + size, end: start + size };
  }
  const lead = selected.length - selected.trimStart().length;
  const trail = selected.length - selected.trimEnd().length;
  const core = selected.slice(lead, selected.length - trail);
  const body = selected.slice(0, lead) + marker + core + marker + selected.slice(selected.length - trail);
  const coreStart = start + lead + size;
  return { value: value.slice(0, start) + body + value.slice(end), start: coreStart, end: coreStart + core.length };
}

/* ---------- line prefixes ---------- */

interface ListLine {
  indent: string;
  /** `-`, `*`, `+`, `1.`, `1)` — empty when the line isn't an item. */
  marker: string;
  task: boolean;
  /** Characters the indent, marker and task box take. */
  width: number;
}

const LIST_LINE = /^(\s*)(?:([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?)?/;
const HEADING_LINE = /^(\s*)(#{1,6})[ \t]+/;

function parseListLine(line: string): ListLine {
  const match = LIST_LINE.exec(line);
  return { indent: match?.[1] ?? '', marker: match?.[2] ?? '', task: !!match?.[4], width: match?.[0].length ?? 0 };
}

const isOrdered = (marker: string): boolean => /^\d/.test(marker);

export type ListKind = 'bullet' | 'ordered' | 'task';

/** Turns the selected lines into a bullet, numbered or task list — an item
 * of another kind changes kind in place. Lines that all are that list already
 * turn back into paragraphs. */
export function toggleList(range: Range, kind: ListKind): Edit {
  const lines = blockOf(range).lines;
  const parsed = lines.map(parseListLine);
  const isKind = (item: ListLine): boolean =>
    !!item.marker &&
    (kind === 'bullet' ? !isOrdered(item.marker) && !item.task : kind === 'task' ? item.task : isOrdered(item.marker) && !item.task);
  const active = parsed.some((_, index) => !isBlank(lines[index])) && parsed.every((item, index) => isBlank(lines[index]) || isKind(item));
  const numbers = new Map<string, number>();
  return (
    applyLines(range, (line, index) => {
      if (isBlank(line)) return null;
      const item = parsed[index];
      const rest = line.slice(item.width);
      if (active) return item.indent + rest;
      let marker = '- ';
      if (kind === 'task') marker = '- [ ] ';
      else if (kind === 'ordered') {
        const number = (numbers.get(item.indent) ?? 0) + 1;
        numbers.set(item.indent, number);
        marker = `${number}. `;
      }
      return item.indent + marker + rest;
    }) ?? range
  );
}

/** `#`, `##`… on the selected lines; a line that is already a heading of that
 * level (or any heading, for level 0) goes back to a paragraph. */
export function setHeading(range: Range, level: number): Edit {
  return (
    applyLines(range, (line) => {
      if (isBlank(line)) return null;
      const heading = HEADING_LINE.exec(line);
      if (heading) {
        const body = line.slice(heading[0].length);
        if (level === 0 || heading[2].length === level) return heading[1] + body;
        return heading[1] + '#'.repeat(level) + ' ' + body;
      }
      if (level === 0) return null;
      const lead = line.length - line.trimStart().length;
      return line.slice(0, lead) + '#'.repeat(level) + ' ' + line.slice(lead);
    }) ?? range
  );
}

/** The toolbar's heading button: paragraph → h2 → h3 → h4 → paragraph. */
export function cycleHeading(range: Range): Edit {
  const heading = HEADING_LINE.exec(blockOf(range).lines[0] ?? '');
  const current = heading ? heading[2].length : 0;
  return setHeading(range, current === 0 ? 2 : current >= 4 ? 0 : current + 1);
}

/** `> ` on the selected lines; lines that all carry it lose one level. */
export function toggleQuote(range: Range): Edit {
  const lines = blockOf(range).lines;
  const quoted = (line: string): boolean => /^>\s?/.test(line);
  const active = lines.some((line) => !isBlank(line)) && lines.every((line) => isBlank(line) || quoted(line));
  return (
    applyLines(range, (line) => {
      if (isBlank(line)) return null;
      return active ? line.replace(/^>\s?/, '') : '> ' + line;
    }) ?? range
  );
}

/* ---------- blocks ---------- */

/** Puts a block (a fence, a table, a divider…) on lines of its own, with a
 * blank line before it and after, and places the selection by offsets into
 * the block text — the range between `select`, or the caret at `caret`;
 * `'after'` is the empty line below the block, where text goes on without
 * touching the block itself. */
export function insertBlock(range: Range, block: string, caret: number | 'after' = 0, select?: [number, number]): Edit {
  const head = range.value.slice(0, range.start);
  const tail = range.value.slice(range.end);
  let prefix = '';
  if (head.trim()) prefix = head.endsWith('\n') ? '\n' : '\n\n';
  else if (head.endsWith('\n') && !head.endsWith('\n\n')) prefix = '\n';
  let suffix = '';
  if (tail.startsWith('\n')) suffix = tail.trim() && !tail.startsWith('\n\n') ? '\n' : '';
  else if (tail) suffix = '\n\n';
  else suffix = block.endsWith('\n') ? '' : '\n';
  const at = head.length + prefix.length;
  const value = head + prefix + block + suffix + tail;
  if (select) return { value, start: at + select[0], end: at + select[1] };
  const offset = caret === 'after' ? block.length + ((suffix + tail).startsWith('\n') ? 1 : 0) : caret;
  return { value, start: at + offset, end: at + offset };
}

/** The selection becomes a fenced code block (an empty one when nothing is
 * selected); the caret lands on the line below it. */
export function fenceCode(range: Range): Edit {
  const selected = range.value.slice(range.start, range.end);
  if (!selected) return insertBlock(range, '```\n\n```', 4);
  const block = '```\n' + selected + '\n```';
  return insertBlock({ value: range.value.slice(0, range.start) + range.value.slice(range.end), start: range.start, end: range.start }, block, 'after');
}

/** `[text](url)` around the selection, with the URL selected so a pasted link
 * lands in it. A selected URL becomes the target of a new link; with nothing
 * selected, the label is. */
export function insertLink(range: Range, image = false): Edit {
  const selected = range.value.slice(range.start, range.end);
  const start = range.start;
  const lead = image ? '![' : '[';
  let label = selected;
  let url = 'https://';
  if (/^(?:https?:\/\/|mailto:|#)/i.test(selected.trim())) {
    label = image ? 'image' : 'link';
    url = selected.trim();
  } else if (!selected) {
    label = image ? 'alt text' : 'link text';
  }
  const body = `${lead}${label}](${url})`;
  const value = range.value.slice(0, start) + body + range.value.slice(range.end);
  const labelAt = start + lead.length;
  if (!selected) return { value, start: labelAt, end: labelAt + label.length };
  const urlAt = labelAt + label.length + 2;
  return { value, start: urlAt, end: urlAt + url.length };
}

const TABLE_BLOCK = '| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Cell | Cell | Cell |';

/** Runs one toolbar action / shortcut on the field. */
export function runAction(name: MdActionName, range: Range): Edit {
  switch (name) {
    case 'bold':
      return toggleWrap(range, '**');
    case 'italic':
      return toggleWrap(range, '_');
    case 'strike':
      return toggleWrap(range, '~~');
    case 'code':
      return toggleWrap(range, '`');
    case 'codeBlock':
      return fenceCode(range);
    case 'heading':
      return cycleHeading(range);
    case 'heading1':
      return setHeading(range, 1);
    case 'heading2':
      return setHeading(range, 2);
    case 'heading3':
      return setHeading(range, 3);
    case 'heading4':
      return setHeading(range, 4);
    case 'paragraph':
      return setHeading(range, 0);
    case 'link':
      return insertLink(range);
    case 'image':
      return insertLink(range, true);
    case 'bullet':
      return toggleList(range, 'bullet');
    case 'ordered':
      return toggleList(range, 'ordered');
    case 'task':
      return toggleList(range, 'task');
    case 'quote':
      return toggleQuote(range);
    case 'table':
      return insertBlock(range, TABLE_BLOCK, 0, [2, 10]);
    case 'math':
      return toggleWrap(range, '$');
    case 'mathBlock':
      return insertBlock(range, '$$\n\n$$', 3);
    case 'divider':
      return insertBlock(range, '---', 'after');
    case 'clearFormatting': {
      const text = stripMarkdown(range.value.slice(range.start, range.end));
      return { value: range.value.slice(0, range.start) + text + range.value.slice(range.end), start: range.start, end: range.start + text.length };
    }
    default:
      return range;
  }
}

/** The label shown with an action (tooltips, shortcut help). */
export const ACTION_LABELS: Record<MdActionName, string> = {
  bold: 'Bold **…**',
  italic: 'Italic _…_',
  strike: 'Strikethrough ~~…~~',
  code: 'Code',
  codeBlock: 'Code block ```',
  heading: 'Heading ##',
  heading1: 'Heading 1 #',
  heading2: 'Heading 2 ##',
  heading3: 'Heading 3 ###',
  heading4: 'Heading 4 ####',
  paragraph: 'Paragraph',
  link: 'Link […](url)',
  image: 'Image ![alt](url)',
  bullet: 'Bullet list -',
  ordered: 'Ordered list 1.',
  task: 'Task list - [ ]',
  quote: 'Quote >',
  table: 'Table',
  math: 'Inline math $…$',
  mathBlock: 'Math block $$',
  divider: 'Divider ---',
  clearFormatting: 'Clear formatting',
};

/* ---------- keyboard shortcuts ---------- */

export interface KeyShape {
  /** `KeyboardEvent.key` */
  key: string;
  /** `KeyboardEvent.code` (`Digit7` whatever the layout makes Shift+7 print) */
  code: string;
  /** Ctrl on Windows and Linux, Command on macOS */
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
}

/** The markdown action a key combination means, or null when it isn't one. */
export function markdownShortcut(key: KeyShape): MdActionName | null {
  if (!key.ctrl || key.alt && key.shift) return null;
  const name = key.key.toLowerCase();
  if (key.alt) {
    if (key.code === 'KeyT') return 'table';
    const digit = /^Digit([0-4])$/.exec(key.code)?.[1];
    return digit ? (digit === '0' ? 'paragraph' : (`heading${digit}` as MdActionName)) : null;
  }
  if (key.shift) {
    if (name === 'x') return 'strike';
    if (name === 'e') return 'codeBlock';
    if (name === 'k') return 'image';
    if (name === 'm') return 'mathBlock';
    if (key.code === 'Digit7') return 'ordered';
    if (key.code === 'Digit8') return 'bullet';
    if (key.code === 'Digit9') return 'task';
    return null;
  }
  switch (name) {
    case 'b':
      return 'bold';
    case 'i':
      return 'italic';
    case 'e':
      return 'code';
    case 'k':
      return 'link';
    case 'q':
      return 'quote';
    case 'm':
      return 'math';
    case '\\':
      return 'clearFormatting';
    default:
      return null;
  }
}

/** Shortcuts as the toolbar's tooltips spell them. */
export const ACTION_SHORTCUTS: Partial<Record<MdActionName, string>> = {
  bold: 'Ctrl+B',
  italic: 'Ctrl+I',
  strike: 'Ctrl+Shift+X',
  code: 'Ctrl+E',
  codeBlock: 'Ctrl+Shift+E',
  heading: 'Ctrl+Alt+1-4',
  link: 'Ctrl+K',
  image: 'Ctrl+Shift+K',
  bullet: 'Ctrl+Shift+8',
  ordered: 'Ctrl+Shift+7',
  task: 'Ctrl+Shift+9',
  quote: 'Ctrl+Q',
  table: 'Ctrl+Alt+T',
  math: 'Ctrl+M',
  mathBlock: 'Ctrl+Shift+M',
  clearFormatting: 'Ctrl+\\',
};

/* ---------- typing behaviour ---------- */

/** True while the caret sits in an open ``` or ~~~ fence: there Enter is a
 * newline and Tab indents, whatever the field does with Enter elsewhere. */
export function insideFence(value: string, caret: number): boolean {
  let open: { char: string; length: number } | null = null;
  for (const line of value.slice(0, caret).split('\n')) {
    const fence = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence) continue;
    if (open) {
      // only the same character, as long as the opening fence, closes it
      if (fence[1][0] === open.char && fence[1].length >= open.length && !fence[2].trim()) open = null;
    } else {
      open = { char: fence[1][0], length: fence[1].length };
    }
  }
  return open !== null;
}

/** Enter inside a list item: the next item follows below, number counted up
 * and task box kept. Enter on an empty item ends the list instead — an
 * indented one first steps out one level. Null when the selection isn't
 * collapsed or the caret isn't in an item (after its marker). */
export function continueList(range: Range): Edit | null {
  const { value, start, end } = range;
  if (start !== end) return null;
  const from = lineStartIndex(value, start);
  const to = lineEndIndex(value, start);
  const line = value.slice(from, to);
  const item = parseListLine(line);
  if (!item.marker || start - from < item.width) return null;
  const rest = line.slice(item.width);
  const head = value.slice(0, from);
  if (!rest.trim()) {
    if (item.indent) {
      const outdent = item.indent.endsWith('\t') ? 1 : Math.min(2, item.indent.length);
      const kept = item.width - outdent;
      return { value: head + line.slice(outdent) + value.slice(to), start: from + kept, end: from + kept };
    }
    const after = to < value.length ? value.slice(to + 1) : '';
    return { value: head + after, start: from, end: from };
  }
  let marker = `${item.marker} `;
  if (isOrdered(item.marker)) marker = `${Number(item.marker.slice(0, -1)) + 1}${item.marker.slice(-1)} `;
  if (item.task) marker += '[ ] ';
  const inserted = '\n' + item.indent + marker;
  return { value: value.slice(0, start) + inserted + value.slice(end), start: start + inserted.length, end: start + inserted.length };
}

/** Tab / Shift+Tab inside a list: the selected items move one level in or
 * out. Null when no selected line is an item. */
export function indentList(range: Range, out: boolean): Edit | null {
  const lines = blockOf(range).lines;
  if (!lines.some((line) => parseListLine(line).marker)) return null;
  return applyLines(range, (line) => {
    const item = parseListLine(line);
    if (!item.marker) return null;
    if (!out) return '  ' + line;
    if (!item.indent) return null;
    const outdent = item.indent.endsWith('\t') ? 1 : Math.min(2, item.indent.length);
    return line.slice(outdent);
  });
}

/** The markdown markers off a piece of text ("Clear formatting"). */
export function stripMarkdown(text: string): string {
  return text
    .replace(/^\s{0,3}(?:```+|~~~+)[^\n]*$/gm, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^\s{0,3}(?:#{1,6}[ \t]+|>\s?)+/gm, (prefix: string) => {
      // a quoted heading keeps its quote levels
      const quotes = prefix.match(/>/g)?.length ?? 0;
      return '> '.repeat(quotes);
    })
    .replace(/^(\s*)(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '$1')
    .replace(/^\s{0,3}(?:[-*_][ \t]*){3,}$/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<([a-z][a-z0-9+.-]*:[^>\s]*|[^>\s]+@[^\s>]+)>/gi, '$1')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/\*\*(?=\S)([^*]+?)(?<=\S)\*\*/g, '$1')
    .replace(/__(?=\S)([^_]+?)(?<=\S)__/g, '$1')
    .replace(/~~(?=\S)([^~]+?)(?<=\S)~~/g, '$1')
    .replace(/(^|[^\w*\\])\*(?=\S)([^*\n]*?)(?<=\S)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^\w_\\])_(?=\S)([^_\n]*?)(?<=\S)_(?!\w)/g, '$1$2')
    .replace(/\$\$?([^$\n]+)\$\$?/g, '$1');
}
