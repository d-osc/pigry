/** The writing desk: the chapters on the left (reorder, add, delete) and one page in the middle — the chapter title, its text
 * and a note for the author. Every edit goes into the novel through `update`; the screen saves the file. */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent as ReactDragEvent } from 'react';
import { ArrowDown, ArrowUp, Check, Circle, Plus, Trash2 } from 'lucide-react';
import { CHAPTER_STATE_LABEL, chapterNumber, chapterStats, chapterText, compactCount, countText, formatCount, moveChapter, newChapter, nextChapterTitle, nowIso, paragraphs, removeChapter, type Chapter, type ChapterState, type Novel } from './novel';

/** Applies a change to a copy of the novel (the screen saves it); false when `fn` threw. */
export type Update = (fn: (novel: Novel) => void, undoText?: string) => boolean;

interface WriterProps {
  novel: Novel;
  chapterId: string | null;
  /** Grows when the novel was replaced from disk (an agent's edit): the page then shows the file, not the typing before it. */
  revision: number;
  onChapter: (id: string | null) => void;
  update: Update;
  onSave: () => void;
  onHelp: () => void;
}

export function NovelWriter({ novel, chapterId, revision, onChapter, update, onSave, onHelp }: WriterProps) {
  const root = useRef<HTMLDivElement | null>(null);
  /** The chapter being dragged (for the handlers) and the same for the row that is drawn with it. */
  const drag = useRef<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; after: boolean } | null>(null);
  const chapter = novel.chapters.find((c) => c.id === chapterId) ?? null;

  const add = (): void => {
    const created = newChapter({ title: nextChapterTitle(novel) }, nowIso());
    if (update((n) => { n.chapters.push(created); })) onChapter(created.id);
  };
  /** Removes a chapter. The page keeps the chapter it shows, unless that was the one removed: it then opens its neighbour
   * (the one after it, else the one before). */
  const remove = (id: string): void => {
    const at = chapterNumber(novel, id) - 1;
    const next = chapterId && chapterId !== id ? chapterId : novel.chapters[at + 1]?.id ?? novel.chapters[at - 1]?.id ?? null;
    if (update((n) => { removeChapter(n, id); }, 'Chapter deleted')) onChapter(next);
  };
  const step = (id: string, by: -1 | 1): void => {
    const to = chapterNumber(novel, id) + by;
    if (to >= 1 && to <= novel.chapters.length) update((n) => { moveChapter(n, id, to); });
  };
  const setState = (id: string, state: ChapterState): void => { update((n) => {
    const c = n.chapters.find((x) => x.id === id);
    if (!c) return;
    c.state = state; c.updated = nowIso(); c.by = 'user';
  }); };

  // Ctrl+S saves now, Ctrl+/ lists the shortcuts, Alt+N adds a chapter.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      if (!el?.isConnected) return;
      const target = e.target as HTMLElement | null;
      if (target && target !== document.body && !el.contains(target)) return;
      if (document.querySelector('.dc-modal__scrim, .shortcut-help__scrim')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 's') { e.preventDefault(); e.stopPropagation(); onSave(); }
      else if (mod && key === '/') { e.preventDefault(); e.stopPropagation(); onHelp(); }
      else if (e.altKey && !mod && key === 'n') { e.preventDefault(); e.stopPropagation(); add(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const dragProps = (c: Chapter) => ({
    onDragStart: (e: ReactDragEvent<HTMLLIElement>) => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/x-pigry-novel-chapter', c.id);
      drag.current = c.id;
      setDragging(c.id);
    },
    onDragEnd: () => { drag.current = null; setDragging(null); setDrop(null); },
    onDragOver: (e: ReactDragEvent<HTMLLIElement>) => {
      const from = drag.current;
      if (!from || from === c.id) return;
      e.preventDefault();
      const box = e.currentTarget.getBoundingClientRect();
      const after = e.clientY > box.top + box.height / 2;
      if (drop?.id !== c.id || drop.after !== after) setDrop({ id: c.id, after });
    },
    onDrop: (e: ReactDragEvent<HTMLLIElement>) => {
      e.preventDefault();
      const from = drag.current;
      const to = drop;
      drag.current = null;
      setDragging(null);
      setDrop(null);
      if (from && to && from !== to.id) {
        const position = chapterNumber(novel, to.id) + (to.after ? 1 : 0);
        update((n) => { moveChapter(n, from, position); });
      }
    },
  });

  return (
    <div className="nv-writer" ref={root} data-testid="novel-writer">
      <nav className="nv-chapters" aria-label="Chapters">
        <div className="nv-chapters__head">
          <span className="nv-chapters__label">Chapters<span className="nv-chapters__count">{novel.chapters.length}</span></span>
          <button type="button" className="nv-chapters__add" onClick={add} title="Add chapter (Alt+N)"><Plus size={14} /> Add chapter</button>
        </div>
        {novel.chapters.length === 0 ? (
          <p className="nv-chapters__none">No chapters yet.</p>
        ) : (
          <ol className="nv-chapters__list">
            {novel.chapters.map((c, i) => {
              const on = c.id === chapterId;
              return (
                <li key={c.id} draggable className={`nv-chapters__row${on ? ' nv-chapters__row--on' : ''}${dragging === c.id ? ' nv-chapters__row--dragging' : ''}${drop?.id === c.id ? ` nv-chapters__row--drop-${drop.after ? 'after' : 'before'}` : ''}`} {...dragProps(c)}>
                  <button type="button" className="nv-chapters__main" aria-current={on ? 'true' : undefined} aria-label={`Chapter ${i + 1}: ${c.title.trim() || 'Untitled'}`} onClick={() => onChapter(c.id)}>
                    <span className="nv-chapters__num">{i + 1}</span>
                    <span className={`nv-chapters__state nv-chapters__state--${c.state}`} title={CHAPTER_STATE_LABEL[c.state]} aria-hidden="true">{c.state === 'final' ? <Check size={11} /> : <Circle size={11} />}</span>
                    <span className="nv-chapters__title">{c.title.trim() || 'Untitled'}</span>
                    <span className="nv-chapters__words">{compactCount(chapterStats(c).words)}</span>
                  </button>
                  <span className="nv-chapters__tools">
                    <button type="button" aria-label={`Move chapter ${i + 1} up`} title="Move up" disabled={i === 0} onClick={() => step(c.id, -1)}><ArrowUp size={13} /></button>
                    <button type="button" aria-label={`Move chapter ${i + 1} down`} title="Move down" disabled={i === novel.chapters.length - 1} onClick={() => step(c.id, 1)}><ArrowDown size={13} /></button>
                    <button type="button" aria-label={`Delete chapter ${i + 1}`} title="Delete chapter" className="nv-chapters__delete" onClick={() => remove(c.id)}><Trash2 size={13} /></button>
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </nav>
      {chapter ? (
        <ChapterEditor key={`${chapter.id}:${revision}`} chapter={chapter} update={update} setState={setState} />
      ) : (
        <div className="nv-page nv-page--empty">
          <p>{novel.chapters.length ? 'No chapter selected' : 'This novel has no chapters yet'}</p>
          <button type="button" className="primary-button" onClick={add}><Plus size={14} /> Add chapter</button>
        </div>
      )}
    </div>
  );
}

interface EditorProps {
  chapter: Chapter;
  update: Update;
  setState: (id: string, state: ChapterState) => void;
}

/** One chapter as a page. The text being typed is kept here (a half-typed line must not be trimmed away under the caret);
 * every change is also written into the novel as paragraphs. */
function ChapterEditor({ chapter, update, setState }: EditorProps) {
  const [title, setTitle] = useState(chapter.title);
  const [text, setText] = useState(() => chapterText(chapter));
  const [note, setNote] = useState(chapter.note ?? '');
  const [noteOpen, setNoteOpen] = useState(!!chapter.note);
  const area = useRef<HTMLTextAreaElement | null>(null);
  const stats = useMemo(() => countText(paragraphs(text)), [text]);

  // The page grows with its text: the area takes the height of its content, so the page scrolls, not the box.
  const resize = useCallback(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useLayoutEffect(resize, [text, resize]);

  const edit = (fn: (c: Chapter) => void): void => { update((n) => {
    const c = n.chapters.find((x) => x.id === chapter.id);
    if (!c) return;
    fn(c);
    c.updated = nowIso();
    c.by = 'user';
  }); };

  return (
    <section className="nv-page" aria-label={`Chapter: ${title.trim() || 'Untitled'}`} data-testid="novel-page">
      <div className="nv-page__paper">
        <input className="nv-page__title" aria-label="Chapter title" placeholder="Chapter title" value={title} onChange={(e) => { setTitle(e.target.value); edit((c) => { c.title = e.target.value; }); }} />
        <div className="nv-page__meta">
          <button type="button" className={`nv-state nv-state--${chapter.state}`} aria-pressed={chapter.state === 'final'} title={chapter.state === 'final' ? 'Mark as draft' : 'Mark as final — a chapter you have reread'}
            onClick={() => setState(chapter.id, chapter.state === 'final' ? 'draft' : 'final')}>
            {chapter.state === 'final' ? <Check size={12} /> : <Circle size={12} />}{CHAPTER_STATE_LABEL[chapter.state]}
          </button>
          <button type="button" className="nv-page__note-toggle" aria-expanded={noteOpen} onClick={() => setNoteOpen((open) => !open)}>{noteOpen ? 'Hide note' : 'Note'}</button>
        </div>
        <textarea ref={area} className="nv-page__text" aria-label="Chapter text" spellCheck
          placeholder="Start writing. One paragraph per line; a line with only *** is a scene break."
          value={text} onChange={(e) => { setText(e.target.value); edit((c) => { c.body = paragraphs(e.target.value); }); }} />
        {noteOpen && (
          <label className="nv-page__note">
            <span>Note for yourself — the reader does not show it</span>
            <textarea className="nv-page__note-text" aria-label="Chapter note" rows={3} value={note}
              onChange={(e) => { setNote(e.target.value); edit((c) => { if (e.target.value.trim()) c.note = e.target.value; else delete c.note; }); }} />
          </label>
        )}
        <footer className="nv-page__foot" role="status" aria-label="Words in this chapter" data-testid="chapter-stats">
          <strong>{formatCount(stats.words)}</strong> words · {formatCount(stats.characters)} characters · {stats.paragraphs} paragraphs · about {stats.minutes} min
        </footer>
      </div>
    </section>
  );
}
