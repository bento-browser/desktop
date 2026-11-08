// The sample bookmark tree as the view reads it, for the view's tests: the fixture snapshot applied
// to the real mirror, so the indexes (children, paths, addresses) are the ones the view gets.

import type { PlacesNode } from '@shared/protocol';

import { useBookmarksStore } from '../../state/bookmarks';
import { SAMPLE_SNAPSHOT } from '../../state/__fixtures__/bookmarks';
import type { BookmarksMirror } from './types';

/** The mirror after the sample snapshot arrived. */
export function sampleMirror(): BookmarksMirror {
  useBookmarksStore.getState().apply(SAMPLE_SNAPSHOT);
  return useBookmarksStore.getState();
}

export const ROOTS = SAMPLE_SNAPSHOT.roots;

/** The first node with this title. */
export function byTitle(title: string): PlacesNode {
  const node = SAMPLE_SNAPSHOT.nodes.find((entry) => entry.title === title);
  if (!node) throw new Error(`No sample node titled ${title}`);
  return node;
}
