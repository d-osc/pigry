/** One VS Code-style editor group: its own tab strip and active editor. */
export interface EditorGroup {
  /** Ordered tab paths in this group. */
  tabs: string[];
  /** Selected tab of this group (falls back to its last tab). */
  active: string | null;
}

/** How many editor groups fit side by side. */
export const MAX_EDITOR_GROUPS = 3;

/** A file tab being dragged, out of the group at `from`. */
export interface TabDrag {
  path: string;
  from: number;
}

/** A third of a group's editor: the dragged tab opens in a new group before or after it,
 * or joins the group itself. */
export type DropZone = 'before' | 'into' | 'after';

/** Where a dragged file tab is dropped, in terms of the groups as they are during the drag. */
export type TabDrop =
  /** On a group's tab strip: `at` is the place the tab takes among the group's other tabs. */
  | { kind: 'strip'; group: number; at: number }
  /** On a group's editor. */
  | { kind: 'zone'; group: number; zone: DropZone };

/** The row of groups: the groups, the focused one, and each one's share of the width. */
export interface EditorGroups {
  groups: EditorGroup[];
  active: number;
  /** Flex-grow units, one per group. */
  widths: number[];
}

/** The third of a group's width a point at `ratio` of it is over. */
export function dropZone(ratio: number): DropZone {
  if (ratio < 1 / 3) return 'before';
  return ratio > 2 / 3 ? 'after' : 'into';
}

/** The place a tab dropped at `x` takes among a group's other tabs, whose midpoints are
 * `middles`: past every tab whose middle is left of `x`. */
export function stripDropAt(middles: number[], x: number): number {
  return middles.filter((middle) => middle < x).length;
}

/** Dropping a dragged tab on the third `zone` of group `group`'s editor — null where it
 * would split off a group the tab is alone in, or need a group the row has no room for
 * after the tab's own group folded away. */
export function dropOnZone(groups: EditorGroup[], drag: TabDrag, group: number, zone: DropZone): TabDrop | null {
  if (zone === 'into') return { kind: 'zone', group, zone };
  const alone = (groups[drag.from]?.tabs.length ?? 0) <= 1;
  if (alone && drag.from === group) return null;
  if (groups.length - (alone ? 1 : 0) >= MAX_EDITOR_GROUPS) return null;
  return { kind: 'zone', group, zone };
}

/** Whether the two drops land in the same place. */
export function sameTabDrop(a: TabDrop | null, b: TabDrop | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind || a.group !== b.group) return false;
  if (a.kind === 'strip' || b.kind === 'strip') return a.kind === 'strip' && b.kind === 'strip' && a.at === b.at;
  return a.zone === b.zone;
}

/** The row once the dragged tab is dropped: the tab moves to `drop`, the group it leaves
 * empty folds away, and a group split in two shares its width with the new one. The focused
 * group is the one that took the tab. Null when nothing would change. */
export function dropTab(
  groups: EditorGroup[],
  widths: number[],
  drag: TabDrag,
  drop: TabDrop,
): EditorGroups | null {
  const source = groups[drag.from];
  if (!source?.tabs.includes(drag.path)) return null;

  if (drop.kind === 'zone' && drop.zone === 'into' && drop.group === drag.from) {
    // Into its own group: the tab keeps its place in the strip, and is at most selected.
    if (source.active === drag.path) return null;
    return {
      groups: groups.map((group, index) => (index === drag.from ? { ...group, active: drag.path } : group)),
      active: drag.from,
      widths: groups.map((_, index) => widths[index] ?? 1),
    };
  }
  // Back where it was in its own strip, and already the group's selected tab.
  if (drop.kind === 'strip' && drop.group === drag.from && drop.at === source.tabs.indexOf(drag.path) && source.active === drag.path)
    return null;

  const rest = groups.map((group, index) => ({
    index,
    group: index === drag.from ? withoutTab(group, drag.path) : group,
    width: widths[index] ?? 1,
  }));
  // `drop` counts the groups as they were, the one about to fold away included.
  const kept = rest.filter(({ group }) => group.tabs.length > 0);
  const target = kept.findIndex(({ index }) => index === drop.group);
  if (target === -1) return null;

  const next = kept.map(({ group }) => group);
  const nextWidths = kept.map(({ width }) => width);

  if (drop.kind === 'zone' && drop.zone !== 'into') {
    if (next.length >= MAX_EDITOR_GROUPS) return null;
    const to = target + (drop.zone === 'after' ? 1 : 0);
    nextWidths[target] /= 2;
    nextWidths.splice(to, 0, nextWidths[target]);
    next.splice(to, 0, { tabs: [drag.path], active: drag.path });
    return { groups: next, active: to, widths: nextWidths };
  }

  const group = next[target];
  if (group.tabs.includes(drag.path)) {
    // Open there already: the tab only leaves its group for that one.
    next[target] = { ...group, active: drag.path };
  } else {
    const tabs = [...group.tabs];
    const at = drop.kind === 'strip' ? drop.at : tabs.length;
    tabs.splice(Math.max(0, Math.min(at, tabs.length)), 0, drag.path);
    next[target] = { tabs, active: drag.path };
  }
  return { groups: next, active: target, widths: nextWidths };
}

function withoutTab(group: EditorGroup, path: string): EditorGroup {
  const tabs = group.tabs.filter((tab) => tab !== path);
  return {
    tabs,
    active: group.active === path ? (tabs[tabs.length - 1] ?? null) : group.active,
  };
}
