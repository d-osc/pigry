import { useCallback, useMemo, useState } from 'react';
import { folderPaths } from '../../lib/fileTree';

const NO_PATHS: string[] = [];

/** The folders standing open in a tree that lists `paths`, for a tree where every folder stands open until it is
 *  closed — the way a tree of changed files does. A filter opens them all again, so that every file it matches
 *  can be seen. `paths` is undefined while what the tree lists is still loading. */
export function useOpenFolders(paths: readonly string[] | undefined, filter: string) {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set());
  const expanded = useMemo(() => {
    const open = folderPaths(paths ?? NO_PATHS);
    if (!filter) for (const path of closed) open.delete(path);
    return open;
  }, [paths, filter, closed]);
  const toggle = useCallback((path: string) => {
    setClosed((previous) => {
      const next = new Set(previous);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  }, []);
  return { expanded, toggle };
}
