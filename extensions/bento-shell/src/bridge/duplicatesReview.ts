// Shell bus entry to the sidebar's duplicates view. Entries from other documents (the command
// palette) and from the native tab menu arrive as a `ui/reviewDuplicates` action;
// `subscribeToDuplicatesReview` hands the sidebar the ones addressed to its window (the Bookmarks
// document hears them too, and closes the view that covers the sidebar).
//
// Kept apart from state/duplicatesView.ts so a document that only asks for the review does not
// load the view's store, which only the sidebar mirrors (the `duplicates` tools family).

import { BUS_CHANNEL_NAME } from './shellBus';
import { isForThisWindow, thisWindowId } from './windowId';

const REVIEW_ACTION = 'ui/reviewDuplicates';

/** Asks this window's sidebar to open the duplicates view, at `tabId`'s address when it has
 * duplicates. Used by documents other than the sidebar (the command palette); chrome sends the
 * same action for the tab menu item. */
export function requestDuplicatesReview(tabId: number | null = null): void {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(BUS_CHANNEL_NAME);
  channel.postMessage({
    kind: 'action',
    action: {
      type: REVIEW_ACTION,
      ...(tabId !== null ? { tabId } : {}),
      ...(thisWindowId !== null ? { __windowId: thisWindowId } : {}),
    },
  });
  channel.close();
}

/** Sidebar (and the Bookmarks document): calls `handler` for each review request addressed to this
 * window, with the tab it was asked from (null when none). */
export function subscribeToDuplicatesReview(handler: (tabId: number | null) => void): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(BUS_CHANNEL_NAME);
  channel.addEventListener('message', (event: MessageEvent) => {
    const data: unknown = event.data;
    if (typeof data !== 'object' || data === null || !('action' in data)) return;
    const action: unknown = data.action;
    if (typeof action !== 'object' || action === null || !('type' in action)) return;
    if (action.type !== REVIEW_ACTION) return;
    if (!isForThisWindow('__windowId' in action ? action.__windowId : undefined)) return;
    const tabId = 'tabId' in action && typeof action.tabId === 'number' ? action.tabId : null;
    handler(tabId);
  });
  return () => channel.close();
}
