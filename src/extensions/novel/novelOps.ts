/** Agent operations on a novel (all-or-nothing, with a log) and the compact reader. Pure — node tests import it. */
import {
  addChapter, chapterNumber, cloneNovel, COVERS, countText, findChapter, formatCount, isCover, isStatus, moveChapter, newChapter, novelStats,
  paragraphs, parseGenres, removeChapter, STATUSES,
  type Chapter, type ChapterState, type Novel, type NovelStatus,
} from './novel.ts';

export type Op = { op: string } & Record<string, unknown>;
export interface OpCtx { author: string; now: string }
export interface OpResult { novel: Novel; log: string[]; error?: string; created: string[] }

const COVER_IDS = COVERS.map((c) => c.id).join('|');
const STATUS_IDS = STATUSES.map((s) => s.id).join('|');
export const OP_HELP = [
  'Chapters are addressed by id (best — novel_read lists them), their 1-based number, exact title or part of the title. Paragraph positions are 1-based (novel_read numbers the paragraphs of a chapter).',
  `- set {title?, author?, synopsis?, genres? (list or comma-separated; replaces the genres), status? (${STATUS_IDS}), color? (${COVER_IDS})} — the novel's details`,
  '- add_chapter {title?, body? | text?, at? (1-based position; the end when left out), state? (draft|final), note?} — a new chapter; the log gives its id',
  '- set_chapter {chapter, title?, body?, state?, note?} — body replaces the whole chapter text (one paragraph per line)',
  '- append {chapter, text} — add paragraphs to the end of a chapter',
  '- insert {chapter, text, at? (1-based paragraph; 1, the start, when left out)} — add paragraphs in the middle',
  '- replace {chapter, find, replace, all?} — change an exact piece of text inside one paragraph; it fails when find is missing, or lies in more than one paragraph without all: true (replace: "" deletes it)',
  '- move_chapter {chapter, to (1-based)} · remove_chapter {chapter}',
].join('\n');

const OPS = new Set(['set', 'add_chapter', 'set_chapter', 'append', 'insert', 'replace', 'move_chapter', 'remove_chapter']);

export function parseOps(raw: unknown): { ops: Op[]; errors: string[] } {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : [];
  const errors: string[] = [];
  const ops: Op[] = [];
  if (!Array.isArray(raw) && !(raw && typeof raw === 'object')) errors.push('ops must be an array of {op: …} objects');
  list.forEach((o, i) => {
    if (!o || typeof o !== 'object' || typeof (o as Op).op !== 'string') { errors.push(`op ${i + 1}: needs an "op" name`); return; }
    if (!OPS.has((o as Op).op)) { errors.push(`op ${i + 1}: unknown op "${(o as Op).op}" — use ${[...OPS].join(', ')}`); return; }
    ops.push(o as Op);
  });
  return { ops, errors };
}

class OpError extends Error {}
function fail(m: string): never { throw new OpError(m); }
/** The text of a text argument: a string, or { text } like the paragraphs of a file. */
const text = (v: unknown): string => (typeof v === 'string' ? v : v && typeof v === 'object' && typeof (v as { text?: unknown }).text === 'string' ? String((v as { text: string }).text) : '');
const int = (v: unknown, what: string): number => { const n = Number(v); if (v === undefined || v === null || v === '' || !Number.isFinite(n)) fail(`needs ${what} (a number)`); return Math.round(n); };
const line = (s: string, max: number): string => s.replace(/\s+/g, ' ').trim().slice(0, max);
const short = (c: Chapter): string => `${c.id}${c.title.trim() ? ` "${c.title.trim().slice(0, 40)}"` : ''}`;
const clamp = (n: number, low: number, high: number): number => Math.max(low, Math.min(high, n));

function needChapter(novel: Novel, ref: unknown): Chapter {
  if (ref === undefined || ref === null || String(ref).trim() === '') fail('needs a chapter (its number, id or title)');
  return findChapter(novel, ref) ?? fail(`no chapter "${String(ref)}" (novel_read with include: outline lists the chapters with their ids)`);
}
function stateArg(v: unknown): ChapterState {
  const s = String(v).toLowerCase();
  if (s === 'final' || s === 'done') return 'final';
  if (s === 'draft' || s === 'wip') return 'draft';
  return fail('state must be draft or final');
}
const paragraphsOf = (value: unknown, what: string): string[] => {
  const found = paragraphs(text(value));
  if (!found.length) fail(`needs ${what} with at least one paragraph`);
  return found;
};

export function applyOps(input: Novel, ops: Op[], ctx: OpCtx): OpResult {
  const novel = cloneNovel(input);
  const log: string[] = [];
  const created: string[] = [];
  const touch = (c: Chapter): void => { c.updated = ctx.now; c.by = ctx.author; novel.updated = ctx.now; novel.by = ctx.author; };
  try {
    ops.forEach((op, i) => {
      const at = `op ${i + 1} (${op.op})`;
      try {
        switch (op.op) {
          case 'set': {
            const changed: string[] = [];
            if (op.title !== undefined) { const title = String(op.title).trim().slice(0, 300); if (!title) fail('the title cannot be empty'); novel.title = title; changed.push(`title "${title}"`); }
            if (op.author !== undefined) { novel.author = line(String(op.author), 100); changed.push(`author "${novel.author}"`); }
            if (op.synopsis !== undefined) { novel.synopsis = String(op.synopsis).trim().slice(0, 5000); changed.push(`synopsis (${novel.synopsis.length} characters)`); }
            if (op.genres !== undefined) { novel.genres = parseGenres(op.genres); changed.push(`genres ${novel.genres.join(', ') || '(none)'}`); }
            if (op.status !== undefined) { const s = String(op.status).toLowerCase(); if (!isStatus(s)) fail(`status must be ${STATUS_IDS}`); novel.status = s as NovelStatus; changed.push(`status ${s}`); }
            if (op.color !== undefined) { const c = String(op.color).toLowerCase(); if (!isCover(c)) fail(`color must be ${COVER_IDS}`); novel.color = c; changed.push(`cover colour ${c}`); }
            if (!changed.length) fail('nothing to change (title, author, synopsis, genres, status, color)');
            novel.updated = ctx.now; novel.by = ctx.author;
            log.push(`${at}: ${changed.join(', ')}`);
            break;
          }
          case 'add_chapter': {
            const body = op.body === undefined && op.text === undefined ? [] : paragraphsOf(op.body ?? op.text, 'body');
            const chapter = newChapter({ title: line(String(op.title ?? ''), 300), body, state: op.state === undefined ? 'draft' : stateArg(op.state), note: line(text(op.note), 5000) || undefined, updated: ctx.now, by: ctx.author }, ctx.now);
            const position = addChapter(novel, chapter, op.at === undefined ? undefined : int(op.at, 'at'));
            created.push(chapter.id);
            log.push(`${at}: added chapter ${position} ${short(chapter)} [${chapter.state}] (${chapter.body.length} paragraphs)`);
            break;
          }
          case 'set_chapter': {
            const c = needChapter(novel, op.chapter);
            const changed: string[] = [];
            if (op.title !== undefined) { c.title = line(String(op.title), 300); changed.push('title'); }
            if (op.body !== undefined) { c.body = paragraphs(text(op.body)); changed.push(`text (${c.body.length} paragraphs)`); }
            if (op.state !== undefined) { c.state = stateArg(op.state); changed.push(c.state); }
            if (op.note !== undefined) { const note = line(text(op.note), 5000); if (note) c.note = note; else delete c.note; changed.push('note'); }
            if (!changed.length) fail('nothing to change (title, body, state, note)');
            touch(c);
            log.push(`${at}: ${short(c)} — ${changed.join(', ')}`);
            break;
          }
          case 'append': {
            const c = needChapter(novel, op.chapter);
            const added = paragraphsOf(op.text ?? op.body, 'text');
            c.body.push(...added);
            touch(c);
            log.push(`${at}: appended ${added.length} paragraph(s) to ${short(c)}`);
            break;
          }
          case 'insert': {
            const c = needChapter(novel, op.chapter);
            const added = paragraphsOf(op.text ?? op.body, 'text');
            const position = clamp(int(op.at ?? 1, 'at'), 1, c.body.length + 1);
            c.body.splice(position - 1, 0, ...added);
            touch(c);
            log.push(`${at}: inserted ${added.length} paragraph(s) at ${position} in ${short(c)}`);
            break;
          }
          case 'replace': {
            const c = needChapter(novel, op.chapter);
            const find = String(op.find ?? '');
            if (!find) fail('needs find (the exact text to change)');
            const replacement = String(op.replace ?? '');
            const hits = c.body.map((p, k) => ({ p, k })).filter(({ p }) => p.includes(find));
            if (!hits.length) fail(`${short(c)} has no paragraph containing "${find.slice(0, 60)}" (novel_read shows the paragraphs)`);
            if (hits.length > 1 && op.all !== true) fail(`"${find.slice(0, 60)}" is in ${hits.length} paragraphs of ${short(c)} (${hits.map(({ k }) => k + 1).slice(0, 8).join(', ')}) — put more of the sentence in find, or pass all: true`);
            let count = 0;
            for (const { k } of hits) {
              const found = op.all === true ? c.body[k].split(find).length - 1 : 1;
              // String.replace would read "$&" and "$1" in the replacement; splitting keeps the text as typed.
              c.body[k] = op.all === true ? c.body[k].split(find).join(replacement) : c.body[k].replace(find, () => replacement);
              count += found;
            }
            touch(c);
            log.push(`${at}: ${short(c)} — replaced ${count} occurrence(s) of "${find.slice(0, 40)}"${replacement ? ` with "${replacement.slice(0, 40)}"` : ''}`);
            break;
          }
          case 'move_chapter': {
            const c = needChapter(novel, op.chapter);
            const position = moveChapter(novel, c.id, int(op.to, 'to (the 1-based position)'));
            log.push(`${at}: ${short(c)} moved to position ${position}`);
            break;
          }
          case 'remove_chapter': {
            const c = needChapter(novel, op.chapter);
            const position = chapterNumber(novel, c.id);
            removeChapter(novel, c.id);
            log.push(`${at}: removed chapter ${position} ${short(c)} (${c.body.length} paragraphs)`);
            break;
          }
          default: fail(`unknown op "${op.op}"`);
        }
      } catch (error) {
        if (error instanceof OpError) throw new OpError(`${at}: ${error.message}`);
        throw new OpError(`${at}: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  } catch (error) {
    return { novel: input, log, created: [], error: error instanceof Error ? error.message : String(error) };
  }
  return { novel, log, created };
}
const numberOf = (v: unknown, fallback: number): number => { const n = Number(v); return v === undefined || v === null || v === '' || !Number.isFinite(n) ? fallback : Math.round(n); };

/* ---------------- reading ---------------- */

/** One line: the title, the author, the status and the size. */
export function headline(novel: Novel): string {
  const s = novelStats(novel);
  const size = novel.chapters.some((c) => c.body.length > 0)
    ? `${s.chapters} chapter(s)${s.drafts ? ` (${s.drafts} draft)` : ''} · ${formatCount(s.words)} words · ${formatCount(s.characters)} characters · about ${formatCount(s.minutes)} min`
    : 'no chapters with text yet';
  return `"${novel.title}"${novel.author ? ` by ${novel.author}` : ''} [${novel.status}] · ${size}${novel.genres.length ? ` · genres: ${novel.genres.join(', ')}` : ''}`;
}
export const summarizeNovel = (novel: Novel): string => `${headline(novel)}${novel.synopsis ? `\n  synopsis: ${line(novel.synopsis, 300)}` : ''}`;

/** The chapters as a list: number, id, state, title and size. */
export function outlineNovel(novel: Novel, limit = 400): string {
  const rows = novel.chapters.map((c, i) => {
    const s = countText(c.body);
    return `${i + 1}. ${c.id} [${c.state}] ${c.title.trim() || '(untitled)'} · ${formatCount(s.words)} words, ${s.paragraphs} paragraphs${c.note ? ` · note: ${line(c.note, 120)}` : ''}`;
  });
  return rows.length ? `${rows.slice(0, limit).join('\n')}${rows.length > limit ? `\n[… ${rows.length - limit} more]` : ''}` : '(no chapters yet — add_chapter creates the first)';
}

export interface ReadOptions {
  /** summary (default): the details; outline: summary + the chapter list; chapter: the numbered paragraphs of one chapter. */
  include?: 'summary' | 'outline' | 'chapter';
  chapter?: unknown;
  /** The first paragraph to show (1-based). */
  from?: number;
  /** Paragraphs to show at most (1–1000; 200 by default). */
  limit?: number;
}
/** A novel as the agent reads it: compact, with the ids and numbers its next call needs. */
export function readNovel(novel: Novel, opts: ReadOptions = {}): string {
  const head = summarizeNovel(novel);
  const include = opts.include ?? 'summary';
  if (include === 'summary') return head;
  if (include === 'outline') return `${head}\n${outlineNovel(novel)}`;
  const c = findChapter(novel, opts.chapter);
  if (!c) return `${head}\n(needs a chapter: its number, id or title)\n${outlineNovel(novel)}`;
  const from = clamp(numberOf(opts.from, 1), 1, Math.max(1, c.body.length));
  const limit = clamp(numberOf(opts.limit, 200), 1, 1000);
  const shown = c.body.slice(from - 1, from - 1 + limit);
  const s = countText(c.body);
  const rows = [`## ${chapterNumber(novel, c.id)}. ${c.title.trim() || '(untitled)'} [${c.state}] (${c.id}; ${s.paragraphs} paragraphs, ${formatCount(s.words)} words${c.note ? `; note: ${line(c.note, 200)}` : ''})`];
  shown.forEach((p, i) => rows.push(`    ${from + i}. ${p}`));
  const rest = c.body.length - (from - 1 + shown.length);
  if (rest > 0) rows.push(`[… ${rest} more paragraph(s); read on with from: ${from + shown.length}]`);
  return `${head}\n${rows.join('\n')}`;
}

export interface SearchHit { chapter: Chapter; paragraph: number; text: string }
/** The paragraphs of a novel that hold every word of the query (in any order, either case). */
export function searchNovel(novel: Novel, query: string, limit = 40): SearchHit[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const hits: SearchHit[] = [];
  for (const chapter of novel.chapters) {
    for (let i = 0; i < chapter.body.length && hits.length < limit; i += 1) {
      const lower = chapter.body[i].toLowerCase();
      if (terms.every((t) => lower.includes(t))) hits.push({ chapter, paragraph: i + 1, text: chapter.body[i] });
    }
    if (hits.length >= limit) break;
  }
  return hits;
}
/** A search hit as a line: where it is and the sentence around the first word of the query. */
export function formatHit(hit: SearchHit, number: number, query: string): string {
  const first = query.toLowerCase().split(/\s+/).find(Boolean) ?? '';
  const at = first ? hit.text.toLowerCase().indexOf(first) : 0;
  const from = Math.max(0, at - 80);
  const end = Math.max(from, at) + 160;
  const snippet = `${from > 0 ? '…' : ''}${hit.text.slice(from, end)}${end < hit.text.length ? '…' : ''}`;
  return `- chapter ${number} ${hit.chapter.id} "${hit.chapter.title.trim() || '(untitled)'}" ¶${hit.paragraph}: ${snippet}`;
}
