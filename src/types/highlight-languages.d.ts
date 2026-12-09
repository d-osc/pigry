// highlight.js ships one grammar per file (`lib/languages/<name>`) but types only
// its main entry — these are the grammar modules the markdown highlighter loads.
declare module 'highlight.js/lib/languages/*' {
  import type { LanguageFn } from 'lowlight';
  const language: LanguageFn;
  export default language;
}
