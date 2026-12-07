import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Minus, Plus, Search } from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import type { ChangedFile, FileTree as FileTreeData } from '../../types/repository';
import { FileTree } from '../explorer/FileTree';
import { useOpenFolders } from '../explorer/useOpenFolders';
import './ChangedFileList.css';

interface ChangedFileListProps {
  files: ChangedFile[];
  selectedFileId: string | null;
  onSelect: (fileId: string) => void;
}

export function ChangedFileList({ files, selectedFileId, onSelect }: ChangedFileListProps) {
  const { stage, unstage, busy } = useRepository();
  const [filter, setFilter] = useState('');
  const filterRef = useRef<HTMLInputElement | null>(null);

  // ⌘F / Ctrl+F focuses the file filter.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        filterRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const query = filter.trim().toLowerCase();
  // The trees of the groups are given the filter too: they open every folder for the files it matches.
  const { unstaged, staged } = useMemo(() => {
    const matching = files.filter((file) => !query || file.path.toLowerCase().includes(query));
    return {
      unstaged: matching.filter((file) => !file.staged),
      staged: matching.filter((file) => file.staged),
    };
  }, [files, query]);

  return (
    <div className="changed-file-list">
      <div className="file-filter">
        <Search size={12} className="file-filter__icon" />
        <input
          ref={filterRef}
          className="file-filter__input"
          placeholder="Filter files…"
          aria-label="Filter files"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        />
        <kbd className="file-filter__kbd">⌘ F</kbd>
      </div>

      <div className="changed-file-list__scroll">
        {unstaged.length > 0 && (
          <ChangeGroup
            key="unstaged"
            title="Unstaged changes"
            files={unstaged}
            filter={query}
            selectedFileId={selectedFileId}
            onSelect={onSelect}
            bulk="Stage all"
            onBulk={() => void stage(unstaged.map((file) => file.path))}
            row={{ title: 'Stage file', label: (path) => `Stage ${path}`, icon: <Plus size={12} />, run: (path) => stage([path]) }}
            busy={busy}
          />
        )}

        {staged.length > 0 && (
          <ChangeGroup
            key="staged"
            title="Staged changes"
            files={staged}
            filter={query}
            selectedFileId={selectedFileId}
            onSelect={onSelect}
            bulk="Unstage all"
            onBulk={() => void unstage(staged.map((file) => file.path))}
            row={{ title: 'Unstage file', label: (path) => `Unstage ${path}`, icon: <Minus size={12} />, run: (path) => unstage([path]) }}
            busy={busy}
          />
        )}

        {query && unstaged.length === 0 && staged.length === 0 && (
          <p className="changed-file-list__empty">No files match this filter</p>
        )}
      </div>
    </div>
  );
}

/** The changed files that are all staged, or all unstaged, listed as the Editor lists files: a tree of folders
 *  and files, each file with the lines it changed and its status on its row, and a button to stage it or unstage it. */
function ChangeGroup({ title, files, filter, selectedFileId, onSelect, bulk, onBulk, row, busy }: {
  title: string;
  files: ChangedFile[];
  filter: string;
  selectedFileId: string | null;
  onSelect: (fileId: string) => void;
  bulk: string;
  onBulk: () => void;
  row: { title: string; label: (path: string) => string; icon: ReactNode; run: (path: string) => unknown };
  busy: boolean;
}) {
  const tree = useMemo<FileTreeData>(
    () => ({
      entries: files.map((file) => file.path),
      changed: files.map((file) => ({
        path: file.path,
        status: file.status,
        additions: file.additions,
        deletions: file.deletions,
      })),
      unpushedPaths: [],
    }),
    [files],
  );
  const { expanded, toggle } = useOpenFolders(tree.entries, filter);
  const idByPath = useMemo(
    () => new Map(files.map((file): [string, string] => [file.path, file.id])),
    [files],
  );
  // A file can be staged and changed again since: it stands in both groups, by the path it has in this one.
  const selectedPath = files.find((file) => file.id === selectedFileId)?.path ?? null;

  return (
    <section className="change-group" aria-label={title}>
      <div className="change-group__head">
        <span>{title}</span>
        <span className="change-group__count">{files.length}</span>
        <button type="button" className="change-group__bulk" onClick={onBulk} disabled={busy}>
          {bulk}
        </button>
      </div>
      <FileTree
        tree={tree}
        selectedPath={selectedPath}
        onSelect={(path) => {
          const id = idByPath.get(path);
          if (id !== undefined) onSelect(id);
        }}
        filter={filter}
        expanded={expanded}
        onToggleFolder={toggle}
        // The diff on show falls back to the first file; the list does not go looking for its row.
        revealSelected={false}
        rowAction={{ title: row.title, label: row.label, icon: row.icon, onAction: (path) => void row.run(path), disabled: busy }}
      />
    </section>
  );
}
