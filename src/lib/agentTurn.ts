/** When an agent is working. What it takes hold of for its turn — a page of the Browser it
 * drives (agentTool.ts) — is let go once no agent works any more: the last turn ended. */

let turns = 0;
const endings = new Set<() => void>();
const beginnings = new Set<() => void>();

/** An agent's turn begins; the answer is called once when it has ended. */
export function agentTurnStarted(): () => void {
  if (turns === 0) {
    for (const start of [...beginnings]) {
      try {
        start();
      } catch {
        // What one takes hold of is its own business.
      }
    }
  }
  turns += 1;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    turns = Math.max(0, turns - 1);
    if (turns > 0) return;
    for (const end of [...endings]) {
      try {
        end();
      } catch {
        // What one keeps is its own to let go; the others are let go all the same.
      }
    }
  };
}

/** `end` is called when the last turn that is running has ended — and, if none is running, not
 * until the next one ends. The answer stops it being called. */
export function onAgentsIdle(end: () => void): () => void {
  endings.add(end);
  return () => {
    endings.delete(end);
  };
}

/** `start` is called when a turn begins while none was running. The answer stops it being called. */
export function onAgentsAtWork(start: () => void): () => void {
  beginnings.add(start);
  return () => {
    beginnings.delete(start);
  };
}
