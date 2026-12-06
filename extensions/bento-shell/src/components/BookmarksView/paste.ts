// Where Paste puts the clipboard, as the Library decides it (`places-tree.js` `insertionPoint`).
// The content is a flat list there: with a selection, the paste goes before the last selected
// item, in that item's folder; without one, at the end of the open folder. A sorted view has no
// meaningful position, so it appends. A folder row of the tree takes the paste inside it. A tag's
// virtual folder and search results are not paste targets. Pure.

import type { PlacesNode } from '@shared/protocol';

export interface PasteTarget {
  parentGuid: string;
  /** Null appends. */
  index: number | null;
}

/** The content's paste target: `openFolder` is the shown folder, null for a tag or a search. */
export function contentPasteTarget(
  openFolder: string | null,
  lastSelected: PlacesNode | undefined,
  sorted: boolean,
): PasteTarget | null {
  if (openFolder === null) return null;
  if (!lastSelected?.parentGuid) return { parentGuid: openFolder, index: null };
  return { parentGuid: lastSelected.parentGuid, index: sorted ? null : lastSelected.index };
}

/** A folder row of the tree takes the paste inside it. The tree's keys move the focus without
 * opening anything, so a folder that is not the one shown opens first: the paste lands where it
 * can be seen. `shownFolder` is null for a tag or a search. */
export function treePasteTarget(
  rowGuid: string,
  shownFolder: string | null,
): { target: PasteTarget; open: boolean } {
  return { target: { parentGuid: rowGuid, index: null }, open: rowGuid !== shownFolder };
}
