/** The reader: one chapter on a page with nothing else on it. Contents and the text settings open over the page, ← and → turn
 * the chapters, and the place in the book is kept as the page is scrolled. */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowLeft, ArrowRight, List, Pencil, X } from 'lucide-react';
import { chapterNumber, isSceneBreak, readPercent, type Chapter, type Novel, type ReadPosition } from './novel';
import {
  READER_SIZE, readReaderSettings, writeReaderSettings,
  type ReaderFont, type ReaderLeading, type ReaderSettings, type ReaderTheme, type ReaderWidth,
} from './novelPrefs';

interface ReaderProps {
  novel: Novel;
  chapterId: string | null;
  /** Where this novel was left: the chapter opens at the same paragraph. */
  position: ReadPosition | null | undefined;
  onChapter: (id: string) => void;
  onPosition: (position: ReadPosition) => void;
  onBack: () => void;
  onWrite: () => void;
}

type Option<T extends string> = { id: T; label: string; swatch?: string };
const LEADING: Option<ReaderLeading>[] = [{ id: 'compact', label: 'Compact' }, { id: 'normal', label: 'Normal' }, { id: 'relaxed', label: 'Relaxed' }];
const WIDTH: Option<ReaderWidth>[] = [{ id: 'narrow', label: 'Narrow' }, { id: 'medium', label: 'Medium' }, { id: 'wide', label: 'Wide' }];
const FONT: Option<ReaderFont>[] = [{ id: 'sans', label: 'Sans' }, { id: 'serif', label: 'Serif' }];
const THEME: Option<ReaderTheme>[] = [
  { id: 'auto', label: 'Auto', swatch: 'conic-gradient(#ffffff 0 50%, #1f1f1f 50% 100%)' },
  { id: 'paper', label: 'Paper', swatch: '#fffdf8' },
  { id: 'sepia', label: 'Sepia', swatch: '#f4e8d3' },
  { id: 'night', label: 'Night', swatch: '#17181c' },
];

export function NovelReader({ novel, chapterId, position, onChapter, onPosition, onBack, onWrite }: ReaderProps) {
  const root = useRef<HTMLDivElement | null>(null);
  const chapter = novel.chapters.find((c) => c.id === chapterId) ?? novel.chapters[0] ?? null;
  const number = chapter ? chapterNumber(novel, chapter.id) : 0;
  const [tocOpen, setTocOpen] = useState(false);
  const [typeOpen, setTypeOpen] = useState(false);
  const [settings, setSettings] = useState<ReaderSettings>(() => readReaderSettings());
  const set = (patch: Partial<ReaderSettings>): void => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      writeReaderSettings(next);
      return next;
    });
  };
  const go = (to: number): void => {
    const target = novel.chapters[to - 1];
    if (target) onChapter(target.id);
  };

  // ← and → turn the chapter, C opens the contents, Escape closes what is open or goes back.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = root.current;
      if (!el?.isConnected) return;
      const target = e.target as HTMLElement | null;
      if (target && target !== document.body && !el.contains(target)) return;
      if (target?.closest('input, textarea, select') || document.querySelector('.dc-modal__scrim, .shortcut-help__scrim')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(number - 1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); go(number + 1); }
      else if (e.key.toLowerCase() === 'c') { e.preventDefault(); setTocOpen((open) => !open); }
      else if (e.key === 'Escape') {
        if (tocOpen || typeOpen) { e.preventDefault(); e.stopPropagation(); setTocOpen(false); setTypeOpen(false); }
        else onBack();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // A press outside the text settings closes them.
  useEffect(() => {
    if (!typeOpen) return;
    const onDown = (e: PointerEvent) => { if (!(e.target as Element | null)?.closest('.nv-type, [aria-label="Text settings"]')) setTypeOpen(false); };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [typeOpen]);

  const percent = readPercent(novel, chapter && position?.chapter === chapter.id ? position : chapter ? { chapter: chapter.id, paragraph: 1 } : null);

  return (
    <div className="nv-reader" ref={root} data-testid="novel-reader" data-nv-theme={settings.theme} data-nv-font={settings.font} data-nv-leading={settings.leading} data-nv-width={settings.width}
      style={{ '--nv-size': `${settings.size}px` } as CSSProperties}>
      <header className="nv-reader__bar">
        <div className="nv-reader__side">
          <button type="button" className="nv-rbtn" aria-label="Back to the shelf" title="Back to the shelf (Esc)" onClick={onBack}><ArrowLeft size={17} /></button>
          <button type="button" className="nv-rbtn" aria-label="Contents" title="Contents (C)" aria-expanded={tocOpen} onClick={() => { setTocOpen((open) => !open); setTypeOpen(false); }}><List size={17} /></button>
        </div>
        <span className="nv-reader__where" role="status" data-testid="reader-position">{chapter ? `Chapter ${number} of ${novel.chapters.length} · ${percent}%` : 'No chapters'}</span>
        <div className="nv-reader__side">
          <button type="button" className="nv-rbtn nv-rbtn--text" aria-label="Text settings" title="Text settings" aria-expanded={typeOpen} onClick={() => { setTypeOpen((open) => !open); setTocOpen(false); }}>Aa</button>
          <button type="button" className="nv-rbtn" aria-label="Write" title="Write" onClick={onWrite}><Pencil size={16} /></button>
        </div>
      </header>
      {chapter ? (
        <ReaderPage key={chapter.id} novel={novel} chapter={chapter} number={number} total={novel.chapters.length} position={position} onPosition={onPosition}
          onPrevious={() => go(number - 1)} onNext={() => go(number + 1)} />
      ) : (
        <p className="nv-reader__empty">This novel has no chapters yet.</p>
      )}
      {tocOpen && (
        <nav className="nv-toc" aria-label="Contents" data-testid="reader-contents">
          <div className="nv-toc__head">
            <span>Contents</span>
            <button type="button" className="nv-rbtn" aria-label="Close contents" onClick={() => setTocOpen(false)}><X size={16} /></button>
          </div>
          <p className="nv-toc__book">{novel.title.trim()}{novel.author.trim() ? ` · ${novel.author.trim()}` : ''}</p>
          <ol className="nv-toc__list">
            {novel.chapters.map((c, i) => (
              <li key={c.id}>
                <button type="button" className={`nv-toc__item${c.id === chapter?.id ? ' nv-toc__item--on' : ''}`} aria-current={c.id === chapter?.id ? 'true' : undefined}
                  onClick={() => { onChapter(c.id); setTocOpen(false); }}>
                  <span className="nv-toc__num">{i + 1}</span>
                  <span className={`nv-toc__state nv-toc__state--${c.state}`} title={c.state === 'final' ? 'Final' : 'Draft'} aria-label={c.state === 'final' ? 'Final' : 'Draft'} />
                  <span className="nv-toc__title">{c.title.trim() || 'Untitled'}</span>
                </button>
              </li>
            ))}
          </ol>
        </nav>
      )}
      {typeOpen && (
        <div className="nv-type" role="dialog" aria-label="Text settings" data-testid="reader-settings">
          <div className="nv-type__row">
            <span className="nv-type__label">Font size</span>
            <div className="nv-type__size">
              <button type="button" aria-label="Smaller text" disabled={settings.size <= READER_SIZE.min} onClick={() => set({ size: settings.size - 1 })}>−</button>
              <span aria-live="polite">{settings.size}</span>
              <button type="button" aria-label="Larger text" disabled={settings.size >= READER_SIZE.max} onClick={() => set({ size: settings.size + 1 })}>+</button>
            </div>
          </div>
          <TypeOptions label="Line spacing" options={LEADING} value={settings.leading} onPick={(id) => set({ leading: id })} />
          <TypeOptions label="Width" options={WIDTH} value={settings.width} onPick={(id) => set({ width: id })} />
          <TypeOptions label="Type" options={FONT} value={settings.font} onPick={(id) => set({ font: id })} />
          <TypeOptions label="Paper" options={THEME} value={settings.theme} onPick={(id) => set({ theme: id })} />
        </div>
      )}
    </div>
  );
}

function TypeOptions<T extends string>({ label, options, value, onPick }: { label: string; options: Option<T>[]; value: T; onPick: (id: T) => void }) {
  return (
    <div className="nv-type__row">
      <span className="nv-type__label">{label}</span>
      <div className="nv-type__choices" role="radiogroup" aria-label={label}>
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} aria-label={o.label} title={o.label}
            className={`nv-type__choice${value === o.id ? ' nv-type__choice--on' : ''}`} onClick={() => onPick(o.id)}>
            {o.swatch && <span className="nv-type__swatch" style={{ '--nv-swatch': o.swatch } as CSSProperties} aria-hidden="true" />}
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

interface PageProps {
  novel: Novel;
  chapter: Chapter;
  number: number;
  total: number;
  position: ReadPosition | null | undefined;
  onPosition: (position: ReadPosition) => void;
  onPrevious: () => void;
  onNext: () => void;
}

/** The chapter on its page. It opens where the reader left this chapter (or at its start) and reports the first paragraph in
 * view while the page is scrolled. */
function ReaderPage({ novel, chapter, number, total, position, onPosition, onPrevious, onNext }: PageProps) {
  const article = useRef<HTMLElement | null>(null);
  const report = useRef<ReadPosition | null>(null);
  // Where this chapter opens: the paragraph the reader left it at (kept from the first render — the page scrolls on its own after).
  const [startAt] = useState(() => (position?.chapter === chapter.id ? position.paragraph : 0));

  useLayoutEffect(() => {
    const scroller = article.current?.closest<HTMLElement>('.nv-reader');
    if (!scroller) return;
    const wanted = startAt ? scroller.querySelector<HTMLElement>(`[data-p="${startAt - 1}"]`) : null;
    if (wanted) wanted.scrollIntoView({ block: 'start' });
    else scroller.scrollTop = 0;
  }, [chapter.id, startAt]);

  // The first paragraph under the top of the page, at most once a frame; the reader is told only when it changes.
  useEffect(() => {
    const scroller = article.current?.closest<HTMLElement>('.nv-reader');
    if (!scroller) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const paragraphs = article.current?.querySelectorAll<HTMLElement>('[data-p]');
      if (!paragraphs?.length) return;
      const top = scroller.getBoundingClientRect().top + 72;
      let first = paragraphs.length;
      for (const p of paragraphs) {
        first = Number(p.dataset.p);
        if (p.getBoundingClientRect().bottom > top) break;
      }
      const next: ReadPosition = { chapter: chapter.id, paragraph: Math.min(paragraphs.length, first + 1) };
      if (report.current?.paragraph !== next.paragraph) {
        report.current = next;
        onPosition(next);
      }
    };
    const onScroll = () => { if (!frame) frame = window.requestAnimationFrame(measure); };
    measure();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => { scroller.removeEventListener('scroll', onScroll); window.cancelAnimationFrame(frame); };
  }, [chapter.id, onPosition]);

  return (
    <article className="nv-reader__page" ref={article} aria-label={`Chapter ${number}: ${chapter.title.trim() || 'Untitled'}`}>
      <p className="nv-reader__book">{novel.title.trim()}{novel.author.trim() ? ` · ${novel.author.trim()}` : ''}</p>
      <h1 className="nv-reader__title">{chapter.title.trim() || 'Untitled'}</h1>
      {chapter.body.length === 0 && <p className="nv-reader__empty">This chapter is empty.</p>}
      {chapter.body.map((p, i) => (isSceneBreak(p)
        ? <p key={i} data-p={i} className="nv-reader__scene" aria-hidden="true">❖</p>
        : <p key={i} data-p={i} className="nv-reader__para">{p}</p>))}
      <nav className="nv-reader__turn" aria-label="Turn the chapter">
        <button type="button" className="nv-turn" disabled={number <= 1} onClick={onPrevious}><ArrowLeft size={15} /> Previous chapter</button>
        <button type="button" className="nv-turn" disabled={number >= total} onClick={onNext}>Next chapter <ArrowRight size={15} /></button>
      </nav>
    </article>
  );
}
