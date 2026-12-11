// The sidebar's duplicates view: whether it is open, its scope, the copies the user chose to keep
// and the notice after a close. Transient UI state of one sidebar document, never persisted.
//
// Only the sidebar mirrors the `duplicates` tools family that feeds `applyCloseResult`, so other
// documents must not load this store; they ask for the view through bridge/duplicatesReview.ts.

import { create } from 'zustand';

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
