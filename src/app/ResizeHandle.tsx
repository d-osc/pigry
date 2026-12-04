import { useResizeDrag } from './resizeDrag';
import './ResizeHandle.css';

interface ResizeHandleProps {
  /** 'v' = vertical bar (drag left/right to resize width); 'h' = horizontal bar (drag up/down to resize height). */
  orientation: 'v' | 'h';
  /** Called with the pointer delta since the previous move event. */
  onDelta: (deltaX: number, deltaY: number) => void;
  label: string;
  /** Double-click handler — conventionally resets the pane size. */
  onReset?: () => void;
}

/** Draggable splitter between layout panes. */
export function ResizeHandle({ orientation, onDelta, label, onReset }: ResizeHandleProps) {
  const drag = useResizeDrag(onDelta);

  return (
    <div
      className={`resize-handle resize-handle--${orientation}`}
      onPointerDown={drag.onPointerDown}
      onPointerMove={drag.onPointerMove}
      onPointerUp={drag.onPointerUp}
      onPointerCancel={drag.onPointerCancel}
      onDoubleClick={onReset}
      role="separator"
      aria-orientation={orientation === 'v' ? 'vertical' : 'horizontal'}
      aria-label={label}
    />
  );
}
