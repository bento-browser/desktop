// Committing the Name field of the edit popover. Enter, blur, Done and a close from outside can all
// commit the same text within a moment; only the first should reach bento-tools. "Sent" lasts only
// until the mirror shows the title, or the text is edited again, so the same name can be
// committed again after it was changed elsewhere in between. Esc reverts: after `revert` nothing
// more is sent for the text typed so far.

export type NameCommit =
  /** Nothing to do: no edit, the saved title, a name already on its way, or a reverted edit. */
  | { kind: 'keep' }
  /** The field was emptied: show the saved title again. */
  | { kind: 'restore' }
  | { kind: 'send'; title: string };

export interface NameCommitter {
  /** What committing `draft` (the typed text, null when untouched) does while the saved title is
   * `title`. A `send` counts as outstanding until `acknowledge` or `edited`. */
  commit(draft: string | null, title: string): NameCommit;
  /** The mirror now shows `title`: a send of that title has arrived. */
  acknowledge(title: string): void;
  /** The text changed: what was sent, or reverted, no longer decides what the next commit does. */
  edited(): void;
  /** The typed text is dropped (Esc): committing it later, as blur and a close both do, sends
   * nothing until the text is edited again. */
  revert(): void;
}

export function createNameCommitter(): NameCommitter {
  let sent: string | null = null;
  let reverted = false;
  return {
    commit(draft, title) {
      if (draft === null || reverted) return { kind: 'keep' };
      const next = draft.trim();
      if (!next) return { kind: 'restore' };
      if (next === title || next === sent) return { kind: 'keep' };
      sent = next;
      return { kind: 'send', title: next };
    },
    acknowledge(title) {
      if (sent === title) sent = null;
    },
    edited() {
      sent = null;
      reverted = false;
    },
    revert() {
      reverted = true;
    },
  };
}
