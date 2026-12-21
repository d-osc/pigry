/** Opening a file of the workspace in the application made for it (see fileApps.ts). A PDF is the
 * PDF Editor's own file, with its draft beside it. An Excel workbook, a Word document and a
 * PowerPoint presentation are imported once — as File ▸ Import does — into a document of Sheet,
 * Docs or Slides, and every later click opens that document again: `.pigry/opened-in-app.json`
 * keeps which document each file became. */
import { readBinaryChunked, readWorktreeFile, writeWorktreeFile } from './tauriClient';
import { refKey, type ImportedFile } from './ownedFiles';
import { appForFile, fileTitle, type FileApp } from './fileApps';

const OPENED = '.pigry/opened-in-app.json';

/** The document each file became, by its path in the workspace. */
type Opened = Record<string, string>;

async function readOpened(): Promise<Opened> {
  try {
    const file = await readWorktreeFile(OPENED);
    if (file.binary || file.tooLarge) return {};
    const parsed: unknown = JSON.parse(file.content);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Opened) : {};
  } catch {
    // Nothing has been opened in the workspace yet.
    return {};
  }
}

type OfficeApp = Exclude<FileApp, 'pdf'>;

const stores = {
  sheet: () => import('../extensions/sheet/sheetStore'),
  docs: () => import('../extensions/docs/docsStore'),
  slides: () => import('../extensions/slides/slidesStore'),
};

async function importFile(app: OfficeApp, title: string, bytes: Uint8Array): Promise<ImportedFile> {
  if (app === 'sheet') return (await stores.sheet()).importSheetFile(title, bytes);
  if (app === 'docs') return (await stores.docs()).importDocFile(title, bytes);
  return (await stores.slides()).importDeckFile(title, bytes);
}

/** Whether the application still has the document a file became: it may have been deleted there. */
async function documentExists(app: OfficeApp, key: string): Promise<boolean> {
  const refs =
    app === 'sheet'
      ? await (await stores.sheet()).listSheetRefs()
      : app === 'docs'
        ? await (await stores.docs()).listDocRefs()
        : await (await stores.slides()).listDeckRefs();
  return refs.some((ref) => refKey(ref) === key);
}

async function requestOpen(app: OfficeApp, key: string): Promise<void> {
  if (app === 'sheet') (await stores.sheet()).requestOpenSheet(key);
  else if (app === 'docs') (await stores.docs()).requestOpenDoc(key);
  else (await stores.slides()).requestOpenDeck(key);
}

async function open(path: string, app: FileApp | null): Promise<string[]> {
  if (!app) throw new Error(`${path} does not open in an application.`);
  if (app === 'pdf') {
    // The PDF Editor keeps a draft of the file itself and saves back into it.
    (await import('../extensions/pdf/pdfStore')).requestOpenPdf(path);
    return [];
  }
  const opened = await readOpened();
  const known = opened[path];
  if (known && (await documentExists(app, known))) {
    await requestOpen(app, known);
    return [];
  }
  const { key, warnings } = await importFile(app, fileTitle(path), await readBinaryChunked(path));
  await writeWorktreeFile(OPENED, JSON.stringify({ ...opened, [path]: key }, null, 2));
  await requestOpen(app, key);
  return warnings;
}

const opening = new Map<string, Promise<string[]>>();

/** Opens `path` in its application and gives what the import left out, to be said. A click while
 * the file is still being opened joins that one. */
export function openInApp(path: string): Promise<string[]> {
  const pending = opening.get(path);
  if (pending) return pending;
  const started = open(path, appForFile(path)).finally(() => opening.delete(path));
  opening.set(path, started);
  return started;
}
