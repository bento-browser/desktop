import { beforeEach, describe, expect, it } from 'vitest';
import type { PlacesNode } from '@shared/protocol';

import { SAMPLE_SNAPSHOT } from './__fixtures__/bookmarks';
import {
  bookmarkedTabIds,
  bookmarksForUrl,
  canPasteInto,
  childrenOf,
  createdGuids,
  newPlacesGuid,
  pathOf,
  requestedFavicons,
  urlKey,
  useBookmarksStore,
} from './bookmarks';

const state = () => useBookmarksStore.getState();
const { toolbar, menu } = SAMPLE_SNAPSHOT.roots;
const titles = (nodes: PlacesNode[]) => nodes.map((node) => node.title);
const node = (title: string) => SAMPLE_SNAPSHOT.nodes.find((entry) => entry.title === title)!;

beforeEach(() => {
  useBookmarksStore.setState({
    snapshot: null,
    nodes: new Map(),
    children: new Map(),
    byUrl: new Map(),
    created: new Map(),
    tags: [],
    visits: new Map(),
    favicons: new Map(),
    fileResult: null,
    pasteInvalid: null,
  });
});

describe('bookmarks mirror: apply', () => {
  it('holds nothing until tools sends a snapshot, then indexes it', () => {
    expect(state().snapshot).toBeNull();
    state().apply(SAMPLE_SNAPSHOT);
    expect(state().snapshot).toBe(SAMPLE_SNAPSHOT);
    expect(state().nodes.size).toBe(SAMPLE_SNAPSHOT.nodes.length);
    expect(state().tags).toBe(SAMPLE_SNAPSHOT.tags);
    expect(titles(childrenOf(state(), toolbar))).toEqual([
      'Bento',
      'Climbing',
      '',
      'Hacker News',
      'MDN Web Docs',
    ]);
    // The root's own children are the four roots; nothing lists the root as a child.
    expect(childrenOf(state(), SAMPLE_SNAPSHOT.roots.root)).toHaveLength(4);
    expect(state().children.has('root________')).toBe(true);
  });

  it('sorts children by index whatever the order of the nodes', () => {
    state().apply({ ...SAMPLE_SNAPSHOT, nodes: [...SAMPLE_SNAPSHOT.nodes].reverse() });
    expect(titles(childrenOf(state(), menu))).toEqual(['Reading', 'Recipes', 'Wikipedia']);
  });

  it('replaces the tree on a new snapshot and keeps the favicons', () => {
    state().apply(SAMPLE_SNAPSHOT);
    state().applyFavicons([{ url: 'https://aeon.co/', dataUrl: 'data:image/png;base64,AA' }]);
    state().apply({ ...SAMPLE_SNAPSHOT, nodes: SAMPLE_SNAPSHOT.nodes.slice(0, 5) });
    expect(state().nodes.size).toBe(5);
    expect(state().favicons.get('https://aeon.co/')).toBe('data:image/png;base64,AA');
  });
});

describe('bookmarks mirror: applyChange', () => {
  beforeEach(() => state().apply(SAMPLE_SNAPSHOT));

  it('ignores a delta that arrives before the first snapshot', () => {
    useBookmarksStore.setState({ snapshot: null });
    state().applyChange({ viewMode: 'list' });
    expect(state().snapshot).toBeNull();
  });

  it('upserts a new node into its folder at its index, shifting the siblings it names', () => {
    const wikipedia = node('Wikipedia');
    const added: PlacesNode = { ...wikipedia, guid: 'newnewnewnew', title: 'Added', index: 1 };
    state().applyChange({
      upserts: [added, { ...node('Recipes'), index: 2 }, { ...wikipedia, index: 3 }],
    });
    expect(titles(childrenOf(state(), menu))).toEqual(['Reading', 'Added', 'Recipes', 'Wikipedia']);
  });

  it('updates a node in place and rebuilds its URL entry', () => {
    const aeon = node('Aeon');
    state().applyChange({ upserts: [{ ...aeon, url: 'https://aeon.co/essays', title: 'Essays' }] });
    expect(bookmarksForUrl(state(), 'https://aeon.co/')).toEqual([]);
    expect(titles(bookmarksForUrl(state(), 'https://aeon.co/essays'))).toEqual(['Essays']);
    expect(titles(childrenOf(state(), node('Reading').guid))).toEqual([
      'Essays',
      'The Verge',
      'Quanta Magazine',
    ]);
  });

  it('moves a node across folders', () => {
    const aeon = node('Aeon');
    const reading = node('Reading');
    const recipes = node('Recipes');
    state().applyChange({
      upserts: [
        { ...aeon, parentGuid: recipes.guid, index: 0 },
        { ...node('Serious Eats'), index: 1 },
        { ...node('Smitten Kitchen'), index: 2 },
        { ...node('The Verge'), index: 0 },
        { ...node('Quanta Magazine'), index: 1 },
      ],
    });
    expect(titles(childrenOf(state(), recipes.guid))).toEqual([
      'Aeon',
      'Serious Eats',
      'Smitten Kitchen',
    ]);
    expect(titles(childrenOf(state(), reading.guid))).toEqual(['The Verge', 'Quanta Magazine']);
    expect(state().nodes.get(aeon.guid)?.parentGuid).toBe(recipes.guid);
  });

  /** A node and everything below it in the sample, as tools lists a removed folder. */
  const subtree = (guid: string): string[] => [
    guid,
    ...SAMPLE_SNAPSHOT.nodes
      .filter((entry) => entry.parentGuid === guid)
      .flatMap((entry) => subtree(entry.guid)),
  ];

  it('removes a folder with everything below it, as tools lists them', () => {
    const bento = node('Bento');
    state().applyChange({ removed: subtree(bento.guid) });
    expect(state().nodes.has(bento.guid)).toBe(false);
    expect(state().nodes.has(node('Design').guid)).toBe(false);
    expect(state().nodes.has(node('Refero').guid)).toBe(false);
    expect(state().children.has(bento.guid)).toBe(false);
    expect(bookmarksForUrl(state(), 'https://refero.design/')).toEqual([]);
    expect(titles(childrenOf(state(), toolbar))).not.toContain('Bento');
    expect(state().snapshot?.nodes.some((entry) => entry.guid === bento.guid)).toBe(false);
  });

  it('removes only the listed nodes: a folder that moved out first keeps its children', () => {
    // Tools coalesced "move Design to the toolbar" and "remove Bento" into one change.
    const bento = node('Bento');
    const design = node('Design');
    const removed = subtree(bento.guid).filter((guid) => !subtree(design.guid).includes(guid));
    state().applyChange({
      removed,
      upserts: [{ ...design, parentGuid: toolbar, index: 0 }],
    });
    expect(state().nodes.has(bento.guid)).toBe(false);
    expect(state().nodes.has(node('Bento Browser').guid)).toBe(false);
    expect(state().nodes.get(design.guid)?.parentGuid).toBe(toolbar);
    expect(titles(childrenOf(state(), design.guid))).toEqual(['Refero', 'Paper', 'Motion']);
    expect(titles(bookmarksForUrl(state(), 'https://refero.design/'))).toEqual(['Refero']);
    expect(titles(childrenOf(state(), toolbar))[0]).toBe('Design');
  });

  it('puts back a node removed in the same change', () => {
    const aeon = node('Aeon');
    state().applyChange({ removed: [aeon.guid], upserts: [aeon] });
    expect(state().nodes.get(aeon.guid)).toBe(aeon);
    expect(titles(childrenOf(state(), node('Reading').guid))[0]).toBe('Aeon');
  });

  it('applies tags, the default folder and the view mode, and keeps the snapshot current', () => {
    state().applyChange({
      tags: [{ name: 'only', count: 1 }],
      defaultFolderGuid: menu,
      viewMode: 'list',
    });
    expect(state().tags).toEqual([{ name: 'only', count: 1 }]);
    expect(state().snapshot).toMatchObject({
      defaultFolderGuid: menu,
      viewMode: 'list',
      tags: [{ name: 'only', count: 1 }],
    });
    expect(state().nodes.size).toBe(SAMPLE_SNAPSHOT.nodes.length);
  });
});

describe('bookmarks mirror: selectors', () => {
  beforeEach(() => state().apply(SAMPLE_SNAPSHOT));

  it('returns the same array while nothing in it changed', () => {
    const first = childrenOf(state(), toolbar);
    expect(childrenOf(state(), toolbar)).toBe(first);
    // An edit elsewhere leaves the folder's list alone; an edit inside it makes a new one.
    state().applyChange({ upserts: [{ ...node('Aeon'), title: 'Aeon magazine' }] });
    expect(childrenOf(state(), toolbar)).toBe(first);
    state().applyChange({ upserts: [{ ...node('Hacker News'), title: 'HN' }] });
    expect(childrenOf(state(), toolbar)).not.toBe(first);
    expect(childrenOf(state(), 'unknown_guid')).toBe(childrenOf(state(), 'another_guid'));
  });

  it('gives the path from the top root down to the node, without the invisible root', () => {
    expect(titles(pathOf(state(), node('Refero').guid))).toEqual([
      'Bookmarks Toolbar',
      'Bento',
      'Design',
      'Refero',
    ]);
    expect(pathOf(state(), SAMPLE_SNAPSHOT.roots.root)).toEqual([]);
    expect(pathOf(state(), 'unknown_guid')).toEqual([]);
    expect(pathOf(state(), toolbar)).toBe(pathOf(state(), toolbar));
  });

  it('finds every bookmark of a page by its canonical URL', () => {
    const twin = { ...node('Aeon'), guid: 'twintwintwin', parentGuid: menu, index: 3 };
    state().applyChange({ upserts: [twin] });
    expect(bookmarksForUrl(state(), 'https://AEON.co/').map((entry) => entry.guid)).toEqual([
      node('Aeon').guid,
      twin.guid,
    ]);
    expect(bookmarksForUrl(state(), 'not a url')).toEqual([]);
    expect(bookmarksForUrl(state(), null)).toEqual([]);
    expect(urlKey('https://EXAMPLE.com')).toBe('https://example.com/');
    expect(urlKey('https://example.com/a#x')).not.toBe(urlKey('https://example.com/a'));
    expect(urlKey('')).toBeNull();
  });

  it('lists the tabs whose page is bookmarked, for one window when asked', () => {
    const tabs = [
      { id: 9, windowId: 1, url: 'https://aeon.co/' },
      { id: 3, windowId: 1, url: 'https://news.ycombinator.com/' },
      { id: 4, windowId: 2, url: 'https://aeon.co/' },
      { id: 5, windowId: 1, url: 'https://unsaved.example/' },
      { id: 6, windowId: 1 },
    ];
    expect(bookmarkedTabIds(state(), tabs)).toEqual([3, 4, 9]);
    expect(bookmarkedTabIds(state(), tabs, 1)).toEqual([3, 9]);
  });

  it('makes a 12-character base64url GUID', () => {
    expect(newPlacesGuid()).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(newPlacesGuid()).not.toBe(newPlacesGuid());
  });
});

describe('bookmarks mirror: visits, sort, undo and created requests', () => {
  it('keeps visits by URL, drops a URL that lost them, and carries the rest of a delta', () => {
    state().apply({ ...SAMPLE_SNAPSHOT, visits: [] });
    state().applyChange({
      visits: [
        { url: 'https://aeon.co/', visitCount: 2, lastVisitDate: 5 },
        { url: 'https://lobste.rs/', visitCount: 1, lastVisitDate: null },
      ],
      sort: { key: 'visitCount', direction: 'descending' },
      showMobileRoot: true,
      undo: { canUndo: true, canRedo: false },
    });
    state().applyChange({
      visits: [{ url: 'https://lobste.rs/', visitCount: 0, lastVisitDate: null }],
    });

    expect([...state().visits.keys()]).toEqual(['https://aeon.co/']);
    expect(state().snapshot).toMatchObject({
      visits: [{ url: 'https://aeon.co/', visitCount: 2, lastVisitDate: 5 }],
      sort: { key: 'visitCount', direction: 'descending' },
      showMobileRoot: true,
      undo: { canUndo: true, canRedo: false },
    });
  });

  it('answers a request with its GUIDs only once they are all in the mirror, across a snapshot', () => {
    state().apply(SAMPLE_SNAPSHOT);
    const aeon = node('Aeon').guid;
    state().applyChange({
      created: [{ requestId: 'request00001', guids: [aeon, null, 'notYetThere_'] }],
    });
    expect(createdGuids(state(), 'request00001')).toBeNull();

    state().apply({
      ...SAMPLE_SNAPSHOT,
      nodes: [...SAMPLE_SNAPSHOT.nodes, { ...node('Aeon'), guid: 'notYetThere_', index: 9 }],
    });
    expect(createdGuids(state(), 'request00001')).toEqual([aeon, 'notYetThere_']);
    expect(createdGuids(state(), 'unknown00001')).toBeNull();
  });
});

describe('bookmarks mirror: clipboard and files', () => {
  it('offers Paste into a folder while the clipboard has something, never into a cut folder', () => {
    state().apply(SAMPLE_SNAPSHOT);
    const folder = childrenOf(state(), toolbar).find((entry) => entry.type === 'folder')!;
    const inside = childrenOf(state(), folder.guid)[0]!;
    const can = (guid: string) => canPasteInto(state(), state().snapshot, guid);
    expect(can(toolbar)).toBe(false);

    state().applyChange({ clipboard: { canPaste: true, cut: [] } });
    expect(state().snapshot?.clipboard.canPaste).toBe(true);
    expect(can(toolbar)).toBe(true);
    expect(can(SAMPLE_SNAPSHOT.roots.root)).toBe(false);
    expect(can(node('Hacker News').guid)).toBe(false);

    state().applyChange({ clipboard: { canPaste: true, cut: [folder.guid] } });
    expect(can(folder.guid)).toBe(false);
    if (inside.type === 'folder') expect(can(inside.guid)).toBe(false);
    expect(can(menu)).toBe(true);
  });

  it('keeps the latest paste error and file result for the view to match by request id', () => {
    state().apply(SAMPLE_SNAPSHOT);
    state().applyChange({
      created: [
        { requestId: 'pasteRequest', guids: [], invalid: ['not a url'] },
        { requestId: 'otherRequest', guids: [] },
      ],
    });
    expect(state().pasteInvalid).toEqual({ requestId: 'pasteRequest', invalid: ['not a url'] });
    state().applyFileResult({ requestId: 'fileRequest1', operation: 'backup', outcome: 'done' });
    expect(state().fileResult).toEqual({
      requestId: 'fileRequest1',
      operation: 'backup',
      outcome: 'done',
    });
  });
});

describe('bookmarks mirror: reset', () => {
  it('returns to the state before the first snapshot, and ignores a delta after it', () => {
    state().apply(SAMPLE_SNAPSHOT);
    state().applyFavicons([{ url: 'https://aeon.co/', dataUrl: null }]);
    state().applyNotice({ action: 'bookmarks/update', failed: true, message: 'no' });

    state().reset();
    state().applyChange({ viewMode: 'list' });

    expect(state()).toMatchObject({
      snapshot: null,
      tags: [],
      notice: null,
      fileResult: null,
      openPrepared: null,
      pasteInvalid: null,
    });
    expect([state().nodes.size, state().byUrl.size, state().favicons.size]).toEqual([0, 0, 0]);
  });

  it('forgets which favicons the document asked for, even with nothing mirrored yet', () => {
    requestedFavicons.add('https://aeon.co/');
    state().reset();
    expect(requestedFavicons.size).toBe(0);

    state().apply(SAMPLE_SNAPSHOT);
    requestedFavicons.add('https://aeon.co/');
    state().reset();
    expect(requestedFavicons.size).toBe(0);
  });

  it('leaves an empty mirror as it is', () => {
    state().reset();
    const before = state();
    state().reset();
    expect(state()).toBe(before);
  });
});
