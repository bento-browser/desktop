import type {
  Action,
  BookmarksSnapshot,
  BookmarksViewMode,
  PlacesNode,
} from '@shared/protocol';

import type { useBookmarksStore } from '../../state/bookmarks';

/** The shell actions the Bookmarks view sends to bento-tools. */
export type BookmarksAction = Extract<Action, { type: `bookmarks/${string}` }>;

/** The shell's mirror of Firefox's bookmark tree: the snapshot, the indexes built from it, the
 * tags and the favicons. The view reads it and never writes it. */
export type BookmarksMirror = ReturnType<typeof useBookmarksStore.getState>;

export type Roots = BookmarksSnapshot['roots'];

/** Grid tiles or list rows: the persisted view mode. */
export type ViewLayout = BookmarksViewMode;

/** A tab of the window's active workspace that can be saved: the drawer's rows. */
export interface OpenTab {
  id: number;
  title: string;
  url: string;
  favIconUrl?: string;
}

/** What the content area shows: a real folder, or the virtual folder of one tag. */
export type Location = { kind: 'folder'; guid: string } | { kind: 'tag'; name: string };

/** A view-only ordering of the shown nodes. `manual` is Places' own index order. */
export type SortMode = 'manual' | 'name' | 'date';

/** A node in the content area. `path` is the folders above it, set only for search results. */
export interface ContentItem {
  node: PlacesNode;
  path: readonly PlacesNode[] | null;
}

/** One icon of a folder tile's preview: a bookmark's address and its icon, if known yet. */
export interface MosaicCell {
  url: string;
  src: string | null;
}

/** The one inline editor that can be open: the name of a node in the content area. */
export interface RenameTarget {
  guid: string;
}
