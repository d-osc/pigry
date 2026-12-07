/** Lists kept in localStorage that more than one panel shows and edits — a tab of the Copilot dock and the page
 * of Settings › Copilot with the same name. The `storage` event does not fire in the window that wrote, and both
 * panels are in one window: a store announces its key when it is saved, and a panel showing the list listens. */

const listeners = new Map<string, Set<() => void>>();

/** Says that the list kept under `key` was saved. */
export function announceChange(key: string): void {
  for (const listener of listeners.get(key) ?? []) listener();
}

/** Calls `listener` whenever the list kept under `key` is saved. What it returns stops the listening. */
export function onChange(key: string, listener: () => void): () => void {
  const set = listeners.get(key) ?? new Set();
  set.add(listener);
  listeners.set(key, set);
  return () => {
    set.delete(listener);
  };
}
