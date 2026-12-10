// The Bookmarks manager's side in bento-tools: a mirror of Firefox's own bookmarks (Places) that
// the shell documents of regular windows follow, and the writes they ask for.
//
// Firefox is the source of truth. Reads come from the `bentoPlaces` experiment (one `getTree`) and
// stay current through `browser.bookmarks` events (create, remove, move, title, url) and
// `bentoPlaces.onChanged` (tags, keywords, times, favicons, visits, restores). Places reports no
// sibling reindex and nothing for the descendants of a removed folder, so `PlacesMirror` shifts
// indexes and drops subtrees itself. The store never special-cases its own writes: the events they
// cause are how the mirror learns of them.
//
// Writes: every edit is one step of Firefox's shared undo stack (PlacesTransactions), so the
// Library's Undo undoes a Bento edit and Bento's undoes a Library edit. Places has no event for the
// stack itself, so the store reads where it stands after each of its writes, each undo and redo,
// each delta it sends (a Library edit causes one) and each full read, and sends `undo` when it
// changed. Places chooses the GUIDs of new nodes; a request's `requestId` comes back beside them in
// `created`, also as nulls when the write was refused or failed, so the view never waits for it.
// A removal's (and a paste's) undo step is remembered under its `requestId` so `bookmarks/undo`
// can name it; the experiment reads that step straight after the transaction.
//
// Deltas: changes made in one macrotask leave as one `bookmarks/changed`. A burst (more than 50
// structure events in 500 ms, or a restore or import beginning) is not applied event by event:
// the store goes quiet on the mirror, and once the events stop (or the restore ends) it reads the
// whole tree again and sends a fresh `bookmarks/snapshot`. An undo or redo of a large step is such
// a burst. A structure event for a node the mirror does not have, and Sync giving a node a new GUID
// (`resync`), take the same quiet read: Sync reports removals before moves, so an event can name a
// node the mirror already dropped. A tags, keyword, time or `added` change for an unknown node is
// held briefly instead, because it can arrive before the node's `onCreated`.
//
// Clipboard: copy, cut and paste are Firefox's own (bentoPlaces), so the Library and Bento paste
// each other's nodes. Paste is a write; copy and cut only wait for the load. `clipboard.canPaste`
// is read again after each of them, on `bookmarks/clipboard/refresh` (the view sends it on focus
// and before a menu opens), on every snapshot request, and when Bento's cut loses the clipboard.
// Nothing polls it.
//
// Files: export, import, backup and restore open a native file dialog in the parent process, so
// they run beside the write queue (a dialog left open must not hold up edits) and answer with
// `bookmarks/fileResult` under the request's id. An import or restore sends the restore topics, which reload
// the tree; a finished one also reads the tree once more in case they never came.
//
// Off: the store starts `off` and does nothing until `init()`, which the background calls only
// while the Bookmarks manager setting is on. `stop()` (the setting turned off) removes every
// listener, so the experiment stops observing Places, drops the mirror and refuses every action
// with 'the Bookmarks manager is off'. A read, timer or callback that outlives a stop does nothing,
// and an action that began before it is refused at its next step.
//
// Loading: `init()` reads the tree once; when that fails the store is `loadFailed`, every action
// is refused (logged, nothing written) and `requestSnapshot` tries again. Writes run one at a time
// in arrival order; one that waited while the manager was turned off is refused.
//
// Notices: every action resolves to what the window that sent it should be told (an
// `ActionNotice`): why it failed or was refused (the experiment's own reason, or the store's), or
// what it did not do. placesActions sends it as `bookmarks/notice`.

import { asksBeforeOpening, BOOKMARK_LIMITS, BOOKMARKS_LIST_COLUMNS } from '@shared/protocol';
import type {
  Action,
  BookmarkFavicon,
  BookmarkVisit,
  BookmarksChange,
  BookmarksClipboard,
  BookmarksCreated,
  BookmarksFileOperation,
  BookmarksFileResult,
  BookmarksListColumn,
  BookmarksOpenPrepared,
  BookmarksSnapshot,
  BookmarksSort,
  BookmarksViewMode,
  Event,
  PlacesNode,
  PlacesNodeType,
  PlacesTag,
} from '@shared/protocol';
import type { PlacesChangeEvent, PlacesFileOutcome, PlacesUndoState } from './global';
import { FaviconCache } from './FaviconCache';
import { PLACES_ROOTS, PlacesMirror, TAGS_ROOT, isRootGuid } from './PlacesMirror';
import { isPageUrl } from './urls';

/** The events the store emits; the background sends them to regular windows only. */
export type BookmarksEvent = Extract<
  Event,
  { type: 'bookmarks/snapshot' | 'bookmarks/changed' | 'bookmarks/favicons' }
>;
type Listener = (event: BookmarksEvent) => void;

type BookmarksAction = Extract<Action, { type: `bookmarks/${string}` }>;
/** The fields of a `bookmarks/*` action without its `type`. */
type Fields<T extends BookmarksAction['type']> = Omit<
  Extract<BookmarksAction, { type: T }>,
  'type'
>;

/** Opens the URLs of one open action, in order, all in one place (panels, tabs, a window). */
export type UrlSink = (urls: string[]) => Promise<void> | void;

/** A folder's direct children, or a list of bookmarks. */
export type OpenSource = { parentGuid: string; guids?: undefined } | { guids: string[] };

type Status = 'off' | 'loading' | 'ready' | 'loadFailed';

/** The changes that name one node and can arrive before its `onCreated`. */
type MetaEvent = Extract<PlacesChangeEvent, { kind: 'tags' | 'keyword' | 'time' | 'added' }>;

/** storage.local key of the manager's own preferences (view mode and sort). */
const UI_KEY = 'bento.bookmarks.ui.v1';
/** More than this many structure events inside `BURST_WINDOW_MS` is a burst. */
const BURST_EVENTS = 50;
const BURST_WINDOW_MS = 500;
/** How long Places must be quiet before a burst is read back. */
const QUIET_MS = 500;
/** Reads that start over because events arrived while one was running, before giving up on quiet. */
const MAX_READ_PASSES = 3;
/** How long a change for a node the mirror does not have yet waits for its `onCreated`. */
const HOLD_MS = 1_000;
const FAVICON_CACHE_SIZE = 2_000;
const FAVICON_WIDTH = 32;
/** The most URLs one `getFavicons` call takes. */
const FAVICON_BATCH = 64;
/** Requests whose undo step is remembered for `bookmarks/undo`, oldest dropped first. */
const MAX_REMEMBERED_STEPS = 200;

export const DEFAULT_SORT: BookmarksSort = { key: 'manual', direction: 'ascending' };
const SORT_KEYS = new Set<string>([
  'manual',
  'title',
  'tags',
  'url',
  'visitDate',
  'visitCount',
  'dateAdded',
  'lastModified',
]);

const NO_UNDO: PlacesUndoState = { canUndo: false, canRedo: false, undoId: null };
const NO_CLIPBOARD: BookmarksClipboard = { canPaste: false, cut: [] };

/** What an action tells the window that sent it: why it failed or was refused, or (`failed:
 * false`) what it did not do. Null when there is nothing to say. */
export type ActionNotice = { failed: boolean; message: string } | null;

/** An action the store refuses before it reaches Places; `#whenReady` turns it into a notice. */
class Refusal extends Error {}

/** A failure as the window is told it: the experiment's reason without its `bentoPlaces: `. */
function failureOf(err: unknown): ActionNotice {
  const text = err instanceof Error ? err.message : String(err);
  return { failed: true, message: text.replace(/^bentoPlaces: /, '') };
}

/** Answers a file action to the window that asked. */
export type FileReply = (result: BookmarksFileResult) => void;

/** The window a file dialog belongs to; throws without one. */
function requireWindow(windowId: number | null): number {
  if (windowId === null) throw new Error('the window that asked is not known');
  return windowId;
}

const sameTags = (a: readonly PlacesTag[], b: readonly PlacesTag[]) =>
  a.length === b.length &&
  a.every((tag, at) => tag.name === b[at]?.name && tag.count === b[at]?.count);

function nodeTypeOf(node: browser.bookmarks.BookmarkTreeNode): PlacesNodeType {
  if (node.type === 'folder' || node.type === 'separator' || node.type === 'bookmark') {
    return node.type;
  }
  return node.url ? 'bookmark' : 'folder';
}

function storedSort(value: unknown): BookmarksSort | null {
  if (!value || typeof value !== 'object') return null;
  const { key, direction } = value as Record<string, unknown>;
  return typeof key === 'string' &&
    SORT_KEYS.has(key) &&
    (direction === 'ascending' || direction === 'descending')
    ? ({ key, direction } as BookmarksSort)
    : null;
}

/** The list's columns before the user picks: the Library's Location, Tags and Added. */
const DEFAULT_LIST_COLUMNS: readonly BookmarksListColumn[] = ['address', 'tags', 'dateAdded'];

/** Stored columns in standing order, unknown ones dropped; null when it is not a list. */
function storedColumns(value: unknown): BookmarksListColumn[] | null {
  if (!Array.isArray(value)) return null;
  return BOOKMARKS_LIST_COLUMNS.filter((column) => value.includes(column));
}

const hasVisit = (visit: BookmarkVisit) => visit.visitCount > 0 || visit.lastVisitDate !== null;

export interface PlacesBookmarksDeps {
  /** The "Saved panels" folder's GUID, or null while there is none. Read for every snapshot. */
  savedPanelsFolderGuid: () => string | null;
}

export class PlacesBookmarksStore {
  readonly #deps: PlacesBookmarksDeps;
  readonly #mirror = new PlacesMirror();
  readonly #favicons = new FaviconCache(FAVICON_CACHE_SIZE);
  readonly #listeners = new Set<Listener>();

  #status: Status = 'off';
  /** Started by `init()` and not stopped since. */
  #active = false;
  /** Counts starts and stops, so a read or callback begun before one does nothing after it. */
  #epoch = 0;
  #tags: PlacesTag[] = [];
  #defaultFolderGuid: string = PLACES_ROOTS.toolbar;
  #viewMode: BookmarksViewMode = 'grid';
  #listColumns: BookmarksListColumn[] = [...DEFAULT_LIST_COLUMNS];
  #sort: BookmarksSort = DEFAULT_SORT;
  #showMobileRoot = false;
  #undo: PlacesUndoState = NO_UNDO;
  #clipboard: BookmarksClipboard = NO_CLIPBOARD;
  /** The history of bookmarked URLs that have any, by URL. */
  readonly #visits = new Map<string, BookmarkVisit>();
  /** Visits Places reported during the current pass of a tree read, latest per URL: newer than
   * the pass's visits query, so they are applied after it. */
  readonly #visitsDuringRead = new Map<string, BookmarkVisit>();
  #listening = false;

  /** The read of the whole tree that is running, if any. */
  #reading: Promise<void> | null = null;
  /** An event arrived while the tree was being read, so the read may predate it. */
  #staleRead = false;
  /** A read failed after the store had loaded; the last tree is kept and the next request retries. */
  #needsRead = false;
  /** Events are being ignored until Places is quiet; then the tree is read again. */
  #bulk = false;
  #quietTimer: ReturnType<typeof setTimeout> | null = null;
  #flushTimer: ReturnType<typeof setTimeout> | null = null;
  /** Times of the last structure events, newest last. */
  #stamps: number[] = [];
  /** Changes for nodes the mirror does not have yet, by GUID, in arrival order, each with when it
   * arrived. */
  readonly #held = new Map<string, { at: number; event: MetaEvent }[]>();
  /** Counts full reads, so an answer asked for before one is not applied after it. */
  #loads = 0;
  #sendDefaultFolder = false;
  #sendViewMode = false;
  #sendListColumns = false;
  #sendSort = false;
  #sendMobile = false;
  #sendUndo = false;
  #sendClipboard = false;
  /** Visit entries changed since the last delta, by URL. */
  readonly #visitChanges = new Map<string, BookmarkVisit>();
  /** Requests whose GUIDs have not gone out. A snapshot does not carry them, so they survive one. */
  #created: BookmarksCreated[] = [];
  /** The undo step each request made, by request id. */
  readonly #steps = new Map<string, number>();
  #writes: Promise<void> = Promise.resolve();

  constructor(deps: PlacesBookmarksDeps) {
    this.#deps = deps;
  }

  // ---- Loading and state ----------------------------------------------------------------

  /** Starts the store: reads the tree, the tags and the preferences and starts following Places.
   * `announce` sends the result to the windows as a snapshot (every start the setting makes: boot
   * does not wait for the read, so documents may already be listening). Resolves when that has settled and never rejects. When Places cannot
   * be read the store is `loadFailed`; a later call (or `requestSnapshot`) tries again. Joins a
   * start under way and is a no-op once loaded. */
  init({ announce = false }: { announce?: boolean } = {}): Promise<void> {
    if (this.#active && (this.#status !== 'loadFailed' || this.#reading)) {
      return this.#reading ?? Promise.resolve();
    }
    if (!this.#active) {
      this.#active = true;
      this.#epoch++;
      this.#status = 'loading';
    }
    return this.#read(announce);
  }

  /** Whether the store has been started and not stopped: the Bookmarks manager is on. */
  get active(): boolean {
    return this.#active;
  }

  /** Whether a start is still reading: the snapshot is not worth sending yet. A start announces
   * its result, and `requestSnapshot` waits for it. */
  get loading(): boolean {
    return this.#status === 'loading';
  }

  /** Stops following Places and forgets everything read from it; every action is refused until
   * the next `init()`. A read under way finishes without effect. The view mode, sort and columns
   * stay (the next start reads them again). A no-op while stopped. */
  stop(): void {
    if (!this.#active) return;
    this.#active = false;
    this.#epoch++;
    this.#loads++;
    this.#status = 'off';
    this.#reading = null;
    this.#unlisten();
    this.#clearQuiet();
    this.#bulk = false;
    this.#dropPending();
    this.#mirror.load([]);
    this.#tags = [];
    this.#visits.clear();
    this.#visitsDuringRead.clear();
    this.#steps.clear();
    this.#favicons.clear();
    this.#created = [];
    this.#stamps.length = 0;
    this.#needsRead = false;
    this.#staleRead = false;
    this.#undo = NO_UNDO;
    this.#clipboard = NO_CLIPBOARD;
    this.#defaultFolderGuid = PLACES_ROOTS.toolbar;
    this.#showMobileRoot = false;
  }

  /** The current state. While the store has not loaded it is `loadFailed` with no data, so it is
   * not sent while `loading`: the connect send skips it and `requestSnapshot` waits. */
  snapshot(): BookmarksSnapshot {
    const ready = this.#status === 'ready';
    return {
      status: ready ? 'ready' : 'loadFailed',
      nodes: ready ? this.#mirror.nodes() : [],
      roots: { ...PLACES_ROOTS },
      tags: ready ? this.#tags : [],
      defaultFolderGuid: ready ? this.#defaultFolderGuid : PLACES_ROOTS.toolbar,
      savedPanelsFolderGuid: ready ? this.#deps.savedPanelsFolderGuid() : null,
      viewMode: this.#viewMode,
      listColumns: [...this.#listColumns],
      sort: this.#sort,
      visits: ready
        ? [...this.#visits.values()].filter((visit) => this.#mirror.hasBookmarkUrl(visit.url))
        : [],
      showMobileRoot: ready && this.#showMobileRoot,
      undo: { canUndo: this.#undo.canUndo, canRedo: this.#undo.canRedo },
      clipboard: this.#clipboard,
    };
  }

  /** Subscribe to the snapshots, deltas and favicons the store pushes. */
  onEvent(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** For `bookmarks/requestSnapshot`: retries a failed load, then answers with the state. The
   * default folder is read again, since Firefox's own star panel changes it without an event.
   * Null, with nothing read, while the store is off or once it was stopped meanwhile. A stop and a
   * start during the refreshes leave a newer read, which it waits for as well. */
  async requestSnapshot(): Promise<BookmarksSnapshot | null> {
    do {
      if (this.#reading) await this.#settled();
      else if (this.#active && (this.#status !== 'ready' || this.#needsRead)) {
        await this.#read(this.#status === 'loadFailed');
      }
      if (this.#status === 'ready') {
        await this.#refreshDefaultFolder();
        await this.#refreshClipboard();
      }
    } while (this.#status === 'loading' && this.#reading);
    return this.#active ? this.snapshot() : null;
  }

  /** Waits until no read is under way: a stop and a start during one leave a newer read. */
  async #settled(): Promise<void> {
    while (this.#reading) await this.#reading;
  }

  // ---- Actions --------------------------------------------------------------------------
  //
  // Every action waits for the load, is refused (logged) while the store is `loadFailed`, never
  // rejects, and resolves to its notice. Writes run in arrival order; opening and
  // `requestFavicons` do not wait for earlier writes.

  create(info: Fields<'bookmarks/create'>): Promise<ActionNotice> {
    let answered = false;
    const run = this.#write('create', async () => {
      if (info.parentGuid === PLACES_ROOTS.root || info.parentGuid === TAGS_ROOT) {
        return this.#refuse('create', 'that folder holds no bookmarks');
      }
      if (info.nodeType === 'bookmark' && !info.url) {
        return this.#refuse('create', 'a bookmark needs an address');
      }
      const bookmark = info.nodeType === 'bookmark';
      const guid = await browser.bentoPlaces.create({
        parentGuid: info.parentGuid,
        ...(info.index !== undefined ? { index: info.index } : {}),
        type: info.nodeType,
        ...(info.nodeType !== 'separator' && info.title !== undefined ? { title: info.title } : {}),
        ...(bookmark && info.url ? { url: info.url } : {}),
        ...(bookmark && info.tags?.length ? { tags: info.tags } : {}),
        ...(bookmark && info.keyword ? { keyword: info.keyword } : {}),
      });
      if (info.requestId) this.#announceCreated({ requestId: info.requestId, guids: [guid] });
      answered = true;
    });
    return this.#answerUnanswered(run, info.requestId, () => answered, 1);
  }

  /** Title and URL in one step. */
  update({ guid, title, url }: Fields<'bookmarks/update'>): Promise<ActionNotice> {
    return this.#write('update', async () => {
      if (isRootGuid(guid)) return this.#refuse('update', 'a root cannot be edited');
      const type = this.#mirror.get(guid)?.type;
      if (type === 'separator') return this.#refuse('update', 'a separator has nothing to edit');
      if (url !== undefined && type === 'folder')
        return this.#refuse('update', 'a folder has no URL');
      const changes: { title?: string; url?: string } = {};
      if (title !== undefined) changes.title = title;
      if (url !== undefined) changes.url = url;
      if (Object.keys(changes).length) await browser.bentoPlaces.edit(guid, changes);
    });
  }

  /** Moves nodes as one step. Nodes inside another listed folder are left out of the call and
   * stay in that folder: Places moves each listed GUID in turn, so it would pull them out. */
  move({ guids, parentGuid, index }: Fields<'bookmarks/move'>): Promise<ActionNotice> {
    return this.#write('move', async () => {
      if (guids.some(isRootGuid)) return this.#refuse('move', 'a root cannot move');
      const listed = new Set(guids);
      const top = [...listed].filter((guid) => !this.#mirror.hasAncestorIn(guid, listed));
      if (top.length) await browser.bentoPlaces.move(top, parentGuid, index ?? -1);
    });
  }

  /** Removes nodes (a folder with its subtree) as one step. Nodes inside another listed folder are
   * left out of the call, since the folder takes them. */
  remove({ guids, requestId }: Fields<'bookmarks/remove'>): Promise<ActionNotice> {
    return this.#write(
      'remove',
      async () => {
        if (guids.some(isRootGuid)) return this.#refuse('remove', 'a root cannot be removed');
        const listed = new Set(guids);
        const top = [...listed].filter((guid) => !this.#mirror.hasAncestorIn(guid, listed));
        return top.length ? browser.bentoPlaces.remove(top) : null;
      },
      requestId,
    );
  }

  /** Refused for a URL without a bookmark: Places would create one to tag. */
  setTags({ url, tags }: Fields<'bookmarks/setTags'>): Promise<ActionNotice> {
    return this.#write('setTags', async () => {
      if (!this.#mirror.hasBookmarkUrl(url)) {
        return this.#refuse('setTags', 'that address is not bookmarked');
      }
      await browser.bentoPlaces.setTags(url, tags);
    });
  }

  tag({ urls, tags }: Fields<'bookmarks/tag'>): Promise<ActionNotice> {
    return this.#write('tag', async () => {
      if (!urls.length || !tags.length) return;
      if (!urls.every((url) => this.#mirror.hasBookmarkUrl(url))) {
        return this.#refuse('tag', 'an address is not bookmarked');
      }
      await browser.bentoPlaces.tag([...new Set(urls)], tags);
    });
  }

  untag({ urls, tags }: Fields<'bookmarks/untag'>): Promise<ActionNotice> {
    return this.#write('untag', async () => {
      if (!urls.length || !tags.length) return;
      await browser.bentoPlaces.untag([...new Set(urls)], tags);
    });
  }

  renameTag({ from, to }: Fields<'bookmarks/renameTag'>): Promise<ActionNotice> {
    return this.#write('renameTag', () => browser.bentoPlaces.renameTag(from, to));
  }

  /** Replaces `previous`, or the keyword the manager shows for the URL, which need not be the
   * URL's first in Places (a URL can hold one keyword per POST data). A replaced keyword Undo
   * cannot put back is said in the notice. */
  setKeyword({ url, keyword, previous }: Fields<'bookmarks/setKeyword'>): Promise<ActionNotice> {
    return this.#write('setKeyword', async () => {
      const bookmark = this.#mirror.bookmarkOf(url);
      if (!bookmark) return this.#refuse('setKeyword', 'that address is not bookmarked');
      const replaced = previous ?? this.#mirror.keywordOf(url) ?? null;
      if (keyword === null && replaced === null) return null;
      const gone = await browser.bentoPlaces.setKeyword(bookmark.guid, url, keyword, replaced);
      return gone === null
        ? null
        : { failed: false, message: `Undo will not bring back the keyword “${gone}”` };
    });
  }

  sortByName({ parentGuid }: Fields<'bookmarks/sortByName'>): Promise<ActionNotice> {
    return this.#write('sortByName', async () => {
      if (this.#mirror.get(parentGuid)?.type !== 'folder' || parentGuid === PLACES_ROOTS.root) {
        return this.#refuse('sortByName', 'not a folder');
      }
      await browser.bentoPlaces.sortByName(parentGuid);
    });
  }

  /** Undoes the top step; with `requestId`, only while that request's step is the top one. */
  undo({ requestId }: Fields<'bookmarks/undo'>): Promise<ActionNotice> {
    return this.#write('undo', async () => {
      const expected = requestId === undefined ? null : this.#steps.get(requestId);
      if (expected === undefined) return this.#refuse('undo', 'that step is not known');
      if (!(await browser.bentoPlaces.undo(expected))) {
        return this.#refuse('undo', 'there is nothing to undo, or another change is on top');
      }
    });
  }

  redo(): Promise<ActionNotice> {
    return this.#write('redo', async () => {
      if (!(await browser.bentoPlaces.redo()))
        return this.#refuse('redo', 'there is nothing to redo');
    });
  }

  setDefaultFolder({ guid }: Fields<'bookmarks/setDefaultFolder'>): Promise<ActionNotice> {
    return this.#write('setDefaultFolder', async () => {
      const epoch = this.#epoch;
      await browser.bentoPlaces.setDefaultFolder(guid);
      const defaultFolderGuid = await browser.bentoPlaces.getDefaultFolder();
      this.#refuseIfStopped('setDefaultFolder', epoch);
      this.#defaultFolderGuid = defaultFolderGuid;
      this.#sendDefaultFolder = true;
      this.#scheduleFlush();
    });
  }

  setViewMode({ mode }: Fields<'bookmarks/setViewMode'>): Promise<ActionNotice> {
    return this.#write('setViewMode', async () => {
      this.#viewMode = mode;
      this.#sendViewMode = true;
      this.#scheduleFlush();
      await this.#storeUi();
    });
  }

  setListColumns({ columns }: Fields<'bookmarks/setListColumns'>): Promise<ActionNotice> {
    return this.#write('setListColumns', async () => {
      this.#listColumns = storedColumns(columns) ?? [];
      this.#sendListColumns = true;
      this.#scheduleFlush();
      await this.#storeUi();
    });
  }

  setSort({ sort }: Fields<'bookmarks/setSort'>): Promise<ActionNotice> {
    return this.#write('setSort', async () => {
      this.#sort = { key: sort.key, direction: sort.direction };
      this.#sendSort = true;
      this.#scheduleFlush();
      await this.#storeUi();
    });
  }

  /**
   * Saves open tabs as bookmarks, in `tabIds` order, at `index` of the folder (appended when
   * null), as one step. Closed and private tabs and tabs on anything but a web, file or about:
   * page are skipped, and a repeated tab id counts once; a skipped tab takes no slot and gets a
   * null GUID in `created`.
   */
  saveTabs({
    parentGuid,
    index,
    tabIds,
    requestId,
  }: Fields<'bookmarks/saveTabs'>): Promise<ActionNotice> {
    let answered = false;
    const run = this.#write('saveTabs', async () => {
      const epoch = this.#epoch;
      const unique = [...new Set(tabIds)];
      const tabs = await Promise.all(
        unique.map((tabId) => browser.tabs.get(tabId).catch(() => null)),
      );
      this.#refuseIfStopped('saveTabs', epoch);
      const saved = new Map<number, { title: string; url: string }>();
      for (const [at, tab] of tabs.entries()) {
        if (!tab || tab.incognito || !isPageUrl(tab.url)) continue;
        // Firefox does not cap a page title; the experiment refuses one over the limit.
        const title = (tab.title?.trim() || tab.url).slice(0, BOOKMARK_LIMITS.title);
        saved.set(unique[at]!, { title, url: tab.url });
      }
      const guids = saved.size
        ? await browser.bentoPlaces.createBookmarks(parentGuid, index ?? -1, [...saved.values()])
        : [];
      const guidOf = new Map([...saved.keys()].map((tabId, at) => [tabId, guids[at] ?? null]));
      if (requestId) {
        const given = new Set<number>();
        this.#announceCreated({
          requestId,
          guids: tabIds.map((tabId) => {
            if (given.has(tabId)) return null;
            given.add(tabId);
            return guidOf.get(tabId) ?? null;
          }),
        });
      }
      answered = true;
    });
    return this.#answerUnanswered(run, requestId, () => answered, tabIds.length);
  }

  /** The URLs of the `openable` bookmarks of `source`, in order, before the cap. */
  #openableUrlsOf(source: OpenSource): string[] {
    const guids = source.guids ?? this.#mirror.childrenOf(source.parentGuid);
    return guids.flatMap((guid) => {
      const node = this.#mirror.get(guid);
      return node?.type === 'bookmark' && node.openable && node.url ? [node.url] : [];
    });
  }

  /** The URLs an open of `source` opens: at most `BOOKMARK_LIMITS.openAll`. */
  #urlsOf(source: OpenSource): string[] {
    return this.#openableUrlsOf(source).slice(0, BOOKMARK_LIMITS.openAll);
  }

  /** How many bookmarks Firefox opens at once without asking: null when it never asks. */
  async #warnAt(): Promise<number | null> {
    const options = await browser.bentoPlaces.getOpenOptions();
    return options.warnOnOpen ? options.maxOpenBeforeWarn : null;
  }

  /** Opens one bookmark through `sink`; refused for a node that is not an `openable` bookmark. */
  open(guid: string, sink: UrlSink): Promise<ActionNotice> {
    return this.#whenReady('open', async () => {
      const urls = this.#urlsOf({ guids: [guid] });
      if (!urls.length) return this.#refuse('open', 'Bento does not open that address');
      await sink(urls);
    });
  }

  /** Opens the `openable` bookmarks of `source` through `sink`. An open Firefox would ask about
   * is refused unless the sender asked and the user agreed (`confirmed`): every route to this
   * (the view, the toolbar's menus) asks through `bookmarks/prepareOpen` first. */
  openAll(source: OpenSource, sink: UrlSink, confirmed = false): Promise<ActionNotice> {
    return this.#whenReady('openAll', async () => {
      const epoch = this.#epoch;
      const urls = this.#urlsOf(source);
      if (!urls.length) return;
      if (!confirmed && asksBeforeOpening(urls.length, await this.#warnAt())) {
        return this.#refuse('openAll', 'Firefox would ask before opening this many');
      }
      this.#refuseIfStopped('openAll', epoch);
      await sink(urls);
    });
  }

  /** What an open of `source` would open, and when Firefox would ask first. */
  prepareOpen(
    requestId: string,
    source: OpenSource,
    reply: (prepared: BookmarksOpenPrepared) => void,
  ): Promise<ActionNotice> {
    return this.#whenReady('prepareOpen', async () => {
      const epoch = this.#epoch;
      const openable = this.#openableUrlsOf(source).length;
      const warnAt = await this.#warnAt();
      this.#refuseIfStopped('prepareOpen', epoch);
      reply({
        requestId,
        count: Math.min(openable, BOOKMARK_LIMITS.openAll),
        capped: openable > BOOKMARK_LIMITS.openAll,
        warnAt,
      });
    });
  }

  /**
   * Answers with the favicons of `urls`: the cached ones at once through `reply`, the rest after one
   * batched read from Places (`reply` again). A page without an icon answers `dataUrl: null`.
   */
  requestFavicons(
    urls: readonly string[],
    reply: (event: BookmarksEvent) => void,
  ): Promise<ActionNotice> {
    return this.#whenReady('favicons/request', async () => {
      const hits: BookmarkFavicon[] = [];
      const misses: string[] = [];
      for (const url of new Set(urls)) {
        const cached = this.#favicons.get(url);
        if (cached === undefined) misses.push(url);
        else hits.push({ url, dataUrl: cached });
      }
      if (hits.length) reply({ type: 'bookmarks/favicons', entries: hits });
      for (let from = 0; from < misses.length && this.#active; from += FAVICON_BATCH) {
        const entries = await browser.bentoPlaces.getFavicons(
          misses.slice(from, from + FAVICON_BATCH),
          FAVICON_WIDTH,
        );
        if (!this.#active) return;
        for (const { url, dataUrl } of entries) this.#favicons.set(url, dataUrl);
        reply({ type: 'bookmarks/favicons', entries });
      }
    });
  }

  // ---- Clipboard ------------------------------------------------------------------------

  copy({ guids }: Fields<'bookmarks/copy'>): Promise<ActionNotice> {
    return this.#copy('copy', guids, false);
  }

  /** Copies as a cut: the first paste moves the nodes; until then `clipboard.cut` lists them. */
  cut({ guids }: Fields<'bookmarks/cut'>): Promise<ActionNotice> {
    return this.#copy('cut', guids, true);
  }

  /** Copies the listed nodes in order; one inside another listed folder goes with the folder. */
  #copy(label: 'copy' | 'cut', guids: readonly string[], cut: boolean): Promise<ActionNotice> {
    return this.#whenReady(label, async () => {
      if (guids.some(isRootGuid)) return this.#refuse(label, 'a root cannot be copied');
      if (!guids.every((guid) => this.#mirror.has(guid))) {
        return this.#refuse(label, 'an item is gone');
      }
      const listed = new Set(guids);
      const top = [...listed].filter((guid) => !this.#mirror.hasAncestorIn(guid, listed));
      if (!top.length) return;
      await browser.bentoPlaces.copy(top, cut);
      this.#setClipboard({ canPaste: true, cut: cut ? top : [] });
      await this.#refreshClipboard();
    });
  }

  /** The Library's paste into a folder, as one step. The pasted GUIDs (and the addresses that
   * could not be read) come back under `requestId` in `created`. */
  paste({ parentGuid, index, requestId }: Fields<'bookmarks/paste'>): Promise<ActionNotice> {
    let answered = false;
    const run = this.#write(
      'paste',
      async () => {
        if (parentGuid === PLACES_ROOTS.root || this.#mirror.get(parentGuid)?.type !== 'folder') {
          return this.#refuse('paste', 'nothing can be pasted there');
        }
        const result = await browser.bentoPlaces.paste(parentGuid, index ?? -1);
        // Only the cut this paste moved goes undimmed: a cut that moved nothing is still on the
        // clipboard, and so is one made while the paste ran (the experiment decides both from
        // the clipboard snapshot the paste read).
        if (result.cleared) this.#setClipboard({ ...this.#clipboard, cut: [] });
        await this.#refreshClipboard();
        if (requestId) {
          this.#announceCreated({
            requestId,
            guids: result.guids,
            ...(result.invalid.length ? { invalid: result.invalid } : {}),
          });
        }
        answered = true;
        return result.undoId;
      },
      requestId,
    );
    return this.#answerUnanswered(run, requestId, () => answered, 1);
  }

  /** For `bookmarks/clipboard/refresh`. */
  refreshClipboard(): Promise<ActionNotice> {
    return this.#whenReady('clipboard/refresh', () => this.#refreshClipboard());
  }

  /** Reads whether the clipboard holds something to paste. Never rejects. */
  async #refreshClipboard(): Promise<void> {
    if (!this.#active) return;
    try {
      const canPaste = await browser.bentoPlaces.canPaste();
      this.#setClipboard({ ...this.#clipboard, canPaste });
    } catch (err) {
      console.warn('[bento-tools] bookmarks: reading the clipboard failed:', err);
    }
  }

  #setClipboard(next: BookmarksClipboard): void {
    if (!this.#active) return;
    const current = this.#clipboard;
    if (
      next.canPaste === current.canPaste &&
      next.cut.length === current.cut.length &&
      next.cut.every((guid, at) => guid === current.cut[at])
    ) {
      return;
    }
    this.#clipboard = next;
    if (this.#status !== 'ready') return;
    this.#sendClipboard = true;
    this.#scheduleFlush();
  }

  // ---- Files ----------------------------------------------------------------------------

  // Each file action's dialog belongs to the window that asked (`windowId`, null when unknown,
  // which fails the action rather than show the dialog elsewhere).

  exportHtml(requestId: string, windowId: number | null, reply: FileReply): Promise<void> {
    return this.#file('exportHtml', requestId, reply, () =>
      browser.bentoPlaces.exportHtml(requireWindow(windowId)),
    );
  }

  importHtml(requestId: string, windowId: number | null, reply: FileReply): Promise<void> {
    return this.#file('importHtml', requestId, reply, () =>
      browser.bentoPlaces.importHtml(requireWindow(windowId)),
    );
  }

  backup(requestId: string, windowId: number | null, reply: FileReply): Promise<void> {
    return this.#file('backup', requestId, reply, () =>
      browser.bentoPlaces.backup(requireWindow(windowId)),
    );
  }

  /** Picks the file a restore will read, so the view can name it before asking. */
  async chooseRestoreFile(requestId: string, windowId: number | null, reply: FileReply) {
    const operation = 'chooseRestoreFile';
    try {
      const choice = await browser.bentoPlaces.chooseRestoreFile(requireWindow(windowId));
      reply({ requestId, operation, ...choice });
    } catch (err) {
      console.warn('[bento-tools] bookmarks/chooseRestoreFile failed:', err);
      reply({ requestId, operation, outcome: 'failed' });
    }
  }

  /** Replaces every bookmark with a backup; refused unless the view says the user agreed. */
  restoreBackup(
    { requestId, confirmed, backup, file }: Fields<'bookmarks/restoreBackup'>,
    windowId: number | null,
    reply: FileReply,
  ): Promise<void> {
    return this.#file('restoreBackup', requestId, reply, async () => {
      if (confirmed !== true) this.#refuse('restoreBackup', 'not confirmed');
      return browser.bentoPlaces.restore(true, backup ?? null, file ?? null, windowId);
    });
  }

  listBackups(requestId: string, reply: FileReply): Promise<void> {
    return (async () => {
      try {
        const backups = await browser.bentoPlaces.listBackups();
        reply({ requestId, operation: 'listBackups', outcome: 'done', backups });
      } catch (err) {
        console.warn('[bento-tools] bookmarks/listBackups failed:', err);
        reply({ requestId, operation: 'listBackups', outcome: 'failed' });
      }
    })();
  }

  /** Firefox's "Import Data from Another Browser" wizard, over the window that asked. */
  async importFromBrowser(windowId: number | null): Promise<ActionNotice> {
    try {
      await browser.bentoPlaces.openMigrationWizard(requireWindow(windowId));
      return null;
    } catch (err) {
      console.warn('[bento-tools] bookmarks/importFromBrowser failed:', err);
      return failureOf(err);
    }
  }

  /** Runs one file operation and always answers it. After an import or restore the tree is read
   * again (the restore topics normally did that already) and so is the undo stack. */
  async #file(
    operation: BookmarksFileOperation,
    requestId: string,
    reply: FileReply,
    run: () => Promise<PlacesFileOutcome>,
  ): Promise<void> {
    let outcome: PlacesFileOutcome = 'failed';
    try {
      outcome = await run();
    } catch (err) {
      console.warn(`[bento-tools] bookmarks/${operation} failed:`, err);
    }
    reply({ requestId, operation, outcome });
    // A failed restore may have erased and put the bookmarks back.
    const changed =
      (operation === 'importHtml' && outcome === 'done') ||
      (operation === 'restoreBackup' && (outcome === 'done' || outcome === 'failed'));
    if (changed && !this.#reading) await this.#read(true);
    if (this.#status === 'ready') await this.#refreshUndo();
  }

  // ---- Running actions ------------------------------------------------------------------

  /** Runs a write once the load has settled and the writes before it are done, then reads where
   * the undo stack stands. A write that resolves to the undo step it added (the experiment reads
   * it straight after the transaction) remembers that step under `requestId`; a later read of the
   * stack could name a step another window added meanwhile. One that waited while the store was
   * stopped is refused (`#whenReady`). */
  #write(
    label: string,
    task: () => Promise<number | ActionNotice | void>,
    requestId?: string,
  ): Promise<ActionNotice> {
    const run = this.#writes.then(() =>
      this.#whenReady(label, async () => {
        try {
          const result = await task();
          if (typeof result !== 'number') return result;
          if (requestId) this.#rememberStep(requestId, result);
        } finally {
          await this.#refreshUndo();
        }
      }),
    );
    this.#writes = run.then(() => undefined);
    return run;
  }

  /** After a write that answers `created` under `requestId`: when it did not (it was refused,
   * failed, or the store is not loaded), answers with `slots` nulls so the view stops waiting. */
  async #answerUnanswered(
    run: Promise<ActionNotice>,
    requestId: string | undefined,
    answered: () => boolean,
    slots: number,
  ): Promise<ActionNotice> {
    const notice = await run;
    if (requestId && !answered()) {
      this.#announceCreated({ requestId, guids: Array.from({ length: slots }, () => null) });
    }
    return notice;
  }

  /** Runs `task` when the store is loaded and not re-reading the tree; refuses it while the store
   * is off or `loadFailed`. Never rejects: resolves to the task's notice, or the failure's. */
  async #whenReady(label: string, task: () => Promise<ActionNotice | void>): Promise<ActionNotice> {
    await this.#settled();
    try {
      if (this.#status === 'off') this.#refuse(label, 'the Bookmarks manager is off');
      if (this.#status !== 'ready') this.#refuse(label, 'the bookmarks are not loaded');
      return (await task()) ?? null;
    } catch (err) {
      if (!(err instanceof Refusal)) console.warn(`[bento-tools] bookmarks/${label} failed:`, err);
      return failureOf(err);
    }
  }

  /** Refuses the action that is running (logged); the notice says `why`. */
  #refuse(label: string, why: string): never {
    console.warn(`[bento-tools] bookmarks/${label} refused: ${why}`);
    throw new Refusal(why);
  }

  /** For an action with several steps: refuses it when the store was stopped since `epoch`, the
   * epoch it began in, so nothing it does after an await outlives the Off. */
  #refuseIfStopped(label: string, epoch: number): void {
    if (epoch !== this.#epoch) this.#refuse(label, 'the Bookmarks manager is off');
  }

  #rememberStep(requestId: string, undoId: number): void {
    this.#steps.delete(requestId);
    this.#steps.set(requestId, undoId);
    if (this.#steps.size > MAX_REMEMBERED_STEPS) {
      this.#steps.delete(this.#steps.keys().next().value!);
    }
  }

  #announceCreated(created: BookmarksCreated): void {
    if (!this.#active) return;
    this.#created.push(created);
    this.#scheduleFlush();
  }

  async #storeUi(): Promise<void> {
    await browser.storage.local.set({
      [UI_KEY]: { viewMode: this.#viewMode, sort: this.#sort, listColumns: this.#listColumns },
    });
  }

  /** Reads where the shared undo stack stands, and sends `undo` when it changed. Never rejects. */
  async #refreshUndo(): Promise<void> {
    try {
      if (!this.#active) return;
      const next = await browser.bentoPlaces.getUndoState();
      if (!this.#active) return;
      const changed = next.canUndo !== this.#undo.canUndo || next.canRedo !== this.#undo.canRedo;
      this.#undo = next;
      if (changed && this.#status === 'ready') {
        this.#sendUndo = true;
        this.#scheduleFlush();
      }
    } catch {
      // Keeps the last known state.
    }
  }

  // ---- Reading the tree -----------------------------------------------------------------

  /** Reads the whole tree and replaces the mirror; `announce` sends the result to the windows as
   * a snapshot. Joins a read already under way, which then counts as possibly stale. Nothing while
   * the store is off. */
  #read(announce: boolean): Promise<void> {
    if (!this.#active) return Promise.resolve();
    if (this.#reading) {
      this.#staleRead = true;
      return this.#reading;
    }
    this.#clearQuiet();
    this.#bulk = false;
    const reading: Promise<void> = this.#readTree(announce).finally(() => {
      // A stop drops the read; a start after it has its own.
      if (this.#reading === reading) this.#reading = null;
    });
    this.#reading = reading;
    return reading;
  }

  /** A read begun before a stop (`epoch` is no longer current) leaves the store untouched after
   * each of its awaits. */
  async #readTree(announce: boolean): Promise<void> {
    const epoch = this.#epoch;
    const loaded = this.#status === 'ready';
    try {
      // Listen first, so nothing between the read and the first event is missed.
      this.#listen();
      // Before the passes, so what arrives while these wait is in a pass's reads, or marks it
      // stale, rather than arriving between the last pass and the end of the read and being lost.
      if (!loaded) {
        await this.#loadUi();
        if (epoch !== this.#epoch) return;
        await this.#refreshClipboard();
        if (epoch !== this.#epoch) return;
      }
      for (let pass = 1; ; pass++) {
        this.#staleRead = false;
        // A pass's visits query sees every visit reported before it starts.
        this.#visitsDuringRead.clear();
        // The visits are one more query on Places' read connection, beside the tree's.
        const [tree, tags, visits, undo] = await Promise.all([
          browser.bentoPlaces.getTree(),
          browser.bentoPlaces.fetchTags(),
          // Without visits or the undo state the manager still works, so neither fails the load.
          browser.bentoPlaces.getVisits(null).catch((err: unknown) => {
            console.warn('[bento-tools] bookmarks: reading visits failed:', err);
            return [];
          }),
          browser.bentoPlaces.getUndoState().catch(() => NO_UNDO),
        ]);
        if (epoch !== this.#epoch) return;
        this.#mirror.load(tree.nodes);
        this.#loads++;
        this.#tags = tags;
        this.#defaultFolderGuid = tree.defaultFolderGuid;
        this.#showMobileRoot = tree.showMobileRoot;
        this.#undo = undo;
        this.#visits.clear();
        for (const visit of visits) this.#visits.set(visit.url, visit);
        if (!this.#staleRead) break;
        // Events arrived during the read; it may predate them. Read again, and if they keep
        // coming wait for quiet instead.
        if (pass === MAX_READ_PASSES) {
          this.#armQuiet();
          break;
        }
      }
      for (const visit of this.#visitsDuringRead.values()) {
        if (!this.#mirror.hasBookmarkUrl(visit.url)) continue;
        if (hasVisit(visit)) this.#visits.set(visit.url, visit);
        else this.#visits.delete(visit.url);
      }
      this.#visitsDuringRead.clear();
      this.#status = 'ready';
      this.#needsRead = false;
      this.#dropPending();
      if (announce) this.#emit({ type: 'bookmarks/snapshot', snapshot: this.snapshot() });
      if (this.#created.length) this.#scheduleFlush();
    } catch (err) {
      if (epoch !== this.#epoch) return;
      console.error('[bento-tools] PlacesBookmarksStore: reading the bookmarks failed:', err);
      // A failed re-read keeps the last tree; a failed first read leaves nothing to show.
      if (loaded) {
        this.#needsRead = true;
      } else {
        this.#status = 'loadFailed';
        // Documents that did not ask for a snapshot (tools reconnected under them) learn of it here.
        if (announce) this.#emit({ type: 'bookmarks/snapshot', snapshot: this.snapshot() });
      }
    }
  }

  async #loadUi(): Promise<void> {
    try {
      const stored: unknown = (await browser.storage.local.get(UI_KEY))[UI_KEY];
      const { viewMode, sort, listColumns } = (stored ?? {}) as Record<string, unknown>;
      if (viewMode === 'grid' || viewMode === 'list') this.#viewMode = viewMode;
      this.#sort = storedSort(sort) ?? DEFAULT_SORT;
      this.#listColumns = storedColumns(listColumns) ?? [...DEFAULT_LIST_COLUMNS];
    } catch {
      // Unreadable preferences leave the defaults.
    }
  }

  async #refreshDefaultFolder(): Promise<void> {
    try {
      const guid = await browser.bentoPlaces.getDefaultFolder();
      if (!this.#active || guid === this.#defaultFolderGuid) return;
      this.#defaultFolderGuid = guid;
      this.#sendDefaultFolder = true;
      this.#scheduleFlush();
    } catch {
      // Keeps the last known folder.
    }
  }

  // ---- Following Places -----------------------------------------------------------------

  #listen(): void {
    if (this.#listening) return;
    browser.bookmarks.onCreated.addListener(this.#onCreated);
    browser.bookmarks.onRemoved.addListener(this.#onRemoved);
    browser.bookmarks.onMoved.addListener(this.#onMoved);
    browser.bookmarks.onChanged.addListener(this.#onChanged);
    browser.bentoPlaces.onChanged.addListener(this.#onPlacesChanged);
    this.#listening = true;
  }

  /** Removing the last `bentoPlaces.onChanged` listener stops the experiment's Places observers. */
  #unlisten(): void {
    if (!this.#listening) return;
    browser.bookmarks.onCreated.removeListener(this.#onCreated);
    browser.bookmarks.onRemoved.removeListener(this.#onRemoved);
    browser.bookmarks.onMoved.removeListener(this.#onMoved);
    browser.bookmarks.onChanged.removeListener(this.#onChanged);
    browser.bentoPlaces.onChanged.removeListener(this.#onPlacesChanged);
    this.#listening = false;
  }

  /**
   * Whether an event should be applied to the mirror now. Not while the tree is being read (the
   * read is marked stale instead), not before the first load, and not during a burst, which only
   * keeps pushing the quiet timer back. `structure` events count toward a burst.
   */
  #accepts(structure: boolean): boolean {
    if (this.#reading) {
      this.#staleRead = true;
      return false;
    }
    if (this.#status !== 'ready') return false;
    if (this.#bulk) {
      this.#armQuiet();
      return false;
    }
    if (structure && this.#burstReached()) {
      this.#enterBulk();
      return false;
    }
    return true;
  }

  #burstReached(): boolean {
    const now = Date.now();
    this.#stamps.push(now);
    if (this.#stamps.length > BURST_EVENTS + 1) this.#stamps.shift();
    return this.#stamps.length === BURST_EVENTS + 1 && now - this.#stamps[0]! <= BURST_WINDOW_MS;
  }

  /** Stops following events one by one: the pending delta is dropped (the coming snapshot carries
   * it) and the tree is read again once Places has been quiet. */
  #enterBulk(): void {
    this.#stamps.length = 0;
    this.#dropPending();
    this.#armQuiet();
  }

  #armQuiet(): void {
    this.#bulk = true;
    this.#clearQuiet();
    this.#quietTimer = setTimeout(() => {
      this.#quietTimer = null;
      void this.#read(true);
    }, QUIET_MS);
  }

  #clearQuiet(): void {
    if (this.#quietTimer !== null) clearTimeout(this.#quietTimer);
    this.#quietTimer = null;
  }

  /** The mirror is missing something: read the whole tree again once Places is quiet. A read under
   * way never gets here, since `#accepts` turns its events away. */
  #resync(): void {
    this.#enterBulk();
  }

  readonly #onCreated = (guid: string, bookmark: browser.bookmarks.BookmarkTreeNode): void => {
    if (!this.#accepts(true) || !bookmark.parentId) return;
    const type = nodeTypeOf(bookmark);
    if (type === 'bookmark' && !bookmark.url) return;
    const dateAdded = bookmark.dateAdded ?? Date.now();
    const node: PlacesNode = {
      guid,
      parentGuid: bookmark.parentId,
      index: bookmark.index ?? Number.MAX_SAFE_INTEGER,
      type,
      title: type === 'separator' ? '' : bookmark.title,
      dateAdded,
      // An undo restores an older modified time; the `added` change brings it.
      lastModified: bookmark.dateGroupModified ?? dateAdded,
    };
    if (type === 'bookmark') node.url = bookmark.url;
    // An unknown parent.
    if (!this.#mirror.insert(node)) return this.#resync();
    for (const event of this.#takeHeld(guid)) this.#applyMeta(event);
    this.#scheduleFlush();
  };

  readonly #onRemoved = (guid: string): void => {
    if (!this.#accepts(true)) return;
    if (this.#mirror.remove(guid)) this.#scheduleFlush();
    else this.#resync();
  };

  readonly #onMoved = (guid: string, info: browser.bookmarks._OnMovedMoveInfo): void => {
    if (!this.#accepts(true)) return;
    // An unknown node or parent, or a folder that would land inside itself.
    if (this.#mirror.move(guid, info.parentId, info.index)) this.#scheduleFlush();
    else this.#resync();
  };

  /** Title and url arrive one at a time. */
  readonly #onChanged = (guid: string, info: browser.bookmarks._OnChangedChangeInfo): void => {
    if (!this.#accepts(true)) return;
    if (!this.#mirror.has(guid)) return this.#resync();
    const now = Date.now();
    if (info.title !== undefined) this.#mirror.rename(guid, info.title, now);
    if (info.url !== undefined && this.#mirror.setUrl(guid, info.url, now)) {
      this.#fetchUrlMeta(guid, info.url);
    }
    this.#scheduleFlush();
  };

  readonly #onPlacesChanged = (event: PlacesChangeEvent): void => {
    switch (event.kind) {
      case 'favicon':
        this.#faviconChanged(event.url);
        return;
      case 'restore':
        this.#restorePhase(event.phase);
        return;
      case 'resync':
        if (this.#accepts(false)) this.#resync();
        return;
      case 'visit':
        this.#visited({
          url: event.url,
          visitCount: event.visitCount,
          lastVisitDate: event.lastVisitDate,
        });
        return;
      case 'visitsChanged':
        this.#refetchVisits(event.url);
        return;
      case 'clipboard':
        // Bento's cut lost the clipboard: nothing will move it now.
        this.#setClipboard({ ...this.#clipboard, cut: [] });
        void this.#refreshClipboard();
        return;
      case 'mobile':
        if (this.#status !== 'ready' || event.show === this.#showMobileRoot) return;
        this.#showMobileRoot = event.show;
        this.#sendMobile = true;
        this.#scheduleFlush();
        return;
      default:
        if (!this.#accepts(false)) return;
        if (event.kind === 'added' && event.url && event.visitCount !== undefined) {
          this.#visited({
            url: event.url,
            visitCount: event.visitCount,
            lastVisitDate: event.lastVisitDate ?? null,
          });
        }
        this.#applyOrHold(event);
        this.#scheduleFlush();
    }
  };

  #applyMeta(event: MetaEvent): void {
    switch (event.kind) {
      case 'tags':
        this.#mirror.setTags(event.guid, event.tags, event.lastModified);
        break;
      case 'keyword':
        this.#mirror.setKeywords(event.guid, event.keywords);
        break;
      case 'time':
        this.#mirror.setTimes(event.guid, event.dateAdded, event.lastModified);
        break;
      case 'added':
        if (event.lastModified !== undefined) {
          this.#mirror.setTimes(event.guid, event.dateAdded, event.lastModified);
        }
        if (event.keywords) this.#mirror.setKeywords(event.guid, event.keywords);
        if (event.url !== undefined) this.#mirror.setCharset(event.guid, event.charset);
        break;
    }
  }

  /** Applies a change, or holds it for `onCreated` when the mirror does not have the node yet. */
  #applyOrHold(event: MetaEvent): void {
    if (this.#mirror.has(event.guid)) return this.#applyMeta(event);
    const held = this.#held.get(event.guid) ?? [];
    held.push({ at: Date.now(), event });
    this.#held.set(event.guid, held);
  }

  /** The changes held for a node that has just been created, in arrival order, without those
   * held longer than `HOLD_MS`. */
  #takeHeld(guid: string): MetaEvent[] {
    const held = this.#held.get(guid) ?? [];
    this.#held.delete(guid);
    const since = Date.now() - HOLD_MS;
    return held.flatMap(({ at, event }) => (at >= since ? [event] : []));
  }

  /** Forgets the held changes older than `HOLD_MS`, and a node's entry once none is left. */
  #dropExpiredHeld(): void {
    const since = Date.now() - HOLD_MS;
    for (const [guid, held] of this.#held) {
      const fresh = held.filter(({ at }) => at >= since);
      if (fresh.length) this.#held.set(guid, fresh);
      else this.#held.delete(guid);
    }
  }

  /**
   * Gives a bookmark whose URL changed the tags, keywords, charset and visits Places holds for the
   * new URL. Firefox moves the keyword (and reports it) before it reports the URL, so the node keeps
   * what it has until the answer arrives.
   */
  #fetchUrlMeta(guid: string, url: string): void {
    if (!this.#mirror.has(guid)) return;
    const asked = this.#mirror.revisionOf(guid);
    const loads = this.#loads;
    browser.bentoPlaces
      .fetchUrlMeta(url)
      .then((meta) => {
        // A read since then, or one coming, has the newer state.
        if (loads !== this.#loads || this.#reading || this.#bulk) return;
        this.#mirror.applyUrlMeta(guid, url, meta, asked);
        this.#scheduleFlush();
      })
      .catch((err: unknown) =>
        console.warn("[bento-tools] bookmarks: reading a URL's tags and keywords failed:", err),
      );
    this.#refetchVisits(url);
  }

  // ---- Visits ---------------------------------------------------------------------------

  /** A visit to a page: kept when the page is bookmarked. */
  #visited(visit: BookmarkVisit): void {
    if (this.#reading) {
      this.#visitsDuringRead.delete(visit.url);
      this.#visitsDuringRead.set(visit.url, visit);
      return;
    }
    if (this.#status !== 'ready' || !this.#mirror.hasBookmarkUrl(visit.url)) return;
    const known = this.#visits.get(visit.url);
    if (known?.visitCount === visit.visitCount && known.lastVisitDate === visit.lastVisitDate) {
      return;
    }
    if (hasVisit(visit)) this.#visits.set(visit.url, visit);
    else this.#visits.delete(visit.url);
    this.#visitChanges.set(visit.url, visit);
    this.#scheduleFlush();
  }

  /** Reads the visits of one bookmarked URL again, or of all of them without `url` (history was
   * cleared or pages were removed). */
  #refetchVisits(url?: string): void {
    // History removed during a read: the read goes another pass, with a new visits query.
    if (this.#reading) {
      this.#staleRead = true;
      return;
    }
    if (this.#status !== 'ready') return;
    if (url !== undefined && !this.#mirror.hasBookmarkUrl(url)) return;
    const loads = this.#loads;
    browser.bentoPlaces
      .getVisits(url === undefined ? null : [url])
      .then((visits) => {
        if (loads !== this.#loads) return;
        const found = new Map(visits.map((visit) => [visit.url, visit]));
        const urls = url === undefined ? [...this.#visits.keys(), ...found.keys()] : [url];
        for (const each of new Set(urls)) {
          this.#visited(found.get(each) ?? { url: each, visitCount: 0, lastVisitDate: null });
        }
      })
      .catch((err: unknown) =>
        console.warn('[bento-tools] bookmarks: reading visits failed:', err),
      );
  }

  /** An import or restore rewrites many bookmarks and says only when it starts and ends. */
  #restorePhase(phase: 'begin' | 'success' | 'failed'): void {
    if (phase !== 'begin') {
      void this.#read(true);
    } else if (this.#reading) {
      this.#staleRead = true;
    } else if (this.#status === 'ready') {
      this.#enterBulk();
    }
  }

  /** A changed icon is forgotten; one the manager had shown is fetched again and pushed. */
  #faviconChanged(url: string): void {
    if (!this.#favicons.delete(url)) return;
    if (this.#status !== 'ready' || !this.#mirror.hasBookmarkUrl(url)) return;
    const epoch = this.#epoch;
    browser.bentoPlaces
      .getFavicons([url], FAVICON_WIDTH)
      .then((entries) => {
        if (epoch !== this.#epoch) return;
        for (const entry of entries) this.#favicons.set(entry.url, entry.dataUrl);
        this.#emit({ type: 'bookmarks/favicons', entries });
      })
      .catch((err: unknown) =>
        console.warn('[bento-tools] bookmarks: favicon refresh failed:', err),
      );
  }

  // ---- Deltas ---------------------------------------------------------------------------

  #scheduleFlush(): void {
    if (!this.#active) return;
    this.#flushTimer ??= setTimeout(() => {
      this.#flushTimer = null;
      this.#flush();
    }, 0);
  }

  /** Sends what changed since the last flush as one `bookmarks/changed`. A delta with node
   * changes may come from a Library edit or undo, so the undo stack is read again after it. */
  #flush(): void {
    this.#dropExpiredHeld();
    const { upserts, removed, tagsDirty } = this.#mirror.takeChanges();
    const change: BookmarksChange = {};
    if (upserts.length) change.upserts = upserts;
    if (removed.length) change.removed = removed;
    if (tagsDirty) {
      const tags = this.#mirror.tagCounts();
      if (!sameTags(tags, this.#tags)) {
        this.#tags = tags;
        change.tags = tags;
      }
    }
    if (this.#sendDefaultFolder) change.defaultFolderGuid = this.#defaultFolderGuid;
    if (this.#sendViewMode) change.viewMode = this.#viewMode;
    if (this.#sendListColumns) change.listColumns = [...this.#listColumns];
    if (this.#sendSort) change.sort = this.#sort;
    if (this.#sendMobile) change.showMobileRoot = this.#showMobileRoot;
    if (this.#sendUndo) change.undo = { canUndo: this.#undo.canUndo, canRedo: this.#undo.canRedo };
    if (this.#visitChanges.size) change.visits = [...this.#visitChanges.values()];
    if (this.#created.length) change.created = this.#created;
    if (this.#sendClipboard) change.clipboard = this.#clipboard;
    this.#clearFlags();
    this.#created = [];
    if (Object.keys(change).length) this.#emit({ type: 'bookmarks/changed', change });
    if (upserts.length || removed.length) void this.#refreshUndo();
  }

  #clearFlags(): void {
    this.#sendDefaultFolder = false;
    this.#sendViewMode = false;
    this.#sendListColumns = false;
    this.#sendSort = false;
    this.#sendMobile = false;
    this.#sendUndo = false;
    this.#sendClipboard = false;
    this.#visitChanges.clear();
  }

  /** Forgets the delta that has not gone out and the held changes: a snapshot is about to carry
   * them. Created requests stay: a snapshot does not carry them. */
  #dropPending(): void {
    if (this.#flushTimer !== null) clearTimeout(this.#flushTimer);
    this.#flushTimer = null;
    this.#held.clear();
    this.#mirror.takeChanges();
    this.#clearFlags();
  }

  #emit(event: BookmarksEvent): void {
    if (!this.#active) return;
    for (const listener of this.#listeners) listener(event);
  }
}
