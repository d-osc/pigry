/** What the agent's Browser tool plays on a page as the user's own (agentTool.ts): the clicks and
 * the keys as the engine takes them (PageInputEvent), and how what is asked of the page and what
 * it asked for are written out. Nothing of the application is needed here. */

import type { PageInputEvent, PageRequest } from '../../lib/browserWebview';

/** The function of one argument a script of agentPage.ts is run as. A script that throws says so
 * in what it answers (`{ok: false, error}`) — where the page is reached through its own scripts
 * only, a script that threw would otherwise not answer at all. */
export const asFunction = (body: string, ask: unknown) =>
  `(function (ask) { try {${body}\n} catch (error) { return JSON.stringify({ ok: false, error: String((error && error.message) || error) }); } })(${JSON.stringify(ask ?? {})})`;

/** The input that clicks at `x`,`y` — once or twice, with the left, right or middle button. The
 * pointer moves there first, as a hand does. */
export function clickEvents(x: number, y: number, button: 'left' | 'right' | 'middle' = 'left', twice = false): PageInputEvent[] {
  const events: PageInputEvent[] = [{ t: 'move', x, y, button: 'none' }];
  for (let clicks = 1; clicks <= (twice ? 2 : 1); clicks++) {
    events.push({ t: 'down', x, y, button, clicks }, { t: 'up', x, y, button, clicks });
  }
  return events;
}

/** The keys that are not a single character: their virtual key code and their code, and what the
 * key types when there is one. */
const KEYS: Record<string, [number, string, string?]> = {
  Enter: [13, 'Enter', '\r'], Tab: [9, 'Tab'], Escape: [27, 'Escape'], Backspace: [8, 'Backspace'], Delete: [46, 'Delete'], Space: [32, 'Space', ' '],
  ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'],
  Home: [36, 'Home'], End: [35, 'End'], PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'], Insert: [45, 'Insert'],
  // Alone, the keys that are held with others are pressed by themselves.
  Shift: [16, 'ShiftLeft'], Control: [17, 'ControlLeft'], Ctrl: [17, 'ControlLeft'], Alt: [18, 'AltLeft'], Meta: [91, 'MetaLeft'], Cmd: [91, 'MetaLeft'],
};
for (let n = 1; n <= 12; n++) KEYS[`F${n}`] = [111 + n, `F${n}`];

const PUNCTUATION: Record<string, string> = { ' ': 'Space', '`': 'Backquote', '-': 'Minus', '=': 'Equal', '[': 'BracketLeft', ']': 'BracketRight', '\\': 'Backslash', ';': 'Semicolon', "'": 'Quote', ',': 'Comma', '.': 'Period', '/': 'Slash' };
/** The virtual key codes of those, as on a keyboard of the United States. */
const PUNCTUATION_VK: Record<string, number> = { ';': 186, '=': 187, ',': 188, '-': 189, '.': 190, '/': 191, '`': 192, '[': 219, '\\': 220, ']': 221, "'": 222 };
const MODS: Record<string, number> = { alt: 1, ctrl: 2, control: 2, meta: 4, cmd: 4, shift: 8 };

/** The input that presses keys: `Enter`, `ArrowDown`, `a` — with `Ctrl+`, `Shift+`, `Alt+` or
 * `Meta+` before one for the keys held with it; more than one, joined with spaces, are pressed
 * in turn (`a b c` types three letters). */
export function keyEvents(combo: string): PageInputEvent[] {
  const events: PageInputEvent[] = [];
  const pressed = combo.trim().split(/\s+/).filter(Boolean);
  if (pressed.length === 0) throw new Error('no key was given');
  for (const one of pressed) {
    const parts = one.split('+').filter(Boolean);
    let mods = 0;
    const keys: string[] = [];
    for (const part of parts) {
      const mod = MODS[part.toLowerCase()];
      if (mod !== undefined && parts.length > 1) mods |= mod;
      else keys.push(part);
    }
    if (keys.length === 0) throw new Error(`no key in "${one}"`);
    for (const part of keys) {
      const name = Object.keys(KEYS).find((known) => known.toLowerCase() === part.toLowerCase());
      const upper = part.toUpperCase();
      const shifted = mods === 8 && upper !== part && /^[A-Z]$/.test(upper);
      // A letter, a digit or a mark: its key as written, with Shift the capital it makes.
      const key = shifted ? upper : part;
      const code = /^[A-Z]$/.test(upper) ? `Key${upper}` : /^[0-9]$/.test(part) ? `Digit${part}` : PUNCTUATION[part] ?? '';
      const known: [number, string, string?] | null = name
        ? KEYS[name]
        : part.length === 1 && code
          ? [PUNCTUATION_VK[part] ?? upper.charCodeAt(0), code, key]
          : null;
      if (!known) throw new Error(`unknown key "${part}" — Enter, Tab, Escape, Backspace, Delete, Space, the arrows, Home, End, PageUp, PageDown, F1–F12, or one character of the keyboard (a letter, a digit, a mark); other characters are typed with action "type"`);
      // Held with Ctrl, Alt or Meta, a key is a command: it types nothing.
      const typed = mods & 7 ? undefined : known[2];
      events.push({ t: 'keydown', key: name ?? key, code: known[1], vk: known[0], mods, ...(typed !== undefined ? { text: typed } : {}) });
      events.push({ t: 'keyup', key: name ?? key, code: known[1], vk: known[0], mods });
    }
  }
  return events;
}

const cut = (text: string, most: number): string => (text.length > most ? `${text.slice(0, most)}…` : text);

/** A line for a request of the page: its status, what it asked, and what is to be said of it. */
export function requestLine(row: PageRequest, number: number): string {
  const notes = [row.resource || row.type || '', row.size ? `${Math.round(row.size)} B` : '', row.time_ms ? `${Math.round(row.time_ms)} ms` : ''].filter(Boolean).join(', ');
  return `${number} [${row.failed ? 'failed' : row.status || '…'}] ${row.method} ${cut(row.url, 160)}${notes ? ` (${notes})` : ''}`;
}

/** The files of "upload" as full paths: a path of the workspace is taken from the workspace's
 * folder `root`. A path is written the Windows way — backslashes — where it starts there (a drive
 * letter), on Windows; a path of another kind of system is left as it is. */
export function fullPaths(files: string, root: string, windows = navigator.userAgent.includes('Windows')): string[] {
  const folder = root.replace(/\\/g, '/').replace(/\/$/, '');
  const native = (path: string) => (windows && /^[a-zA-Z]:\//.test(path) ? path.replace(/\//g, '\\') : path);
  return files.split(',').map((file) => file.trim()).filter(Boolean).map((file) => {
    const path = file.replace(/\\/g, '/');
    const full = /^([a-zA-Z]:\/|\/|\\\\)/.test(path) || !folder ? path : `${folder}/${path.replace(/^\.\//, '')}`;
    return native(full);
  });
}
