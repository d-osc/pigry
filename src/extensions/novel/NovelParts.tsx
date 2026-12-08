/** Novel Maker building blocks: the drawn cover of a book, the status chip, and the dialogs that start, describe and export
 * a novel. */
import { useRef, useState, type CSSProperties } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { Field, Modal } from '../docs/DocsDialogs';
import { COVERS, coverOf, fileStem, novelToHtml, novelToMarkdown, novelToText, parseGenres, STATUSES, statusLabel, type Novel, type NovelStatus } from './novel';

/** The book as it stands on the shelf: its picture, or its cloth colour with the title and the author. The type scales with the
 * cover (container units), so one drawing serves the shelf, the header and the details. */
export function BookCover({ novel, className = '' }: { novel: Pick<Novel, 'title' | 'author' | 'color' | 'cover'>; className?: string }) {
  const cover = coverOf(novel.color);
  return (
    <div className={`nv-cover${className ? ` ${className}` : ''}`} style={{ '--nv-cloth': cover.cloth, '--nv-band': cover.band } as CSSProperties} aria-hidden="true">
      {novel.cover ? (
        <img src={novel.cover} alt="" />
      ) : (
        <div className="nv-cover__face">
          <span className="nv-cover__frame" />
          <span className="nv-cover__title">{novel.title.trim() || 'Untitled'}</span>
          <span className="nv-cover__rule" />
          <span className="nv-cover__author">{novel.author.trim() || '\u00a0'}</span>
        </div>
      )}
    </div>
  );
}

export function StatusChip({ status }: { status: NovelStatus }) {
  return <span className={`nv-status nv-status--${status}`}>{statusLabel(status)}</span>;
}

/** A file for the person to keep: a download through the browser's file sink. */
export function download(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const readFileAsDataUrl = (file: File): Promise<string> => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(r.error); r.readAsDataURL(file); });

export interface NewNovel { title: string; author: string; genres: string[] }
export function NewNovelDialog({ onCreate, onClose }: { onCreate: (novel: NewNovel) => void; onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [genres, setGenres] = useState('');
  return (
    <Modal title="New novel" okLabel="Create" okDisabled={!title.trim()} onClose={onClose} onOk={() => onCreate({ title: title.trim(), author: author.trim(), genres: parseGenres(genres) })}>
      <div className="nv-form">
        <Field label="Title"><input className="dc-input" aria-label="Novel title" placeholder="The name of the story" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <div className="dc-row">
          <Field label="Author"><input className="dc-input" aria-label="Author" value={author} onChange={(e) => setAuthor(e.target.value)} /></Field>
          <Field label="Genres"><input className="dc-input" aria-label="Genres" placeholder="romance, fantasy" value={genres} onChange={(e) => setGenres(e.target.value)} /></Field>
        </div>
        <p className="dc-note">The novel opens at its writing desk with its first chapter ready. It is saved in this workspace.</p>
      </div>
    </Modal>
  );
}

/** The novel's own details. `onSave` gets what changed: the cover is given as `undefined` (unchanged), `null` (removed) or a picture. */
export function DetailsDialog({ novel, onSave, onClose }: { novel: Novel; onSave: (patch: { title: string; author: string; synopsis: string; genres: string[]; status: NovelStatus; color: Novel['color']; cover?: string | null }) => void; onClose: () => void }) {
  const [title, setTitle] = useState(novel.title);
  const [author, setAuthor] = useState(novel.author);
  const [synopsis, setSynopsis] = useState(novel.synopsis);
  const [genres, setGenres] = useState(novel.genres.join(', '));
  const [status, setStatus] = useState<NovelStatus>(novel.status);
  const [color, setColor] = useState<Novel['color']>(novel.color);
  const [cover, setCover] = useState<string | null | undefined>(undefined);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const shownCover = cover === null ? undefined : cover ?? novel.cover;
  return (
    <Modal title="Novel details" okLabel="Save" okDisabled={!title.trim()} onClose={onClose}
      onOk={() => onSave({ title: title.trim(), author: author.trim(), synopsis: synopsis.trim(), genres: parseGenres(genres), status, color, ...(cover !== undefined ? { cover } : {}) })}>
      <div className="nv-form nv-form--details">
        <div className="nv-form__cover">
          <BookCover novel={{ title, author, color, cover: shownCover }} className="nv-cover--detail" />
          <div className="nv-form__cover-side">
            <div className="nv-form__cover-actions">
              <button type="button" className="dc-btn" onClick={() => fileInput.current?.click()}><ImagePlus size={13} /> {shownCover ? 'Change picture' : 'Add a picture'}</button>
              {shownCover && <button type="button" className="dc-btn" onClick={() => setCover(null)}><X size={13} /> Remove</button>}
            </div>
            <p className="dc-note">Without a picture the cover is drawn from the title and the colour.</p>
            <Field label="Title"><input className="dc-input" aria-label="Novel title" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
            <Field label="Author"><input className="dc-input" aria-label="Author" value={author} onChange={(e) => setAuthor(e.target.value)} /></Field>
          </div>
          <input ref={fileInput} type="file" hidden aria-label="Cover picture" accept="image/*" onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            if (!file.type.startsWith('image/')) return;
            void readFileAsDataUrl(file).then((url) => setCover(url), () => setCover(undefined));
          }} />
        </div>
        <div className="dc-row">
          <Field label="Genres"><input className="dc-input" aria-label="Genres" placeholder="romance, fantasy" value={genres} onChange={(e) => setGenres(e.target.value)} /></Field>
          <Field label="Status">
            <select className="dc-select" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as NovelStatus)}>
              {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Synopsis"><textarea className="dc-input dc-area nv-form__synopsis" aria-label="Synopsis" rows={5} value={synopsis} onChange={(e) => setSynopsis(e.target.value)} /></Field>
        <Field label="Cover colour">
          <div className="nv-swatches" role="radiogroup" aria-label="Cover colour">
            {COVERS.map((c) => (
              <button key={c.id} type="button" role="radio" aria-checked={color === c.id} aria-label={c.label} title={c.label}
                className={`nv-swatch${color === c.id ? ' nv-swatch--on' : ''}`} style={{ '--nv-cloth': c.cloth, '--nv-band': c.band } as CSSProperties} onClick={() => setColor(c.id)} />
            ))}
          </div>
        </Field>
      </div>
    </Modal>
  );
}

export type ExportFormat = 'txt' | 'md' | 'html';
const FORMATS: Array<{ id: ExportFormat; label: string; note: string; mime: string }> = [
  { id: 'txt', label: 'Plain text (.txt)', note: 'Every chapter under its title, with a blank line between the paragraphs.', mime: 'text/plain;charset=utf-8' },
  { id: 'md', label: 'Markdown (.md)', note: 'The title as a heading, the chapters as second-level headings.', mime: 'text/markdown;charset=utf-8' },
  { id: 'html', label: 'Web page (.html)', note: 'One page that reads like a book: open it in a browser and print it for a PDF.', mime: 'text/html;charset=utf-8' },
];
export function ExportDialog({ novel, onClose }: { novel: Novel; onClose: () => void }) {
  const [format, setFormat] = useState<ExportFormat>('txt');
  const text = format === 'txt' ? novelToText(novel) : format === 'md' ? novelToMarkdown(novel) : novelToHtml(novel);
  const size = new Blob([text]).size;
  return (
    <Modal title="Export" okLabel="Export" onClose={onClose} extra={<span className="nv-form__size" data-testid="export-size">{`${fileStem(novel.title)}.${format}`} · ${(size / 1024).toFixed(1)} KB</span>}
      onOk={() => { download(new Blob([text], { type: FORMATS.find((f) => f.id === format)?.mime }), `${fileStem(novel.title)}.${format}`); onClose(); }}>
      <div className="nv-form" role="radiogroup" aria-label="Format">
        {FORMATS.map((f) => (
          <button key={f.id} type="button" role="radio" aria-checked={format === f.id} className={`nv-choice${format === f.id ? ' nv-choice--on' : ''}`} onClick={() => setFormat(f.id)}>
            <span className="nv-choice__radio" />
            <span><strong>{f.label}</strong><span className="nv-choice__note">{f.note}</span></span>
          </button>
        ))}
      </div>
    </Modal>
  );
}
