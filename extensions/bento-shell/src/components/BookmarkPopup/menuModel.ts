// What a toolbar folder menu or the overflow menu lists, as plain data so the nesting and the
// separators are tested without React. MenuEntries.tsx draws it.

import type { PlacesNode } from '@shared/protocol';

import { childrenOf, type BookmarksData } from '../../state/bookmarks';

/** How many submenus deep a menu opens: a folder shows its children, a folder in those shows
 * its own, and a folder below that opens in the Bookmarks view instead. */
export const MENU_SUBMENU_DEPTH = 2;

export type MenuEntry =
  | { kind: 'bookmark'; node: PlacesNode }
  | { kind: 'separator'; guid: string }
  /** A subfolder, opened as a submenu of its own entries. */
  | { kind: 'folder'; node: PlacesNode; entries: MenuEntry[] }
  /** A folder past the submenu depth: choosing it shows it in the Bookmarks view. */
  | { kind: 'folderLink'; node: PlacesNode };

/** What a bookmark is called in a button or menu: its title, else its address. */
export function bookmarkLabel(node: PlacesNode): string {
  return node.title || node.url || 'Untitled';
}

/** A `place:` bookmark is a Firefox query, not a page: it is listed but cannot be opened. */
export const isQuery = (node: PlacesNode): boolean => node.url?.startsWith('place:') === true;

function entryOf(data: BookmarksData, node: PlacesNode, depth: number): MenuEntry {
  if (node.type === 'separator') return { kind: 'separator', guid: node.guid };
  if (node.type === 'bookmark') return { kind: 'bookmark', node };
  return depth > 0
    ? { kind: 'folder', node, entries: menuEntries(data, node.guid, depth - 1) }
    : { kind: 'folderLink', node };
}

/** The children of a folder, in index order, with subfolders opening as submenus `depth` deep. */
export function menuEntries(
  data: BookmarksData,
  parentGuid: string,
  depth = MENU_SUBMENU_DEPTH,
): MenuEntry[] {
  return childrenOf(data, parentGuid).map((node) => entryOf(data, node, depth));
}

/** Drops separators from both ends of a list: a menu never starts or ends with a rule. */
export function trimSeparators<T extends { type: PlacesNode['type'] }>(nodes: readonly T[]): T[] {
  let start = 0;
  let end = nodes.length;
  while (start < end && nodes[start]!.type === 'separator') start += 1;
  while (end > start && nodes[end - 1]!.type === 'separator') end -= 1;
  return nodes.slice(start, end);
}

/** The entries for toolbar items that did not fit: the nodes the GUIDs name that still exist, in
 * the order given, without separators at either end. */
export function overflowEntries(data: BookmarksData, guids: readonly string[]): MenuEntry[] {
  const nodes = guids.flatMap((guid) => data.nodes.get(guid) ?? []);
  return trimSeparators(nodes).map((node) => entryOf(data, node, MENU_SUBMENU_DEPTH));
}

/** The bookmarks a folder's "Open all in panels" opens: its direct children that are pages. */
export function openableCount(data: BookmarksData, parentGuid: string): number {
  return childrenOf(data, parentGuid).filter((node) => node.type === 'bookmark' && !isQuery(node))
    .length;
}
