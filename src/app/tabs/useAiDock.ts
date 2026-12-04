/**
 * The AI chat dock: open or closed, its width, and the expanded mode that
 * lets it take most of the window. Whether the chat was open, and the width
 * it was dragged to, come back with the tabs on the next start.
 */
import { useCallback, useEffect, useState } from 'react';

const WIDTH_KEY = 'pigry:ai-dock-width';
const OPEN_KEY = 'pigry:ai-dock-open';
const MIN_WIDTH = 300;
/** Room the tab content keeps when the chat is as wide as it gets. */
const CONTENT_MIN_WIDTH = 420;
/** Share of the window the chat takes while expanded. */
const EXPANDED_SHARE = 0.72;

function readWidth(): number {
  const stored = Number(localStorage.getItem(WIDTH_KEY));
  return Number.isFinite(stored) && stored >= MIN_WIDTH ? stored : 380;
}

/** Whether the chat was open when the window last closed. A detached tab
 * window starts with it closed — the chat would otherwise be open twice,
 * both on the same conversation. */
function readOpen(): boolean {
  if (new URLSearchParams(window.location.search).has('tab')) return false;
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

export function useAiDock() {
  const [open, setOpen] = useState(readOpen);
  const [expanded, setExpanded] = useState(false);
  const [preferredWidth, setPreferredWidth] = useState(readWidth);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_KEY, String(preferredWidth));
    } catch {
      // storage unavailable — session-only
    }
  }, [preferredWidth]);

  useEffect(() => {
    try {
      localStorage.setItem(OPEN_KEY, open ? '1' : '0');
    } catch {
      // storage unavailable — session-only
    }
  }, [open]);

  const maxWidth = Math.max(MIN_WIDTH, viewportWidth - CONTENT_MIN_WIDTH);
  const width = expanded
    ? Math.min(Math.round(viewportWidth * EXPANDED_SHARE), maxWidth)
    : Math.min(Math.max(preferredWidth, MIN_WIDTH), maxWidth);

  /** Splitter drag: the chat grows to the left, so a rightward pointer means narrower. */
  const resize = useCallback((deltaX: number) => {
    setExpanded(false);
    const limit = Math.max(MIN_WIDTH, window.innerWidth - CONTENT_MIN_WIDTH);
    setPreferredWidth((current) => Math.min(limit, Math.max(MIN_WIDTH, current - deltaX)));
  }, []);

  const toggleExpanded = useCallback(() => setExpanded((value) => !value), []);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const show = useCallback(() => setOpen(true), []);
  const close = useCallback(() => setOpen(false), []);

  return { open, toggle, show, close, expanded, toggleExpanded, width, resize };
}
