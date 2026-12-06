import { beforeEach, describe, expect, it } from 'vitest';
import {
  EMPTY_SNAPSHOT,
  SAMPLE_SNAPSHOT,
  fakeBookmarksTools,
  fakeChange,
  type BookmarksAction,
} from './__fixtures__/bookmarks';
import { childrenOf, createdGuids, resolveGuid, useBookmarksStore } from './bookmarks';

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
  it('creates, answers the request with the new GUID, and shifts the siblings', () => {
    const create: BookmarksAction = {
      type: 'bookmarks/create',
      requestId: 'request00001',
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
    const [guid] = createdGuids(state(), 'request00001')!;
    expect(state().nodes.get(guid!)).toMatchObject({ title: 'New', openable: true });
    expect(resolveGuid(state(), 'request00001')).toBe(guid);
    expect(resolveGuid(state(), 'unknown00001')).toBe('unknown00001');
    expect(run({ ...create, parentGuid: node('Aeon').guid })).toBeNull();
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

  it('removes a folder with its subtree, and undo and redo walk the step back and forth', () => {
    const send = fakeBookmarksTools(SAMPLE_SNAPSHOT);
    const bento = node('Bento');
    const before = titles(toolbar);
    send({ type: 'bookmarks/remove', guids: [bento.guid] });
    expect(titles(toolbar)).toEqual(before.slice(1));
    expect(state().nodes.has(node('Refero').guid)).toBe(false);
    expect(state().tags.find((tag) => tag.name === 'design')).toBeUndefined();
    expect(state().snapshot?.undo).toEqual({ canUndo: true, canRedo: false });
    send({ type: 'bookmarks/remove', guids: [toolbar] });
    expect(state().nodes.has(toolbar)).toBe(true);

    send({ type: 'bookmarks/undo' });
    expect(titles(toolbar)).toEqual(before);
    expect(state().nodes.has(node('Refero').guid)).toBe(true);
    expect(state().tags).toEqual(SAMPLE_SNAPSHOT.tags);
    expect(state().snapshot?.undo).toEqual({ canUndo: false, canRedo: true });

    send({ type: 'bookmarks/redo' });
    expect(titles(toolbar)).toEqual(before.slice(1));
    expect(state().snapshot?.undo).toEqual({ canUndo: true, canRedo: false });
  });

  it('tags and untags several pages, and renames a tag', () => {
    run({ type: 'bookmarks/tag', urls: ['https://aeon.co/', 'https://lobste.rs/'], tags: ['x'] });
    expect(state().tags.find((tag) => tag.name === 'x')).toEqual({ name: 'x', count: 2 });
    run({ type: 'bookmarks/untag', urls: ['https://aeon.co/'], tags: ['x'] });
    expect(state().tags.find((tag) => tag.name === 'x')).toEqual({ name: 'x', count: 1 });
    run({ type: 'bookmarks/renameTag', from: 'x', to: 'y' });
    expect(state().nodes.get(node('Lobsters').guid)?.tags).toEqual(['y']);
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

  it('sorts a folder as Firefox does: each run between separators, folders first', () => {
    run({ type: 'bookmarks/move', guids: [node('Bento').guid], parentGuid: toolbar, index: null });
    run({ type: 'bookmarks/sortByName', parentGuid: toolbar });
    expect(titles(toolbar)).toEqual(['Climbing', '', 'Bento', 'Hacker News', 'MDN Web Docs']);
  });

  it('saves open tabs as bookmarks and records the default folder and the view mode', () => {
    run({
      type: 'bookmarks/saveTabs',
      parentGuid: unfiled,
      index: 0,
      tabIds: [101, 102, 999],
      requestId: 'request00002',
    });
    expect(state().created.get('request00002')).toEqual([
      expect.any(String),
      expect.any(String),
      null,
    ]);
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
