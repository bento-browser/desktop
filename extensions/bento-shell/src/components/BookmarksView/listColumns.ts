// The list's columns, as the Library's: Name always, then the ones the user shows from the header's
// column menu (Address, Tags and Added by default). Each sorts by its Library key. The grid
// template is a list of per-column track variables (BookmarksView.css `--bm-track-*`), so the
// stylesheet can narrow a column to nothing at a narrow width without knowing which are shown.
// Which columns are shown is bento-tools' `snapshot.listColumns`, set with
// `bookmarks/setListColumns`.

import type { BookmarksListColumn, BookmarksSortKey } from '@shared/protocol';

export type ColumnId = BookmarksListColumn;

export interface ColumnSpec {
  id: ColumnId | 'name' | 'folder';
  label: string;
  /** The key a click on its heading sorts by; a search result's Folder has none. */
  sortKey: Exclude<BookmarksSortKey, 'manual'> | null;
}

export const NAME_COLUMN: ColumnSpec = { id: 'name', label: 'Name', sortKey: 'title' };
/** Search results end with the folder each one is in. */
export const FOLDER_COLUMN: ColumnSpec = { id: 'folder', label: 'Folder', sortKey: null };

/** The columns that can be shown or hidden, in the order they stand. */
export const OPTIONAL_COLUMNS: readonly (ColumnSpec & { id: ColumnId })[] = [
  { id: 'address', label: 'Address', sortKey: 'url' },
  { id: 'tags', label: 'Tags', sortKey: 'tags' },
  { id: 'visitDate', label: 'Most recent visit', sortKey: 'visitDate' },
  { id: 'visitCount', label: 'Visit count', sortKey: 'visitCount' },
  { id: 'dateAdded', label: 'Added', sortKey: 'dateAdded' },
  { id: 'lastModified', label: 'Modified', sortKey: 'lastModified' },
];

/** `shown` with `id` shown or hidden, kept in the standing order. */
export function toggleColumn(shown: readonly ColumnId[], id: ColumnId): ColumnId[] {
  const next = new Set(shown);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return OPTIONAL_COLUMNS.flatMap((column) => (next.has(column.id) ? [column.id] : []));
}

/** Every column the list draws, in order: Name, the shown ones, and Folder for search results. */
export function listColumns(shown: readonly ColumnId[], searching: boolean): ColumnSpec[] {
  const on = new Set(shown);
  return [
    NAME_COLUMN,
    ...OPTIONAL_COLUMNS.filter((column) => on.has(column.id)),
    ...(searching ? [FOLDER_COLUMN] : []),
  ];
}

/** The grid template for these columns: one track variable each (BookmarksView.css). */
export const listTemplate = (columns: readonly ColumnSpec[]): string =>
  columns.map((column) => `var(--bm-track-${column.id})`).join(' ');
