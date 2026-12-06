import { useMemo } from 'react';

import { useBookmarksStore, type BookmarksData } from '../../state/bookmarks';

/** The tree of the bookmarks mirror, in the shape the selectors of `state/bookmarks` take. It
 * changes whenever the tree or the created requests do; the popup and the toolbar re-render on it
 * and nothing else. */
export function useBookmarksData(): BookmarksData {
  const nodes = useBookmarksStore((state) => state.nodes);
  const children = useBookmarksStore((state) => state.children);
  const byUrl = useBookmarksStore((state) => state.byUrl);
  const created = useBookmarksStore((state) => state.created);
  return useMemo(() => ({ nodes, children, byUrl, created }), [nodes, children, byUrl, created]);
}
