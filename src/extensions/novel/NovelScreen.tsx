/** The Novel Maker menu: the shelf of the novels in the workspace, and one novel at its writing desk or in its reader. Every
 * change is saved after a short pause, and an agent's edit of the open novel is shown at once. */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpenText, Check, Download, Info, Plus, Search, Trash2, Upload, X } from 'lucide-react';
import { ShortcutHelp, type ShortcutGroup } from '../../app/ShortcutHelp';
import { useRepository } from '../../hooks/useRepository';
import { getFileTree } from '../../lib/tauriClient';
import { refKey } from '../../lib/ownedFiles';
import { chapterName, chapterNumber, cloneNovel, compactCount, emptyNovel, newChapter, novelStats, nowIso, readPercent, scriptOf, STATUSES, type Novel, type NovelStats, type NovelStatus, type ReadPosition } from './novel';
import {
  NOVELS_CHANGED, NOVELS_OPEN, freshNovelRef, loadNovel, loadShelf, novelPath, refOf, registerNovelFlush, removeNovel, saveNovel, setOpenNovel, takePendingOpenNovel,
  type BookView, type LoadedNovel, type NovelChange, type NovelOpenRequest,
} from './novelStore';
import { readLastNovel, readProgress, readViews, writeLastNovel, writeProgress, writeView } from './novelPrefs';
import { NovelWriter, type Update } from './NovelWriter';
import { NovelReader } from './NovelReader';
import { BookCover, DetailsDialog, ExportDialog, NewNovelDialog, StatusChip, type NewNovel } from './NovelParts';
import { ImportDialog } from './NovelImport';
import './NovelScreen.css';

type ShelfItem = LoadedNovel & { stats: NovelStats };
type Dialog = 'new' | 'import' | 'details' | 'export' | 'help' | null;
interface Snack { text: string; undo: Novel }

const SAVE_DELAY = 700;
const IMPORTABLE = /\.(txt|md|markdown|epub)$/i;
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const SHORTCUTS: ShortcutGroup[] = [
  { title: 'Shelf', items: [{ keys: '/', label: 'Search' }] },
  { title: 'Writing desk', items: [{ keys: 'Alt+N', label: 'Add chapter' }, { keys: 'Ctrl+S', label: 'Save now' }, { keys: 'Ctrl+/', label: 'This list' }] },
  { title: 'Reader', items: [{ keys: '← / →', label: 'Previous / next chapter' }, { keys: 'C', label: 'Contents' }, { keys: 'Esc', label: 'Close what is open, or go back to the shelf' }] },
];

export function NovelScreen() {
  const { notify } = useRepository();
  const [shelf, setShelf] = useState<ShelfItem[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready'>('loading');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<NovelStatus | ''>('');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [view, setView] = useState<BookView>('write');
  const [novel, setNovel] = useState<Novel | null>(null);
  const [chapterId, setChapterId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirtyTick, setDirtyTick] = useState(0);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [snack, setSnack] = useState<Snack | null>(null);
  const [progress, setProgress] = useState<Record<string, ReadPosition>>(() => readProgress());
  const [candidates, setCandidates] = useState<string[]>([]);

  const novelRef = useRef<Novel | null>(null);
  const keyRef = useRef<string | null>(null);
  const dirtyRef = useRef(false);
  /** The novel whose file this screen is writing right now (its own change event needs no reload). */
  const ownSave = useRef<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const lastPosition = useRef<ReadPosition | null>(null);
  const chapterRef = useRef<string | null>(null);

  /* ---------- changes and saving ---------- */

  const markDirty = useCallback(() => { dirtyRef.current = true; setDirty(true); setDirtyTick((t) => t + 1); }, []);
  const saveNow = useCallback(async () => {
    const current = keyRef.current, draft = novelRef.current;
    if (!current || !draft || !dirtyRef.current) return;
    dirtyRef.current = false;
    setSaving(true);
    ownSave.current = current;
    try { await saveNovel(refOf(current), draft, 'editor'); setDirty(dirtyRef.current); }
    catch (error) { dirtyRef.current = true; notify(`Could not save the novel: ${message(error)}`, 'error'); }
    finally { ownSave.current = null; setSaving(false); }
  }, [notify]);
  useEffect(() => {
    if (!dirtyTick) return;
    const timer = window.setTimeout(() => { void saveNow(); }, SAVE_DELAY);
    return () => window.clearTimeout(timer);
  }, [dirtyTick, saveNow]);
  useEffect(() => registerNovelFlush(saveNow), [saveNow]);
  useEffect(() => () => {
    // Leaving the menu: what was typed last is still written.
    const current = keyRef.current, draft = novelRef.current;
    if (current && draft && dirtyRef.current) void saveNovel(refOf(current), draft, 'editor').catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!snack) return;
    const timer = window.setTimeout(() => setSnack(null), 6000);
    return () => window.clearTimeout(timer);
  }, [snack]);
  useEffect(() => { writeProgress(progress); }, [progress]);

  /** Applies a change to a copy of the open novel; false (and nothing changed) when `fn` throws. */
  const update = useCallback<Update>((fn, undoText) => {
    const base = novelRef.current;
    if (!base) return false;
    const next = cloneNovel(base);
    try { fn(next); }
    catch (error) { notify(message(error), 'error'); return false; }
    next.updated = nowIso(); next.by = 'user';
    novelRef.current = next;
    setNovel(next);
    markDirty();
    if (undoText) setSnack({ text: undoText, undo: base });
    return true;
  }, [notify, markDirty]);

  /* ---------- the shelf ---------- */

  const refreshShelf = useCallback(async () => {
    try { setShelf(await loadShelf()); }
    catch { setShelf([]); }
  }, []);

  /* ---------- opening a novel ---------- */

  /** Shows the novel `nextKey` — at a chapter, in a view; without a view the one it was last shown in. What is open now is saved first. */
  const openBook = useCallback(async (nextKey: string, options: { chapter?: string | null; view?: BookView } = {}) => {
    await saveNow();
    try {
      const loaded = await loadNovel(refOf(nextKey));
      const wanted = options.view ?? readViews()[nextKey] ?? (loaded.novel.chapters.some((c) => c.state === 'draft') ? 'write' : 'read');
      const has = (id: string | null | undefined): id is string => !!id && loaded.novel.chapters.some((c) => c.id === id);
      const saved = readProgress()[nextKey];
      const chapter = has(options.chapter) ? options.chapter
        : wanted === 'read' ? (has(saved?.chapter) ? saved.chapter : loaded.novel.chapters[0]?.id ?? null)
        : loaded.novel.chapters[loaded.novel.chapters.length - 1]?.id ?? null;
      keyRef.current = nextKey;
      novelRef.current = loaded.novel;
      lastPosition.current = null;
      dirtyRef.current = false;
      setDirty(false);
      setKey(nextKey);
      setNovel(loaded.novel);
      setChapterId(chapter);
      setView(wanted);
      setRevision((r) => r + 1);
      setSnack(null);
      writeLastNovel(nextKey);
      writeView(nextKey, wanted);
      if (loaded.warnings.length) notify(`The novel was opened with ${loaded.warnings.length} repaired issue(s).`);
    } catch (error) {
      notify(`Could not open the novel: ${message(error)}`, 'error');
    }
  }, [notify, saveNow]);

  const closeBook = useCallback(async () => {
    await saveNow();
    // A save that failed leaves the novel open, so nothing typed is left behind.
    if (dirtyRef.current) return;
    keyRef.current = null; novelRef.current = null;
    dirtyRef.current = false;
    setDirty(false); setKey(null); setNovel(null); setChapterId(null); setSnack(null);
    await refreshShelf();
  }, [saveNow, refreshShelf]);

  const setBookView = useCallback((next: BookView) => {
    setView(next);
    if (keyRef.current) writeView(keyRef.current, next);
  }, []);

  // The shelf, then the novel that was open last (where its reader or writer left off).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      let items: ShelfItem[] = [];
      try { items = await loadShelf(); } catch { /* no workspace yet */ }
      if (cancelled) return;
      setShelf(items);
      setPhase('ready');
      const request = takePendingOpenNovel();
      const keys = items.map((item) => item.key);
      const last = readLastNovel();
      if (request && keys.includes(request.key)) await openBook(request.key, { chapter: request.chapter, view: request.view });
      else if (request) notify(`The novel "${request.key}" is no longer in this workspace.`, 'error');
      else if (last && keys.includes(last)) await openBook(last);
    })();
    return () => { cancelled = true; };
  }, [openBook, notify]);

  // A novel changed on disk, or an agent asks to show one.
  useEffect(() => { chapterRef.current = chapterId; }, [chapterId]);
  useEffect(() => {
    const onChanged = (event: Event) => {
      const change = (event as CustomEvent<NovelChange>).detail;
      void refreshShelf();
      if (change.key !== keyRef.current) return;
      if (change.deleted) {
        keyRef.current = null; novelRef.current = null; dirtyRef.current = false;
        writeLastNovel(null);
        setDirty(false); setKey(null); setNovel(null); setChapterId(null); setSnack(null);
        return;
      }
      // The agent tools flush the editor before they read, so nothing typed is lost by showing the file.
      if (change.source === 'editor' && ownSave.current === change.key) return;
      dirtyRef.current = false;
      void openBook(change.key, { chapter: chapterRef.current, view });
    };
    const onOpen = (event: Event) => {
      const request = (event as CustomEvent<NovelOpenRequest>).detail;
      takePendingOpenNovel();
      void openBook(request.key, { chapter: request.chapter, view: request.view });
    };
    window.addEventListener(NOVELS_CHANGED, onChanged);
    window.addEventListener(NOVELS_OPEN, onOpen);
    return () => { window.removeEventListener(NOVELS_CHANGED, onChanged); window.removeEventListener(NOVELS_OPEN, onOpen); };
  }, [openBook, refreshShelf, view]);

  // What the agent panel says is open.
  useEffect(() => {
    if (!key || !novel) { setOpenNovel(null); return; }
    const number = chapterNumber(novel, chapterId);
    setOpenNovel({ key, view, chapter: number ? `chapter ${number} "${novel.chapters[number - 1].title.trim() || 'Untitled'}"` : null });
  }, [key, novel, chapterId, view]);
  useEffect(() => () => setOpenNovel(null), []);

  /* ---------- starting and removing novels ---------- */

  const store = async (draft: Novel, view: BookView): Promise<void> => {
    // The change event brings the new novel to the shelf.
    const ref = await freshNovelRef(draft.title);
    await saveNovel(ref, draft, 'editor');
    await openBook(refKey(ref), { view });
  };
  const createNovel = async ({ title, author, genres }: NewNovel): Promise<void> => {
    setDialog(null);
    try {
      const now = nowIso();
      const draft = emptyNovel({ title, author, genres }, now);
      draft.chapters.push(newChapter({ title: chapterName(1, scriptOf(title)) }, now));
      await store(draft, 'write');
    } catch (error) { notify(`Could not create the novel: ${message(error)}`, 'error'); }
  };
  const importNovel = async (draft: Novel): Promise<void> => {
    setDialog(null);
    try { await store(draft, 'read'); } catch (error) { notify(`Could not import the novel: ${message(error)}`, 'error'); }
  };
  const deleteNovel = async (target: string): Promise<void> => {
    setConfirmDelete(null);
    try {
      await removeNovel(refOf(target));
      if (readLastNovel() === target) writeLastNovel(null);
    } catch (error) { notify(`Could not delete the novel: ${message(error)}`, 'error'); }
  };
  const openImport = (): void => {
    setDialog('import');
    void getFileTree().then((tree) => setCandidates(tree.entries.filter((path) => IMPORTABLE.test(path))), () => setCandidates([]));
  };

  /* ---------- reading position ---------- */

  const onPosition = useCallback((position: ReadPosition) => {
    if (!key) return;
    if (lastPosition.current?.chapter === position.chapter && lastPosition.current.paragraph === position.paragraph) return;
    lastPosition.current = position;
    setProgress((current) => ({ ...current, [key]: position }));
  }, [key]);

  /* ---------- the shelf on screen ---------- */

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return shelf
      .filter(({ novel: n }) => (!status || n.status === status) && (!needle || `${n.title}\n${n.author}\n${n.genres.join(' ')}`.toLowerCase().includes(needle)))
      .sort((a, b) => (a.key === key ? -1 : b.key === key ? 1 : b.novel.updated.localeCompare(a.novel.updated)));
  }, [shelf, query, status, key]);

  // "/" searches the shelf.
  useEffect(() => {
    if (key) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]') || target?.closest('.ai-panel') || document.querySelector('.dc-modal__scrim, .shortcut-help__scrim')) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [key]);

  /* ---------- book view ---------- */

  const stats = useMemo(() => (novel ? novelStats(novel) : null), [novel]);
  const saveState = saving ? 'Saving…' : dirty ? 'Unsaved changes' : 'Saved';

  if (key && novel) {
    return (
      <div className="screen nv nv--book" data-testid="novel-screen">
        {view === 'read' ? (
          <NovelReader novel={novel} chapterId={chapterId} position={progress[key]} onChapter={setChapterId} onPosition={onPosition} onBack={() => void closeBook()} onWrite={() => setBookView('write')} />
        ) : (
          <>
            <header className="nv-bar nv-bar--book">
              <button type="button" className="nv-back" onClick={() => void closeBook()} aria-label="Back to the shelf"><ArrowLeft size={16} /><span>Shelf</span></button>
              <BookCover novel={novel} className="nv-cover--thumb" />
              <div className="nv-bar__titles">
                <strong className="nv-bar__title" title={novel.title}>{novel.title}</strong>
                <span className="nv-bar__sub">{novel.author.trim() ? `by ${novel.author.trim()}` : 'No author yet'} <StatusChip status={novel.status} /></span>
              </div>
              <div className="screen-tools screen-tools--compact">
                {stats && <span className="nv-bar__stats" data-testid="novel-stats">{stats.chapters} chapter{stats.chapters === 1 ? '' : 's'} · {compactCount(stats.words)} words</span>}
                <span className={`dc__save dc__save--${saving ? 'saving' : dirty ? 'dirty' : 'saved'}`} role="status">{saveState}</span>
                <div className="nv-switch" role="group" aria-label="View">
                  <button type="button" className="nv-switch__btn" aria-pressed="true" onClick={() => setBookView('write')}>Write</button>
                  <button type="button" className="nv-switch__btn" aria-pressed="false" onClick={() => setBookView('read')}>Read</button>
                </div>
                <button type="button" className="secondary-button" onClick={() => setDialog('details')}><Info size={12} /> Details</button>
                <button type="button" className="secondary-button" onClick={() => setDialog('export')}><Download size={12} /> Export</button>
                <button type="button" className="nv-ib nv-ib--square" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (Ctrl+/)" onClick={() => setDialog('help')}>?</button>
              </div>
            </header>
            <NovelWriter novel={novel} chapterId={chapterId} revision={revision} onChapter={setChapterId} update={update} onSave={() => void saveNow()} onHelp={() => setDialog('help')} />
          </>
        )}
        {dialog === 'details' && (
          <DetailsDialog novel={novel} onClose={() => setDialog(null)} onSave={(patch) => {
            const { cover, ...rest } = patch;
            update((n) => {
              Object.assign(n, rest);
              if (cover === null) delete n.cover;
              else if (cover) n.cover = cover;
            });
            setDialog(null);
          }} />
        )}
        {dialog === 'export' && <ExportDialog novel={novel} onClose={() => setDialog(null)} />}
        {dialog === 'help' && <ShortcutHelp title="Novel Maker shortcuts" groups={SHORTCUTS} onClose={() => setDialog(null)} />}
        {snack && (
          <div className="nv-snack" role="status">
            <span>{snack.text}</span>
            <button type="button" className="nv-snack__undo" onClick={() => { novelRef.current = snack.undo; setNovel(snack.undo); markDirty(); setSnack(null); }}>Undo</button>
            <button type="button" className="nv-ib" aria-label="Dismiss" onClick={() => setSnack(null)}><X size={14} /></button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="screen nv" data-testid="novel-screen">
      <header className="nv-bar">
        <BookOpenText size={20} className="nv-logo" strokeWidth={1.5} />
        <h1 className="nv-bar__heading">Novel Maker</h1>
        <div className="nv-search" role="search">
          <Search size={15} />
          <input ref={searchRef} aria-label="Search novels" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur(); } }} />
          {query && <button type="button" className="nv-ib" aria-label="Clear search" onClick={() => setQuery('')}><X size={14} /></button>}
        </div>
        <select className="dc-select nv-filter" aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value as NovelStatus | '')}>
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        <div className="screen-tools screen-tools--compact">
          <button type="button" className="secondary-button" onClick={openImport}><Upload size={12} /> Import</button>
          <button type="button" className="primary-button" onClick={() => setDialog('new')}><Plus size={12} /> New novel</button>
        </div>
      </header>
      {phase === 'loading' ? (
        <p className="nv-note">Loading novels…</p>
      ) : shown.length === 0 ? (
        <div className="nv-empty">
          <BookOpenText size={72} strokeWidth={1} />
          <p>{shelf.length ? 'No matching results.' : 'Your novels appear here'}</p>
          {!shelf.length && <span>Write a novel from its first chapter, or import a saved one — a .txt, .md or .epub file.</span>}
          <div className="nv-empty__actions">
            <button type="button" className="primary-button" onClick={() => setDialog('new')}><Plus size={12} /> New novel</button>
            <button type="button" className="outline-button" onClick={openImport}><Upload size={12} /> Import a novel</button>
          </div>
        </div>
      ) : (
        <div className="nv-shelf" data-testid="novel-shelf">
          {shown.map((item) => {
            const title = item.novel.title;
            const percent = readPercent(item.novel, progress[item.key]);
            return (
              <article key={item.key} className="nv-book" data-testid="novel-book" aria-label={title}>
                <button type="button" className="nv-book__open" aria-label={`Open ${title}`} title={novelPath(item.ref)} onClick={() => void openBook(item.key)}>
                  <BookCover novel={item.novel} />
                  <span className="nv-book__text">
                    <strong className="nv-book__title">{title}</strong>
                    <span className="nv-book__author">{item.novel.author.trim() || '\u00a0'}</span>
                    <span className="nv-book__meta"><StatusChip status={item.novel.status} />{item.stats.chapters} chapter{item.stats.chapters === 1 ? '' : 's'} · {compactCount(item.stats.words)} words</span>
                    <span className="nv-progress" role="img" aria-label={`${percent}% read`}><span className="nv-progress__fill" style={{ width: `${percent}%` }} /></span>
                  </span>
                </button>
                <div className="nv-book__actions">
                  <button type="button" className="nv-book__view" aria-label={`Read ${title}`} onClick={() => void openBook(item.key, { view: 'read' })}>Read</button>
                  <button type="button" className="nv-book__view" aria-label={`Write ${title}`} onClick={() => void openBook(item.key, { view: 'write' })}>Write</button>
                  <span className="nv-book__grow" />
                  {confirmDelete === item.key ? (
                    <>
                      <button type="button" className="nv-ib nv-ib--danger" aria-label={`Confirm delete ${title}`} title="Delete the novel and its file" onClick={() => void deleteNovel(item.key)}><Check size={14} /></button>
                      <button type="button" className="nv-ib" aria-label={`Keep ${title}`} title="Keep the novel" onClick={() => setConfirmDelete(null)}><X size={14} /></button>
                    </>
                  ) : (
                    <button type="button" className="nv-ib" aria-label={`Delete ${title}`} title="Delete novel" onClick={() => setConfirmDelete(item.key)}><Trash2 size={14} /></button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {dialog === 'new' && <NewNovelDialog onCreate={(made) => void createNovel(made)} onClose={() => setDialog(null)} />}
      {dialog === 'import' && <ImportDialog candidates={candidates} onImport={(draft) => void importNovel(draft)} onClose={() => setDialog(null)} />}
      {dialog === 'help' && <ShortcutHelp title="Novel Maker shortcuts" groups={SHORTCUTS} onClose={() => setDialog(null)} />}
    </div>
  );
}
