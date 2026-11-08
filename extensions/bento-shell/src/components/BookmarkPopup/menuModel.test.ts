import { beforeEach, describe, expect, it } from 'vitest';
import type { PlacesNode } from '@shared/protocol';

import { useBookmarksStore } from '../../state/bookmarks';
import { SAMPLE_SNAPSHOT } from '../../state/__fixtures__/bookmarks';
import {
  bookmarkLabel,
  menuEntries,
  openableCount,
  overflowEntries,
  trimSeparators,
  type MenuEntry,
} from './menuModel';

const store = () => useBookmarksStore.getState();
const guidOf = (title: string) => SAMPLE_SNAPSHOT.nodes.find((n) => n.title === title)!.guid;

/** A compact picture of the entries: titles, with a submenu as `Title > [...]`. */
function shape(entries: MenuEntry[]): unknown[] {
  return entries.map((entry) => {
    switch (entry.kind) {
      case 'separator':
        return '---';
      case 'bookmark':
        return entry.node.title;
      case 'folderLink':
        return `${entry.node.title} (view)`;
      case 'folder':
        return { [entry.node.title]: shape(entry.entries) };
    }
  });
}

beforeEach(() => store().apply(SAMPLE_SNAPSHOT));

describe('a folder menu', () => {
  it('lists the children in index order, with separators and subfolders as submenus', () => {
    const entries = menuEntries(store(), SAMPLE_SNAPSHOT.roots.toolbar);
    expect(shape(entries)).toEqual([
      {
        Bento: [
          'Bento Browser',
          'Mux UI on GitHub',
          { Design: ['Refero', 'Paper', 'Motion'] },
          'Firefox Source Docs',
        ],
      },
      { Climbing: ['Kilter Board', 'Moon Board', 'Etch'] },
      '---',
      'Hacker News',
      'MDN Web Docs',
    ]);
  });

  it('opens a folder past the submenu depth in the Bookmarks view', () => {
    const folder = (title: string, parentGuid: string): PlacesNode => ({
      guid: title.padEnd(12, '_'),
      parentGuid,
      index: 90,
      type: 'folder',
      title,
      dateAdded: 1,
      lastModified: 1,
    });
    const chain = ['lvl1', 'lvl2', 'lvl3'];
    store().applyChange({
      upserts: chain.map((title, i) =>
        folder(title, i === 0 ? SAMPLE_SNAPSHOT.roots.toolbar : chain[i - 1]!.padEnd(12, '_')),
      ),
    });
    const toolbar = shape(menuEntries(store(), SAMPLE_SNAPSHOT.roots.toolbar));
    // Two submenus deep (lvl1, then lvl2); lvl3 is a plain item.
    expect(toolbar.at(-1)).toEqual({ lvl1: [{ lvl2: ['lvl3 (view)'] }] });
  });

  it('is empty for an empty or unknown folder', () => {
    expect(menuEntries(store(), 'nosuchguid__')).toEqual([]);
  });
});

describe('the overflow menu', () => {
  it('lists the named nodes in the order given, without separators at its ends', () => {
    const separator = SAMPLE_SNAPSHOT.nodes.find((n) => n.type === 'separator')!;
    const entries = overflowEntries(store(), [
      separator.guid,
      guidOf('Climbing'),
      separator.guid,
      guidOf('Hacker News'),
      separator.guid,
    ]);
    expect(shape(entries)).toEqual([
      { Climbing: ['Kilter Board', 'Moon Board', 'Etch'] },
      '---',
      'Hacker News',
    ]);
  });

  it('skips nodes that no longer exist', () => {
    expect(overflowEntries(store(), ['nosuchguid__'])).toEqual([]);
  });
});

describe('trimming separators', () => {
  it('drops them from both ends only', () => {
    const type = (t: PlacesNode['type']) => ({ type: t });
    expect(
      trimSeparators([
        type('separator'),
        type('bookmark'),
        type('separator'),
        type('folder'),
        type('separator'),
      ]),
    ).toEqual([type('bookmark'), type('separator'), type('folder')]);
    expect(trimSeparators([type('separator')])).toEqual([]);
  });
});

describe('labels and counts', () => {
  it('names a bookmark by its title, else its address', () => {
    const node = SAMPLE_SNAPSHOT.nodes.find((n) => n.title === 'Etch')!;
    expect(bookmarkLabel(node)).toBe('Etch');
    expect(bookmarkLabel({ ...node, title: '' })).toBe('https://etch.app/signup');
  });

  it('counts the pages "Open all in panels" would open, not folders or queries', () => {
    expect(openableCount(store(), guidOf('Bento'))).toBe(3);
    // Other Bookmarks: Example Domain and the long title are pages; the query and the folder are not.
    expect(openableCount(store(), SAMPLE_SNAPSHOT.roots.unfiled)).toBe(2);
  });
});
