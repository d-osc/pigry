/** What the reader looks like and where it stopped in each novel: kept on this computer (localStorage), never in the
 * workspace — a reading position is not a change to the novel. Pure apart from the storage it is handed. */
import type { ReadPosition } from './novel.ts';

/** How a novel is shown: the writing desk or the reader. */
export type BookView = 'write' | 'read';
export type ReaderFont = 'sans' | 'serif';
export type ReaderLeading = 'compact' | 'normal' | 'relaxed';
export type ReaderWidth = 'narrow' | 'medium' | 'wide';
export type ReaderTheme = 'auto' | 'paper' | 'sepia' | 'night';
export interface ReaderSettings { font: ReaderFont; size: number; leading: ReaderLeading; width: ReaderWidth; theme: ReaderTheme }
export const READER_DEFAULT: ReaderSettings = { font: 'sans', size: 19, leading: 'normal', width: 'medium', theme: 'auto' };
export const READER_SIZE = { min: 14, max: 28 } as const;
export const READER_OPTIONS: { font: ReaderFont[]; leading: ReaderLeading[]; width: ReaderWidth[]; theme: ReaderTheme[] } = {
  font: ['sans', 'serif'], leading: ['compact', 'normal', 'relaxed'], width: ['narrow', 'medium', 'wide'], theme: ['auto', 'paper', 'sepia', 'night'],
};

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;
const READER_KEY = 'pigry:novel-reader';
const PROGRESS_KEY = 'pigry:novel-progress';
const LAST_KEY = 'pigry:novel-last';
const VIEW_KEY = 'pigry:novel-view';

const computer = (): StorageLike | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};
function readJson(key: string, where: StorageLike | null): Record<string, unknown> {
  try {
    const raw = where?.getItem(key);
    const value: unknown = raw ? JSON.parse(raw) : null;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch { return {}; }
}
function writeJson(key: string, value: unknown, where: StorageLike | null): void {
  try { where?.setItem(key, JSON.stringify(value)); } catch { /* full or unavailable: the setting lasts for the session */ }
}
const oneOf = <T extends string>(options: readonly T[], value: unknown, fallback: T): T => (options.includes(value as T) ? value as T : fallback);

/** The look of the reader, with anything unreadable in storage put back to its default. */
export function readReaderSettings(where: StorageLike | null = computer()): ReaderSettings {
  const raw = readJson(READER_KEY, where);
  return {
    font: oneOf(READER_OPTIONS.font, raw.font, READER_DEFAULT.font),
    size: typeof raw.size === 'number' && raw.size >= READER_SIZE.min && raw.size <= READER_SIZE.max ? Math.round(raw.size) : READER_DEFAULT.size,
    leading: oneOf(READER_OPTIONS.leading, raw.leading, READER_DEFAULT.leading),
    width: oneOf(READER_OPTIONS.width, raw.width, READER_DEFAULT.width),
    theme: oneOf(READER_OPTIONS.theme, raw.theme, READER_DEFAULT.theme),
  };
}
export function writeReaderSettings(settings: ReaderSettings, where: StorageLike | null = computer()): void {
  writeJson(READER_KEY, settings, where);
}

const position = (value: unknown): ReadPosition | null => {
  const p = value as Partial<ReadPosition> | null;
  return p && typeof p.chapter === 'string' && typeof p.paragraph === 'number' && p.paragraph >= 1 ? { chapter: p.chapter, paragraph: Math.round(p.paragraph) } : null;
};
/** Where the reader stopped in every novel, by "owner/name". */
export function readProgress(where: StorageLike | null = computer()): Record<string, ReadPosition> {
  const out: Record<string, ReadPosition> = {};
  for (const [key, value] of Object.entries(readJson(PROGRESS_KEY, where))) { const p = position(value); if (p) out[key] = p; }
  return out;
}
export function writeProgress(progress: Record<string, ReadPosition | null>, where: StorageLike | null = computer()): void {
  const kept: Record<string, ReadPosition> = {};
  for (const [key, value] of Object.entries(progress)) if (value) kept[key] = value;
  writeJson(PROGRESS_KEY, kept, where);
}

/** The novel opened last, which the menu opens again. */
export const readLastNovel = (where: StorageLike | null = computer()): string | null => {
  const key = readJson(LAST_KEY, where).key;
  return typeof key === 'string' && key ? key : null;
};
export const writeLastNovel = (key: string | null, where: StorageLike | null = computer()): void => writeJson(LAST_KEY, key ? { key } : {}, where);
/** The view each novel was last shown in. */
export const readViews = (where: StorageLike | null = computer()): Record<string, BookView> => {
  const out: Record<string, BookView> = {};
  for (const [key, value] of Object.entries(readJson(VIEW_KEY, where))) if (value === 'read' || value === 'write') out[key] = value;
  return out;
};
export function writeView(key: string, view: BookView, where: StorageLike | null = computer()): void {
  writeJson(VIEW_KEY, { ...readViews(where), [key]: view }, where);
}
