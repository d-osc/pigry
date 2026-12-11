/** The font of text added in the editor: Sarabun (Thai and Latin, under the SIL Open Font License — see
 * fonts/OFL.txt). The page canvas and the saved file both take it from here, so what is typed is what is saved. */
import regularUrl from './fonts/Sarabun-Regular.ttf?url';
import boldUrl from './fonts/Sarabun-Bold.ttf?url';
import { openFont } from './fontkit.ts';
import type { TextMetrics } from './pdf.ts';
import type { MeasureText, SaveFonts } from './pdfSave.ts';

export const PDF_FONT_FAMILY = 'Pigry PDF';

export interface LoadedFonts extends SaveFonts, TextMetrics {}

let loading: Promise<LoadedFonts> | null = null;

/** Reads both font files once, registers them with the page for the canvas, and measures the line height. */
export function loadPdfFonts(): Promise<LoadedFonts> {
  if (!loading) {
    loading = (async (): Promise<LoadedFonts> => {
      const read = async (url: string): Promise<Uint8Array> => new Uint8Array(await (await fetch(url)).arrayBuffer());
      const [regular, bold] = await Promise.all([read(regularUrl), read(boldUrl)]);
      for (const [bytes, weight] of [[regular, '400'], [bold, '700']] as const) {
        // Its own copy of the bytes: a font source has to own its buffer.
        const face = new FontFace(PDF_FONT_FAMILY, bytes.slice().buffer as ArrayBuffer, { weight });
        await face.load();
        document.fonts.add(face);
      }
      const font = openFont(regular);
      return {
        regular, bold,
        ascent: font.ascent / font.unitsPerEm,
        descent: font.descent / font.unitsPerEm,
        lineHeight: (font.ascent - font.descent + font.lineGap) / font.unitsPerEm,
      };
    })().catch((error: unknown) => {
      loading = null;
      throw error;
    });
  }
  return loading;
}

/** Widths as the page canvas measures them, with the shaping the saved file is given (kerning, no ligatures). */
export function canvasMeasure(context: CanvasRenderingContext2D): MeasureText {
  // Not every browser's types give a canvas a ligature setting; where it has one (Chromium), it is switched off.
  const canvas = context as CanvasRenderingContext2D & { fontVariantLigatures?: string };
  return (text, style) => {
    context.font = `${style.bold ? '700 ' : ''}${style.size}px "${PDF_FONT_FAMILY}"`;
    canvas.fontVariantLigatures = 'none';
    return context.measureText(text).width;
  };
}

/** The CSS font of a text mark for the box it is edited in. */
export const fontSpec = (size: number, bold: boolean): string => `${bold ? '700 ' : '400 '}${size}px/normal "${PDF_FONT_FAMILY}", sans-serif`;
