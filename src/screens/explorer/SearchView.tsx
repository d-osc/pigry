/**
 * The Search view of the Editor's side panel, as VS Code's search view is: its title actions, the
 * search and replace box with its toggles and its file filters, the count of what was found, and
 * the results — one row by match, under file and folder rows. With no search on, the panel is
 * the Files tree (given as the children) with the search box above it.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeftRight,
  Ban,
  ChevronDown,
  ChevronRight,
  Eraser,
  FilePlus2,
  Filter,
  FoldVertical,
  List,
  ListTree,
  RefreshCw,
  Replace,
  TriangleAlert,
  UnfoldVertical,
  X,
} from 'lucide-react';
import { isWindows } from '../../lib/platform';
import {
  LIMIT_HIT_MESSAGE,
  collapseAllStep,
  matchPreview,
  noResultsMessage,
  openableOf,
  replacementFor,
  replaceAllQuestion,
  resultCountMessage,
  resultsOf,
  rootsOf,
  visibleRows,
  type MatchRow,
  type SearchOptions,
  type SearchOutcome,
  type SearchRow,
  type TreeNode,
  type ViewMode,
} from '../../lib/searchView';
import { FileTreeIcon } from './FileTree';
import './SearchView.css';

/** What stays as it was left from one opening to the next, as VS Code keeps it for a workspace. */
interface ViewSettings {
  /** The Replace row is shown. Shown to begin with, as in VS Code. */
  replaceShown: boolean;
  /** `list`: the files one under the other, their folder dimmed after the name — VS Code's
   * default; `tree`: under their folders. */
  mode: ViewMode;
  /** The `files to include` and `files to exclude` rows are shown. */
  detailsOpen: boolean;
}

const SETTINGS = 'pigry:search-view';
const DEFAULT_SETTINGS: ViewSettings = { replaceShown: true, mode: 'list', detailsOpen: false };

function readSettings(): ViewSettings {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(SETTINGS) ?? 'null');
    return stored && typeof stored === 'object' ? { ...DEFAULT_SETTINGS, ...(stored as Partial<ViewSettings>) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export interface SearchViewProps {
  /** This editor tab is the one in front: its shortcuts work then. */
  active: boolean;
  /** The search box: the panel's caller keeps a hold on it, to bring it the focus from outside. */
  inputRef: RefObject<HTMLInputElement | null>;
  query: string;
  onQueryChange: (query: string) => void;
  options: SearchOptions;
  onOptionChange: (patch: Partial<SearchOptions>) => void;
  replace: string;
  onReplaceChange: (replace: string) => void;
  preserveCase: boolean;
  onPreserveCaseChange: (on: boolean) => void;
  /** `files to include` and `files to exclude`. */
  include: string;
  exclude: string;
  onScopeChange: (patch: { include?: string; exclude?: string }) => void;
  /** The `files to exclude` toggle, "Use Exclude Settings and Ignore Files". */
  useExcludeSettings: boolean;
  onUseExcludeSettingsChange: (on: boolean) => void;
  /** The last search; null before the first one for a query. */
  outcome: SearchOutcome | null;
  /** The git status letter of a changed file — M, U, A, D… — for its row; none for an unchanged one. */
  statusOf: (path: string) => string | undefined;
  /** A search is running. */
  searching: boolean;
  /** For longer than a moment: the title offers to cancel it. */
  slow: boolean;
  /** Why the query is not a regular expression, when it is meant to be one. */
  regexError: string | null;
  /** What the last Replace All did, said where the results were. */
  replaced: string | null;
  onRefresh: () => void;
  onCancel: () => void;
  /** "Clear Search Results": the results and the query go. */
  onClear: () => void;
  onOpenMatch: (match: MatchRow, how: 'preview' | 'pinned' | 'side') => void;
  /** Replaces these matches in their files, leaving the list as it is otherwise. */
  onReplace: (matches: MatchRow[]) => Promise<unknown>;
  /** "Replace All", agreed to: every match of the list is replaced, and the list goes. */
  onReplaceAll: (matches: MatchRow[]) => Promise<unknown>;
  onOpenInEditor: () => void;
  onOpenSettings: () => void;
  onSearchWithAi: () => void;
  /** The Files panel's own title actions, for when there is no search. */
  filesActions: ReactNode;
  /** The Files panel's own body: its tree. */
  children: ReactNode;
}

const matchesUnder = (row: SearchRow): MatchRow[] => {
  if (row.kind === 'match') return [row.node];
  if (row.kind === 'file') return row.node.matches;
  const collect = (nodes: readonly TreeNode[]): MatchRow[] =>
    nodes.flatMap((node) => (node.kind === 'folder' ? collect(node.children) : node.matches));
  return collect(row.node.children);
};

/** What a changed file's status letter says, as the Files tree says it. */
const STATUS_NAMES: Record<string, string> = { M: 'Modified', U: 'Untracked', A: 'Added (staged)', D: 'Deleted', C: 'Conflicted', R: 'Renamed' };

/** A file or folder's name with what the query matches in it set in bold, as VS Code marks it. */
function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim().toLowerCase();
  if (!needle) return <>{text}</>;
  const parts: ReactNode[] = [];
  let at = 0;
  for (let found = text.toLowerCase().indexOf(needle); found !== -1; found = text.toLowerCase().indexOf(needle, at)) {
    if (found > at) parts.push(text.slice(at, found));
    parts.push(<b key={found}>{text.slice(found, found + needle.length)}</b>);
    at = found + needle.length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/** An action of the title: its icon, named for a pointer and for assistive technology. */
function TitleAction({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** One of the switches at the right of an input: `Aa`, `ab`, `.*`, `AB`, lit while on. */
function Toggle({ on, label, shortcut, onClick, children }: {
  on: boolean;
  label: string;
  /** Its shortcut, when it has one. */
  shortcut?: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={on}
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={`search-box__toggle${on ? ' search-box__toggle--on' : ''}`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export function SearchView({
  active,
  inputRef,
  query,
  onQueryChange,
  options,
  onOptionChange,
  replace,
  onReplaceChange,
  preserveCase,
  onPreserveCaseChange,
  include,
  exclude,
  onScopeChange,
  useExcludeSettings,
  onUseExcludeSettingsChange,
  outcome,
  statusOf,
  searching,
  slow,
  regexError,
  replaced,
  onRefresh,
  onCancel,
  onClear,
  onOpenMatch,
  onReplace,
  onReplaceAll,
  onOpenInEditor,
  onOpenSettings,
  onSearchWithAi,
  filesActions,
  children,
}: SearchViewProps) {
  const [settings, setSettings] = useState<ViewSettings>(readSettings);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  /** The matches sent away with Dismiss, or replaced one by one: not shown again for this query. */
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  const [focused, setFocused] = useState(-1);
  const [askReplaceAll, setAskReplaceAll] = useState(false);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const rowRefs = useRef(new Map<string, HTMLDivElement>());
  const searchHistory = useRef<string[]>([]);
  const replaceHistory = useRef<string[]>([]);

  const patchSettings = (patch: Partial<ViewSettings>) => setSettings((current) => ({ ...current, ...patch }));

  // What stays from one opening to the next is kept as it is left.
  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS, JSON.stringify(settings));
    } catch {
      // Kept for this opening only.
    }
  }, [settings]);

  // A new query starts the list over: what was sent away is found again.
  const [seenQuery, setSeenQuery] = useState(query);
  if (query !== seenQuery) {
    setSeenQuery(query);
    setDismissed(new Set());
    setFocused(-1);
  }

  const separator = isWindows ? '\\' : '/';
  /** The Search view is on: a query is typed, or a search or a Replace All has just had results. */
  const on = query.trim() !== '' || outcome !== null || replaced !== null;

  // A scope that arrives from outside the details — "Find in Folder…" — has its rows shown, as
  // VS Code opens them for it.
  const scoped = include.trim() !== '' || exclude.trim() !== '';
  const [seenScoped, setSeenScoped] = useState(scoped);
  if (scoped !== seenScoped) {
    setSeenScoped(scoped);
    if (scoped) patchSettings({ detailsOpen: true });
  }

  const { matches, files } = useMemo(() => {
    const all = resultsOf(outcome?.lines ?? [], separator);
    const kept = all.matches.filter((match) => !dismissed.has(match.id));
    const keptIds = new Set(kept.map((match) => match.id));
    return {
      matches: kept,
      files: all.files
        .map((file) => ({ ...file, matches: file.matches.filter((match) => keptIds.has(match.id)) }))
        .filter((file) => file.matches.length > 0),
    };
  }, [outcome, dismissed, separator]);
  const roots = useMemo(() => rootsOf(files, settings.mode), [files, settings.mode]);
  const openable = useMemo(() => openableOf(roots), [roots]);
  const open = useMemo(() => new Set(openable.filter((id) => !collapsed.has(id))), [openable, collapsed]);
  const rows = useMemo(() => visibleRows(roots, open), [roots, open]);
  const focusIndex = Math.min(focused, rows.length - 1);
  /** A folder or a file showing what is under it, as VS Code tells it by what is in view: the
   * title offers to collapse then, and to expand otherwise. */
  const anyOpen = rows.some((row) => row.kind !== 'match' && open.has(row.node.id));

  /** The Replace row is in use, with results to act on. */
  const replaceActive = settings.replaceShown && on && matches.length > 0;
  const replacing = replaceActive && replace !== '';

  useEffect(() => {
    if (focusIndex < 0) return;
    rowRefs.current.get(rows[focusIndex]?.node.id)?.scrollIntoView({ block: 'nearest' });
  }, [focusIndex, rows]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.shiftKey && event.code === 'KeyJ') {
        event.preventDefault();
        patchSettings({ detailsOpen: !settings.detailsOpen });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // The shortcuts act on what is open now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const toggleNode = (id: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const collapseOrExpandAll = () => {
    if (matches.length > 0 && !anyOpen) {
      setCollapsed(new Set());
      return;
    }
    const kept = collapseAllStep(roots, open);
    setCollapsed(new Set(openable.filter((id) => !kept.has(id))));
  };

  const dismiss = (row: SearchRow) =>
    setDismissed((current) => new Set([...current, ...matchesUnder(row).map((match) => match.id)]));

  const replaceRows = async (row: SearchRow) => {
    const targets = matchesUnder(row);
    if (targets.length === 0) return;
    await onReplace(targets);
    // What was replaced has left the files: it leaves the list.
    setDismissed((current) => new Set([...current, ...targets.map((match) => match.id)]));
  };

  const confirmReplaceAll = async () => {
    setAskReplaceAll(false);
    await onReplaceAll(matches);
  };

  const remember = (history: { current: string[] }, text: string) => {
    if (!text.trim() || history.current[history.current.length - 1] === text) return;
    history.current.push(text);
  };

  /** Up and Down in an input bring back what was searched for before, as in VS Code. */
  const throughHistory = (event: ReactKeyboardEvent<HTMLInputElement>, history: { current: string[] }, text: string, set: (value: string) => void) => {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    const at = history.current.lastIndexOf(text);
    const next = event.key === 'ArrowUp' ? at - 1 : at + 1;
    const value = at === -1 ? history.current[history.current.length - 1] : history.current[next];
    if (value === undefined) return;
    event.preventDefault();
    set(value);
    event.currentTarget.setSelectionRange(0, 0);
  };

  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      remember(searchHistory, query);
      onRefresh();
    } else if (event.key === 'Escape') {
      onCancel();
    } else if (!event.shiftKey) {
      throughHistory(event, searchHistory, query, onQueryChange);
    }
  };

  const onReplaceKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      // The Replace row closes, and the search box has the focus again.
      event.preventDefault();
      patchSettings({ replaceShown: false });
      inputRef.current?.focus();
    } else if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      remember(replaceHistory, replace);
      onRefresh();
    } else if (!event.shiftKey) {
      throughHistory(event, replaceHistory, replace, onReplaceChange);
    }
  };

  /** Alt+C, Alt+W, Alt+R and Alt+P switch the options, as in VS Code, from anywhere in the box. */
  const onBoxKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!event.altKey || event.ctrlKey || event.metaKey) return;
    const option: Record<string, keyof SearchOptions | 'preserveCase'> = { KeyC: 'caseSensitive', KeyW: 'wholeWord', KeyR: 'regex', KeyP: 'preserveCase' };
    const which = option[event.code];
    if (!which) return;
    event.preventDefault();
    if (which === 'preserveCase') onPreserveCaseChange(!preserveCase);
    else onOptionChange({ [which]: !options[which] });
  };

  const focusResults = (index: number) => {
    setFocused(index);
    resultsRef.current?.focus({ preventScroll: true });
  };

  const onResultsKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const row = rows[focusIndex];
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setFocused(focusIndex < 0 ? 0 : Math.min(rows.length - 1, focusIndex + 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        // Above the first row is the search box, with Ctrl held as in VS Code — or at the first row.
        if (focusIndex <= 0 || event.ctrlKey) inputRef.current?.focus();
        else setFocused(focusIndex - 1);
        break;
      case 'ArrowRight':
        event.preventDefault();
        if (!row) setFocused(0);
        else if (row.kind !== 'match' && !open.has(row.node.id)) toggleNode(row.node.id);
        else setFocused(Math.min(rows.length - 1, focusIndex + 1));
        break;
      case 'ArrowLeft':
        event.preventDefault();
        if (!row) setFocused(0);
        else if (row.kind !== 'match' && open.has(row.node.id)) toggleNode(row.node.id);
        else {
          const parent = rows.slice(0, focusIndex).reverse().find((above) => above.depth < row.depth);
          if (parent) setFocused(rows.indexOf(parent));
        }
        break;
      case 'Enter':
      case ' ':
        if (!row) return;
        event.preventDefault();
        if (row.kind === 'folder') toggleNode(row.node.id);
        else if (row.kind === 'file') {
          if (event.ctrlKey || event.metaKey) onOpenMatch(row.node.matches[0], 'side');
          else if (!open.has(row.node.id)) toggleNode(row.node.id);
          else onOpenMatch(row.node.matches[0], 'pinned');
        } else onOpenMatch(row.node, event.ctrlKey || event.metaKey ? 'side' : 'pinned');
        break;
      case 'Delete':
        if (row) {
          event.preventDefault();
          dismiss(row);
        }
        break;
      default:
    }
  };

  const countBadge = (count: number) =>
    count === 1 ? '1 match found' : `${count} matches found`;

  const renderRow = (row: SearchRow, index: number) => {
    const id = row.node.id;
    const isSelected = index === focusIndex;
    const common = `${row.depth * 8}px`;
    if (row.kind === 'folder') {
      const isOpen = open.has(id);
      return (
        <div
          key={id}
          ref={(element) => { if (element) rowRefs.current.set(id, element); else rowRefs.current.delete(id); }}
          role="treeitem"
          aria-level={row.depth + 1}
          aria-expanded={isOpen}
          aria-selected={isSelected}
          className={`search-row search-row--folder${isSelected ? ' search-row--focused' : ''}`}
          style={{ paddingLeft: common } as CSSProperties}
          title={row.node.path}
          onClick={() => {
            focusResults(index);
            toggleNode(id);
          }}
        >
          <span className="search-row__twisty">{isOpen ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}</span>
          <FileTreeIcon name="" folder open={isOpen} />
          <span className="search-row__label">
            {row.node.names.map((name, at) => (
              <span key={`${name}:${at}`}>
                {at > 0 && <span className="search-row__separator">{separator}</span>}
                <Highlight text={name} query={options.regex ? '' : query} />
              </span>
            ))}
          </span>
          <span className="search-row__badge" title={row.node.count === 1 ? '1 file found' : `${row.node.count} files found`}>{row.node.count}</span>
          <span className="search-row__actions">
            {replaceActive && (
              <button type="button" className="search-row__action" aria-label="Replace All" title="Replace All" onClick={(event) => { event.stopPropagation(); void replaceRows(row); }}>
                <Replace size={14} strokeWidth={1.5} />
              </button>
            )}
            <button type="button" className="search-row__action" aria-label="Dismiss" title="Dismiss" onClick={(event) => { event.stopPropagation(); dismiss(row); }}>
              <X size={14} strokeWidth={1.5} />
            </button>
          </span>
        </div>
      );
    }
    if (row.kind === 'file') {
      const isOpen = open.has(id);
      return (
        <div
          key={id}
          ref={(element) => { if (element) rowRefs.current.set(id, element); else rowRefs.current.delete(id); }}
          role="treeitem"
          aria-level={row.depth + 1}
          aria-expanded={isOpen}
          aria-selected={isSelected}
          className={`search-row search-row--file${isSelected ? ' search-row--focused' : ''}`}
          style={{ paddingLeft: common } as CSSProperties}
          title={row.node.path}
          onClick={() => {
            focusResults(index);
            toggleNode(id);
          }}
        >
          <span className="search-row__twisty">{isOpen ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}</span>
          <FileTreeIcon name={row.node.name} />
          <span className="search-row__label"><Highlight text={row.node.name} query={options.regex ? '' : query} /></span>
          {/* The list mode says the folder after the name; in the tree mode the folders above it do. */}
          {settings.mode === 'list' && row.node.dir && <span className="search-row__description">{row.node.dir}</span>}
          <span className="search-row__badge" title={countBadge(row.node.matches.length)}>{row.node.matches.length}</span>
          {statusOf(row.node.path) && (
            <span className={`search-row__status search-row__status--${statusOf(row.node.path)}`} title={STATUS_NAMES[statusOf(row.node.path) ?? '']}>
              {statusOf(row.node.path)}
            </span>
          )}
          <span className="search-row__actions">
            {replaceActive && (
              <button type="button" className="search-row__action" aria-label="Replace All" title="Replace All" onClick={(event) => { event.stopPropagation(); void replaceRows(row); }}>
                <Replace size={14} strokeWidth={1.5} />
              </button>
            )}
            <button type="button" className="search-row__action" aria-label="Dismiss" title="Dismiss" onClick={(event) => { event.stopPropagation(); dismiss(row); }}>
              <X size={14} strokeWidth={1.5} />
            </button>
          </span>
        </div>
      );
    }
    const { before, inside, after } = matchPreview(row.node.text, row.node.start, row.node.end);
    return (
      <div
        key={id}
        ref={(element) => { if (element) rowRefs.current.set(id, element); else rowRefs.current.delete(id); }}
        role="treeitem"
        aria-level={row.depth + 1}
        aria-selected={isSelected}
        aria-label={`${row.file.path}:${row.node.line}`}
        className={`search-row search-row--match${isSelected ? ' search-row--focused' : ''}`}
        style={{ paddingLeft: common } as CSSProperties}
        title={row.node.text.slice(0, 999)}
        onClick={(event) => {
          focusResults(index);
          onOpenMatch(row.node, event.ctrlKey || event.metaKey ? 'side' : 'preview');
        }}
      >
        <span className="search-row__twisty" />
        <span className="search-row__line">
          {before}
          <span className={`search-row__match${replacing ? ' search-row__match--replaced' : ''}`}>{inside}</span>
          {replacing && <span className="search-row__replacement">{replacementFor(row.node, options, query, replace, preserveCase)}</span>}
          {after}
        </span>
        <span className="search-row__actions">
          {replaceActive && (
            <button type="button" className="search-row__action" aria-label="Replace" title="Replace" onClick={(event) => { event.stopPropagation(); void replaceRows(row); }}>
              <Replace size={14} strokeWidth={1.5} />
            </button>
          )}
          <button type="button" className="search-row__action" aria-label="Dismiss" title="Dismiss" onClick={(event) => { event.stopPropagation(); dismiss(row); }}>
            <X size={14} strokeWidth={1.5} />
          </button>
        </span>
      </div>
    );
  };

  const fileCount = files.length;

  return (
    <div className="search-panel">
      <div className="explorer-tree-head">
        <span>{on ? 'Search' : 'Files'}</span>
        <div className="explorer-tree-head__actions">
          {on ? (
            <>
              {slow ? (
                <TitleAction label="Cancel Search" onClick={onCancel}><Ban size={13} strokeWidth={1.25} /></TitleAction>
              ) : (
                <TitleAction label="Refresh" onClick={onRefresh}><RefreshCw size={13} strokeWidth={1.25} /></TitleAction>
              )}
              <TitleAction label="Clear Search Results" onClick={onClear}><Eraser size={13} strokeWidth={1.25} /></TitleAction>
              <TitleAction label="Open New Search Editor" onClick={onOpenInEditor}><FilePlus2 size={13} strokeWidth={1.25} /></TitleAction>
              {matches.length > 0 && (settings.mode === 'list' ? (
                <TitleAction label="View as Tree" onClick={() => patchSettings({ mode: 'tree' })}><List size={13} strokeWidth={1.25} /></TitleAction>
              ) : (
                <TitleAction label="View as List" onClick={() => patchSettings({ mode: 'list' })}><ListTree size={13} strokeWidth={1.25} /></TitleAction>
              ))}
              {matches.length > 0 && !anyOpen ? (
                <TitleAction label="Expand All" onClick={collapseOrExpandAll}><UnfoldVertical size={13} strokeWidth={1.25} /></TitleAction>
              ) : (
                <TitleAction label="Collapse All" onClick={collapseOrExpandAll}><FoldVertical size={13} strokeWidth={1.25} /></TitleAction>
              )}
            </>
          ) : (
            filesActions
          )}
        </div>
      </div>

      <div className="search-box" onKeyDown={onBoxKeyDown}>
        <div className="search-box__main">
          <button
            type="button"
            className="search-box__toggle-replace"
            title="Toggle Replace"
            aria-label="Toggle Replace"
            aria-expanded={settings.replaceShown}
            onClick={() => patchSettings({ replaceShown: !settings.replaceShown })}
          >
            {settings.replaceShown ? <ChevronDown size={14} strokeWidth={1.5} /> : <ChevronRight size={14} strokeWidth={1.5} />}
          </button>
          <div className="search-box__rows">
            <div className={`search-box__field${regexError && on ? ' search-box__field--error' : ''}`}>
              <input
                ref={inputRef}
                placeholder="Search"
                aria-label="Search: Type Search Term and press Enter to search"
                value={query}
                onChange={(event) => onQueryChange(event.target.value)}
                onKeyDown={onSearchKeyDown}
                spellCheck={false}
              />
              <span className="search-box__controls">
                <Toggle on={options.caseSensitive} label="Match Case" shortcut="Alt+C" onClick={() => onOptionChange({ caseSensitive: !options.caseSensitive })}>Aa</Toggle>
                <Toggle on={options.wholeWord} label="Match Whole Word" shortcut="Alt+W" onClick={() => onOptionChange({ wholeWord: !options.wholeWord })}>ab</Toggle>
                <Toggle on={options.regex} label="Use Regular Expression" shortcut="Alt+R" onClick={() => onOptionChange({ regex: !options.regex })}>.*</Toggle>
              </span>
            </div>
            {regexError && on && (
              <div className="search-box__message" role="alert">Error: {regexError}</div>
            )}
            {settings.replaceShown && on && (
              <div className="search-box__replace">
                <div className="search-box__field">
                  <input
                    ref={replaceInputRef}
                    placeholder="Replace"
                    aria-label="Replace: Type replace term and press Enter to preview"
                    value={replace}
                    onChange={(event) => onReplaceChange(event.target.value)}
                    onKeyDown={onReplaceKeyDown}
                    spellCheck={false}
                  />
                  <span className="search-box__controls">
                    <Toggle on={preserveCase} label="Preserve Case" shortcut="Alt+P" onClick={() => onPreserveCaseChange(!preserveCase)}>AB</Toggle>
                  </span>
                </div>
                <button
                  type="button"
                  className="search-box__replace-all"
                  aria-label="Replace All"
                  title={matches.length > 0 ? 'Replace All (Ctrl+Alt+Enter)' : 'Replace All (Submit Search to Enable)'}
                  disabled={matches.length === 0}
                  onClick={() => setAskReplaceAll(true)}
                >
                  <ArrowLeftRight size={14} strokeWidth={1.5} />
                </button>
              </div>
            )}
          </div>
        </div>
        <div className={`search-box__details${settings.detailsOpen ? ' search-box__details--open' : ''}`}>
          <button
            type="button"
            className="search-box__more"
            title="Toggle Search Details (Ctrl+Shift+J)"
            aria-label="Toggle Search Details"
            aria-expanded={settings.detailsOpen}
            onClick={() => patchSettings({ detailsOpen: !settings.detailsOpen })}
          >
            …
          </button>
          {settings.detailsOpen && (
            <div className="search-box__file-types">
              <label>
                <h4>files to include</h4>
                <div className="search-box__field">
                  <input
                    placeholder="e.g. *.ts, src/**/include"
                    aria-label="files to include"
                    value={include}
                    onChange={(event) => onScopeChange({ include: event.target.value })}
                    spellCheck={false}
                  />
                </div>
              </label>
              <label>
                <h4>files to exclude</h4>
                <div className="search-box__field">
                  <input
                    placeholder="e.g. *.ts, src/**/exclude"
                    aria-label="files to exclude"
                    value={exclude}
                    onChange={(event) => onScopeChange({ exclude: event.target.value })}
                    spellCheck={false}
                  />
                  <span className="search-box__controls">
                    <Toggle
                      on={useExcludeSettings}
                      label="Use Exclude Settings and Ignore Files"
                      onClick={() => onUseExcludeSettingsChange(!useExcludeSettings)}
                    >
                      <Filter size={12} strokeWidth={1.75} />
                    </Toggle>
                  </span>
                </div>
              </label>
            </div>
          )}
        </div>
      </div>

      {on ? (
        <>
          <div className="search-results" role="tree" aria-label={query ? `Search: ${query}` : 'Search'} tabIndex={0} ref={resultsRef} onKeyDown={onResultsKeyDown}>
            {searching && <div className="search-results__progress" role="progressbar" aria-label="Searching" />}
            {replaced ? (
              <p className="search-results__message">{replaced}</p>
            ) : outcome ? (
              <>
                {matches.length === 0 ? (
                  <p className="search-results__message">
                    {noResultsMessage(include, exclude)}
                    {scoped ? (
                      // As VS Code searches again: with no pattern, so in every file.
                      <button type="button" className="search-results__link" onClick={() => onScopeChange({ include: '', exclude: '' })}>Search again in all files</button>
                    ) : (
                      <button type="button" className="search-results__link" onClick={onOpenSettings}>Open Settings</button>
                    )}
                  </p>
                ) : (
                  <p className="search-results__message">
                    {resultCountMessage(matches.length, fileCount)}
                    {!useExcludeSettings && ' - exclude settings and ignore files are disabled ('}
                    {!useExcludeSettings && (
                      // The rows where the toggle is show again, as VS Code opens them.
                      <button type="button" className="search-results__link" title="Use Exclude Settings and Ignore Files" onClick={() => { patchSettings({ detailsOpen: true }); onUseExcludeSettingsChange(true); }}>enable</button>
                    )}
                    {!useExcludeSettings && ')'}
                    {' - '}
                    <button type="button" className="search-results__link" title="Copy current search results to an editor (Alt+Enter)" onClick={onOpenInEditor}>Open in editor</button>
                    {' - '}
                    <button type="button" className="search-results__link" title="Search with AI (Ctrl+I)" onClick={onSearchWithAi}>Search with AI</button>
                  </p>
                )}
                {outcome.limitHit && (
                  <p className="search-results__warning">
                    <TriangleAlert size={13} strokeWidth={1.5} />
                    {LIMIT_HIT_MESSAGE}
                  </p>
                )}
              </>
            ) : null}
            {rows.map(renderRow)}
            {outcome && matches.length > 0 && rows.length === 0 && (
              <p className="search-results__message">Everything is collapsed.</p>
            )}
          </div>
        </>
      ) : (
        children
      )}

      {askReplaceAll && (
        <ReplaceAllDialog
          question={replaceAllQuestion(matches.length, fileCount, replace)}
          onReplace={() => void confirmReplaceAll()}
          onClose={() => setAskReplaceAll(false)}
        />
      )}
    </div>
  );
}

/** "Replace All", asked before it is done, as VS Code asks. Over the whole application. */
function ReplaceAllDialog({ question, onReplace, onClose }: { question: string; onReplace: () => void; onClose: () => void }) {
  useEffect(() => {
    const root = document.getElementById('root');
    if (root) root.inert = true;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      if (root) root.inert = false;
      window.removeEventListener('keydown', onKey, true);
    };
  }, [onClose]);
  return createPortal(
    <div className="search-dialog" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="search-dialog__card" role="dialog" aria-modal="true" aria-labelledby="search-dialog-title">
        <h2 id="search-dialog-title">Replace All</h2>
        <p>{question}</p>
        <div className="search-dialog__actions">
          <button type="button" className="primary-button" autoFocus onClick={onReplace}>Replace</button>
          <button type="button" className="outline-button" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
