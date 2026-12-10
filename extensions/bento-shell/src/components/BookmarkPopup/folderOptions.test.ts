import { beforeEach, describe, expect, it } from 'vitest';

import { useBookmarksStore } from '../../state/bookmarks';
import { EMPTY_SNAPSHOT, SAMPLE_SNAPSHOT } from '../../state/__fixtures__/bookmarks';
import { folderLabel, folderOptions } from './folderOptions';

const options = (snapshot = SAMPLE_SNAPSHOT) => {
  useBookmarksStore.getState().apply(snapshot);
  return folderOptions(useBookmarksStore.getState(), snapshot);
};

beforeEach(() => useBookmarksStore.getState().apply(EMPTY_SNAPSHOT));

describe('the folders of the tree', () => {
  it('lists the roots and every subfolder in tree order, deeper folders indented', () => {
    expect(options().map(({ title, depth }) => [title, depth])).toEqual([
      ['Bookmarks Toolbar', 0],
      ['Bento', 1],
      ['Design', 2],
      ['Climbing', 1],
      ['Bookmarks Menu', 0],
      ['Reading', 1],
      ['Recipes', 1],
      ['Other Bookmarks', 0],
      ['Saved panels', 1],
      ['Mobile Bookmarks', 0],
    ]);
  });

  it('leaves out bookmarks, separators and an empty Mobile Bookmarks', () => {
    const mobile = SAMPLE_SNAPSHOT.roots.mobile;
    const withoutMobileItems = {
      ...SAMPLE_SNAPSHOT,
      nodes: SAMPLE_SNAPSHOT.nodes.filter((node) => node.parentGuid !== mobile),
    };
    expect(options(withoutMobileItems).map((option) => option.title)).not.toContain(
      'Mobile Bookmarks',
    );
    // Sync's show-mobile flag lists it anyway.
    expect(
      options({ ...withoutMobileItems, showMobileRoot: true }).map((option) => option.title),
    ).toContain('Mobile Bookmarks');
    expect(options(EMPTY_SNAPSHOT).map((option) => option.title)).toEqual([
      'Bookmarks Toolbar',
      'Bookmarks Menu',
      'Other Bookmarks',
    ]);
  });

  it('names a folder without a title, and indents the label by depth', () => {
    const snapshot = {
      ...SAMPLE_SNAPSHOT,
      nodes: SAMPLE_SNAPSHOT.nodes.map((node) =>
        node.title === 'Design' ? { ...node, title: '' } : node,
      ),
    };
    const design = options(snapshot).find((option) => option.depth === 2)!;
    expect(design.title).toBe('Untitled folder');
    expect(folderLabel(design)).toBe('    Untitled folder');
    expect(folderLabel({ guid: 'x', title: 'Bookmarks Menu', depth: 0 })).toBe('Bookmarks Menu');
  });
});
