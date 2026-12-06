// The sidebar's duplicates view: whether it is open, its scope, the copies the user chose to keep
// and the notice after a close. Transient UI state of one sidebar document, never persisted.
//
// Entries from other documents (the command palette) and from the native tab menu arrive as a
// `ui/reviewDuplicates` action on the shell bus; `subscribeToDuplicatesReview` hands the sidebar
// the ones addressed to its window.

import { create } from 'zustand';
import { BUS_CHANNEL_NAME } from '../bridge/shellBus';
import { isForThisWindow, thisWindowId } from '../bridge/windowId';

export type DuplicatesScope = 'here' | 'all';

/** The copy the user chose to keep, per address. */
export type DuplicateChoices = ReadonlyMap<string, number>;

export interface DuplicatesNotice {
  operationId: string;
  /** How many tabs really closed, from tools' `tabs/duplicatesClosed`. */
  count: number;
}

interface DuplicatesViewState {
  open: boolean;
  scope: DuplicatesScope;
  /** The address the view scrolls to when it opens; null for the top. */
  focusUrl: string | null;
  choices: DuplicateChoices;
  notice: DuplicatesNotice | null;
  /** The close sent and not yet answered: only its answer may show a notice. */
  pendingOperationId: string | null;
  openView: (focusUrl?: string | null) => void;
  closeView: () => void;
  setScope: (scope: DuplicatesScope) => void;
  setChoices: (choices: DuplicateChoices) => void;
  /** Leaves the view after sending the close `operationId`; the notice waits for its answer. */
  closed: (operationId: string) => void;
  /** Tools' answer to a close: shows the notice when it is the close this sidebar is waiting
   * for and something closed. */
  applyCloseResult: (result: DuplicatesNotice) => void;
  /** Drops the notice, and the close still waiting for its answer. */
  clearNotice: () => void;
}

const NO_CHOICES: DuplicateChoices = new Map();

export const useDuplicatesViewStore = create<DuplicatesViewState>((set) => ({
  open: false,
  scope: 'here',
  focusUrl: null,
  choices: NO_CHOICES,
  notice: null,
  pendingOperationId: null,
  // Asked again while open (the palette, the tab menu), the view keeps the choices made so far.
  openView: (focusUrl = null) =>
    set((s) => ({ open: true, focusUrl, choices: s.open ? s.choices : NO_CHOICES })),
  closeView: () => set((s) => (s.open ? { open: false, focusUrl: null, choices: NO_CHOICES } : s)),
  setScope: (scope) => set({ scope }),
  setChoices: (choices) => set({ choices }),
  closed: (operationId) =>
    set({
      open: false,
      focusUrl: null,
      choices: NO_CHOICES,
      notice: null,
      pendingOperationId: operationId,
    }),
  applyCloseResult: (result) =>
    set((s) =>
      s.pendingOperationId === result.operationId
        ? { pendingOperationId: null, notice: result.count > 0 ? result : null }
        : s,
    ),
  clearNotice: () => set({ notice: null, pendingOperationId: null }),
}));

// ---- Shell bus entry -------------------------------------------------------------------------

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

/** Sidebar: calls `handler` for each review request addressed to this window, with the tab it was
 * asked from (null when none). */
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
