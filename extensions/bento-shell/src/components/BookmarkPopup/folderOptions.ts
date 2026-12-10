// The folders a bookmark can be filed in, for the popover's Folder field: every folder of the tree
// in tree order, each root first, subfolders indented by depth.

import type { BookmarksSnapshot } from '@shared/protocol';

import { childrenOf, showsMobileRoot, type BookmarksData } from '../../state/bookmarks';

export interface FolderOption {
  guid: string;
  /** The folder's title, as Firefox localizes it for the four roots. */
  title: string;
  /** 0 for a root. */
  depth: number;
}

/** What a folder with no title is called. */
export const UNTITLED_FOLDER = 'Untitled folder';

/**
 * Every folder under the Bookmarks Toolbar, Bookmarks Menu and Other Bookmarks, and under Mobile
 * Bookmarks when Firefox lists it (`showsMobileRoot`). A folder holding
 * thousands of subfolders is listed whole: the field is a native select.
 */
export function folderOptions(
  data: BookmarksData,
  snapshot: Pick<BookmarksSnapshot, 'roots' | 'showMobileRoot'>,
): FolderOption[] {
  const { roots } = snapshot;
  const options: FolderOption[] = [];
  const walk = (guid: string, depth: number) => {
    const folder = data.nodes.get(guid);
    if (folder?.type !== 'folder') return;
    options.push({ guid, title: folder.title || UNTITLED_FOLDER, depth });
    for (const child of childrenOf(data, guid)) walk(child.guid, depth + 1);
  };
  walk(roots.toolbar, 0);
  walk(roots.menu, 0);
  walk(roots.unfiled, 0);
  if (showsMobileRoot(data, snapshot)) walk(roots.mobile, 0);
  return options;
}

/** The text of an option: non-breaking spaces indent it, because a native option collapses
 * ordinary leading spaces. */
export function folderLabel({ title, depth }: FolderOption): string {
  return '  '.repeat(depth) + title;
}
