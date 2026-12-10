import { beforeEach, describe, expect, it } from 'vitest';
import type { PlacesNode } from '@shared/protocol';

import { useBookmarksStore } from '../../state/bookmarks';
import {
  EMPTY_SNAPSHOT,
  LOAD_FAILED_SNAPSHOT,
  SAMPLE_SNAPSHOT,
} from '../../state/__fixtures__/bookmarks';
import {
  entryLabel,
  measureSignature,
  splitToolbar,
  toolbarModel,
  visibleEntryCount,
} from './model';

const store = () => useBookmarksStore.getState();

beforeEach(() => store().apply(SAMPLE_SNAPSHOT));

describe('toolbarModel', () => {
  it('lists the children of the Bookmarks Toolbar in index order, folders and separators included', () => {
    const model = toolbarModel(SAMPLE_SNAPSHOT, store());
    expect(model?.entries.map((node) => [node.type, node.title])).toEqual([
      ['folder', 'Bento'],
      ['folder', 'Climbing'],
      ['separator', ''],
      ['bookmark', 'Hacker News'],
      ['bookmark', 'MDN Web Docs'],
    ]);
  });

  it('has no entries for an empty toolbar, which still shows its hint', () => {
    store().apply(EMPTY_SNAPSHOT);
    expect(toolbarModel(EMPTY_SNAPSHOT, store())?.entries).toEqual([]);
  });

  it('follows a change to the folder', () => {
    store().applyChange({ removed: [store().children.get(SAMPLE_SNAPSHOT.roots.toolbar)![0]!] });
    expect(toolbarModel(store().snapshot, store())?.entries.map((node) => node.title)).toEqual([
      'Climbing',
      '',
      'Hacker News',
      'MDN Web Docs',
    ]);
  });

  it('shows nothing before a snapshot or after a failed load', () => {
    expect(toolbarModel(null, store())).toBeNull();
    store().apply(LOAD_FAILED_SNAPSHOT);
    expect(toolbarModel(LOAD_FAILED_SNAPSHOT, store())).toBeNull();
  });
});

describe('visibleEntryCount', () => {
  const widths = [80, 80, 80, 80];

  it('keeps every entry, with no overflow button, when they all fit', () => {
    // 4 x 80 + 3 x 4 = 332
    expect(visibleEntryCount(widths, 332, 4, 24)).toBe(4);
    expect(visibleEntryCount([], 100, 4, 24)).toBe(0);
  });

  it('moves the entries that do not fit behind the overflow button', () => {
    // 331 does not hold four; the overflow button (24 + one gap) leaves 303: three need 252, four 332.
    expect(visibleEntryCount(widths, 331, 4, 24)).toBe(3);
    // room = 200 - 28 = 172: two need 164, three 248.
    expect(visibleEntryCount(widths, 200, 4, 24)).toBe(2);
  });

  it('moves every entry when not even one fits beside the overflow button', () => {
    expect(visibleEntryCount(widths, 90, 4, 24)).toBe(0);
    expect(visibleEntryCount(widths, 0, 4, 24)).toBe(0);
  });
});

describe('splitToolbar', () => {
  const node = (type: PlacesNode['type'], title: string): PlacesNode => ({
    guid: title.padEnd(12, '_'),
    parentGuid: 'toolbar_____',
    index: 0,
    type,
    title,
    dateAdded: 0,
    lastModified: 0,
  });
  // A, B, |, C, folder D, |, E
  const entries = [
    node('bookmark', 'A'),
    node('bookmark', 'B'),
    node('separator', 'sep1'),
    node('bookmark', 'C'),
    node('folder', 'D'),
    node('separator', 'sep2'),
    node('bookmark', 'E'),
  ];
  const guids = (...titles: string[]) => titles.map((title) => title.padEnd(12, '_'));

  it('shows them all, with no overflow, before the row is measured or when they fit', () => {
    expect(splitToolbar(entries, null)).toEqual({ shown: 7, hiddenGuids: [] });
    expect(splitToolbar(entries, 7)).toEqual({ shown: 7, hiddenGuids: [] });
  });

  it('keeps the first entries and hands the rest to the overflow menu, separators between included', () => {
    expect(splitToolbar(entries, 4)).toEqual({
      shown: 4,
      hiddenGuids: guids('D', 'sep2', 'E'),
    });
  });

  it('moves a separator that would end the row out with the rest, and drops one that would start the overflow', () => {
    expect(splitToolbar(entries, 3)).toEqual({
      shown: 2,
      hiddenGuids: guids('C', 'D', 'sep2', 'E'),
    });
    expect(splitToolbar(entries, 5)).toEqual({ shown: 5, hiddenGuids: guids('E') });
  });

  it('needs no overflow button when only separators are left out', () => {
    expect(splitToolbar([node('bookmark', 'A'), node('separator', 'sep1')], 1)).toEqual({
      shown: 1,
      hiddenGuids: [],
    });
  });

  it('moves everything behind the button when nothing fits', () => {
    expect(splitToolbar(entries, 0)).toEqual({
      shown: 0,
      hiddenGuids: guids('A', 'B', 'sep1', 'C', 'D', 'sep2', 'E'),
    });
  });
});

describe('measureSignature', () => {
  const bookmark = (title: string, url: string): PlacesNode => ({
    guid: 'bookmark____',
    parentGuid: 'toolbar_____',
    index: 0,
    type: 'bookmark',
    title,
    url,
    dateAdded: 0,
    lastModified: 0,
  });

  it('changes with the address an untitled bookmark shows, so the row is measured again', () => {
    const before = bookmark('', 'https://a.example/');
    const after = bookmark('', 'https://a.much-longer-address.example/path');
    expect(entryLabel(after)).toBe('https://a.much-longer-address.example/path');
    expect(measureSignature([after])).not.toBe(measureSignature([before]));
  });

  it('stays the same when the address of a titled bookmark changes, since its button does not', () => {
    expect(measureSignature([bookmark('News', 'https://b.example/')])).toBe(
      measureSignature([bookmark('News', 'https://c.example/')]),
    );
  });
});
