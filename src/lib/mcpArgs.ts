/** Reading the command line and environment of an MCP server as they are typed in its form.
 * Kept apart from the store so that the pure modules that send a server somewhere can be
 * loaded by the node tests too. */

/** "a "b c" d" → ['a', 'b c', 'd'] — shell-style argument splitting. */
export function parseArgs(args: string): string[] {
  const matches = args.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];
  return matches.map((part) => part.replace(/^"|"$/g, ''));
}

/** "FOO=1\nBAR=2" → { FOO: '1', BAR: '2' } */
export function parseEnv(env: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of env.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    out[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return out;
}
