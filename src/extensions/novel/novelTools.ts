/** Agent tools for the Novel Maker menu. Novels are plain files (.pigry/novels/<owner>/<name>.novel.json, one folder per agent).
 * The tools list and read them, search their text, create one — blank, from text / Markdown / a list of chapters, or by
 * importing a workspace .txt, .md or .epub file — apply editing operations (all-or-nothing, with a log), export txt / md / html
 * into the workspace and open a novel in the menu. */
import type { ToolSpec } from '../../lib/agentTools';
import { writeWorktreeFile } from '../../lib/tauriClient';
import { ownerSlug, refKey, type OwnedRef } from '../../lib/ownedFiles';
import {
  chapterNumber, findChapter, isStatus, novelFromChapters, novelToHtml, novelToMarkdown, novelToText, nowIso, paragraphs, parseGenres, splitNovelText,
  type ChapterDraft, type Novel, type NovelStatus, type SplitMode,
} from './novel';
import { applyOps, formatHit, headline, OP_HELP, parseOps, readNovel, searchNovel, summarizeNovel } from './novelOps';
import { readEpub } from './novelEpub';
import { flushNovelEditors, freshNovelRef, listNovelRefs, loadNovel, loadShelf, novelPath, readNovelSource, requestOpenNovel, resolveNovelRef, saveNovel } from './novelStore';

const nameOf = (input: Record<string, unknown>): string => String(input.name ?? input.novel ?? '').trim();
const agentOf = (input: Record<string, unknown>): string | undefined => (typeof input.agent === 'string' && input.agent ? input.agent : undefined);
const callerOf = (input: Record<string, unknown>): string => ownerSlug(agentOf(input) ?? 'agent');
const fail = (message: string): string => `error: ${message}`;
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const asList = (value: unknown): unknown => { if (typeof value === 'string' && value.trim()) { try { return JSON.parse(value); } catch { return value; } } return value; };
const object = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const numberOf = (value: unknown, fallback: number, low: number, high: number): number => { const n = Number(value); return value === undefined || value === null || value === '' || !Number.isFinite(n) ? fallback : Math.max(low, Math.min(high, Math.round(n))); };
const SPLIT_MODES: SplitMode[] = ['auto', 'headings', 'whole', 'size'];
const FORMATS = ['txt', 'md', 'html'];
interface Opened { ref: OwnedRef; novel: Novel; warnings: string[] }

async function open(input: Record<string, unknown>): Promise<Opened | string> {
  const name = nameOf(input);
  if (!name) return fail('needs a novel: its title, or owner/name (see novel_list)');
  await flushNovelEditors();
  const resolved = await resolveNovelRef(name, callerOf(input));
  if ('error' in resolved) return fail(`${resolved.error} (see novel_list)`);
  try {
    const { ref, novel, warnings } = await loadNovel(resolved.ref);
    return { ref, novel, warnings };
  } catch (error) {
    return fail(`could not read novel "${name}" — ${message(error)}`);
  }
}
/** Chapters given as [{ title, body }] (or bare strings): the paragraphs of each body, empty ones left out. */
function draftsOf(list: unknown): ChapterDraft[] {
  return (Array.isArray(list) ? list : []).map((item) => {
    const c = object(item);
    return { title: typeof item === 'string' ? '' : String(c.title ?? '').trim(), body: paragraphs(String(typeof item === 'string' ? item : c.body ?? c.text ?? '')) };
  }).filter((c) => c.title || c.body.length);
}
function exportPath(raw: unknown, fallback: string, ext: string): { path: string } | { error: string } {
  const path = (typeof raw === 'string' && raw.trim() ? raw.trim() : fallback).replace(/\\/g, '/');
  if (!path.startsWith('.pigry/') || /^[A-Za-z]:/.test(path) || path.split('/').includes('..') || !path.toLowerCase().endsWith(`.${ext}`)) {
    return { error: `path must stay inside .pigry/ (no "..") and end in .${ext}, e.g. .pigry/novels/exports/book.${ext}` };
  }
  return { path };
}

const opsSchema = { type: 'array', items: { type: 'object', properties: { op: { type: 'string' } }, required: ['op'] }, description: 'Operations applied in order, all-or-nothing (a JSON string of the array is also accepted)' };

export const NOVEL_TOOLS: ToolSpec[] = [
  {
    id: 'novel_list',
    name: 'novel_list',
    description: 'List the novels saved in the workspace (.pigry/novels/<owner>/) with their author, status, size and first chapter titles. The user\'s own novels are under user/.',
    input_schema: { type: 'object', properties: {} },
    run: async () => {
      await flushNovelEditors();
      const shelf = await loadShelf();
      if (!shelf.length) return 'No novels yet. Create one with novel_write, or with New novel in the Novel Maker menu.';
      return shelf.map(({ ref, novel }) => {
        const titled = novel.chapters.filter((c) => c.title.trim() || c.body.length);
        const first = titled.slice(0, 6).map((c) => c.title.trim() || '(untitled)');
        return `- ${refKey(ref)} (${novel.id}): ${headline(novel)}${first.length ? `\n    ${first.join(' · ')}${titled.length > 6 ? ' · …' : ''}` : ''}`;
      }).join('\n');
    },
  },
  {
    id: 'novel_read',
    name: 'novel_read',
    description: 'Read a novel. include: summary (default — title, author, status, size, synopsis), outline (the chapters with their ids, state, titles and sizes) or chapter (the paragraphs of one chapter, numbered, 200 at a time — read on with from). Chapters are found by number, id or title.',
    input_schema: {
      type: 'object',
      properties: { name: { type: 'string', description: 'Novel title, or owner/name' }, include: { type: 'string', enum: ['summary', 'outline', 'chapter'] }, chapter: { type: 'string', description: 'Chapter number, id or title (for include: chapter)' }, from: { type: 'number', description: 'First paragraph to show (1-based)' }, limit: { type: 'number', description: 'Paragraphs to show at most (1–1000; 200)' } },
      required: ['name'],
    },
    run: async (input) => {
      const opened = await open(input);
      if (typeof opened === 'string') return opened;
      const include = input.include === 'outline' || input.include === 'chapter' ? input.include : 'summary';
      const body = readNovel(opened.novel, { include, chapter: input.chapter, from: typeof input.from === 'number' ? input.from : undefined, limit: typeof input.limit === 'number' ? input.limit : undefined });
      return `${refKey(opened.ref)}\n${body}${opened.warnings.length ? `\nRepaired on load:\n- ${opened.warnings.join('\n- ')}` : ''}`;
    },
  },
  {
    id: 'novel_search',
    name: 'novel_search',
    description: 'Search the text of every novel (or one novel with name) for paragraphs that hold every word of the query; returns the novel, chapter, paragraph number and the sentence around the match.',
    input_schema: { type: 'object', properties: { query: { type: 'string' }, name: { type: 'string', description: 'Only this novel (title, or owner/name)' }, limit: { type: 'number', description: 'Paragraphs to return at most (1–100; 40)' } }, required: ['query'] },
    run: async (input) => {
      const query = String(input.query ?? '').trim();
      if (!query) return fail('needs a query');
      const limit = numberOf(input.limit, 40, 1, 100);
      let shelf: Array<{ ref: OwnedRef; novel: Novel }>;
      if (nameOf(input)) {
        const opened = await open(input);
        if (typeof opened === 'string') return opened;
        shelf = [opened];
      } else {
        await flushNovelEditors();
        shelf = await loadShelf();
      }
      const hits: string[] = [];
      for (const { ref, novel } of shelf) {
        hits.push(...searchNovel(novel, query, limit - hits.length).map((hit) => `${refKey(ref)} ${formatHit(hit, chapterNumber(novel, hit.chapter.id), query)}`));
        if (hits.length >= limit) break;
      }
      if (!hits.length) return `No paragraph holds every word of "${query}".`;
      return `${hits.length} paragraph(s) with "${query}":\n${hits.join('\n')}`;
    },
  },
  {
    id: 'novel_write',
    name: 'novel_write',
    description: `Create a novel in your own folder, named after its title: blank, from text or Markdown (cut into chapters at their titles — "ตอนที่ 1", "บทที่ ๑๒", "Chapter 3", Markdown headings — with split you choose how), from a list of chapters, or by importing a workspace file (.txt, .md or .epub) with path. The title, author and synopsis in front of an imported story are kept. It is shown in the Novel Maker menu. To change a novel that exists use novel_edit.`,
    input_schema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'The title. Left out, the title found in the text (or the file name) is used' },
        author: { type: 'string' }, synopsis: { type: 'string' },
        genres: { type: 'array', items: { type: 'string' }, description: 'Genres or tags' },
        status: { type: 'string', enum: ['draft', 'ongoing', 'completed', 'hiatus'] },
        text: { type: 'string', description: 'The story as one text: its first lines name the title and the author' },
        markdown: { type: 'string', description: 'The story as Markdown (same as text, with "#" headings understood)' },
        chapters: { type: 'array', description: 'The chapters as they are', items: { type: 'object', properties: { title: { type: 'string' }, body: { type: 'string', description: 'The chapter text, one paragraph per line' } }, required: ['body'] } },
        path: { type: 'string', description: 'A workspace .txt, .md or .epub file to import' },
        split: { type: 'string', enum: SPLIT_MODES, description: 'How text / markdown is cut into chapters: auto (default — by the chapter titles, by length when there are none), headings, whole (one chapter) or size (about 6,000 characters each)' },
      },
    },
    run: async (input) => {
      const caller = callerOf(input);
      const split: SplitMode = SPLIT_MODES.includes(input.split as SplitMode) ? (input.split as SplitMode) : 'auto';
      const path = typeof input.path === 'string' ? input.path.trim() : '';
      const text = typeof input.markdown === 'string' ? input.markdown : typeof input.text === 'string' ? input.text : '';
      if (path && text) return fail('give either path or text, not both');
      await flushNovelEditors();
      let source: { title: string; author: string; synopsis: string; chapters: ChapterDraft[] };
      const notes: string[] = [];
      if (path) {
        try {
          const file = await readNovelSource(path);
          if (file.kind === 'epub') {
            const book = await readEpub(file.bytes);
            if (!book.chapters.length) return fail(`no page with text was found in ${path}${book.warnings.length ? ` — ${book.warnings.join('; ')}` : ''}`);
            source = { title: book.title, author: book.author, synopsis: '', chapters: book.chapters };
            notes.push(...book.warnings);
          } else source = splitNovelText(file.text, { mode: split, markdown: file.markdown });
        } catch (error) { return fail(`could not import ${path} — ${message(error)}`); }
      } else if (input.chapters !== undefined) source = { title: '', author: '', synopsis: '', chapters: draftsOf(input.chapters) };
      else if (text) source = splitNovelText(text, { mode: split, markdown: typeof input.markdown === 'string' });
      else source = { title: '', author: '', synopsis: '', chapters: [] };
      const title = (nameOf(input) || source.title || path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '')).trim().slice(0, 300);
      if (!title) return fail('needs a name (the title of the novel)');
      const ref = await freshNovelRef(title, caller);
      if ((await listNovelRefs()).some((r) => refKey(r) === refKey(ref))) return fail(`the novel ${refKey(ref)} already exists — change it with novel_edit, or give this one another name`);
      const status = isStatus(input.status) ? input.status as NovelStatus : 'draft';
      const novel = novelFromChapters(source, {
        title, author: input.author === undefined ? undefined : String(input.author).slice(0, 100), synopsis: input.synopsis === undefined ? undefined : String(input.synopsis).slice(0, 5000),
        genres: parseGenres(input.genres ?? []), status,
      }, nowIso());
      try {
        const saved = await saveNovel(ref, novel, 'agent');
        return `saved ${saved}\n${headline(novel)}${notes.length ? `\nNotes:\n- ${notes.slice(0, 10).join('\n- ')}` : ''}\nShow it to the user with novel_open.`;
      } catch (error) { return fail(`could not save the novel — ${message(error)}`); }
    },
  },
  {
    id: 'novel_edit',
    name: 'novel_edit',
    description: `Change a novel with a list of operations, applied in order and saved only if all of them work; returns a log with the ids of new chapters. ${OP_HELP}`,
    input_schema: { type: 'object', properties: { name: { type: 'string', description: 'Novel title, or owner/name' }, ops: opsSchema }, required: ['name', 'ops'] },
    run: async (input) => {
      if (!nameOf(input)) return fail('novel_edit needs a name');
      const { ops, errors } = parseOps(asList(input.ops));
      if (errors.length) return fail(`nothing was applied\n- ${errors.join('\n- ')}`);
      if (ops.length === 0) return fail('novel_edit needs at least one operation');
      const opened = await open(input);
      if (typeof opened === 'string') return opened;
      const result = applyOps(opened.novel, ops, { author: callerOf(input), now: nowIso() });
      if (result.error) return fail(`${result.error}\nnothing was saved${result.log.length ? ` (the ops before it worked: ${result.log.join('; ')})` : ''}`);
      try {
        const path = await saveNovel(opened.ref, result.novel, 'agent');
        return `saved ${path}\n${result.log.slice(0, 80).join('\n')}${result.log.length > 80 ? `\n…${result.log.length - 80} more` : ''}\n${summarizeNovel(result.novel)}`;
      } catch (error) { return fail(`could not save the novel — ${message(error)}`); }
    },
  },
  {
    id: 'novel_export',
    name: 'novel_export',
    description: 'Export a novel as a file in the workspace: txt (plain text), md (Markdown) or html (one web page that reads like a book — open it in a browser and print it for a PDF).',
    input_schema: { type: 'object', properties: { name: { type: 'string', description: 'Novel title, or owner/name' }, format: { type: 'string', enum: [...FORMATS, 'text', 'markdown'] }, path: { type: 'string', description: 'Output path under .pigry/ (default: next to the novel)' } }, required: ['name', 'format'] },
    run: async (input) => {
      const format = String(input.format ?? '').replace(/^text$/, 'txt').replace(/^markdown$/, 'md');
      if (!FORMATS.includes(format)) return fail('format must be txt, md or html');
      const opened = await open(input);
      if (typeof opened === 'string') return opened;
      const dest = exportPath(input.path, novelPath(opened.ref).replace(/\.novel\.json$/, `.${format}`), format);
      if ('error' in dest) return fail(dest.error);
      try {
        await writeWorktreeFile(dest.path, format === 'txt' ? novelToText(opened.novel) : format === 'md' ? novelToMarkdown(opened.novel) : novelToHtml(opened.novel));
        return `saved ${dest.path}${format === 'html' ? ' — a page that reads like a book; open it in a browser and print or save as PDF' : ''}.`;
      } catch (error) { return fail(`could not write ${dest.path} — ${message(error)}`); }
    },
  },
  {
    id: 'novel_open',
    name: 'novel_open',
    description: 'Open a novel in the Novel Maker menu so the user can see it: at its writing desk, or in the reader (view: read) — optionally at one chapter (number, id or title).',
    input_schema: { type: 'object', properties: { name: { type: 'string', description: 'Novel title, or owner/name' }, chapter: { type: 'string', description: 'Chapter number, id or title to open' }, view: { type: 'string', enum: ['write', 'read'], description: 'write (default): the editor; read: the reader' } }, required: ['name'] },
    run: async (input) => {
      const opened = await open(input);
      if (typeof opened === 'string') return opened;
      let chapter: string | undefined;
      if (input.chapter !== undefined && String(input.chapter).trim()) {
        const found = findChapter(opened.novel, input.chapter);
        if (!found) return fail(`no chapter "${String(input.chapter)}" in ${refKey(opened.ref)}`);
        chapter = found.id;
      }
      const view = input.view === 'read' ? 'read' : 'write';
      requestOpenNovel(refKey(opened.ref), chapter, view);
      return `opened "${refKey(opened.ref)}" in the Novel Maker menu (${view === 'read' ? 'the reader' : 'the writing desk'})${chapter ? ` at chapter ${chapterNumber(opened.novel, chapter)} "${opened.novel.chapters.find((c) => c.id === chapter)?.title}"` : ''}`;
    },
  },
];
