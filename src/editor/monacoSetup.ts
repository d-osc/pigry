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

monaco.editor.defineTheme('pigry-dark', {
  base: 'vs-dark',
  inherit: true,
  rules: [
    { token: '', foreground: 'edf4f7' },
    { token: 'comment', foreground: 'a1b4c2', fontStyle: 'italic' },
    { token: 'keyword', foreground: 'ff7b72' },
    { token: 'keyword.control', foreground: 'ff7b72' },
    { token: 'string', foreground: 'a5d6ff' },
    { token: 'number', foreground: '79c0ff' },
    { token: 'type', foreground: '62cee7' },
    { token: 'type.identifier', foreground: '62cee7' },
    { token: 'identifier', foreground: 'edf4f7' },
    { token: 'delimiter', foreground: '9299a7' },
    { token: 'tag', foreground: 'e79098' },
    { token: 'attribute.name', foreground: 'ff7b72' },
    { token: 'attribute.value', foreground: 'a5d6ff' },
    { token: 'variable', foreground: 'e9ebf0' },
    { token: 'function', foreground: '62cee7' },
  ],
  colors: {
    'editor.background': '#0f1b24',
    'editor.foreground': '#edf4f7',
    'editorGutter.background': '#0f1b24',
    'editorLineNumber.foreground': '#a1b4c2',
    'editorLineNumber.activeForeground': '#bacad4',
    'editor.lineHighlightBackground': '#162630',
    'editorCursor.foreground': '#70ddd2',
    'editor.selectionBackground': '#264852',
    'editor.inactiveSelectionBackground': '#162630',
    'editorIndentGuide.background': '#252932',
    'editorIndentGuide.activeBackground': '#343a46',
    'editorWidget.background': '#162630',
    'editorWidget.border': '#2b424f',
    'editorSuggestWidget.background': '#162630',
    'editorHoverWidget.background': '#162630',
    'scrollbarSlider.background': '#30374380',
    'scrollbarSlider.hoverBackground': '#3d4450aa',
    'scrollbarSlider.activeBackground': '#43517baa',
    'diffEditor.insertedLineBackground': '#19382d',
    'diffEditor.insertedTextBackground': '#1c442880',
    'diffEditor.removedLineBackground': '#3b242b',
    'diffEditor.removedTextBackground': '#5d1f2680',
    'diffEditor.border': '#2b424f',
    'diffEditorOverview.insertedForeground': '#6dd6ad80',
    'diffEditorOverview.removedForeground': '#e7909880',
  },
});

monaco.editor.defineTheme('pigry-light', {
  base: 'vs', inherit: true, rules: [],
  colors: {
    'editor.background': '#ffffff', 'editor.foreground': '#172b36',
    'editorGutter.background': '#ffffff',
    'editorLineNumber.foreground': '#506a78',
    'editorLineNumber.activeForeground': '#314d5e',
    'editor.selectionBackground': '#caeae4',
    'editor.inactiveSelectionBackground': '#e4edf1',
    'editor.lineHighlightBackground': '#f1f6f8',
    'editorWidget.background': '#ffffff', 'editorWidget.border': '#cedce2',
    'diffEditor.insertedLineBackground': '#e3f4e9',
    'diffEditor.insertedTextBackground': '#b9e7cf80',
    'diffEditor.removedLineBackground': '#fcecef',
    'diffEditor.removedTextBackground': '#f2b9c380',
    'diffEditor.border': '#cedce2', 'diffEditor.diagonalFill': '#cedce2',
  },
});

monaco.editor.defineTheme('pigry-neumorphism', {
  base: 'vs', inherit: true, rules: [],
  colors: {
    'editor.background': '#eff3f8',
    'editorGutter.background': '#eff3f8',
    'editor.foreground': '#202e43',
    'editorLineNumber.foreground': '#4d5e76',
    'editorLineNumber.activeForeground': '#202e43',
    'editor.lineHighlightBackground': '#e5ebf4',
    'editorCursor.foreground': '#254f9b',
    'editor.selectionBackground': '#c9daf5',
    'editor.inactiveSelectionBackground': '#dce7f8',
    'editorWidget.background': '#e8eef6',
    'editorWidget.border': '#95a5bb',
    'editorSuggestWidget.background': '#e8eef6',
    'editorHoverWidget.background': '#e8eef6',
    'diffEditor.insertedLineBackground': '#dcefe5',
    'diffEditor.insertedTextBackground': '#abd5c080',
    'diffEditor.removedLineBackground': '#f5e3ea',
    'diffEditor.removedTextBackground': '#eab5c380',
    'diffEditor.border': '#c4cfdf',
    'diffEditor.diagonalFill': '#c4cfdf',
  },
});
