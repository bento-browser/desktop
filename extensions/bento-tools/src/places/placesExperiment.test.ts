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
const CHARSET_ANNO = 'URIProperties/characterSet';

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

type Listener = (events: Record<string, unknown>[]) => void;

/** Lets the payloads the experiment queued go out. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * PlacesTransactions as Firefox keeps its history: an array of entries, newest first, each the
 * transactions of one step, and an undo position. A batch is one entry. `log` records what ran.
 */
function fakeTransactions() {
  const log: unknown[][] = [];
  const history: { name: string; input: Record<string, unknown> }[][] = [];
  let undoPosition = 0;
  let created = 0;
  type Txn = { name: string; input: Record<string, unknown>; transact(): Promise<unknown> };
  const run = (txn: Txn) => {
    log.push([txn.name, txn.input]);
    return txn.name.startsWith('New') ? `created${String(++created).padStart(5, '0')}` : undefined;
  };
  const addEntry = (entry: Txn[]) => {
    history.splice(0, undoPosition);
    undoPosition = 0;
    history.unshift(entry);
  };
  const define =
    (name: string) =>
    (input: Record<string, unknown>): Txn => {
      if (input.guid === undefined && name === 'EditKeyword') throw new Error('Invalid guid');
      const txn: Txn = {
        name,
        input,
        async transact() {
          const result = run(txn);
          addEntry([txn]);
          return result;
        },
      };
      return txn;
    };
  const names = [
    'NewBookmark',
    'NewFolder',
    'NewSeparator',
    'Move',
    'EditTitle',
    'EditUrl',
    'EditKeyword',
    'SortByName',
    'Remove',
    'Tag',
    'Untag',
    'RenameTag',
  ];
  return {
    log,
    history,
    ...Object.fromEntries(names.map((name) => [name, define(name)])),
    async batch(txns: (Txn | ((results: unknown[]) => Txn))[]) {
      const results: unknown[] = [];
      const entry: Txn[] = [];
      for (const item of txns) {
        try {
          const txn = typeof item === 'function' ? item(results) : item;
          results.push(run(txn));
          entry.push(txn);
        } catch {
          results.push(undefined);
        }
      }
      if (entry.length) addEntry(entry);
      return results;
    },
    async undo() {
      const entry = history[undoPosition];
      if (!entry) return;
      log.push(['undo', entry.map((txn) => txn.name)]);
      undoPosition++;
    },
    async redo() {
      const entry = history[undoPosition - 1];
      if (!entry) return;
      log.push(['redo', entry.map((txn) => txn.name)]);
      undoPosition--;
    },
    get topUndoEntry() {
      return history[undoPosition] ?? null;
    },
    get topRedoEntry() {
      return undoPosition > 0 ? history[undoPosition - 1] : null;
    },
  };
}

function setup({ tree = {} as Record<string, unknown> } = {}) {
  const prefs = new Map<string, unknown>();
  const bookmarks = {
    ...ROOTS,
    TYPE_BOOKMARK: 1,
    TYPE_FOLDER: 2,
    TYPE_SEPARATOR: 3,
    userContentRoots: [ROOTS.toolbarGuid, ROOTS.menuGuid, ROOTS.unfiledGuid, ROOTS.mobileGuid],
    getLocalizedTitle: vi.fn(({ guid }: { guid: string }) => `Localized ${guid}`),
    fetch: vi.fn<(info: unknown) => Promise<unknown>>(async () => null),
    fetchTags: vi.fn(async () => [{ name: 'a', count: 2, extra: true }]),
  };
  const tagging = {
    getTagsForURI: vi.fn((): string[] => []),
  };
  const keywords = fakeKeywords();
  const favicons = { getFaviconForPage: vi.fn(async (): Promise<unknown> => null) };
  const pages = new Map<string, Map<string, string>>();
  const history = {
    fetch: vi.fn(async (url: string) => {
      const annotations = pages.get(url);
      return annotations ? { url, annotations } : null;
    }),
    update: vi.fn(
      async ({ url, annotations }: { url: string; annotations: Map<string, string> }) => {
        pages.set(url, new Map(annotations));
      },
    ),
  };
  const rows = (list: Record<string, unknown>[]) =>
    list.map((row) => ({ getResultByName: (name: string) => row[name] }));
  const db = {
    executeCached: vi.fn(async (sql: string, params?: { urls: string[] }) =>
      rows(
        params
          ? params.urls.map((url) => ({ url, visit_count: 1, last_visit_date: US }))
          : [{ url: 'https://a.test/', visit_count: 3, last_visit_date: US + 4_000 }],
      ),
    ),
  };
  const addedListeners: { types: string[]; listener: Listener }[] = [];
  const removedListeners: Listener[] = [];
  const observers: { observer: { observe(s: unknown, t: string): void }; topic: string }[] = [];
  const removedObservers: string[] = [];
  const prefObservers: { name: string; observer: { observe(): void } }[] = [];
  const places = {
    TYPE_X_MOZ_PLACE: PLACE,
    TYPE_X_MOZ_PLACE_CONTAINER: CONTAINER,
    TYPE_X_MOZ_PLACE_SEPARATOR: SEPARATOR,
    CHARSET_ANNO,
    isValidGuid: (guid: string) => /^[A-Za-z0-9_-]{12}$/.test(guid),
    promiseBookmarksTree: vi.fn(async (): Promise<unknown> => tree),
    promiseDBConnection: vi.fn(async () => db),
    bookmarks,
    tagging,
    keywords,
    favicons,
    history,
    observers: {
      addListener: (types: string[], listener: Listener) =>
        addedListeners.push({ types, listener }),
      removeListener: (_types: string[], listener: Listener) => removedListeners.push(listener),
    },
  };
  const transactions = fakeTransactions();
  const identities = {
    getPublicIdentities: vi.fn(() => [{ userContextId: 2, color: 'blue', icon: 'briefcase' }]),
    getUserContextLabel: vi.fn(() => 'Work'),
  };
  class FakeExtensionError extends Error {}
  const scope: Record<string, unknown> = {};
  const globals = {
    globalThis: scope,
    ChromeUtils: {
      importESModule: () => ({ ExtensionError: FakeExtensionError }),
      defineESModuleGetters: (target: Record<string, unknown>) => {
        target.PlacesUtils = places;
        target.PlacesTransactions = transactions;
        target.ContextualIdentityService = identities;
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
        getStringPref: (name: string, fallback: string) => (prefs.get(name) as string) ?? fallback,
        setStringPref: (name: string, value: string) => prefs.set(name, value),
        getBoolPref: (name: string, fallback: boolean) => (prefs.get(name) as boolean) ?? fallback,
        getIntPref: (name: string, fallback: number) => (prefs.get(name) as number) ?? fallback,
        addObserver: (name: string, observer: { observe(): void }) =>
          prefObservers.push({ name, observer }),
        removeObserver: vi.fn(),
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
    getAPI(context: unknown): { bentoPlaces: unknown };
  };
  const api = new Api().getAPI({}).bentoPlaces as {
    getTree(): Promise<{ nodes: PlacesNode[]; defaultFolderGuid: string; showMobileRoot: boolean }>;
    fetchTags(): Promise<unknown>;
    getVisits(urls: string[] | null): Promise<unknown>;
    create(info: unknown): Promise<string>;
    createBookmarks(parentGuid: string, index: number, items: unknown): Promise<unknown>;
    edit(guid: string, changes: unknown): Promise<void>;
    remove(guids: unknown): Promise<void>;
    move(guids: unknown, parentGuid: string, index: number): Promise<void>;
    sortByName(guid: string): Promise<void>;
    setTags(url: string, tags: string[]): Promise<void>;
    tag(urls: unknown, tags: unknown): Promise<void>;
    untag(urls: unknown, tags: unknown): Promise<void>;
    renameTag(from: string, to: string): Promise<void>;
    setKeyword(
      guid: string,
      url: string,
      keyword: string | null,
      previous: string | null,
    ): Promise<void>;
    undo(expectId: number | null): Promise<boolean>;
    redo(): Promise<boolean>;
    getUndoState(): Promise<{ canUndo: boolean; canRedo: boolean; undoId: number | null }>;
    fetchUrlMeta(url: string): Promise<unknown>;
    getOpenOptions(): Promise<unknown>;
    getDefaultFolder(): Promise<string>;
    setDefaultFolder(guid: string): Promise<void>;
    getFavicons(urls: unknown, width: number): Promise<unknown>;
    onChanged: { register(fire: { async(payload: unknown): Promise<void> }): () => void };
  };
  const fired: unknown[] = [];
  const fire = { async: async (payload: unknown) => void fired.push(payload) };
  return {
    api,
    places,
    prefs,
    pages,
    bookmarks,
    tagging,
    keywords,
    favicons,
    history,
    db,
    transactions,
    addedListeners,
    removedListeners,
    observers,
    removedObservers,
    prefObservers,
    fired,
    fire,
  };
}

describe('bentoPlaces.getTree', () => {
  it('flattens the tree in milliseconds with every keyword, the charset and the Mobile pref', async () => {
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
              postData: 'q=%s',
              charset: 'windows-1252',
              dateAdded: US + 1_999,
              lastModified: US + 3_999,
            },
            { guid: GUID_B, index: 1, type: SEPARATOR, dateAdded: US, lastModified: US },
            {
              guid: 'bookmarklet1',
              index: 2,
              type: PLACE,
              title: 'Go',
              uri: 'javascript:void(0)',
              dateAdded: US,
              lastModified: US,
            },
          ],
        },
      ],
    };
    const { api, keywords, prefs } = setup({ tree });
    await keywords.insert({ keyword: 'ex', url: 'https://example.com/', postData: 'q=%s' });
    await keywords.insert({ keyword: 'ex2', url: 'https://example.com/' });
    prefs.set('browser.bookmarks.showMobileBookmarks', true);

    const { nodes, defaultFolderGuid, showMobileRoot } = await api.getTree();

    expect(nodes).toEqual([
      {
        guid: ROOTS.rootGuid,
        parentGuid: null,
        index: 0,
        type: 'folder',
        title: 'root',
        dateAdded: MS,
        lastModified: MS,
      },
      {
        guid: ROOTS.toolbarGuid,
        parentGuid: ROOTS.rootGuid,
        index: 0,
        type: 'folder',
        title: `Localized ${ROOTS.toolbarGuid}`,
        dateAdded: MS,
        lastModified: MS + 5,
      },
      {
        guid: GUID_A,
        parentGuid: ROOTS.toolbarGuid,
        index: 0,
        type: 'bookmark',
        title: 'Example',
        url: 'https://example.com/',
        tags: ['work', 'reading'],
        keyword: 'ex',
        keywords: [{ keyword: 'ex', postData: 'q=%s' }, { keyword: 'ex2' }],
        charset: 'windows-1252',
        dateAdded: MS + 1,
        lastModified: MS + 3,
      },
      {
        guid: GUID_B,
        parentGuid: ROOTS.toolbarGuid,
        index: 1,
        type: 'separator',
        title: '',
        dateAdded: MS,
        lastModified: MS,
      },
      {
        guid: 'bookmarklet1',
        parentGuid: ROOTS.toolbarGuid,
        index: 2,
        type: 'bookmark',
        title: 'Go',
        url: 'javascript:void(0)',
        dateAdded: MS,
        lastModified: MS,
      },
    ]);
    expect(defaultFolderGuid).toBe(ROOTS.toolbarGuid);
    expect(showMobileRoot).toBe(true);
  });
});

describe('edits on the shared undo stack', () => {
  it('creates a bookmark with tags and keyword as one step, and a folder or separator alone', async () => {
    const { api, transactions } = setup();

    const guid = await api.create({
      parentGuid: ROOTS.toolbarGuid,
      index: 2,
      type: 'bookmark',
      title: 'Go',
      url: 'javascript:alert(1)',
      tags: [' a ', 'A', 'b'],
      keyword: ' Go ',
    });
    await api.create({ parentGuid: ROOTS.menuGuid, type: 'folder', title: 'F' });
    await api.create({ parentGuid: ROOTS.menuGuid, type: 'separator' });

    expect(guid).toBe('created00001');
    expect(transactions.log).toEqual([
      [
        'NewBookmark',
        {
          parentGuid: ROOTS.toolbarGuid,
          index: 2,
          url: 'javascript:alert(1)',
          title: 'Go',
          tags: ['a', 'b'],
        },
      ],
      ['EditKeyword', { guid: 'created00001', keyword: 'go' }],
      ['NewFolder', { parentGuid: ROOTS.menuGuid, index: -1, title: 'F' }],
      ['NewSeparator', { parentGuid: ROOTS.menuGuid, index: -1 }],
    ]);
    expect(transactions.history.map((entry) => entry.map((txn) => txn.name))).toEqual([
      ['NewSeparator'],
      ['NewFolder'],
      ['NewBookmark', 'EditKeyword'],
    ]);
  });

  it('refuses what Places would not take before writing anything', async () => {
    const { api, transactions } = setup();
    await expect(api.create({ parentGuid: 'bad', type: 'folder' })).rejects.toThrow('parentGuid');
    await expect(
      api.create({ parentGuid: ROOTS.menuGuid, type: 'bookmark', url: 'not a url' }),
    ).rejects.toThrow('url');
    await expect(
      api.create({ parentGuid: ROOTS.menuGuid, type: 'folder', keyword: 'k' }),
    ).rejects.toThrow('only a bookmark');
    await expect(api.remove(['bad'])).rejects.toThrow('GUID');
    await expect(api.move([GUID_A], ROOTS.menuGuid, -2)).rejects.toThrow('index');
    expect(transactions.log).toEqual([]);
  });

  it('saves several bookmarks as one step, and edits title and URL as one step', async () => {
    const { api, transactions } = setup();

    const guids = await api.createBookmarks(ROOTS.menuGuid, 3, [
      { title: 'One', url: 'https://one.test/' },
      { title: 'Two', url: 'https://two.test/' },
    ]);
    await api.edit(GUID_A, { title: 'T', url: 'https://t.test/' });
    await api.edit(GUID_B, { title: 'Only' });

    expect(guids).toEqual(['created00001', 'created00002']);
    expect(transactions.history.map((entry) => entry.map((txn) => txn.input))).toEqual([
      [{ guid: GUID_B, title: 'Only' }],
      [
        { guid: GUID_A, title: 'T' },
        { guid: GUID_A, url: 'https://t.test/' },
      ],
      [
        { parentGuid: ROOTS.menuGuid, index: 3, url: 'https://one.test/', title: 'One' },
        { parentGuid: ROOTS.menuGuid, index: 4, url: 'https://two.test/', title: 'Two' },
      ],
    ]);
  });

  it('replaces tags as one step: untags what is gone, tags what is new or recased', async () => {
    const { api, tagging, transactions } = setup();
    tagging.getTagsForURI.mockReturnValue(['Old', 'keep', 'case']);

    await api.setTags('https://a.test/', ['keep', 'CASE', 'new']);

    expect(transactions.history).toHaveLength(1);
    expect(transactions.log).toEqual([
      ['Untag', { urls: ['https://a.test/'], tags: ['Old'] }],
      ['Tag', { urls: ['https://a.test/'], tags: ['CASE', 'new'] }],
    ]);
  });

  it('tags, untags and renames tags in one step each', async () => {
    const { api, transactions } = setup();

    await api.tag(['https://a.test/', 'https://b.test/'], ['x']);
    await api.untag(['https://a.test/'], ['x', 'X']);
    await api.renameTag(' old ', 'new');
    await api.renameTag('same', 'same');
    await expect(api.tag([], ['x'])).rejects.toThrow('urls');
    await expect(api.renameTag('a', 'b,c')).rejects.toThrow('comma');

    expect(transactions.log).toEqual([
      ['Tag', { urls: ['https://a.test/', 'https://b.test/'], tags: ['x'] }],
      ['Untag', { urls: ['https://a.test/'], tags: ['x'] }],
      ['RenameTag', { oldTag: 'old', tag: 'new' }],
    ]);
  });

  it("replaces a keyword only when `previous` is one of the URL's, and removes with null", async () => {
    const { api, keywords, transactions } = setup();
    await keywords.insert({ keyword: 'mine', url: 'https://a.test/', postData: 'q=%s' });
    await keywords.insert({ keyword: 'theirs', url: 'https://b.test/' });

    await api.setKeyword(GUID_A, 'https://a.test/', 'New', 'mine');
    await api.setKeyword(GUID_A, 'https://a.test/', 'other', 'theirs');
    await api.setKeyword(GUID_A, 'https://a.test/', null, 'mine');
    await api.setKeyword(GUID_A, 'https://a.test/', null, null);

    expect(transactions.log).toEqual([
      ['EditKeyword', { guid: GUID_A, keyword: 'new', oldKeyword: 'mine' }],
      // Another URL's keyword is not replaced: EditKeyword would move the new one there.
      ['EditKeyword', { guid: GUID_A, keyword: 'other' }],
      ['EditKeyword', { guid: GUID_A, keyword: '', oldKeyword: 'mine' }],
    ]);
  });

  it('removes, moves and sorts by name through the transactions', async () => {
    const { api, transactions } = setup();

    await api.remove([GUID_A, GUID_B]);
    await api.move([GUID_A], ROOTS.menuGuid, -1);
    await api.sortByName(ROOTS.menuGuid);

    expect(transactions.log).toEqual([
      ['Remove', { guids: [GUID_A, GUID_B] }],
      ['Move', { guids: [GUID_A], newParentGuid: ROOTS.menuGuid, newIndex: -1 }],
      ['SortByName', { guid: ROOTS.menuGuid }],
    ]);
  });

  it('undoes and redoes whole steps, names the top step, and undoes a named step only on top', async () => {
    const { api, transactions } = setup();
    expect(await api.getUndoState()).toEqual({ canUndo: false, canRedo: false, undoId: null });
    expect(await api.undo(null)).toBe(false);

    await api.createBookmarks(ROOTS.menuGuid, -1, [
      { title: 'One', url: 'https://one.test/' },
      { title: 'Two', url: 'https://two.test/' },
    ]);
    const saved = await api.getUndoState();
    await api.remove([GUID_A]);
    const removed = await api.getUndoState();
    expect(removed.undoId).not.toBe(saved.undoId);

    expect(await api.undo(saved.undoId)).toBe(false); // the removal is on top
    expect(await api.undo(removed.undoId)).toBe(true);
    expect(await api.getUndoState()).toEqual({
      canUndo: true,
      canRedo: true,
      undoId: saved.undoId,
    });
    expect(await api.undo(null)).toBe(true);
    expect(await api.redo()).toBe(true);
    expect(await api.getUndoState()).toEqual({
      canUndo: true,
      canRedo: true,
      undoId: saved.undoId,
    });

    expect(transactions.log.filter(([what]) => what === 'undo' || what === 'redo')).toEqual([
      ['undo', ['Remove']],
      ['undo', ['NewBookmark', 'NewBookmark']],
      ['redo', ['NewBookmark', 'NewBookmark']],
    ]);
  });
});

describe('reads', () => {
  it('reads the visits of every bookmarked page in one query, or of listed URLs', async () => {
    const { api, db } = setup();

    expect(await api.getVisits(null)).toEqual([
      { url: 'https://a.test/', visitCount: 3, lastVisitDate: MS + 4 },
    ]);
    expect(await api.getVisits(['https://b.test'])).toEqual([
      { url: 'https://b.test/', visitCount: 1, lastVisitDate: MS },
    ]);
    expect(db.executeCached).toHaveBeenCalledTimes(2);
    expect(db.executeCached.mock.calls[1]![1]).toEqual({ urls: ['https://b.test/'] });
  });

  it('answers the open prompt prefs and the containers only while containers are on', async () => {
    const { api, prefs } = setup();

    expect(await api.getOpenOptions()).toEqual({
      warnOnOpen: true,
      maxOpenBeforeWarn: 15,
      containers: [],
    });
    prefs.set('privacy.userContext.enabled', true);
    prefs.set('browser.tabs.warnOnOpen', false);
    prefs.set('browser.tabs.maxOpenBeforeWarn', 40);
    expect(await api.getOpenOptions()).toEqual({
      warnOnOpen: false,
      maxOpenBeforeWarn: 40,
      containers: [
        { cookieStoreId: 'firefox-container-2', name: 'Work', color: 'blue', icon: 'briefcase' },
      ],
    });
  });

  it('answers the tags, keywords and charset a URL has now', async () => {
    const { api, keywords, tagging, pages } = setup();
    tagging.getTagsForURI.mockReturnValue(['t']);
    await keywords.insert({ keyword: 'k', url: 'https://a.test/' });
    pages.set('https://a.test/', new Map([[CHARSET_ANNO, 'EUC-JP']]));

    expect(await api.fetchUrlMeta('https://a.test')).toEqual({
      tags: ['t'],
      keywords: [{ keyword: 'k' }],
      charset: 'EUC-JP',
    });
  });
});

describe('bentoPlaces.onChanged', () => {
  it('watches Places and the Mobile pref from the first listener to the last', () => {
    const { api, addedListeners, removedListeners, observers, prefObservers, fire } = setup();
    const stopFirst = api.onChanged.register(fire);
    const stopSecond = api.onChanged.register({ ...fire });

    expect(addedListeners).toHaveLength(1);
    expect(addedListeners[0]!.types).toEqual([
      'bookmark-added',
      'bookmark-guid-changed',
      'bookmark-tags-changed',
      'bookmark-keyword-changed',
      'favicon-changed',
      'bookmark-time-changed',
      'page-visited',
      'page-removed',
      'history-cleared',
    ]);
    expect(observers.map(({ topic }) => topic)).toEqual([
      'bookmarks-restore-begin',
      'bookmarks-restore-success',
      'bookmarks-restore-failed',
    ]);
    expect(prefObservers.map(({ name }) => name)).toEqual([
      'browser.bookmarks.showMobileBookmarks',
    ]);

    stopFirst();
    expect(removedListeners).toHaveLength(0);
    stopSecond();
    expect(removedListeners).toEqual([addedListeners[0]!.listener]);
  });

  it('reports tags, every keyword, favicons, times, visits, restores and Mobile, in order', async () => {
    const { api, addedListeners, observers, prefObservers, prefs, keywords, fired, fire } = setup();
    await keywords.insert({ keyword: 'k1', url: 'https://a/', postData: 'q=%s' });
    await keywords.insert({ keyword: 'k2', url: 'https://a/' });
    api.onChanged.register(fire);
    addedListeners[0]!.listener([
      {
        type: 'bookmark-tags-changed',
        guid: GUID_A,
        url: 'https://a/',
        tags: ['x'],
        lastModified: MS,
        isTagging: false,
      },
      { type: 'bookmark-tags-changed', guid: GUID_B, url: 'https://a/', tags: [], isTagging: true },
      { type: 'bookmark-keyword-changed', guid: GUID_A, url: 'https://a/', isTagging: false },
      { type: 'favicon-changed', url: 'https://a/' },
      {
        type: 'bookmark-time-changed',
        guid: GUID_A,
        dateAdded: MS,
        lastModified: MS + 1,
        isTagging: false,
      },
      { type: 'page-visited', url: 'https://a/', visitCount: 4, visitTime: MS + 2 },
      { type: 'page-removed', url: 'https://b/' },
      { type: 'history-cleared' },
      { type: 'history-cleared' },
      { type: 'bookmark-moved', guid: GUID_A },
    ]);
    observers[0]!.observer.observe(null, 'bookmarks-restore-begin');
    observers[2]!.observer.observe(null, 'bookmarks-restore-failed');
    prefs.set('browser.bookmarks.showMobileBookmarks', true);
    prefObservers[0]!.observer.observe();
    await settle();

    expect(fired).toEqual([
      { kind: 'tags', guid: GUID_A, url: 'https://a/', tags: ['x'], lastModified: MS },
      {
        kind: 'keyword',
        guid: GUID_A,
        url: 'https://a/',
        keywords: [{ keyword: 'k1', postData: 'q=%s' }, { keyword: 'k2' }],
      },
      { kind: 'favicon', url: 'https://a/' },
      { kind: 'time', guid: GUID_A, dateAdded: MS, lastModified: MS + 1 },
      { kind: 'visit', url: 'https://a/', visitCount: 4, lastVisitDate: MS + 2 },
      { kind: 'visitsChanged', url: 'https://b/' },
      { kind: 'visitsChanged' },
      { kind: 'restore', phase: 'begin' },
      { kind: 'restore', phase: 'failed' },
      { kind: 'mobile', show: true },
    ]);
  });

  it('sends what a restored bookmark carries and puts back the charset an undo lost', async () => {
    const tree = {
      guid: GUID_A,
      type: PLACE,
      uri: 'https://a.test/',
      charset: 'Shift_JIS',
      index: 0,
      dateAdded: US,
      lastModified: US,
    };
    const { api, bookmarks, addedListeners, history, pages, keywords, fired, fire } = setup({
      tree,
    });
    await keywords.insert({ keyword: 'k', url: 'https://a.test/' });
    bookmarks.fetch.mockResolvedValue({ guid: GUID_A, lastModified: new Date(MS + 9) });
    api.onChanged.register(fire);

    // Bento removed it; meanwhile the orphaned page lost its charset.
    await api.remove([GUID_A]);
    addedListeners[0]!.listener([
      {
        type: 'bookmark-added',
        guid: GUID_A,
        itemType: 1,
        url: 'https://a.test/',
        tags: 'x',
        dateAdded: MS,
        visitCount: 2,
        lastVisitDate: MS + 5,
        isTagging: false,
      },
      { type: 'bookmark-added', guid: GUID_B, itemType: 2, dateAdded: MS, isTagging: false },
    ]);
    await settle();

    expect(history.update).toHaveBeenCalledWith({
      url: 'https://a.test/',
      annotations: new Map([[CHARSET_ANNO, 'Shift_JIS']]),
    });
    expect(pages.get('https://a.test/')!.get(CHARSET_ANNO)).toBe('Shift_JIS');
    expect(fired).toEqual([
      { kind: 'tags', guid: GUID_A, url: 'https://a.test/', tags: ['x'] },
      {
        kind: 'added',
        guid: GUID_A,
        dateAdded: MS,
        lastModified: MS + 9,
        url: 'https://a.test/',
        keywords: [{ keyword: 'k' }],
        charset: 'Shift_JIS',
        visitCount: 2,
        lastVisitDate: MS + 5,
      },
      { kind: 'added', guid: GUID_B, dateAdded: MS, lastModified: MS + 9 },
    ]);
  });

  it('makes no lookups for added bookmarks while an import runs', async () => {
    const { api, addedListeners, observers, bookmarks, fired, fire } = setup();
    api.onChanged.register(fire);

    observers[0]!.observer.observe(null, 'bookmarks-restore-begin');
    addedListeners[0]!.listener([
      { type: 'bookmark-added', guid: GUID_A, itemType: 1, url: 'https://a/', isTagging: false },
    ]);
    await settle();

    expect(bookmarks.fetch).not.toHaveBeenCalled();
    expect(fired).toEqual([{ kind: 'restore', phase: 'begin' }]);
  });

  it('asks for one full read per batch when Sync gives items new GUIDs', async () => {
    const { api, addedListeners, fired, fire } = setup();
    api.onChanged.register(fire);
    addedListeners[0]!.listener([
      { type: 'bookmark-guid-changed', guid: GUID_A, isTagging: false },
      { type: 'bookmark-guid-changed', guid: GUID_B, isTagging: false },
    ]);
    await settle();
    expect(fired).toEqual([{ kind: 'resync' }]);
  });
});

describe('default folder and favicons', () => {
  it('reads and writes browser.bookmarks.defaultLocation as Firefox does', async () => {
    const { api, prefs, bookmarks } = setup();
    expect(await api.getDefaultFolder()).toBe(ROOTS.toolbarGuid);
    prefs.set('browser.bookmarks.defaultLocation', 'menu');
    expect(await api.getDefaultFolder()).toBe(ROOTS.menuGuid);

    await expect(api.setDefaultFolder(ROOTS.mobileGuid)).rejects.toThrow('cannot be');
    bookmarks.fetch.mockResolvedValueOnce({ guid: GUID_A, type: 2 });
    await api.setDefaultFolder(GUID_A);
    expect(prefs.get('browser.bookmarks.defaultLocation')).toBe(GUID_A);
  });

  it('answers favicons as data URLs, null for none or too large', async () => {
    const { api, favicons } = setup();
    favicons.getFaviconForPage
      .mockResolvedValueOnce({ dataURI: { spec: 'data:image/png;base64,AA' } })
      .mockResolvedValueOnce({ dataURI: { spec: `data:${'x'.repeat(200_000)}` } })
      .mockRejectedValueOnce(new Error('nope'));

    expect(await api.getFavicons(['https://a/', 'https://b/', 'https://c/'], 32)).toEqual([
      { url: 'https://a/', dataUrl: 'data:image/png;base64,AA' },
      { url: 'https://b/', dataUrl: null },
      { url: 'https://c/', dataUrl: null },
    ]);
    await expect(api.getFavicons([], 24)).rejects.toThrow('width');
  });
});
