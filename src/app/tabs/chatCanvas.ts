import { createContext, useContext, useEffect } from 'react';
import type { CanvasSelection } from '../../screens/explorer/AiAgentPanel';

/**
 * Lets an application hand the AI chat dock what is selected on its canvas
 * (Design layers, Diagram shapes, Board items). The shell keeps each tab's
 * selection, so the dock shows the one that belongs to the tab in front.
 */
const CanvasTabContext = createContext<string | null>(null);
const CanvasPublishContext = createContext<((tabId: string, selection: CanvasSelection | null) => void) | null>(null);

export const CanvasTabProvider = CanvasTabContext.Provider;
export const CanvasPublishProvider = CanvasPublishContext.Provider;

/** Publishes `selection` to the chat dock for as long as this tab stays mounted. */
export function useChatCanvas(selection: CanvasSelection | null) {
  const tabId = useContext(CanvasTabContext);
  const publish = useContext(CanvasPublishContext);
  useEffect(() => {
    if (tabId) publish?.(tabId, selection);
  }, [tabId, publish, selection]);
  useEffect(() => () => {
    if (tabId) publish?.(tabId, null);
  }, [tabId, publish]);
}
