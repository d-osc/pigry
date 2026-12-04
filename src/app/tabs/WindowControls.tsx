import { useEffect, useRef, useState } from 'react';
import { Copy, Square, X } from 'lucide-react';
import { Minus } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { runOnWindow, type WindowHandle } from './windowActions';
import './stripMenus.css';

export interface ScreenPoint {
  x: number;
  y: number;
}

interface WindowControlsProps {
  /** Native-style title-bar menu (right-click on the strip), if open. */
  menu: ScreenPoint | null;
  onMenuChange: (menu: ScreenPoint | null) => void;
}

/** Minimize / maximize-restore / close, plus the title-bar context menu. */
export function WindowControls({ menu, onMenuChange }: WindowControlsProps) {
  const { notify } = useRepository();
  const [maximized, setMaximized] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const act = (action: (win: WindowHandle) => void | Promise<void>) => {
    void runOnWindow(action).then((error) => {
      if (error) notify('Window action failed: ' + error, 'error');
    });
  };

  useEffect(() => {
    if (!menu) return;
    const onDocMouseDown = (event: MouseEvent) => {
      if (menuRef.current?.contains(event.target as Node)) return;
      onMenuChange(null);
    };
    document.addEventListener('mousedown', onDocMouseDown, true);
    return () => document.removeEventListener('mousedown', onDocMouseDown, true);
  }, [menu, onMenuChange]);

  // The restore glyph follows the real window state.
  useEffect(() => {
    let disposed = false;
    let off: (() => void) | null = null;
    void runOnWindow(async (win) => {
      const sync = () => void win.isMaximized().then(setMaximized);
      sync();
      const stop = await win.onResized(sync);
      if (disposed) stop();
      else off = stop;
    });
    return () => {
      disposed = true;
      off?.();
    };
  }, []);

  return (
    <div
      className="win-controls"
      ref={menuRef}
      onContextMenu={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onMenuChange({ x: event.clientX, y: event.clientY });
      }}
    >
      <button
        type="button"
        className="win-controls__button"
        aria-label="Minimize"
        title="Minimize"
        onClick={() => act((win) => win.minimize())}
      >
        <Minus size={14} strokeWidth={1.5} />
      </button>
      <button
        type="button"
        className="win-controls__button"
        aria-label={maximized ? 'Restore' : 'Maximize'}
        title={maximized ? 'Restore' : 'Maximize'}
        onClick={() => act((win) => win.toggleMaximize())}
      >
        {maximized ? <Copy size={13} strokeWidth={1.5} /> : <Square size={11} strokeWidth={1.5} />}
      </button>
      <button
        type="button"
        className="win-controls__button win-controls__button--close"
        aria-label="Close"
        title="Close"
        onClick={() => act((win) => win.close())}
      >
        <X size={15} strokeWidth={1.5} />
      </button>

      {menu && (
        <div className="title-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          <button
            type="button"
            role="menuitem"
            className="title-menu__item"
            onClick={() => {
              onMenuChange(null);
              act((win) => win.toggleMaximize());
            }}
          >
            {maximized ? 'Restore' : 'Maximize'}
          </button>
          <button
            type="button"
            role="menuitem"
            className="title-menu__item"
            onClick={() => {
              onMenuChange(null);
              act((win) => win.minimize());
            }}
          >
            Minimize
          </button>
          <div className="title-menu__sep" />
          <button
            type="button"
            role="menuitem"
            className="title-menu__item title-menu__item--danger"
            onClick={() => {
              onMenuChange(null);
              act((win) => win.close());
            }}
          >
            Close
          </button>
        </div>
      )}
    </div>
  );
}
