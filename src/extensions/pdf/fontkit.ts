/** @pdf-lib/fontkit as the editor uses it.
 *
 * The package is one bundle with a single default export at run time (a UMD file for Node, an ES file for the bundler),
 * although its types list the functions by name — so the default export is picked where there is one. */
import * as bundle from '@pdf-lib/fontkit';

export type { Font } from '@pdf-lib/fontkit';

/** The part of the library the editor calls (its types do not name it). */
export interface Fontkit {
  create(buffer: Uint8Array, postscriptName?: string): bundle.Font;
}

type Bundle = typeof bundle;
const loaded = ((bundle as unknown as { default?: Bundle }).default ?? bundle) as unknown as Fontkit;

export const fontkit: Fontkit = loaded;

/** Reads a TrueType or OpenType font file (the bundled Sarabun files) for its metrics and shaping. */
export const openFont = (bytes: Uint8Array): bundle.Font => loaded.create(bytes);
