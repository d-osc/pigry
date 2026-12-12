/** The native webview of the page of a Browser tab, laid over its page area: made when the page
 * gets an address, loaded where the tab sends it, moved with the area, shown while the tab is in
 * front of its window — and hidden while anything of the application is drawn over the area, since
 * a webview is always above the application's own drawing — and closed with the tab.
 * (What a reload of the application's own page leaves behind is swept by the shell, once, before
 * any Browser tab mounts.) */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { browserClose, browserCreate, browserNavigate, browserPosition, browserSetVisible } from '../../lib/browserWebview';

/** A page as far as its webview is concerned. */
export interface PageToView {
  id: string;
  url: string;
  /** See `Page.trip`: changed once whenever the page is to load `url`. */
  trip: number;
  /** An agent opened the page: what it prints and asks for is kept from its first document. */
  hear?: boolean;
}

/** What the application draws over a page: its menus, dialogs and pickers. */
const OVERLAYS = '[role="menu"], [role="dialog"], [role="listbox"]';

/** Drawn over a page, but never hiding it. */
const ABOVE_BUT_KEPT = '.toast-container';

export interface PageView {
  /** The page whose webview is on the page area right now; null when none is. */
  shown: string | null;
  /** The webview of the page in front exists — what else is shown over the area meanwhile is
   * only because something is drawn over it. */
  ready: boolean;
}

const NOTHING: PageView = { shown: null, ready: false };

interface Slot {
  shown: boolean;
  /** Whether the webview was made. */
  up: boolean;
  /** The bounds last sent for the webview, as text; nothing until there were any. */
  bounds: string;
  /** The trip the webview was last loaded for. */
  trip: number;
}

/** Whether something of the application is drawn over the page area `area` at `bounds`: one of
 * its overlays anywhere, or something else of it at the corners and the middle of the area. */
export function drawnOver(area: HTMLElement, bounds: DOMRect): boolean {
  if (document.querySelector(OVERLAYS)) return true;
  const left = bounds.left + 6;
  const right = bounds.right - 6;
  const top = bounds.top + 6;
  const bottom = bounds.bottom - 6;
  const points: Array<[number, number]> = [
    [left, top], [right, top], [left, bottom], [right, bottom], [(left + right) / 2, (top + bottom) / 2],
  ];
  return points.some(([x, y]) => {
    const topmost = document.elementFromPoint(x, y);
    if (topmost === null || area.contains(topmost)) return false;
    return !topmost.closest(ABOVE_BUT_KEPT);
  });
}

/** Keeps the webviews of `pages` in step with the page area `area`: what is on the area — see
 * `PageView`. `onFailure` hears of a page whose webview could not be made. */
export function usePageWebviews(
  area: RefObject<HTMLElement | null>,
  pages: readonly PageToView[],
  activeId: string | null,
  /** The Browser tab is the one in front of its window. */
  tabActive: boolean,
  onFailure: (id: string, message: string) => void,
): PageView {
  // One call at a time, in the order asked: a show must not overtake the move before it.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const slots = useRef(new Map<string, Slot>());
  // Pages whose webview could not be made, by the trip that failed: not tried again until the
  // page is sent somewhere else, or it would be asked for every frame.
  const failed = useRef(new Map<string, number>());
  const wanted = useRef<{ pages: readonly PageToView[]; activeId: string | null; tabActive: boolean }>({
    pages: [],
    activeId: null,
    tabActive: false,
  });
  const report = useRef(onFailure);
  const [view, setView] = useState<PageView>(NOTHING);

  const enqueue = useCallback((work: () => Promise<unknown>) => {
    // A failed step is the step's own business: what follows it is asked all the same.
    queue.current = queue.current.then(work, work).catch(() => undefined);
  }, []);

  /** One pass: the webviews of the pages that went are closed; the others are made, loaded, moved,
   * shown or hidden as the page area asks right now. Runs again by itself once a webview was made. */
  const sync = useCallback(function pass(): void {
    const element = area.current;
    const current = wanted.current;
    for (const id of [...slots.current.keys()]) {
      if (current.pages.some((page) => page.id === id)) continue;
      slots.current.delete(id);
      failed.current.delete(id);
      enqueue(() => browserClose(id));
    }
    let shown: string | null = null;
    let ready = false;
    if (element) {
      const bounds = element.getBoundingClientRect();
      const inFront = current.tabActive && bounds.width >= 2 && bounds.height >= 2;
      const sent = inFront ? [bounds.left, bounds.top, bounds.width, bounds.height].map(Math.round).join(',') : '';
      const covered = inFront && drawnOver(element, bounds);
      for (const page of current.pages) {
        if (failed.current.get(page.id) === page.trip) continue;
        const front = page.id === current.activeId;
        const show = inFront && !covered && front;
        const slot = slots.current.get(page.id);
        if (!slot) {
          slots.current.set(page.id, { shown: show, up: false, bounds: sent, trip: page.trip });
          const { url } = page;
          enqueue(async () => {
            try {
              await browserCreate(page.id, url, bounds.left, bounds.top, Math.max(bounds.width, 2), Math.max(bounds.height, 2), undefined, show, page.hear === true);
              const made = slots.current.get(page.id);
              if (!made) return;
              made.up = true;
              pass();
            } catch (failure) {
              slots.current.delete(page.id);
              failed.current.set(page.id, page.trip);
              report.current(page.id, failure instanceof Error ? failure.message : String(failure));
            }
          });
        } else {
          if (slot.trip !== page.trip) {
            slot.trip = page.trip;
            const { url } = page;
            enqueue(() => browserNavigate(page.id, url));
          }
          if (show && slot.bounds !== sent) {
            slot.bounds = sent;
            enqueue(() => browserPosition(page.id, bounds.left, bounds.top, bounds.width, bounds.height));
          }
          if (slot.shown !== show) {
            slot.shown = show;
            enqueue(() => browserSetVisible(page.id, show));
          }
          if (front && slot.up) {
            ready = true;
            if (show) shown = page.id;
          }
        }
      }
    }
    setView((last) => (last.shown === shown && last.ready === ready ? last : { shown, ready }));
  }, [area, enqueue]);

  useLayoutEffect(() => {
    wanted.current = { pages, activeId, tabActive };
    sync();
  });

  useLayoutEffect(() => {
    report.current = onFailure;
  });

  // While the tab is in front, a pass before every frame: the area moves (the window, the chat
  // dock), and something may be drawn over it at any moment.
  useEffect(() => {
    if (!tabActive) return;
    let frame = window.requestAnimationFrame(function tick(): void {
      sync();
      frame = window.requestAnimationFrame(tick);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [sync, tabActive]);

  // Whether this screen is mounted right now. A development build unmounts a screen and mounts
  // it again at once (React StrictMode): that is not the tab closing.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  });

  // The tab closing: its page's webview goes with it — decided a moment later, so that a screen
  // mounted again at once goes on using the same webview, which is not closed and made again.
  // (The slots stay until then: a pass that runs in between finds them, and makes nothing twice.)
  useEffect(() => {
    const own = slots.current;
    return () => {
      mounted.current = false;
      queueMicrotask(() => {
        if (mounted.current) return;
        const ids = [...own.keys()];
        own.clear();
        for (const id of ids) enqueue(() => browserClose(id));
      });
    };
  }, [enqueue]);

  return view;
}
