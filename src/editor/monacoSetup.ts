/**
 * Monaco bootstrap — bundles the editor locally and registers the app themes
 * for code editors and diff views.
 */
import * as monaco from 'monaco-editor';
import editorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import tsWorker from 'monaco-editor/language/typescript/ts.worker.js?worker';
import { loader } from '@monaco-editor/react';

self.MonacoEnvironment = {
  getWorker(_workerId, label) {
    switch (label) {
      case 'typescript':
      case 'javascript':
        return new tsWorker();
      default:
        return new editorWorker();
    }
  },
};

// Monaco rejects an in-flight diff computation when its diff editor is disposed (navigating away, switching files):
// a cancellation, not an error — keep it out of the unhandled-rejection reports.
if (typeof window !== 'undefined') {
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: string } | string | undefined;
    const message = typeof reason === 'string' ? reason : reason?.message;
    if (message === 'no diff result available') event.preventDefault();
  });
}

loader.config({ monaco });

// Both themes take their colors from VS Code's default themes (Default Dark Modern,
// Default Light Modern) and their syntax colors from Dark+ and Light+. Monaco falls back
// from a specific token class (`type.identifier.ts`) to its parents (`type.identifier`,
// `type`), so the general classes cover every language.
const SYNTAX: Record<'dark' | 'light', Record<string, string>> = {
  dark: {
    identifier: '9cdcfe', variable: '9cdcfe', type: '4ec9b0', annotation: 'dcdcaa', constant: '569cd6',
    keyword: '569cd6', metatag: '569cd6', tag: '569cd6', 'tag.css': 'd7ba7d',
    string: 'ce9178', number: 'b5cea8', regexp: 'd16969', comment: '6a9955',
    delimiter: 'd4d4d4', operator: 'd4d4d4', invalid: 'f14c4c',
  },
  light: {
    identifier: '001188', variable: '001188', type: '267f99', annotation: '795e26', constant: '0070c1',
    keyword: '0000ff', metatag: '800000', tag: '800000', 'tag.css': '800000',
    string: 'a31515', number: '098658', regexp: '811f3f', comment: '008000',
    delimiter: '000000', operator: '000000', invalid: 'cd3131',
  },
};

function syntaxRules(mode: 'dark' | 'light'): monaco.editor.ITokenThemeRule[] {
  return Object.entries(SYNTAX[mode]).map(([token, foreground]) => ({ token, foreground }));
}

monaco.editor.defineTheme('pigry-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: syntaxRules('dark'),
  colors: {
    'editor.background': '#1f1f1f', 'editor.foreground': '#cccccc',
    'editorGutter.background': '#1f1f1f',
    'editorLineNumber.foreground': '#6e7681',
    'editorLineNumber.activeForeground': '#cccccc',
    'editor.lineHighlightBackground': '#ffffff08', 'editor.lineHighlightBorder': '#282828',
    'editorCursor.foreground': '#aeafad',
    'editor.selectionBackground': '#264f78', 'editor.inactiveSelectionBackground': '#3a3d41',
    'editor.selectionHighlightBackground': '#add6ff26',
    'editorIndentGuide.background': '#404040', 'editorIndentGuide.activeBackground': '#707070',
    'editorWidget.background': '#202020', 'editorWidget.border': '#454545',
    'editorSuggestWidget.background': '#202020', 'editorHoverWidget.background': '#202020',
    'editorOverviewRuler.border': '#010409',
    'editorBracketMatch.background': '#0064001a', 'editorBracketMatch.border': '#888888',
    'scrollbarSlider.background': '#79797940',
    'scrollbarSlider.hoverBackground': '#646464b3',
    'scrollbarSlider.activeBackground': '#bfbfbf40',
    'diffEditor.insertedLineBackground': '#9bb95533', 'diffEditor.insertedTextBackground': '#9ccc2c33',
    'diffEditor.removedLineBackground': '#ff000033', 'diffEditor.removedTextBackground': '#ff000033',
    'diffEditor.diagonalFill': '#cccccc33',
    'diffEditorOverview.insertedForeground': '#81b88b80', 'diffEditorOverview.removedForeground': '#f8514980',
    'editorGutter.addedBackground': '#2ea043', 'editorGutter.deletedBackground': '#f85149',
    'editorGutter.modifiedBackground': '#0078d4',
    'editorError.foreground': '#f14c4c', 'editorWarning.foreground': '#cca700', 'editorInfo.foreground': '#59a4f9',
  },
});

monaco.editor.defineTheme('pigry-light', {
  base: 'vs', inherit: true, rules: syntaxRules('light'),
  colors: {
    'editor.background': '#ffffff', 'editor.foreground': '#3b3b3b',
    'editorGutter.background': '#ffffff',
    'editorLineNumber.foreground': '#6e7681', 'editorLineNumber.activeForeground': '#171184',
    'editor.lineHighlightBackground': '#f5f5f5', 'editor.lineHighlightBorder': '#eeeeee',
    'editorCursor.foreground': '#000000',
    'editor.selectionBackground': '#add6ff', 'editor.inactiveSelectionBackground': '#e5ebf1',
    'editor.selectionHighlightBackground': '#add6ff80',
    'editorIndentGuide.background': '#d3d3d3', 'editorIndentGuide.activeBackground': '#939393',
    'editorWidget.background': '#f8f8f8', 'editorWidget.border': '#cecece',
    'editorSuggestWidget.background': '#f8f8f8', 'editorHoverWidget.background': '#f8f8f8',
    'editorOverviewRuler.border': '#e5e5e5',
    'editorBracketMatch.background': '#0064001a', 'editorBracketMatch.border': '#b9b9b9',
    'scrollbarSlider.background': '#64646440',
    'scrollbarSlider.hoverBackground': '#646464b3',
    'scrollbarSlider.activeBackground': '#00000099',
    'diffEditor.insertedLineBackground': '#9bb95533', 'diffEditor.insertedTextBackground': '#9ccc2c40',
    'diffEditor.removedLineBackground': '#ff000033', 'diffEditor.removedTextBackground': '#ff000033',
    'diffEditor.diagonalFill': '#22222233',
    'diffEditorOverview.insertedForeground': '#587c0c80', 'diffEditorOverview.removedForeground': '#a1260d80',
    'editorGutter.addedBackground': '#2ea043', 'editorGutter.deletedBackground': '#f85149',
    'editorGutter.modifiedBackground': '#005fb8',
    'editorError.foreground': '#e51400', 'editorWarning.foreground': '#bf8803', 'editorInfo.foreground': '#0063d3',
  },
});
