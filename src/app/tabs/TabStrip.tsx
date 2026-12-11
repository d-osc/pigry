import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import { Download, Plus, Search, Sparkles, X } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { type AppId } from './applications';
import { AppIcon } from './AppIcon';
import { ProfileMenu } from './ProfileMenu';
import { WindowControls, type ScreenPoint } from './WindowControls';
import { isAppTab, TAB_GAP, type Tab } from './tabSession';
import type { TabDrag } from './useTabDrag';
import { runOnWindow } from './windowActions';
import type { SectionId } from '../../screens/settings/AppSettingsScreen';
import './TabStrip.css';

/** Tab widths follow Chrome: all equal, at most 240px, down to the icon alone. */
const TAB_MAX = 240;
const TAB_MIN = 40;
/** Below this the title gives way to the icon. */
const TAB_NARROW = 116;
/** Room for the "+" button after the tabs. */
const NEW_TAB_SPACE = 34;
/** Movement (px) before a press on a tab becomes a drag. */
const DRAG_THRESHOLD = 6;
/** Distance (px) beyond the strip at which a dragged tab leaves it for the windows. */
const DETACH_DISTANCE = 28;

interface TabStripProps {
  tabs: Tab[];
  activeId: string | null;
  titleOf: (tab: Tab) => string;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  /** Closes every tab but `keep`. */
  onCloseOthers: (keep: string) => void;
  onCloseTabsToTheRight: (id: string) => void;
  onReorder: (id: string, toIndex: number) => void;
  /** Moves the tab to a window of its own. `at` is where the tab's corner
   * should land on screen (logical px) — absent when centered. */
  onDetach: (id: string, at?: ScreenPoint) => void;
  onNewTab: () => void;
  aiOpen: boolean;
  /** Whether the chat can open now: a repository is open, or an extension
   * application is in front (those run without one). */
  aiAvailable: boolean;
  /** The Copilot application is in front: its tab is the chat, so there is no side panel to open. */
  aiPillHidden?: boolean;
  onToggleAi: () => void;
  onOpenPalette: () => void;
  onOpenSettings: (section?: SectionId) => void;
  /** The version of a release newer than this one, once one is found; nothing until then. */
  updateVersion?: string | null;
  /** Tabs dragged between this window and another one. */
  drag: TabDrag;
  /** The strip and its row of tabs, measured while a dragged tab hovers over this window. */
  stripRef: RefObject<HTMLElement | null>;
  trackRef: RefObject<HTMLDivElement | null>;
}

/** A tab being dragged inside this strip. Coordinates are viewport px unless noted. */
interface Drag {
  id: string;
  /** Where the pointer holds the tab, from the tab's top-left corner. */
  grabX: number;
  grabY: number;
  x: number;
  y: number;
  /** The same pointer position in screen px — where a detached window opens. */
  screenX: number;
  screenY: number;
  /** Viewport x of the track's left edge. */
  trackLeft: number;
  /** Tab order when the drag started and while it goes on. */
  origin: string[];
  order: string[];
  /** The pointer left the strip: releasing opens the tab in a new window. */
  detached: boolean;
}

/** The tab as it is carried: where the pointer holds it, and what it is. */
interface Carried {
  x: number;
  y: number;
  grabX: number;
  grabY: number;
  title: string;
  app: AppId | null;
}

export function TabStrip({
  tabs,
  activeId,
  titleOf,
  onActivate,
  onClose,
  onCloseOthers,
  onCloseTabsToTheRight,
  onReorder,
  onDetach,
  onNewTab,
  aiOpen,
  aiAvailable,
  aiPillHidden = false,
  onToggleAi,
  onOpenPalette,
  onOpenSettings,
  updateVersion = null,
  drag,
  stripRef,
  trackRef,
}: TabStripProps) {
  const { notify } = useRepository();
  const tabsBoxRef = useRef<HTMLDivElement | null>(null);
  // Width the tabs may share; the strip's other controls take the rest.
  const [space, setSpace] = useState(0);
  const [menu, setMenu] = useState<(ScreenPoint & { id: string | null }) | null>(null);
  const [titleMenu, setTitleMenu] = useState<ScreenPoint | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [local, setLocalState] = useState<Drag | null>(null);
  const localRef = useRef<Drag | null>(null);
  const setLocal = (next: Drag | null) => {
    localRef.current = next;
    setLocalState(next);
  };
  /** The backend was asked to follow the dragged tab; its promise says whether it does. */
  const flight = useRef<Promise<boolean> | null>(null);
  /** A press that may turn into a drag once the pointer moves. */
  const pressRef = useRef<{ id: string; x: number; y: number } | null>(null);
  /** The click that follows a drag must not select the tab again. */
  const swallowClickRef = useRef(false);

  /** Width of each tab when the strip holds `count` of them. */
  const widthFor = (count: number): number =>
    count === 0
      ? 0
      : Math.max(
          TAB_MIN,
          Math.min(TAB_MAX, (space - NEW_TAB_SPACE - TAB_GAP * (count - 1)) / count),
        );
  const tabWidth = widthFor(tabs.length);

  // Tabs slide into place with a transition — but not on the first layout, before the strip
  // has measured the room it has.
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), 250);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const element = tabsBoxRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setSpace(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // The drag is over: the next one asks the backend again.
  useEffect(() => {
    if (drag.away === null && drag.hover === null) flight.current = null;
  }, [drag.away, drag.hover]);

  // Any dropdown closes on a press elsewhere or on Escape.
  useEffect(() => {
    if (!menu) return;
    const onDocMouseDown = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    document.addEventListener('mousedown', onDocMouseDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDocMouseDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [menu]);

  const beginDrag = (id: string, event: ReactPointerEvent<HTMLDivElement>) => {
    const tab = event.currentTarget.getBoundingClientRect();
    const index = tabs.findIndex((item) => item.id === id);
    // The pointer is held where the press landed, not where the drag began.
    const press = pressRef.current;
    setLocal({
      id,
      grabX: (press?.x ?? event.clientX) - tab.left,
      grabY: (press?.y ?? event.clientY) - tab.top,
      x: event.clientX,
      y: event.clientY,
      screenX: event.screenX,
      screenY: event.screenY,
      trackLeft: tab.left - index * (tabWidth + TAB_GAP),
      origin: tabs.map((item) => item.id),
      order: tabs.map((item) => item.id),
      detached: false,
    });
  };

  /** The backend follows the dragged tab from here on: this strip only shows where it would land. */
  const liftOff = () => {
    pressRef.current = null;
    setLocal(null);
    swallowClickRef.current = true;
  };

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = localRef.current;
    const strip = stripRef.current?.getBoundingClientRect();
    if (!current || !strip) return;
    const outside =
      event.clientY > strip.bottom + DETACH_DISTANCE ||
      event.clientY < strip.top - DETACH_DISTANCE ||
      event.clientX < strip.left - 80 ||
      event.clientX > strip.right + 80;
    if (outside && !flight.current) {
      const tab = tabs.find((item) => item.id === current.id);
      if (tab) {
        flight.current = drag
          .start(tab, { x: event.clientX, y: event.clientY, grabX: current.grabX, grabY: current.grabY })
          .then((tracked) => {
            if (tracked) liftOff();
            // Nothing follows the pointer: the drag goes on as it always did.
            else flight.current = null;
            return tracked;
          });
      }
    }
    let order = current.order;
    if (outside) {
      // The tab is leaving: the remaining tabs close the gap it will leave.
      order = current.origin;
    } else {
      const left = event.clientX - current.trackLeft - current.grabX;
      const center = left + tabWidth / 2;
      let index = 0;
      current.order
        .filter((item) => item !== current.id)
        .forEach((_, position) => {
          if (center > position * (tabWidth + TAB_GAP) + tabWidth / 2) index = position + 1;
        });
      if (index !== current.order.indexOf(current.id)) {
        order = current.order.filter((item) => item !== current.id);
        order.splice(index, 0, current.id);
      }
    }
    setLocal({
      ...current,
      x: event.clientX,
      y: event.clientY,
      screenX: event.screenX,
      screenY: event.screenY,
      order,
      detached: outside,
    });
  };

  const finishDrag = async (current: Drag) => {
    setLocal(null);
    swallowClickRef.current = true;
    if (current.detached) {
      // Asked to follow the tab, the backend also sees the button let go.
      if (flight.current && (await flight.current)) return;
    }
    window.setTimeout(() => {
      swallowClickRef.current = false;
    }, 0);
    if (current.detached) {
      onDetach(current.id, {
        x: current.screenX - current.grabX,
        y: current.screenY - current.grabY,
      });
      return;
    }
    const to = current.order.indexOf(current.id);
    if (to !== tabs.findIndex((tab) => tab.id === current.id)) onReorder(current.id, to);
  };

  const onTabKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>, id: string) => {
    const index = tabs.findIndex((tab) => tab.id === id);
    let target = index;
    switch (event.key) {
      case 'ArrowRight':
        target = (index + 1) % tabs.length;
        break;
      case 'ArrowLeft':
        target = (index - 1 + tabs.length) % tabs.length;
        break;
      case 'Home':
        target = 0;
        break;
      case 'End':
        target = tabs.length - 1;
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        onActivate(id);
        return;
      default:
        return;
    }
    event.preventDefault();
    onActivate(tabs[target].id);
    stripRef.current
      ?.querySelector<HTMLElement>(`[data-tab-id="${tabs[target].id}"]`)
      ?.focus();
  };

  const dragTab = local ? tabs.find((tab) => tab.id === local.id) : undefined;
  /** This window's tab that is being dragged elsewhere. */
  const awayId = drag.away?.id ?? null;
  /** A dragged tab would land in this strip at this index — of the tabs that stay. */
  const landing = drag.hover?.index ?? null;
  /** Another window's tab is coming: the tabs make room for one more. */
  const incoming = landing !== null && awayId === null;
  const width = incoming ? widthFor(tabs.length + 1) : tabWidth;
  const maxLeft = Math.max(0, (tabs.length - 1) * (width + TAB_GAP));

  // The strip places every tab itself, so they can slide over when one is dragged or about to land.
  const lefts = new Map<string, number>();
  let slotLeft: number | null = null;
  if (local) {
    local.order.forEach((id, index) => lefts.set(id, index * (width + TAB_GAP)));
  } else {
    const at = landing === null ? -1 : Math.max(0, Math.min(landing, tabs.length - (awayId === null ? 0 : 1)));
    let position = 0;
    tabs.forEach((tab) => {
      if (tab.id === awayId) return;
      if (position === at) position += 1;
      lefts.set(tab.id, position * (width + TAB_GAP));
      position += 1;
    });
    // The tab of this window waits where it will land, unseen; the place is marked either way.
    if (landing !== null) {
      const slot = Math.min(Math.max(at, 0), position) * (width + TAB_GAP);
      if (awayId !== null) lefts.set(awayId, slot);
      slotLeft = slot;
    }
  }

  /** The dragged tab as it is carried, in the window the pointer is over. */
  const carried: Carried | null =
    local?.detached && dragTab
      ? {
          x: local.x,
          y: local.y,
          grabX: local.grabX,
          grabY: local.grabY,
          title: titleOf(dragTab),
          app: dragTab.kind === 'app' ? dragTab.app : null,
        }
      : drag.hover?.inside
        ? { x: drag.hover.x, y: drag.hover.y, grabX: drag.hover.grabX, grabY: drag.hover.grabY, title: drag.hover.title, app: drag.hover.app }
        : null;

  const menuTab = menu && menu.id !== null && tabs.some((tab) => tab.id === menu.id) ? menu.id : null;
  const menuLeft = menu ? Math.max(0, Math.min(menu.x, window.innerWidth - 230)) : 0;

  return (
    <header
      className={[
        'tab-strip',
        settled && 'tab-strip--settled',
        // Another window's tab is over this window: its strip is where the tab lands.
        drag.hover?.inside && landing === null && awayId === null && 'tab-strip--target',
      ]
        .filter(Boolean)
        .join(' ')}
      ref={stripRef}
      onMouseDown={(event) => {
        // Press-and-hold on any free area drags the window; controls keep their clicks.
        if (event.button !== 0) return;
        if ((event.target as HTMLElement).closest('button, input, a, [role="tab"], [role="menu"], [data-no-drag]')) return;
        void runOnWindow((win) => win.startDragging()).then((error) => {
          if (error) notify('Window action failed: ' + error, 'error');
        });
      }}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest('button, [role="tab"]')) return;
        void runOnWindow((win) => win.toggleMaximize());
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        const tab = (event.target as HTMLElement).closest<HTMLElement>('[role="tab"]');
        setTitleMenu(null);
        setMenu({ id: tab?.dataset.tabId ?? null, x: event.clientX, y: event.clientY });
      }}
    >
      <div className="tab-strip__start">
        <ProfileMenu onOpenSettings={onOpenSettings} />
      </div>

      <div className="tab-strip__tabs" ref={tabsBoxRef}>
        <div
          className="tab-strip__track"
          role="tablist"
          aria-label="Open tabs"
          ref={trackRef}
          style={
            {
              '--tab-w': `${width}px`,
              width: Math.max(0, tabs.length * (width + TAB_GAP) - TAB_GAP),
            } as CSSProperties
          }
        >
          {tabs.map((tab) => {
            const active = tab.id === activeId;
            const title = titleOf(tab);
            const isDragged = local?.id === tab.id;
            const placed = lefts.get(tab.id) ?? 0;
            const left =
              isDragged && local
                ? Math.max(0, Math.min(local.x - local.trackLeft - local.grabX, maxLeft))
                : placed;
            const className = [
              'tab',
              active && 'tab--active',
              width < TAB_NARROW && 'tab--narrow',
              isDragged && 'tab--dragging',
              isDragged && local?.detached && 'tab--lifted',
              // Out of its strip and carried by the backend: its place stays empty.
              tab.id === awayId && 'tab--away',
            ]
              .filter(Boolean)
              .join(' ');
            return (
              <div
                key={tab.id}
                role="tab"
                data-tab-id={tab.id}
                data-no-drag=""
                aria-selected={active}
                tabIndex={active && tab.id !== awayId ? 0 : -1}
                aria-label={title}
                title={title}
                className={className}
                style={{ transform: `translateX(${left}px)`, transition: isDragged ? 'none' : undefined }}
                onClick={() => {
                  if (swallowClickRef.current) return;
                  onActivate(tab.id);
                }}
                onAuxClick={(event) => {
                  // Middle-click closes, as in a browser.
                  if (event.button === 1) onClose(tab.id);
                }}
                onMouseDown={(event) => {
                  // Middle-click would otherwise start Windows' autoscroll.
                  if (event.button === 1) event.preventDefault();
                }}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  // A new press starts a new gesture; one tab at a time is dragged.
                  swallowClickRef.current = false;
                  if ((event.target as HTMLElement).closest('.tab__close')) return;
                  if (flight.current) return;
                  pressRef.current = { id: tab.id, x: event.clientX, y: event.clientY };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  if (localRef.current) {
                    if (localRef.current.id === tab.id) moveDrag(event);
                    return;
                  }
                  const press = pressRef.current;
                  if (!press || press.id !== tab.id) return;
                  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD) return;
                  beginDrag(tab.id, event);
                }}
                onPointerUp={() => {
                  pressRef.current = null;
                  if (localRef.current?.id === tab.id) void finishDrag(localRef.current);
                }}
                onPointerCancel={() => {
                  pressRef.current = null;
                  if (localRef.current?.id === tab.id) setLocal(null);
                }}
                onKeyDown={(event) => onTabKeyDown(event, tab.id)}
              >
                {isAppTab(tab) && (
                  <span className={`tab__icon tab__icon--${tab.app}`}>
                    <AppIcon app={tab.app} />
                  </span>
                )}
                <span className="tab__title">{title}</span>
                <button
                  type="button"
                  className="tab__close"
                  tabIndex={-1}
                  aria-label={`Close ${title}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onClose(tab.id);
                  }}
                >
                  <X strokeWidth={1.75} />
                </button>
              </div>
            );
          })}
          {slotLeft !== null && (
            <div className="tab-strip__slot" aria-hidden="true" style={{ transform: `translateX(${slotLeft}px)` }} />
          )}
        </div>
        <button
          type="button"
          className="tab-strip__new"
          aria-label="New tab"
          title="New tab (Ctrl+T)"
          onClick={onNewTab}
        >
          <Plus size={16} strokeWidth={1.75} />
        </button>
      </div>

      <div className="tab-strip__end">
        {updateVersion && (
          <button
            type="button"
            className="strip-chip strip-chip--update"
            aria-label={`New version available: v${updateVersion}`}
            title={`New version available: v${updateVersion}`}
            onClick={() => onOpenSettings('update')}
          >
            <Download size={16} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
        <button
          type="button"
          className="strip-chip"
          aria-label="Search or jump to…"
          title="Search or jump to… (Ctrl+K)"
          onClick={onOpenPalette}
        >
          <Search size={14} strokeWidth={1.5} />
        </button>
        {!aiPillHidden && (
          <button
            type="button"
            className={`strip-pill${aiOpen ? ' strip-pill--on' : ''}`}
            aria-pressed={aiOpen}
            disabled={!aiAvailable}
            aria-label={aiOpen ? 'Hide AI chat' : 'Show AI chat'}
            title={aiAvailable ? (aiOpen ? 'Hide AI chat' : 'Show AI chat') : 'Open a repository to use the AI chat'}
            onClick={onToggleAi}
          >
            <Sparkles size={14} strokeWidth={1.5} />
            <span className="strip-pill__label">Copilot</span>
          </button>
        )}
        <WindowControls
          menu={titleMenu}
          onMenuChange={(next) => {
            setMenu(null);
            setTitleMenu(next);
          }}
        />
      </div>

      {carried && (
        <div
          className="tab-strip__ghost"
          style={{ left: carried.x - carried.grabX, top: carried.y - carried.grabY, width: tabWidth }}
        >
          {carried.app && (
            <span className={`tab__icon tab__icon--${carried.app}`}>
              <AppIcon app={carried.app} />
            </span>
          )}
          <span className="tab__title">{carried.title}</span>
        </div>
      )}

      {menu && (
        <div
          className="context-menu tab-menu"
          role="menu"
          aria-label={menuTab ? 'Tab menu' : 'Tab strip menu'}
          style={{ left: menuLeft, top: menu.y }}
          ref={menuRef}
        >
          <button type="button" role="menuitem" onClick={() => { setMenu(null); onNewTab(); }}>
            New tab <kbd>Ctrl T</kbd>
          </button>
          {menuTab && (
            <>
              <button type="button" role="menuitem" onClick={() => { setMenu(null); onDetach(menuTab); }}>
                Move tab to new window
              </button>
              <div className="tab-menu__sep" />
              <button type="button" role="menuitem" onClick={() => { setMenu(null); onClose(menuTab); }}>
                Close <kbd>Ctrl W</kbd>
              </button>
              <button type="button" role="menuitem" onClick={() => { setMenu(null); onCloseOthers(menuTab); }}>
                Close other tabs
              </button>
              <button type="button" role="menuitem" onClick={() => { setMenu(null); onCloseTabsToTheRight(menuTab); }}>
                Close tabs to the right
              </button>
            </>
          )}
        </div>
      )}
    </header>
  );
}
