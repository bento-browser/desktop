import { beforeEach, describe, expect, it } from 'vitest';
import type { PlacesNode } from '@shared/protocol';

import {
  EMPTY_SNAPSHOT,
  SAMPLE_SNAPSHOT,
  fakeChange,
  type BookmarksAction,
} from './__fixtures__/bookmarks';
import { childrenOf, useBookmarksStore } from './bookmarks';

const state = () => useBookmarksStore.getState();
const { toolbar, menu, unfiled } = SAMPLE_SNAPSHOT.roots;
const node = (title: string) => SAMPLE_SNAPSHOT.nodes.find((entry) => entry.title === title)!;
const titles = (guid: string) => childrenOf(state(), guid).map((entry) => entry.title);

/** Runs one action through the fake tools and applies the answer to the mirror. */
function run(action: BookmarksAction) {
  const change = fakeChange(state(), action);
  if (change) state().applyChange(change);
  return change;
}

beforeEach(() => state().apply(SAMPLE_SNAPSHOT));

describe('the fake tools follow the real store', () => {
  it('creates with a client GUID, refuses one that exists, and shifts the siblings', () => {
    const create: BookmarksAction = {
      type: 'bookmarks/create',
      guid: 'clientguid01',
      parentGuid: menu,
      index: 1,
      nodeType: 'bookmark',
      title: 'New',
      url: 'https://new.example/',
      tags: ['fresh'],
    };
    expect(run(create)).not.toBeNull();
    expect(titles(menu)).toEqual(['Reading', 'New', 'Recipes', 'Wikipedia']);
    expect(state().tags.find((tag) => tag.name === 'fresh')).toEqual({ name: 'fresh', count: 1 });
    expect(run(create)).toBeNull();
    expect(run({ ...create, guid: 'clientguid02', parentGuid: node('Aeon').guid })).toBeNull();
  });

  it('moves several nodes in order, across folders, with the slot counted before the move', () => {
    run({
      type: 'bookmarks/move',
      guids: [node('Aeon').guid, node('Quanta Magazine').guid],
      parentGuid: node('Recipes').guid,
      index: 1,
    });
    expect(titles(node('Recipes').guid)).toEqual([
      'Serious Eats',
      'Aeon',
      'Quanta Magazine',
      'Smitten Kitchen',
    ]);
    expect(titles(node('Reading').guid)).toEqual(['The Verge']);
    // Slots count the folder as it was: dropping Bento between Climbing and the separator (slot 2)
    // puts it after Climbing, and slot 0 puts it back first.
    run({ type: 'bookmarks/move', guids: [node('Bento').guid], parentGuid: toolbar, index: 2 });
    expect(titles(toolbar).slice(0, 2)).toEqual(['Climbing', 'Bento']);
    run({ type: 'bookmarks/move', guids: [node('Bento').guid], parentGuid: toolbar, index: 0 });
    expect(titles(toolbar).slice(0, 2)).toEqual(['Bento', 'Climbing']);
  });

  it('refuses a folder moved into itself and a roots move', () => {
    expect(
      run({
        type: 'bookmarks/move',
        guids: [node('Bento').guid],
        parentGuid: node('Design').guid,
        index: null,
      }),
    ).toBeNull();
    expect(
      run({ type: 'bookmarks/move', guids: [menu], parentGuid: toolbar, index: null }),
    ).toBeNull();
  });

  it('removes a folder with its subtree and restores it where it was', () => {
    const bento = node('Bento');
    const subtree = SAMPLE_SNAPSHOT.nodes.filter(
      (entry) => entry.guid === bento.guid || ['Design', 'Refero', 'Paper'].includes(entry.title),
    );
    const before = titles(toolbar);
    run({ type: 'bookmarks/remove', guids: [bento.guid] });
    expect(titles(toolbar)).toEqual(before.slice(1));
    expect(state().nodes.has(node('Refero').guid)).toBe(false);
    expect(state().tags.find((tag) => tag.name === 'design')).toBeUndefined();
    run({ type: 'bookmarks/remove', guids: [toolbar] });
    expect(state().nodes.has(toolbar)).toBe(true);

    const removedNodes = SAMPLE_SNAPSHOT.nodes.filter((entry) => {
      for (
        let at: PlacesNode | undefined = entry;
        at;
        at = SAMPLE_SNAPSHOT.nodes.find((n) => n.guid === at!.parentGuid)
      ) {
        if (at.guid === bento.guid) return true;
      }
      return false;
    });
    expect(subtree.length).toBeLessThan(removedNodes.length);
    run({ type: 'bookmarks/restore', nodes: removedNodes });
    expect(titles(toolbar)).toEqual(before);
    expect(state().tags).toEqual(SAMPLE_SNAPSHOT.tags);
  });

  it('applies tags to every bookmark of the page and moves a keyword to its new page', () => {
    run({ type: 'bookmarks/setTags', url: 'https://aeon.co/', tags: ['essays', 'long'] });
    expect(state().nodes.get(node('Aeon').guid)?.tags).toEqual(['essays', 'long']);
    run({ type: 'bookmarks/setTags', url: 'https://aeon.co/', tags: [] });
    expect(state().nodes.get(node('Aeon').guid)?.tags).toBeUndefined();

    run({ type: 'bookmarks/setKeyword', url: 'https://aeon.co/', keyword: 'mdn' });
    expect(state().nodes.get(node('Aeon').guid)?.keyword).toBe('mdn');
    expect(state().nodes.get(node('MDN Web Docs').guid)?.keyword).toBeUndefined();
    run({ type: 'bookmarks/setKeyword', url: 'https://aeon.co/', keyword: null });
    expect(state().nodes.get(node('Aeon').guid)?.keyword).toBeUndefined();
  });

  it('sorts a folder: folders first, then titles, separators last', () => {
    run({ type: 'bookmarks/sortByName', parentGuid: toolbar });
    expect(titles(toolbar)).toEqual(['Bento', 'Climbing', 'Hacker News', 'MDN Web Docs', '']);
    expect(childrenOf(state(), toolbar).at(-1)?.type).toBe('separator');
  });

  it('saves open tabs as bookmarks and records the default folder and the view mode', () => {
    run({
      type: 'bookmarks/saveTabs',
      parentGuid: unfiled,
      index: 0,
      tabIds: [101, 102, 999],
      guids: ['tabguid00001', 'tabguid00002'],
    });
    expect(titles(unfiled).slice(0, 3)).toEqual([
      'Sign up | Etch',
      'Kilter Board app',
      'Saved panels',
    ]);
    run({ type: 'bookmarks/setDefaultFolder', guid: menu });
    run({ type: 'bookmarks/setViewMode', mode: 'list' });
    expect(state().snapshot).toMatchObject({ defaultFolderGuid: menu, viewMode: 'list' });
    expect(
      run({ type: 'bookmarks/setDefaultFolder', guid: SAMPLE_SNAPSHOT.roots.mobile }),
    ).toBeNull();
  });

  it('has only the four roots in the empty snapshot', () => {
    state().apply(EMPTY_SNAPSHOT);
    expect(state().nodes.size).toBe(5);
    expect(titles(toolbar)).toEqual([]);
  });
});
