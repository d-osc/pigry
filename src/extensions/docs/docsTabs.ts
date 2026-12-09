/** Lays tab characters out to the tab stops of their paragraph. Self-contained (no imports, nothing from the module
 * scope): the page exported to HTML embeds this function to lay out its own tabs. Tab stops are in points from the
 * left edge of the text column — or of the table cell the paragraph is in; past the last stop come stops every half
 * inch, as in Word. A right-aligned or centered stop lines up the text that follows the tab on its line. */
export function layoutTabs(root: HTMLElement, column?: HTMLElement): void {
  if (!root.querySelector('.dc-tab')) return;
  const zoom = root.offsetHeight ? root.getBoundingClientRect().height / root.offsetHeight : 1;
  const pt = (96 / 72) * zoom;
  const paras = root.querySelectorAll('p, h1, h2, h3, h4, h5, h6');
  for (let i = 0; i < paras.length; i++) {
    const p = paras[i] as HTMLElement;
    const tabs = p.querySelectorAll('.dc-tab');
    if (!tabs.length) continue;
    const base = (p.closest('td') ?? column ?? root) as HTMLElement;
    const bcs = getComputedStyle(base);
    const origin = base.getBoundingClientRect().left + zoom * (parseFloat(bcs.borderLeftWidth) + parseFloat(bcs.paddingLeft));
    const stops: { pos: number; al: string }[] = [];
    const defs = (p.dataset.tabs ?? '').split(',');
    for (let k = 0; k < defs.length; k++) {
      const parts = defs[k].split(':');
      const pos = parseFloat(parts[0]);
      if (pos > 0) stops.push({ pos: pos * pt, al: parts[1] ?? 'left' });
    }
    stops.sort((a, b) => a.pos - b.pos);
    const marks = p.querySelectorAll('.dc-tab, br');
    for (let k = 0; k < tabs.length; k++) {
      const tab = tabs[k] as HTMLElement;
      tab.style.width = '0px';
      const x = tab.getBoundingClientRect().left - origin;
      let width = 0;
      for (let j = 0; ; j++) {
        const st = j < stops.length ? stops[j] : null;
        if (st && st.pos <= x + 0.5) continue;
        const at = st ? st.pos : (Math.floor(x / (36 * pt)) + 1) * 36 * pt;
        let after = 0;
        if (st && st.al !== 'left') {
          const range = document.createRange();
          range.setStartAfter(tab);
          let end: Node | null = null;
          for (let m = 0; m < marks.length; m++) if (tab.compareDocumentPosition(marks[m]) & Node.DOCUMENT_POSITION_FOLLOWING) { end = marks[m]; break; }
          if (end) range.setEndBefore(end); else range.setEnd(p, p.childNodes.length);
          after = range.getBoundingClientRect().width / zoom;
        }
        width = at - x - (st && st.al === 'center' ? after / 2 : after);
        if (!st || width >= 0) break;
      }
      tab.style.width = Math.max(0, width).toFixed(2) + 'px';
    }
  }
}
