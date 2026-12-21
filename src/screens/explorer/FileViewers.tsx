/** Special file viewers for the Explorer editor — images, markdown/svg
 * previews, PDFs and Office documents. Text files stay in Monaco; these
 * render when the extension routes away from the code editor. */
import { useEffect, useMemo, useState } from 'react';
import { ExternalLink, FilePenLine } from 'lucide-react';
import { openPathExternal } from '../../lib/tauriClient';
import { renderMarkdown } from '../../lib/markdown';
import { requestOpenPdf } from '../../extensions/pdf/pdfStore';
import { openInApp } from '../../lib/openInApp';
import { AppIcon } from '../../app/tabs/AppIcon';
import { appById } from '../../app/tabs/applications';
import './FileViewers.css';

export type ViewerKind =
  | 'image'
  | 'markdown'
  | 'svg'
  | 'pdf'
  | 'docx'
  | 'xlsx'
  | 'pptx'
  | 'text';

/** Routes a repo path to its viewer kind (text = Monaco as usual). */
export function fileKindFor(path: string): ViewerKind {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico'].includes(ext)) return 'image';
  if (ext === 'svg') return 'svg';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (ext === 'xlsx' || ext === 'xlsm') return 'xlsx';
  if (ext === 'pptx' || ext === 'ppt') return 'pptx';
  return 'text';
}

export interface BinaryContent {
  data: string;
  mime: string;
  size: number;
}

/** base64 → bytes (for libraries that want ArrayBuffers). */
function b64ToBytes(data: string): Uint8Array {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function OpenExternal({ path }: { path: string }) {
  const [status, setStatus] = useState('');
  return (
    <button
      type="button"
      className="file-viewer__open-ext"
      onClick={() => {
        openPathExternal(path).then(
          () => setStatus('Opened'),
          (error) => setStatus(error instanceof Error ? error.message : String(error)),
        );
      }}
    >
      <ExternalLink size={11} strokeWidth={1.5} />
      {status || 'Open in default app'}
    </button>
  );
}

/** The file in the application made for it, as a click in the Files tree opens it — for a
 * preview opened to the side. */
function OpenInApp({ path, app }: { path: string; app: 'sheet' | 'docs' | 'slides' }) {
  const [status, setStatus] = useState('');
  const label = appById(app).label;
  return (
    <button
      type="button"
      className="file-viewer__open-ext"
      onClick={() => {
        openInApp(path).then(
          () => setStatus(`Opening in ${label}…`),
          (error) => setStatus(error instanceof Error ? error.message : String(error)),
        );
      }}
    >
      <AppIcon app={app} size={11} />
      {status || `Open in ${label}`}
    </button>
  );
}

function ImageViewer({ bin }: { bin: BinaryContent }) {
  return (
    <div className="file-viewer file-viewer--image">
      <img src={`data:${bin.mime};base64,${bin.data}`} alt="file preview" />
      <span className="file-viewer__meta">
        {bin.mime} · {(bin.size / 1024).toFixed(1)} KB
      </span>
    </div>
  );
}

export function MarkdownViewer({ text }: { text: string }) {
  return (
    <div className="file-viewer file-viewer--md">
      {text ? renderMarkdown(text) : <p className="file-viewer__meta">Empty file</p>}
    </div>
  );
}

export function SvgViewer({ text }: { text: string }) {
  const src = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`,
    [text],
  );
  if (!text.trim()) return <div className="file-viewer__meta">Empty file</div>;
  return (
    <div className="file-viewer file-viewer--image">
      <img src={src} alt="svg preview" />
      <span className="file-viewer__meta">
        SVG · {(text.length / 1024).toFixed(1)} KB
      </span>
    </div>
  );
}

function PdfViewer({ bin, path }: { bin: BinaryContent; path: string }) {
  const url = useMemo(() => {
    const bytes = b64ToBytes(bin.data);
    return URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }));
  }, [bin.data]);
  // Revoke on unmount so blob URLs don't pile up.
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  return (
    <div className="file-viewer file-viewer--fill file-viewer--pdf">
      <iframe src={url} title={path} className="file-viewer__frame" />
      <button type="button" className="file-viewer__open-ext file-viewer__edit-pdf" onClick={() => requestOpenPdf(path)}>
        <FilePenLine size={11} strokeWidth={1.5} />
        Edit in PDF Editor
      </button>
    </div>
  );
}

function DocxViewer({ bin, path }: { bin: BinaryContent; path: string }) {
  const [html, setHtml] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    const bytes = b64ToBytes(bin.data);
    import('mammoth')
      .then(({ default: mammoth }) => mammoth.convertToHtml({ arrayBuffer: bytes.buffer as ArrayBuffer }))
      .then((result) => {
        if (!cancelled) setHtml(result.value);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [bin.data]);
  if (error) {
    return (
      <div className="file-viewer file-viewer--fill">
        <div className="file-viewer__meta">Could not render this .docx: {error}</div>
        <OpenExternal path={path} />
      </div>
    );
  }
  return (
    <div className="file-viewer file-viewer--doc">
      <OpenInApp path={path} app="docs" />
      <div
        className="file-viewer__docx"
        // mammoth output is generated from the file itself
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}

function XlsxViewer({ bin, path }: { bin: BinaryContent; path: string }) {
  const [table, setTable] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const bytes = b64ToBytes(bin.data);
        const XLSX = await import('xlsx');
        const wb = XLSX.read(bytes, { type: 'array' });
        const first = wb.SheetNames[0];
        if (!first) {
          if (!cancelled) setTable('<p>No sheets</p>');
        } else if (!cancelled) {
          setTable(XLSX.utils.sheet_to_html(wb.Sheets[first]));
        }
      } catch (e: unknown) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bin.data]);
  if (error) return <div className="file-viewer__meta">Could not render this workbook: {error}</div>;
  return (
    <div className="file-viewer file-viewer--doc">
      <OpenInApp path={path} app="sheet" />
      <span className="file-viewer__meta">
        {bin.size ? `${(bin.size / 1024).toFixed(1)} KB` : ''}
      </span>
      <div className="file-viewer__xlsx" dangerouslySetInnerHTML={{ __html: table }} />
    </div>
  );
}

function PptxNotice({ path }: { path: string }) {
  return (
    <div className="file-viewer file-viewer--fill">
      <div className="file-viewer__meta">
        Presentations are not previewed here — Slides opens one, or PowerPoint does.
      </div>
      <OpenInApp path={path} app="slides" />
      <OpenExternal path={path} />
    </div>
  );
}

/** The routed viewer for a non-text file. */
export function FileViewer({
  kind,
  bin,
  path,
  textContent,
}: {
  kind: ViewerKind;
  bin: BinaryContent;
  path: string;
  /** Raw text for md/svg preview (from the code buffer). */
  textContent: string;
}) {
  switch (kind) {
    case 'image':
      return <ImageViewer bin={bin} />;
    case 'svg':
      return <SvgViewer text={textContent} />;
    case 'pdf':
      return <PdfViewer bin={bin} path={path} />;
    case 'docx':
      return <DocxViewer bin={bin} path={path} />;
    case 'xlsx':
      return <XlsxViewer bin={bin} path={path} />;
    case 'pptx':
      return <PptxNotice path={path} />;
    default:
      return <MarkdownViewer text={textContent} />;
  }
}
