// The view's sort, as Firefox's Library does it: one sort for every folder (`snapshot.sort`, saved
// by `bookmarks/setSort`), by any of the Library's columns, ascending or descending. The Sort menu
// picks a key or a direction (places.js `ViewMenu.setSortColumn`); a click on a column heading
// cycles it (treeView.js `cycleHeader`). A sorted folder hides its separators, as the Library's
// tree does. Pure.

import type { BookmarkVisit, BookmarksSort, BookmarksSortKey, PlacesNode } from '@shared/protocol';

import { sortBookmarks } from '../../state/bookmarksSort';

type Direction = BookmarksSort['direction'];

export const SORT_LABELS: Record<BookmarksSortKey, string> = {
  manual: 'Manual',
  title: 'Name',
  tags: 'Tags',
  url: 'Address',
  visitDate: 'Most recent visit',
  visitCount: 'Visit count',
  dateAdded: 'Added',
  lastModified: 'Modified',
};

/** The Sort menu's keys, in the Library's column order. */
export const SORT_KEYS: readonly BookmarksSortKey[] = [
  'manual',
  'title',
  'tags',
  'url',
  'visitDate',
  'visitCount',
  'dateAdded',
  'lastModified',
];

/** The direction a key takes from the Sort menu when nothing was sorted (places.js
 * `colLookupTable`): text ascending, dates and counts newest or most first. */
const MENU_DIRECTION: Record<Exclude<BookmarksSortKey, 'manual'>, Direction> = {
  title: 'ascending',
  tags: 'ascending',
  url: 'ascending',
  visitDate: 'descending',
  visitCount: 'descending',
  dateAdded: 'descending',
  lastModified: 'descending',
};

export const MANUAL: BookmarksSort = { key: 'manual', direction: 'ascending' };

/** The Sort menu's key: the current direction is kept, or the key's own when nothing was sorted. */
export function pickSortKey(current: BookmarksSort, key: BookmarksSortKey): BookmarksSort {
  if (key === 'manual') return MANUAL;
  return { key, direction: current.key === 'manual' ? MENU_DIRECTION[key] : current.direction };
}

/** The Sort menu's direction: an unsorted view sorts by name. */
export function pickSortDirection(current: BookmarksSort, direction: Direction): BookmarksSort {
  return { key: current.key === 'manual' ? 'title' : current.key, direction };
}

/** A click on a column heading: a new column starts ascending (Visit count descending), the next
 * click reverses it, and in a folder the third goes back to the manual order. A tag has no manual
 * order, so there it only reverses. */
export function nextHeaderSort(
  current: BookmarksSort,
  key: Exclude<BookmarksSortKey, 'manual'>,
  triState: boolean,
): BookmarksSort {
  const first: Direction = key === 'visitCount' ? 'descending' : 'ascending';
  const second: Direction = first === 'ascending' ? 'descending' : 'ascending';
  if (current.key !== key) return { key, direction: first };
  if (current.direction === first) return { key, direction: second };
  return triState ? MANUAL : { key, direction: first };
}

/** The nodes in the view's order: Places' own when manual, else sorted with the separators left
 * out. */
export function sortForView(
  nodes: readonly PlacesNode[],
  sort: BookmarksSort,
  visits: ReadonlyMap<string, BookmarkVisit>,
): PlacesNode[] {
  if (sort.key === 'manual') return [...nodes];
  return sortBookmarks(
    nodes.filter((node) => node.type !== 'separator'),
    sort,
    visits,
  );
}

/** "Sort: Name, ascending" for assistive technology; the button shows the key and an arrow. */
export const sortLabel = (sort: BookmarksSort): string =>
  sort.key === 'manual'
    ? `Sort: ${SORT_LABELS.manual}`
    : `Sort: ${SORT_LABELS[sort.key]}, ${sort.direction}`;
