import { useEffect, useState } from 'react';

// --- xterm theme: VS Code's terminal colors for the theme in use ---------------

/** The ANSI palette of VS Code's Default Dark Modern and Default Light Modern. */
const ANSI = {
  dark: {
    black: '#000000', red: '#cd3131', green: '#0dbc79', yellow: '#e5e510',
    blue: '#2472c8', magenta: '#bc3fbc', cyan: '#11a8cd', white: '#e5e5e5',
    brightBlack: '#666666', brightRed: '#f14c4c', brightGreen: '#23d18b', brightYellow: '#f5f543',
    brightBlue: '#3b8eea', brightMagenta: '#d670d6', brightCyan: '#29b8db', brightWhite: '#e5e5e5',
  },
  light: {
    black: '#000000', red: '#cd3131', green: '#107c10', yellow: '#949800',
    blue: '#0451a5', magenta: '#bc05bc', cyan: '#0598bc', white: '#555555',
    brightBlack: '#666666', brightRed: '#f14c4c', brightGreen: '#14ce14', brightYellow: '#b5ba00',
    brightBlue: '#3b8eea', brightMagenta: '#d670d6', brightCyan: '#29b8db', brightWhite: '#a5a5a5',
  },
} as const;

function terminalTheme(): Record<string, string> {
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const v = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const light = root.dataset.theme === 'light';
  const bg = v('--bg-panel', light ? '#ffffff' : '#1f1f1f');
  const fg = v('--text-primary', light ? '#3b3b3b' : '#cccccc');
  return {
    background: bg,
    foreground: fg,
    cursor: fg,
    cursorAccent: bg,
    // VS Code's terminal selection is its editor selection.
    selectionBackground: light ? '#add6ff' : '#264f78',
    ...ANSI[light ? 'light' : 'dark'],
  };
}

export function useTerminalTheme(): Record<string, string> {
  const [theme, setTheme] = useState(terminalTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(terminalTheme()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);
  return theme;
}
