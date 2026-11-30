import { useEffect, useMemo, useState } from 'react';
import { listWorktreeDirectory } from '../lib/tauriClient';
import type { FileTree } from '../types/repository';

type DirectoryResult = { entries: string[]; error?: string };

export function useIgnoredDirectoryEntries(tree: FileTree | null, expanded: ReadonlySet<string>) {
  const [loaded, setLoaded] = useState<{ tree: FileTree; directories: Map<string, DirectoryResult> }>();
  const directories = loaded?.tree === tree ? loaded?.directories : undefined;
  const ignored = useMemo(() => {
    const tracked = new Set(tree?.entries ?? []);
    const paths = new Set(tree?.ignored ?? []);
    for (const { entries } of directories?.values() ?? []) {
      for (const path of entries) {
        if (!tracked.has(path)) paths.add(path);
      }
    }
    return [...paths];
  }, [tree, directories]);

  useEffect(() => {
    if (!tree) return;
    const folders = new Set(ignored.filter(path => path.endsWith('/')).map(path => path.slice(0, -1)));
    const missing = [...folders].filter(path => {
      if (!expanded.has(path) || directories?.has(path)) return false;
      for (let end = path.lastIndexOf('/'); end >= 0; end = path.lastIndexOf('/', end - 1)) {
        const parent = path.slice(0, end);
        if (folders.has(parent) && !expanded.has(parent)) return false;
      }
      return true;
    });
    if (!missing.length) return;
    let cancelled = false;
    void Promise.all(missing.map(async (path): Promise<[string, DirectoryResult]> => {
      try {
        return [path, { entries: await listWorktreeDirectory(path) }];
      } catch (error) {
        return [path, { entries: [], error: `Could not open ${path}: ${String(error)}` }];
      }
    })).then(results => {
      if (!cancelled) setLoaded({ tree, directories: new Map([...(directories ?? []), ...results]) });
    });
    return () => { cancelled = true; };
  }, [tree, ignored, expanded, directories]);

  const errors = [...(directories ?? [])].flatMap(([path, directory]) =>
    expanded.has(path) && directory.error ? [directory.error] : [],
  );
  return { ignored, errors };
}
