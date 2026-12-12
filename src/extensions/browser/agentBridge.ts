/** How the agent's Browser tool reaches the tabs of its window (agentTool.ts). The shell says
 * what its tabs are and how to open, show and close one (it owns them); every Browser tab says
 * what may be asked of its page. One for every window, like the strip of tabs itself. */

/** A page of a Browser tab, as the tool may ask things of it. */
export interface AgentPage {
  /** The page's id for the engine. */
  id: string;
  /** Where it is and what it is called; nothing on a start page. */
  url: string;
  title: string;
  /** Whether the page is on its way somewhere. */
  loading: boolean;
  /** Goes where the address bar would go for `text` — an address, or words to look for. */
  go(text: string): void;
  /** Steps back (−1) or forward (1) in the page's own history. */
  step(by: -1 | 1): void;
  reload(): void;
  stop(): void;
  /** The files the page asked for, the last last: its name, and where it arrived (`failed` when
   * it did not; nothing yet while it is on its way). */
  downloads: Array<{ name: string; where: string; failed?: boolean }>;
}

/** A Browser tab of this window, as the tool sees it. */
export interface AgentTab {
  /** The tab's id in the strip (`tab-3`), by which the tool names it. */
  tab: string;
  /** The id its page has for the engine. */
  page: string;
  url: string;
  title: string;
  inFront: boolean;
}

/** What the shell gives: its tabs, and what it does with them. */
interface TabSource {
  tabs(): Array<Omit<AgentTab, 'page'>>;
  /** The tab a new one is opened beside: the one in front, whatever it is; '' for the end of the strip. */
  beside(): string;
  /** How many tabs the window has, Browser or not. */
  count(): number;
  /** Opens `url` in a Browser tab of its own right after the tab `from` — in front, or behind the one in front. */
  open(from: string, url: string, behind: boolean): void;
  activate(tab: string): void;
  close(tab: string): void;
  /** Says something of what the agent does, under the strip. */
  tell(text: string): void;
}

let source: TabSource | null = null;
const pages = new Map<string, AgentPage>();
const watchers = new Set<() => void>();
/** The addresses an agent is opening a page at: the next Browser tab that comes up at one of them
 * is the agent's, and its page is heard from its first document. */
const unclaimed = new Set<string>();
/** The tabs an agent opened, by id. */
const agentTabs = new Set<string>();

function changed(): void {
  for (const watch of [...watchers]) watch();
}

export const browserBridge = {
  /** The shell gives its tabs. */
  registerSource(next: TabSource): () => void {
    source = next;
    changed();
    return () => {
      if (source === next) source = null;
      changed();
    };
  },
  /** Something changed among the tabs that only the shell sees — which is in front, what they keep. */
  refresh(): void {
    changed();
  },
  /** A Browser tab gives its page. */
  registerPage(tab: string, page: AgentPage): () => void {
    pages.set(tab, page);
    changed();
    return () => {
      if (pages.get(tab) === page) pages.delete(tab);
      changed();
    };
  },
  /** The Browser tabs of this window, in the order of the strip. */
  tabs(): AgentTab[] {
    if (!source) return [];
    return source.tabs().map((tab) => ({ ...tab, page: pages.get(tab.tab)?.id ?? '' }));
  },
  page(tab: string): AgentPage | null {
    return pages.get(tab) ?? null;
  },
  beside(): string {
    return source?.beside() ?? '';
  },
  count(): number {
    return source?.count() ?? 0;
  },
  open(from: string, url: string, behind: boolean): void {
    if (url) unclaimed.add(url);
    source?.open(from, url, behind);
  },
  /** Whether an agent opened the tab `tab` for a page at `url` — asked as the tab's screen is
   * first made. A tab opened for an address is the agent's from then on, whatever it is at later. */
  opened(tab: string, url: string): boolean {
    if (agentTabs.has(tab)) return true;
    if (!url || !unclaimed.delete(url)) return false;
    agentTabs.add(tab);
    return true;
  },
  /** The address is not being opened any more: no tab is to be taken for the agent on its account. */
  unopened(url: string): void {
    unclaimed.delete(url);
  },
  /** The tabs an agent opened that have a page, with the page's id for the engine. */
  openedPages(): Array<{ tab: string; page: string }> {
    return [...agentTabs].flatMap((tab) => {
      const page = pages.get(tab)?.id;
      return page ? [{ tab, page }] : [];
    });
  },
  /** The page of the tab `tab` was let go of for good: it is not the agent's any longer. */
  released(tab: string): void {
    agentTabs.delete(tab);
  },
  activate(tab: string): void {
    source?.activate(tab);
  },
  close(tab: string): void {
    source?.close(tab);
  },
  tell(text: string): void {
    source?.tell(text);
  },
  /** Waits — up to `ms` — until `test` holds of the tabs of this window; answers whether it came to. */
  wait(test: (tabs: AgentTab[]) => boolean, ms: number): Promise<boolean> {
    return new Promise((done) => {
      const settled = (held: boolean) => {
        clearTimeout(timer);
        watchers.delete(watch);
        done(held);
      };
      const watch = () => {
        try {
          if (test(browserBridge.tabs())) settled(true);
        } catch {
          settled(false);
        }
      };
      const timer = setTimeout(() => settled(false), ms);
      watchers.add(watch);
      watch();
    });
  },
};
