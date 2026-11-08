// Stand-ins for the browser objects PlacesBookmarksStore uses, for its tests: a bookmarks API
// whose events a test fires, a bentoPlaces experiment that records its calls, storage and tabs.
// Also Places' keyword cache, for the experiment's tests.
import { vi } from 'vitest';
import type { BookmarkFavicon, PlacesNode, PlacesTag } from '@shared/protocol';
import type { PlacesChangeEvent, PlacesUrlMeta } from './global';
import { PLACES_ROOTS } from './PlacesMirror';

export const DESIGN = 'folderDesign';
export const ALPHA = 'bookmarkAlph';
export const BETA = 'bookmarkBeta';
export const SEPARATOR = 'separator001';
export const GAMMA = 'bookmarkGamm';
export const SAVED_PANELS = 'savedPanels_';

const T0 = 1_700_000_000_000;

/** A node with defaults; folders and separators get no URL. */
export function node(
  guid: string,
  parentGuid: string | null,
  index: number,
  fields: Partial<PlacesNode> = {},
): PlacesNode {
  const type = fields.type ?? 'bookmark';
  return {
    guid,
    parentGuid,
    index,
    type,
    title: type === 'separator' ? '' : guid,
    ...(type === 'bookmark' ? { url: `https://${guid.toLowerCase()}.test/` } : {}),
    dateAdded: T0,
    lastModified: T0,
    ...fields,
  };
}

/**
 * root
 *   toolbar: Design (Alpha [ui], Beta), a separator, Gamma [ui, ref] with keyword "g"
 *   menu, unfiled, mobile: empty
 */
export function sampleTree(): PlacesNode[] {
  const { root, toolbar, menu, unfiled, mobile } = PLACES_ROOTS;
  return [
    node(root, null, 0, { type: 'folder', title: '' }),
    node(toolbar, root, 0, { type: 'folder', title: 'Bookmarks Toolbar' }),
    node(DESIGN, toolbar, 0, { type: 'folder', title: 'Design' }),
    node(ALPHA, DESIGN, 0, { title: 'Alpha', url: 'https://alpha.test/', tags: ['ui'] }),
    node(BETA, DESIGN, 1, { title: 'Beta', url: 'https://beta.test/' }),
    node(SEPARATOR, toolbar, 1, { type: 'separator' }),
    node(GAMMA, toolbar, 2, {
      title: 'Gamma',
      url: 'https://gamma.test/',
      tags: ['ui', 'ref'],
      keyword: 'g',
    }),
    node(menu, root, 1, { type: 'folder', title: 'Bookmarks Menu' }),
    node(unfiled, root, 2, { type: 'folder', title: 'Other Bookmarks' }),
    node(mobile, root, 3, { type: 'folder', title: 'Mobile Bookmarks' }),
  ];
}

export const SAMPLE_TAGS: PlacesTag[] = [
  { name: 'ref', count: 1 },
  { name: 'ui', count: 2 },
];

/** An event the test fires into the listeners the store registered. */
function fakeEvent<A extends unknown[]>() {
  const listeners = new Set<(...args: A) => void>();
  return {
    addListener: (listener: (...args: A) => void) => void listeners.add(listener),
    removeListener: (listener: (...args: A) => void) => void listeners.delete(listener),
    fire: (...args: A) => {
      for (const listener of [...listeners]) listener(...args);
    },
    get listenerCount() {
      return listeners.size;
    },
  };
}

export interface FakeTab {
  id: number;
  url?: string;
  title?: string;
  incognito?: boolean;
}

/** Installs `browser` with the bookmarks, bentoPlaces, storage and tabs the store touches. */
export function installFakePlaces(initial = { nodes: sampleTree(), tags: SAMPLE_TAGS }) {
  const state = {
    nodes: initial.nodes,
    tags: initial.tags,
    defaultFolder: PLACES_ROOTS.toolbar as string,
    stored: {} as Record<string, unknown>,
    tabs: new Map<number, FakeTab>(),
  };
  const bookmarkEvents = {
    onCreated: fakeEvent<[string, browser.bookmarks.BookmarkTreeNode]>(),
    onRemoved: fakeEvent<[string, browser.bookmarks._OnRemovedRemoveInfo]>(),
    onMoved: fakeEvent<[string, browser.bookmarks._OnMovedMoveInfo]>(),
    onChanged: fakeEvent<[string, browser.bookmarks._OnChangedChangeInfo]>(),
  };
  const placesChanged = fakeEvent<[PlacesChangeEvent]>();
  const bentoPlaces = {
    getTree: vi.fn(async () => ({
      nodes: structuredClone(state.nodes),
      defaultFolderGuid: state.defaultFolder,
    })),
    fetchTags: vi.fn(async () => structuredClone(state.tags)),
    insert: vi.fn<(info: unknown) => Promise<string>>(async () => 'inserted____'),
    insertTree: vi.fn<(nodes: unknown) => Promise<void>>(async () => undefined),
    remove: vi.fn<(guids: string[]) => Promise<void>>(async () => undefined),
    moveToFolder: vi.fn<(guids: string[], parentGuid: string, index: number) => Promise<void>>(
      async () => undefined,
    ),
    reorder: vi.fn<(parentGuid: string, guids: string[]) => Promise<void>>(async () => undefined),
    setTags: vi.fn<(url: string, tags: string[]) => Promise<void>>(async () => undefined),
    setKeyword: vi.fn<
      (url: string, keyword: string | null, previous: string | null) => Promise<void>
    >(async () => undefined),
    fetchUrlMeta: vi.fn<(url: string) => Promise<PlacesUrlMeta>>(async () => ({
      tags: [],
      keyword: null,
    })),
    getDefaultFolder: vi.fn(async () => state.defaultFolder),
    setDefaultFolder: vi.fn(async (guid: string) => {
      state.defaultFolder = guid;
    }),
    getFavicons: vi.fn<(urls: string[], width: number) => Promise<BookmarkFavicon[]>>(
      async (urls) => urls.map((url) => ({ url, dataUrl: `data:image/png;base64,${url}` })),
    ),
    onChanged: placesChanged,
  };
  const update = vi.fn<(id: string, changes: unknown) => Promise<object>>(async () => ({}));
  vi.stubGlobal('browser', {
    bookmarks: { ...bookmarkEvents, update },
    bentoPlaces,
    storage: {
      local: {
        get: vi.fn(async (key: string) =>
          key in state.stored ? { [key]: state.stored[key] } : {},
        ),
        set: vi.fn(
          async (items: Record<string, unknown>) => void Object.assign(state.stored, items),
        ),
      },
    },
    tabs: {
      get: vi.fn(async (id: number) => {
        const tab = state.tabs.get(id);
        if (!tab) throw new Error('no such tab');
        return tab;
      }),
    },
  });

  /** A BookmarkTreeNode as Firefox's onCreated reports a new bookmark. */
  const created = (
    guid: string,
    parentId: string,
    index: number,
    fields: Partial<browser.bookmarks.BookmarkTreeNode> = {},
  ) =>
    bookmarkEvents.onCreated.fire(guid, {
      id: guid,
      parentId,
      index,
      type: 'bookmark',
      title: guid,
      url: `https://${guid.toLowerCase()}.test/`,
      dateAdded: T0 + 1,
      ...fields,
    });

  return {
    state,
    bookmarks: { ...bookmarkEvents, update },
    bentoPlaces,
    placesChanged,
    created,
    removed: (guid: string, parentId: string, index: number) =>
      bookmarkEvents.onRemoved.fire(guid, {
        parentId,
        index,
        node: { id: guid, title: '' },
      }),
    moved: (guid: string, parentId: string, index: number, oldParentId: string, oldIndex: number) =>
      bookmarkEvents.onMoved.fire(guid, { parentId, index, oldParentId, oldIndex }),
  };
}

interface KeywordEntry {
  keyword: string;
  url: string;
  postData: string | null;
}

/**
 * `PlacesUtils.keywords` over an in-memory cache that behaves like Firefox's: a Map in insertion
 * order, so `fetch({ url })` lists a URL's keywords oldest first. `insert` of a new keyword drops
 * the URL's keywords with the same POST data and goes last; one that exists keeps its place.
 */
export function fakeKeywords() {
  const cache = new Map<string, KeywordEntry>();
  return {
    fetch: vi.fn<(entry: unknown, onResult?: (entry: unknown) => void) => Promise<unknown>>(
      async (query, onResult) => {
        const { keyword, url } = query as { keyword?: string; url?: string };
        const found = [...cache.values()].filter(
          (entry) =>
            (keyword === undefined || entry.keyword === keyword) &&
            (url === undefined || entry.url === url),
        );
        for (const entry of found) onResult?.({ ...entry });
        return found[0] ? { ...found[0] } : null;
      },
    ),
    insert: vi.fn<(entry: unknown) => Promise<void>>(async (entry) => {
      const { keyword, url, postData } = entry as {
        keyword: string;
        url: string;
        postData?: string;
      };
      const data = postData || null;
      if (!cache.has(keyword)) {
        for (const old of cache.values()) {
          if (old.url === url && old.postData === data) cache.delete(old.keyword);
        }
      }
      cache.set(keyword, { keyword, url, postData: data });
    }),
    remove: vi.fn<(keyword: string) => Promise<void>>(async (keyword) => {
      cache.delete(keyword);
    }),
    /** What the cache holds, in its order. */
    entries: (): KeywordEntry[] => [...cache.values()].map((entry) => ({ ...entry })),
  };
}
