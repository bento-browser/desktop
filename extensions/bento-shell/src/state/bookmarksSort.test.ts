import { describe, expect, it } from 'vitest';
import type { BookmarkVisit, PlacesNode } from '@shared/protocol';

import { sortBookmarks } from './bookmarksSort';

const node = (guid: string, index: number, fields: Partial<PlacesNode> = {}): PlacesNode => ({
  guid,
  parentGuid: 'toolbar_____',
  index,
  type: 'bookmark',
  title: guid,
  url: `https://${guid}.test/`,
  dateAdded: index,
  lastModified: 10 - index,
  ...fields,
});

const nodes = [
  node('b', 0, { title: 'beta', tags: ['z'] }),
  node('a', 1, { title: 'Alpha' }),
  node('f', 2, { type: 'folder', title: 'gamma', url: undefined }),
  node('c', 3, { title: 'alpha', tags: ['a', 'm'] }),
];
const visits = new Map<string, BookmarkVisit>([
  ['https://a.test/', { url: 'https://a.test/', visitCount: 5, lastVisitDate: 100 }],
  ['https://b.test/', { url: 'https://b.test/', visitCount: 5, lastVisitDate: 200 }],
  ['https://c.test/', { url: 'https://c.test/', visitCount: 1, lastVisitDate: 300 }],
]);
const order = (key: Parameters<typeof sortBookmarks>[1]['key'], descending = false) =>
  sortBookmarks(nodes, { key, direction: descending ? 'descending' : 'ascending' }, visits).map(
    (n) => n.guid,
  );

describe('the Library sorts', () => {
  it('sorts by each key, with its tie-breaks, and reverses for descending', () => {
    expect(order('manual')).toEqual(['b', 'a', 'f', 'c']);
    expect(order('manual', true)).toEqual(['b', 'a', 'f', 'c']);
    // Same title at base strength: then by address.
    expect(order('title')).toEqual(['a', 'c', 'b', 'f']);
    expect(order('title', true)).toEqual(['f', 'b', 'c', 'a']);
    // No tags sort first; then the sorted, joined tag lists.
    expect(order('tags')).toEqual(['a', 'f', 'c', 'b']);
    // Folders before addresses.
    expect(order('url')).toEqual(['f', 'a', 'b', 'c']);
    // Equal counts fall back to the last visit.
    expect(order('visitCount', true)).toEqual(['b', 'a', 'c', 'f']);
    expect(order('visitDate', true)).toEqual(['c', 'b', 'a', 'f']);
    expect(order('dateAdded', true)).toEqual(['c', 'f', 'a', 'b']);
    expect(order('lastModified')).toEqual(['c', 'f', 'a', 'b']);
  });
});
