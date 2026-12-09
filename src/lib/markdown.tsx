/**
 * Markdown → React elements for everything in the app that shows markdown: chat
 * messages, the wiki, reports, PR descriptions, agent cards, the file viewer.
 *
 * The parsing lives in `markdownCore.ts` (CommonMark + GFM, math, alerts,
 * emoji, highlighting, @mentions, file links) — this file turns that tree into
 * elements and adds the interactive pieces: the copy button on code blocks,
 * scrollable tables, images and links.
 */
import { Children, isValidElement, useEffect, useRef, useState, type JSX, type ReactElement, type ReactNode } from 'react';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import { Check, Copy } from 'lucide-react';
import { markdownSource, remarkPlugins, rehypePlugins, remarkRehypeOptions, type MarkdownOptions } from './markdownCore';
import 'katex/dist/katex.min.css';

export { extractHeadings, slugOf, type Heading, type MarkdownOptions } from './markdownCore';

export interface RenderOptions extends MarkdownOptions {
  /** Skip the element cache — for text that changes on every render (a reply
   * still streaming). */
  cache?: boolean;
}

/** Concatenated text of React children — what the copy button copies. */
function childrenText(children: ReactNode): string {
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(childrenText).join('');
  if (isValidElement(children)) return childrenText((children.props as { children?: ReactNode }).children);
  return '';
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // Clipboard access refused — the old selection route still works.
    const field = document.createElement('textarea');
    field.value = text;
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    document.execCommand('copy');
    field.remove();
  }
}

/** A fenced or indented code block: language, copy button, the highlighted code. */
function CodeBlock({ children }: JSX.IntrinsicElements['pre'] & ExtraProps) {
  const codeChild = Children.toArray(children).find(
    (child) => isValidElement(child) && child.type === 'code',
  );
  const className = isValidElement(codeChild) ? String((codeChild.props as { className?: string }).className ?? '') : '';
  const language = /language-([\w+#.-]+)/.exec(className)?.[1] ?? '';
  const text = childrenText(children).replace(/\n$/, '');
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    await copyText(text);
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="wiki-md__code md-code">
      <div className="md-code__bar">
        <span className="md-code__lang">{language || 'text'}</span>
        <button
          type="button"
          className={`md-code__copy${copied ? ' md-code__copy--done' : ''}`}
          aria-label={copied ? 'Copied' : 'Copy code'}
          title="Copy code"
          onClick={() => void copy()}
        >
          {copied ? <Check size={11} strokeWidth={2} /> : <Copy size={11} strokeWidth={1.5} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre>{children}</pre>
    </div>
  );
}

type AnchorProps = JSX.IntrinsicElements['a'] & ExtraProps;

function MarkdownLink({ href, title, children }: AnchorProps) {
  const url = typeof href === 'string' ? href : '';
  if (!url) return <a title={title}>{children}</a>;
  // `#heading` links scroll inside the page instead of changing the URL.
  if (url.startsWith('#')) {
    return (
      <a
        href={url}
        title={title}
        onClick={(event) => {
          const id = decodeURIComponent(url.slice(1));
          const target = document.getElementById(id);
          if (!target) return;
          event.preventDefault();
          target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }}
      >
        {children}
      </a>
    );
  }
  // Workspace-relative targets (a wiki page, `docs/a.md`) have nothing that
  // opens them here: shown as a link, without the navigation.
  if (!/^(?:https?:|mailto:)/i.test(url) && !url.startsWith('//')) {
    return <a className="md-link md-link--page" title={`wiki page: ${url}`}>{children}</a>;
  }
  return (
    <a href={url} target="_blank" rel="noreferrer noopener" title={title}>
      {children}
    </a>
  );
}

type ImageProps = JSX.IntrinsicElements['img'] & ExtraProps;

function MarkdownImage({ src, alt, title }: ImageProps) {
  const url = typeof src === 'string' ? src : '';
  const label = alt || url || 'image';
  // Images that can't resolve from here (wiki-relative paths) stay a link.
  if (!/^(?:https?:)?\/\//.test(url)) {
    return <a className="md-image md-image--page" title={`image: ${url}`}>🖼 {label}</a>;
  }
  return (
    <a className="md-image" href={url} target="_blank" rel="noreferrer noopener" title={title ?? `Open ${label}`}>
      <img src={url} alt={alt ?? ''} loading="lazy" referrerPolicy="no-referrer" />
    </a>
  );
}

/** Tables scroll sideways instead of stretching the message. */
function TableWrap({ children }: JSX.IntrinsicElements['table'] & ExtraProps) {
  return (
    <div className="md-table-wrap">
      <table>{children}</table>
    </div>
  );
}

const components: Components = {
  pre: CodeBlock,
  a: MarkdownLink,
  img: MarkdownImage,
  table: TableWrap,
};

/** Renders one markdown source. `renderMarkdown` below is the entry most
 * places want — it caches the result. */
export function MarkdownView({ source, options = {} }: { source: string; options?: MarkdownOptions }) {
  return (
    <ReactMarkdown
      remarkPlugins={remarkPlugins(options)}
      remarkRehypeOptions={remarkRehypeOptions}
      rehypePlugins={rehypePlugins(options)}
      components={components}
    >
      {markdownSource(source, options)}
    </ReactMarkdown>
  );
}

interface ResolvedOptions {
  fileLinks: boolean;
  usernames?: ReadonlySet<string>;
  headingIds: boolean;
  breaks: boolean;
  thinking: boolean;
}

function resolveOptions(options: RenderOptions): ResolvedOptions {
  return {
    fileLinks: options.fileLinks === true,
    usernames: options.usernames,
    headingIds: options.headingIds === true,
    breaks: options.breaks === true,
    thinking: options.thinking === true,
  };
}

/* Parsing runs whenever the element renders, and chat panels re-render on
   every keystroke. Handing back the same element for the same text lets React
   skip the whole subtree; a message is parsed once and stays parsed while the
   session is open. */

const CACHE_ENTRIES = 400;
const CACHE_SOURCE_MAX = 200_000;
const rendered = new Map<string, ReactElement>();

function cacheKey(source: string, options: ResolvedOptions): string {
  const users = options.usernames ? [...options.usernames].sort().join(',') : '';
  return `${options.fileLinks ? 1 : 0}${options.headingIds ? 1 : 0}${options.breaks ? 1 : 0}${options.thinking ? 1 : 0}|${users}|${source}`;
}

function remember(key: string, element: ReactElement): void {
  if (rendered.size >= CACHE_ENTRIES) {
    let dropped = 0;
    for (const oldest of rendered.keys()) {
      rendered.delete(oldest);
      if (++dropped >= CACHE_ENTRIES / 4) break;
    }
  }
  rendered.set(key, element);
}

/** Renders a markdown source string into React elements (one wrapped block). */
export function renderMarkdown(source: string, options: RenderOptions = {}): ReactNode[] {
  const useCache = options.cache !== false && source.length <= CACHE_SOURCE_MAX;
  const resolved = resolveOptions(options);
  const key = useCache ? cacheKey(source, resolved) : '';
  let element = useCache ? rendered.get(key) : undefined;
  if (!element) {
    element = (
      <div key="md" className="md-body">
        <MarkdownView source={source} options={resolved} />
      </div>
    );
    if (useCache) remember(key, element);
  }
  return [element];
}
