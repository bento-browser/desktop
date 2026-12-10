// The delete toast. The removal is sent at once; the nodes it takes (a folder with everything
// below it) are copied from the mirror first, because afterwards they are gone from it, so the
// toast can name them. Cmd+Z undoes the removal's step on Firefox's undo stack, which puts them
// back with their GUIDs; the toast says so rather than offer an Undo of its own.

import type { PlacesNode } from '@shared/protocol';

import { childrenOf, type BookmarksData } from '../../state/bookmarks';
import { displayTitle, plural } from './model';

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

/** The nodes an undo puts back at the top level: the ones whose folder was not deleted. */
export function restoredTops(nodes: readonly PlacesNode[]): string[] {
  const present = new Set(nodes.map((node) => node.guid));
  return nodes.filter((node) => !present.has(node.parentGuid ?? '')).map((node) => node.guid);
}

/** The words of the delete toast: what was deleted, and that Cmd+Z undoes it. */
export function deletedToast(nodes: readonly PlacesNode[]): { title: string; label: string } {
  const tops = restoredTops(nodes);
  const first = nodes.find((node) => node.guid === tops[0]);
  const name = first ? displayTitle(first) || 'Separator' : '';
  return {
    title:
      tops.length > 1
        ? `Deleted ${name} and ${plural(tops.length - 1, 'other')}`
        : `Deleted ${name}`,
    label: 'Press ⌘Z to undo',
  };
}
