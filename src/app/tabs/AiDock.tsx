import { useRef } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { AiAgentPanel, type CanvasSelection } from '../../screens/explorer/AiAgentPanel';
import type { EditorChatContext } from '../../screens/explorer/ExplorerScreen';
import { useResizeDrag } from '../resizeDrag';
import './AiDock.css';

interface AiDockProps {
  /** Current width in px (the shell owns it — the resize handle drives it). */
  width: number;
  /** Wide mode: the chat takes most of the window. */
  expanded: boolean;
  onToggleExpanded: () => void;
  onClose: () => void;
  /** Widens (negative delta) or narrows the chat, like the handle beside it. */
  onResize: (deltaX: number) => void;
  /** Worktree file, or the repository name, the chat attaches as context. */
  fileName: string;
  /** Agent team matched to the visible screen, when one exists. */
  defaultTeam?: string;
  context: EditorChatContext;
  /** Items selected on the canvas of the application in front (Design, Diagram, Board). */
  canvasSelection?: CanvasSelection | null;
  onOpenFile: (path: string, line?: number) => void;
}

/** The AI chat, docked to the right of whatever tab is open. One instance
 * per window, so the conversation survives switching tabs. */
export function AiDock({
  width,
  expanded,
  onToggleExpanded,
  onClose,
  onResize,
  fileName,
  defaultTeam,
  context,
  canvasSelection,
  onOpenFile,
}: AiDockProps) {
  // The expand button sits on the divider: dragged, it resizes like the rest
  // of it; only a press without movement expands.
  const dragged = useRef(false);
  const drag = useResizeDrag((deltaX) => {
    dragged.current = true;
    onResize(deltaX);
  });
  const toggleExpanded = () => {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    onToggleExpanded();
  };

  return (
    <aside
      className={`ai-dock${expanded ? ' ai-dock--expanded' : ''}`}
      style={{ width }}
      aria-label="AI chat"
    >
      <button
        type="button"
        className="ai-dock__expand"
        aria-label={expanded ? 'Restore chat width' : 'Expand chat'}
        title={expanded ? 'Restore chat width' : 'Expand chat'}
        aria-pressed={expanded}
        onPointerDown={(event) => {
          dragged.current = false;
          drag.onPointerDown(event);
        }}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerCancel={drag.onPointerCancel}
        onClick={toggleExpanded}
      >
        {expanded ? <Minimize2 size={11} strokeWidth={1.75} /> : <Maximize2 size={11} strokeWidth={1.75} />}
      </button>
      <AiAgentPanel
        width={width}
        fileName={fileName}
        defaultTeam={defaultTeam}
        onCollapse={onClose}
        selection={context.selection}
        historySelection={context.historySelection}
        editorPrompt={context.editorPrompt}
        onEditorPromptSent={context.onEditorPromptSent}
        onStartProject={context.onStartProject}
        canvasSelection={canvasSelection}
        onOpenFile={onOpenFile}
      />
    </aside>
  );
}
