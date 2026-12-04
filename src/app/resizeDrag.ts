import { useCallback, useRef, type PointerEvent as ReactPointerEvent } from 'react';

/** Pointer handlers of a splitter: while pressed, it follows the pointer
 * (which it captures) and every movement is reported as a delta. */
export function useResizeDrag(onDelta: (deltaX: number, deltaY: number) => void) {
  const last = useRef<{ x: number; y: number } | null>(null);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    last.current = { x: event.clientX, y: event.clientY };
    document.body.classList.add('resizing');
  }, []);

  const onPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!last.current) return;
      const dx = event.clientX - last.current.x;
      const dy = event.clientY - last.current.y;
      last.current = { x: event.clientX, y: event.clientY };
      onDelta(dx, dy);
    },
    [onDelta],
  );

  const end = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    event.currentTarget.releasePointerCapture(event.pointerId);
    last.current = null;
    document.body.classList.remove('resizing');
  }, []);

  return { onPointerDown, onPointerMove, onPointerUp: end, onPointerCancel: end };
}
