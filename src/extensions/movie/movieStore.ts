import { isMenuEnabled } from '../../lib/builtinExtensions';
import { nameSlug, refKey, USER_OWNER } from '../../lib/ownedFiles';
import { getAppState, getFileTree, readWorktreeFile, writeWorktreeFile } from '../../lib/tauriClient';
import { requestOpenVideo, saveVideo } from '../videoeditor/videoStore';
import { buildMovieTimeline, MOVIE_DIR, MOVIE_EXT, parseMovie, type MovieProject, type Shot, type StepId } from './movie';

export interface MovieOpen { path: string; project: MovieProject; step: StepId; workspace: string; shot?: string }
interface MovieEditor {
  workspace: string;
  snapshot: () => { path: string; project: MovieProject | null; dirty: boolean; pending: boolean };
  setPending: (pending: boolean) => void;
  saved: (path: string, project: MovieProject) => void;
  open: (request: MovieOpen) => void;
}
let editor: MovieEditor | null = null;
let pendingOpen: MovieOpen | null = null;
let mutating = false;

export function registerMovieEditor(next: MovieEditor): () => void {
  editor = next;
  if (mutating) next.setPending(true);
  if (pendingOpen) {
    if (pendingOpen.workspace === next.workspace) next.open(pendingOpen);
    pendingOpen = null;
  }
  return () => { if (editor === next) editor = null; };
}

export const currentMovie = () => editor?.snapshot();
export const isMoviePath = (path: string) => path.startsWith(MOVIE_DIR)
  && /^[\p{L}\p{N}_-]+\.movie\.json$/u.test(path.slice(MOVIE_DIR.length));
export function moviePathFor(title: string): string {
  const slug = title.trim().toLowerCase().replace(/[^\p{L}\p{N}_-]+/gu, '-');
  const name = [...slug].slice(0, 55).join('') || 'production';
  return `${MOVIE_DIR}${name}-${crypto.randomUUID().slice(0, 8)}${MOVIE_EXT}`;
}

export async function movieFiles(): Promise<string[]> {
  return [...(await getFileTree()).entries].sort();
}

export async function readMovie(path: string): Promise<MovieProject> {
  if (!isMoviePath(path)) throw new Error('Use a production path returned by movie_list.');
  const current = currentMovie();
  if (current?.path === path && current.project) return current.project;
  const file = await readWorktreeFile(path);
  if (file.binary || file.tooLarge) throw new Error('The production file could not be read.');
  return parseMovie(file.content);
}

export async function saveMovie(path: string, project: MovieProject): Promise<void> {
  if (!isMoviePath(path)) throw new Error('Invalid production path.');
  await writeWorktreeFile(path, JSON.stringify(project, null, 2));
}

export async function withMovieEditor<T>(work: (verifyWorkspace: () => Promise<string>) => Promise<T>, allowDirty = false): Promise<T> {
  const current = editor;
  const state = current?.snapshot();
  if (mutating || state?.pending) throw new Error('The Movie is busy. Retry after the current action finishes.');
  if (state?.dirty && !allowDirty) throw new Error('Save the unsaved production changes in The Movie first.');
  mutating = true;
  current?.setPending(true);
  try {
    const { activePath, repository } = await getAppState();
    const workspace = activePath ?? repository?.localPath;
    if (!workspace || (current && workspace !== current.workspace)) throw new Error('Open the production workspace first.');
    return await work(async () => {
      const state = await getAppState();
      if ((state.activePath ?? state.repository?.localPath) !== workspace) throw new Error('The workspace changed. Retry in the original workspace.');
      return workspace;
    });
  } finally {
    current?.setPending(false);
    if (editor !== current) editor?.setPending(false);
    mutating = false;
  }
}

export function showMovie(request: MovieOpen): void {
  if (!isMenuEnabled('the-movie')) throw new Error('Enable The Movie in Settings to open the production.');
  if (editor?.workspace === request.workspace) editor.open(request);
  else pendingOpen = request;
  window.dispatchEvent(new CustomEvent('pigry:go-screen', { detail: 'the-movie' }));
}

export function notifyMovieSaved(path: string, project: MovieProject): void {
  editor?.saved(path, project);
}

export async function saveMovieTimeline(project: MovieProject, shots: Shot[], roughCut: boolean, open: boolean, verifyWorkspace?: () => Promise<string>): Promise<string> {
  if (open && !isMenuEnabled('videoeditor')) throw new Error('Enable Video Editor in Settings to open the timeline.');
  const label = roughCut ? 'Rough cut' : 'Animatic';
  const timeline = buildMovieTimeline(`${project.title} · ${label}`, shots, roughCut, project.delivery);
  if (verifyWorkspace) {
    const files = new Set(await movieFiles());
    const missing = timeline.assets.find(asset => !files.has(asset.path));
    if (missing) throw new Error(`Timeline source is missing: ${missing.path}`);
    await verifyWorkspace();
  }
  const ref = { owner: USER_OWNER, slug: `${nameSlug(project.title).slice(0, 48)}-${roughCut ? 'cut' : 'animatic'}-${crypto.randomUUID().slice(0, 8)}` };
  const path = await saveVideo(ref, timeline);
  if (open) {
    await verifyWorkspace?.();
    requestOpenVideo(refKey(ref));
  }
  return path;
}
