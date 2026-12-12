/** Pages of the in-app browser — native child webviews through the browser_* Tauri commands
 * (Tauri multiwebview), and what they tell the application. No-ops in browser preview (no backend). */
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from './tauriClient';

export async function browserCreate(
  id: string,
  url: string,
  x: number,
  y: number,
  width: number,
  height: number,
  /** Painted behind a page while it loads: `#rrggbb`. */
  background?: string,
  /** False for a page opened behind the one in front. */
  visible = true,
  /** An agent opened the page: what it prints and asks for is kept from its first document. */
  hear = false,
): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_create', { id, url, x, y, width, height, background: background ?? null, visible, hear });
}

export async function browserPosition(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_position', { id, x, y, width, height });
}

export async function browserSetVisible(id: string, visible: boolean): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_set_visible', { id, visible });
}

export async function browserNavigate(id: string, url: string): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_navigate', { id, url });
}

/** Stops a page loading — the document on its way too. */
export async function browserStop(id: string): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_stop', { id });
}

export async function browserClose(id: string): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_close', { id });
}

/** Evaluates JavaScript in a panel webview — fire-and-forget (no result
 * comes back). Used by the browser_panel agent tool to drive the visible
 * page (fill inputs, click, submit). */
export async function browserEval(id: string, js: string): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_eval', { id, js });
}

/** Current URL of a page webview. */
export async function browserUrl(id: string): Promise<string> {
  if (!isTauri()) return '';
  return invoke('browser_url', { id });
}

/** What a page answers to a script of ours, as JSON; a string the page answered (`LANDED` writes
 * JSON in one) comes as it wrote it. */
export async function browserEvalRead(id: string, js: string): Promise<string> {
  if (!isTauri()) return 'null';
  return invoke('browser_eval_read', { id, js });
}

/** Opens the developer tools of a page; false where this build has none. */
export async function browserInspect(id: string): Promise<boolean> {
  if (!isTauri()) return false;
  return invoke('browser_inspect', { id });
}

/** Gives a page the focus. */
export async function browserFocus(id: string): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_focus', { id });
}

/** Takes the focus back from a page into the application. */
export async function browserFocusHost(): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_focus_host');
}

/** Clears what the pages keep of their sites: cookies, what they saved. Any open page does it
 * for all of them; without one, the backend makes a page for the moment. */
export async function browserClearData(id: string | null): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_clear_data', { id });
}

/** Shows a file a page downloaded in the file manager of the system, the file selected. */
export async function browserReveal(path: string): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_reveal', { path });
}

/** CDP against the app's own WebView2 pages — dev builds only (the remote
 * debugging port is enabled by lib.rs under debug_assertions). Actions:
 * "targets" | "network" | "screenshot" | "pdf" | "upload". */
export async function cdpTool(
  action: string,
  opts: {
    urlPrefix?: string;
    contains?: string;
    selector?: string;
    paths?: string[];
    max?: number;
    value?: string;
    waitMs?: number;
    op?: string;
    name?: string;
  } = {},
): Promise<string> {
  if (!isTauri()) throw new Error('CDP tools need the desktop app');
  return invoke('browser_cdp', {
    action,
    urlPrefix: opts.urlPrefix ?? null,
    contains: opts.contains ?? null,
    selector: opts.selector ?? null,
    paths: opts.paths ?? null,
    max: opts.max ?? null,
    value: opts.value ?? null,
    waitMs: opts.waitMs ?? null,
    op: opts.op ?? null,
    name: opts.name ?? null,
  });
}

/** Destroys the page webviews of this window whose id is not in `keepIds` — what a reloaded
 * page of the application left behind (development, F5). */
export async function browserPrune(keepIds: string[]): Promise<void> {
  if (!isTauri()) return;
  await invoke('browser_prune', { keep: keepIds });
}

// ---- What an agent does with a page, beyond its own scripts (browser_agent.rs) --------------
// Through the protocol of the engine: input a page takes as the user's own, pictures of it, what
// its scripts print and ask for. On the desktop with WebView2; elsewhere `browserAgentAttach`
// refuses, and the agent's tool falls back to the page's own scripts.

/** The agent starts working with the page `id`: from now on what it prints and asks for is kept,
 * and the dialogs of its scripts are answered for the agent instead of shown. */
export async function browserAgentAttach(id: string): Promise<void> {
  await invoke('browser_agent_attach', { id });
}

/** The agent stops working with the page `id` — its dialogs are the engine's own again; with
 * `forget`, what was kept of the page is let go too. */
export async function browserAgentRelease(id: string, forget = false): Promise<void> {
  await invoke('browser_agent_release', { id, forget });
}

/** Asks `method` of the engine's protocol of the page `id`, with `params` as JSON; answers what
 * the engine answers (`Runtime.evaluate`, `Page.captureScreenshot`, `Emulation…`). */
export async function browserAgentCall(id: string, method: string, params: unknown = {}): Promise<unknown> {
  const answer = await invoke<string>('browser_agent_call', { id, method, params: JSON.stringify(params) });
  return answer ? (JSON.parse(answer) as unknown) : null;
}

/** One input event on a page, as the engine plays it (see `browser_devtools`' test window). */
export interface PageInputEvent {
  /** `move`, `down` and `up` (the mouse), `wheel`, `keydown`, `keyup`, or `text` (typed as the keyboard). */
  t: 'move' | 'down' | 'up' | 'wheel' | 'keydown' | 'keyup' | 'text';
  x?: number;
  y?: number;
  button?: 'left' | 'right' | 'middle' | 'none';
  clicks?: number;
  /** Alt 1, Ctrl 2, Meta 4, Shift 8. */
  mods?: number;
  key?: string;
  code?: string;
  vk?: number;
  text?: string;
  dx?: number;
  dy?: number;
  delay?: number;
}

/** Plays input on the page `id` as the user's own. */
export async function browserAgentInput(id: string, events: PageInputEvent[]): Promise<number> {
  return invoke<number>('browser_agent_input', { id, events: JSON.stringify(events) });
}

/** What the page `id` printed, or one request of it. */
export interface PageTrace<T> {
  entries: T[];
  /** The cursor for the next time. */
  next: number;
  /** How many were let go before the cursor that was given. */
  missed: number;
}

/** One request of a page, as the Network tab of the developer tools shows it. */
export interface PageRequest {
  method: string;
  url: string;
  status: number;
  type: string;
  size: number;
  failed: boolean;
  /** Document, Xhr, Fetch, Script, Image… */
  resource?: string;
  time_ms: number;
  request_headers?: Record<string, unknown> | null;
  request_body?: string | null;
  response_headers?: Record<string, unknown> | null;
  response_body?: string | null;
}

/** What the page `id` printed (`console`) or requested (`network`) since the cursor `since` —
 * from its first line or request when nothing is given. */
export async function browserAgentTrace(id: string, kind: 'console', since?: number): Promise<PageTrace<string>>;
export async function browserAgentTrace(id: string, kind: 'network', since?: number): Promise<PageTrace<PageRequest>>;
export async function browserAgentTrace(id: string, kind: 'console' | 'network', since?: number): Promise<PageTrace<string> | PageTrace<PageRequest>> {
  return JSON.parse(await invoke<string>('browser_agent_trace', { id, kind, since: since ?? null }));
}

/** Asks how the dialogs of the page `id` are to be answered: the next one — or every one, with
 * `all` — accepted (with `text` for a prompt) or dismissed; `clear` lets go of what was asked.
 * Answers what stands. */
export async function browserAgentDialog(
  id: string,
  ask: { accept?: boolean; text?: string; all?: boolean; clear?: boolean },
): Promise<Array<{ accept: boolean; text: string; all: boolean }>> {
  return JSON.parse(
    await invoke<string>('browser_agent_dialog', {
      id,
      accept: ask.accept ?? null,
      text: ask.text ?? null,
      all: ask.all ?? null,
      clear: ask.clear ?? null,
    }),
  );
}

/** Takes a picture of the page `id` (`screenshot`) or prints it (`pdf`). With a repository open
 * it is written at `saveAs` — a `.png`/`.pdf` path of the workspace under `.pigry/` — else in its
 * `.pigry/devtools/`; `path` and `relative` say where. `data` (base64) comes with `withData`. */
export async function browserAgentSave(
  id: string,
  kind: 'screenshot' | 'pdf',
  opts: { saveAs?: string; options?: Record<string, unknown>; withData?: boolean } = {},
): Promise<{ path?: string; relative?: string; data?: string }> {
  return JSON.parse(
    await invoke<string>('browser_agent_save', {
      id,
      kind,
      saveAs: opts.saveAs ?? null,
      options: opts.options ? JSON.stringify(opts.options) : null,
      withData: opts.withData ?? null,
    }),
  );
}

/** What a page tells the window it belongs to (the `browser-event` event). An action's `data`:
 * the address for `open`, `open-bg` and `popup`; `[address, how]` for a move of its own history
 * (`url`); the name of the shortcut (`key`), the text (`search`); the name of the file for
 * `download`, where it arrived for `downloaded`. */
export type PageEvent =
  | { kind: 'load'; id: string; started: boolean; url: string }
  | { kind: 'title'; id: string; title: string }
  | { kind: 'action'; id: string; action: 'open' | 'open-bg' | 'popup' | 'url' | 'key' | 'search' | 'inspect' | 'download' | 'downloaded' | 'download-failed'; data: string };

/** Adds https:// when the address has no scheme. */
export function normalizeUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  if (/^(about|data|javascript|blob|mailto):/i.test(trimmed)) return trimmed;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('localhost') || /^\d+\.\d+\.\d+\.\d+/.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}
