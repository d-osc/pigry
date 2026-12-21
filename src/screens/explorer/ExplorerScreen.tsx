import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FilePlus2,
  FoldVertical,
  FolderPlus,
  RefreshCw,
  ReplaceAll,
  Settings,
  SplitSquareHorizontal,
  X,
} from 'lucide-react';
import { useRepository } from '../../hooks/useRepository';
import { useIgnoredDirectoryEntries } from '../../hooks/useIgnoredDirectoryEntries';
import { ResizeHandle } from '../../app/ResizeHandle';
import { AppIcon } from '../../app/tabs/AppIcon';
import {
  getFileTree,
  worktreeAbsolutePath,
  readWorktreeFile,
  writeWorktreeFile,
  deleteWorktreeFile,
  renameWorktreeFile,
  deleteWorktreeFolder,
  renameWorktreeFolder,
  copyWorktreePath,
  revealWorktreePath,
  searchCode,
} from '../../lib/tauriClient';
import { absolutePath, allPaths, baseName, folderWorkspace, isFolderPath, joinPath, parentDir, uniquePastePath } from '../../lib/fileClipboard';
import { isMac } from '../../lib/platform';
import { appForFile } from '../../lib/fileApps';
import { openInApp } from '../../lib/openInApp';
import { useDisabledMenus } from '../../hooks/useExtensions';
import { appById } from '../../app/tabs/applications';
import { CanvasContextMenu, type CanvasMenuEntry } from '../../app/CanvasContextMenu';
import type { CodeSearchHit, FileTree as FileTreeData } from '../../types/repository';
import {
  buildSearchRegex,
  passesPathFilters,
  replaceAllInContent,
  scanWorktreeCode,
  type CodeSearchOptions,
} from '../../lib/codeSearch';
import { FileTree } from './FileTree';
import { EditorPane } from './EditorPane';
import {
  dropOnZone,
  dropTab,
  dropZone,
  MAX_EDITOR_GROUPS,
  sameTabDrop,
  stripDropAt,
  type EditorGroup,
  type TabDrag,
  type TabDrop,
} from './editorGroups';
import type { EditorPrompt } from './AiAgentPanel';
import type { PtyExitEvent } from '../../lib/tauriClient';
import { TerminalPanel, type TerminalPanelHandle } from '../../app/TerminalPanel';
import { projectStartupCommand } from '../../lib/projectStartup';
import type { EditorStatusInfo } from '../../app/StatusBar';
import './ExplorerScreen.css';

/** The modifier key as it is written on this platform's shortcuts. */
const MOD = isMac ? '⌘' : 'Ctrl';

/** What the Editor hands to the AI chat: the live selection, file history
 * selection, editor AI prompts and the workspace startup runner. */
export interface EditorChatContext {
  selection: { path: string; text: string; startLine: number; endLine: number } | null;
  historySelection: { path: string; oid: string } | null;
  editorPrompt?: EditorPrompt | null;
  onEditorPromptSent?: (id: number) => void;
  onStartProject?: () => Promise<{ command: string; exit: Promise<PtyExitEvent> }>;
}
interface ExplorerScreenProps {
  /** Path requested by the palette (⌘P) — opens it when it changes. */
  openPath?: string | null;
  /** Opens the commit graph focused on the given commit. */
  onJumpToCommit: (oid: string) => void;
  /** Integrated terminal panel visibility (rendered in the editor column). */
  terminalOpen?: boolean;
  onToggleTerminal?: () => void;
  /** Reports the focused editor's live info for the merged status bar. */
  onEditorStatus?: (status: EditorStatusInfo | null) => void;
  onUnsavedFilesChange?: (unsaved: boolean) => void;
  /** The tab is the visible one. Only then do window shortcuts (⌘F, ⌘S,
   * "open file") reach this editor — a background tab ignores them. */
  active?: boolean;
  onChatContextChange?: (context: EditorChatContext) => void;
  /** Opens the shell's AI chat dock when an editor AI action triggers. */
  onOpenAiChat?: () => void;
  /** Reports how many open files have unsaved edits (0 when none). */
  onUnsavedChange?: (count: number) => void;
  /** Reports this editor tab's currently active file path. */
  onActiveFileChange?: (path: string | null) => void;
  /** Called once the editor is mounted — queued file requests are released then. */
  onReady?: () => void;
  /** "Open in New Tab" on a folder: a new tab whose page starts with that folder — given here by
   * its place on disk — as the repository its applications open in. */
  onOpenFolderInNewTab?: (folder: string) => void;
  /** Github for this editor tab's repository, from its mark at the end of the file tabs. */
  onOpenGithub?: () => void;
}

function languageTag(path: string): string {
  const lower = path.toLowerCase();
  const ext = lower.slice(lower.lastIndexOf('.') + 1);
  switch (ext) {
    case 'tsx': return 'TSX';
    case 'ts': return 'TS';
    case 'js': return 'JS';
    case 'jsx': return 'JSX';
    case 'json': return 'JSON';
    case 'css': return 'CSS';
    case 'rs': return 'RS';
    case 'md': return 'MD';
    default: return ext.toUpperCase().slice(0, 4) || 'FILE';
  }
}

export function ExplorerScreen({
  openPath,
  onJumpToCommit,
  terminalOpen,
  onToggleTerminal,
  onEditorStatus,
  onUnsavedFilesChange,
  active = true,
  onChatContextChange,
  onOpenAiChat,
  onUnsavedChange,
  onActiveFileChange,
  onReady,
  onOpenFolderInNewTab,
  onOpenGithub,
}: ExplorerScreenProps) {
  const terminalRef = useRef<TerminalPanelHandle>(null);
  const { repository, state, stage, unstage, discard, notify } = useRepository();
  const disabledMenus = useDisabledMenus();
  const [treeError, setTreeError] = useState<string | null>(null);
  const [treeAttempt, setTreeAttempt] = useState(0);
  const [tree, setTree] = useState<FileTreeData | null>(null);
  const lastOpenPath = useRef(openPath);
  // VS Code-style editor groups — each group owns a tab strip; splitting
  // copies the focused editor into a new group beside it (up to MAX_EDITOR_GROUPS).
  const [groups, setGroups] = useState<EditorGroup[]>(
    openPath ? [{ tabs: [openPath], active: openPath }] : [{ tabs: [], active: null }],
  );
  const [activeGroup, setActiveGroup] = useState(0);
  // Split ratios as flex-grow units (1 = equal share), one per group.
  const [groupWidths, setGroupWidths] = useState<number[]>([1]);
  const [filter, setFilter] = useState('');
  const [codeHits, setCodeHits] = useState<CodeSearchHit[] | null>(null);
  // VS Code Search view options (Aa / ab / .* / AB / include / exclude / gear).
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchWholeWord, setSearchWholeWord] = useState(false);
  const [searchRegex, setSearchRegex] = useState(false);
  const [searchPreserveCase, setSearchPreserveCase] = useState(false);
  const [searchInclude, setSearchInclude] = useState('');
  const [searchExclude, setSearchExclude] = useState('');
  const [searchUseIgnore, setSearchUseIgnore] = useState(true);
  const [searchExpanded, setSearchExpanded] = useState(false);
  const [replaceText, setReplaceText] = useState('');
  const [codeSearchError, setCodeSearchError] = useState<string | null>(null);
  const [revealTarget, setRevealTarget] = useState<{ path: string; line: number; column: number } | null>(null);
  const [dirtyTabs, setDirtyTabs] = useState<Set<string>>(new Set());
  const hasUnsavedFiles = dirtyTabs.size > 0;
  useEffect(() => {
    onUnsavedFilesChange?.(hasUnsavedFiles);
    return () => onUnsavedFilesChange?.(false);
  }, [hasUnsavedFiles, onUnsavedFilesChange]);
  const filterInputRef = useRef<HTMLInputElement | null>(null);
  // Right-click context menu over the file tree.
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    target: { kind: 'file' | 'folder'; path: string };
    /** Built when the menu opens, so it reflects the clipboard and the file's state at that moment. */
    entries: CanvasMenuEntry[];
  } | null>(null);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  /** A file just created from the menu: it opens in the editor once its name is settled. */
  const openAfterRename = useRef<string | null>(null);
  // Cut / copy in the file tree, waiting for a paste.
  const [clipboard, setClipboard] = useState<{ mode: 'cut' | 'copy'; path: string } | null>(null);
  // Draggable column widths (px).
  const [treeWidth, setTreeWidth] = useState(288);
  const treeRef = useRef<HTMLElement | null>(null);
  // FILES panel folds away — default open, remembered across restarts.
  const [filesOpen, setFilesOpen] = useState(() => {
    try {
      return localStorage.getItem('pigry:files-open') !== '0';
    } catch {
      return true;
    }
  });
  // Live editor selection — surfaced in the AI agent panel (VS Code style).
  const [editorSelection, setEditorSelection] = useState<{
    path: string;
    text: string;
    startLine: number;
    endLine: number;
  } | null>(null);
  // Prompt from an editor AI action (Explain, Generate tests) on its way to the AI Agent panel.
  const [editorPrompt, setEditorPrompt] = useState<EditorPrompt | null>(null);
  const handleAskAgent = useCallback(
    (text: string, selection: EditorPrompt['selection']) => {
      onOpenAiChat?.();
      setEditorPrompt((previous) => ({ id: (previous?.id ?? 0) + 1, text, selection }));
    },
    [onOpenAiChat],
  );
  const handleEditorPromptSent = useCallback((id: number) => {
    setEditorPrompt((current) => (current?.id === id ? null : current));
  }, []);
  const handleStartProject = useCallback(async () => {
    const manifest = await readWorktreeFile('package.json');
    if (manifest.binary || manifest.tooLarge) throw new Error('Cannot read package.json.');
    const command = projectStartupCommand(manifest.content);
    const terminal = terminalRef.current;
    if (!terminal) throw new Error('The workspace terminal is unavailable.');
    window.dispatchEvent(new Event('pigry:show-terminal'));
    const { exit } = await terminal.runCommand(command);
    return { command, exit };
  }, []);
  // History commit picked in the file-history panel — chat attaches it too.
  const [historySelection, setHistorySelection] = useState<{
    path: string;
    oid: string;
  } | null>(null);
  // Folder expansion is controlled here so the header's fold button can
  // collapse everything without effects inside the tree component.
  const [treeOverrides, setTreeOverrides] = useState<{
    added: Set<string>;
    removed: Set<string>;
  } | null>(null);

  // The AI chat is the shell's side panel: it receives the editor's context
  // and the number of unsaved files (the shell asks before closing the tab).
  // The callbacks live in refs so that only real changes trigger a report.
  const activeRef = useRef(active);
  const onChatContextChangeRef = useRef(onChatContextChange);
  const onUnsavedChangeRef = useRef(onUnsavedChange);
  const onActiveFileChangeRef = useRef(onActiveFileChange);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    activeRef.current = active;
    onChatContextChangeRef.current = onChatContextChange;
    onUnsavedChangeRef.current = onUnsavedChange;
    onActiveFileChangeRef.current = onActiveFileChange;
    onReadyRef.current = onReady;
  });

  useEffect(() => {
    onReadyRef.current?.();
  }, []);

  useEffect(() => {
    onChatContextChangeRef.current?.({
      selection: editorSelection,
      historySelection,
      editorPrompt,
      onEditorPromptSent: handleEditorPromptSent,
      onStartProject: handleStartProject,
    });
  }, [editorSelection, historySelection, editorPrompt, handleEditorPromptSent, handleStartProject]);

  useEffect(() => {
    onUnsavedChangeRef.current?.(dirtyTabs.size);
  }, [dirtyTabs.size]);

  const defaultExpanded = useMemo(() => {
    const roots = new Set<string>();
    for (const entry of tree?.entries ?? []) {
      const segment = entry.split('/')[0];
      if (entry.includes('/')) roots.add(segment);
    }
    return roots;
  }, [tree]);

  const expandedFolders = useMemo(() => {
    const set = new Set(defaultExpanded);
    const q = filter.trim().toLowerCase();
    if (q) {
      // While filtering, expand every folder on a matching path.
      for (const entry of tree?.entries ?? []) {
        if (!entry.toLowerCase().includes(q)) continue;
        const parts = entry.split('/');
        let prefix = '';
        for (const part of parts.slice(0, -1)) {
          prefix = prefix ? `${prefix}/${part}` : part;
          set.add(prefix);
        }
      }
    } else if (treeOverrides) {
      treeOverrides.added.forEach((path) => set.add(path));
      treeOverrides.removed.forEach((path) => set.delete(path));
    }
    return set;
  }, [defaultExpanded, treeOverrides, filter, tree]);
  const { ignored, errors: ignoredDirectoryErrors } = useIgnoredDirectoryEntries(tree, expandedFolders);
  const explorerTree = useMemo(() => tree ? { ...tree, ignored } : null, [tree, ignored]);
  const treeEntries = useMemo(() => [...(tree?.entries ?? []), ...ignored], [tree, ignored]);

  const handleToggleFolder = useCallback(
    (path: string) => {
      setTreeOverrides((previous) => {
        const added = new Set(previous?.added ?? []);
        const removed = new Set(previous?.removed ?? []);
        const isOpen = expandedFolders.has(path);
        if (isOpen) {
          added.delete(path);
          removed.add(path);
        } else {
          added.add(path);
          removed.delete(path);
        }
        return { added, removed };
      });
    },
    [expandedFolders],
  );

  const handleCollapseAll = useCallback(() => {
    const removed = new Set(expandedFolders);
    for (const entry of tree?.entries ?? []) {
      const parts = entry.split('/');
      let prefix = '';
      for (const part of parts.slice(0, -1)) {
        prefix = prefix ? `${prefix}/${part}` : part;
        removed.add(prefix);
      }
    }
    setTreeOverrides({ added: new Set(), removed });
  }, [tree, expandedFolders]);

  /** Opens every folder above `path` so the row is visible. */
  const revealInTree = useCallback((path: string) => {
    const folders: string[] = [];
    let prefix = '';
    for (const part of path.split('/').slice(0, -1)) {
      prefix = prefix ? `${prefix}/${part}` : part;
      folders.push(prefix);
    }
    setTreeOverrides((previous) => {
      const added = new Set(previous?.added ?? []);
      const removed = new Set(previous?.removed ?? []);
      for (const folder of folders) {
        added.add(folder);
        removed.delete(folder);
      }
      return { added, removed };
    });
  }, []);

  // Load the tree; reload when the working-copy summary changes so status
  // dots stay fresh after commits, saves and staging.
  const changeFingerprint = useMemo(
    () => `${repository?.currentBranch ?? ''}:${repository?.headOid ?? ''}:${repository?.files.map((file) => file.path).join('|') ?? ''}`,
    [repository],
  );

  useEffect(() => {
    let cancelled = false;
    getFileTree()
      .then((result) => {
        if (!cancelled) { setTreeError(null); setTree(result); }
      })
      .catch((error: unknown) => {
        if (!cancelled) { setTreeError(error instanceof Error ? error.message : String(error)); setTree(null); }
      });
    return () => {
      cancelled = true;
    };
  }, [changeFingerprint, treeAttempt]);

  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTreeAttempt(value => value + 1), 200);
    };
    window.addEventListener('pigry:project-files-changed', refresh);
    return () => {
      window.removeEventListener('pigry:project-files-changed', refresh);
      window.clearTimeout(timer);
    };
  }, []);

  // The first file is auto-opened as an implicit tab, but once the user closes
  // every tab the Explorer stays empty until a file is picked again.
  const [closedAll, setClosedAll] = useState(false);

  const safeActiveGroup = Math.min(activeGroup, groups.length - 1);
  // Union of every explicit tab across groups (order of first appearance).
  const unionTabs = useMemo(() => {
    const seen: string[] = [];
    for (const group of groups) {
      for (const tab of group.tabs) {
        if (!seen.includes(tab)) seen.push(tab);
      }
    }
    return seen;
  }, [groups]);
  // Implicit auto-opened first file — shown until the first real tab opens. A file of the
  // repository's own, not one the applications keep under .pigry, which sort before most.
  const implicitTab =
    !closedAll && unionTabs.length === 0 && tree?.entries.length
      ? (tree.entries.find((entry) => !entry.startsWith('.pigry/')) ?? null)
      : null;

  // Active file = the focused group's selection when still open, else its last tab.
  const focusedGroup = groups[safeActiveGroup];
  const focusedTabs =
    focusedGroup.tabs.length > 0 ? focusedGroup.tabs : implicitTab ? [implicitTab] : [];
  const activePath = focusedTabs.includes(focusedGroup.active ?? '')
    ? focusedGroup.active
    : (focusedTabs[focusedTabs.length - 1] ?? null);

  // Focused editor reports its live info for the merged status bar. Only the
  // focused group forwards — switching focus re-runs the new pane's report
  // effect (its callback prop flips from undefined to a handler).
  const handleEditorStatus = useCallback(
    (status: EditorStatusInfo | null) => onEditorStatus?.(status),
    [onEditorStatus],
  );
  useEffect(() => {
    if (!activePath) onEditorStatus?.(null);
  }, [activePath, onEditorStatus]);

  /** The file in a tab of the group in front, as any file opens in the editor. */
  const selectInEditor = useCallback(
    (path: string) => {
      setClosedAll(false);
      setActiveGroup(safeActiveGroup);
      setGroups((gs) =>
        gs.map((group, index) => {
          if (index !== safeActiveGroup) return group;
          if (group.tabs.includes(path)) return { ...group, active: path };
          // The auto-opened first file is implicit — keep it when a second opens.
          if (group.tabs.length === 0 && implicitTab && implicitTab !== path) {
            return { tabs: [implicitTab, path], active: path };
          }
          return { tabs: [...group.tabs, path], active: path };
        }),
      );
    },
    [safeActiveGroup, implicitTab],
  );

  // A file an application is made for opens there — PDF, Excel, Word, PowerPoint — unless that
  // application is switched off; one it cannot take opens in the editor as before.
  const handleSelectFile = useCallback(
    (path: string) => {
      const app = appForFile(path);
      if (!app || disabledMenus.has(app)) {
        selectInEditor(path);
        return;
      }
      void openInApp(path).then(
        (warnings) => {
          if (warnings.length) notify(`Imported with a few limits: ${warnings.join('; ')}.`);
        },
        (failure: unknown) => {
          const reason = failure instanceof Error ? failure.message : String(failure);
          const name = path.slice(path.lastIndexOf('/') + 1);
          notify(`Could not open ${name} in ${appById(app).label}: ${reason}`, 'error');
          selectInEditor(path);
        },
      );
    },
    [selectInEditor, disabledMenus, notify],
  );

  useEffect(() => {
    if (lastOpenPath.current === openPath) return;
    lastOpenPath.current = openPath;
    // Opening the requested file in the editor syncs this screen with the route's openPath prop.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (openPath) handleSelectFile(openPath);
  }, [openPath, handleSelectFile]);

  const handleCloseTab = useCallback(
    (path: string) => {
      const explicit = groups.some((group) => group.tabs.includes(path));
      if (!explicit) {
        // Closing the implicit auto-opened file clears the editor.
        setClosedAll(true);
        setDirtyTabs((dirty) => {
          const next = new Set(dirty);
          next.delete(path);
          return next;
        });
        return;
      }
      setGroups((gs) => {
        let next = gs.map((group) => {
          if (!group.tabs.includes(path)) return group;
          const tabs = group.tabs.filter((tab) => tab !== path);
          return {
            tabs,
            active: group.active === path ? (tabs[tabs.length - 1] ?? null) : group.active,
          };
        });
        // A group left without tabs folds away (unless it is the only one).
        if (next.length > 1) next = next.filter((group) => group.tabs.length > 0);
        return next;
      });
      if (groups.length === 1 && focusedTabs.length <= 1) setClosedAll(true);
      setDirtyTabs((dirty) => {
        const next = new Set(dirty);
        next.delete(path);
        return next;
      });
    },
    [groups, focusedTabs.length],
  );

  // Split the focused editor into a new group beside it (VS Code style —
  // the active editor is copied, not moved).
  const handleSplitEditor = useCallback(() => {
    setGroups((gs) => {
      if (gs.length >= MAX_EDITOR_GROUPS) return gs;
      const index = Math.min(activeGroup, gs.length - 1);
      const source = gs[index];
      const seed = source.active ?? source.tabs[source.tabs.length - 1] ?? null;
      const next = [...gs];
      next.splice(index + 1, 0, { tabs: seed ? [seed] : [], active: seed });
      return next;
    });
    setActiveGroup((current) => Math.min(current + 1, MAX_EDITOR_GROUPS - 1));
    setGroupWidths((ws) => {
      const next = [...ws];
      while (next.length < groups.length + 1) next.push(1);
      return next;
    });
  }, [activeGroup, groups.length]);

  const handleCloseGroup = useCallback((index: number) => {
    setGroups((gs) => (gs.length > 1 ? gs.filter((_, i) => i !== index) : gs));
    setActiveGroup((current) => Math.max(0, current >= index ? current - 1 : current));
    setGroupWidths((ws) => {
      const next = [...ws];
      next.splice(index, 1);
      return next.length > 0 ? next : [1];
    });
  }, []);

  // Dragging a file tab, VS Code's way: along a strip it takes a place among the tabs, on
  // the side of an editor it opens in a group of its own, on the middle of an editor it
  // joins that group. A drop cannot read what is being dragged, so the drag and where the
  // pointer last was stay in refs; the same file may be open in several groups, which is
  // why the drag names the group the tab comes from.
  const tabDragRef = useRef<TabDrag | null>(null);
  const tabDropRef = useRef<TabDrop | null>(null);
  const [tabDrag, setTabDrag] = useState<(TabDrag & { lifted: boolean }) | null>(null);
  const [tabDrop, setTabDrop] = useState<TabDrop | null>(null);

  const showTabDrop = useCallback((drop: TabDrop | null) => {
    tabDropRef.current = drop;
    setTabDrop((current) => (sameTabDrop(current, drop) ? current : drop));
  }, []);

  const beginTabDrag = useCallback((event: DragEvent<HTMLButtonElement>, drag: TabDrag) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/pigry-tab', drag.path);
    event.dataTransfer.setData('text/pigry-tab-group', String(drag.from));
    tabDragRef.current = drag;
    setTabDrag({ ...drag, lifted: false });
  }, []);

  // Once the drag is under way the browser holds its picture of the tab, which now steps
  // out of its strip so that the others close its gap.
  const liftTabDrag = useCallback(() => {
    setTabDrag((current) => (current?.lifted || !current ? current : { ...current, lifted: true }));
  }, []);

  // Offers `drop` under the pointer: the drop is allowed only where it would change something.
  const offerTabDrop = useCallback(
    (event: DragEvent<HTMLElement>, drag: TabDrag, drop: TabDrop | null) => {
      liftTabDrag();
      if (!drop || dropTab(groups, groupWidths, drag, drop) === null) {
        showTabDrop(null);
        return;
      }
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      showTabDrop(drop);
    },
    [groupWidths, groups, liftTabDrag, showTabDrop],
  );

  // Both on dragenter and dragover: an element that lets a dragenter pass unanswered is
  // sent no dragover while the pointer stays over it.
  const handleDragOnStrip = useCallback(
    (event: DragEvent<HTMLElement>, index: number) => {
      const drag = tabDragRef.current;
      if (!drag) return;
      // The middles of the strip's other tabs.
      const middles = [...event.currentTarget.querySelectorAll<HTMLElement>('.explorer-tab')]
        .filter((tab) => tab.dataset.path !== drag.path)
        .map((tab) => {
          const rect = tab.getBoundingClientRect();
          return (rect.left + rect.right) / 2;
        });
      offerTabDrop(event, drag, { kind: 'strip', group: index, at: stripDropAt(middles, event.clientX) });
    },
    [offerTabDrop],
  );

  const handleDragOnEditor = useCallback(
    (event: DragEvent<HTMLElement>, index: number) => {
      const drag = tabDragRef.current;
      if (!drag) return;
      const rect = event.currentTarget.getBoundingClientRect();
      offerTabDrop(event, drag, dropOnZone(groups, drag, index, dropZone((event.clientX - rect.left) / rect.width)));
    },
    [groups, offerTabDrop],
  );

  // Chromium enters the next element before it leaves the last one, so a drag that moves
  // on to another strip or editor is left to that one to say what it offers. Anywhere
  // else, nothing is offered any more.
  const handleDragLeave = useCallback(
    (event: DragEvent<HTMLElement>) => {
      const next = event.relatedTarget;
      if (next instanceof Element && next.closest('.explorer-tabs, .explorer-screen__drop')) return;
      showTabDrop(null);
    },
    [showTabDrop],
  );

  // Wherever the drag ends, dropped or not.
  const endTabDrag = useCallback(() => {
    tabDragRef.current = null;
    setTabDrag(null);
    showTabDrop(null);
  }, [showTabDrop]);

  const handleTabDrop = useCallback(
    (event: DragEvent<HTMLElement>, index: number) => {
      const drag = tabDragRef.current;
      const drop = tabDropRef.current;
      if (!drag || drop?.group !== index) return;
      event.preventDefault();
      const next = dropTab(groups, groupWidths, drag, drop);
      endTabDrag();
      if (!next) return;
      setGroups(next.groups);
      setActiveGroup(next.active);
      setGroupWidths(next.widths);
    },
    [endTabDrag, groups, groupWidths],
  );

  // Dragging a divider shifts flex-grow units between the two neighbors.
  const groupsRowRef = useRef<HTMLDivElement | null>(null);
  const shiftGroupWidths = useCallback(
    (leftIndex: number, rightIndex: number, dx: number) => {
      setGroupWidths((ws) => {
        const widths = groups.map((_, i) => ws[i] ?? 1);
        const total = widths.reduce((sum, grow) => sum + grow, 0);
        const rowWidth = groupsRowRef.current?.clientWidth ?? 0;
        if (rowWidth <= 0) return ws;
        const delta = (dx / rowWidth) * total;
        const next = [...widths];
        next[leftIndex] = Math.max(0.12, next[leftIndex] + delta);
        next[rightIndex] = Math.max(0.12, next[rightIndex] - delta);
        return next;
      });
    },
    [groups],
  );

  // Ctrl+\ splits the focused editor right (VS Code default binding).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!activeRef.current) return;
      if ((event.ctrlKey || event.metaKey) && event.key === '\\') {
        event.preventDefault();
        handleSplitEditor();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSplitEditor]);

  const handleBufferChange = useCallback(
    (buffer: { content: string; language: string; dirty: boolean } | null, path: string) => {
      setDirtyTabs((dirty) => {
        const next = new Set(dirty);
        if (buffer?.dirty) next.add(path);
        else next.delete(path);
        return next;
      });
    },
    [],
  );

  // VS Code-style: query of 2+ chars also searches file contents. With any
  // option active (case/word/regex/include/exclude/gear) the scan runs in the
  // worktree client-side; the plain literal query keeps the fast backend path.
  useEffect(() => {
    const q = filter.trim();
    const options: CodeSearchOptions = {
      caseSensitive: searchCaseSensitive,
      wholeWord: searchWholeWord,
      regex: searchRegex,
      include: searchInclude,
      exclude: searchExclude,
      useDefaultIgnores: searchUseIgnore,
    };
    const advanced =
      searchCaseSensitive ||
      searchWholeWord ||
      searchRegex ||
      searchInclude.trim() !== '' ||
      searchExclude.trim() !== '' ||
      !searchUseIgnore;
    let cancelled = false;
    const timer = window.setTimeout(
      () => {
        if (q.length < 2) {
          setCodeHits(null);
          setCodeSearchError(null);
          return;
        }
        const re = buildSearchRegex(q, options);
        if (re === null && searchRegex) {
          setCodeSearchError('Invalid regular expression');
          setCodeHits([]);
          return;
        }
        setCodeSearchError(null);
        if (advanced) {
          const readFile = (path: string) =>
            readWorktreeFile(path).then((file) =>
              file.binary || file.tooLarge ? '' : file.content,
            );
          scanWorktreeCode(tree?.entries ?? [], readFile, q, options)
            .then((hits) => {
              if (!cancelled) setCodeHits(hits);
            })
            .catch(() => {
              if (!cancelled) setCodeHits([]);
            });
          return;
        }
        searchCode(q)
          .then((hits) => {
            if (!cancelled) setCodeHits(hits.filter((hit) => passesPathFilters(hit.path, options)));
          })
          .catch(() => {
            // Search failed — keep the tree visible instead of an empty list.
            if (!cancelled) setCodeHits(null);
          });
      },
      q.length < 2 ? 0 : 250,
    );
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [filter, tree, searchCaseSensitive, searchWholeWord, searchRegex, searchInclude, searchExclude, searchUseIgnore]);

  // Replace All: apply the matcher to every file that had hits and write back.
  const handleReplaceAll = useCallback(async () => {
    const q = filter.trim();
    if (!q || !codeHits?.length) return;
    const options: CodeSearchOptions = {
      caseSensitive: searchCaseSensitive,
      wholeWord: searchWholeWord,
      regex: searchRegex,
      include: searchInclude,
      exclude: searchExclude,
      useDefaultIgnores: searchUseIgnore,
    };
    const re = buildSearchRegex(q, options);
    if (!re) {
      notify('Invalid regular expression', 'error');
      return;
    }
    const paths = [...new Set(codeHits.map((hit) => hit.path))];
    let filesChanged = 0;
    let total = 0;
    try {
      for (const path of paths) {
        const file = await readWorktreeFile(path);
        if (file.binary || file.tooLarge) continue;
        const result = replaceAllInContent(file.content, re, replaceText, {
          preserveCase: searchPreserveCase,
          isRegex: searchRegex,
        });
        if (result.count > 0) {
          await writeWorktreeFile(path, result.content);
          filesChanged += 1;
          total += result.count;
        }
      }
    } catch {
      notify('Replace failed — some files could not be written', 'error');
      return;
    }
    if (total > 0) {
      getFileTree()
        .then(setTree)
        .catch(() => {});
      notify(
        `Replaced ${total} occurrence${total === 1 ? '' : 's'} in ${filesChanged} file${filesChanged === 1 ? '' : 's'}`,
        'success',
      );
    } else {
      notify('Nothing to replace', 'error');
    }
  }, [filter, codeHits, replaceText, searchCaseSensitive, searchWholeWord, searchRegex, searchPreserveCase, searchInclude, searchExclude, searchUseIgnore, notify]);

  const groupedHits = useMemo(() => {
    if (!codeHits) return [];
    const map = new Map<string, CodeSearchHit[]>();
    for (const hit of codeHits) {
      const list = map.get(hit.path) ?? [];
      list.push(hit);
      map.set(hit.path, list);
    }
    return [...map.entries()];
  }, [codeHits]);

  const openSearchHit = useCallback((hit: CodeSearchHit) => {
    setRevealTarget({ path: hit.path, line: hit.line, column: hit.column });
    handleSelectFile(hit.path);
  }, [handleSelectFile]);

  // Explorer search box can be focused from the Quick Open palette
  // ("Search for Text") — the shell switches to this tab first.
  useEffect(() => {
    const onFocusSearch = (event: Event) => {
      if (!activeRef.current) return;
      const detail = (event as CustomEvent<{ query?: string | null }>).detail;
      if (detail?.query != null) setFilter(String(detail.query));
      filterInputRef.current?.focus();
    };
    window.addEventListener('pigry:focus-file-search', onFocusSearch);
    return () => window.removeEventListener('pigry:focus-file-search', onFocusSearch);
  }, []);

  // Open a file (optionally at a line) from anywhere — AI panel tool chips.
  // The shell switches to this tab first, then dispatches after the mount.
  useEffect(() => {
    const onOpenFile = (event: Event) => {
      if (!activeRef.current) return;
      const detail = (event as CustomEvent<{ path?: string; line?: number }>).detail;
      if (!detail?.path) return;
      handleSelectFile(detail.path);
      if (detail.line) {
        setRevealTarget({ path: detail.path, line: detail.line, column: 1 });
      }
    };
    window.addEventListener('pigry:open-file', onOpenFile);
    return () => window.removeEventListener('pigry:open-file', onOpenFile);
  }, [handleSelectFile]);

  // Ctrl+B folds the file tree (the side bar of this application).
  useEffect(() => {
    const onToggle = () => {
      if (activeRef.current) setFilesOpen((open) => !open);
    };
    window.addEventListener('pigry:toggle-sidebar', onToggle);
    return () => window.removeEventListener('pigry:toggle-sidebar', onToggle);
  }, []);

  // Go-to-line from the Quick Open palette (':' prefix).
  useEffect(() => {
    const onGotoLine = (event: Event) => {
      if (!activeRef.current) return;
      const detail = (event as CustomEvent<{ line?: number; column?: number }>).detail;
      if (!detail?.line || !activePath) return;
      setRevealTarget({
        path: activePath,
        line: detail.line,
        column: detail.column ?? 1,
      });
    };
    window.addEventListener('pigry:goto-line', onGotoLine);
    return () => window.removeEventListener('pigry:goto-line', onGotoLine);
  }, [activePath]);

  // Tell the shell and Quick Open palette which file this editor tab shows ('@' symbols).
  useEffect(() => {
    onActiveFileChangeRef.current?.(activePath);
    if (active) {
      window.dispatchEvent(new CustomEvent('pigry:active-editor', { detail: { path: activePath } }));
    }
  }, [active, activePath]);

  // ⌘F / Ctrl+F focuses the file filter (matches the kbd hint).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!activeRef.current) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        filterInputRef.current?.focus();
        filterInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // New file / new folder — created inside the active file's folder (or the
  // repository root), then the tree reloads and the file opens in a tab.
  const handleCreateFile = useCallback(
    async (asFolder: boolean, targetDir?: string) => {
      const baseDir =
        targetDir ??
        (activePath?.includes('/') ? activePath.slice(0, activePath.lastIndexOf('/')) : '');
      let candidate = asFolder ? `${baseDir ? `${baseDir}/` : ''}new-folder/.gitkeep` : `${baseDir ? `${baseDir}/` : ''}untitled.txt`;
      let counter = 1;
      const taken = new Set(tree?.entries ?? []);
      while (taken.has(candidate)) {
        counter += 1;
        candidate = asFolder
          ? `${baseDir ? `${baseDir}/` : ''}new-folder-${counter}/.gitkeep`
          : `${baseDir ? `${baseDir}/` : ''}untitled-${counter}.txt`;
      }
      try {
        await writeWorktreeFile(candidate, '');
        const next = await getFileTree();
        setTree(next);
        revealInTree(candidate);
        if (asFolder) {
          // The folder row is what gets named; .gitkeep only makes it exist.
          setRenamingPath(candidate.slice(0, candidate.lastIndexOf('/')));
        } else {
          // Name it first (opening the editor would take the focus away from the name box), then open it.
          openAfterRename.current = candidate;
          setRenamingPath(candidate);
        }
      } catch {
        // The write failed (read-only demo, locked file) — nothing to open.
      }
    },
    [activePath, tree, revealInTree],
  );

  const handleMove = useCallback(
    async (sourcePath: string, targetFolder: string) => {
      if (!sourcePath || sourcePath === targetFolder || targetFolder.startsWith(`${sourcePath}/`)) {
        return;
      }
      const base = sourcePath.split('/').pop() ?? sourcePath;
      const newPath = targetFolder ? `${targetFolder}/${base}` : base;
      if (newPath === sourcePath) return;
      // A file is listed under its own name, so only entries below the path make it a folder.
      const isFolder = isFolderPath(treeEntries, sourcePath);
      try {
        if (isFolder) {
          await renameWorktreeFolder(sourcePath, newPath);
        } else {
          await renameWorktreeFile(sourcePath, newPath);
        }
        setTree(await getFileTree());
        const remap = (tab: string) => {
          if (tab === sourcePath) return newPath;
          if (isFolder && tab.startsWith(`${sourcePath}/`)) {
            return `${newPath}/${tab.slice(sourcePath.length + 1)}`;
          }
          return tab;
        };
        setGroups((gs) =>
          gs.map((group) => ({
            tabs: group.tabs.map(remap),
            active: group.active ? remap(group.active) : group.active,
          })),
        );
        notify(`Moved to ${newPath}`, 'success');
      } catch (error) {
        notify(error instanceof Error ? error.message : String(error), 'error');
      }
    },
    [treeEntries, notify],
  );

  // Remember the FILES panel fold state.
  useEffect(() => {
    try {
      localStorage.setItem('pigry:files-open', filesOpen ? '1' : '0');
    } catch {
      // storage unavailable — session-only
    }
  }, [filesOpen]);

  // VS Code reveal: keep the active file's parents expanded so its row
  // stays visible in the tree.
  useEffect(() => {
    if (!activePath) return;
    const t = window.setTimeout(() => {
      setTreeOverrides((previous) => {
        const added = new Set(previous?.added ?? []);
        const parts = activePath.split('/');
        let prefix = '';
        for (const part of parts.slice(0, -1)) {
          prefix = prefix ? `${prefix}/${part}` : part;
          added.add(prefix);
        }
        return { added, removed: previous?.removed ?? new Set() };
      });
    }, 0);
    return () => window.clearTimeout(t);
  }, [activePath]);

  const handleRename = useCallback(
    async (oldPath: string, newName: string, kind: 'file' | 'folder') => {
      setRenamingPath(null);
      const oldName = oldPath.split('/').pop() ?? oldPath;
      if (!newName || newName === oldName) return;
      const dir = oldPath.includes('/') ? oldPath.slice(0, oldPath.lastIndexOf('/')) : '';
      const newPath = `${dir ? `${dir}/` : ''}${newName}`;
      try {
        if (kind === 'folder') {
          await renameWorktreeFolder(oldPath, newPath);
        } else {
          await renameWorktreeFile(oldPath, newPath);
        }
        setTree(await getFileTree());
        // Move open tabs / dirty markers under the renamed path.
        const remap = (tab: string) => {
          if (tab === oldPath) return newPath;
          if (kind === 'folder' && tab.startsWith(`${oldPath}/`)) {
            return `${newPath}/${tab.slice(oldPath.length + 1)}`;
          }
          return tab;
        };
        setGroups((gs) =>
          gs.map((group) => ({
            tabs: group.tabs.map(remap),
            active: group.active ? remap(group.active) : group.active,
          })),
        );
        setDirtyTabs((dirty) => {
          const next = new Set<string>();
          dirty.forEach((tab) => next.add(remap(tab)));
          return next;
        });
      } catch {
        // Rename refused (missing/occupied path) — keep the old name.
      }
    },
    [],
  );

  const handleDelete = useCallback(
    async (path: string, kind: 'file' | 'folder') => {
      try {
        if (kind === 'folder') {
          await deleteWorktreeFolder(path);
        } else {
          await deleteWorktreeFile(path);
        }
      } catch {
        return;
      }
      setTree(await getFileTree());
      const underPath = (tab: string) =>
        tab === path || (kind === 'folder' && tab.startsWith(`${path}/`));
      setGroups((gs) =>
        gs.map((group) => {
          const tabs = group.tabs.filter((tab) => !underPath(tab));
          return {
            tabs,
            active: group.active && !underPath(group.active) ? group.active : null,
          };
        }),
      );
      setDirtyTabs((dirty) => {
        if (![...dirty].some(underPath)) return dirty;
        const next = new Set(dirty);
        [...dirty].filter(underPath).forEach((tab) => next.delete(tab));
        return next;
      });
    },
    [],
  );

  // ---- VS Code-style file operations: open to the side, cut / copy / paste, reveal, terminal, find in folder ----
  const knownPaths = useMemo(() => allPaths(treeEntries), [treeEntries]);

  const copyAbsolutePath = async (path: string) => {
    try {
      const physical = path === '.pigry' || path.startsWith('.pigry/')
        ? await worktreeAbsolutePath(path)
        : absolutePath(repository?.localPath ?? '', path);
      copyText(physical, 'the path');
    } catch (error) {
      notify(String(error), 'error');
    }
  };

  const copyText = useCallback(
    (text: string, what: string) => {
      navigator.clipboard.writeText(text).then(
        () => notify(`Copied ${what}`, 'success'),
        () => notify(`Could not copy ${what}`, 'error'),
      );
    },
    [notify],
  );

  const handleOpenToSide = useCallback(
    (path: string) => {
      setClosedAll(false);
      setGroups((gs) => {
        const index = Math.min(activeGroup, gs.length - 1);
        if (gs.length >= MAX_EDITOR_GROUPS) {
          // No room for another group: use the one beside the focused group.
          const target = Math.min(index + 1, gs.length - 1);
          return gs.map((group, i) => (i !== target ? group : group.tabs.includes(path) ? { ...group, active: path } : { tabs: [...group.tabs, path], active: path }));
        }
        const next = [...gs];
        next.splice(index + 1, 0, { tabs: [path], active: path });
        return next;
      });
      setActiveGroup((current) => Math.min(current + 1, MAX_EDITOR_GROUPS - 1));
      setGroupWidths((ws) => {
        const next = [...ws];
        while (next.length < groups.length + 1) next.push(1);
        return next;
      });
    },
    [activeGroup, groups.length],
  );

  const handlePaste = useCallback(
    async (folder: string) => {
      if (!clipboard) return;
      const source = clipboard.path;
      if (!knownPaths.has(source)) {
        notify(`${baseName(source)} no longer exists`, 'error');
        setClipboard(null);
        return;
      }
      if (folder === source || folder.startsWith(`${source}/`)) {
        notify('A folder cannot be pasted into itself', 'error');
        return;
      }
      const sourceIsFolder = isFolderPath(treeEntries, source);
      try {
        if (clipboard.mode === 'cut') {
          const target = joinPath(folder, baseName(source));
          if (target === source) {
            setClipboard(null);
            return;
          }
          if (knownPaths.has(target)) {
            notify(`${baseName(source)} already exists in ${folder || 'the repository root'}`, 'error');
            return;
          }
          await handleMove(source, folder);
          setClipboard(null);
          revealInTree(target);
        } else {
          const target = uniquePastePath(source, folder, (path) => knownPaths.has(path));
          await copyWorktreePath(source, target);
          setTree(await getFileTree());
          revealInTree(target);
          if (!sourceIsFolder) handleSelectFile(target);
        }
      } catch (error) {
        notify(error instanceof Error ? error.message : String(error), 'error');
      }
    },
    [clipboard, knownPaths, treeEntries, notify, handleMove, handleSelectFile, revealInTree],
  );

  const revealInFileManager = useCallback(
    (path: string) => {
      revealWorktreePath(path).catch((error) => notify(error instanceof Error ? error.message : String(error), 'error'));
    },
    [notify],
  );

  const openTerminalAt = useCallback(
    async (folder: string) => {
      window.dispatchEvent(new Event('pigry:show-terminal'));
      try {
        await terminalRef.current?.openAt(folder);
      } catch (error) {
        notify(error instanceof Error ? error.message : String(error), 'error');
      }
    },
    [notify],
  );

  // Search view with "files to include" set to the folder, like VS Code's Find in Folder.
  const findInFolder = useCallback((folder: string) => {
    setSearchExpanded(true);
    setSearchInclude(folder ? `${folder}/**` : '');
    filterInputRef.current?.focus();
  }, []);

  /** The entries of the right-click menu, in VS Code's order and with its shortcuts; on a folder
   * also Pigry's Open in New Tab. */
  const menuEntries = (target: { kind: 'file' | 'folder'; path: string }): CanvasMenuEntry[] => {
    const { kind, path } = target;
    const isRoot = kind === 'folder' && path === '';
    const folder = kind === 'folder' ? path : parentDir(path);
    const entry = kind === 'file' && !path.startsWith('.pigry/') ? repository?.files.find((file) => file.path === path) : undefined;
    const separator: CanvasMenuEntry = { separator: true };
    const list: CanvasMenuEntry[] = [];

    if (kind === 'file') {
      list.push(
        { label: 'Open', shortcut: 'Enter', onSelect: () => handleSelectFile(path) },
        { label: 'Open to the Side', shortcut: `${MOD}+Enter`, onSelect: () => handleOpenToSide(path) },
      );
    } else {
      // A folder of a server workspace is not a folder of this machine, and `.pigry` is not on disk in the repository.
      const workspace = state?.sshWorkspace ? null : folderWorkspace(repository?.localPath ?? '', path);
      if (workspace && onOpenFolderInNewTab) {
        list.push({ label: 'Open in New Tab', onSelect: () => onOpenFolderInNewTab(workspace) });
      }
      list.push(
        { label: 'New File', onSelect: () => void handleCreateFile(false, path) },
        { label: 'New Folder', onSelect: () => void handleCreateFile(true, path) },
      );
    }
    list.push(separator, { label: isMac ? 'Reveal in Finder' : 'Reveal in File Explorer', shortcut: isMac ? '⌥⌘R' : 'Shift+Alt+R', onSelect: () => revealInFileManager(path) });
    if (kind === 'folder') {
      list.push(
        { label: 'Open in Integrated Terminal', onSelect: () => void openTerminalAt(path) },
        { label: 'Find in Folder…', shortcut: 'Shift+Alt+F', onSelect: () => findInFolder(path) },
      );
    }
    list.push(separator);
    if (!isRoot) {
      list.push(
        { label: 'Cut', shortcut: `${MOD}+X`, onSelect: () => setClipboard({ mode: 'cut', path }) },
        { label: 'Copy', shortcut: `${MOD}+C`, onSelect: () => setClipboard({ mode: 'copy', path }) },
      );
    }
    list.push({ label: 'Paste', shortcut: `${MOD}+V`, disabled: !clipboard, onSelect: () => void handlePaste(folder) }, separator);
    list.push({ label: 'Copy Path', shortcut: 'Shift+Alt+C', onSelect: () => void copyAbsolutePath(path) });
    if (!isRoot) list.push({ label: 'Copy Relative Path', onSelect: () => copyText(path, 'the relative path') });
    if (entry) {
      list.push(separator, { label: entry.staged ? 'Unstage Changes' : 'Stage Changes', onSelect: () => void (entry.staged ? unstage([path]) : stage([path])) });
      if (!entry.untracked) list.push({ label: 'Discard Changes', danger: true, onSelect: () => void discard(path) });
    }
    if (isRoot) {
      list.push(separator, { label: 'Collapse All', onSelect: handleCollapseAll });
    } else {
      list.push(
        separator,
        { label: 'Rename…', shortcut: 'F2', onSelect: () => setRenamingPath(path) },
        { label: 'Delete', shortcut: 'Delete', danger: true, onSelect: () => void handleDelete(path, kind) },
      );
    }
    return list;
  };

  const openContextMenu = (target: { kind: 'file' | 'folder'; path: string }, event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    setContextMenu({ x: event.clientX, y: event.clientY, target, entries: menuEntries(target) });
  };

  // Keyboard shortcuts while a row of the tree has focus (not while typing in the rename or search boxes).
  const handleTreeKeyDown = (event: React.KeyboardEvent) => {
    const element = event.target as HTMLElement;
    if (element.closest('input, textarea')) return;
    const path = element.closest('[data-path]')?.getAttribute('data-path');
    if (!path) return;
    const kind = isFolderPath(treeEntries, path) ? 'folder' : 'file';
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    const handled = () => { event.preventDefault(); event.stopPropagation(); };
    if (event.key === 'F2') { handled(); setRenamingPath(path); }
    else if (event.key === 'Delete') { handled(); void handleDelete(path, kind); }
    else if (mod && !event.shiftKey && !event.altKey && key === 'c') { handled(); setClipboard({ mode: 'copy', path }); }
    else if (mod && !event.shiftKey && !event.altKey && key === 'x') { handled(); setClipboard({ mode: 'cut', path }); }
    else if (mod && !event.shiftKey && !event.altKey && key === 'v') { handled(); void handlePaste(kind === 'folder' ? path : parentDir(path)); }
    else if (mod && event.key === 'Enter' && kind === 'file') { handled(); handleOpenToSide(path); }
    else if (event.shiftKey && event.altKey && key === 'r') { handled(); revealInFileManager(path); }
    else if (event.shiftKey && event.altKey && key === 'c') { handled(); void copyAbsolutePath(path); }
    else if (event.shiftKey && event.altKey && key === 'f' && kind === 'folder') { handled(); findInFolder(path); }
  };

  const folderCount = useMemo(() => {
    const dirs = new Set<string>();
    for (const entry of tree?.entries ?? []) {
      const parts = entry.split('/');
      parts.pop();
      let prefix = '';
      for (const part of parts) {
        prefix = prefix ? `${prefix}/${part}` : part;
        dirs.add(prefix);
      }
    }
    return dirs.size;
  }, [tree]);

  const repoName = repository?.name ?? 'platform';

  return (
    <div className="explorer-screen">
      <div className="explorer-screen__body">
        {filesOpen ? (
        <aside ref={treeRef} className="explorer-screen__tree" style={{ width: treeWidth }} onKeyDown={handleTreeKeyDown}>
          <div className="explorer-tree-head">
            <span>Files</span>
            <div className="explorer-tree-head__actions">
              <button
                type="button"
                aria-label="New file"
                title="New file (in the selected folder)"
                onClick={() => void handleCreateFile(false)}
              >
                <FilePlus2 size={13} strokeWidth={1.25} />
              </button>
              <button
                type="button"
                aria-label="New folder"
                title="New folder (with .gitkeep)"
                onClick={() => void handleCreateFile(true)}
              >
                <FolderPlus size={13} strokeWidth={1.25} />
              </button>
              <button
                type="button"
                aria-label="Refresh"
                title="Refresh file tree"
                onClick={() => {
                  void getFileTree()
                    .then(setTree)
                    .catch(() => {});
                }}
              >
                <RefreshCw size={13} strokeWidth={1.25} />
              </button>
              <button
                type="button"
                aria-label="Collapse all folders"
                title="Collapse all folders"
                onClick={handleCollapseAll}
              >
                <FoldVertical size={13} strokeWidth={1.25} />
              </button>
              <button
                type="button"
                aria-label="Collapse FILES panel"
                title="Hide FILES panel"
                onClick={() => setFilesOpen(false)}
              >
                <ChevronLeft size={13} strokeWidth={1.25} />
              </button>
            </div>
          </div>
          <div className="search-view">
            <div className="search-view__row">
              <button
                type="button"
                className="search-view__chevron"
                aria-label={searchExpanded ? 'Hide replace and file filters' : 'Show replace and file filters'}
                title={searchExpanded ? 'Hide Replace' : 'Toggle Replace'}
                onClick={() => setSearchExpanded((value) => !value)}
              >
                <ChevronRight
                  size={14}
                  strokeWidth={1.5}
                  className={`search-view__chevron-icon${searchExpanded ? ' search-view__chevron-icon--open' : ''}`}
                />
              </button>
              <input
                ref={filterInputRef}
                placeholder="Search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                aria-label="Search files"
                spellCheck={false}
              />
              <button
                type="button"
                className={`search-view__toggle${searchCaseSensitive ? ' search-view__toggle--on' : ''}`}
                title="Match Case"
                aria-label="Match case"
                aria-pressed={searchCaseSensitive}
                onClick={() => setSearchCaseSensitive((value) => !value)}
              >
                Aa
              </button>
              <button
                type="button"
                className={`search-view__toggle${searchWholeWord ? ' search-view__toggle--on' : ''}`}
                title="Match Whole Word"
                aria-label="Match whole word"
                aria-pressed={searchWholeWord}
                onClick={() => setSearchWholeWord((value) => !value)}
              >
                ab
              </button>
              <button
                type="button"
                className={`search-view__toggle${searchRegex ? ' search-view__toggle--on' : ''}`}
                title="Use Regular Expression"
                aria-label="Use regular expression"
                aria-pressed={searchRegex}
                onClick={() => setSearchRegex((value) => !value)}
              >
                .*
              </button>
              {filter && (
                <button
                  type="button"
                  className="search-view__clear"
                  aria-label="Clear search"
                  onClick={() => {
                    setFilter('');
                    filterInputRef.current?.focus();
                  }}
                >
                  <X size={14} strokeWidth={1.5} />
                </button>
              )}
            </div>
            {searchExpanded && (
              <div className="search-view__extra">
                <div className="search-view__row">
                  <input
                    placeholder="Replace"
                    value={replaceText}
                    onChange={(event) => setReplaceText(event.target.value)}
                    aria-label="Replace"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className={`search-view__toggle${searchPreserveCase ? ' search-view__toggle--on' : ''}`}
                    title="Preserve Case"
                    aria-label="Preserve case"
                    aria-pressed={searchPreserveCase}
                    onClick={() => setSearchPreserveCase((value) => !value)}
                  >
                    AB
                  </button>
                  <button
                    type="button"
                    className="search-view__toggle search-view__toggle--primary"
                    title="Replace All"
                    aria-label="Replace all"
                    disabled={!filter.trim() || !codeHits?.length}
                    onClick={() => void handleReplaceAll()}
                  >
                    <ReplaceAll size={14} strokeWidth={1.5} />
                  </button>
                </div>
                <input
                  className="search-view__files"
                  placeholder="files to include"
                  value={searchInclude}
                  onChange={(event) => setSearchInclude(event.target.value)}
                  aria-label="Files to include"
                  spellCheck={false}
                />
                <div className="search-view__row">
                  <input
                    placeholder="files to exclude"
                    value={searchExclude}
                    onChange={(event) => setSearchExclude(event.target.value)}
                    aria-label="Files to exclude"
                    spellCheck={false}
                  />
                  <button
                    type="button"
                    className={`search-view__toggle${searchUseIgnore ? ' search-view__toggle--on' : ''}`}
                    title="Use Default Ignore Rules (node_modules, dist, target…)"
                    aria-label="Use default ignore rules"
                    aria-pressed={searchUseIgnore}
                    onClick={() => setSearchUseIgnore((value) => !value)}
                  >
                    <Settings size={14} strokeWidth={1.5} />
                  </button>
                </div>
              </div>
            )}
          </div>
          {codeHits ? (
            <div className="code-results">
              {codeSearchError && <p className="code-results__error">{codeSearchError}</p>}
              <p className="code-results__summary">
                {codeHits.length} result{codeHits.length === 1 ? '' : 's'} in{' '}
                {groupedHits.length} file{groupedHits.length === 1 ? '' : 's'}
              </p>
              {codeHits.length === 0 && (
                <p className="code-results__empty">No matches found in file contents.</p>
              )}
              {groupedHits.map(([path, hits]) => (
                <section key={path} className="code-results__file">
                  <p className="code-results__path" title={path}>
                    {path}
                    <span className="code-results__count">{hits.length}</span>
                  </p>
                  {hits.map((hit) => {
                    const hitRe = buildSearchRegex(filter, {
                      caseSensitive: searchCaseSensitive,
                      wholeWord: searchWholeWord,
                      regex: searchRegex,
                    });
                    const lineMatch = hitRe ? hitRe.exec(hit.text) : null;
                    const at = lineMatch ? lineMatch.index : -1;
                    const matchedLen = lineMatch ? lineMatch[0].length : filter.trim().length;
                    const head = at > 0 ? hit.text.slice(Math.max(0, at - 20), at) : '';
                    const start = at > 0 ? Math.max(0, at - 20) : 0;
                    const match = hit.text.slice(start, at + matchedLen);
                    const tail = hit.text.slice(at + matchedLen, at + matchedLen + 60);
                    return (
                      <button
                        key={`${hit.line}-${hit.column}`}
                        type="button"
                        className="code-results__line"
                        onClick={() => openSearchHit(hit)}
                        title={`${path}:${hit.line}`}
                      >
                        <span className="code-results__ln">{hit.line}</span>
                        <code>
                          {head}
                          <mark>{match}</mark>
                          {tail}
                        </code>
                      </button>
                    );
                  })}
                </section>
              ))}
            </div>
          ) : (
          <>
          {treeError && <div className="code-results__error" role="alert">{treeError}<button className="outline-button" onClick={() => setTreeAttempt((n) => n + 1)}>Try again</button></div>}
          {ignoredDirectoryErrors.map(error => <div className="code-results__error" role="alert" key={error}>{error}<button className="outline-button" onClick={() => setTreeAttempt((n) => n + 1)}>Try again</button></div>)}
          <FileTree
            tree={explorerTree}
            selectedPath={activePath}
            onSelect={handleSelectFile}
            filter={filter.trim().toLowerCase()}
            repoName={repository?.name}
            branch={repository?.currentBranch}
            expanded={expandedFolders}
            onToggleFolder={handleToggleFolder}
            onItemContextMenu={openContextMenu}
            renamingPath={renamingPath}
            onRenameSubmit={(path, name) => {
              const isFolder = isFolderPath(treeEntries, path);
              const renamedTo = name && name !== baseName(path) ? joinPath(parentDir(path), name) : path;
              void handleRename(path, name, isFolder ? 'folder' : 'file').then(() => {
                if (openAfterRename.current === path) {
                  openAfterRename.current = null;
                  handleSelectFile(renamedTo);
                }
              });
            }}
            onRenameCancel={() => {
              if (openAfterRename.current) handleSelectFile(openAfterRename.current);
              openAfterRename.current = null;
              setRenamingPath(null);
            }}
            onMove={(sourcePath, targetFolder) => void handleMove(sourcePath, targetFolder)}
            revealPath={activePath}
          />
          </>
          )}
          <div className="explorer-tree-foot">
            <span>
              {tree ? `${tree.entries.length} files · ${folderCount} folders` : ''}
            </span>
            {tree && tree.changed.length > 0 && (
              <span className="explorer-tree-foot--modified">
                {tree.changed.length} working changes
              </span>
            )}
            {tree && tree.unpushedPaths.length > 0 && (
              <span className="explorer-tree-foot--unpushed" title="Files touched by commits that have not been pushed">
                ↑ {tree.unpushedPaths.length} unpushed
              </span>
            )}
          </div>
        </aside>
        ) : (
          <button
            type="button"
            className="files-strip"
            aria-label="Show FILES panel"
            title="Show FILES panel"
            onClick={() => setFilesOpen(true)}
          >
            <ChevronRight size={13} strokeWidth={1.5} />
            <span>FILES</span>
          </button>
        )}

        {filesOpen && (
          <ResizeHandle
            orientation="v"
            label="Resize file tree"
            onDelta={(dx) => {
              // From the width on screen, as far as the style sheet allows — it leaves the editor a
              // strip; there is no fixed limit of its own.
              const tree = treeRef.current;
              if (!tree) return;
              const room = parseFloat(getComputedStyle(tree).maxWidth);
              setTreeWidth(Math.max(200, Math.min(room || Infinity, Math.round(tree.getBoundingClientRect().width + dx))));
            }}
          />
        )}

        <div className="explorer-screen__editor">
        <div className="explorer-screen__groups" ref={groupsRowRef}>
          {unionTabs.length === 0 && !implicitTab ? (
            <div className="explorer-screen__placeholder">Select a file to open it</div>
          ) : (
            groups.map((group, index) => {
              const focused = index === safeActiveGroup;
              const tabs =
                group.tabs.length > 0 ? group.tabs : implicitTab ? [implicitTab] : [];
              const groupActive = tabs.includes(group.active ?? '')
                ? group.active
                : (tabs[tabs.length - 1] ?? null);
              const dropHere = tabDrop?.group === index ? tabDrop : null;
              // The dragged tab is out of this strip: the places in it count without that tab.
              const draggedOut = tabDrag?.from === index && tabDrag.lifted ? tabs.indexOf(tabDrag.path) : -1;
              const placeOf = (position: number) => position - (draggedOut !== -1 && draggedOut < position ? 1 : 0);
              return (
                <Fragment key={index}>
                  {index > 0 && (
                    <ResizeHandle
                      orientation="v"
                      label="Resize editor split"
                      onDelta={(dx) => shiftGroupWidths(index - 1, index, dx)}
                    />
                  )}
                  <section
                    className={`explorer-screen__editor-col${focused ? ' explorer-screen__editor-col--focused' : ''}`}
                    style={{ flexGrow: groupWidths[index] ?? 1 }}
                    onMouseDown={() => setActiveGroup(index)}
                  >
                    <div
                      className="explorer-tabs"
                      role="tablist"
                      onDragEnter={(event) => handleDragOnStrip(event, index)}
                      onDragOver={(event) => handleDragOnStrip(event, index)}
                      onDragLeave={handleDragLeave}
                      onDrop={(event) => handleTabDrop(event, index)}
                    >
                      {tabs.map((path, position) => {
                        const name = path.split('/').pop() ?? path;
                        const activeTab = path === groupActive;
                        const dirty = dirtyTabs.has(path);
                        const dragged = draggedOut === position;
                        return (
                          <Fragment key={path}>
                            {dropHere?.kind === 'strip' && !dragged && placeOf(position) === dropHere.at && (
                              <span
                                className={`explorer-tabs__drop${dropHere.at === 0 ? ' explorer-tabs__drop--first' : ''}`}
                              />
                            )}
                            <button
                              type="button"
                              role="tab"
                              aria-selected={activeTab}
                              className={`explorer-tab${activeTab ? ' explorer-tab--active' : ''}${dragged ? ' explorer-tab--dragging' : ''}`}
                              data-path={path}
                              // The auto-opened first file is a preview until a tab of its own opens.
                              draggable={group.tabs.includes(path)}
                              onDragStart={(event) => beginTabDrag(event, { path, from: index })}
                              onDrag={liftTabDrag}
                              onDragEnd={endTabDrag}
                              onClick={() => {
                                setActiveGroup(index);
                                setGroups((gs) =>
                                  gs.map((g, i) =>
                                    i === index ? { ...g, active: path } : g,
                                  ),
                                );
                              }}
                            >
                              <span className="explorer-tab__lang">{languageTag(path)}</span>
                              <span className="explorer-tab__name">{name}</span>
                              {dirty && <i className="explorer-tab__dirty" />}
                              <span
                                className="explorer-tab__close"
                                role="button"
                                aria-label={`Close ${name}`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  handleCloseTab(path);
                                }}
                              >
                                <X size={11} strokeWidth={1.75} />
                              </span>
                            </button>
                          </Fragment>
                        );
                      })}
                      {dropHere?.kind === 'strip' && dropHere.at === tabs.length - (draggedOut !== -1 ? 1 : 0) && (
                        <span className="explorer-tabs__drop" />
                      )}
                      {index === groups.length - 1 && (
                        <button
                          type="button"
                          className="explorer-tabs__github"
                          aria-label={`Open Github for ${repoName}`}
                          title={`Github · ${repoName}`}
                          disabled={!onOpenGithub}
                          onClick={onOpenGithub}
                        >
                          <AppIcon app="github" size={13} />
                        </button>
                      )}
                      <span className="explorer-tabs__spacer" />
                      {groups.length < MAX_EDITOR_GROUPS && (
                        <button
                          type="button"
                          className="explorer-tabs__action"
                          aria-label="Split editor right"
                          title="Split editor right (Ctrl+\)"
                          onClick={handleSplitEditor}
                        >
                          <SplitSquareHorizontal size={12} strokeWidth={1.5} />
                        </button>
                      )}
                      {groups.length > 1 && (
                        <button
                          type="button"
                          className="explorer-tabs__action"
                          aria-label="Close editor group"
                          title="Close editor group"
                          onClick={() => handleCloseGroup(index)}
                        >
                          <X size={12} strokeWidth={1.5} />
                        </button>
                      )}
                    </div>
                    {groupActive ? (
                      <EditorPane
                        key={`${index}:${groupActive}`}
                        path={groupActive}
                        revealLine={
                          focused && revealTarget?.path === groupActive
                            ? revealTarget.line
                            : null
                        }
                        revealColumn={
                          focused && revealTarget?.path === groupActive
                            ? revealTarget.column
                            : null
                        }
                        onBufferChange={handleBufferChange}
                        onJumpToCommit={onJumpToCommit}
                        onSelectionChange={setEditorSelection}
                        onHistorySelect={setHistorySelection}
                        onStatusChange={focused ? handleEditorStatus : undefined}
                        ignoredPaths={ignored}
                        onAskAgent={handleAskAgent}
                        active={active && focused}
                      />
                    ) : (
                      <div className="explorer-screen__placeholder">
                        Select a file to open it
                      </div>
                    )}
                    {tabDrag && (
                      <div
                        className={`explorer-screen__drop${dropHere?.kind === 'zone' ? ' explorer-screen__drop--active' : ''}`}
                        aria-hidden="true"
                        onDragEnter={(event) => handleDragOnEditor(event, index)}
                        onDragOver={(event) => handleDragOnEditor(event, index)}
                        onDragLeave={handleDragLeave}
                        onDrop={(event) => handleTabDrop(event, index)}
                      >
                        {dropHere?.kind === 'zone' &&
                          ['before', 'into', 'after'].map((zone) => (
                            <div
                              key={zone}
                              className={`explorer-screen__drop-zone${dropHere.zone === zone ? ' explorer-screen__drop-zone--active' : ''}`}
                            />
                          ))}
                      </div>
                    )}
                  </section>
                </Fragment>
              );
            })
          )}
        </div>
          <TerminalPanel
            ref={terminalRef}
            key={repository?.localPath}
            cwd={repository?.localPath ?? ''}
            visible={!!terminalOpen}
            onClose={() => onToggleTerminal?.()}
          />
        </div>
      </div>

      {contextMenu && (
        <CanvasContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          entries={contextMenu.entries}
          label={contextMenu.target.path ? `${baseName(contextMenu.target.path)} menu` : 'Explorer menu'}
          onClose={() => setContextMenu(null)}
        />
      )}
    </div>
  );
}
