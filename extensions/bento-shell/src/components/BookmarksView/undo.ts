// Undo of a delete. The removal is sent at once; the nodes it takes (a folder with everything
// below it) are copied from the mirror first, because afterwards they are gone from it.
// `bookmarks/restore` puts them back with their GUIDs, indexes, dates, tags and keywords.

import { BOOKMARK_LIMITS, type PlacesNode } from '@shared/protocol';

import { childrenOf, type BookmarksData } from '../../state/bookmarks';
import { displayTitle, plural } from './model';
import type { BookmarksAction } from './types';

/** The nodes that `guids` take with them, each parent before its children. A node whose folder is
 * also deleted is left to that folder, and an unknown GUID is skipped. */
export function captureForRestore(data: BookmarksData, guids: readonly string[]): PlacesNode[] {
  const going = new Set(guids);
  const captured: PlacesNode[] = [];
  const collect = (node: PlacesNode) => {
    captured.push(node);
    for (const child of childrenOf(data, node.guid)) collect(child);
  };
  for (const guid of guids) {
    const node = data.nodes.get(guid);
    if (!node) continue;
    let ancestor = node.parentGuid === null ? undefined : data.nodes.get(node.parentGuid);
    let covered = false;
    while (ancestor) {
      if (going.has(ancestor.guid)) covered = true;
      ancestor = ancestor.parentGuid === null ? undefined : data.nodes.get(ancestor.parentGuid);
    }
    if (!covered) collect(node);
  }
  return captured;
}

/** The undo for a removal, or null when it is too big for `bookmarks/restore` to take back. */
export function restoreAction(nodes: readonly PlacesNode[]): BookmarksAction | null {
  return nodes.length > 0 && nodes.length <= BOOKMARK_LIMITS.restore
    ? { type: 'bookmarks/restore', nodes: [...nodes] }
    : null;
}

/** The nodes `restoreAction` puts back at the top level: the ones whose folder was not deleted. */
export function restoredTops(nodes: readonly PlacesNode[]): string[] {
  const present = new Set(nodes.map((node) => node.guid));
  return nodes.filter((node) => !present.has(node.parentGuid ?? '')).map((node) => node.guid);
}

/** The words of the "Deleted N" toast: the count, and what was deleted. */
export function deletedToast(nodes: readonly PlacesNode[]): { title: string; label: string } {
  const tops = restoredTops(nodes);
  const first = nodes.find((node) => node.guid === tops[0]);
  const name = first ? displayTitle(first) || 'Separator' : '';
  return {
    title: `Deleted ${tops.length}`,
    label: tops.length > 1 ? `${name} and ${plural(tops.length - 1, 'other')}` : name,
  };
}
