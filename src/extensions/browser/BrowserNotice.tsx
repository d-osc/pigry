/** What the Browser has to say, for the whole window: said under the strip of tabs, whichever tab
 * is in front — a page behind asks for a file, or for a window of its own, as one in front does.
 * `action` is offered with it: to open what a refused popup asked for, to show a file that
 * arrived. It goes by itself after a moment. */
import { useEffect } from 'react';
import { X } from 'lucide-react';

export interface BrowserNotice {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
}

export function BrowserNoticeBar({ notice, onDismiss }: { notice: BrowserNotice | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(onDismiss, 7000);
    return () => window.clearTimeout(timer);
  }, [notice, onDismiss]);
  if (!notice) return null;
  return (
    <div className="browser-notice" role="status" aria-label="Browser">
      <span>{notice.text}</span>
      {notice.action && (
        <button
          type="button"
          className="browser-notice__btn"
          onClick={() => {
            const run = notice.action?.run;
            onDismiss();
            run?.();
          }}
        >
          {notice.action.label}
        </button>
      )}
      <button type="button" className="browser-notice__close" aria-label="Dismiss" onClick={onDismiss}>
        <X size={12} aria-hidden="true" />
      </button>
    </div>
  );
}
