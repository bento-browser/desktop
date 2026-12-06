import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlacesNode } from '@shared/protocol';
import apiSource from '../../experiments/bento-places/api.js?raw';
import { fakeXPCOMUtils, loadExperiment, takeMissingGlobals } from '../experimentSandbox';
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

const URL_TYPE = 'text/x-moz-url';
const HTML_TYPE = 'text/html';
const TEXT_TYPE = 'text/plain';
const ACTION_TYPE = 'text/x-moz-place-action';
const INSTANCE = 'session-instance';
const PROFILE = 'abcd1234.default-release';

/** An nsISupportsString. */
const supportsString = (data = '') => ({ data, QueryInterface: () => ({ data }) });
type SupportsString = ReturnType<typeof supportsString>;

/** An nsITransferable: flavours in the order added, and the data set for them. */
class FakeTransferable {
  readonly flavors: string[] = [];
  readonly data = new Map<string, SupportsString>();
  init() {}
  addDataFlavor(type: string) {
    this.flavors.push(type);
  }
  setTransferData(type: string, value: SupportsString) {
    this.data.set(type, supportsString(value.data));
  }
  getTransferData(type: string, out: { value?: SupportsString }) {
    const value = this.data.get(type);
    if (!value) throw new Error('NS_ERROR_FAILURE');
    out.value = value;
  }
  getAnyTransferData(type: { value?: string }, out: { value?: SupportsString }) {
    const found = this.flavors.find((flavor) => this.data.has(flavor));
    if (!found) throw new Error('NS_ERROR_FAILURE');
    type.value = found;
    out.value = this.data.get(found);
  }
}

/** The system clipboard: one set of flavours and the owner that set them, told when it loses
 * them, and a sequence number every write bumps (the same data again too). `put` is another
 * application copying. */
function fakeClipboard() {
  let stored = new Map<string, string>();
  let owner: { LosingOwnership(): void } | null = null;
  let sequence = 0;
  const replace = (next: Map<string, string>, nextOwner: typeof owner) => {
    const previous = owner;
    owner = nextOwner;
    stored = next;
    sequence++;
    previous?.LosingOwnership();
  };
  return {
    setData(xferable: FakeTransferable, newOwner: typeof owner) {
      replace(new Map([...xferable.data].map(([type, value]) => [type, value.data])), newOwner);
    },
    // nsIClipboard.getDataSnapshotSync: the flavours asked for that the clipboard holds, readable
    // one at a time while nothing has written since.
    getDataSnapshotSync(types: string[]) {
      const taken = sequence;
      const held = new Map(stored);
      return {
        flavorList: types.filter((type) => held.has(type)),
        get valid() {
          return sequence === taken;
        },
        getDataSync(xferable: FakeTransferable) {
          if (sequence !== taken) throw new Error('NS_ERROR_NOT_AVAILABLE');
          for (const type of xferable.flavors) {
            if (!held.has(type)) throw new Error('NS_ERROR_FAILURE');
            xferable.data.set(type, supportsString(held.get(type)));
          }
        },
      };
    },
    hasDataMatchingFlavors: (types: string[]) => types.some((type) => stored.has(type)),
    put: (entries: Record<string, string>) => replace(new Map(Object.entries(entries)), null),
    flavors: () => [...stored.keys()],
    get: (type: string) => stored.get(type),
  };
}

/** A history result node as wrapNode reads it. */
interface FakeResultNode {
  bookmarkGuid: string;
  title: string;
  uri?: string;
  parentGuid: string;
  type: string;
}

/** PlacesUtils.wrapNode, reduced to the fields Firefox's serialization carries. */
function fakeWrapNode(node: FakeResultNode, type: string): string {
  switch (type) {
    case PLACE:
      return JSON.stringify({
        title: node.title,
        itemGuid: node.bookmarkGuid,
        instanceId: INSTANCE,
        parentGuid: node.parentGuid,
        type: node.type,
        ...(node.uri ? { uri: node.uri } : {}),
      });
    case URL_TYPE:
      return node.uri ? `${node.uri}\n${node.title}` : '';
    case HTML_TYPE:
      return node.uri
        ? `<A HREF="${node.uri}">${node.title}</A>\n`
        : `<DL><DT>${node.title}</DT></DL>`;
    default:
      return node.uri ?? node.title;
  }
}

/** PlacesUtils.unwrapNodes as Firefox 161 parses each flavour. */
function fakeUnwrapNodes(blob: string, type: string) {
  const validNodes: unknown[] = [];
  const invalidNodes: { uri: string }[] = [];
  const parses = (uri: string) => {
    try {
      return new URL(uri);
    } catch {
      invalidNodes.push({ uri });
      return null;
    }
  };
  if (type === PLACE) return { validNodes: JSON.parse(`[${blob}]`), invalidNodes };
  const parts = blob.split('\n');
  if (type === URL_TYPE) {
    if (parts.length !== 1 && parts.length % 2) return { validNodes, invalidNodes };
    for (let i = 0; i < parts.length; i += 2) {
      const uri = parts[i]!.trimStart();
      const parsed = uri ? parses(uri) : null;
      if (parsed && parsed.protocol !== 'place:') {
        validNodes.push({ uri, title: parts[i + 1] || uri, type: URL_TYPE });
      }
    }
    return { validNodes, invalidNodes };
  }
  if (type !== TEXT_TYPE) throw new Error('NS_ERROR_INVALID_ARG');
  for (const part of parts) {
    const uri = part.trimStart();
    if (!uri || uri.startsWith('#')) continue;
    const parsed = parses(uri);
    if (parsed && parsed.protocol !== 'place:')
      validNodes.push({ uri, title: uri, type: URL_TYPE });
  }
  return { validNodes, invalidNodes };
}

/** A backup as Firefox writes it: the root, the three user roots, and two bookmarks in the
 * toolbar carrying their URL's first keyword (from `keywords`, in cache order). */
function backupTree(
  keywords: { keyword: string; url: string; postData?: string | null }[] = [],
  empty = false,
) {
  const bookmarks = ['https://wiki.test/', 'https://one.test/'].map((uri, index) => {
    const first = keywords.find((entry) => entry.url === uri);
    return {
      guid: `bookmark${index}000`,
      type: PLACE,
      index,
      title: uri,
      uri,
      ...(first ? { keyword: first.keyword } : {}),
      ...(first?.postData ? { postData: first.postData } : {}),
    };
  });
  const root = (guid: string, name: string, children: unknown[] = []) => ({
    guid,
    type: CONTAINER,
    root: name,
    children,
  });
  return {
    ...root(ROOTS.rootGuid, 'placesRoot'),
    children: [
      root(ROOTS.menuGuid, 'bookmarksMenuFolder'),
      root(ROOTS.toolbarGuid, 'toolbarFolder', empty ? [] : bookmarks),
      root(ROOTS.unfiledGuid, 'unfiledBookmarksFolder'),
    ],
  };
}

// A web global the real sandbox lacks fails there, even where the experiment catches the error.
afterEach(() => expect(takeMissingGlobals()).toEqual([]));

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
    async clearTransactionsHistory() {
      log.push(['clear']);
      history.length = 0;
      undoPosition = 0;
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
  // Bookmarked place: queries, as the saved-search query reads them.
  const savedSearches: { url: string; guid: string; title: string }[] = [];
  const db = {
    executeCached: vi.fn(async (_sql: string, params?: { urls?: string[]; tagQuery?: string }) =>
      rows(
        params?.tagQuery
          ? savedSearches
          : params?.urls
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
    MOBILE_ROOT_ANNO: 'mobile/bookmarksRoot',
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
  const clipboard = fakeClipboard();
  // The folders getFolderContents opens, by parent GUID.
  const folders = new Map<string, FakeResultNode[]>();
  const opened: { containerOpen: boolean }[] = [];
  Object.assign(places, {
    TYPE_X_MOZ_URL: URL_TYPE,
    TYPE_HTML: HTML_TYPE,
    TYPE_PLAINTEXT: TEXT_TYPE,
    endl: '\n',
    instanceId: INSTANCE,
    wrapNode: vi.fn(fakeWrapNode),
    unwrapNodes: vi.fn(fakeUnwrapNodes),
    getFolderContents: vi.fn((parentGuid: string) => {
      const children = folders.get(parentGuid) ?? [];
      const root = {
        containerOpen: true,
        childCount: children.length,
        getChild: (i: number) => children[i],
      };
      opened.push(root);
      return { root };
    }),
  });
  let nextPasted = 0;
  const placesUI = {
    promptLocalization: { formatValueSync: (id: string) => `[${id}]` },
    // One batch, so one history entry, as the Library's paste makes.
    handleTransferItems: vi.fn(
      async (items: { itemGuid?: string }[], _ip: unknown, doCopy: boolean) => {
        await transactions.batch([
          () => ({ name: 'Paste', input: {}, transact: async () => undefined }),
        ]);
        return items.map((item) =>
          !doCopy && item.itemGuid
            ? item.itemGuid
            : `pasted${String(++nextPasted).padStart(6, '0')}`,
        );
      },
    ),
  };
  // Files the importers read and write, by path.
  const files = new Map<string, string>();
  // Whether a file was written compressed; one a test put there is compressed when its name ends
  // in jsonlz4.
  const compressed = new Map<string, boolean>();
  const isCompressed = (path: string) => compressed.get(path) ?? path.endsWith('jsonlz4');
  const htmlUtils = {
    exportToFile: vi.fn(async (path: string) => void files.set(path, 'exported bookmarks')),
    importFromURL: vi.fn(async (spec: string) => {
      if (!files.has(spec.replace('file://', ''))) throw new Error('no such file');
    }),
  };
  // Firefox's JSON import counts the bookmarks it put in; the export writes the tree there is.
  const jsonUtils = {
    importFromFile: vi.fn<(path: string, options: unknown) => Promise<number>>(async (path) => {
      const text = files.get(path);
      if (text === undefined) throw new Error('Cannot restore from nonexisting json file');
      return JSON.stringify(JSON.parse(text)).split(`"type":"${PLACE}"`).length - 1;
    }),
    exportToFile: vi.fn(async (path: string) => {
      files.set(path, JSON.stringify(backupTree(keywords.entries())));
      compressed.set(path, false);
    }),
  };
  // Private browser windows, and the windows the extension knows by id.
  const privateWindows = new Set<unknown>();
  const windows = new Map<number, { browsingContext: { id: number } }>([
    [1, { browsingContext: { id: 1 } }],
    [9, { browsingContext: { id: 9 } }],
  ]);
  privateWindows.add(windows.get(9));
  const context = {
    extension: {
      windowManager: {
        get(id: number) {
          const window = windows.get(id);
          if (!window) throw new Error('Invalid window ID');
          return { window };
        },
      },
    },
  };
  const backups = {
    getBackupFiles: vi.fn(async () => [
      '/profile/bookmarkbackups/bookmarks-2026-12-06_42_aaaaaaaaaaaaaaaaaaaaaaaa.jsonlz4',
      '/profile/bookmarkbackups/bookmarks-2026-12-01.json',
    ]),
    getDateForFile: (file: string) => new Date(`${/(\d{4}-\d\d-\d\d)/.exec(file)![1]}T00:00:00Z`),
    getBookmarkCountForFile: (file: string) => /_(\d+)_/.exec(file)?.[1] ?? null,
    getFilenameForDate: () => 'bookmarks-2026-12-07.json',
    // Firefox's JSON backup: the tree as getBookmarksTree reads it, each bookmark with the URL's
    // first keyword only.
    // Plain JSON whatever the name.
    saveBookmarksToJSONFile: vi.fn(async (path: string) => {
      files.set(path, JSON.stringify(backupTree(keywords.entries())));
      compressed.set(path, false);
    }),
  };
  const migration = {
    MIGRATION_ENTRYPOINTS: { PLACES: 'places' },
    showMigrationWizard: vi.fn(),
  };
  // The next file dialog's answer: a path, or null to cancel. `pending` holds it open.
  const picker = {
    answer: '/Users/me/Desktop/bookmarks.html' as string | null,
    pending: null as null | (() => void),
    shown: [] as Record<string, unknown>[],
  };
  const PICKER = {
    modeOpen: 0,
    modeSave: 1,
    returnOK: 0,
    returnCancel: 1,
    filterAll: 1,
    filterHTML: 2,
  };
  const newPicker = () => {
    const shown: Record<string, unknown> = { filters: [] as unknown[] };
    picker.shown.push(shown);
    const answer = picker.answer;
    return {
      init: (bc: { id: number }, title: string, mode: number) =>
        Object.assign(shown, { title, mode, window: bc.id }),
      appendFilters: (mask: number) => (shown.filters as unknown[]).push(mask),
      appendFilter: (name: string, ext: string) => (shown.filters as unknown[]).push([name, ext]),
      set defaultString(value: string) {
        shown.defaultString = value;
      },
      set defaultExtension(value: string) {
        shown.defaultExtension = value;
      },
      set displayDirectory(value: { path: string }) {
        shown.displayDirectory = value.path;
      },
      get file() {
        return answer === null ? null : { path: answer };
      },
      open(done: (result: number) => void) {
        const finish = () => done(answer === null ? PICKER.returnCancel : PICKER.returnOK);
        if (picker.pending === null) finish();
        else picker.pending = finish;
      },
    };
  };
  const stat = vi.fn<(path: string) => Promise<{ type: string; size: number }>>(async () => ({
    type: 'regular',
    size: 1_000,
  }));
  class FakeExtensionError extends Error {}
  const scope: Record<string, unknown> = {};
  const globals = {
    globalThis: scope,
    XPCOMUtils: fakeXPCOMUtils,
    ChromeUtils: {
      importESModule: () => ({ ExtensionError: FakeExtensionError }),
      defineESModuleGetters: (target: Record<string, unknown>) => {
        target.PlacesUtils = places;
        target.PlacesTransactions = transactions;
        target.PlacesUIUtils = placesUI;
        target.BookmarkHTMLUtils = htmlUtils;
        target.BookmarkJSONUtils = jsonUtils;
        target.PlacesBackups = backups;
        target.MigrationUtils = migration;
        target.PrivateBrowsingUtils = {
          isWindowPrivate: (win: unknown) => privateWindows.has(win),
        };
      },
      generateQI: () => () => {},
    },
    Cc: {
      '@mozilla.org/widget/transferable;1': { createInstance: () => new FakeTransferable() },
      '@mozilla.org/supports-string;1': { createInstance: () => supportsString() },
      '@mozilla.org/filepicker;1': { createInstance: newPicker },
    },
    Ci: {
      nsIClipboard: { kGlobalClipboard: 1 },
      nsITransferable: {},
      nsISupportsString: {},
      nsIFile: {},
      nsIFilePicker: PICKER,
    },
    IOUtils: {
      stat,
      readUTF8: vi.fn(async (path: string, options?: { decompress?: boolean }) => {
        const text = files.get(path);
        if (text === undefined) throw new Error('no such file');
        if (isCompressed(path) !== Boolean(options?.decompress)) throw new Error('mozLz40');
        return text;
      }),
      writeUTF8: vi.fn(
        async (path: string, text: string, options?: { compress?: boolean; tmpPath?: string }) => {
          files.set(path, text);
          compressed.set(path, Boolean(options?.compress));
        },
      ),
      remove: vi.fn(async (path: string) => void files.delete(path)),
    },
    PathUtils: {
      profileDir: '/profile',
      join: (...parts: string[]) => parts.join('/'),
      filename: (path: string) => path.split('/').at(-1),
      toFileURI: (path: string) => `file://${path}`,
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
      clipboard,
      dirsvc: {
        get: (key: string) =>
          key === 'ProfD' ? { leafName: PROFILE } : { path: `/Users/me/${key}` },
      },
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
  loadExperiment(apiSource, globals);
  const io = globals.IOUtils;
  const Api = scope.bentoPlaces as new () => {
    getAPI(context: unknown): { bentoPlaces: unknown };
  };
  const api = new Api().getAPI(context).bentoPlaces as {
    getTree(): Promise<{ nodes: PlacesNode[]; defaultFolderGuid: string; showMobileRoot: boolean }>;
    fetchTags(): Promise<unknown>;
    getVisits(urls: string[] | null): Promise<unknown>;
    create(info: unknown): Promise<string>;
    createBookmarks(parentGuid: string, index: number, items: unknown): Promise<unknown>;
    edit(guid: string, changes: unknown): Promise<void>;
    remove(guids: unknown): Promise<number | null>;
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
    copy(guids: unknown, cut: boolean): Promise<void>;
    paste(
      parentGuid: string,
      index: number,
    ): Promise<{ guids: string[]; invalid: string[]; cut: boolean; undoId: number | null }>;
    canPaste(): Promise<boolean>;
    exportHtml(windowId: unknown): Promise<string>;
    importHtml(windowId: unknown): Promise<string>;
    backup(windowId: unknown): Promise<string>;
    chooseRestoreFile(
      windowId: unknown,
    ): Promise<{ outcome: string; file?: { token: string; name: string } }>;
    restore(
      confirmed: unknown,
      backupName: string | null,
      fileToken: string | null,
      windowId: number | null,
    ): Promise<string>;
    listBackups(): Promise<unknown>;
    openMigrationWizard(windowId: unknown): Promise<void>;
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
    clipboard,
    folders,
    opened,
    placesUI,
    files,
    htmlUtils,
    jsonUtils,
    io,
    backups,
    migration,
    picker,
    stat,
    savedSearches,
    windows,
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
    ).rejects.toThrow('not a valid URL');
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

  it('refuses a new address that has keywords, which the change would move or delete', async () => {
    const { api, bookmarks, keywords, transactions, places, savedSearches } = setup();
    bookmarks.fetch.mockResolvedValue({ guid: GUID_A, url: new URL('https://a.test/') });
    await keywords.insert({ keyword: 'a', url: 'https://a.test/' });
    await keywords.insert({ keyword: 'b', url: 'https://b.test/' });

    await expect(api.edit(GUID_A, { title: 'T', url: 'https://b.test/' })).rejects.toThrow(
      'keywords of its own',
    );
    // Only the new address has keywords: Undo would move them to the old one.
    await keywords.remove('a');
    await expect(api.edit(GUID_A, { url: 'https://b.test/' })).rejects.toThrow(
      'keywords of its own',
    );
    // A saved search a tag rename points elsewhere is held to the same rule.
    places.promiseBookmarksTree.mockResolvedValue({ guid: ROOTS.tagsGuid, children: [] });
    savedSearches.push({ url: 'place:tag=old', guid: 'query0000001', title: 'Old' });
    await keywords.insert({ keyword: 'q', url: 'place:tag=new' });
    await expect(api.renameTag('old', 'new')).rejects.toThrow('keywords of its own');
    expect(transactions.log).toEqual([]);

    // The old address's keywords move with it to an address that has none.
    await keywords.insert({ keyword: 'a', url: 'https://a.test/' });
    await api.edit(GUID_A, { url: 'https://c.test/' });
    expect(transactions.log.map(([name]) => name)).toEqual(['EditUrl']);
  });

  it('refuses a keyword beyond Latin-1 before anything is written', async () => {
    const { api, keywords, transactions } = setup();
    await keywords.insert({ keyword: 'old', url: 'https://a.test/' });

    await expect(api.setKeyword(GUID_A, 'https://a.test/', '書', 'old')).rejects.toThrow('Latin-1');
    // Lower-casing İ adds a combining dot above U+00FF.
    await expect(api.setKeyword(GUID_A, 'https://a.test/', 'İ', 'old')).rejects.toThrow('Latin-1');
    await expect(
      api.create({
        parentGuid: ROOTS.menuGuid,
        type: 'bookmark',
        url: 'https://n.test/',
        keyword: '書',
      }),
    ).rejects.toThrow('Latin-1');
    expect(transactions.log).toEqual([]);
    expect(keywords.entries()).toEqual([
      { keyword: 'old', url: 'https://a.test/', postData: null },
    ]);

    // café is Latin-1.
    await api.setKeyword(GUID_A, 'https://a.test/', 'café', 'old');
    expect(transactions.log).toEqual([
      ['EditKeyword', { guid: GUID_A, keyword: 'café', oldKeyword: 'old' }],
    ]);
  });

  it('replaces tags as one step: untags what is gone, recases what changed case, tags what is new', async () => {
    const { api, tagging, transactions, places, bookmarks, savedSearches } = setup();
    tagging.getTagsForURI.mockReturnValue(['Old', 'keep', 'case']);
    places.promiseBookmarksTree.mockResolvedValue({
      guid: ROOTS.tagsGuid,
      children: [{ guid: 'tagFolder001', title: 'case' }],
    });
    // Another URL has `news`: the new tag takes that spelling, so Tag's undo leaves it alone.
    bookmarks.fetchTags.mockResolvedValue([{ name: 'news', count: 1, extra: false }]);
    savedSearches.push({ url: 'place:tag=case&sort=1', guid: 'query0000001', title: 'Cases' });

    await api.setTags('https://a.test/', ['keep', 'CASE', 'NEWS']);

    // A change of case is a retitle, which Undo reverts, never Tag (whose undo would untag).
    expect(transactions.history).toHaveLength(1);
    expect(transactions.log).toEqual([
      ['Untag', { urls: ['https://a.test/'], tags: ['Old'] }],
      ['EditTitle', { guid: 'tagFolder001', title: 'CASE' }],
      ['EditUrl', { guid: 'query0000001', url: 'place:tag=CASE&sort=1' }],
      ['Tag', { urls: ['https://a.test/'], tags: ['news'] }],
    ]);
  });

  it('tags a selection in the spelling Places has, so an undo keeps the tags URLs had', async () => {
    const { api, bookmarks, transactions } = setup();
    bookmarks.fetchTags.mockResolvedValue([{ name: 'work', count: 3, extra: false }]);

    await api.tag(['https://a.test/', 'https://b.test/'], ['WORK', 'Fresh']);

    expect(transactions.log).toEqual([
      ['Tag', { urls: ['https://a.test/', 'https://b.test/'], tags: ['work', 'Fresh'] }],
    ]);
  });

  it('points saved searches at a renamed tag in one step, whatever case they name it in', async () => {
    const { api, places, transactions, savedSearches, bookmarks } = setup();
    places.promiseBookmarksTree.mockResolvedValue({
      guid: ROOTS.tagsGuid,
      children: [{ guid: 'tagFolder001', title: 'work' }],
    });
    savedSearches.push(
      { url: 'place:tag=work', guid: 'query0000001', title: 'work' },
      { url: 'place:tag=Work&tag=home', guid: 'query0000002', title: 'Both' },
      { url: 'place:tag=other', guid: 'query0000003', title: 'Other' },
      { url: 'place:tag=WORK&sort=8&tag=x%20y', guid: 'query0000004', title: 'Caps' },
      { url: 'https://work.test/?tag=work', guid: 'notaquery001', title: 'Page' },
    );

    // A change of case alone moves the searches too, so a later rename still finds them.
    await api.renameTag('work', 'Work');
    expect(transactions.history).toHaveLength(1);
    expect(transactions.log.splice(0)).toEqual([
      ['EditTitle', { guid: 'tagFolder001', title: 'Work' }],
      ['EditUrl', { guid: 'query0000001', url: 'place:tag=Work' }],
      ['EditTitle', { guid: 'query0000001', title: 'Work' }],
      ['EditUrl', { guid: 'query0000002', url: 'place:tag=Work&tag=home' }],
      ['EditUrl', { guid: 'query0000004', url: 'place:tag=Work&sort=8&tag=x%20y' }],
    ]);

    // A rename into another tag's name merges under that tag's spelling.
    bookmarks.fetchTags.mockResolvedValue([{ name: 'Reading', count: 1, extra: false }]);
    await api.renameTag('Work', 'reading');
    expect(transactions.history).toHaveLength(2);
    expect(transactions.log).toEqual([
      ['EditUrl', { guid: 'query0000001', url: 'place:tag=Reading' }],
      ['EditTitle', { guid: 'query0000001', title: 'Reading' }],
      ['EditUrl', { guid: 'query0000002', url: 'place:tag=Reading&tag=home' }],
      ['EditUrl', { guid: 'query0000004', url: 'place:tag=Reading&sort=8&tag=x%20y' }],
      ['RenameTag', { oldTag: 'Work', tag: 'Reading' }],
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

  it("names the URL's keyword a new bookmark's keyword replaces, so the undo puts it back", async () => {
    const { api, keywords, transactions } = setup();
    // One keyword per URL and POST data: the new one replaces `w`, not the search keyword.
    await keywords.insert({ keyword: 'w', url: 'https://wiki.test/' });
    await keywords.insert({ keyword: 'ws', url: 'https://wiki.test/', postData: 'q=%s' });
    const bookmark = { parentGuid: ROOTS.menuGuid, type: 'bookmark', url: 'https://wiki.test/' };

    await api.create({ ...bookmark, keyword: 'Wiki' });
    await api.create({ ...bookmark, keyword: 'w' });
    await api.create({ ...bookmark, url: 'https://new.test/', keyword: 'n' });

    expect(transactions.log.filter(([name]) => name === 'EditKeyword')).toEqual([
      ['EditKeyword', { guid: 'created00001', keyword: 'wiki', oldKeyword: 'w' }],
      // The same keyword again needs no edit.
      ['EditKeyword', { guid: 'created00003', keyword: 'n' }],
    ]);
  });

  it('refuses a keyword another address has, or this one has already, rather than moving it', async () => {
    const { api, keywords, transactions } = setup();
    await keywords.insert({ keyword: 'theirs', url: 'https://b.test/' });
    await keywords.insert({ keyword: 'mine', url: 'https://a.test/' });
    await keywords.insert({ keyword: 'search', url: 'https://a.test/', postData: 'q=%s' });

    await expect(api.setKeyword(GUID_A, 'https://a.test/', 'theirs', 'mine')).rejects.toThrow(
      'belongs to another address',
    );
    await expect(api.setKeyword(GUID_A, 'https://a.test/', 'search', 'mine')).rejects.toThrow(
      'already has the keyword',
    );
    await expect(
      api.create({
        parentGuid: ROOTS.menuGuid,
        type: 'bookmark',
        url: 'https://c.test/',
        keyword: 'Theirs',
      }),
    ).rejects.toThrow('belongs to another address');
    expect(transactions.log).toEqual([]);
    expect(keywords.entries().map((entry) => entry.keyword)).toEqual(['theirs', 'mine', 'search']);
  });

  it('removes a keyword beyond Latin-1 outside the undo step, and says Undo will not bring it back', async () => {
    const { api, keywords, transactions } = setup();
    // Firefox took such keywords before Bento refused new ones.
    await keywords.insert({ keyword: '書', url: 'https://a.test/', postData: 'q=%s' });
    await keywords.insert({ keyword: 'ключ', url: 'https://a.test/' });

    expect(await api.setKeyword(GUID_A, 'https://a.test/', 'book', '書')).toBe('書');
    expect(await api.setKeyword(GUID_A, 'https://a.test/', null, 'ключ')).toBe('ключ');
    expect(keywords.remove.mock.calls).toEqual([['書'], ['ключ']]);
    // The new keyword keeps the POST data; no step names the old one, so Undo never puts it back.
    expect(transactions.log).toEqual([
      ['EditKeyword', { guid: GUID_A, keyword: 'book', postData: 'q=%s' }],
    ]);
    expect(await api.setKeyword(GUID_A, 'https://a.test/', 'two', 'book')).toBeNull();

    // A new bookmark's keyword would replace one, so that one has to go first.
    await keywords.insert({ keyword: 'ä書', url: 'https://w.test/' });
    await expect(
      api.create({
        parentGuid: ROOTS.menuGuid,
        type: 'bookmark',
        url: 'https://w.test/',
        keyword: 'w',
      }),
    ).rejects.toThrow('remove it first');
  });

  it('tags a new bookmark in the spelling Places has, so its undo keeps the tags URLs had', async () => {
    const { api, bookmarks, transactions } = setup();
    bookmarks.fetchTags.mockResolvedValue([{ name: 'work', count: 3, extra: false }]);
    await api.create({
      parentGuid: ROOTS.menuGuid,
      type: 'bookmark',
      url: 'https://a.test/',
      tags: ['WORK', 'Fresh'],
    });
    expect(transactions.log[0]![1]).toMatchObject({ tags: ['work', 'Fresh'] });
  });

  it('refuses the tags folder and a tag as the place for a node', async () => {
    const { api, bookmarks, transactions } = setup();
    const TAG = 'tagFolder001';
    bookmarks.fetch.mockImplementation(async (info) =>
      info === TAG || (info as { guid?: string }).guid === TAG
        ? { guid: TAG, parentGuid: ROOTS.tagsGuid, type: 2 }
        : null,
    );
    for (const parentGuid of [ROOTS.tagsGuid, TAG]) {
      await expect(api.create({ parentGuid, type: 'folder', title: 'F' })).rejects.toThrow('tag');
      await expect(
        api.createBookmarks(parentGuid, -1, [{ title: 'A', url: 'https://a.test/' }]),
      ).rejects.toThrow('tag');
      await expect(api.move([GUID_A], parentGuid, -1)).rejects.toThrow('tag');
      await expect(api.setDefaultFolder(parentGuid)).rejects.toThrow();
    }
    expect(transactions.log).toEqual([]);
  });

  it('retitles the tag folder for a change of case, which its undo puts back', async () => {
    const { api, places, transactions } = setup();
    places.promiseBookmarksTree.mockResolvedValue({
      guid: ROOTS.tagsGuid,
      children: [
        { guid: 'tagFolder001', title: 'bar' },
        { guid: 'tagFolder002', title: 'foo' },
      ],
    });

    await api.renameTag('foo', 'Foo');
    await api.renameTag('missing', 'MISSING');

    expect(places.promiseBookmarksTree).toHaveBeenCalledWith(ROOTS.tagsGuid);
    expect(transactions.log).toEqual([['EditTitle', { guid: 'tagFolder002', title: 'Foo' }]]);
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
    // A removal names its own step, read straight after it.
    const removalId = await api.remove([GUID_A]);
    const removed = await api.getUndoState();
    expect(removed.undoId).toBe(removalId);
    expect(removed.undoId).not.toBe(saved.undoId);
    expect(await api.remove([])).toBeNull();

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

  it('answers the open prompt prefs', async () => {
    const { api, prefs } = setup();

    expect(await api.getOpenOptions()).toEqual({ warnOnOpen: true, maxOpenBeforeWarn: 15 });
    prefs.set('browser.tabs.warnOnOpen', false);
    prefs.set('browser.tabs.maxOpenBeforeWarn', 40);
    expect(await api.getOpenOptions()).toEqual({ warnOnOpen: false, maxOpenBeforeWarn: 40 });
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

  it("puts back every keyword an undo of Bento's removal leaves out, unless another URL has it", async () => {
    const url = 'https://a.test/';
    const tree = { guid: GUID_A, type: PLACE, uri: url, keyword: 'k', index: 0 };
    const { api, bookmarks, addedListeners, keywords, fired, fire } = setup({ tree });
    await keywords.insert({ keyword: 'k', url });
    await keywords.insert({ keyword: 'ks', url, postData: 'q=%s' });
    await keywords.insert({ keyword: 'kp', url, postData: 'p=%s' });
    bookmarks.fetch.mockResolvedValue({ guid: GUID_A, lastModified: new Date(MS) });
    api.onChanged.register(fire);

    await api.remove([GUID_A]);
    // Places drops a URL's keywords with its last bookmark; its undo brings back the first, and
    // meanwhile another URL took `kp`.
    for (const keyword of ['k', 'ks', 'kp']) await keywords.remove(keyword);
    await keywords.insert({ keyword: 'k', url });
    await keywords.insert({ keyword: 'kp', url: 'https://other.test/', postData: 'p=%s' });
    addedListeners[0]!.listener([
      { type: 'bookmark-added', guid: GUID_A, itemType: 1, url, dateAdded: MS, isTagging: false },
    ]);
    await settle();

    expect(keywords.entries().filter((entry) => entry.url === url)).toEqual([
      { keyword: 'k', url, postData: null },
      { keyword: 'ks', url, postData: 'q=%s' },
    ]);
    expect(fired).toMatchObject([
      { kind: 'added', keywords: [{ keyword: 'k' }, { keyword: 'ks', postData: 'q=%s' }] },
    ]);
  });

  it('puts the keywords back on every undo of the removal, also after a redo', async () => {
    const url = 'https://a.test/';
    const tree = { guid: GUID_A, type: PLACE, uri: url, keyword: 'k', index: 0 };
    const { api, bookmarks, addedListeners, keywords, fire } = setup({ tree });
    await keywords.insert({ keyword: 'k', url });
    await keywords.insert({ keyword: 'ks', url, postData: 'q=%s' });
    bookmarks.fetch.mockResolvedValue({ guid: GUID_A, lastModified: new Date(MS) });
    api.onChanged.register(fire);
    // What Places does: the removal (or its redo) drops every keyword, the undo brings back one.
    const dropAndUndo = async () => {
      for (const { keyword } of keywords.entries()) await keywords.remove(keyword);
      await keywords.insert({ keyword: 'k', url });
      addedListeners[0]!.listener([
        { type: 'bookmark-added', guid: GUID_A, itemType: 1, url, dateAdded: MS, isTagging: false },
      ]);
      await settle();
    };

    await api.remove([GUID_A]);
    await dropAndUndo();
    expect(keywords.entries().map((entry) => entry.keyword)).toEqual(['k', 'ks']);

    // Redo, then Undo again.
    await dropAndUndo();
    expect(keywords.entries().map((entry) => entry.keyword)).toEqual(['k', 'ks']);
  });

  it("puts back only what the removal being undone kept, not an older removal's", async () => {
    const url = 'https://a.test/';
    const tree = { guid: GUID_A, type: PLACE, uri: url, keyword: 'k', index: 0 };
    const { api, bookmarks, addedListeners, keywords, fire, transactions } = setup({ tree });
    await keywords.insert({ keyword: 'k', url });
    await keywords.insert({ keyword: 'ks', url, postData: 'q=%s' });
    bookmarks.fetch.mockResolvedValue({ guid: GUID_A, lastModified: new Date(MS) });
    api.onChanged.register(fire);
    const undone = async () => {
      for (const { keyword } of keywords.entries()) await keywords.remove(keyword);
      await keywords.insert({ keyword: 'k', url });
      addedListeners[0]!.listener([
        { type: 'bookmark-added', guid: GUID_A, itemType: 1, url, dateAdded: MS, isTagging: false },
      ]);
      await settle();
    };

    // Bento's removal, undone; then the user drops `ks` and removes the bookmark again.
    await api.remove([GUID_A]);
    await api.undo(null);
    await undone();
    await keywords.remove('ks');
    await api.remove([GUID_A]);
    await api.undo(null);
    await undone();
    expect(keywords.entries().map((entry) => entry.keyword)).toEqual(['k']);

    // A removal made in the Library, then undone there: Bento kept nothing for that step.
    await keywords.insert({ keyword: 'ks', url, postData: 'q=%s' });
    await api.remove([GUID_A]);
    await transactions.batch([
      () => ({ name: 'Remove', input: { guids: [GUID_A] }, transact: async () => undefined }),
    ]);
    await undone();
    expect(keywords.entries().map((entry) => entry.keyword)).toEqual(['k']);
  });

  it('forgets what a removal kept once a restore cleared the undo history', async () => {
    const url = 'https://a.test/';
    const tree = { guid: GUID_A, type: PLACE, uri: url, keyword: 'k', index: 0 };
    const env = setup({ tree });
    await env.keywords.insert({ keyword: 'k', url });
    await env.keywords.insert({ keyword: 'ks', url, postData: 'q=%s' });
    env.bookmarks.fetch.mockResolvedValue({ guid: GUID_A, lastModified: new Date(MS) });
    env.api.onChanged.register(env.fire);
    await env.api.remove([GUID_A]);

    env.files.set(
      '/profile/bookmarkbackups/bookmarks-2026-12-01.json',
      JSON.stringify(backupTree()),
    );
    await env.api.restore(true, 'bookmarks-2026-12-01.json', null, null);
    for (const { keyword } of env.keywords.entries()) await env.keywords.remove(keyword);
    env.addedListeners[0]!.listener([
      { type: 'bookmark-added', guid: GUID_A, itemType: 1, url, dateAdded: MS, isTagging: false },
    ]);
    await settle();
    expect(env.keywords.entries()).toEqual([]);
  });

  it('reads a burst of additions back as one resync, still putting back what removals lost', async () => {
    const url = 'https://a.test/';
    const tree = { guid: GUID_A, type: PLACE, uri: url, keyword: 'k', index: 0 };
    const { api, bookmarks, addedListeners, keywords, fired, fire } = setup({ tree });
    await keywords.insert({ keyword: 'k', url });
    api.onChanged.register(fire);
    await api.remove([GUID_A]);
    await keywords.remove('k');
    const now = vi.spyOn(Date, 'now').mockReturnValue(MS);

    const added = (guid: string) => ({
      type: 'bookmark-added',
      guid,
      itemType: 1,
      url: guid === GUID_A ? url : `https://${guid}.test/`,
      dateAdded: MS,
      isTagging: false,
    });
    const others = Array.from({ length: 51 }, (_, at) =>
      added(`added${String(at).padStart(7, '0')}`),
    );
    // An undo of a large removal: one bookmark per notification, the remembered one late.
    for (const event of [...others.slice(0, 50), added(GUID_A), others[50]!]) {
      addedListeners[0]!.listener([event]);
    }
    await settle();

    const kinds = fired.map((payload) => (payload as { kind: string }).kind);
    expect(kinds).toEqual([...Array.from({ length: 50 }, () => 'added'), 'resync']);
    expect(bookmarks.fetch).toHaveBeenCalledTimes(50);
    expect(keywords.entries()).toEqual([{ keyword: 'k', url, postData: null }]);

    // After a pause each addition is looked up again.
    now.mockReturnValue(MS + 600);
    addedListeners[0]!.listener([others[0]!]);
    await settle();
    expect(fired.at(-1)).toMatchObject({ kind: 'added', guid: others[0]!.guid });
    now.mockRestore();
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

describe('clipboard', () => {
  const FOLDER = 'folderFFFFFF';
  const MENU_ITEM = 'menuItem0001';

  /** The toolbar holds bookmark A and a folder; the menu a bookmark. */
  function clipboardSetup() {
    const env = setup();
    const items: Record<string, { guid: string; parentGuid: string; type: number }> = {
      [GUID_A]: { guid: GUID_A, parentGuid: ROOTS.toolbarGuid, type: 1 },
      [FOLDER]: { guid: FOLDER, parentGuid: ROOTS.toolbarGuid, type: 2 },
      [MENU_ITEM]: { guid: MENU_ITEM, parentGuid: ROOTS.menuGuid, type: 1 },
      [ROOTS.toolbarGuid]: { guid: ROOTS.toolbarGuid, parentGuid: ROOTS.rootGuid, type: 2 },
      [ROOTS.menuGuid]: { guid: ROOTS.menuGuid, parentGuid: ROOTS.rootGuid, type: 2 },
    };
    env.bookmarks.fetch.mockImplementation(async (info) => {
      const guid = typeof info === 'string' ? info : (info as { guid: string }).guid;
      return items[guid] ?? null;
    });
    env.folders.set(ROOTS.toolbarGuid, [
      {
        bookmarkGuid: GUID_A,
        title: 'Example',
        uri: 'https://example.com/',
        parentGuid: ROOTS.toolbarGuid,
        type: PLACE,
      },
      { bookmarkGuid: FOLDER, title: 'Folder', parentGuid: ROOTS.toolbarGuid, type: CONTAINER },
    ]);
    return env;
  }

  const lastTransfer = (env: ReturnType<typeof setup>) => {
    const [items, ip, doCopy] = env.placesUI.handleTransferItems.mock.calls.at(-1)!;
    return {
      items,
      ip: ip as { guid: string; isTag: boolean; getIndex(): Promise<number> },
      doCopy,
    };
  };

  it('copies in the Library flavours and pastes them back as a copy, as one step', async () => {
    const env = clipboardSetup();
    await env.api.copy([GUID_A, FOLDER], false);

    expect(env.clipboard.flavors()).toEqual([PLACE, URL_TYPE, HTML_TYPE, TEXT_TYPE, ACTION_TYPE]);
    expect(env.clipboard.get(ACTION_TYPE)).toBe(`copy,${PROFILE}`);
    expect(env.clipboard.get(TEXT_TYPE)).toBe('https://example.com/\nFolder');
    expect(env.opened.every((root) => !root.containerOpen)).toBe(true);
    expect(await env.api.canPaste()).toBe(true);

    const result = await env.api.paste(ROOTS.menuGuid, 2);
    const { items, ip, doCopy } = lastTransfer(env);
    expect(items).toEqual([
      {
        type: PLACE,
        uri: 'https://example.com/',
        title: 'Example',
        itemGuid: GUID_A,
        parentGuid: ROOTS.toolbarGuid,
        instanceId: INSTANCE,
      },
      {
        type: CONTAINER,
        title: 'Folder',
        itemGuid: FOLDER,
        parentGuid: ROOTS.toolbarGuid,
        instanceId: INSTANCE,
      },
    ]);
    expect([ip.guid, ip.isTag, await ip.getIndex(), doCopy]).toEqual([
      ROOTS.menuGuid,
      false,
      2,
      true,
    ]);
    expect(result).toEqual({
      guids: ['pasted000001', 'pasted000002'],
      invalid: [],
      cut: false,
      cleared: false,
      undoId: (await env.api.getUndoState()).undoId,
    });
    expect(result.undoId).not.toBeNull();
    // A copy pastes again.
    expect(env.clipboard.get(ACTION_TYPE)).toBe(`copy,${PROFILE}`);
  });

  it('moves a cut on the first paste and pastes nothing the second time', async () => {
    const env = clipboardSetup();
    env.api.onChanged.register(env.fire);
    await env.api.copy([GUID_A], true);
    expect(env.clipboard.get(ACTION_TYPE)).toBe(`cut,${PROFILE}`);

    expect(await env.api.paste(ROOTS.menuGuid, -1)).toMatchObject({
      guids: [GUID_A],
      invalid: [],
      cut: true,
      cleared: true,
    });
    expect(lastTransfer(env).doCopy).toBe(false);
    expect(env.clipboard.flavors()).toEqual(['text/x-moz-place-empty']);
    expect(await env.api.canPaste()).toBe(false);
    await settle();
    expect(env.fired).toEqual([{ kind: 'clipboard' }]);

    expect(await env.api.paste(ROOTS.menuGuid, -1)).toEqual({
      guids: [],
      invalid: [],
      cut: false,
      cleared: false,
      undoId: null,
    });
    expect(env.placesUI.handleTransferItems).toHaveBeenCalledTimes(1);
  });

  it('leaves what was copied during a slow paste, and the clipboard of a paste that moved nothing', async () => {
    const env = clipboardSetup();
    await env.api.copy([GUID_A], true);
    // Something else is copied while the paste runs.
    env.placesUI.handleTransferItems.mockImplementationOnce(async () => {
      env.clipboard.put({ [TEXT_TYPE]: 'copied meanwhile' });
      return [GUID_A];
    });
    expect(await env.api.paste(ROOTS.menuGuid, -1)).toMatchObject({
      guids: [GUID_A],
      cut: true,
      cleared: false,
    });
    expect(env.clipboard.get(TEXT_TYPE)).toBe('copied meanwhile');

    // The same nodes cut again while the paste runs: the same bytes, but a new cut, which stays.
    await env.api.copy([GUID_A], true);
    env.placesUI.handleTransferItems.mockImplementationOnce(async () => {
      await env.api.copy([GUID_A], true);
      return [GUID_A];
    });
    expect(await env.api.paste(ROOTS.menuGuid, -1)).toMatchObject({ cut: true, cleared: false });
    expect(env.clipboard.get(ACTION_TYPE)).toBe(`cut,${PROFILE}`);

    // A cut that moved nothing can still be pasted.
    await env.api.copy([GUID_A], true);
    env.placesUI.handleTransferItems.mockImplementationOnce(async () => []);
    expect(await env.api.paste(ROOTS.menuGuid, -1)).toMatchObject({ guids: [], cut: true });
    expect(env.clipboard.get(ACTION_TYPE)).toBe(`cut,${PROFILE}`);
  });

  it("pastes another profile's cut as a copy", async () => {
    const env = clipboardSetup();
    env.clipboard.put({
      [PLACE]: JSON.stringify({
        type: PLACE,
        uri: 'https://a.test/',
        title: 'A',
        itemGuid: GUID_A,
      }),
      [ACTION_TYPE]: 'cut,other.default',
    });
    expect((await env.api.paste(ROOTS.menuGuid, 0)).cut).toBe(false);
    expect(lastTransfer(env).doCopy).toBe(true);
    expect(env.clipboard.flavors()).toContain(PLACE);
  });

  it('pastes plain-text lines and URL pairs as new bookmarks, listing what is not a URL', async () => {
    const env = clipboardSetup();
    env.clipboard.put({
      [TEXT_TYPE]: 'https://a.test/\n# a comment\nnot a url\n\nhttps://b.test/\nplace:sort=8',
    });
    expect(await env.api.canPaste()).toBe(true);
    const result = await env.api.paste(ROOTS.menuGuid, -1);
    expect(lastTransfer(env).items).toEqual([
      { type: URL_TYPE, uri: 'https://a.test/', title: 'https://a.test/' },
      { type: URL_TYPE, uri: 'https://b.test/', title: 'https://b.test/' },
    ]);
    expect(lastTransfer(env).doCopy).toBe(true);
    expect(result.invalid).toEqual(['not a url']);

    env.clipboard.put({ [URL_TYPE]: 'https://c.test/\nSee C', [TEXT_TYPE]: 'ignored' });
    await env.api.paste(ROOTS.menuGuid, -1);
    expect(lastTransfer(env).items).toEqual([
      { type: URL_TYPE, uri: 'https://c.test/', title: 'See C' },
    ]);
  });

  it('drops clipboard items it cannot trust before pasting', async () => {
    const env = clipboardSetup();
    const blob = [
      { type: CONTAINER, title: 'Foreign folder', itemGuid: FOLDER, instanceId: 'elsewhere' },
      { type: PLACE, uri: 'not a url', title: 'Broken' },
      { type: 'text/x-evil', uri: 'https://evil.test/' },
      { type: PLACE, uri: 'https://ok.test/', title: 7 },
      { type: PLACE, uri: 'https://ok.test/', title: 'Ok', itemGuid: '../../etc', extra: 'x' },
      5,
    ]
      .map((entry) => JSON.stringify(entry))
      .join(',');
    env.clipboard.put({ [PLACE]: blob });
    const result = await env.api.paste(ROOTS.menuGuid, -1);
    expect(lastTransfer(env).items).toEqual([
      { type: PLACE, uri: 'https://ok.test/', title: 'Ok' },
    ]);
    expect(result.invalid).toEqual([
      'Foreign folder',
      'not a url',
      'https://evil.test/',
      'https://ok.test/',
      '',
    ]);

    env.clipboard.put({ [PLACE]: '{"type": ' });
    await expect(env.api.paste(ROOTS.menuGuid, -1)).rejects.toThrow('no bookmarks');
    env.clipboard.put({ [TEXT_TYPE]: 'x'.repeat(16 * 1024 * 1024 + 1) });
    await expect(env.api.paste(ROOTS.menuGuid, -1)).rejects.toThrow('too much');
    expect(env.placesUI.handleTransferItems).toHaveBeenCalledTimes(1);
  });

  it('reports when anything else takes the clipboard from a cut', async () => {
    const env = clipboardSetup();
    env.api.onChanged.register(env.fire);
    await env.api.copy([GUID_A], true);
    await env.api.copy([GUID_A], true); // a newer cut replaces it quietly
    await settle();
    expect(env.fired).toEqual([]);
    env.clipboard.put({ [TEXT_TYPE]: 'from another app' });
    await settle();
    expect(env.fired).toEqual([{ kind: 'clipboard' }]);
  });

  it('refuses roots, unknown nodes and targets that are not folders', async () => {
    const env = clipboardSetup();
    await expect(env.api.copy([ROOTS.toolbarGuid], false)).rejects.toThrow('root');
    await expect(env.api.copy(['missing00000'], false)).rejects.toThrow('does not exist');
    await expect(env.api.copy([], false)).rejects.toThrow('empty');
    env.clipboard.put({ [TEXT_TYPE]: 'https://a.test/' });
    await expect(env.api.paste(ROOTS.rootGuid, -1)).rejects.toThrow('nothing can be pasted');
    await expect(env.api.paste(ROOTS.tagsGuid, -1)).rejects.toThrow('nothing can be pasted');
    await expect(env.api.paste(GUID_A, -1)).rejects.toThrow('existing folder');
    expect(env.placesUI.handleTransferItems).not.toHaveBeenCalled();
    expect(env.clipboard.flavors()).toEqual([TEXT_TYPE]);
  });
});

describe('files', () => {
  const WINDOW = 1;
  const PRIVATE = 9;
  // The copy of the checked bytes a restore imports.
  const STAGED = expect.stringMatching(/^\/profile\/bento-restore-\d+\.json$/);

  it('exports to and imports from the HTML file the dialog picks, over the window that asked', async () => {
    const env = setup();
    env.picker.answer = '/Users/me/Desktop/saved.html';
    expect(await env.api.exportHtml(WINDOW)).toBe('done');
    expect(env.picker.shown[0]).toEqual({
      title: '[places-bookmarks-export]',
      mode: 1,
      window: WINDOW,
      filters: [2],
      defaultString: 'bookmarks.html',
    });
    expect(env.htmlUtils.exportToFile).toHaveBeenCalledWith('/Users/me/Desktop/saved.html');

    expect(await env.api.importHtml(WINDOW)).toBe('done');
    expect(env.picker.shown[1]).toMatchObject({ title: '[places-bookmarks-import]', mode: 0 });
    expect(env.htmlUtils.importFromURL).toHaveBeenCalledWith('file:///Users/me/Desktop/saved.html');

    env.picker.answer = null;
    expect(await env.api.importHtml(WINDOW)).toBe('cancelled');
    expect(env.htmlUtils.importFromURL).toHaveBeenCalledTimes(1);
  });

  it('shows no dialog over a private window, a window that is gone, or none named', async () => {
    const env = setup();
    await expect(env.api.importHtml(PRIVATE)).rejects.toThrow('private');
    await expect(env.api.exportHtml(42)).rejects.toThrow('gone');
    await expect(env.api.backup(undefined)).rejects.toThrow('windowId');
    await expect(env.api.openMigrationWizard(PRIVATE)).rejects.toThrow('private');
    expect(env.picker.shown).toEqual([]);
    expect(env.migration.showMigrationWizard).not.toHaveBeenCalled();
  });

  it('answers failed when Firefox cannot read the file, and refuses a file that is too big', async () => {
    const env = setup();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    env.picker.answer = '/Users/me/missing.html';
    expect(await env.api.importHtml(WINDOW)).toBe('failed');
    env.files.set('/Users/me/huge.html', '');
    env.picker.answer = '/Users/me/huge.html';
    env.stat.mockResolvedValueOnce({ type: 'regular', size: 300 * 1024 * 1024 });
    expect(await env.api.importHtml(WINDOW)).toBe('failed');
    expect(env.htmlUtils.importFromURL).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it('shows one file dialog at a time', async () => {
    const env = setup();
    env.picker.pending = () => {};
    const first = env.api.exportHtml(WINDOW);
    await settle();
    expect(await env.api.importHtml(WINDOW)).toBe('busy');
    env.picker.pending();
    expect(await first).toBe('done');
  });

  it('refuses a restore without confirmation, and restores a named backup', async () => {
    const env = setup();
    for (const confirmed of [false, undefined, 'true']) {
      await expect(env.api.restore(confirmed, null, null, null)).rejects.toThrow('confirmed');
    }
    await expect(env.api.restore(true, 'bookmarks-2026-11-01.json', null, null)).rejects.toThrow(
      'no automatic',
    );
    await expect(env.api.restore(true, '../places.sqlite', null, null)).rejects.toThrow(
      'file name',
    );
    expect(env.jsonUtils.importFromFile).not.toHaveBeenCalled();

    // The steps before a restore name nodes it replaced: the stack is cleared.
    env.files.set(
      '/profile/bookmarkbackups/bookmarks-2026-12-01.json',
      JSON.stringify(backupTree()),
    );
    await env.api.sortByName(ROOTS.menuGuid);
    expect(await env.api.restore(true, 'bookmarks-2026-12-01.json', null, null)).toBe('done');
    expect(env.jsonUtils.importFromFile).toHaveBeenLastCalledWith(STAGED, { replace: true });
    expect(await env.api.getUndoState()).toEqual({ canUndo: false, canRedo: false, undoId: null });
    // The staged copy and the safety backup are gone once the restore is done.
    expect([...env.files.keys()].filter((path) => path.startsWith('/profile/bento-'))).toEqual([]);
  });

  it('picks a restore file first, checks it is a backup, and restores it only by its token', async () => {
    const env = setup();
    const path = '/Users/me/Desktop/old.jsonlz4';
    env.files.set(path, JSON.stringify(backupTree()));
    env.picker.answer = path;

    const choice = await env.api.chooseRestoreFile(WINDOW);
    expect(choice).toEqual({
      outcome: 'picked',
      file: { token: expect.any(String), name: 'old.jsonlz4' },
    });
    expect(env.picker.shown[0]).toMatchObject({
      title: '[places-bookmarks-restore-title]',
      mode: 0,
      window: WINDOW,
      filters: [['[places-bookmarks-restore-filter-name]', '*.json;*.jsonlz4'], 1],
      displayDirectory: '/Users/me/Desk',
    });
    expect(env.jsonUtils.importFromFile).not.toHaveBeenCalled();

    const token = choice.file!.token;
    // Another window, or another token, restores nothing.
    await expect(env.api.restore(true, null, token, 2)).rejects.toThrow('not picked');
    await expect(env.api.restore(true, null, 'file-999', WINDOW)).rejects.toThrow('not picked');
    expect(await env.api.restore(true, null, token, WINDOW)).toBe('done');
    expect(env.jsonUtils.importFromFile).toHaveBeenCalledWith(STAGED, { replace: true });
    // A token restores once.
    await expect(env.api.restore(true, null, token, WINDOW)).rejects.toThrow('not picked');

    env.picker.answer = '/Users/me/Desktop/bookmarks.html';
    expect(await env.api.chooseRestoreFile(WINDOW)).toEqual({ outcome: 'unsupportedFile' });
    env.picker.answer = null;
    expect(await env.api.chooseRestoreFile(WINDOW)).toEqual({ outcome: 'cancelled' });
  });

  it('refuses a JSON file that is not a bookmarks backup before anything is erased', async () => {
    const env = setup();
    const notBackups: Record<string, unknown> = {
      'settings.json': { theme: 'dark' },
      'array.json': [1, 2],
      'unknown-roots.json': { children: [{ guid: 'zzzzzzzzzzzz', children: [] }] },
      'tags-only.json': { children: [{ root: 'tagsFolder', children: [] }] },
      'bad-entry.json': {
        children: [{ root: 'toolbarFolder', type: CONTAINER, children: [{ type: PLACE }] }],
      },
      'odd-type.json': {
        children: [{ guid: ROOTS.menuGuid, type: CONTAINER, children: [{ type: 'livemark' }] }],
      },
    };
    for (const [name, json] of Object.entries(notBackups)) {
      env.files.set(`/Users/me/${name}`, JSON.stringify(json));
      env.picker.answer = `/Users/me/${name}`;
      expect(await env.api.chooseRestoreFile(WINDOW)).toEqual({ outcome: 'invalidFile' });
    }
    env.files.set('/Users/me/broken.json', '{"children": [');
    env.picker.answer = '/Users/me/broken.json';
    expect(await env.api.chooseRestoreFile(WINDOW)).toEqual({ outcome: 'invalidFile' });

    // A file changed after the pick is checked again just before the restore.
    const path = '/Users/me/swapped.json';
    env.files.set(path, JSON.stringify(backupTree()));
    env.picker.answer = path;
    const { file } = await env.api.chooseRestoreFile(WINDOW);
    env.files.set(path, JSON.stringify({ theme: 'dark' }));
    await env.api.sortByName(ROOTS.menuGuid);
    expect(await env.api.restore(true, null, file!.token, WINDOW)).toBe('invalidFile');
    expect(env.jsonUtils.importFromFile).not.toHaveBeenCalled();
    expect((await env.api.getUndoState()).canUndo).toBe(true);
  });

  it('takes the backups older Firefox versions and plain Firefox write', async () => {
    const env = setup();
    const old = {
      type: CONTAINER,
      root: 'placesRoot',
      children: [
        // Roots named by `root` only, an empty root, and the mobile root by its annotation.
        { type: CONTAINER, root: 'bookmarksMenuFolder', children: [] },
        {
          type: CONTAINER,
          root: 'toolbarFolder',
          children: [
            { type: PLACE, uri: 'https://a.test/', title: 'A' },
            { type: SEPARATOR },
            { type: CONTAINER, title: 'F', children: [{ type: PLACE, uri: 'place:sort=8' }] },
          ],
        },
        { type: CONTAINER, annos: [{ name: 'mobile/bookmarksRoot' }], children: [] },
        { type: CONTAINER, root: 'tagsFolder', children: [{ type: 'whatever' }] },
      ],
    };
    env.files.set('/Users/me/old.json', JSON.stringify(old));
    env.picker.answer = '/Users/me/old.json';
    expect((await env.api.chooseRestoreFile(WINDOW)).outcome).toBe('picked');
    // An empty backup is one: restoring it leaves no bookmarks, as in Firefox.
    env.files.set('/Users/me/empty.json', JSON.stringify(backupTree([], true)));
    env.picker.answer = '/Users/me/empty.json';
    expect((await env.api.chooseRestoreFile(WINDOW)).outcome).toBe('picked');
  });

  it('keeps the keywords Firefox leaves out of a backup, and puts them back on a restore', async () => {
    const env = setup();
    await env.keywords.insert({ keyword: 'w', url: 'https://wiki.test/' });
    await env.keywords.insert({ keyword: 'ws', url: 'https://wiki.test/', postData: 'q=%s' });
    await env.keywords.insert({ keyword: 'one', url: 'https://one.test/' });
    const path = '/Users/me/Desktop/bookmarks-2026-12-07.json';
    env.picker.answer = path;

    expect(await env.api.backup(WINDOW)).toBe('done');
    const saved = JSON.parse(env.files.get(path)!);
    // Firefox's tree as it was, plus every keyword of a URL with more than one.
    expect(saved.children).toEqual(backupTree(env.keywords.entries()).children);
    expect(saved.bento).toEqual({
      keywords: [
        { url: 'https://wiki.test/', keyword: 'w' },
        { url: 'https://wiki.test/', keyword: 'ws', postData: 'q=%s' },
      ],
    });

    // The restore erases the keywords and brings back the first of each URL.
    for (const { keyword } of env.keywords.entries()) await env.keywords.remove(keyword);
    env.jsonUtils.importFromFile.mockImplementationOnce(async () => {
      await env.keywords.insert({ keyword: 'w', url: 'https://wiki.test/' });
      await env.keywords.insert({ keyword: 'taken', url: 'https://one.test/', postData: 'x' });
      return 2;
    });
    env.bookmarks.fetch.mockImplementation(async (info) =>
      (info as { url?: string }).url ? { guid: GUID_A } : null,
    );
    saved.bento.keywords.push(
      { url: 'https://one.test/', keyword: 'taken' },
      { url: 'https://evil.test/', keyword: '書' },
      { url: 'not a url', keyword: 'x' },
      'junk',
    );
    env.files.set(path, JSON.stringify(saved));
    const { file } = await env.api.chooseRestoreFile(WINDOW);
    expect(await env.api.restore(true, null, file!.token, WINDOW)).toBe('done');
    expect(env.keywords.entries()).toEqual([
      { keyword: 'w', url: 'https://wiki.test/', postData: null },
      { keyword: 'taken', url: 'https://one.test/', postData: 'x' },
      { keyword: 'ws', url: 'https://wiki.test/', postData: 'q=%s' },
    ]);
  });

  it("writes Firefox's backup untouched when no URL has a second keyword", async () => {
    const env = setup();
    await env.keywords.insert({ keyword: 'one', url: 'https://one.test/' });
    env.picker.answer = '/Users/me/Desktop/b.json';
    expect(await env.api.backup(WINDOW)).toBe('done');
    expect(JSON.parse(env.files.get('/Users/me/Desktop/b.json')!)).not.toHaveProperty('bento');
  });

  it('lists the automatic backups and backs up to the file the dialog picks', async () => {
    const env = setup();
    expect(await env.api.listBackups()).toEqual([
      {
        name: 'bookmarks-2026-12-06_42_aaaaaaaaaaaaaaaaaaaaaaaa.jsonlz4',
        date: Date.UTC(2026, 11, 6),
        count: 42,
        size: 1_000,
      },
      { name: 'bookmarks-2026-12-01.json', date: Date.UTC(2026, 11, 1), count: null, size: 1_000 },
    ]);

    env.picker.answer = '/Users/me/Desktop/bookmarks-2026-12-07.json';
    expect(await env.api.backup(WINDOW)).toBe('done');
    expect(env.backups.saveBookmarksToJSONFile).toHaveBeenCalledWith(
      '/Users/me/Desktop/bookmarks-2026-12-07.json',
    );
    expect(env.picker.shown[0]).toMatchObject({
      mode: 1,
      defaultString: 'bookmarks-2026-12-07.json',
      defaultExtension: 'json',
      displayDirectory: '/Users/me/Desk',
    });
  });

  it("opens Firefox's migration wizard from the Library entry point, over the asking window", async () => {
    const env = setup();
    await env.api.openMigrationWizard(WINDOW);
    // As a dialog over the window's tab: about:preferences opens in the most recent window.
    expect(env.migration.showMigrationWizard).toHaveBeenCalledWith(env.windows.get(WINDOW), {
      entrypoint: 'places',
      tabModal: true,
    });
  });
});

describe('restore safety', () => {
  const WINDOW = 1;
  const BACKUP = '/Users/me/Desktop/backup.json';
  const SAFETY = /^\/profile\/bento-restore-safety-\d+\.json$/;

  /** Picks `backup` (written to BACKUP) for a restore; resolves to its token. */
  async function pick(env: ReturnType<typeof setup>, backup: unknown) {
    env.files.set(BACKUP, JSON.stringify(backup));
    env.picker.answer = BACKUP;
    const choice = await env.api.chooseRestoreFile(WINDOW);
    expect(choice.outcome).toBe('picked');
    return choice.file!.token;
  }

  const kept = (env: ReturnType<typeof setup>) =>
    [...env.files.keys()].filter((path) => path.startsWith('/profile/bento-'));

  it('reads the confirmed file once and restores those bytes, after saving what is there', async () => {
    const env = setup();
    const token = await pick(env, backupTree());
    env.io.readUTF8.mockClear();
    const imported: string[] = [];
    env.jsonUtils.importFromFile.mockImplementationOnce(async (path) => {
      // The file changes on disk after the read: the restore takes what it read.
      env.files.set(BACKUP, JSON.stringify({ theme: 'dark' }));
      imported.push(env.files.get(path)!);
      return 2;
    });
    expect(await env.api.restore(true, null, token, WINDOW)).toBe('done');
    expect(env.io.readUTF8.mock.calls.filter(([path]) => path === BACKUP)).toHaveLength(1);
    expect(imported).toEqual([JSON.stringify(backupTree())]);
    // The safety backup was written before the import and deleted after it.
    const order = [
      env.jsonUtils.exportToFile.mock.invocationCallOrder[0]!,
      env.jsonUtils.importFromFile.mock.invocationCallOrder[0]!,
    ];
    expect(order[0]).toBeLessThan(order[1]!);
    expect(env.jsonUtils.exportToFile.mock.calls[0]![0]).toMatch(SAFETY);
    expect(kept(env)).toEqual([]);
  });

  it('puts the bookmarks back when the import brings none from a backup that has some', async () => {
    const env = setup();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await env.keywords.insert({ keyword: 'w', url: 'https://wiki.test/' });
    await env.keywords.insert({ keyword: 'ws', url: 'https://wiki.test/', postData: 'q=%s' });
    env.bookmarks.fetch.mockImplementation(async (info) =>
      (info as { url?: string }).url ? { guid: GUID_A } : null,
    );
    const token = await pick(env, backupTree());
    // Firefox erases, then skips every entry (a sole bookmark with a numeric title).
    env.jsonUtils.importFromFile.mockImplementationOnce(async () => {
      for (const { keyword } of env.keywords.entries()) await env.keywords.remove(keyword);
      return 0;
    });
    env.jsonUtils.importFromFile.mockImplementationOnce(async () => {
      await env.keywords.insert({ keyword: 'w', url: 'https://wiki.test/' });
      return 2;
    });
    expect(await env.api.restore(true, null, token, WINDOW)).toBe('failed');
    const calls = env.jsonUtils.importFromFile.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]![0]).toMatch(SAFETY);
    expect(calls[1]![1]).toEqual({ replace: true });
    // Every keyword the safety backup kept is back, and the safety file is gone.
    expect(env.keywords.entries().map((entry) => entry.keyword)).toEqual(['w', 'ws']);
    expect(kept(env)).toEqual([]);
    expect(await env.api.getUndoState()).toEqual({ canUndo: false, canRedo: false, undoId: null });
    errors.mockRestore();
  });

  it('puts the bookmarks back when the import throws half way, and keeps them if that fails', async () => {
    const env = setup();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let token = await pick(env, backupTree());
    env.jsonUtils.importFromFile.mockRejectedValueOnce(new Error('tags is not a string'));
    expect(await env.api.restore(true, null, token, WINDOW)).toBe('failed');
    expect(env.jsonUtils.importFromFile.mock.calls[1]![0]).toMatch(SAFETY);
    expect(kept(env)).toEqual([]);

    // Putting them back fails too: the safety backup stays, named in the console.
    token = await pick(env, backupTree());
    env.jsonUtils.importFromFile.mockRejectedValueOnce(new Error('tags is not a string'));
    env.jsonUtils.importFromFile.mockRejectedValueOnce(new Error('disk full'));
    expect(await env.api.restore(true, null, token, WINDOW)).toBe('failed');
    expect(kept(env)).toEqual([expect.stringMatching(SAFETY)]);
    expect(String(errors.mock.calls.at(-1)![0])).toContain(kept(env)[0]);
    errors.mockRestore();
  });

  it('restores an empty backup, and changes nothing when the safety backup cannot be written', async () => {
    const env = setup();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let token = await pick(env, backupTree([], true));
    expect(await env.api.restore(true, null, token, WINDOW)).toBe('done');

    token = await pick(env, backupTree());
    env.jsonUtils.exportToFile.mockRejectedValueOnce(new Error('disk full'));
    env.jsonUtils.importFromFile.mockClear();
    expect(await env.api.restore(true, null, token, WINDOW)).toBe('failed');
    expect(env.jsonUtils.importFromFile).not.toHaveBeenCalled();
    expect(kept(env)).toEqual([]);
    errors.mockRestore();
  });

  it('runs one restore at a time', async () => {
    const env = setup();
    const first = await pick(env, backupTree());
    let finish = () => {};
    env.jsonUtils.importFromFile.mockImplementationOnce(
      () => new Promise<number>((resolve) => (finish = () => resolve(2))),
    );
    const running = env.api.restore(true, null, first, WINDOW);
    await vi.waitFor(() => expect(env.jsonUtils.importFromFile).toHaveBeenCalled());
    const second = await pick(env, backupTree());
    expect(await env.api.restore(true, null, second, WINDOW)).toBe('busy');
    finish();
    expect(await running).toBe('done');
  });

  it('refuses a backup with more extra keywords than a restore takes', async () => {
    const env = setup();
    const many = Array.from({ length: 100_001 }, (_, at) => ({
      url: 'https://wiki.test/',
      keyword: `k${at}`,
    }));
    env.files.set(BACKUP, JSON.stringify({ ...backupTree(), bento: { keywords: many } }));
    env.picker.answer = BACKUP;
    expect(await env.api.chooseRestoreFile(WINDOW)).toEqual({ outcome: 'invalidFile' });
  });

  it('writes a backup named .jsonlz4 compressed, as Firefox and Bento read it back', async () => {
    const env = setup();
    env.picker.answer = '/Users/me/Desktop/b.jsonlz4';
    expect(await env.api.backup(WINDOW)).toBe('done');
    expect(env.io.writeUTF8).toHaveBeenLastCalledWith(
      '/Users/me/Desktop/b.jsonlz4',
      expect.any(String),
      { compress: true, tmpPath: '/Users/me/Desktop/b.jsonlz4.tmp' },
    );
  });
});
