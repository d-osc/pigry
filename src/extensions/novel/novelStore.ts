/** Novels in the workspace (.pigry/novels/<owner>/<name>.novel.json) plus the small bits of state shared by the Novel Maker
 * screen and the agent's novel tools: change events, "flush unsaved edits" and "open this novel (at this chapter)". */
import { getFileTree, readBinaryFile, readWorktreeFile } from '../../lib/tauriClient';
import { deleteDoc, readDocText, writeDocText } from '../../lib/docFile';
import { NOVELS_DIR, NOVEL_EXT, novelStats, novelSlug, parseNovelJson, serializeNovel, type Novel, type NovelStats, type NormalizeResult } from './novel';
import { ownerSlug, parseRefName, pathOf, refFromPath, refKey, sortRefs, USER_OWNER, type OwnedRef } from '../../lib/ownedFiles';
import type { BookView } from './novelPrefs';

export const NOVELS_CHANGED = 'pigry:novels-changed';
export const NOVELS_OPEN = 'pigry:open-novel';

export type { BookView };

export interface NovelChange {
  key: string;
  /** Who wrote the file: the editor itself, or an agent tool. */
  source: 'editor' | 'agent';
  deleted?: boolean;
}
/** Asks the screen to show a novel — at a chapter (id, number or title), in a view. */
export interface NovelOpenRequest { key: string; chapter?: string; view?: BookView }

export const novelPath = (ref: OwnedRef): string => pathOf(NOVELS_DIR, NOVEL_EXT, ref);
/** "user/novel-6ou2sh" (what the stores keep) → its owner and file name. */
export const refOf = (key: string): OwnedRef => { const cut = key.indexOf('/'); return cut < 0 ? { owner: '', slug: key } : { owner: key.slice(0, cut), slug: key.slice(cut + 1) }; };

export async function listNovelRefs(): Promise<OwnedRef[]> {
  const tree = await getFileTree();
  return sortRefs(tree.entries.map((path) => refFromPath(NOVELS_DIR, NOVEL_EXT, path)).filter((ref): ref is OwnedRef => ref !== null));
}

/* ---- novels read this session: the shelf draws from them and a title finds its file through them ---- */

const loaded = new Map<string, NormalizeResult>();
export const cachedNovel = (key: string): Novel | undefined => loaded.get(key)?.novel;

export interface LoadedNovel extends NormalizeResult { ref: OwnedRef; key: string }

/** Reads a novel file (repairing what is off); what it read replaces the session's copy. */
export async function loadNovel(ref: OwnedRef): Promise<LoadedNovel> {
  const file = await readDocText(novelPath(ref));
  if (file.binary || file.tooLarge) throw new Error(`${novelPath(ref)} is not a readable novel`);
  const result = parseNovelJson(file.content, ref.slug);
  const key = refKey(ref);
  loaded.set(key, result);
  return { ...result, ref, key };
}

/** Every novel of the workspace with its numbers (what the shelf shows); a file that cannot be read is left out. */
export async function loadShelf(): Promise<Array<LoadedNovel & { stats: NovelStats }>> {
  const out: Array<LoadedNovel & { stats: NovelStats }> = [];
  for (const ref of await listNovelRefs()) {
    try {
      const entry = await loadNovel(ref);
      out.push({ ...entry, stats: novelStats(entry.novel) });
    } catch { /* a damaged file stays in the workspace; the shelf leaves it out */ }
  }
  return out;
}

export type ResolvedNovel = { ref: OwnedRef } | { error: string };
/** Finds the novel a name refers to: owner/slug (the file name), then the title, part of the title, or the novel's id. A name
 * that fits several novels wants owner/name (the caller's own wins). */
export async function resolveNovelRef(name: string, caller?: string): Promise<ResolvedNovel> {
  const wanted = name.trim();
  if (!wanted) return { error: 'needs a novel name (see novel_list)' };
  const refs = await listNovelRefs();
  const pick = (list: OwnedRef[]): ResolvedNovel => {
    if (list.length === 1) return { ref: list[0] };
    const mine = list.find((ref) => ref.owner === ownerSlug(caller));
    if (mine) return { ref: mine };
    return list.length ? { error: `"${wanted}" fits several novels (${list.map(refKey).join(', ')}) — use owner/name` } : { error: `no novel "${wanted}" found (novel_list shows them)` };
  };
  // A name is a file name only when it is written like one ("mine", "user/mine.novel.json"). A title in another script
  // ("สองฟ้า") has no file name of its own — nameSlug answers "untitled" for it, the file name of any novel called Untitled.
  const { owner, slug } = parseRefName(wanted, [NOVEL_EXT]);
  const bare = wanted.slice(wanted.lastIndexOf('/') + 1).replace(/\.novel\.json$/i, '');
  const byFile = /^[a-z0-9_-]+$/i.test(bare) ? refs.filter((ref) => ref.slug === slug && (owner === null || ref.owner === owner)) : [];
  if (byFile.length) return pick(byFile);
  const lower = wanted.toLowerCase();
  const exact: OwnedRef[] = [], partial: OwnedRef[] = [];
  for (const ref of refs) {
    let novel = cachedNovel(refKey(ref));
    if (!novel) {
      try { novel = (await loadNovel(ref)).novel; } catch { continue; }
    }
    const title = novel.title.trim().toLowerCase();
    if (novel.id === wanted || title === lower) exact.push(ref);
    else if (title.includes(lower)) partial.push(ref);
  }
  if (exact.length) return pick(exact);
  if (partial.length) return pick(partial);
  return pick([]);
}

/** A novel of the owner's own that does not exist yet: the title's file name, made unique among the files that are there. */
export async function freshNovelRef(title: string, owner = USER_OWNER): Promise<OwnedRef> {
  const taken = (await listNovelRefs()).filter((ref) => ref.owner === owner).map((ref) => ref.slug);
  return { owner, slug: novelSlug(title, taken) };
}

export function notifyNovelsChanged(change: NovelChange): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<NovelChange>(NOVELS_CHANGED, { detail: change }));
}

export async function saveNovel(ref: OwnedRef, novel: Novel, source: NovelChange['source'] = 'editor'): Promise<string> {
  await writeDocText(novelPath(ref), serializeNovel(novel));
  loaded.set(refKey(ref), { novel, warnings: [] });
  notifyNovelsChanged({ key: refKey(ref), source });
  return novelPath(ref);
}

export async function removeNovel(ref: OwnedRef): Promise<void> {
  loaded.delete(refKey(ref));
  await deleteDoc(novelPath(ref));
  notifyNovelsChanged({ key: refKey(ref), source: 'editor', deleted: true });
}

/* ---- unsaved editor state: tools flush it before they read a file ---- */

const flushers = new Set<() => Promise<void>>();
export function registerNovelFlush(flush: () => Promise<void>): () => void {
  flushers.add(flush);
  return () => { flushers.delete(flush); };
}
export async function flushNovelEditors(): Promise<void> {
  await Promise.all([...flushers].map((flush) => flush().catch(() => undefined)));
}

/* ---- "open this novel in the Novel Maker menu" (works before the screen has mounted) ---- */

let pendingOpen: NovelOpenRequest | null = null;
let openKey: string | null = null;
let openChapter: string | null = null;
let openView: BookView = 'write';

export function requestOpenNovel(key: string, chapter?: string, view: BookView = 'write'): void {
  pendingOpen = { key, chapter, view };
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<NovelOpenRequest>(NOVELS_OPEN, { detail: pendingOpen }));
}
export function takePendingOpenNovel(): NovelOpenRequest | null {
  const request = pendingOpen;
  pendingOpen = null;
  return request;
}
/** The novel open in the Novel Maker menu — the agent panel mentions it as context. */
export const setOpenNovel = (novel: { key: string; chapter: string | null; view: BookView } | null): void => {
  openKey = novel?.key ?? null; openChapter = novel?.chapter ?? null; openView = novel?.view ?? 'write';
};
export const getOpenNovelKey = (): string | null => openKey;
export const getOpenNovelChapter = (): string | null => openChapter;
export const getOpenNovelView = (): BookView => openView;

/* ---- files a novel is imported from ---- */

/** A workspace file as a novel's source: .txt and .md as text, .epub as the bytes of the e-book. */
export type NovelSource = { kind: 'text'; text: string; markdown: boolean } | { kind: 'epub'; bytes: Uint8Array<ArrayBuffer> };
export async function readNovelSource(path: string): Promise<NovelSource> {
  const clean = path.replace(/\\/g, '/').trim();
  if (!clean || clean.split('/').includes('..') || /^[A-Za-z]:/.test(clean) || clean.startsWith('/')) throw new Error('the path must be inside the workspace');
  const lower = clean.toLowerCase();
  if (lower.endsWith('.epub')) {
    const file = await readBinaryFile(clean);
    const binary = atob(file.data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return { kind: 'epub', bytes };
  }
  if (!/\.(txt|md|markdown|text)$/.test(lower)) throw new Error('import a .txt, .md or .epub file');
  const file = await readWorktreeFile(clean);
  if (file.binary || file.tooLarge) throw new Error(`${clean} cannot be read as text`);
  return { kind: 'text', text: file.content, markdown: /\.(md|markdown)$/i.test(clean) };
}
