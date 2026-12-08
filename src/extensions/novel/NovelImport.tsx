/** "Import a novel": a file from this computer, a .txt / .md / .epub file of the workspace, or pasted text. The chapters are
 * found before anything is saved, so the person sees how many there are and fixes the title first. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Field, Modal } from '../docs/DocsDialogs';
import { countText, fileStem, formatCount, novelFromChapters, nowIso, parseGenres, splitNovelText, type ChapterDraft, type Novel, type SplitMode, type SplitResult } from './novel';
import { readEpub, type EpubBook } from './novelEpub';
import { readNovelSource, type NovelSource } from './novelStore';

type Origin = 'computer' | 'workspace' | 'paste';
const ORIGINS: Array<{ id: Origin; label: string }> = [{ id: 'computer', label: 'This computer' }, { id: 'workspace', label: 'This workspace' }, { id: 'paste', label: 'Pasted text' }];
const SPLITS: Array<{ id: SplitMode; label: string }> = [
  { id: 'auto', label: 'Find the chapters (their titles, or by length)' },
  { id: 'headings', label: 'Split at the chapter titles' },
  { id: 'size', label: 'Cut by length (about 6,000 characters)' },
  { id: 'whole', label: 'One chapter' },
];
const HOW: Record<SplitResult['mode'], string> = { headings: 'split at the chapter titles', whole: 'as one chapter', size: 'cut by length' };
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** What a file is called without its extension ("story.txt" → "story"): the title when the text names none. */
const stemOf = (fileName: string): string => fileStem(fileName.replace(/\.[^.]+$/, ''));

interface Ready { chapters: ChapterDraft[]; title: string; author: string; synopsis: string; how: string }

export function ImportDialog({ candidates, onImport, onClose }: { candidates: string[]; onImport: (novel: Novel) => void; onClose: () => void }) {
  const [origin, setOrigin] = useState<Origin>('computer');
  const [source, setSource] = useState<NovelSource | null>(null);
  /** The file's name (or its path): the title when the text names none. */
  const [name, setName] = useState('');
  const [fileName, setFileName] = useState('');
  const [path, setPath] = useState('');
  const [paste, setPaste] = useState('');
  const [split, setSplit] = useState<SplitMode>('auto');
  const [loadError, setLoadError] = useState('');
  const [titleTyped, setTitleTyped] = useState<string | null>(null);
  const [authorTyped, setAuthorTyped] = useState<string | null>(null);
  const [genres, setGenres] = useState('');
  const [epub, setEpub] = useState<{ source: NovelSource; book: EpubBook | null; error: string } | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const isEpub = source?.kind === 'epub';

  // An e-book takes a moment to unpack; a source that was replaced meanwhile is not shown.
  useEffect(() => {
    if (source?.kind !== 'epub') return;
    const current = source;
    let live = true;
    void readEpub(current.bytes).then(
      (book) => { if (live) setEpub({ source: current, book, error: '' }); },
      (error) => { if (live) setEpub({ source: current, book: null, error: message(error) }); },
    );
    return () => { live = false; };
  }, [source]);

  const textResult = useMemo<{ result: SplitResult } | { error: string } | null>(() => {
    if (source?.kind !== 'text') return null;
    try { return { result: splitNovelText(source.text, { mode: split, markdown: source.markdown }) }; } catch (error) { return { error: message(error) }; }
  }, [source, split]);

  const ready = useMemo<Ready | null>(() => source && source.kind === 'epub'
    ? (epub && epub.source === source && epub.book ? { chapters: epub.book.chapters, title: epub.book.title, author: epub.book.author, synopsis: '', how: 'as the e-book orders them' } : null)
    : (textResult && 'result' in textResult ? { chapters: textResult.result.chapters, title: textResult.result.title, author: textResult.result.author, synopsis: textResult.result.synopsis, how: HOW[textResult.result.mode] } : null), [source, epub, textResult]);
  const problem = loadError
    || (textResult && 'error' in textResult ? textResult.error : '')
    || (epub && epub.source === source ? epub.error : '')
    || (ready && !ready.chapters.length ? 'No text was found.' : '');
  const reading = isEpub && !ready && !problem;
  const title = titleTyped ?? (ready?.title || name || '').trim();
  const author = authorTyped ?? ready?.author ?? '';
  const words = useMemo(() => ready?.chapters.reduce((sum, c) => sum + countText(c.body).words, 0) ?? 0, [ready]);

  const loadFile = async (file: File): Promise<void> => {
    const lower = file.name.toLowerCase();
    setLoadError('');
    setFileName(file.name);
    setPaste('');
    setPath('');
    if (lower.endsWith('.epub')) {
      try { setSource({ kind: 'epub', bytes: new Uint8Array(await file.arrayBuffer()) }); setName(stemOf(file.name)); } catch (error) { setLoadError(message(error)); }
    } else if (/\.(txt|md|markdown|text)$/.test(lower)) {
      try { setSource({ kind: 'text', text: await file.text(), markdown: /\.(md|markdown)$/.test(lower) }); setName(stemOf(file.name)); } catch (error) { setLoadError(message(error)); }
    } else { setSource(null); setName(''); setLoadError('Import a .txt, .md or .epub file.'); }
  };
  const loadPath = async (): Promise<void> => {
    setLoadError('');
    if (!path.trim()) return;
    try {
      const loaded = await readNovelSource(path);
      setSource(loaded);
      setName(stemOf(path.trim().split('/').pop() ?? ''));
    } catch (error) { setSource(null); setName(''); setLoadError(message(error)); }
  };
  const importIt = (): void => {
    if (!ready || !title || !ready.chapters.length) return;
    onImport(novelFromChapters({ title, author, synopsis: ready.synopsis, chapters: ready.chapters }, {
      title, author: authorTyped ?? undefined, genres: parseGenres(genres),
    }, nowIso()));
  };

  return (
    <Modal title="Import a novel" okLabel="Import" okDisabled={!ready || !title || !ready.chapters.length} onClose={onClose} onOk={importIt}>
      <div className="nv-form nv-form--import">
        <div className="dc-chips" role="radiogroup" aria-label="From">
          {ORIGINS.map((o) => (
            <button key={o.id} type="button" role="radio" aria-checked={origin === o.id} className={`dc-chip-btn nv-chip-btn${origin === o.id ? ' dc-chip-btn--on' : ''}`} onClick={() => setOrigin(o.id)}>{o.label}</button>
          ))}
        </div>
        {origin === 'computer' && (
          <Field label="File">
            <div className="nv-form__row">
              <button type="button" className="dc-btn" onClick={() => fileRef.current?.click()}>Choose a file…</button>
              <span className="nv-form__file" data-testid="import-file-name">{fileName || 'A .txt, .md or .epub file'}</span>
            </div>
            <input ref={fileRef} type="file" hidden aria-label="File to import" accept=".txt,.md,.markdown,.epub,text/plain,text/markdown,application/epub+zip" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void loadFile(file); }} />
          </Field>
        )}
        {origin === 'workspace' && (
          <Field label="File in the workspace">
            <div className="nv-form__row">
              <input className="dc-input" list="nv-import-paths" aria-label="Workspace file" placeholder="books/story.txt" value={path} onChange={(e) => setPath(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void loadPath(); } }} />
              <button type="button" className="dc-btn" disabled={!path.trim()} onClick={() => void loadPath()}>Load</button>
            </div>
            <datalist id="nv-import-paths">{candidates.slice(0, 300).map((p) => <option key={p} value={p} />)}</datalist>
          </Field>
        )}
        {origin === 'paste' && (
          <Field label="The story">
            <textarea className="dc-input dc-area nv-form__paste" aria-label="Story text" rows={9} placeholder="Paste the text here — a chapter title such as ตอนที่ 1 or Chapter 1 on its own line starts a chapter."
              value={paste} onChange={(e) => { setPaste(e.target.value); setFileName(''); setSource(e.target.value.trim() ? { kind: 'text', text: e.target.value, markdown: false } : null); setName(''); }} />
          </Field>
        )}
        {!isEpub && source?.kind === 'text' && (
          <Field label="Chapters">
            <select className="dc-select" aria-label="Split into chapters" value={split} onChange={(e) => setSplit(e.target.value as SplitMode)}>
              {SPLITS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </Field>
        )}
        <p className="nv-form__preview" role="status" data-testid="import-preview">
          {reading ? 'Reading the e-book…' : problem ? problem : ready ? `${ready.chapters.length} chapter${ready.chapters.length === 1 ? '' : 's'}, ${ready.how} — ${formatCount(words)} words` : 'Choose a file, or paste the text.'}
        </p>
        <div className="dc-row">
          <Field label="Title"><input className="dc-input" aria-label="Novel title" value={title} onChange={(e) => setTitleTyped(e.target.value)} /></Field>
          <Field label="Author"><input className="dc-input" aria-label="Author" value={author} onChange={(e) => setAuthorTyped(e.target.value)} /></Field>
        </div>
        <Field label="Genres"><input className="dc-input" aria-label="Genres" placeholder="romance, fantasy" value={genres} onChange={(e) => setGenres(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
