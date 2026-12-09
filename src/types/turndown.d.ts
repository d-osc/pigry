// turndown (HTML → Markdown, used when rich text is pasted into a markdown
// field) ships without type declarations.
declare module 'turndown' {
  export interface TurndownOptions {
    headingStyle?: 'setext' | 'atx';
    hr?: string;
    bulletListMarker?: '-' | '+' | '*';
    codeBlockStyle?: 'indented' | 'fenced';
    fence?: string;
    emDelimiter?: string;
    strongDelimiter?: string;
    linkStyle?: 'inlined' | 'referenced';
  }
  export interface TurboNode {
    nodeType: number;
    nodeName: string;
    nodeValue: string | null;
    parentNode: TurboNode | null;
    childNodes: TurboNode[];
    firstChild: TurboNode | null;
    nextSibling: TurboNode | null;
    isElement?: boolean;
    isText?: boolean;
    isComment?: boolean;
    className?: string;
    textContent: string | null;
    getAttribute(name: string): string | null;
  }
  export type NodeFilter = string | string[] | ((node: TurboNode, options: TurndownOptions) => boolean);
  export interface Rule {
    filter: NodeFilter;
    replacement?: (content: string, node: TurboNode, options: TurndownOptions) => string;
  }
  export type Filter = NodeFilter | { readonly [key: string]: unknown };
  export type Plugin = (service: TurndownService) => void;
  export class TurndownService {
    constructor(options?: TurndownOptions);
    addRule(key: string, rule: Rule): TurndownService;
    keep(filter: Filter): TurndownService;
    remove(filter: Filter): TurndownService;
    use(plugin: Plugin | Plugin[]): TurndownService;
    turndown(input: string | TurboNode): string;
  }
  export default TurndownService;
}

declare module 'turndown-plugin-gfm' {
  import type { Plugin } from 'turndown';
  export const tables: Plugin;
  export const strikethrough: Plugin;
  export const taskListItems: Plugin;
  export const gfm: Plugin;
}
