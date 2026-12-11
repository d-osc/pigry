/** pdf.js as the editor uses it: pages are drawn on canvases. The library, its worker and the folders it fetches at run
 * time (CMaps, substitute fonts and WASM decoders under `/pdfjs/`, put beside the app by the bundler) load when the
 * first PDF opens, so they are not part of the application's start-up. */
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import type { PageSize } from './pdf.ts';

type PdfJs = typeof import('pdfjs-dist');

/** Called when a file needs its password; null cancels opening it. */
export type PasswordPrompt = (wrong: boolean) => Promise<string | null>;

export interface RenderedPdf {
  /** Size of every page as the file shows it (turned as the file turns it), and the turn the file gives it. */
  pages: PageSize[];
  /** Starts drawing page `index` on `canvas` at `scale` (pixels per point); the canvas is resized to fit. `rotation`
   * turns the page instead of the file's own turn (0 is the page as it lies in the file). */
  render(index: number, canvas: HTMLCanvasElement, scale: number, rotation?: number): Promise<RenderTask>;
  /** Reads the text of a page (what the search looks through). */
  text(index: number): Promise<string>;
  destroy(): void;
}

let loading: Promise<PdfJs> | null = null;

export function loadPdfJs(): Promise<PdfJs> {
  if (!loading) {
    loading = import('pdfjs-dist').then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
      return pdfjs;
    });
  }
  return loading;
}

/** Opens a PDF file held in memory. The buffer is copied: the worker takes its own over. */
export async function openPdf(bytes: Uint8Array, askPassword?: PasswordPrompt): Promise<RenderedPdf> {
  const pdfjs = await loadPdfJs();
  const base = `${import.meta.env.BASE_URL}pdfjs/`;
  const task: PDFDocumentLoadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    iccUrl: `${base}wasm/`,
  });
  let givenUp = false;
  task.onPassword = (update: (password: string) => void, reason: number) => {
    if (!askPassword) return;
    void askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD).then((password) => {
      if (password === null) {
        givenUp = true;
        void task.destroy().catch(() => undefined);
      } else update(password);
    });
  };
  let pdf: PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch (error) {
    // Destroying the task after the password was given up is how it is stopped; that is not a failure of the file.
    if (givenUp) throw new Error('The PDF was not opened: it needs its password.');
    throw error;
  }
  const pages: PageSize[] = [];
  const proxies: PDFPageProxy[] = [];
  for (let index = 0; index < pdf.numPages; index++) {
    const page = await pdf.getPage(index + 1);
    const box = page.getViewport({ scale: 1 });
    pages.push({ w: box.width, h: box.height, rotate: page.rotate });
    proxies.push(page);
  }
  return {
    pages,
    render: async (index, canvas, scale, rotation) => {
      const page = proxies[index];
      if (!page) throw new Error(`Page ${index + 1} is not in this file.`);
      const viewport = page.getViewport(rotation === undefined ? { scale } : { scale, rotation });
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('The page could not be drawn: the window gave no canvas to draw it on.');
      return page.render({ canvas, canvasContext: context, viewport });
    },
    text: async (index) => {
      const page = proxies[index];
      return page ? (await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join(' ') : '';
    },
    destroy: () => void task.destroy().catch(() => undefined),
  };
}
