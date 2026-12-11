/** What the PDF Editor keeps in the workspace.
 *
 * A document is edited as a draft under .pigry/pdf/<owner>/<name>.pdf.json: its pages with their marks as objects, and
 * a copy of every PDF it was made of in <name>.sources/. "Save" writes a PDF with the marks drawn into its pages. */
import { deleteDoc, readDocText, writeDocText } from '../../lib/docFile';
import { USER_OWNER, refFromPath, sortRefs, type OwnedRef } from '../../lib/ownedFiles';
import { deleteWorktreeFolder, getFileTree, isTauri, readBinaryChunked, writeWorktreePdf } from '../../lib/tauriClient';
import {
  docFromSource, fromDraft, isPdfPath, newId, pruneSources, safeFileName, toDraft,
  type PageSize, type PdfDoc, type PdfSource,
} from './pdf.ts';

export const PDF_DIR = '.pigry/pdf/';
export const DRAFT_EXT = '.pdf.json';
export const PDF_CHANGED = 'pigry:pdf-changed';
export const PDF_OPEN = 'pigry:open-pdf';

export interface PdfChange { key: string; deleted?: boolean }
export interface PdfOpenRequest { path: string }
export interface WorkspacePdf { path: string; draft: OwnedRef | null }
/** What a draft is, without opening the PDFs it keeps: its title, the PDF of the workspace it was opened from, and the
 * one it was saved as last. */
export interface DraftInfo { ref: OwnedRef; title: string; origin: string | null; path: string | null }

/** A file-safe draft name that keeps the letters of every language ("รายงาน Q1.pdf" → "รายงาน-q1"). */
export function draftSlug(name: string): string {
  const slug = name.trim().toLowerCase().replace(/\.pdf$/i, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug || 'untitled';
}

/** The draft an editor makes for a file when its name is free: named after the file. */
export const draftRef = (fileName: string): OwnedRef => ({ owner: USER_OWNER, slug: draftSlug(fileName) });
export const draftPath = (ref: OwnedRef): string => `${PDF_DIR}${ref.owner ? `${ref.owner}/` : ''}${ref.slug}${DRAFT_EXT}`;
const sourcesDir = (ref: OwnedRef): string => `${PDF_DIR}${ref.owner ? `${ref.owner}/` : ''}${ref.slug}.sources/`;

export function notifyPdfChanged(change: PdfChange): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<PdfChange>(PDF_CHANGED, { detail: change }));
}

export async function listPdfDrafts(): Promise<OwnedRef[]> {
  const tree = await getFileTree();
  return sortRefs(tree.entries.map((path) => refFromPath(PDF_DIR, DRAFT_EXT, path)).filter((ref): ref is OwnedRef => ref !== null));
}

/** The drafts with their titles, read from the drafts alone (the PDFs they keep are not opened). */
export async function describePdfDrafts(refs: readonly OwnedRef[]): Promise<DraftInfo[]> {
  const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);
  return Promise.all(refs.map(async (ref): Promise<DraftInfo> => {
    const file = await readDocText(draftPath(ref)).catch(() => null);
    let draft: unknown = null;
    try {
      draft = file && !file.binary && !file.tooLarge ? JSON.parse(file.content) : null;
    } catch {
      draft = null;
    }
    const head: { title?: unknown; path?: unknown; sources?: unknown } = typeof draft === 'object' && draft !== null ? (draft as typeof head) : {};
    const first = Array.isArray(head.sources) ? head.sources[0] : null;
    const origin = typeof first === 'object' && first !== null ? text((first as { origin?: unknown }).origin) : null;
    return { ref, title: text(head.title) ?? ref.slug, path: text(head.path), origin };
  }));
}

/** Whether a draft is where a PDF of the workspace is edited: the editor's own draft, opened from that file or saved as it. */
export const editsPdfFile = (draft: DraftInfo, path: string): boolean => draft.ref.owner === USER_OWNER && (draft.origin === path || draft.path === path);

/** The start page's lists, read once: the drafts, and the PDFs of the workspace (the editor's own copies under .pigry/
 * left out) each with the draft that edits it. */
export async function listPdfLibrary(): Promise<{ files: WorkspacePdf[]; drafts: DraftInfo[] }> {
  const [tree, refs] = await Promise.all([getFileTree(), listPdfDrafts()]);
  const drafts = await describePdfDrafts(refs);
  const files = tree.entries
    .filter((path) => isPdfPath(path) && !path.startsWith('.pigry/'))
    .map((path) => ({ path, draft: drafts.find((draft) => editsPdfFile(draft, path))?.ref ?? null }));
  return { files, drafts };
}

/** The PDFs of the workspace, each with the draft that edits it when there is one. */
export async function listWorkspacePdfs(): Promise<WorkspacePdf[]> {
  return (await listPdfLibrary()).files;
}

/** A ref that does not clash with the drafts there are: name, name-2, name-3… (another file of the same name has the first). */
export function uniqueDraftRef(fileName: string, existing: readonly OwnedRef[]): OwnedRef {
  const base = draftRef(fileName);
  const taken = (ref: OwnedRef): boolean => existing.some((entry) => entry.owner === ref.owner && entry.slug === ref.slug);
  if (!taken(base)) return base;
  for (let count = 2; ; count++) {
    const ref: OwnedRef = { owner: base.owner, slug: `${base.slug.slice(0, 56)}-${count}` };
    if (!taken(ref)) return ref;
  }
}

/** A document made of one PDF file, stored as a draft under `ref` (a draft named after the file when not given). */
export async function createPdfDraft(
  name: string, origin: string | null, bytes: Uint8Array, pages: PageSize[], ref: OwnedRef = draftRef(name),
): Promise<{ ref: OwnedRef; doc: PdfDoc }> {
  const source: PdfSource = { key: newId(), name, origin, file: null, bytes, pages };
  return { ref, doc: await storePdfDraft(docFromSource(source), ref) };
}

export async function loadPdfDraft(ref: OwnedRef): Promise<PdfDoc> {
  const file = await readDocText(draftPath(ref));
  if (file.binary || file.tooLarge) throw new Error(`${draftPath(ref)} is not a PDF Editor document.`);
  const draft: unknown = JSON.parse(file.content);
  const sources = typeof draft === 'object' && draft !== null && Array.isArray((draft as { sources?: unknown }).sources) ? (draft as { sources: Array<{ key: string; file?: unknown }> }).sources : [];
  const copies = sources.filter((source) => typeof source.file === 'string');
  const bytes = new Map(await Promise.all(copies.map(async (source) => [source.key, await readBinaryChunked(source.file as string)] as const)));
  return fromDraft(draft, (source) => bytes.get(source.key) ?? new Uint8Array(0));
}

/** Writes a draft: a copy of every file it shows that has none yet, then the document. Hands back the document as it is
 * kept now (with the place of every copy); the document itself when it already names them all. */
export async function storePdfDraft(doc: PdfDoc, ref: OwnedRef): Promise<PdfDoc> {
  const pruned = pruneSources(doc);
  if (pruned.sources.every((source) => source.file !== null)) {
    await writeDocText(draftPath(ref), JSON.stringify(toDraft(pruned)));
    notifyPdfChanged({ key: `${ref.owner}/${ref.slug}` });
    return pruned;
  }
  const sources: PdfSource[] = [];
  for (const [index, source] of pruned.sources.entries()) {
    if (source.file !== null) {
      sources.push(source);
      continue;
    }
    const file = `${sourcesDir(ref)}${index + 1}-${safeFileName(source.name)}`;
    await writeWorktreePdf(file, source.bytes);
    sources.push({ ...source, file });
  }
  const stored: PdfDoc = { ...pruned, sources };
  await writeDocText(draftPath(ref), JSON.stringify(toDraft(stored)));
  notifyPdfChanged({ key: `${ref.owner}/${ref.slug}` });
  return stored;
}

export async function removePdfDraft(ref: OwnedRef): Promise<void> {
  await deleteDoc(draftPath(ref));
  await deleteWorktreeFolder(sourcesDir(ref).slice(0, -1));
  notifyPdfChanged({ key: `${ref.owner}/${ref.slug}`, deleted: true });
}

/* ---- saving a PDF into the workspace ---- */

/** What is wrong with a path to save to, or null when it is fine. */
export function pdfPathProblem(path: string): string | null {
  const target = path.trim();
  if (!target) return 'Type a file name.';
  if (!isPdfPath(target)) return 'The name has to end with .pdf.';
  if (target.startsWith('/') || target.startsWith('\\') || /^[a-z]:/i.test(target)) return 'Save it inside the workspace: give a path from its root.';
  if (target.split(/[\\/]/).includes('..')) return 'The path may not go up with "..".';
  return null;
}

/** Saves the PDF at a path of the workspace; in the browser preview, where there is no workspace, it is downloaded. */
export async function savePdfFile(path: string, bytes: Uint8Array, onProgress?: (fraction: number) => void): Promise<void> {
  const problem = pdfPathProblem(path);
  if (problem) throw new Error(problem);
  if (!isTauri()) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    link.download = path.split(/[\\/]/).pop() || 'document.pdf';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
    return;
  }
  await writeWorktreePdf(path.trim(), bytes, onProgress);
}

/* ---- "open this PDF in the editor" (works before the screen has mounted) ---- */

let pendingOpen: PdfOpenRequest | null = null;

export function requestOpenPdf(path: string): void {
  pendingOpen = { path };
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<PdfOpenRequest>(PDF_OPEN, { detail: pendingOpen }));
}

export function takePendingOpenPdf(): PdfOpenRequest | null {
  const request = pendingOpen;
  pendingOpen = null;
  return request;
}
