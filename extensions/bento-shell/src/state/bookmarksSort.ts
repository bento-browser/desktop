// The Library's view sorts (nsNavHistoryContainerResultNode::SortComparison_* in
// toolkit/components/places/nsNavHistoryResult.cpp) for a list of bookmark nodes: the same keys,
// the same tie-breaks, and descending as the exact reverse of ascending. `manual` is Places' own
// index order. Titles compare as Firefox's collator does at base strength; addresses compare as
// plain strings.

import type { BookmarkVisit, BookmarksSort, PlacesNode } from '@shared/protocol';

const collator = new Intl.Collator(undefined, { sensitivity: 'base' });

type Compare = (a: PlacesNode, b: PlacesNode) => number;

const sign = (n: number) => (n < 0 ? -1 : n > 0 ? 1 : 0);
const plain = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A comparator for `sort`; `visits` is the mirror's `visits`, keyed by URL. */
export function bookmarkComparator(
  sort: BookmarksSort,
  visits: ReadonlyMap<string, BookmarkVisit>,
): Compare {
  const visitOf = (node: PlacesNode) => (node.url ? visits.get(node.url) : undefined);
  const lastVisit = (node: PlacesNode) => visitOf(node)?.lastVisitDate ?? 0;
  const byIndex: Compare = (a, b) => a.index - b.index;
  const byTitleOnly: Compare = (a, b) => collator.compare(a.title, b.title);
  const then =
    (...compares: Compare[]): Compare =>
    (a, b) => {
      for (const compare of compares) {
        const value = compare(a, b);
        if (value !== 0) return value;
      }
      return 0;
    };
  const byTitle = then(
    byTitleOnly,
    (a, b) => (a.type === 'bookmark' ? plain(a.url ?? '', b.url ?? '') : 0),
    (a, b) => sign(lastVisit(a) - lastVisit(b)),
    byIndex,
  );
  const ascending: Compare = {
    manual: byIndex,
    title: byTitle,
    tags: then(
      (a, b) =>
        collator.compare(
          [...(a.tags ?? [])].sort().join(', '),
          [...(b.tags ?? [])].sort().join(', '),
        ),
      byTitle,
    ),
    // Folders before addresses; folders among themselves by title.
    url: then(
      (a, b) => {
        const aUrl = a.type === 'bookmark';
        const bUrl = b.type === 'bookmark';
        if (aUrl && bUrl) return plain(a.url ?? '', b.url ?? '');
        if (a.type === 'folder' && b.type !== 'folder') return -1;
        if (b.type === 'folder' && a.type !== 'folder') return 1;
        return byTitleOnly(a, b);
      },
      (a, b) => sign(lastVisit(a) - lastVisit(b)),
      byIndex,
    ),
    visitDate: then((a, b) => sign(lastVisit(a) - lastVisit(b)), byTitleOnly, byIndex),
    visitCount: then(
      (a, b) => sign((visitOf(a)?.visitCount ?? 0) - (visitOf(b)?.visitCount ?? 0)),
      (a, b) => sign(lastVisit(a) - lastVisit(b)),
      byIndex,
    ),
    dateAdded: then((a, b) => sign(a.dateAdded - b.dateAdded), byTitleOnly, byIndex),
    lastModified: then((a, b) => sign(a.lastModified - b.lastModified), byTitleOnly, byIndex),
  }[sort.key];
  return sort.key !== 'manual' && sort.direction === 'descending'
    ? (a, b) => -ascending(a, b)
    : ascending;
}

/** A sorted copy of `nodes`. */
export function sortBookmarks(
  nodes: readonly PlacesNode[],
  sort: BookmarksSort,
  visits: ReadonlyMap<string, BookmarkVisit>,
): PlacesNode[] {
  return [...nodes].sort(bookmarkComparator(sort, visits));
}
