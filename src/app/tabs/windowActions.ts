/** Native window controls of the current window — no-ops in browser preview. */
import { isTauri } from '../../lib/tauriClient';

export interface WindowHandle {
  minimize: () => Promise<void>;
  toggleMaximize: () => Promise<void>;
  close: () => Promise<void>;
  startDragging: () => Promise<void>;
  isMaximized: () => Promise<boolean>;
  onResized: (handler: () => void) => Promise<() => void>;
}

export async function runOnWindow(
  action: (win: WindowHandle) => void | Promise<void>,
): Promise<string | null> {
  if (!isTauri()) return null;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    await action(getCurrentWindow());
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Closes the current window when the desktop runtime is present. */
export async function closeWindow(): Promise<void> {
  await runOnWindow((win) => win.close());
}
