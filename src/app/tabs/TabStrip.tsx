import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Plus, Search, Sparkles, X } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { AppIcon } from './AppIcon';
import { ProfileMenu } from './ProfileMenu';
import { WindowControls, type ScreenPoint } from './WindowControls';
import { isAppTab, type Tab } from './tabSession';
import { runOnWindow } from './windowActions';
import type { SectionId } from '../../screens/settings/AppSettingsScreen';
import './TabStrip.css';

/** Tab widths follow Chrome: all equal, at most 240px, down to the icon alone. */
const TAB_MAX = 240;
const TAB_MIN = 40;
/** Below this the title gives way to the icon. */
const TAB_NARROW = 116;
const TAB_GAP = 3;
/** Room for the "+" button after the tabs. */
const NEW_TAB_SPACE = 34;
/** Movement (px) before a press on a tab becomes a drag. */
const DRAG_THRESHOLD = 6;
/** Distance (px) beyond the strip at which releasing opens a new window. */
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
}

/** A tab being dragged. Coordinates are viewport px unless noted. */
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

/** Left edge of every tab when the tabs are shown in `order`. */
function tabLefts(order: string[], tabWidth: number): Record<string, number> {
  const lefts: Record<string, number> = {};
  order.forEach((id, index) => {
    lefts[id] = index * (tabWidth + TAB_GAP);
  });
  return lefts;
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
}: TabStripProps) {
  const { notify } = useRepository();
  const stripRef = useRef<HTMLElement | null>(null);
  const tabsBoxRef = useRef<HTMLDivElement | null>(null);
  // Width the tabs may share; the strip's other controls take the rest.
  const [space, setSpace] = useState(0);
  const [menu, setMenu] = useState<(ScreenPoint & { id: string | null }) | null>(null);
  const [titleMenu, setTitleMenu] = useState<ScreenPoint | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const [drag, setDragState] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const setDrag = (next: Drag | null) => {
    dragRef.current = next;
    setDragState(next);
  };
  /** A press that may turn into a drag once the pointer moves. */
  const pressRef = useRef<{ id: string; x: number; y: number } | null>(null);
  /** The click that follows a drag must not select the tab again. */
  const swallowClickRef = useRef(false);

  const tabWidth =
    tabs.length === 0
      ? 0
      : Math.max(
          TAB_MIN,
          Math.min(TAB_MAX, (space - NEW_TAB_SPACE - TAB_GAP * (tabs.length - 1)) / tabs.length),
        );

  useEffect(() => {
    const element = tabsBoxRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setSpace(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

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
    setDrag({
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

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = dragRef.current;
    const strip = stripRef.current?.getBoundingClientRect();
    if (!current || !strip) return;
    const outside =
      event.clientY > strip.bottom + DETACH_DISTANCE ||
      event.clientY < strip.top - DETACH_DISTANCE ||
      event.clientX < strip.left - 80 ||
      event.clientX > strip.right + 80;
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
    setDrag({
      ...current,
      x: event.clientX,
      y: event.clientY,
      screenX: event.screenX,
      screenY: event.screenY,
      order,
      detached: outside,
    });
  };

  const finishDrag = (current: Drag) => {
    setDrag(null);
    swallowClickRef.current = true;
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

  const dragging = drag !== null;
  const dragTab = drag ? tabs.find((tab) => tab.id === drag.id) : undefined;
  const lefts = drag ? tabLefts(drag.order, tabWidth) : undefined;
  const maxLeft = Math.max(0, (tabs.length - 1) * (tabWidth + TAB_GAP));
  const menuTab = menu && menu.id !== null && tabs.some((tab) => tab.id === menu.id) ? menu.id : null;
  const menuLeft = menu ? Math.max(0, Math.min(menu.x, window.innerWidth - 230)) : 0;

  return (
    <header
      className="tab-strip"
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
          className={`tab-strip__track${dragging ? ' tab-strip__track--dragging' : ''}`}
          role="tablist"
          aria-label="Open tabs"
          style={{ '--tab-w': `${tabWidth}px` } as CSSProperties}
        >
          {tabs.map((tab) => {
            const active = tab.id === activeId;
            const title = titleOf(tab);
            const isDragged = drag?.id === tab.id;
            const left = lefts
              ? isDragged && drag
                ? Math.max(0, Math.min(drag.x - drag.trackLeft - drag.grabX, maxLeft))
                : lefts[tab.id]
              : undefined;
            const className = [
              'tab',
              active && 'tab--active',
              tabWidth < TAB_NARROW && 'tab--narrow',
              isDragged && 'tab--dragging',
              isDragged && drag?.detached && 'tab--lifted',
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
                tabIndex={active ? 0 : -1}
                aria-label={title}
                title={title}
                className={className}
                style={
                  left === undefined
                    ? undefined
                    : {
                        transform: `translateX(${left}px)`,
                        transition: isDragged ? 'none' : 'transform 120ms ease-out',
                      }
                }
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
                  if ((event.target as HTMLElement).closest('.tab__close')) return;
                  pressRef.current = { id: tab.id, x: event.clientX, y: event.clientY };
                  event.currentTarget.setPointerCapture(event.pointerId);
                }}
                onPointerMove={(event) => {
                  if (dragRef.current) {
                    if (dragRef.current.id === tab.id) moveDrag(event);
                    return;
                  }
                  const press = pressRef.current;
                  if (!press || press.id !== tab.id) return;
                  if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD) return;
                  beginDrag(tab.id, event);
                }}
                onPointerUp={() => {
                  pressRef.current = null;
                  if (dragRef.current?.id === tab.id) finishDrag(dragRef.current);
                }}
                onPointerCancel={() => {
                  pressRef.current = null;
                  if (dragRef.current?.id === tab.id) setDrag(null);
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

      {drag?.detached && dragTab && (
        <div
          className="tab-strip__ghost"
          style={{ left: drag.x - drag.grabX, top: drag.y - drag.grabY, width: tabWidth }}
        >
          {isAppTab(dragTab) && (
            <span className={`tab__icon tab__icon--${dragTab.app}`}>
              <AppIcon app={dragTab.app} />
            </span>
          )}
          <span className="tab__title">{titleOf(dragTab)}</span>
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
