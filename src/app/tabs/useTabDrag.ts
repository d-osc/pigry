/**
 * A tab dragged from one window to another. Once a tab is outside its strip the backend follows
 * the pointer and tells every window where it is; each strip shows where the tab would land, and
 * where the button is let go decides what becomes of the tab (the other side is `tab_drag.rs`).
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauri } from '../../lib/tauriClient';
import { getCurrentWindow } from '@tauri-apps/api/window';
import type { AppId } from './applications';
import { decodeTabPayload, dropIndex, encodeTabPayload, tabTitle, type Tab } from './tabSession';

/** Where the pointer holds a dragged tab, from the tab's top-left corner; `x` and `y` are its place in the viewport. */
export interface TabHold {
  x: number;
  y: number;
  grabX: number;
  grabY: number;
}

/** The pointer while a tab is dragged, in this window's viewport. */
export interface TabDragHover extends TabHold {
  /** The pointer is over this window. */
  inside: boolean;
  /** Where the tab would land in this strip; null while the pointer is not over it. */
  index: number | null;
  /** The tab being dragged: its title, its application (none for the new-tab page) and its
   * `tab=` value for a detached window. */
  title: string;
  app: AppId | null;
  payload: string;
}

/** The tab of this window that is being dragged, outside its strip. */
export interface TabDragAway {
  id: string;
}

export interface TabDrag {
  hover: TabDragHover | null;
  away: TabDragAway | null;
  /** The tab `tab` left the strip, held at `at`: true once the backend follows the pointer. */
  start: (tab: Tab, at: TabHold) => Promise<boolean>;
}

interface TabDragOptions {
  /** The strip and the row of tabs in it, measured while a dragged tab hovers over this window. */
  strip: RefObject<HTMLElement | null>;
  track: RefObject<HTMLDivElement | null>;
  /** Whether tab `id` may leave this window — the Editor asks about unsaved files. */
  canLeave: (id: string) => boolean;
  /** Tab `id` leaves this window for good, once another window has it or its own is open. */
  letGo: (id: string) => void;
  /** A tab let go over this window lands at `index`: false when this window cannot take it. */
  take: (payload: string, index: number | null) => boolean;
  /** This window's own tab dropped back on its own strip, at `index`. */
  keep: (id: string, index: number) => void;
  /** A drag came to nothing, or this window cannot take the tab let go over it. */
  notify: (message: string) => void;
}

interface MoveEvent extends TabHold {
  inside: boolean;
  payload: string;
}

interface ReleaseEvent {
  /** The window under the pointer; null over every other program and the desktop. */
  target: string | null;
  /** The pointer is over the window the tab came from. */
  own: boolean;
}

interface DroppedEvent {
  payload: string;
}

/** Ids for reading a dragged tab's title; the tab itself is made where it lands. */
let readSeq = 0;
const nextReadId = () => `drag-read-${++readSeq}`;

const failure = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function useTabDrag(options: TabDragOptions): TabDrag {
  const supported = isTauri();
  const { strip: stripRef, track: trackRef } = options;
  const [hover, setHoverState] = useState<TabDragHover | null>(null);
  const hoverRef = useRef<TabDragHover | null>(null);
  const [away, setAwayState] = useState<TabDragAway | null>(null);
  const awayRef = useRef<TabDragAway | null>(null);
  const latest = useRef(options);
  useEffect(() => {
    latest.current = options;
  });
  /** Whether the backend follows the pointer here; unknown until the first drag asks. */
  const tracked = useRef<boolean | null>(null);
  /** A window is being opened for this window's dragged tab, which leaves only once it is open. */
  const leaving = useRef(false);

  const setHover = useCallback((next: TabDragHover | null) => {
    hoverRef.current = next;
    setHoverState(next);
  }, []);
  const setAway = useCallback((next: TabDragAway | null) => {
    awayRef.current = next;
    setAwayState(next);
  }, []);

  /** Where a tab at viewport (`x`, `y`) would land in this strip; null while the pointer is not
   * over it. The tab this window is dragging itself is not counted. */
  const landing = useCallback((x: number, y: number): number | null => {
    const strip = stripRef.current;
    const track = trackRef.current;
    if (!strip || !track) return null;
    const header = strip.getBoundingClientRect();
    // The strip, and a little below it.
    if (x < header.left || x > header.right || y < header.top - 4 || y > header.bottom + 8) return null;
    const width = Number.parseFloat(getComputedStyle(track).getPropertyValue('--tab-w'));
    const count = track.querySelectorAll('[role="tab"]').length - (awayRef.current ? 1 : 0);
    return dropIndex(count, track.getBoundingClientRect().left, Number.isFinite(width) ? width : 0, x);
  }, [stripRef, trackRef]);

  const start = useCallback(
    async (tab: Tab, at: TabHold): Promise<boolean> => {
      if (!supported || tracked.current === false) return false;
      const payload = encodeTabPayload(tab);
      try {
        await invoke('begin_tab_drag', { payload, grabX: at.grabX, grabY: at.grabY });
      } catch (error) {
        const message = failure(error);
        if (/not supported/.test(message)) tracked.current = false;
        // Without the pointer to follow, the drag goes on as it always did: the next strip
        // lets go of the tab into a window of its own. Any other refusal is worth saying.
        else if (!/already being dragged/.test(message)) latest.current.notify(`The tab cannot be dragged to another window: ${message}`);
        return false;
      }
      tracked.current = true;
      setAway({ id: tab.id });
      setHover({
        ...at,
        inside: true,
        index: landing(at.x, at.y),
        title: tabTitle(tab),
        app: tab.kind === 'app' ? tab.app : null,
        payload,
      });
      return true;
    },
    [landing, setAway, setHover, supported],
  );

  useEffect(() => {
    if (!supported) return;
    // Only what is sent to this window. The backend addresses each window of the app separately,
    // and a listener for everything would also act on the tabs let go over the other windows.
    const own = { kind: 'Window', label: getCurrentWindow().label } as const;
    const stops: UnlistenFn[] = [];
    let disposed = false;
    const on = <T,>(name: string, handler: (event: { payload: T }) => void) => {
      void listen<T>(name, handler, { target: own }).then((stop) => {
        if (disposed) stop();
        else stops.push(stop);
      });
    };

    const onMove = ({ payload }: { payload: MoveEvent }) => {
      const tab = decodeTabPayload(payload.payload, nextReadId);
      setHover({
        ...payload,
        index: payload.inside ? landing(payload.x, payload.y) : null,
        title: tab ? tabTitle(tab) : '',
        app: tab && tab.kind === 'app' ? tab.app : null,
      });
    };

    /** The button was let go: this window says what becomes of its tab. */
    const onRelease = ({ payload }: { payload: ReleaseEvent }) => {
      const current = awayRef.current;
      if (!current) return;
      const { canLeave, letGo, keep, notify } = latest.current;
      const resolve = async (outcome: 'cancel' | 'merge' | 'window'): Promise<boolean> => {
        try {
          await invoke('resolve_tab_drag', { outcome });
          return true;
        } catch (error) {
          notify(`The tab could not be dropped: ${failure(error)}`);
          return false;
        }
      };
      // Back on its own strip, where the pointer is.
      if (payload.own && hoverRef.current?.index != null) {
        keep(current.id, hoverRef.current.index);
        void resolve('cancel');
        return;
      }
      // An Editor with unsaved files stays in its window whatever the pointer is over.
      if (!canLeave(current.id)) {
        void resolve('cancel');
        return;
      }
      // Another window of the app takes it — once it has said so, this window lets it go.
      if (payload.target !== null && !payload.own) {
        void resolve('merge');
        return;
      }
      // Over its own window outside the strip, or over no window of the app: a window of its own.
      // The tab goes once that window is open, so it is still here when none can be.
      leaving.current = true;
      void resolve('window').then((opened) => {
        leaving.current = false;
        if (opened) letGo(current.id);
        setHover(null);
        setAway(null);
      });
    };

    /** Another window's tab was let go over this one. */
    const onDropped = ({ payload }: { payload: DroppedEvent }) => {
      const taken = latest.current.take(payload.payload, hoverRef.current?.index ?? null);
      if (!taken) {
        const tab = decodeTabPayload(payload.payload, nextReadId);
        latest.current.notify(
          tab
            ? `${tabTitle(tab)} is already open in this window, so the tab stays where it was.`
            : 'This window cannot take that tab.',
        );
      }
      void invoke('answer_tab_drop', { accepted: taken }).catch(() => {});
    };

    on<MoveEvent>('tab-drag-move', onMove);
    on<ReleaseEvent>('tab-drag-release', onRelease);
    on<DroppedEvent>('tab-dropped', onDropped);
    on<unknown>('tab-drag-taken', () => {
      const current = awayRef.current;
      if (current) latest.current.letGo(current.id);
    });
    on<unknown>('tab-drag-end', () => {
      // The tab of a window still being opened is not shown again until it is known to go.
      if (leaving.current) return;
      setHover(null);
      setAway(null);
    });
    return () => {
      disposed = true;
      stops.forEach((stop) => stop());
    };
  }, [landing, setAway, setHover, supported]);

  return { hover, away, start };
}
