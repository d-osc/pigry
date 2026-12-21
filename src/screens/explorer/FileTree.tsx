import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { buildTree, flattenVisibleTree, type TreeNode } from '../../lib/fileTree';
import { fileIcon, folderIcon } from '../../lib/fileTreeIcons';
import type { FileTree as FileTreeData } from '../../types/repository';
import './FileTree.css';

/** A button of its own at the right end of every file row of a tree — to stage a changed file, say. */
export interface TreeRowAction {
  /** What the button does, for assistive technology: given the path of the file of its row. */
  label: (path: string) => string;
  /** The same, for a pointer resting on the button. */
  title: string;
  icon: ReactNode;
  onAction: (path: string) => void;
  disabled?: boolean;
}

interface FileTreeProps {
  tree: FileTreeData | null;
  selectedPath: string | null;
  onSelect: (path: string) => void;
  /** Case-insensitive substring filter over full paths. */
  filter?: string;
  /** Repository name + branch for the root folder row. */
  repoName?: string;
  branch?: string;
  /** Currently expanded folder paths (controlled by the Explorer screen). */
  expanded: Set<string>;
  onToggleFolder: (path: string) => void;
  /** Right-click on a row — the Explorer screen renders the context menu. */
  onItemContextMenu?: (
    target: { kind: 'file' | 'folder'; path: string },
    event: React.MouseEvent,
  ) => void;
  /** When set, this file row turns into an inline rename input. */
  renamingPath?: string | null;
  onRenameSubmit?: (path: string, newName: string) => void;
  onRenameCancel?: () => void;
  /** Move a file/folder to a target folder (VS Code drag & drop). */
  onMove?: (sourcePath: string, targetFolder: string) => void;
  /** Bump when a file is opened externally — reveals + scrolls to its row. */
  revealPath?: string | null;
  /** Said when the tree has no rows; the Explorer's tree says "Empty repository". */
  emptyMessage?: string;
  /** A button of its own at the right end of every file row. It stands beside the row, not inside it, so that the
   *  keyboard reaches the row and then its button. */
  rowAction?: TreeRowAction;
  /** Whether to scroll the selected row into view when it changes (the default, as the Explorer does for the file
   *  on show). A list whose first row is chosen for it, as the working changes are, stays where it was scrolled. */
  revealSelected?: boolean;
}

/** Font Awesome glyph for a file or folder row; see lib/fileTreeIcons for the mapping. */
export function FileTreeIcon({ name, folder = false, open = false }: { name: string; folder?: boolean; open?: boolean }) {
  const { icon, style, tint } = folder ? folderIcon(name, open) : fileIcon(name);
  return (
    <span className={`tree-icon tree-icon--${tint}`} aria-hidden="true">
      <i className={`fa-${style} ${icon}`} />
    </span>
  );
}

/** Paths git ignores — their rows are drawn faded, like VS Code. */
const IgnoredContext = createContext<Set<string>>(new Set());

/** Lines a commit added to and removed from a file, or the working tree's changes to it, where the tree lists them. */
interface ChangeStats {
  additions: number;
  deletions: number;
}

const ChangeStatsContext = createContext<ReadonlyMap<string, ChangeStats>>(new Map());

function TreeRow({
  node,
  depth,
  selectedPath,
  statusMap,
  unpushedSet,
  expanded,
  onToggle,
  onSelect,
  onContextMenu,
  renaming,
  renamingPath,
  onRenameSubmit,
  onRenameCancel,
  onMove,
  revealPath,
  rowAction,
  flat = false,
}: {
  node: TreeNode;
  depth: number;
  selectedPath: string | null;
  statusMap: Map<string, string>;
  unpushedSet: Set<string>;
  expanded: Set<string>;
  onToggle: (path: string) => void;
  onSelect: (path: string) => void;
  onContextMenu?: (
    target: { kind: 'file' | 'folder'; path: string },
    event: React.MouseEvent,
  ) => void;
  renaming?: boolean;
  /** The path being renamed anywhere in the tree: each nested row compares itself to it. */
  renamingPath?: string | null;
  onRenameSubmit?: (path: string, newName: string) => void;
  onRenameCancel?: () => void;
  onMove?: (sourcePath: string, targetFolder: string) => void;
  revealPath?: string | null;
  rowAction?: TreeRowAction;
  flat?: boolean;
}) {
  // Drag state for DnD move (VS Code style: file/folder onto a folder row).
  const [dropTarget, setDropTarget] = useState(false);
  const isFolder = node.kind === 'folder';
  const isOpen = isFolder && expanded.has(node.path);
  // Guards the rename input against the phantom blur that fires when the
  // context menu unmounts in the same commit.
  const hadFocus = useRef(false);
  const rowRef = useRef<HTMLButtonElement | null>(null);
  const isSelected = !isFolder && selectedPath === node.path;
  const ignoredPaths = useContext(IgnoredContext);
  const ignored = ignoredPaths.has(node.path);
  const stats = useContext(ChangeStatsContext).get(node.path);
  const fileStatus = !isFolder ? statusMap.get(node.path) : undefined;
  const unpushed = !isFolder && unpushedSet.has(node.path);

  // Reveal: scroll this row into view when it is the requested reveal target.
  useEffect(() => {
    if (revealPath && node.path === revealPath) {
      rowRef.current?.scrollIntoView({ block: 'nearest' });
    }
  }, [revealPath, node.path]);

  const handleClick = () => {
    if (isFolder) {
      onToggle(node.path);
    } else {
      onSelect(node.path);
    }
  };

  // Guides are drawn out of flow (one per ancestor level, under that
  // ancestor's chevron), so they never push the row content sideways. Every
  // row also reserves the chevron slot — files leave it empty — so files and
  // folders at the same depth line up.
  const rowIcons = (
    <>
      {Array.from({ length: depth }).map((_, index) => (
        <i
          key={index}
          className="tree-row__guide"
          aria-hidden="true"
          style={{ '--tree-guide-level': index } as React.CSSProperties}
        />
      ))}
      <span className="tree-row__twisty" aria-hidden="true">
        {isFolder && (isOpen
          ? <ChevronDown size={10} strokeWidth={1.75} />
          : <ChevronRight size={10} strokeWidth={1.75} />)}
      </span>
      <FileTreeIcon name={node.name} folder={isFolder} open={isOpen} />
    </>
  );
  const indentStyle = { '--tree-depth': depth } as React.CSSProperties;

  // While renaming, the row becomes a plain div — nesting the input inside
  // the row button steals its focus (invalid interactive nesting).
  if (renaming) {
    return (
      <>
        <div
          className={`tree-row tree-row--renaming${isFolder ? ' tree-row--folder' : ''}${isSelected ? ' tree-row--selected' : ''}`}
          data-path={node.path}
          style={indentStyle}
        >
          {rowIcons}
          <input
            className="tree-row__rename"
            defaultValue={node.name}
            autoFocus
            spellCheck={false}
            aria-label="New name"
            onKeyDown={(event) => {
              if (event.key === 'Enter') onRenameSubmit?.(node.path, (event.target as HTMLInputElement).value.trim());
              if (event.key === 'Escape') onRenameCancel?.();
            }}
            onFocus={() => {
              hadFocus.current = true;
            }}
            onBlur={() => {
              if (hadFocus.current) onRenameCancel?.();
            }}
          />
        </div>
        {!flat && isFolder && isOpen && (
          <>
            {node.children.map((child) => (
              <TreeRow
                key={child.path}
                node={child}
                depth={depth + 1}
                selectedPath={selectedPath}
                statusMap={statusMap} unpushedSet={unpushedSet}
                expanded={expanded}
                onToggle={onToggle}
                onSelect={onSelect}
                onContextMenu={onContextMenu}
                renaming={child.path === renamingPath}
                renamingPath={renamingPath}
                onRenameSubmit={onRenameSubmit}
                onRenameCancel={onRenameCancel}
              />
            ))}
          </>
        )}
      </>
    );
  }

  const row = (
      <button
        ref={rowRef}
        data-path={node.path}
        type="button"
        aria-current={isSelected ? 'true' : undefined}
        className={`tree-row${isFolder ? ' tree-row--folder' : ''}${isSelected ? ' tree-row--selected' : ''}${dropTarget ? ' tree-row--droptarget' : ''}${ignored ? ' tree-row--ignored' : ''}`}
        style={indentStyle}
        onClick={handleClick}
        draggable={onMove != null}
        onDragStart={(event) => {
          event.dataTransfer.setData('application/pigry-move', node.path);
          event.dataTransfer.effectAllowed = 'move';
        }}
        onDragOver={(event) => {
          if (!isFolder || !onMove) return;
          const dragged = event.dataTransfer.getData('application/pigry-move');
          if (!dragged || dragged === node.path || node.path.startsWith(`${dragged}/`)) return;
          event.preventDefault();
          setDropTarget(true);
        }}
        onDragLeave={() => setDropTarget(false)}
        onDrop={(event) => {
          setDropTarget(false);
          if (!onMove) return;
          const dragged = event.dataTransfer.getData('application/pigry-move');
          if (!dragged || dragged === node.path || node.path.startsWith(`${dragged}/`)) return;
          event.preventDefault();
          event.stopPropagation();
          onMove(dragged, node.path);
        }}
        onContextMenu={(event) =>
          onContextMenu?.({ kind: isFolder ? 'folder' : 'file', path: node.path }, event)
        }
        title={ignored ? `${node.path} — ignored by git` : node.path}
      >
        {rowIcons}
        <span className="tree-row__name">{node.name}</span>
        {stats && (
          <span className="tree-row__stats">
            <span className="tree-row__added">+{stats.additions}</span>
            <span className="tree-row__removed">−{stats.deletions}</span>
          </span>
        )}
        {fileStatus && (
          <span
            className={`tree-row__status tree-row__status--${fileStatus}`}
            title={fileStatus === "M" ? "Modified" : fileStatus === "U" ? "Untracked" : fileStatus === "A" ? "Added (staged)" : fileStatus === "D" ? "Deleted" : fileStatus === "C" ? "Conflicted" : "Renamed"}
          >
            {fileStatus}
          </span>
        )}
        {unpushed && fileStatus && (
          <span className="tree-row__unpushed" title="In commits that have not been pushed">↑</span>
        )}
      </button>
    );
  return (
    <>
      {rowAction && !isFolder ? (
        <div className={`tree-row-wrap${isSelected ? ' tree-row-wrap--selected' : ''}`}>
          {row}
          <button
            type="button"
            className="tree-row__action"
            aria-label={rowAction.label(node.path)}
            title={rowAction.title}
            disabled={rowAction.disabled}
            onClick={() => rowAction.onAction(node.path)}
          >
            {rowAction.icon}
          </button>
        </div>
      ) : row}
      {!flat && isFolder && isOpen && (
        <>
          {node.children.map((child) => (
            <TreeRow
              key={child.path}
              node={child}
              depth={depth + 1}
              selectedPath={selectedPath}
              statusMap={statusMap} unpushedSet={unpushedSet}
              expanded={expanded}
              onToggle={onToggle}
              onSelect={onSelect}
              onContextMenu={onContextMenu}
              renaming={child.path === renamingPath}
              renamingPath={renamingPath}
              onRenameSubmit={onRenameSubmit}
              onMove={onMove}
              revealPath={revealPath}
              rowAction={rowAction}
              onRenameCancel={onRenameCancel}
            />
          ))}
        </>
      )}
    </>
  );
}

export function FileTree({
  tree,
  selectedPath,
  onSelect,
  filter,
  repoName,
  branch,
  expanded,
  onToggleFolder,
  onItemContextMenu,
  renamingPath,
  onRenameSubmit,
  onRenameCancel,
  onMove,
  emptyMessage,
  rowAction,
  revealSelected = true,
}: FileTreeProps & {
  onMove?: (sourcePath: string, targetFolder: string) => void;
}) {
  const treeRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(800);
  useEffect(() => {
    const host = treeRef.current;
    if (!host) return;
    const observer = new ResizeObserver(([entry]) => setViewportHeight(entry.contentRect.height));
    observer.observe(host);
    return () => observer.disconnect();
  }, []);

  // VS Code-style reveal: scroll the active row into view when it changes.
  useEffect(() => {
    const host = treeRef.current;
    if (!revealSelected || !selectedPath || !host) return;
    const timer = window.setTimeout(() => {
      const row = host.querySelector(
        `[data-path="${CSS.escape(selectedPath)}"]`,
      );
      row?.scrollIntoView({ block: 'nearest' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [selectedPath, tree, revealSelected]);

  const visibleEntries = useMemo(() => {
    if (!filter) return tree?.entries ?? [];
    return (tree?.entries ?? []).filter((entry) => entry.toLowerCase().includes(filter));
  }, [tree, filter]);

  // Ignored folders are expanded on demand, and loaded descendants remain faded.
  const { ignoredFiles, ignoredDirs, ignoredSet } = useMemo(() => {
    const all = (tree?.ignored ?? []).filter((p) => !filter || p.toLowerCase().includes(filter));
    const dirs = all.filter((p) => p.endsWith('/')).map((p) => p.slice(0, -1));
    const files = all.filter((p) => !p.endsWith('/'));
    return { ignoredFiles: files, ignoredDirs: dirs, ignoredSet: new Set([...dirs, ...files]) };
  }, [tree, filter]);
  const nodes = useMemo(() => buildTree([...visibleEntries, ...ignoredFiles], ignoredDirs), [visibleEntries, ignoredFiles, ignoredDirs]);
  const rows = useMemo(() => flattenVisibleTree(nodes, expanded), [nodes, expanded]);
  const virtual = rows.length > 500;
  const rootOffset = (repoName || branch) && !filter ? 32 : 0;
  const count = Math.ceil(viewportHeight / 32) + 16;
  const start = Math.min(Math.max(0, rows.length - count), Math.max(0, Math.floor((scrollTop - rootOffset) / 32) - 8));
  useEffect(() => {
    const host = treeRef.current;
    if (!virtual || !host || (!revealSelected && !renamingPath)) return;
    const index = rows.findIndex(({ node }) => node.path === (renamingPath ?? selectedPath));
    if (index < 0) return;
    const top = rootOffset + index * 32;
    if (top < host.scrollTop) host.scrollTop = top;
    else if (top + 30 > host.scrollTop + host.clientHeight) host.scrollTop = top + 30 - host.clientHeight;
  }, [virtual, rows, selectedPath, renamingPath, rootOffset, revealSelected]);
  const statusMap = useMemo(
    () =>
      new Map(
        (tree?.changed ?? []).flatMap((file): [string, string][] =>
          file.status ? [[file.path, file.status]] : [],
        ),
      ),
    [tree],
  );
  const unpushedSet = useMemo(
    () => new Set(tree?.unpushedPaths ?? []),
    [tree],
  );
  // Only the files of a commit come with the lines changed.
  const changeStats = useMemo(
    () =>
      new Map(
        (tree?.changed ?? []).flatMap((file): [string, ChangeStats][] =>
          file.additions == null
            ? []
            : [[file.path, { additions: file.additions, deletions: file.deletions ?? 0 }]],
        ),
      ),
    [tree],
  );

  return (
    <IgnoredContext.Provider value={ignoredSet}>
    <ChangeStatsContext.Provider value={changeStats}>
    <div
      className={`file-tree${rowAction ? ' file-tree--with-actions' : ''}`}
      ref={treeRef}
      onScroll={event => setScrollTop(event.currentTarget.scrollTop)}
      // Rows handle their own right-click; what reaches here is the repository row or empty space.
      onContextMenu={(event) => onItemContextMenu?.({ kind: 'folder', path: '' }, event)}
      onDragOver={(event) => {
        // Root drop target: dropping on empty area moves to the repo root.
        if (!onMove) return;
        const dragged = event.dataTransfer.getData('application/pigry-move');
        if (!dragged || !dragged.includes('/')) return;
        event.preventDefault();
      }}
      onDrop={(event) => {
        if (!onMove) return;
        const dragged = event.dataTransfer.getData('application/pigry-move');
        if (!dragged || !dragged.includes('/')) return;
        event.preventDefault();
        onMove(dragged, '');
      }}
    >
      {(repoName || branch) && !filter && (
        <div className="tree-root">
          <FileTreeIcon name="" folder />
          <span className="tree-root__name" title={(repoName ?? 'repository').toUpperCase()}>
            {(repoName ?? 'repository').toUpperCase()}
          </span>
          {branch && (
            <span className="tree-root__branch" title={branch}>
              {branch}
            </span>
          )}
        </div>
      )}
      {rows.length === 0 && !filter && (
        <div className="file-tree__empty">{emptyMessage ?? 'Empty repository'}</div>
      )}
      {rows.length === 0 && filter && (
        <div className="file-tree__empty">No files match this filter</div>
      )}
      {virtual ? (
        <div style={{ position: 'relative', height: rows.length * 32, flexShrink: 0 }}>
          {rows.slice(start, start + count).map(({ node, depth }, index) => (
            <div key={node.path} className="file-tree__virtual-row" style={{ position: 'absolute', top: (start + index) * 32, width: '100%', height: 30 }}>
              <TreeRow node={node} depth={depth} flat selectedPath={selectedPath}
                statusMap={statusMap} unpushedSet={unpushedSet} expanded={expanded}
                onToggle={onToggleFolder} onSelect={onSelect} onContextMenu={onItemContextMenu}
                renaming={node.path === renamingPath} onRenameSubmit={onRenameSubmit}
                onRenameCancel={onRenameCancel} onMove={onMove} rowAction={rowAction} />
            </div>
          ))}
        </div>
      ) :
        nodes.map((node) => (
          <TreeRow
            key={node.path}
            node={node}
            depth={0}
            selectedPath={selectedPath}
            statusMap={statusMap} unpushedSet={unpushedSet}
            expanded={expanded}
            onToggle={onToggleFolder}
            onSelect={onSelect}
            onContextMenu={onItemContextMenu}
            renaming={node.path === renamingPath}
            renamingPath={renamingPath}
            onRenameSubmit={onRenameSubmit}
            onRenameCancel={onRenameCancel}
            onMove={onMove}
            rowAction={rowAction}
          />
        ))}
    </div>
    </ChangeStatsContext.Provider>
    </IgnoredContext.Provider>
  );
}
