// Things to do once an action the view sent shows in the mirror: select the folder that was just
// created and start its rename, scroll to the bookmark that was just saved. Create actions carry
// request ids, so each follow-up names the request (or, for an undo, the GUIDs) it waits for, and
// a mirror that holds its nodes is the proof (`createdGuids`). Other changes never trigger one.

import type { BookmarksData } from '../../state/bookmarks';

export interface Followup {
  /** True once the mirror shows what the action did. */
  ready: (data: BookmarksData) => boolean;
  run: () => void;
}

/** Every one of these GUIDs is a node of the mirror. */
export const exists =
  (guids: readonly string[]) =>
  (data: BookmarksData): boolean =>
    guids.length > 0 && guids.every((guid) => data.nodes.has(guid));

/** Runs the follow-ups the mirror has made ready, and returns the ones still waiting. */
export function settleFollowups(pending: readonly Followup[], data: BookmarksData): Followup[] {
  const waiting: Followup[] = [];
  for (const followup of pending) {
    if (followup.ready(data)) followup.run();
    else waiting.push(followup);
  }
  return waiting;
}
