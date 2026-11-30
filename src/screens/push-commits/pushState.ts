export type SortDirection = 'asc' | 'desc';

export function parsePushSort(raw: string | null): SortDirection {
  // Older versions stored a JSON string instead of the plain preference.
  return raw === 'asc' || raw === '"asc"' ? 'asc' : 'desc';
}

export function canPushPreview(upstream: string | null, ahead: number): boolean {
  return upstream === null || ahead > 0;
}

export function pushErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message || 'Unable to load push preview.';
  if (typeof error === 'string' && error.trim()) return error;
  return 'Unable to load push preview. Check the repository and try again.';
}

/** How many commits an undo back to before `oid` removes. `commits` is the
 * push preview's list, oldest first, so it is that commit plus every later one. */
export function undoCount(commits: readonly { oid: string }[], oid: string): number {
  const index = commits.findIndex((commit) => commit.oid === oid);
  return index < 0 ? 0 : commits.length - index;
}

export function commitCount(count: number): string {
  return `${count} commit${count === 1 ? '' : 's'}`;
}

/** Ahead and behind at once — a fast-forward pull or a plain push both fail. */
export function isDiverged(upstream: { ahead: number; behind: number } | null | undefined): boolean {
  return !!upstream && upstream.ahead > 0 && upstream.behind > 0;
}
