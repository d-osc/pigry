/**
 * The markdown editing pieces every markdown field shares: the formatting
 * toolbar, the syntax layer that colours markdown while it is typed, the
 * Write/Preview switch, keyboard and paste handling. The text math lives in
 * `markdownEditor.ts`; this file binds it to textareas.
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Bold,
  ChevronDown,
  Code,
  Heading2,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListOrdered,
  ListPlus,
  ListTodo,
  Minus,
  Quote,
  RemoveFormatting,
  Sigma,
  SquareCode,
  Strikethrough,
  Table,
} from 'lucide-react';
import { htmlToMarkdown, isRichHtml } from './htmlToMarkdown';
import { renderMarkdown } from './markdown';
import {
  ACTION_LABELS,
  ACTION_SHORTCUTS,
  continueList,
  indentList,
  insideFence,
  markdownShortcut,
  runAction,
  type Edit,
  type MdActionName,
} from './markdownEditor';

/* ---------- putting an edit into a field ---------- */

/** Applies an edit: the text goes through the field's owner, the selection
 * follows once the DOM has the new text. */
export type Commit = (edit: Edit) => void;

/** The committer of one field: its textarea and the setter that owns its text.
 * `after` runs with every edit the field doesn't type (toolbar, shortcut,
 * paste) — the chat resets its mention picker and input history there. */
export function useFieldCommitter(
  fieldRef: RefObject<HTMLTextAreaElement | null>,
  setValue: (value: string) => void,
  after?: () => void,
): Commit {
  return useCallback(
    (edit) => {
      setValue(edit.value);
      after?.();
      requestAnimationFrame(() => {
        const field = fieldRef.current;
        if (!field) return;
        field.focus();
        field.setSelectionRange(edit.start, edit.end);
      });
    },
    [fieldRef, setValue, after],
  );
}

/** The field's text and selection right now. */
const rangeOf = (field: HTMLTextAreaElement, value: string): Edit => ({
  value,
  start: field.selectionStart,
  end: field.selectionEnd,
});

/* ---------- keyboard ---------- */

export interface MarkdownKeyOptions {
  value: string;
  commit: Commit;
  /** Tab / Shift+Tab move list items in and out (and indent inside a code
   * fence). Leave out where Tab moves focus. */
  tabIndent?: boolean;
  /** Enter on a list item starts the next one. Off where Enter sends and the
   * user chose not to continue lists. */
  continueLists?: boolean;
}

/** The markdown keys of a textarea: formatting shortcuts, Tab in lists and
 * fences, Enter in lists and fences. Returns true when the key was handled —
 * call it before whatever else the field does with keys, and skip the rest.
 * `commit` comes from `useFieldCommitter` for the same field. */
export function useMarkdownKeys({ value, commit, tabIndent = true, continueLists = true }: MarkdownKeyOptions) {
  return useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (event.nativeEvent.isComposing) return false;
      const field = event.currentTarget;
      const range = rangeOf(field, value);
      const take = (edit: Edit) => {
        event.preventDefault();
        // The app's own shortcuts listen on window and don't check whether
        // the key was handled on the way up.
        event.stopPropagation();
        commit(edit);
      };

      const action = markdownShortcut({
        key: event.key,
        code: event.code,
        ctrl: event.ctrlKey || event.metaKey,
        shift: event.shiftKey,
        alt: event.altKey,
      });
      if (action) {
        take(runAction(action, range));
        return true;
      }

      const plain = !event.ctrlKey && !event.metaKey && !event.altKey;

      if (tabIndent && event.key === 'Tab' && plain) {
        if (range.start === range.end && insideFence(value, range.start)) {
          take({ value: value.slice(0, range.start) + '  ' + value.slice(range.end), start: range.start + 2, end: range.start + 2 });
          return true;
        }
        const indented = indentList(range, event.shiftKey);
        if (indented) {
          take(indented);
          return true;
        }
      }

      // Enter inside an open code fence is a newline, whatever Enter means
      // elsewhere in the field.
      if (event.key === 'Enter' && plain && !event.shiftKey && range.start === range.end) {
        if (insideFence(value, range.start)) {
          take({ value: value.slice(0, range.start) + '\n' + value.slice(range.end), start: range.start + 1, end: range.start + 1 });
          return true;
        }
        const next = continueLists ? continueList(range) : null;
        if (next) {
          take(next);
          return true;
        }
      }
      return false;
    },
    [value, commit, tabIndent, continueLists],
  );
}

/* ---------- paste ---------- */

/** Rich text on the clipboard (a browser, ChatGPT, Word, Excel…) pastes as
 * markdown. Returns true when it handled the paste. */
export function handleMarkdownPaste(
  event: ClipboardEvent<HTMLTextAreaElement>,
  value: string,
  commit: Commit,
): boolean {
  const html = event.clipboardData.getData('text/html');
  if (!isRichHtml(html)) return false;
  event.preventDefault();
  const markdown = htmlToMarkdown(html);
  const field = event.currentTarget;
  const start = field.selectionStart;
  const end = field.selectionEnd;
  commit({ value: value.slice(0, start) + markdown + value.slice(end), start: start + markdown.length, end: start + markdown.length });
  return true;
}

/* ---------- syntax layer ---------- */

interface Piece {
  kind: string;
  text?: string;
  children?: Piece[];
}

const text = (value: string): Piece => ({ kind: 'text', text: value });
const mark = (value: string): Piece => ({ kind: 'mark', text: value });

const isSpace = (char: string | undefined): boolean => char === ' ' || char === '\t';

/** Where a closing delimiter sits after `from`, or -1. It can't follow a
 * space, and it can't be the start of a longer run (`**` closing a `*`). */
function closingAt(line: string, from: number, delimiter: string): number {
  let at = line.indexOf(delimiter, from);
  while (at >= 0) {
    const clean = !isSpace(line[at - 1]) && line[at + delimiter.length] !== delimiter[0];
    if (clean) return at;
    at = line.indexOf(delimiter, at + delimiter.length);
  }
  return -1;
}

/** Splits a run of running text into its inline markdown pieces. */
function inlinePieces(line: string): Piece[] {
  const out: Piece[] = [];
  let pending = '';
  let index = 0;
  const flush = () => {
    if (!pending) return;
    out.push(text(pending));
    pending = '';
  };
  const delimited = (delimiter: string, kind: string, word: boolean) => {
    if (line[index + delimiter.length] === undefined || isSpace(line[index + delimiter.length])) return false;
    if (word && /[\w@]/.test(line[index - 1] ?? '')) return false;
    const close = closingAt(line, index + delimiter.length, delimiter);
    if (close < 0) return false;
    flush();
    out.push(mark(delimiter), { kind, children: inlinePieces(line.slice(index + delimiter.length, close)) }, mark(delimiter));
    index = close + delimiter.length;
    return true;
  };
  /** `![alt](url)`, `[text](url)`, `[text][ref]` and `[^note]`. */
  const link = (): boolean => {
    const image = line[index] === '!';
    const open = index + (image ? 1 : 0);
    if (line[open] !== '[') return false;
    const bracket = line.indexOf(']', open + 1);
    if (bracket < 0) return false;
    const after = line[bracket + 1];
    if (after === '(') {
      const end = line.indexOf(')', bracket + 2);
      if (end < 0) return false;
      flush();
      if (image) out.push(mark('!'));
      out.push(mark('['), { kind: 'label', children: inlinePieces(line.slice(open + 1, bracket)) }, mark(']('));
      out.push({ kind: 'url', text: line.slice(bracket + 2, end) }, mark(')'));
      index = end + 1;
      return true;
    }
    if (after === '[') {
      const end = line.indexOf(']', bracket + 2);
      if (end < 0) return false;
      flush();
      out.push(mark(line.slice(index, end + 1)));
      index = end + 1;
      return true;
    }
    if (line[open + 1] !== '^') return false;
    flush();
    out.push(mark(line.slice(index, bracket + 1)));
    index = bracket + 1;
    return true;
  };

  while (index < line.length) {
    const char = line[index];
    if (char === '\\' && index + 1 < line.length) {
      pending += line.slice(index, index + 2);
      index += 2;
    } else if (char === '`') {
      let run = 1;
      while (line[index + run] === '`') run += 1;
      const close = line.indexOf('`'.repeat(run), index + run);
      if (close < 0) {
        pending += line.slice(index, index + run);
        index += run;
      } else {
        flush();
        out.push({ kind: 'code', text: line.slice(index, close + run) });
        index = close + run;
      }
    } else if (char === '[' || (char === '!' && line[index + 1] === '[')) {
      if (!link()) {
        pending += char;
        index += 1;
      }
    } else if ((char === '*' || char === '_') && line[index + 1] === char) {
      if (!delimited(char + char, 'strong', char === '_')) {
        pending += char + char;
        index += 2;
      }
    } else if (char === '~' && line[index + 1] === '~') {
      if (!delimited('~~', 'strike', false)) {
        pending += '~~';
        index += 2;
      }
    } else if (char === '*' || char === '_') {
      if (!delimited(char, 'em', char === '_')) {
        pending += char;
        index += 1;
      }
    } else if (char === '$' && line[index + 1] !== undefined && !isSpace(line[index + 1])) {
      const close = closingAt(line, index + 1, '$');
      if (close < 0) {
        pending += char;
        index += 1;
      } else {
        flush();
        out.push({ kind: 'math', text: line.slice(index, close + 1) });
        index = close + 1;
      }
    } else if (char === ':' && /^[a-z0-9_+-]+:/i.test(line.slice(index + 1))) {
      const name = /^:([a-z0-9_+-]+):/i.exec(line.slice(index))?.[1];
      if (name) {
        flush();
        out.push({ kind: 'emoji', text: `:${name}:` });
        index += name.length + 2;
      } else {
        pending += char;
        index += 1;
      }
    } else if (line.startsWith('https://', index) || line.startsWith('http://', index)) {
      let end = index;
      while (end < line.length && !/\s/.test(line[end])) end += 1;
      flush();
      out.push({ kind: 'url', text: line.slice(index, end) });
      index = end;
    } else {
      pending += char;
      index += 1;
    }
  }
  flush();
  return out;
}

/** One line of the field: its block markers and inline pieces. `fenced` says
 * whether the line sits inside an open code fence (and comes back flipped when
 * the line opens or closes one). */
function linePieces(line: string, fenced: boolean): { pieces: Piece[]; fenced: boolean } {
  const fence = /^(\s{0,3})(`{3,}|~{3,})/.exec(line);
  if (fenced || fence) {
    return { pieces: [fence ? { kind: 'fence', text: line } : { kind: 'codeblock', text: line }], fenced: !fenced };
  }
  const heading = /^(\s{0,3}#{1,6}[ \t]+)(.*)$/.exec(line);
  if (heading) return { pieces: [{ kind: 'heading-mark', text: heading[1] }, { kind: 'heading', children: inlinePieces(heading[2]) }], fenced };
  const quote = /^(\s{0,3}>[ \t]?)+/.exec(line);
  if (quote) return { pieces: [{ kind: 'quote-mark', text: quote[0] }, ...inlinePieces(line.slice(quote[0].length))], fenced };
  const item = /^(\s{0,3})([-*+]|\d{1,9}[.)])([ \t]+)(\[[ xX]\][ \t]+)?/.exec(line);
  if (item) {
    return {
      pieces: [
        text(item[1]),
        { kind: 'list-mark', text: item[2] + item[3] },
        ...(item[4] ? [{ kind: 'task' as const, text: item[4] }] : []),
        ...inlinePieces(line.slice(item[0].length)),
      ],
      fenced,
    };
  }
  if (/^\s{0,3}(?:[-*_][ \t]*){3,}$/.test(line)) return { pieces: [{ kind: 'rule', text: line }], fenced };
  if (/^\s{0,3}\[[^\]]+\]:/.test(line)) return { pieces: [{ kind: 'reference', text: line }], fenced };
  return { pieces: inlinePieces(line), fenced };
}

const MENTION_SPLIT = /((?:^|(?<=[^\w@.-]))@[a-zA-Z0-9_-]+)/g;

function renderPieces(pieces: Piece[], key: string, usernames?: ReadonlySet<string>): ReactNode[] {
  const nodes: ReactNode[] = [];
  pieces.forEach((piece, index) => {
    const keyAt = `${key}-${index}`;
    if (piece.children) {
      nodes.push(
        <span key={keyAt} className={`mdh-${piece.kind}`}>
          {renderPieces(piece.children, keyAt, usernames)}
        </span>,
      );
      return;
    }
    if (piece.kind === 'text') {
      // @agents show as chips, the way they read in the message
      if (!piece.text?.includes('@') || !usernames?.size) {
        nodes.push(piece.text ?? '');
        return;
      }
      piece.text.split(MENTION_SPLIT).forEach((part, partIndex) => {
        if (partIndex % 2 === 1 && usernames.has(part.slice(1))) {
          nodes.push(
            <span key={`${keyAt}-m${partIndex}`} className="mention">
              {part}
            </span>,
          );
        } else if (part) {
          nodes.push(part);
        }
      });
      return;
    }
    nodes.push(
      <span key={keyAt} className={`mdh-${piece.kind}`}>
        {piece.text}
      </span>,
    );
  });
  return nodes;
}

/** The field's text as coloured pieces — exactly the same characters, so it
 * lines up under the textarea glyph for glyph. */
export function highlightSource(value: string, usernames?: ReadonlySet<string>): ReactNode[] {
  if (!value) return [];
  const lines = value.split('\n');
  let fenced = false;
  return lines.map((line, index) => {
    const result = linePieces(line, fenced);
    fenced = result.fenced;
    return <Fragment key={index}>{renderPieces(result.pieces, `l${index}`, usernames)}{index < lines.length - 1 ? '\n' : ''}</Fragment>;
  });
}

/**
 * Sits behind a textarea and shows its markdown in colour: the textarea's own
 * text is made transparent (`ai-composer__input--overlay`) and this layer
 * paints it. Only colours are used, so nothing moves; while an IME
 * composition is in progress the field shows its own text again.
 */
export function MarkdownSyntaxLayer({
  value,
  fieldRef,
  usernames,
}: {
  value: string;
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  usernames?: ReadonlySet<string>;
}) {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const [composing, setComposing] = useState(false);
  const pieces = useMemo(() => highlightSource(value, usernames), [value, usernames]);

  useLayoutEffect(() => {
    const layer = layerRef.current;
    const field = fieldRef.current;
    if (layer && field) {
      layer.scrollTop = field.scrollTop;
      layer.scrollLeft = field.scrollLeft;
    }
  });

  useEffect(() => {
    const field = fieldRef.current;
    if (!field) return;
    const overlay = (on: boolean) => field.classList.toggle('ai-composer__input--overlay', on);
    const follow = () => {
      const layer = layerRef.current;
      if (layer) {
        layer.scrollTop = field.scrollTop;
        layer.scrollLeft = field.scrollLeft;
      }
    };
    overlay(true);
    field.addEventListener('scroll', follow);
    const start = () => {
      overlay(false);
      setComposing(true);
    };
    const end = () => {
      overlay(true);
      setComposing(false);
    };
    field.addEventListener('compositionstart', start);
    field.addEventListener('compositionend', end);
    return () => {
      overlay(false);
      field.removeEventListener('scroll', follow);
      field.removeEventListener('compositionstart', start);
      field.removeEventListener('compositionend', end);
    };
  }, [fieldRef]);

  if (!value || composing) return null;
  return (
    <div ref={layerRef} className="ai-composer__highlight md-source" aria-hidden="true">
      {pieces}
      {value.endsWith('\n') ? '\u200b' : null}
    </div>
  );
}

/* ---------- preview ---------- */

/** The field's markdown as it will read in a message. It takes the focus from
 * the field it replaces, so the keys stay with the composer. */
export function MarkdownPreview({ value, empty = 'Nothing to preview' }: { value: string; empty?: string }) {
  const pane = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    pane.current?.focus();
  }, []);
  return (
    <div ref={pane} tabIndex={-1} className="ai-composer__preview explorer-ai__msg-text">
      {value.trim() ? renderMarkdown(value, { fileLinks: true, breaks: true }) : <p className="md-preview__empty">{empty}</p>}
    </div>
  );
}

/* ---------- toolbar ---------- */

interface Tool {
  action: MdActionName;
  icon: ReactNode;
  /** Shown behind the "more" arrow. */
  more?: boolean;
}

const TOOLS: Tool[] = [
  { action: 'bold', icon: <Bold size={12} strokeWidth={1.5} /> },
  { action: 'italic', icon: <Italic size={12} strokeWidth={1.5} /> },
  { action: 'strike', icon: <Strikethrough size={12} strokeWidth={1.5} /> },
  { action: 'code', icon: <Code size={12} strokeWidth={1.5} /> },
  { action: 'codeBlock', icon: <SquareCode size={12} strokeWidth={1.5} /> },
  { action: 'link', icon: <Link2 size={12} strokeWidth={1.5} /> },
  { action: 'image', icon: <ImageIcon size={12} strokeWidth={1.5} />, more: true },
  { action: 'heading', icon: <Heading2 size={12} strokeWidth={1.5} /> },
  { action: 'quote', icon: <Quote size={12} strokeWidth={1.5} /> },
  { action: 'bullet', icon: <List size={12} strokeWidth={1.5} /> },
  { action: 'ordered', icon: <ListOrdered size={12} strokeWidth={1.5} /> },
  { action: 'task', icon: <ListTodo size={12} strokeWidth={1.5} /> },
  { action: 'table', icon: <Table size={12} strokeWidth={1.5} />, more: true },
  { action: 'math', icon: <Sigma size={12} strokeWidth={1.5} />, more: true },
  { action: 'mathBlock', icon: <Sigma size={12} strokeWidth={2.5} />, more: true },
  { action: 'divider', icon: <Minus size={12} strokeWidth={1.5} />, more: true },
  { action: 'clearFormatting', icon: <RemoveFormatting size={12} strokeWidth={1.5} />, more: true },
];

/** Lines between the toolbar's groups. */
const SEPARATORS = new Set<MdActionName>(['link', 'heading', 'bullet']);

const MORE_KEY = 'pigry:md-toolbar-more';

function readMore(): boolean {
  try {
    return localStorage.getItem(MORE_KEY) === '1';
  } catch {
    return false;
  }
}

export interface MarkdownToolbarProps {
  fieldRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  commit: Commit;
  /** Write / Preview switch, for fields with a preview. */
  preview?: { active: boolean; onChange: (active: boolean) => void };
  /** "Enter continues lists" switch, for fields that send on Enter. */
  autoList?: { enabled: boolean; onChange: (enabled: boolean) => void };
  /** Actions this field doesn't offer. */
  without?: ReadonlySet<MdActionName>;
  className?: string;
}

/** The formatting toolbar of a markdown field. Buttons read the field's
 * selection when clicked, so a click on a button doesn't need the field to
 * keep focus. */
export function MarkdownToolbar({ fieldRef, value, commit, preview, autoList, without, className }: MarkdownToolbarProps) {
  const [more, setMore] = useState(readMore);
  const tools = TOOLS.filter((tool) => !without?.has(tool.action));
  const run = (action: MdActionName) => {
    const field = fieldRef.current;
    if (!field) return;
    commit(runAction(action, rangeOf(field, value)));
  };
  const button = (tool: Tool) => {
    const shortcut = ACTION_SHORTCUTS[tool.action];
    const label = shortcut ? `${ACTION_LABELS[tool.action]} (${shortcut})` : ACTION_LABELS[tool.action];
    return (
      <button
        key={tool.action}
        type="button"
        className="md-toolbar__btn"
        title={label}
        aria-label={label}
        // the field keeps its focus and selection for the action
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => run(tool.action)}
      >
        {tool.icon}
      </button>
    );
  };
  const shown = tools.filter((tool) => (more ? true : !tool.more));
  const hidden = tools.filter((tool) => tool.more);

  return (
    <div className={`ai-composer__mdtools md-toolbar${className ? ` ${className}` : ''}`} role="toolbar" aria-label="Markdown formatting">
      {shown.map((tool, index) => (
        <Fragment key={tool.action}>
          {index > 0 && SEPARATORS.has(tool.action) ? <span className="md-toolbar__sep" aria-hidden="true" /> : null}
          {button(tool)}
        </Fragment>
      ))}
      {hidden.length > 0 && (
        <button
          type="button"
          className={`md-toolbar__btn md-toolbar__more${more ? ' is-on' : ''}`}
          title="More formatting (image, table, math, divider)"
          aria-label="More formatting"
          aria-expanded={more}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const next = !more;
            setMore(next);
            try {
              localStorage.setItem(MORE_KEY, next ? '1' : '0');
            } catch {
              // storage unavailable (private mode) — the choice lasts the session
            }
          }}
        >
          <ChevronDown size={12} strokeWidth={1.5} />
        </button>
      )}
      {more && hidden.length > 0 && <span className="md-toolbar__wrap" aria-hidden="true" />}
      {more &&
        hidden.map((tool, index) => (
          <Fragment key={tool.action}>
            {index === 0 ? <span className="md-toolbar__sep" aria-hidden="true" /> : null}
            {button(tool)}
          </Fragment>
        ))}
      {(preview || autoList) && (
        <span className="md-toolbar__end">
          {autoList && (
            <button
              type="button"
              className={`md-toolbar__btn md-toolbar__switch-btn${autoList.enabled ? ' is-on' : ''}`}
              title="Continue lists with Enter — an empty item ends the list (Ctrl+Enter always sends)"
              aria-label="Continue lists with Enter"
              aria-pressed={autoList.enabled}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => autoList.onChange(!autoList.enabled)}
            >
              <ListPlus size={12} strokeWidth={1.5} />
            </button>
          )}
          {preview && (
            <span className="md-toolbar__switch" role="group" aria-label="Composer mode">
              <button
                type="button"
                className={!preview.active ? 'is-on' : ''}
                aria-pressed={!preview.active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  preview.onChange(false);
                  // the field comes back on the next render: typing goes on in it, the caret where it was
                  requestAnimationFrame(() => fieldRef.current?.focus());
                }}
              >
                Write
              </button>
              <button
                type="button"
                className={preview.active ? 'is-on' : ''}
                aria-pressed={preview.active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => preview.onChange(true)}
              >
                Preview
              </button>
            </span>
          )}
        </span>
      )}
    </div>
  );
}
