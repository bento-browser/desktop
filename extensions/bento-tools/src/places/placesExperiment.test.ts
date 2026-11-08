import { describe, expect, it, vi } from 'vitest';
import type { PlacesNode } from '@shared/protocol';
import apiSource from '../../experiments/bento-places/api.js?raw';
import { fakeKeywords } from './placesTestKit';

// Runs the experiment's real api.js against stand-ins for the Places objects it uses, to check
// what it reads, writes and reports. The real Places is only reachable in a Bento build.

const PLACE = 'text/x-moz-place';
const CONTAINER = 'text/x-moz-place-container';
const SEPARATOR = 'text/x-moz-place-separator';
const US = 1_700_000_000_000_000; // microseconds, as Places stores them
const MS = 1_700_000_000_000;

const ROOTS = {
  rootGuid: 'root________',
  toolbarGuid: 'toolbar_____',
  menuGuid: 'menu________',
  unfiledGuid: 'unfiled_____',
  mobileGuid: 'mobile______',
  tagsGuid: 'tags________',
};
const GUID_A = 'aaaaaaaaaaaa';
const GUID_B = 'bbbbbbbbbbbb';
const GUID_C = 'cccccccccccc';

type Listener = (events: Record<string, unknown>[]) => void;

/** Lets the payloads the experiment queued go out. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup({ tree = {} as Record<string, unknown> } = {}) {
  const prefs = new Map<string, string>();
  const bookmarks = {
    ...ROOTS,
    TYPE_BOOKMARK: 1,
    TYPE_FOLDER: 2,
    TYPE_SEPARATOR: 3,
    userContentRoots: [ROOTS.toolbarGuid, ROOTS.menuGuid, ROOTS.unfiledGuid, ROOTS.mobileGuid],
    getLocalizedTitle: vi.fn(({ guid }: { guid: string }) => `Localized ${guid}`),
    fetch: vi.fn<(info: { guid: string }) => Promise<unknown>>(async () => null),
    fetchTags: vi.fn(async () => [{ name: 'a', count: 2, extra: true }]),
    insert: vi.fn(async (params: { guid?: string }) => ({ guid: params.guid ?? 'generated___' })),
    update: vi.fn(async () => ({})),
    remove: vi.fn(async () => undefined),
    moveToFolder: vi.fn(async () => []),
    reorder: vi.fn(async () => undefined),
  };
  const tagging = {
    getTagsForURI: vi.fn((): string[] => []),
    tagURI: vi.fn(),
    untagURI: vi.fn(),
  };
  const keywords = fakeKeywords();
  const favicons = { getFaviconForPage: vi.fn(async (): Promise<unknown> => null) };
  const addedListeners: { types: string[]; listener: Listener }[] = [];
  const removedListeners: Listener[] = [];
  const observers: { observer: { observe(s: unknown, t: string): void }; topic: string }[] = [];
  const removedObservers: string[] = [];
  const places = {
    TYPE_X_MOZ_PLACE: PLACE,
    TYPE_X_MOZ_PLACE_CONTAINER: CONTAINER,
    TYPE_X_MOZ_PLACE_SEPARATOR: SEPARATOR,
    isValidGuid: (guid: string) => /^[A-Za-z0-9_-]{12}$/.test(guid),
    promiseBookmarksTree: vi.fn(async () => tree),
    bookmarks,
    tagging,
    keywords,
    favicons,
    observers: {
      addListener: (types: string[], listener: Listener) =>
        addedListeners.push({ types, listener }),
      removeListener: (_types: string[], listener: Listener) => removedListeners.push(listener),
    },
  };
  class FakeExtensionError extends Error {}
  const scope: Record<string, unknown> = {};
  const globals = {
    globalThis: scope,
    ChromeUtils: {
      importESModule: () => ({ ExtensionError: FakeExtensionError }),
      defineESModuleGetters: (target: Record<string, unknown>) => {
        target.PlacesUtils = places;
      },
    },
    ExtensionAPI: class {},
    ExtensionCommon: {
      EventManager: class {
        constructor(readonly options: unknown) {}
        api() {
          return this.options;
        }
      },
    },
    Services: {
      io: {
        newURI(url: string) {
          return { spec: new URL(url).href };
        },
      },
      prefs: {
        getStringPref: (name: string, fallback: string) => prefs.get(name) ?? fallback,
        setStringPref: (name: string, value: string) => prefs.set(name, value),
      },
      obs: {
        addObserver: (observer: { observe(s: unknown, t: string): void }, topic: string) =>
          observers.push({ observer, topic }),
        removeObserver: (_observer: unknown, topic: string) => removedObservers.push(topic),
      },
    },
  };
  new Function(...Object.keys(globals), apiSource)(...Object.values(globals));
  const Api = scope.bentoPlaces as new () => {
    getAPI(context: unknown): { bentoPlaces: Record<string, (...args: never[]) => Promise<never>> };
  };
  const api = new Api().getAPI({}).bentoPlaces as unknown as {
    getTree(): Promise<{ nodes: PlacesNode[]; defaultFolderGuid: string }>;
    fetchTags(): Promise<unknown>;
    insert(info: unknown): Promise<string>;
    insertTree(nodes: unknown): Promise<void>;
    remove(guids: unknown): Promise<void>;
    moveToFolder(guids: unknown, parentGuid: string, index: number): Promise<void>;
    setTags(url: string, tags: string[]): Promise<void>;
    setKeyword(url: string, keyword: string | null, previous?: string | null): Promise<void>;
    fetchUrlMeta(url: string): Promise<unknown>;
    getDefaultFolder(): Promise<string>;
    setDefaultFolder(guid: string): Promise<void>;
    getFavicons(urls: unknown, width: number): Promise<unknown>;
    onChanged: { register(fire: { async(payload: unknown): Promise<void> }): () => void };
  };
  const fired: unknown[] = [];
  const fire = { async: async (payload: unknown) => void fired.push(payload) };
  return {
    api,
    prefs,
    bookmarks,
    tagging,
    keywords,
    favicons,
    addedListeners,
    removedListeners,
    observers,
    removedObservers,
    fired,
    fire,
  };
}

const node = (fields: Partial<PlacesNode> & Pick<PlacesNode, 'guid' | 'type'>): PlacesNode => ({
  parentGuid: ROOTS.toolbarGuid,
  index: 0,
  title: '',
  dateAdded: MS,
  lastModified: MS + 1000,
  ...fields,
});

describe('bentoPlaces.getTree', () => {
  it('flattens the Places tree into PlacesNodes in milliseconds', async () => {
    const tree = {
      guid: ROOTS.rootGuid,
      title: 'root',
      index: 0,
      type: CONTAINER,
      dateAdded: US,
      lastModified: US,
      children: [
        {
          guid: ROOTS.toolbarGuid,
          title: 'toolbar',
          index: 0,
          type: CONTAINER,
          dateAdded: US,
          lastModified: US + 5_000,
          children: [
            {
              guid: GUID_A,
              title: 'Example',
              index: 0,
              type: PLACE,
              uri: 'https://example.com/',
              tags: 'work, reading,',
              keyword: 'ex',
              iconUri: 'https://example.com/favicon.ico',
              dateAdded: US + 1_999,
              lastModified: US + 3_999,
            },
            { guid: GUID_B, index: 1, type: SEPARATOR, dateAdded: US, lastModified: US },
            {
              guid: GUID_C,
              index: 2,
              type: PLACE,
              title: '',
              uri: 'about:blank',
              dateAdded: US,
              lastModified: US,
            },
          ],
        },
        {
          guid: ROOTS.menuGuid,
          title: 'menu',
          index: 1,
          type: CONTAINER,
          dateAdded: US,
          lastModified: US,
        },
      ],
    };
    const { api } = setup({ tree });

    const { nodes, defaultFolderGuid } = await api.getTree();

    expect(defaultFolderGuid).toBe(ROOTS.toolbarGuid);
    expect(nodes.map((entry) => entry.guid)).toEqual([
      ROOTS.rootGuid,
      ROOTS.toolbarGuid,
      GUID_A,
      GUID_B,
      GUID_C,
      ROOTS.menuGuid,
    ]);
    const byGuid = new Map(nodes.map((entry) => [entry.guid, entry]));
    expect(byGuid.get(ROOTS.rootGuid)).toMatchObject({ parentGuid: null, type: 'folder' });
    // Root folders carry the title the UI shows, not the database's "toolbar".
    expect(byGuid.get(ROOTS.toolbarGuid)).toMatchObject({
      parentGuid: ROOTS.rootGuid,
      title: `Localized ${ROOTS.toolbarGuid}`,
      lastModified: MS + 5,
    });
    expect(byGuid.get(GUID_A)).toEqual({
      guid: GUID_A,
      parentGuid: ROOTS.toolbarGuid,
      index: 0,
      type: 'bookmark',
      title: 'Example',
      url: 'https://example.com/',
      tags: ['work', 'reading'],
      keyword: 'ex',
      dateAdded: MS + 1,
      lastModified: MS + 3,
    });
    expect(byGuid.get(GUID_B)).toMatchObject({ type: 'separator', title: '' });
    expect(byGuid.get(GUID_C)).not.toHaveProperty('tags');
    expect(byGuid.get(GUID_C)).not.toHaveProperty('keyword');
  });
});

describe('the default save folder', () => {
  it('reads browser.bookmarks.defaultLocation as PlacesUIUtils.defaultParentGuid does', async () => {
    const { api, prefs, bookmarks } = setup();
    expect(await api.getDefaultFolder()).toBe(ROOTS.toolbarGuid);
    prefs.set('browser.bookmarks.defaultLocation', 'menu');
    expect(await api.getDefaultFolder()).toBe(ROOTS.menuGuid);
    prefs.set('browser.bookmarks.defaultLocation', 'mobile');
    // Only toolbar, menu and unfiled are names; anything else is a GUID that has to exist.
    expect(await api.getDefaultFolder()).toBe(ROOTS.toolbarGuid);
    prefs.set('browser.bookmarks.defaultLocation', GUID_A);
    bookmarks.fetch.mockResolvedValueOnce({ guid: GUID_A });
    expect(await api.getDefaultFolder()).toBe(GUID_A);
    expect(await api.getDefaultFolder()).toBe(ROOTS.toolbarGuid); // fetch finds nothing
    bookmarks.fetch.mockRejectedValueOnce(new Error('invalid guid'));
    expect(await api.getDefaultFolder()).toBe(ROOTS.toolbarGuid);
  });

  it('stores a folder GUID the way the star panel does, never the mobile root', async () => {
    const { api, prefs, bookmarks } = setup();
    bookmarks.fetch.mockResolvedValue({ guid: GUID_A, type: 2 });
    await api.setDefaultFolder(GUID_A);
    expect(prefs.get('browser.bookmarks.defaultLocation')).toBe(GUID_A);
    await expect(api.setDefaultFolder(ROOTS.mobileGuid)).rejects.toThrow();
    await expect(api.setDefaultFolder(ROOTS.rootGuid)).rejects.toThrow();
    bookmarks.fetch.mockResolvedValue({ guid: GUID_B, type: 1 });
    await expect(api.setDefaultFolder(GUID_B)).rejects.toThrow('existing folder');
    await expect(api.setDefaultFolder('short')).rejects.toThrow('GUID');
    expect(prefs.get('browser.bookmarks.defaultLocation')).toBe(GUID_A);
  });
});

describe('tags and keywords', () => {
  it('diffs against the tags the URL has: untags what is gone, tags what is new or recased', async () => {
    const { api, tagging } = setup();
    tagging.getTagsForURI.mockReturnValue(['design', 'Docs']);
    await api.setTags('https://example.com/', ['docs', 'new', 'NEW', ' padded ']);
    expect(tagging.untagURI).toHaveBeenCalledWith({ spec: 'https://example.com/' }, ['design']);
    expect(tagging.tagURI).toHaveBeenCalledWith({ spec: 'https://example.com/' }, [
      'docs',
      'new',
      'padded',
    ]);

    tagging.untagURI.mockClear();
    tagging.tagURI.mockClear();
    await api.setTags('https://example.com/', ['design', 'Docs']);
    expect(tagging.untagURI).not.toHaveBeenCalled();
    expect(tagging.tagURI).not.toHaveBeenCalled();
    await expect(api.setTags('https://example.com/', ['a,b'])).rejects.toThrow('comma');
    await expect(api.setTags('not a url', [])).rejects.toThrow('URL');
  });

  it('gives a URL exactly one plain keyword, and leaves keywords with POST data alone', async () => {
    const { api, keywords } = setup();
    keywords.fetch.mockImplementation(async (_entry, onResult) => {
      for (const entry of [
        { keyword: 'old', postData: null },
        { keyword: 'search', postData: 'q=%s' },
      ]) {
        onResult?.(entry);
      }
      return null;
    });
    await api.setKeyword('https://example.com/', ' Ex ');
    expect(keywords.remove).toHaveBeenCalledWith('old');
    expect(keywords.remove).not.toHaveBeenCalledWith('search');
    expect(keywords.insert).toHaveBeenCalledWith({ keyword: 'ex', url: 'https://example.com/' });

    keywords.remove.mockClear();
    keywords.insert.mockClear();
    await api.setKeyword('https://example.com/', null);
    expect(keywords.remove).toHaveBeenCalledWith('old');
    expect(keywords.insert).not.toHaveBeenCalled();
  });
});

describe('writes', () => {
  it('inserts a bookmark with its tags and keyword, and a folder or separator without a URL', async () => {
    const { api, bookmarks, tagging, keywords } = setup();
    const guid = await api.insert({
      guid: GUID_A,
      parentGuid: ROOTS.toolbarGuid,
      index: 2,
      type: 'bookmark',
      title: 'Example',
      url: 'https://example.com',
      tags: ['x'],
      keyword: 'Ex',
    });
    expect(guid).toBe(GUID_A);
    expect(bookmarks.insert).toHaveBeenCalledWith({
      guid: GUID_A,
      parentGuid: ROOTS.toolbarGuid,
      index: 2,
      type: 1,
      title: 'Example',
      url: 'https://example.com/',
    });
    expect(tagging.tagURI).toHaveBeenCalledWith({ spec: 'https://example.com/' }, ['x']);
    expect(keywords.insert).toHaveBeenCalledWith({ keyword: 'ex', url: 'https://example.com/' });

    bookmarks.insert.mockClear();
    await api.insert({
      parentGuid: GUID_A,
      type: 'separator',
      title: 'ignored',
      url: null,
      tags: null,
    });
    expect(bookmarks.insert).toHaveBeenCalledWith({ parentGuid: GUID_A, type: 3 });
    await expect(api.insert({ parentGuid: GUID_A, type: 'folder', tags: ['x'] })).rejects.toThrow();
    await expect(api.insert({ parentGuid: GUID_A, type: 'bookmark' })).rejects.toThrow('url');
    await expect(api.insert({ parentGuid: 'bad', type: 'folder' })).rejects.toThrow('GUID');
  });

  it('removes, moves and checks its arguments', async () => {
    const { api, bookmarks } = setup();
    await api.remove([GUID_A, GUID_B]);
    expect(bookmarks.remove).toHaveBeenCalledWith([{ guid: GUID_A }, { guid: GUID_B }]);
    await api.moveToFolder([GUID_A], GUID_B, -1);
    expect(bookmarks.moveToFolder).toHaveBeenCalledWith([GUID_A], GUID_B, -1);
    await expect(api.remove(['bad'])).rejects.toThrow('GUID');
    await expect(api.remove(Array.from({ length: 501 }, () => GUID_A))).rejects.toThrow(
      'at most 500',
    );
    await expect(api.moveToFolder([GUID_A], GUID_B, -2)).rejects.toThrow('index');
  });

  it('restores a subtree parents first, siblings in index order, with tags once per URL', async () => {
    const { api, bookmarks, tagging, keywords } = setup();
    const folder = node({
      guid: GUID_A,
      type: 'folder',
      title: 'Reading',
      index: 3,
      lastModified: MS + 9_000,
    });
    const second = node({
      guid: GUID_C,
      parentGuid: GUID_A,
      type: 'bookmark',
      title: 'Two',
      index: 1,
      url: 'https://two.example/',
      tags: ['t'],
      keyword: 'two',
    });
    const first = node({
      guid: 'dddddddddddd',
      parentGuid: GUID_A,
      type: 'bookmark',
      title: 'One',
      index: 0,
      url: 'https://one.example/',
      tags: ['t', 'u'],
    });
    const twin = node({
      guid: 'eeeeeeeeeeee',
      parentGuid: ROOTS.menuGuid,
      type: 'bookmark',
      title: 'One again',
      index: 0,
      url: 'https://one.example/',
      tags: ['t', 'u'],
    });

    // Children before their folder, and the top-level nodes in the wrong order.
    await api.insertTree([second, first, twin, folder]);

    const order = bookmarks.insert.mock.calls.map(([params]) => (params as { guid: string }).guid);
    expect(order).toEqual([twin.guid, folder.guid, first.guid, second.guid]);
    expect(bookmarks.insert.mock.calls[1]![0]).toEqual({
      guid: GUID_A,
      parentGuid: ROOTS.toolbarGuid,
      index: 3,
      type: 2,
      title: 'Reading',
      dateAdded: new Date(MS),
      lastModified: new Date(MS + 9_000),
    });
    expect(bookmarks.insert.mock.calls[2]![0]).toMatchObject({
      guid: first.guid,
      parentGuid: GUID_A,
      index: 0,
      url: 'https://one.example/',
    });
    // A URL is tagged once however many bookmarks have it; a keyword goes in once.
    expect(tagging.tagURI).toHaveBeenCalledTimes(2);
    expect(tagging.tagURI).toHaveBeenCalledWith({ spec: 'https://one.example/' }, ['t', 'u']);
    expect(tagging.tagURI).toHaveBeenCalledWith({ spec: 'https://two.example/' }, ['t']);
    expect(keywords.insert).toHaveBeenCalledWith({ keyword: 'two', url: 'https://two.example/' });
    // Adding children moves their folder's time; it is put back.
    expect(bookmarks.update).toHaveBeenCalledWith({
      guid: GUID_A,
      lastModified: new Date(MS + 9_000),
    });
    expect(bookmarks.update).toHaveBeenCalledTimes(1);
  });

  it('refuses a restore it cannot order or that repeats a GUID, before writing anything', async () => {
    const { api, bookmarks } = setup();
    const a = node({ guid: GUID_A, parentGuid: GUID_B, type: 'folder' });
    const b = node({ guid: GUID_B, parentGuid: GUID_A, type: 'folder' });
    await expect(api.insertTree([a, b])).rejects.toThrow('cycle');
    await expect(api.insertTree([a, { ...a }])).rejects.toThrow('twice');
    await expect(api.insertTree([node({ guid: GUID_A, type: 'bookmark' })])).rejects.toThrow('url');
    await expect(
      api.insertTree([node({ guid: GUID_A, type: 'folder', url: 'https://x.example/' })]),
    ).rejects.toThrow();
    expect(bookmarks.insert).not.toHaveBeenCalled();
  });
});

describe('bentoPlaces.onChanged', () => {
  it('watches Places from the first listener to the last', () => {
    const { api, addedListeners, removedListeners, observers, removedObservers, fire } = setup();
    const stopFirst = api.onChanged.register(fire);
    // Each listener gets a fire of its own from the EventManager.
    const stopSecond = api.onChanged.register({ ...fire });

    expect(addedListeners).toHaveLength(1);
    expect(addedListeners[0]!.types).toEqual([
      'bookmark-added',
      'bookmark-guid-changed',
      'bookmark-tags-changed',
      'bookmark-keyword-changed',
      'favicon-changed',
      'bookmark-time-changed',
    ]);
    expect(observers.map(({ topic }) => topic)).toEqual([
      'bookmarks-restore-begin',
      'bookmarks-restore-success',
      'bookmarks-restore-failed',
    ]);

    stopFirst();
    expect(removedListeners).toHaveLength(0);
    stopSecond();
    expect(removedListeners).toEqual([addedListeners[0]!.listener]);
    expect(removedObservers).toHaveLength(3);
    // A new listener starts the watch again.
    api.onChanged.register(fire);
    expect(addedListeners).toHaveLength(2);
  });

  it('reports tags, keywords, favicons, times and restores, and skips the tag bookmarks', async () => {
    const { api, addedListeners, observers, fired, fire } = setup();
    api.onChanged.register(fire);
    addedListeners[0]!.listener([
      {
        type: 'bookmark-tags-changed',
        guid: GUID_A,
        url: 'https://a/',
        tags: ['x', 'y'],
        lastModified: MS,
        isTagging: false,
      },
      {
        type: 'bookmark-tags-changed',
        guid: GUID_B,
        url: 'https://a/',
        tags: ['x'],
        lastModified: MS,
        isTagging: true,
      },
      {
        type: 'bookmark-keyword-changed',
        guid: GUID_A,
        url: 'https://a/',
        keyword: '',
        isTagging: false,
      },
      {
        type: 'favicon-changed',
        url: 'https://a/',
        pageGuid: 'zzzzzzzzzzzz',
        faviconUrl: 'https://a/i.ico',
      },
      {
        type: 'bookmark-time-changed',
        guid: GUID_A,
        dateAdded: MS,
        lastModified: MS + 1,
        isTagging: false,
      },
      { type: 'bookmark-moved', guid: GUID_A },
    ]);
    observers[0]!.observer.observe(null, 'bookmarks-restore-begin');
    observers[2]!.observer.observe(null, 'bookmarks-restore-failed');
    observers[0]!.observer.observe(null, 'not-a-restore-topic');
    await settle();

    expect(fired).toEqual([
      { kind: 'tags', guid: GUID_A, url: 'https://a/', tags: ['x', 'y'], lastModified: MS },
      { kind: 'keyword', guid: GUID_A, url: 'https://a/', keyword: '' },
      { kind: 'favicon', url: 'https://a/' },
      { kind: 'time', guid: GUID_A, dateAdded: MS, lastModified: MS + 1 },
      { kind: 'restore', phase: 'begin' },
      { kind: 'restore', phase: 'failed' },
    ]);
  });
});

describe('keyword POST data', () => {
  it('reads it with the tree and puts it back on restore, defining none where there is none', async () => {
    const bookmark = (guid: string, index: number, fields: Record<string, unknown>) => ({
      guid,
      index,
      type: PLACE,
      title: guid,
      dateAdded: US,
      lastModified: US,
      ...fields,
    });
    const tree = {
      guid: ROOTS.rootGuid,
      index: 0,
      type: CONTAINER,
      children: [
        bookmark(GUID_A, 0, { uri: 'https://s.example/', keyword: 'sx', postData: 'q=%s' }),
        bookmark(GUID_B, 1, { uri: 'https://p.example/', keyword: 'p', postData: null }),
      ],
    };
    const { api, keywords } = setup({ tree });

    const { nodes } = await api.getTree();
    const byGuid = new Map(nodes.map((entry) => [entry.guid, entry]));
    expect(byGuid.get(GUID_A)).toMatchObject({ keyword: 'sx', postData: 'q=%s' });
    expect(byGuid.get(GUID_B)).not.toHaveProperty('postData');

    await api.insertTree(
      [byGuid.get(GUID_A)!, byGuid.get(GUID_B)!].map((entry) => ({
        ...entry,
        parentGuid: ROOTS.toolbarGuid,
      })),
    );
    // Without it, insert would erase the POST data of a keyword another bookmark kept.
    expect(keywords.insert.mock.calls).toEqual([
      [{ keyword: 'sx', url: 'https://s.example/', postData: 'q=%s' }],
      [{ keyword: 'p', url: 'https://p.example/' }],
    ]);
    expect(keywords.insert.mock.calls[1]![0]).not.toHaveProperty('postData');
    await expect(
      api.insertTree([
        node({ guid: GUID_C, type: 'bookmark', url: 'https://x.example/', postData: 'q' }),
      ]),
    ).rejects.toThrow('keyword');
  });

  it('gives a new keyword the POST data of the one it replaces', async () => {
    const { api, keywords } = setup();
    keywords.fetch.mockImplementation(async (_entry, onResult) => {
      onResult?.({ keyword: 'search', postData: 'q=%s' });
      return null;
    });
    await api.setKeyword('https://example.com/', 'find');
    expect(keywords.remove).toHaveBeenCalledWith('search');
    expect(keywords.insert).toHaveBeenCalledWith({
      keyword: 'find',
      url: 'https://example.com/',
      postData: 'q=%s',
    });
  });

  it('replaces the keyword the manager shows, also once a rename has moved it last', async () => {
    const { api, keywords } = setup();
    const url = 'https://example.com/';
    await keywords.insert({ keyword: 'first', url, postData: 'one=%s' });
    await keywords.insert({ keyword: 'second', url, postData: 'two=%s' });

    // Places lists the renamed keyword last, so the URL's first is now the other variant.
    await api.setKeyword(url, 'replacement', 'first');
    await api.setKeyword(url, 'third', 'replacement');
    expect(keywords.entries()).toEqual([
      { keyword: 'second', url, postData: 'two=%s' },
      { keyword: 'third', url, postData: 'one=%s' },
    ]);

    // A `previous` the URL does not have falls back to its first keyword.
    await api.setKeyword(url, null, 'gone');
    expect(keywords.entries()).toEqual([{ keyword: 'third', url, postData: 'one=%s' }]);
  });

  it('sends a keyword change with its POST data, in event order', async () => {
    const { api, addedListeners, keywords, fired, fire } = setup();
    keywords.fetch.mockResolvedValueOnce({ keyword: 'sx', postData: 'q=%s' });
    api.onChanged.register(fire);
    addedListeners[0]!.listener([
      { type: 'bookmark-keyword-changed', guid: GUID_A, url: 'https://a/', keyword: 'sx' },
      { type: 'favicon-changed', url: 'https://a/' },
    ]);
    await settle();

    expect(keywords.fetch).toHaveBeenCalledWith({ keyword: 'sx', url: 'https://a/' });
    expect(fired).toEqual([
      { kind: 'keyword', guid: GUID_A, url: 'https://a/', keyword: 'sx', postData: 'q=%s' },
      { kind: 'favicon', url: 'https://a/' },
    ]);
  });
});

describe('Sync', () => {
  it('reports the tags and keyword of a new bookmark from bookmark-added', async () => {
    const { api, addedListeners, keywords, fired, fire } = setup();
    keywords.fetch.mockImplementation(async (entry) =>
      (entry as { url?: string }).url === 'https://a/' ? { keyword: 'ak', postData: 'q=%s' } : null,
    );
    api.onChanged.register(fire);
    const added = (guid: string, fields: Record<string, unknown>) => ({
      type: 'bookmark-added',
      guid,
      url: 'https://a/',
      itemType: 1,
      tags: '',
      dateAdded: MS,
      isTagging: false,
      ...fields,
    });
    addedListeners[0]!.listener([
      added(GUID_A, { tags: 'x,y' }),
      added(GUID_B, { url: 'https://b/' }), // no tags, no keyword: nothing
      added(GUID_C, { url: '', itemType: 2 }), // a folder
      added('dddddddddddd', { tags: 'x', isTagging: true }), // a tag entry
    ]);
    await settle();

    // No lastModified: creating the bookmark set it.
    expect(fired).toEqual([
      { kind: 'tags', guid: GUID_A, url: 'https://a/', tags: ['x', 'y'] },
      { kind: 'keyword', guid: GUID_A, url: 'https://a/', keyword: 'ak', postData: 'q=%s' },
    ]);
  });

  it('asks for one full read per batch when Sync gives items new GUIDs', async () => {
    const { api, addedListeners, fired, fire } = setup();
    api.onChanged.register(fire);
    const changed = (guid: string, isTagging = false) => ({
      type: 'bookmark-guid-changed',
      guid,
      isTagging,
    });
    addedListeners[0]!.listener([changed(GUID_A), changed(GUID_B)]);
    addedListeners[0]!.listener([changed(GUID_C, true)]); // a tag entry
    addedListeners[0]!.listener([changed(GUID_C)]);
    await settle();

    expect(fired).toEqual([{ kind: 'resync' }, { kind: 'resync' }]);
  });
});

describe('bentoPlaces.fetchUrlMeta', () => {
  it('answers the tags and keyword a URL has now', async () => {
    const { api, tagging, keywords } = setup();
    tagging.getTagsForURI.mockReturnValue(['t']);
    keywords.fetch.mockResolvedValueOnce({ keyword: 'k', postData: 'q=%s' });
    await expect(api.fetchUrlMeta('https://example.com/')).resolves.toEqual({
      tags: ['t'],
      keyword: 'k',
      postData: 'q=%s',
    });
    expect(keywords.fetch).toHaveBeenCalledWith({ url: 'https://example.com/' });

    tagging.getTagsForURI.mockReturnValue([]);
    await expect(api.fetchUrlMeta('https://example.com/')).resolves.toEqual({
      tags: [],
      keyword: null,
    });
    await expect(api.fetchUrlMeta('not a url')).rejects.toThrow('URL');
  });
});

describe('restore caps', () => {
  it('puts back more tags and a longer keyword than editing allows, up to 1,000', async () => {
    const { api, tagging, keywords } = setup();
    const url = 'https://a.example/';
    const many = Array.from({ length: 1_000 }, (_, i) => `t${i}`);
    const long = 'k'.repeat(1_000);
    await api.insertTree([
      node({ guid: GUID_A, type: 'bookmark', url, tags: many, keyword: long }),
    ]);
    expect(tagging.tagURI).toHaveBeenCalledWith({ spec: url }, many);
    expect(keywords.insert).toHaveBeenCalledWith({ keyword: long, url });

    const restore = (fields: Partial<PlacesNode>) =>
      api.insertTree([node({ guid: GUID_B, type: 'bookmark', url, ...fields })]);
    await expect(restore({ tags: [...many, 'one more'] })).rejects.toThrow('at most 1000');
    await expect(restore({ keyword: 'k'.repeat(1_001) })).rejects.toThrow('keyword');
    await expect(restore({ keyword: 'k', postData: 'p'.repeat(16_385) })).rejects.toThrow(
      'postData',
    );
    // Editing keeps its caps.
    await expect(api.setTags(url, many.slice(0, 65))).rejects.toThrow('at most 64');
    await expect(api.setKeyword(url, 'k'.repeat(101))).rejects.toThrow('keyword');
  });
});

describe('bentoPlaces.getFavicons', () => {
  it('answers each URL in order, with null for no icon, a failed read or an oversized icon', async () => {
    const { api, favicons } = setup();
    favicons.getFaviconForPage
      .mockResolvedValueOnce({ dataURI: { spec: 'data:image/png;base64,AAAA' } })
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('no service'))
      .mockResolvedValueOnce({ dataURI: { spec: `data:${'a'.repeat(128 * 1024)}` } });

    await expect(
      api.getFavicons(['https://a/', 'https://b/', 'https://c/', 'https://d/', 'not a url'], 16),
    ).resolves.toEqual([
      { url: 'https://a/', dataUrl: 'data:image/png;base64,AAAA' },
      { url: 'https://b/', dataUrl: null },
      { url: 'https://c/', dataUrl: null },
      { url: 'https://d/', dataUrl: null },
      { url: 'not a url', dataUrl: null },
    ]);
    expect(favicons.getFaviconForPage).toHaveBeenCalledTimes(4);
    await expect(api.getFavicons(['https://a/'], 24)).rejects.toThrow('width');
    await expect(
      api.getFavicons(
        Array.from({ length: 65 }, () => 'https://a/'),
        16,
      ),
    ).rejects.toThrow('at most 64');
  });
});
