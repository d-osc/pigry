/** The parts of the PDF Editor around the pages: the start view, the properties of what is selected, and the dialogs. */
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { AlignCenter, AlignLeft, AlignRight, BringToFront, ChevronsDown, ChevronsUp, CopyPlus, FilePlus2, SendToBack, Trash2, X } from 'lucide-react';
import { boundsOf, displaySize, HIGHLIGHT_COLORS, MARK_COLORS, MARK_LABELS, PAGE_SIZES, type PdfDoc, type PdfMark, type TextAlign } from './pdf';
import { USER_OWNER, type OwnedRef } from '../../lib/ownedFiles';
import { pdfPathProblem, type DraftInfo, type WorkspacePdf } from './pdfStore';
import type { Selection } from './PdfStage';

const folderOf = (path: string): string => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : 'root');
const fileNameOf = (path: string): string => path.split('/').pop() ?? path;

/* ---- start view ---- */

export interface StartProps {
  files: WorkspacePdf[];
  drafts: DraftInfo[];
  busy: string | null;
  onOpenFile: (path: string) => void;
  onOpenDraft: (ref: OwnedRef) => void;
  onRemoveDraft: (draft: DraftInfo) => void;
  onImport: () => void;
  onNew: () => void;
}

export function StartView({ files, drafts, busy, onOpenFile, onOpenDraft, onRemoveDraft, onImport, onNew }: StartProps) {
  return (
    <div className="pdf-start">
      <div className="pdf-start__card">
        <h2>PDF Editor</h2>
        <p>Open a PDF of this workspace, or import one from your computer. Add text, highlights, strokes, shapes and images, rearrange the pages, and save the result.</p>
        <div className="pdf-start__actions">
          <button type="button" className="pdf-btn pdf-btn--primary" onClick={onNew}><FilePlus2 size={14} /> New document</button>
          <button type="button" className="pdf-btn" onClick={onImport}>Import PDF…</button>
        </div>
        {busy && <p className="pdf-note" role="status">{busy}</p>}
        <section className="pdf-start__section" aria-label="Drafts">
          <h3>Drafts</h3>
          {drafts.length === 0 && <p className="pdf-note">Nothing is being edited. Every document you open or make is kept here, with its marks, until you remove it.</p>}
          <ul className="pdf-list">
            {drafts.map((draft) => (
              <li key={`${draft.ref.owner}/${draft.ref.slug}`} className="pdf-list__row">
                <button type="button" className="pdf-list__item" onClick={() => onOpenDraft(draft.ref)}>
                  <span className="pdf-list__name">{draft.title}</span>
                  <span className="pdf-list__meta">{draft.path ? `saved as ${draft.path}` : draft.ref.owner === USER_OWNER ? 'not saved as a PDF yet' : draft.ref.owner}</span>
                </button>
                <button type="button" className="pdf-icon" title="Remove draft" aria-label={`Remove the draft ${draft.title}`} onClick={() => onRemoveDraft(draft)}><X size={13} /></button>
              </li>
            ))}
          </ul>
        </section>
        <section className="pdf-start__section" aria-label="PDFs in this workspace">
          <h3>PDFs in this workspace</h3>
          {files.length === 0 && <p className="pdf-note">This workspace has no PDF file. Import one with the button above.</p>}
          <ul className="pdf-list">
            {files.map((file) => (
              <li key={file.path} className="pdf-list__row">
                <button type="button" className="pdf-list__item" title={file.path} onClick={() => onOpenFile(file.path)}>
                  <span className="pdf-list__name">{fileNameOf(file.path)}</span>
                  <span className="pdf-list__meta">{folderOf(file.path)}{file.draft ? ' · has a draft' : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

/* ---- small controls ---- */

/** A number that is committed when the field is left. It is not held by React: the value changes while a mark is dragged
 * on the page, and a field that re-rendered then would drop what is being typed. */
function NumberField({ label, value, onCommit, min = -10000, max = 100000, disabled }: { label: string; value: number; onCommit: (value: number) => void; min?: number; max?: number; disabled?: boolean }) {
  const shown = String(Math.round(value * 10) / 10);
  // Counts the entries that were given up, to start the field over with its value.
  const [givenUp, setGivenUp] = useState(0);
  return (
    <label className="pdf-field">
      <span>{label}</span>
      <input
        key={`${value}/${givenUp}`}
        className="pdf-input"
        type="number"
        defaultValue={shown}
        disabled={disabled}
        onBlur={(event) => {
          const text = event.currentTarget.value.trim();
          const number = Number(text);
          if (text !== '' && Number.isFinite(number) && number !== value) onCommit(Math.min(max, Math.max(min, number)));
          else if (text !== shown) setGivenUp((count) => count + 1);
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
    </label>
  );
}

/** A line that changes the mark as it is dragged (not in the history until `onEnd`). */
function Slider({ label, value, min, max, step, onLive, onEnd }: { label: string; value: number; min: number; max: number; step: number; onLive: (value: number) => void; onEnd: () => void }) {
  return (
    <label className="pdf-slider">
      <span>{label}</span>
      <input type="range" min={min} max={max} step={step} value={value} aria-label={label} onChange={(event) => onLive(Number(event.currentTarget.value))} onPointerUp={onEnd} onKeyUp={onEnd} />
      <span className="pdf-slider__value">{Math.round(value * 10) / 10}</span>
    </label>
  );
}

function Swatches({ colors, value, onPick, none, label }: { colors: readonly string[]; value: string | null; onPick: (color: string | null) => void; none?: boolean; label: string }) {
  return (
    <div className="pdf-row">
      <span className="pdf-row__label">{label}</span>
      <div className="pdf-swatches" role="radiogroup" aria-label={label}>
        {none && (
          <button type="button" role="radio" aria-checked={value === null} aria-label="No fill" title="No fill" className={`pdf-swatch pdf-swatch--none${value === null ? ' pdf-swatch--on' : ''}`} onClick={() => onPick(null)} />
        )}
        {colors.map((color) => (
          <button key={color} type="button" role="radio" aria-checked={value === color} aria-label={color} title={color} className={`pdf-swatch${value === color ? ' pdf-swatch--on' : ''}`} style={{ background: color }} onClick={() => onPick(color)} />
        ))}
      </div>
    </div>
  );
}

/* ---- properties ---- */

export interface PropertiesProps {
  doc: PdfDoc;
  selection: Selection | null;
  activePage: string;
  /** Changes a mark at once (one step in the history). */
  onPatch: (id: string, patch: Partial<PdfMark>) => void;
  /** Changes a mark while something is typed or dragged; `onLiveEnd` makes it a step in the history. */
  onLive: (id: string, patch: Partial<PdfMark>) => void;
  onLiveEnd: () => void;
  onOrder: (id: string, where: 'forward' | 'backward' | 'front' | 'back') => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onDeselect: () => void;
}

type MarkProps = Omit<PropertiesProps, 'doc' | 'selection' | 'activePage'>;

const ORDER = [
  ['front', 'Bring to front', BringToFront], ['forward', 'Bring forward', ChevronsUp], ['backward', 'Send backward', ChevronsDown], ['back', 'Send to back', SendToBack],
] as const;
const hasColor = (mark: PdfMark): boolean => mark.kind !== 'image' && mark.kind !== 'highlight';
const hasWidth = (mark: PdfMark): boolean => mark.kind === 'ink' || mark.kind === 'line' || mark.kind === 'arrow' || mark.kind === 'rect' || mark.kind === 'ellipse';

function TextEditor({ value, onLive, onEnd }: { value: string; onLive: (text: string) => void; onEnd: () => void }) {
  const [text, setText] = useState(value);
  const [seen, setSeen] = useState(value);
  // The text was changed somewhere else (the page, an undo): the field follows it. What is typed here comes back as
  // `value` while it is typed, so that is not a change.
  if (seen !== value) {
    setSeen(value);
    setText(value);
  }
  return (
    <textarea
      className="pdf-input pdf-props__text"
      aria-label="Text"
      value={text}
      rows={4}
      spellCheck={false}
      placeholder="Type the text (Thai and English)"
      onChange={(event) => {
        setText(event.currentTarget.value);
        onLive(event.currentTarget.value);
      }}
      onBlur={onEnd}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === 'Escape') event.currentTarget.blur();
      }}
    />
  );
}

function MarkProperties({ mark, onPatch, onLive, onLiveEnd, onOrder, onDuplicate, onDelete, onDeselect }: { mark: PdfMark } & MarkProps) {
  const box = boundsOf(mark);
  // Lines and pen strokes are moved and stretched by their ends; their box is only where they happen to be.
  const boxed = mark.kind !== 'line' && mark.kind !== 'arrow' && mark.kind !== 'ink';
  const move = (next: Partial<typeof box>): void => onPatch(mark.id, { rect: { ...box, ...next } });
  return (
    <aside className="pdf-props" aria-label="Properties">
      <div className="pdf-props__head">
        <strong>{MARK_LABELS[mark.kind]}</strong>
        <span className="pdf-grow" />
        <button type="button" className="pdf-icon" title="Deselect" aria-label="Deselect" onClick={onDeselect}><X size={14} /></button>
      </div>
      <div className="pdf-props__body">
        <div className="pdf-fields">
          <NumberField label="X" value={box.x} disabled={!boxed} onCommit={(x) => move({ x })} />
          <NumberField label="Y" value={box.y} disabled={!boxed} onCommit={(y) => move({ y })} />
          <NumberField label="W" value={box.w} disabled={!boxed} min={1} onCommit={(w) => move({ w })} />
          <NumberField label="H" value={box.h} disabled={!boxed} min={1} onCommit={(h) => move({ h })} />
        </div>
        {mark.kind === 'text' && <TextEditor value={mark.text} onLive={(text) => onLive(mark.id, { text })} onEnd={onLiveEnd} />}
        {mark.kind === 'text' && (
          <div className="pdf-row">
            <NumberField label="Size" value={mark.size} min={4} max={400} onCommit={(size) => onPatch(mark.id, { size })} />
            <button type="button" className={`pdf-icon${mark.bold ? ' pdf-icon--on' : ''}`} title="Bold" aria-label="Bold" aria-pressed={mark.bold} onClick={() => onPatch(mark.id, { bold: !mark.bold })}><b>B</b></button>
            {(['left', 'center', 'right'] as const).map((align: TextAlign) => (
              <button key={align} type="button" className={`pdf-icon${mark.align === align ? ' pdf-icon--on' : ''}`} title={`Align ${align}`} aria-label={`Align ${align}`} aria-pressed={mark.align === align} onClick={() => onPatch(mark.id, { align })}>
                {align === 'left' ? <AlignLeft size={14} /> : align === 'center' ? <AlignCenter size={14} /> : <AlignRight size={14} />}
              </button>
            ))}
          </div>
        )}
        {mark.kind === 'highlight' && <Swatches label="Colour" colors={HIGHLIGHT_COLORS} value={mark.color} onPick={(color) => color && onPatch(mark.id, { color })} />}
        {(mark.kind === 'rect' || mark.kind === 'ellipse') && <Swatches label="Fill" colors={MARK_COLORS} value={mark.fill} none onPick={(fill) => onPatch(mark.id, { fill })} />}
        {hasColor(mark) && 'color' in mark && <Swatches label="Colour" colors={MARK_COLORS} value={mark.color} onPick={(color) => color && onPatch(mark.id, { color })} />}
        {hasWidth(mark) && 'width' in mark && <Slider label="Width" value={mark.width} min={0.5} max={24} step={0.5} onLive={(width) => onLive(mark.id, { width })} onEnd={onLiveEnd} />}
        {mark.kind === 'image' && <p className="pdf-note">Images go into the saved PDF as they are (PNG or JPEG). Drag a corner to resize one: the proportions are kept.</p>}
        {(mark.kind === 'ink' || mark.kind === 'line' || mark.kind === 'arrow') && <p className="pdf-note">Drag it to move it; drag a corner to stretch it.</p>}
        <h3 className="pdf-props__title">Stack</h3>
        <div className="pdf-row pdf-row--wrap">
          {ORDER.map(([where, title, Icon]) => (
            <button key={where} type="button" className="pdf-icon" title={title} aria-label={title} onClick={() => onOrder(mark.id, where)}><Icon size={14} /></button>
          ))}
        </div>
      </div>
      <div className="pdf-props__foot">
        <button type="button" className="pdf-btn" onClick={onDuplicate}><CopyPlus size={13} /> Duplicate</button>
        <button type="button" className="pdf-btn pdf-btn--danger" onClick={onDelete}><Trash2 size={13} /> Delete</button>
      </div>
    </aside>
  );
}

/** What is selected: one mark's properties, or a few, or — nothing — the document. */
export function PropertiesPanel(props: PropertiesProps) {
  const { doc, selection, activePage } = props;
  const page = selection ? doc.pages.find((entry) => entry.key === selection.page) : undefined;
  const marks = page && selection ? page.marks.filter((mark) => selection.ids.includes(mark.id)) : [];
  const only = marks.length === 1 ? marks[0] : null;
  if (only) return <MarkProperties key={only.id} mark={only} {...props} />;
  const active = doc.pages.find((entry) => entry.key === activePage) ?? doc.pages[0];
  const size = active ? displaySize(active) : null;
  return (
    <aside className="pdf-props" aria-label="Properties">
      <div className="pdf-props__head">
        <strong>{marks.length > 1 ? `${marks.length} marks selected` : doc.title}</strong>
        {marks.length > 1 && (
          <>
            <span className="pdf-grow" />
            <button type="button" className="pdf-icon" title="Deselect" aria-label="Deselect" onClick={props.onDeselect}><X size={14} /></button>
          </>
        )}
      </div>
      {marks.length > 1 ? (
        <>
          <div className="pdf-props__body"><p className="pdf-note">Drag one of them to move them all together.</p></div>
          <div className="pdf-props__foot">
            <button type="button" className="pdf-btn" onClick={props.onDuplicate}><CopyPlus size={13} /> Duplicate</button>
            <button type="button" className="pdf-btn pdf-btn--danger" onClick={props.onDelete}><Trash2 size={13} /> Delete</button>
          </div>
        </>
      ) : (
        <div className="pdf-props__body">
          <dl className="pdf-facts">
            <dt>Pages</dt><dd>{doc.pages.length}</dd>
            {size && <><dt>Page size</dt><dd>{Math.round(size.w)} × {Math.round(size.h)} pt</dd></>}
            <dt>PDF</dt><dd title={doc.path ?? undefined}>{doc.path ?? 'not saved yet'}</dd>
            {doc.sources.length > 0 && <><dt>Made of</dt><dd title={doc.sources.map((source) => source.name).join(', ')}>{doc.sources.map((source) => source.name).join(', ')}</dd></>}
            <dt>Marks</dt><dd>{doc.pages.reduce((sum, entry) => sum + entry.marks.length, 0)}</dd>
          </dl>
          <p className="pdf-note">Pick a tool above and draw on a page. With the Select tool, click a mark to change it here; double-click text to edit it where it is.</p>
        </div>
      )}
    </aside>
  );
}

/* ---- dialogs ---- */

export type Dialog =
  | { kind: 'open'; files: WorkspacePdf[] }
  | { kind: 'save-as'; initial: string }
  | { kind: 'new' }
  | { kind: 'password'; wrong: boolean }
  | { kind: 'confirm'; title: string; text: string; confirm: string };

/** The dark layer behind a dialog; Escape and a click beside it close it. */
function Modal({ label, title, onClose, children }: { label: string; title?: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="pdf-modal__scrim" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div className="pdf-modal" role="dialog" aria-modal="true" aria-label={label}>
        {title && <div className="pdf-modal__head"><h2>{title}</h2></div>}
        {children}
      </div>
    </div>
  );
}

function OpenDialog({ files, onResolve }: { files: WorkspacePdf[]; onResolve: (value: string | null) => void }) {
  return (
    <Modal label="Open a PDF" title="Open a PDF of this workspace" onClose={() => onResolve(null)}>
      <div className="pdf-modal__body">
        {files.length === 0 && <p className="pdf-note">This workspace has no PDF file.</p>}
        <ul className="pdf-list">
          {files.map((file) => (
            <li key={file.path} className="pdf-list__row">
              <button type="button" className="pdf-list__item" title={file.path} onClick={() => onResolve(file.path)}>
                <span className="pdf-list__name">{fileNameOf(file.path)}</span>
                <span className="pdf-list__meta">{folderOf(file.path)}{file.draft ? ' · has a draft' : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}

function SaveAsDialog({ initial, onResolve }: { initial: string; onResolve: (value: string | null) => void }) {
  const [path, setPath] = useState(initial);
  const problem = pdfPathProblem(path);
  return (
    <Modal label="Save as" onClose={() => onResolve(null)}>
      <form className="pdf-modal__body" onSubmit={(event) => {
        event.preventDefault();
        if (!problem) onResolve(path.trim());
      }}>
        <h2>Save as</h2>
        <label className="pdf-field">
          <span>File in this workspace (a path from its root)</span>
          <input className="pdf-input" autoFocus value={path} aria-label="File name" spellCheck={false} onChange={(event) => setPath(event.currentTarget.value)} />
        </label>
        <p className={`pdf-note${problem ? ' pdf-note--error' : ''}`} role={problem ? 'alert' : undefined}>{problem ?? 'A file of that name is replaced.'}</p>
        <div className="pdf-modal__foot">
          <button type="button" className="pdf-btn" onClick={() => onResolve(null)}>Cancel</button>
          <button type="submit" className="pdf-btn pdf-btn--primary" disabled={Boolean(problem)}>Save</button>
        </div>
      </form>
    </Modal>
  );
}

function NewDialog({ onResolve }: { onResolve: (value: string | null) => void }) {
  const [title, setTitle] = useState('');
  const [size, setSize] = useState(PAGE_SIZES[0].id);
  return (
    <Modal label="New document" onClose={() => onResolve(null)}>
      <form className="pdf-modal__body" onSubmit={(event) => {
        event.preventDefault();
        onResolve(JSON.stringify({ title: title.trim() || 'Untitled', size }));
      }}>
        <h2>New document</h2>
        <label className="pdf-field">
          <span>Title</span>
          <input className="pdf-input" autoFocus value={title} aria-label="Title" onChange={(event) => setTitle(event.currentTarget.value)} />
        </label>
        <label className="pdf-field">
          <span>Page size</span>
          <select className="pdf-input" value={size} aria-label="Page size" onChange={(event) => setSize(event.currentTarget.value)}>
            {PAGE_SIZES.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
          </select>
        </label>
        <div className="pdf-modal__foot">
          <button type="button" className="pdf-btn" onClick={() => onResolve(null)}>Cancel</button>
          <button type="submit" className="pdf-btn pdf-btn--primary">Create</button>
        </div>
      </form>
    </Modal>
  );
}

function PasswordDialog({ wrong, onResolve }: { wrong: boolean; onResolve: (value: string | null) => void }) {
  const [password, setPassword] = useState('');
  return (
    <Modal label="Password" onClose={() => onResolve(null)}>
      <form className="pdf-modal__body" onSubmit={(event) => {
        event.preventDefault();
        onResolve(password);
      }}>
        <h2>This PDF needs its password</h2>
        <input className="pdf-input" autoFocus type="password" aria-label="Password" value={password} placeholder="Password" onChange={(event) => setPassword(event.currentTarget.value)} />
        {wrong && <p className="pdf-note pdf-note--error" role="alert">That password did not open it.</p>}
        <div className="pdf-modal__foot">
          <button type="button" className="pdf-btn" onClick={() => onResolve(null)}>Cancel</button>
          <button type="submit" className="pdf-btn pdf-btn--primary">Open</button>
        </div>
      </form>
    </Modal>
  );
}

function ConfirmDialog({ title, text, confirm, onResolve }: { title: string; text: string; confirm: string; onResolve: (value: string | null) => void }) {
  return (
    <Modal label={title} onClose={() => onResolve(null)}>
      <div className="pdf-modal__body">
        <h2>{title}</h2>
        <p className="pdf-note">{text}</p>
        <div className="pdf-modal__foot">
          <button type="button" className="pdf-btn" onClick={() => onResolve(null)}>Cancel</button>
          <button type="button" className="pdf-btn pdf-btn--danger" onClick={() => onResolve('yes')}>{confirm}</button>
        </div>
      </div>
    </Modal>
  );
}

/** Asks something and hands the answer to `onResolve` (null when it is cancelled). */
export function PdfDialog({ dialog, onResolve }: { dialog: Dialog; onResolve: (value: string | null) => void }) {
  switch (dialog.kind) {
    case 'open': return <OpenDialog files={dialog.files} onResolve={onResolve} />;
    case 'save-as': return <SaveAsDialog initial={dialog.initial} onResolve={onResolve} />;
    case 'new': return <NewDialog onResolve={onResolve} />;
    case 'password': return <PasswordDialog wrong={dialog.wrong} onResolve={onResolve} />;
    case 'confirm': return <ConfirmDialog title={dialog.title} text={dialog.text} confirm={dialog.confirm} onResolve={onResolve} />;
  }
}
