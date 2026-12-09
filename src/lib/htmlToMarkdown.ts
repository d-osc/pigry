/**
 * Rich text pasted into a markdown field (from a browser, ChatGPT, Word,
 * Google Docs, Excel…) arrives as HTML: this turns it into the markdown the
 * field speaks. Plain text that only happens to be wrapped in bare
 * div/span/br markup (editors, terminals) is left to the field's normal paste.
 */

import TurndownService, { type Rule, type TurboNode } from 'turndown';
import { gfm } from 'turndown-plugin-gfm';

/** Markup that carries formatting: headings, emphasis, links, lists, tables,
 * code. `p` and `br` alone don't count — every page wraps plain text in them. */
const RICH = /<(?:a|b|blockquote|caption|code|del|em|h[1-6]|hr|i|img|ins|kbd|li|mark|ol|pre|s|strike|strong|sub|sup|table|tbody|td|th|thead|tr|ul)\b/i;

export function isRichHtml(html: string | null | undefined): html is string {
  return !!html && RICH.test(html);
}

const inside = (node: TurboNode, tag: string): boolean => {
  let parent = node.parentNode;
  while (parent) {
    if (parent.nodeName === tag) return true;
    parent = parent.parentNode;
  }
  return false;
};

/** `**text**` around content that isn't bold already — an outer `<b>` or
 * `**…**` counts, so nested bold markup (Google Docs wraps a styled span in a
 * `<b>`) doesn't double up. */
function emphasisRule(tag: string, style: RegExp, marker: string, bold: boolean): Rule {
  return {
    filter(node) {
      if (node.nodeName !== 'SPAN' || !style.test(node.getAttribute('style') ?? '')) return false;
      return !inside(node, tag) && !(bold && inside(node, 'STRONG'));
    },
    replacement(content: string) {
      const trimmed = content.trim();
      if (!trimmed || (trimmed.startsWith(marker) && trimmed.endsWith(marker))) return content;
      return `${marker}${content}${marker}`;
    },
  };
}

/** The paste rules on a service. Exported on their own so a test can run the
 * same rules wherever turndown finds its DOM. */
export function configurePaste(service: TurndownService): void {
  service.use(gfm);
  service.remove(['meta', 'title', 'head', 'style', 'script', 'noscript', 'iframe', 'object', 'embed', 'link', 'base', 'o:p', 'v:shape', 'svg']);

  service.addRule('styledBold', emphasisRule('B', /font-weight\s*:\s*(?:[6-9]\d\d|bold)/i, '**', true));
  service.addRule('styledItalic', emphasisRule('I', /font-style\s*:\s*italic/i, '_', false));
  // `<s>`, `<del>`: two tildes, the form every renderer agrees on.
  service.addRule('strike', {
    filter: ['s', 'del', 'strike'],
    replacement(content: string) {
      const trimmed = content.trim();
      if (!trimmed) return '';
      return trimmed.startsWith('~~') && trimmed.endsWith('~~') ? content : `~~${content}~~`;
    },
  });

  // `<pre><code class="language-js">` keeps its language on the fence.
  service.addRule('fencedCode', {
    filter(node) {
      return node.nodeName === 'PRE' && !!node.firstChild && node.firstChild.nodeName === 'CODE';
    },
    replacement(_content, node) {
      const code = node.firstChild;
      if (!code) return '\n\n';
      const language = /language-([\w+#.-]+)/.exec(code.getAttribute('class') ?? '')?.[1] ?? '';
      return `\n\n\`\`\`${language}\n${(code.textContent ?? '').replace(/\n$/, '')}\n\`\`\`\n\n`;
    },
  });

  // Data-URI images (pasted screenshots, tracking pixels) would put kilobytes
  // of base64 in the message: only real links become images.
  service.addRule('linkedImage', {
    filter: 'img',
    replacement(_content, node) {
      const src = node.getAttribute('src') ?? '';
      if (!/^(?:https?:)?\/\//.test(src)) return node.getAttribute('alt') ?? '';
      return `![${node.getAttribute('alt') ?? ''}](${src})`;
    },
  });

  for (const tag of ['sup', 'sub', 'kbd']) {
    service.addRule(tag, {
      filter: tag,
      replacement(content: string) {
        return content.trim() ? `<${tag}>${content}</${tag}>` : '';
      },
    });
  }
}

/** HTML → Markdown (headings, emphasis, links, lists, task lists, tables,
 * fenced code, images). */
export function htmlToMarkdown(html: string): string {
  const service = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '_',
    strongDelimiter: '**',
  });
  configurePaste(service);
  return service
    .turndown(html)
    // turndown pads list markers (`-   `, `1.  `); the fields' own tools write single spaces
    .replace(/^(\s*)[-*+][ \t]+(\[[ xX]\][ \t]+)?/gm, (_, indent: string, task?: string) => `${indent}- ${task ? task.replace(/[ \t]+$/, ' ') : ''}`)
    .replace(/^(\s*\d{1,9}[.)])[ \t]+/gm, '$1 ')
    .replace(/^\n+|\n+$/g, '');
}

/** What a paste leaves in the field: rich HTML becomes markdown, anything
 * else pastes as the text it is. */
export function pastedText(html: string | null | undefined, text: string): string {
  return isRichHtml(html) ? htmlToMarkdown(html) : text;
}
