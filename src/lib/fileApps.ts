import type { AppId } from '../app/tabs/applications';

/** The applications a file of the workspace opens in when it is clicked in the Files tree. */
export type FileApp = Extract<AppId, 'pdf' | 'sheet' | 'docs' | 'slides'>;

/** The application a file of the workspace opens in, by its extension: the PDF Editor for a PDF,
 * Sheet for an Excel workbook, Docs for a Word document and Slides for a PowerPoint presentation.
 * Null for everything else — the code editor's — and for the applications' own files, which are
 * under `.pigry/`. */
export function appForFile(path: string): FileApp | null {
  if (path.startsWith('.pigry/')) return null;
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  if (dot < 0) return null;
  const ext = name.slice(dot + 1).toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'xlsx' || ext === 'xlsm' || ext === 'xls' || ext === 'ods') return 'sheet';
  if (ext === 'docx') return 'docs';
  if (ext === 'pptx') return 'slides';
  return null;
}

/** What a file is called without its folder and its extension: the name of the document made from it. */
export function fileTitle(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').trim() || 'untitled';
}
