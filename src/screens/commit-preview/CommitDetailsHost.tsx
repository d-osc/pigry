import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { CommitDetailPanel } from '../commit-graph/CommitDetailPanel';
import type { CommitDetailReader } from '../../types/repository';
import './CommitDetailsHost.css';

interface CommitDetails {
  /** The commit whose details are docked under the screen; null while they are closed. */
  oid: string | null;
  /** Docks the details of a commit under the screen, as the Commit graph does. The commit on show again closes
   *  them. `reader` is where the commit is read from, for a commit the repository does not know (a commit of a
   *  pull request on GitHub); the repository otherwise. */
  show: (oid: string, reader?: CommitDetailReader) => void;
  close: () => void;
}

const CommitDetailsContext = createContext<CommitDetails | null>(null);

/** The details docked under the screen, for a list of commits on it: its rows call `show`. */
export function useCommitDetails(): CommitDetails {
  const details = useContext(CommitDetailsContext);
  if (!details) throw new Error('Commit details are docked under a screen of the Github application only');
  return details;
}

/** A screen over the details of one of its commits. Closed, the screen has the whole window; open, the details take
 *  its bottom and the screen keeps a share of it (see the style sheet). The row of the commit on show carries
 *  `data-commit-oid`, and stays in view when the screen gets shorter. */
export function CommitDetailsHost({
  scope,
  onStartRebase,
  children,
}: {
  /** Details opened on one screen do not carry over to another, nor to another repository or branch. */
  scope: string;
  /** "Rebase from here" in the menu of the details. */
  onStartRebase: (oid: string) => void;
  children: ReactNode;
}) {
  const [open, setOpen] = useState<{ scope: string; oid: string; reader?: CommitDetailReader } | null>(null);
  /** Height the details were dragged to (null = the default of the tab on show), kept from one commit to the next. */
  const [height, setHeight] = useState<number | null>(null);
  const screenRef = useRef<HTMLDivElement | null>(null);
  const shown = open?.scope === scope ? open.oid : null;

  const show = useCallback(
    (oid: string, reader?: CommitDetailReader) => {
      setOpen((current) => (current?.scope === scope && current.oid === oid ? null : { scope, oid, reader }));
    },
    [scope],
  );
  const close = useCallback(() => setOpen(null), []);
  const details = useMemo(() => ({ oid: shown, show, close }), [shown, show, close]);

  // The screen gets shorter when the details open or grow: the row of the commit on show stays in view. A screen
  // that grows only uncovers rows, and is left where it was scrolled.
  useEffect(() => {
    const screen = screenRef.current;
    if (!screen || !shown) return;
    const keepInView = () => {
      screen.querySelector(`[data-commit-oid="${CSS.escape(shown)}"]`)?.scrollIntoView({ block: 'nearest' });
    };
    keepInView();
    if (typeof ResizeObserver === 'undefined') return;
    let screenHeight = screen.clientHeight;
    const observer = new ResizeObserver(() => {
      const shorter = screen.clientHeight < screenHeight;
      screenHeight = screen.clientHeight;
      if (shorter) keepInView();
    });
    observer.observe(screen);
    return () => observer.disconnect();
  }, [shown]);

  return (
    <CommitDetailsContext.Provider value={details}>
      <div className={`commit-details-host__screen${shown ? ' commit-details-host__screen--details' : ''}`} ref={screenRef}>
        {children}
      </div>
      {shown && (
        <CommitDetailPanel
          key={shown}
          oid={shown}
          reader={open?.reader}
          onClose={close}
          onStartRebase={onStartRebase}
          height={height}
          onHeightChange={setHeight}
        />
      )}
    </CommitDetailsContext.Provider>
  );
}
