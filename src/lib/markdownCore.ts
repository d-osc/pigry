/**
 * The Markdown pipeline behind everything in the app that shows markdown: chat
 * messages, the wiki, reports, PR descriptions, agent cards, the file viewer.
 * CommonMark + GFM in full (remark), math (KaTeX), GitHub alerts, emoji
 * shortcodes, syntax-highlighted code — and the app's own extras: @mention
 * chips and clickable workspace file / symbol references.
 *
 * Pure markdown → HTML-tree code with no React, so node tests run it too.
 * `markdown.tsx` turns the same pipeline into elements.
 */

import type { Element, ElementContent, Parents, Root, RootContent } from 'hast';
import type { Schema } from 'hast-util-sanitize';
import type { Nodes as MdastNodes, PhrasingContent, Root as MdastRoot } from 'mdast';
import type { PluggableList } from 'unified';
import { SKIP, visit } from 'unist-util-visit';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkParse from 'remark-parse';
import remarkRehype from 'remark-rehype';
import rehypeHighlight from 'rehype-highlight';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { common } from 'lowlight';
import apache from 'highlight.js/lib/languages/apache';
import clojure from 'highlight.js/lib/languages/clojure';
import cmake from 'highlight.js/lib/languages/cmake';
import d from 'highlight.js/lib/languages/d';
import dart from 'highlight.js/lib/languages/dart';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import dos from 'highlight.js/lib/languages/dos';
import elixir from 'highlight.js/lib/languages/elixir';
import erlang from 'highlight.js/lib/languages/erlang';
import fsharp from 'highlight.js/lib/languages/fsharp';
import gherkin from 'highlight.js/lib/languages/gherkin';
import groovy from 'highlight.js/lib/languages/groovy';
import handlebars from 'highlight.js/lib/languages/handlebars';
import haskell from 'highlight.js/lib/languages/haskell';
import http from 'highlight.js/lib/languages/http';
import julia from 'highlight.js/lib/languages/julia';
import latex from 'highlight.js/lib/languages/latex';
import matlab from 'highlight.js/lib/languages/matlab';
import nginx from 'highlight.js/lib/languages/nginx';
import nix from 'highlight.js/lib/languages/nix';
import ocaml from 'highlight.js/lib/languages/ocaml';
import powershell from 'highlight.js/lib/languages/powershell';
import properties from 'highlight.js/lib/languages/properties';
import protobuf from 'highlight.js/lib/languages/protobuf';
import scala from 'highlight.js/lib/languages/scala';
import vim from 'highlight.js/lib/languages/vim';
import { emojify } from 'node-emoji';
import { unified } from 'unified';

export interface MarkdownOptions {
  /** Workspace file paths and code symbols become clickable buttons
   * (`data-file-path` / `data-file-line` / `data-symbol`) — where a host
   * handles the click (the chat panel). */
  fileLinks?: boolean;
  /** Known @usernames; a handle outside the set stays plain text. Left out,
   * every @handle reads as a mention. */
  usernames?: ReadonlySet<string>;
  /** Headings get GitHub-style `id`s, so `#anchor` links and the wiki's
   * "On this page" rail can jump to them. */
  headingIds?: boolean;
  /** Chat style: a single newline ends the line. Documents keep the
   * CommonMark rule and join the lines instead. */
  breaks?: boolean;
  /** A leading `<think>…</think>` block (reasoning models) folds into a
   * collapsed "Thought process" instead of showing as text. */
  thinking?: boolean;
}

/* ---------- typography ---------- */

/** GitHub-style slug: lowercase, strip punctuation, spaces → dashes. */
export function slugOf(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-');
}

const URL_SPLIT = /(https?:\/\/\S+)/g;

/** `:sparkles:` → ✨ (GFM emoji shortcodes) in running text; URLs are left alone. */
function remarkEmoji() {
  return (tree: MdastRoot) => {
    visit(tree, 'text', (node) => {
      if (!node.value.includes(':')) return;
      node.value = node.value
        .split(URL_SPLIT)
        .map((part, index) => (index % 2 ? part : emojify(part)))
        .join('');
    });
  };
}

/** Chat style line endings: every newline in running text is a `<br>`. */
function remarkChatBreaks() {
  return (tree: MdastRoot) => {
    visit(tree, 'text', (node, index, parent) => {
      if (!parent || index === undefined || !node.value.includes('\n')) return;
      const parts: PhrasingContent[] = [];
      node.value.split('\n').forEach((part, partIndex) => {
        if (partIndex > 0) parts.push({ type: 'break' });
        if (part) parts.push({ type: 'text', value: part });
      });
      (parent as unknown as { children: PhrasingContent[] }).children.splice(index, 1, ...parts);
      return [SKIP, index + parts.length] as [typeof SKIP, number];
    });
  };
}

/** GitHub's reading of `$…$`: a dollar in front of a digit is money, and so
 * is one with a space just inside it. micromark takes `Costs $5 and $10` as
 * math — those spans go back to the text they are. */
function remarkMathGuard() {
  return (tree: MdastRoot, file: { value: unknown }) => {
    const source = String(file.value ?? '');
    visit(tree, (node: MdastNodes) => {
      if (node.type !== 'inlineMath') return;
      const value = node.value;
      const end = node.position?.end.offset;
      const after = end === undefined ? '' : source.charAt(end);
      if (!value.trim() || /^\s|\s$/.test(value) || /^\d/.test(value) || /\d/.test(after)) {
        Object.assign(node, { type: 'text', value: `$${value}$`, data: undefined });
      }
      return [SKIP];
    });
  };
}

/* ---------- sanitizing ---------- */

/** GitHub's schema, plus the classes markdown itself puts on elements (the
 * code language, math, footnotes, task lists) and the folded thinking block.
 * Everything a message writes as raw HTML is cleaned by this first; the
 * highlighter and KaTeX add their own markup after it. */
const MARKDOWN_CLASS = /^(language-[\w+#.-]+|math-(inline|display)|footnotes(-list)?|footnote-item|data-footnote-backref|sr-only|contains-task-list|task-list-item|md-think)$/;

const sanitizeSchema: Schema = {
  ...defaultSchema,
  // `<mark>` (highlighted text) is missing from GitHub's list
  tagNames: [...(defaultSchema.tagNames ?? []), 'mark'],
  attributes: {
    ...defaultSchema.attributes,
    '*': [...(defaultSchema.attributes?.['*'] ?? []), ['className', MARKDOWN_CLASS]],
  },
};

/* ---------- syntax highlighting ---------- */

/** lowlight's `common` set plus the languages projects around this app use. */
const languages = {
  ...common,
  apache,
  clojure,
  cmake,
  d,
  dart,
  dockerfile,
  dos,
  elixir,
  erlang,
  fsharp,
  gherkin,
  groovy,
  handlebars,
  haskell,
  http,
  julia,
  latex,
  matlab,
  nginx,
  nix,
  ocaml,
  powershell,
  properties,
  protobuf,
  scala,
  vim,
};

/** Fence info strings → the grammars above. */
const languageAliases: Readonly<Record<string, string>> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  'c#': 'csharp',
  'c++': 'cpp',
  'f#': 'fsharp',
  h: 'c',
  hpp: 'cpp',
  sh: 'bash',
  zsh: 'bash',
  shell: 'bash',
  console: 'bash',
  ps: 'powershell',
  ps1: 'powershell',
  pwsh: 'powershell',
  bat: 'dos',
  cmd: 'dos',
  yml: 'yaml',
  jsonc: 'json',
  json5: 'json',
  kt: 'kotlin',
  kts: 'kotlin',
  py: 'python',
  rb: 'ruby',
  rs: 'rust',
  md: 'markdown',
  tex: 'latex',
  dockerfile: 'docker',
  gradle: 'groovy',
  jenkinsfile: 'groovy',
  html: 'xml',
  htm: 'xml',
  xhtml: 'xml',
  xsl: 'xml',
  svg: 'xml',
  vue: 'xml',
  svelte: 'xml',
  plist: 'xml',
  proto: 'protobuf',
  gql: 'graphql',
  mysql: 'sql',
  postgres: 'sql',
  plsql: 'sql',
  conf: 'ini',
  env: 'ini',
  editorconfig: 'ini',
  gitignore: 'ini',
  npmrc: 'ini',
};

/** Fence info strings that are prose, not code — never highlighted. */
const plainLanguages = ['text', 'txt', 'plaintext', 'plain', 'mermaid', 'math'];

/* ---------- GitHub alerts ---------- */

/** The first line of an alert: `[!NOTE]` alone, or followed by a line break
 * (`> [!NOTE]` and the text on the next line are one paragraph). */
const ALERT_TITLE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\n|\s*$)/i;

const textNode = (value: string): ElementContent => ({ type: 'text', value });

/** Concatenated text of an element's descendants. */
export function textOf(node: Parents): string {
  let text = '';
  for (const child of node.children) {
    if (child.type === 'text') text += child.value;
    else if (child.type === 'element') text += child.tagName === 'br' ? '\n' : textOf(child);
  }
  return text;
}

interface AlertMarker {
  type: string;
  /** Characters of text (a `<br>` counts as one) the marker takes. */
  length: number;
}

function alertMarker(paragraph: Element): AlertMarker | null {
  if (paragraph.tagName !== 'p') return null;
  const match = textOf(paragraph).match(ALERT_TITLE);
  return match ? { type: match[1].toLowerCase(), length: match[0].length } : null;
}

/** Drops the marker characters from the start of the paragraph. */
function stripMarker(paragraph: Element, length: number): void {
  const out: ElementContent[] = [];
  let remaining = length;
  for (const child of paragraph.children) {
    if (remaining <= 0 || child.type === 'comment') {
      out.push(child);
    } else if (child.type === 'text') {
      if (child.value.length > remaining) out.push(textNode(child.value.slice(remaining)));
      remaining -= child.value.length;
    } else if (child.type === 'element' && child.tagName === 'br') {
      remaining -= 1;
    } else {
      out.push(child);
    }
  }
  paragraph.children = out;
}

const isElement = (node: RootContent | ElementContent): node is Element => node.type === 'element';
/** Root children may hold a doctype; everything the walkers rebuild sits below one. */
const asContent = (node: RootContent | ElementContent): ElementContent => node as ElementContent;

/** `> [!NOTE]` blockquotes → callouts (`div.md-alert.md-alert--note`) with a
 * titled header, the way GitHub renders them. One blockquote holding several
 * alerts splits into one callout each. */
function rehypeAlerts() {
  const convert = (parent: Element | Root): void => {
    for (const child of parent.children) {
      if (isElement(child)) convert(child);
    }
    if (!parent.children.some((child) => isElement(child) && child.tagName === 'blockquote')) return;
    const out: ElementContent[] = [];
    for (const child of parent.children) {
      if (!isElement(child) || child.tagName !== 'blockquote') {
        out.push(asContent(child));
        continue;
      }
      const first = child.children.find(isElement);
      if (!first || !alertMarker(first)) {
        out.push(child);
        continue;
      }
      let current: Element | null = null;
      for (const item of child.children) {
        const marker = isElement(item) ? alertMarker(item) : null;
        if (marker && isElement(item)) {
          stripMarker(item, marker.length);
          current = {
            type: 'element',
            tagName: 'div',
            properties: { className: ['md-alert', `md-alert--${marker.type}`] },
            children: [
              {
                type: 'element',
                tagName: 'p',
                properties: { className: ['md-alert__title'] },
                children: [textNode(marker.type.charAt(0).toUpperCase() + marker.type.slice(1))],
              },
            ],
          };
          out.push(current);
          if (item.children.length > 0) current.children.push(item);
        } else if (current) {
          current.children.push(item);
        } else {
          out.push(item);
        }
      }
    }
    parent.children = out;
  };
  return (tree: Root) => {
    convert(tree);
  };
}

/** Heading elements get `id`s matching `slugOf`, duplicates numbered `-1`, `-2`… */
function rehypeHeadingIds() {
  return (tree: Root) => {
    const used = new Map<string, number>();
    visit(tree, 'element', (node) => {
      if (!/^h[1-6]$/.test(node.tagName)) return;
      const base = slugOf(textOf(node));
      if (!base) return;
      const count = used.get(base) ?? 0;
      used.set(base, count + 1);
      node.properties.id = count ? `${base}-${count}` : base;
    });
  };
}

/* ---------- workspace file references ---------- */

const FILE_EXT = 'tsx?|jsx?|mjs|cjs|json|mdx?|rs|toml|ya?ml|css|scss|html?|txt|ps1|sh|py|go|java|kt|swift|lock|cmd|bat|xml|svg|sql|env|conf|csv|c|h|cpp|hpp|cs|rb|php|vue';
const LINE_SUFFIX = '(?::(\\d+)(?::\\d+)?|#L(\\d+))?';
/** A relative path with at least one folder, found inside running text. */
const PLAIN_FILE_PATTERN = new RegExp(
  `(?<![\\w/\\\\.:@-])((?:\\.{1,2}/)?(?:[\\w.@()-]+[\\\\/])+[\\w.@()-]+\\.(?:${FILE_EXT}))${LINE_SUFFIX}(?!\\w)`,
  'gi',
);
/** A whole `code span` / link target that is a relative path or bare file name. */
const WHOLE_FILE_PATTERN = new RegExp(
  `^((?:\\.{1,2}/)?[\\w.@()-]+(?:[\\\\/][\\w.@()-]+)*\\.(?:${FILE_EXT}))${LINE_SUFFIX}$`,
  'i',
);

/** `name`, `Class.method`, `name()` or `name(args)` — group 1 is the symbol. */
const SYMBOL_PATTERN = /^(?:[A-Za-z_$][\w$]*\.)*([A-Za-z_$][\w$]*)(?:\([^`]*\))?$/;
const COMMON_WORDS = new Set(['true', 'false', 'null', 'undefined', 'this', 'self', 'string', 'number', 'boolean', 'void', 'any', 'Promise', 'Array', 'Object', 'Map', 'Set', 'JSON', 'console', 'window', 'document', 'React']);

/** Only link names that read like code: a call `fn()`, camelCase, PascalCase or snake_case. */
function looksLikeSymbol(name: string, code: string): boolean {
  if (name.length < 3 || COMMON_WORDS.has(name)) return false;
  return /\(.*\)$/.test(code.trim()) || /[a-z][A-Z]/.test(name) || /^[A-Z][a-z]+[A-Z]/.test(name) || name.includes('_');
}

const button = (className: string[], properties: Record<string, string>, label: string, title: string): Element => ({
  type: 'element',
  tagName: 'button',
  properties: { type: 'button', className, title, ...properties },
  children: [textNode(label)],
});

function fileButton(match: RegExpMatchArray, display: string, code: boolean): Element {
  const path = match[1].replace(/\\/g, '/').replace(/^\.\//, '');
  const line = match[2] ?? match[3];
  return button(
    ['md-file-link', ...(code ? ['md-file-link--code'] : [])],
    line ? { dataFilePath: path, dataFileLine: line } : { dataFilePath: path },
    display,
    `Open ${path}${line ? ` at line ${line}` : ''} in the editor`,
  );
}

function symbolButton(name: string, display: string): Element {
  return button(
    ['md-file-link', 'md-file-link--code'],
    { dataSymbol: name },
    display,
    `Go to definition of ${name}`,
  );
}

/* ---------- @mention chips ---------- */

const MENTION_SPLIT = /((?:^|(?<=[^\w@.-]))@[a-zA-Z0-9_-]+)/g;

function withMentions(text: string, usernames: ReadonlySet<string> | undefined): ElementContent[] {
  if (!text.includes('@')) return [textNode(text)];
  const out: ElementContent[] = [];
  text.split(MENTION_SPLIT).forEach((part, index) => {
    if (!part) return;
    if (index % 2 === 1 && (!usernames || usernames.has(part.slice(1)))) {
      out.push({
        type: 'element',
        tagName: 'span',
        properties: { className: ['mention'] },
        children: [textNode(part)],
      });
    } else {
      out.push(textNode(part));
    }
  });
  return out;
}

function withFileRefs(text: string): ElementContent[] {
  const out: ElementContent[] = [];
  let cursor = 0;
  for (const match of text.matchAll(PLAIN_FILE_PATTERN)) {
    if (match.index > cursor) out.push(textNode(text.slice(cursor, match.index)));
    out.push(fileButton(match, match[0], false));
    cursor = match.index + match[0].length;
  }
  if (cursor === 0) return [textNode(text)];
  if (cursor < text.length) out.push(textNode(text.slice(cursor)));
  return out;
}

interface ExtrasContext {
  fileLinks: boolean;
  usernames: ReadonlySet<string> | undefined;
}

/** Replaces a `code span` that is a workspace path or a code symbol with its button. */
function codeLink(code: Element, parent: Element | undefined): Element | null {
  if (!parent || parent.tagName === 'pre') return null;
  const label = textOf(code);
  const trimmed = label.trim();
  const file = trimmed.match(WHOLE_FILE_PATTERN);
  if (file) return fileButton(file, label, true);
  const symbol = trimmed.match(SYMBOL_PATTERN);
  return symbol && looksLikeSymbol(symbol[1], trimmed) ? symbolButton(symbol[1], label) : null;
}

/** A link to a workspace file (`[readme](docs/a.md)`) opens the file like a path does. */
function linkFile(link: Element): Element | null {
  const href = link.properties.href;
  if (typeof href !== 'string' || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return null;
  const file = href.match(WHOLE_FILE_PATTERN);
  return file ? fileButton(file, textOf(link) || href, false) : null;
}

/** Mentions and file references are text-level: walk every text node outside
 * code, links, buttons and math, and swap the matches for elements. */
function rehypeExtras(context: ExtrasContext) {
  const walk = (parent: Element | Root, ancestors: Element[]): void => {
    const out: ElementContent[] = [];
    for (const child of parent.children) {
      if (isElement(child)) {
        const classes = child.properties.className;
        if (
          child.tagName === 'pre' ||
          child.tagName === 'button' ||
          (Array.isArray(classes) && classes.some((name) => String(name).startsWith('katex')))
        ) {
          out.push(child);
          continue;
        }
        if (child.tagName === 'a') {
          out.push(context.fileLinks ? linkFile(child) ?? child : child);
          continue;
        }
        // a code span is one piece: its text is code, never a mention
        if (child.tagName === 'code') {
          const parent = ancestors.length ? ancestors[ancestors.length - 1] : undefined;
          out.push(context.fileLinks ? codeLink(child, parent) ?? child : child);
          continue;
        }
        ancestors.push(child);
        walk(child, ancestors);
        ancestors.pop();
        out.push(child);
      } else if (child.type === 'text') {
        const pieces = context.fileLinks ? withFileRefs(child.value) : [asContent(child)];
        for (const piece of pieces) {
          if (piece.type !== 'text') out.push(piece);
          else out.push(...withMentions(piece.value, context.usernames));
        }
      } else {
        out.push(asContent(child));
      }
    }
    parent.children = out;
  };
  return (tree: Root) => {
    walk(tree, []);
  };
}

/* ---------- the pipeline ---------- */

function remarkPlugins(options: MarkdownOptions): PluggableList {
  const list: PluggableList = [remarkGfm, remarkMath, remarkMathGuard, remarkEmoji];
  if (options.breaks) list.push(remarkChatBreaks);
  return list;
}

const remarkRehypeOptions = { allowDangerousHtml: true };

/** Footnote ids come out of markdown already prefixed (`user-content-fn-1`)
 * and the sanitizer prefixes them again, so their links stop matching — put
 * them back. */
function rehypeFootnoteIds() {
  return (tree: Root) => {
    visit(tree, 'element', (node) => {
      const id = node.properties.id;
      if (typeof id === 'string' && id.startsWith('user-content-user-content-')) {
        node.properties.id = id.slice('user-content-'.length);
      }
    });
  };
}

function rehypePlugins(options: MarkdownOptions): PluggableList {
  const list: PluggableList = [
    rehypeRaw,
    [rehypeSanitize, sanitizeSchema],
    rehypeFootnoteIds,
    [rehypeHighlight, { languages, aliases: languageAliases, plainText: plainLanguages }],
    // letters of any script inside math are fine to show silently
    [rehypeKatex, { strict: (code: string) => (code === 'unicodeTextInMathMode' ? 'ignore' : 'warn') }],
    rehypeAlerts,
  ];
  if (options.headingIds) list.push(rehypeHeadingIds);
  list.push([rehypeExtras, { fileLinks: options.fileLinks === true, usernames: options.usernames } satisfies ExtrasContext]);
  return list;
}

/** A leading `<think>…</think>` block becomes a collapsed details element;
 * an empty one disappears. An unclosed one (a reply still streaming) runs to
 * the end of the text. */
const THINK_LEAD = /^\s*<think>([\s\S]*?)(?:<\/think\s*>|$)/i;

export function collapseThinking(source: string): string {
  const match = source.match(THINK_LEAD);
  if (!match) return source;
  const body = match[1].trim();
  const rest = source.slice(match[0].length).replace(/^\s+/, '');
  if (!body) return rest;
  return `<details class="md-think"><summary>Thought process</summary>\n\n${body}\n\n</details>\n\n${rest}`;
}

/** The text the pipeline parses for `source` under `options`. */
export function markdownSource(source: string, options: MarkdownOptions): string {
  return options.thinking ? collapseThinking(source) : source;
}

/** Runs the whole pipeline and returns the HTML tree. */
export function parseMarkdown(source: string, options: MarkdownOptions = {}): Root {
  const processor = unified()
    .use(remarkParse)
    .use(remarkPlugins(options))
    .use(remarkRehype, remarkRehypeOptions)
    .use(rehypePlugins(options));
  return processor.runSync(processor.parse(markdownSource(source, options)));
}

export { remarkPlugins, rehypePlugins, remarkRehypeOptions };

/* ---------- headings for the "On this page" rail ---------- */

export interface Heading {
  text: string;
  slug: string;
  level: number;
}

function mdastText(node: MdastNodes): string {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value;
  if (node.type === 'image') return node.alt ?? '';
  return 'children' in node ? node.children.map(mdastText).join('') : '';
}

/** h2/h3 headings — feeds the "On this page" rail. The slugs are the `id`s
 * `headingIds` puts on the rendered headings. */
export function extractHeadings(source: string): Heading[] {
  const tree = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkEmoji)
    .parse(source);
  const headings: Heading[] = [];
  visit(tree, 'heading', (node) => {
    if (node.depth !== 2 && node.depth !== 3) return;
    const text = mdastText(node)
      .replace(/[*`]/g, '')
      .trim();
    if (text) headings.push({ text, slug: slugOf(text), level: node.depth });
  });
  return headings;
}
