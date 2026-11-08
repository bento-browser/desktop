// The Bookmarks manager's side in bento-tools: a mirror of Firefox's own bookmarks (Places) that
// the shell documents of regular windows follow, and the writes they ask for.
//
// Firefox is the source of truth. Reads come from the `bentoPlaces` experiment (one `getTree`) and
// stay current through `browser.bookmarks` events (create, remove, move, title, url) and
// `bentoPlaces.onChanged` (tags, keywords, times, favicons, restores). Places reports no sibling
// reindex and nothing for the descendants of a removed folder, so `PlacesMirror` shifts indexes and
// drops subtrees itself. The store never special-cases its own writes: the events they cause are
// how the mirror learns of them.
//
// Deltas: changes made in one macrotask leave as one `bookmarks/changed`. A burst (more than 50
// structure events in 500 ms, or a restore or import beginning) is not applied event by event:
// the store goes quiet on the mirror, and once the events stop (or the restore ends) it reads the
// whole tree again and sends a fresh `bookmarks/snapshot`. A structure event for a node the mirror
// does not have, and Sync giving a node a new GUID (`resync`), take the same quiet read: Sync
// reports removals before moves, so an event can name a node the mirror already dropped. A tags,
// keyword or time change for an unknown node is held briefly instead, because Sync reports a new
// bookmark's tags and keyword beside its creation and they can arrive before `onCreated`.
//
// Loading: `init()` reads the tree once; when that fails the store is `loadFailed`, every action
// is refused (logged, nothing written) and `requestSnapshot` tries again. Writes run one at a time
// in arrival order, so an action that names a node an earlier one created (a client GUID) finds it.

import { BOOKMARK_LIMITS } from '@shared/protocol';
import type {
  Action,
  BookmarkFavicon,
  BookmarksChange,
  BookmarksSnapshot,
  BookmarksViewMode,
  Event,
  PlacesNode,
  PlacesNodeType,
  PlacesTag,
} from '@shared/protocol';
import type { PlacesChangeEvent } from './global';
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

/** Opens one URL in the asking window's active workspace. `first` is true for the first URL of
 * an open-all, which is the one that takes focus. */
export type UrlOpener = (url: string, first: boolean) => Promise<void> | void;

type Status = 'loading' | 'ready' | 'loadFailed';

/** The changes that name one bookmark and can arrive before its `onCreated`. */
type MetaEvent = Extract<PlacesChangeEvent, { kind: 'tags' | 'keyword' | 'time' }>;

/** storage.local key of the manager's own preferences (the view mode). */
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

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/**
 * The order `bookmarks/sortByName` gives a folder: folders first, then bookmarks, each by title
 * (a bookmark without one by its URL), then separators in their existing relative order.
 */
export function sortedByName(children: readonly PlacesNode[]): PlacesNode[] {
  const label = (node: PlacesNode) => node.title || node.url || '';
  const named = (type: PlacesNodeType) =>
    children
      .filter((node) => node.type === type)
      .sort((a, b) => collator.compare(label(a), label(b)));
  return [
    ...named('folder'),
    ...named('bookmark'),
    ...children.filter((n) => n.type === 'separator'),
  ];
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

export interface PlacesBookmarksDeps {
  /** The "Saved panels" folder's GUID, or null while there is none. Read for every snapshot. */
  savedPanelsFolderGuid: () => string | null;
}

export class PlacesBookmarksStore {
  readonly #deps: PlacesBookmarksDeps;
  readonly #mirror = new PlacesMirror();
  readonly #favicons = new FaviconCache(FAVICON_CACHE_SIZE);
  readonly #listeners = new Set<Listener>();

  #status: Status = 'loading';
  #tags: PlacesTag[] = [];
  #defaultFolderGuid: string = PLACES_ROOTS.toolbar;
  #viewMode: BookmarksViewMode = 'grid';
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
  #writes: Promise<void> = Promise.resolve();

  constructor(deps: PlacesBookmarksDeps) {
    this.#deps = deps;
  }

  // ---- Loading and state ----------------------------------------------------------------

  /** Reads the tree, the tags and the view mode and starts following Places. Resolves when that
   * has settled and never rejects. When Places cannot be read the store is `loadFailed`; a later
   * call (or `requestSnapshot`) tries again. A no-op once loaded. */
  init(): Promise<void> {
    if (this.#status === 'ready') return Promise.resolve();
    return this.#reading ?? this.#read(false);
  }

  /** The current state. While the store has not loaded it is `loadFailed` with no data; nothing
   * observes that before the load settles. */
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
    };
  }

  /** Subscribe to the snapshots, deltas and favicons the store pushes. */
  onEvent(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** For `bookmarks/requestSnapshot`: retries a failed load, then answers with the state. The
   * default folder is read again, since Firefox's own star panel changes it without an event. */
  async requestSnapshot(): Promise<BookmarksSnapshot> {
    if (this.#reading) await this.#reading;
    else if (this.#status !== 'ready' || this.#needsRead) {
      await this.#read(this.#status === 'loadFailed');
    }
    if (this.#status === 'ready') await this.#refreshDefaultFolder();
    return this.snapshot();
  }

  // ---- Actions --------------------------------------------------------------------------
  //
  // Every action waits for the load, is refused (logged) while the store is `loadFailed`, and
  // never rejects. Writes run in arrival order; `open`, `openAll`, `openGuids` and
  // `requestFavicons` do not wait for earlier writes.

  create(info: Fields<'bookmarks/create'>): Promise<void> {
    return this.#write('create', async () => {
      if (info.guid && this.#mirror.has(info.guid))
        return this.#refuse('create', 'the GUID exists');
      if (info.parentGuid === PLACES_ROOTS.root || info.parentGuid === TAGS_ROOT) {
        return this.#refuse('create', 'that folder holds no bookmarks');
      }
      if (info.nodeType === 'bookmark' && !info.url) return this.#refuse('create', 'no URL');
      const bookmark = info.nodeType === 'bookmark';
      await browser.bentoPlaces.insert({
        ...(info.guid ? { guid: info.guid } : {}),
        parentGuid: info.parentGuid,
        ...(info.index !== undefined ? { index: info.index } : {}),
        type: info.nodeType,
        ...(info.nodeType !== 'separator' && info.title !== undefined ? { title: info.title } : {}),
        ...(bookmark && info.url ? { url: info.url } : {}),
        ...(bookmark && info.tags?.length ? { tags: info.tags } : {}),
      });
    });
  }

  update({ guid, title, url }: Fields<'bookmarks/update'>): Promise<void> {
    return this.#write('update', async () => {
      if (isRootGuid(guid)) return this.#refuse('update', 'a root cannot be edited');
      const type = this.#mirror.get(guid)?.type;
      if (type === 'separator') return this.#refuse('update', 'a separator has nothing to edit');
      if (url !== undefined && type === 'folder')
        return this.#refuse('update', 'a folder has no URL');
      const changes: { title?: string; url?: string } = {};
      if (title !== undefined) changes.title = title;
      if (url !== undefined) changes.url = url;
      if (Object.keys(changes).length) await browser.bookmarks.update(guid, changes);
    });
  }

  move({ guids, parentGuid, index }: Fields<'bookmarks/move'>): Promise<void> {
    return this.#write('move', async () => {
      if (guids.some(isRootGuid)) return this.#refuse('move', 'a root cannot move');
      if (!guids.length) return;
      await browser.bentoPlaces.moveToFolder([...new Set(guids)], parentGuid, index ?? -1);
    });
  }

  /** Removes nodes (a folder with its subtree). Nodes inside another listed folder are left out
   * of the call, since the folder takes them. */
  remove({ guids }: Fields<'bookmarks/remove'>): Promise<void> {
    return this.#write('remove', async () => {
      if (guids.some(isRootGuid)) return this.#refuse('remove', 'a root cannot be removed');
      const listed = new Set(guids);
      const top = [...listed].filter((guid) => !this.#mirror.hasAncestorIn(guid, listed));
      if (top.length) await browser.bentoPlaces.remove(top);
    });
  }

  /** Undo of a removal: puts the subtree back with its GUIDs, dates, tags and keywords. */
  restore({ nodes }: Fields<'bookmarks/restore'>): Promise<void> {
    return this.#write('restore', async () => {
      if (nodes.some((node) => this.#mirror.has(node.guid))) {
        return this.#refuse('restore', 'a GUID exists');
      }
      if (!nodes.length) return;
      await browser.bentoPlaces.insertTree(nodes);
      // `onCreated` carries only the added time, which the mirror takes as the modified time too;
      // a later delete and Undo would write that back. A read under way has the right times.
      if (this.#reading || this.#bulk) return;
      for (const node of nodes) {
        // insertTree never sets a modified time before the added time.
        const lastModified = Math.max(node.lastModified, node.dateAdded);
        this.#applyOrHold({
          kind: 'time',
          guid: node.guid,
          dateAdded: node.dateAdded,
          lastModified,
        });
      }
      this.#scheduleFlush();
    });
  }

  setTags({ url, tags }: Fields<'bookmarks/setTags'>): Promise<void> {
    return this.#write('setTags', () => browser.bentoPlaces.setTags(url, tags));
  }

  /** Replaces the keyword the manager shows for the URL, which need not be the URL's first in
   * Places (a URL can hold one keyword per POST data). */
  setKeyword({ url, keyword }: Fields<'bookmarks/setKeyword'>): Promise<void> {
    return this.#write('setKeyword', () =>
      browser.bentoPlaces.setKeyword(url, keyword, this.#mirror.keywordOf(url) ?? null),
    );
  }

  sortByName({ parentGuid }: Fields<'bookmarks/sortByName'>): Promise<void> {
    return this.#write('sortByName', async () => {
      const children = this.#mirror
        .childrenOf(parentGuid)
        .flatMap((guid) => this.#mirror.get(guid) ?? []);
      const ordered = sortedByName(children).map((node) => node.guid);
      if (ordered.some((guid, at) => guid !== children[at]?.guid)) {
        await browser.bentoPlaces.reorder(parentGuid, ordered);
      }
    });
  }

  setDefaultFolder({ guid }: Fields<'bookmarks/setDefaultFolder'>): Promise<void> {
    return this.#write('setDefaultFolder', async () => {
      await browser.bentoPlaces.setDefaultFolder(guid);
      this.#defaultFolderGuid = await browser.bentoPlaces.getDefaultFolder();
      this.#sendDefaultFolder = true;
      this.#scheduleFlush();
    });
  }

  setViewMode({ mode }: Fields<'bookmarks/setViewMode'>): Promise<void> {
    return this.#write('setViewMode', async () => {
      this.#viewMode = mode;
      this.#sendViewMode = true;
      this.#scheduleFlush();
      await browser.storage.local.set({ [UI_KEY]: { viewMode: mode } });
    });
  }

  /**
   * Saves open tabs as bookmarks, in `tabIds` order, at `index` of the folder (appended when
   * null). Closed and private tabs and tabs on anything but a web, file or about: page are skipped;
   * a skipped tab leaves its client GUID unused and does not shift the others. A repeated tab id
   * counts once. A GUID that exists or repeats refuses the whole action.
   */
  saveTabs({ parentGuid, index, tabIds, guids }: Fields<'bookmarks/saveTabs'>): Promise<void> {
    return this.#write('saveTabs', async () => {
      if (
        guids &&
        (new Set(guids).size !== guids.length || guids.some((g) => this.#mirror.has(g)))
      ) {
        return this.#refuse('saveTabs', 'a GUID exists or repeats');
      }
      const slots = new Map<number, number>();
      tabIds.forEach((tabId, slot) => {
        if (!slots.has(tabId)) slots.set(tabId, slot);
      });
      const tabs = await Promise.all(
        [...slots.keys()].map((tabId) => browser.tabs.get(tabId).catch(() => null)),
      );
      const slotOf = [...slots.values()];
      let saved = 0;
      for (const [at, tab] of tabs.entries()) {
        if (!tab || tab.incognito || !isPageUrl(tab.url)) continue;
        const guid = guids?.[slotOf[at]!];
        await browser.bentoPlaces.insert({
          ...(guid ? { guid } : {}),
          parentGuid,
          ...(index !== null ? { index: index + saved } : {}),
          type: 'bookmark',
          title: tab.title?.trim() || tab.url,
          url: tab.url,
        });
        saved++;
      }
    });
  }

  /** Opens a bookmark through `opener`; nothing happens for a folder, a separator, or a URL that
   * is not a web, file or about: page. */
  open(guid: string, opener: UrlOpener): Promise<void> {
    return this.#whenReady('open', async () => {
      const node = this.#mirror.get(guid);
      if (node?.type !== 'bookmark' || !isPageUrl(node.url)) {
        return this.#refuse('open', 'not a page bookmark');
      }
      await opener(node.url, true);
    });
  }

  /** Opens the direct bookmark children of a folder, in order, through `opener` one at a time. */
  openAll(parentGuid: string, opener: UrlOpener): Promise<void> {
    return this.#whenReady('openAll', () =>
      this.#openInOrder(this.#mirror.childrenOf(parentGuid), opener),
    );
  }

  /** Opens the listed bookmarks in that order, like `openAll`. A GUID that is unknown or not a
   * page bookmark is skipped. */
  openGuids(guids: readonly string[], opener: UrlOpener): Promise<void> {
    return this.#whenReady('openAll', () => this.#openInOrder(guids, opener));
  }

  /** Opens the page bookmarks among `guids` one at a time, so each panel or tab is in place before
   * the next is created. Bookmarks that are not web, file or about: pages are skipped; at most
   * `BOOKMARK_LIMITS.openAll` are opened. */
  async #openInOrder(guids: readonly string[], opener: UrlOpener): Promise<void> {
    const urls = guids
      .flatMap((guid) => {
        const node = this.#mirror.get(guid);
        return node?.type === 'bookmark' && isPageUrl(node.url) ? [node.url] : [];
      })
      .slice(0, BOOKMARK_LIMITS.openAll);
    for (const [at, url] of urls.entries()) await opener(url, at === 0);
  }

  /**
   * Answers with the favicons of `urls`: the cached ones at once through `reply`, the rest after one
   * batched read from Places (`reply` again). A page without an icon answers `dataUrl: null`.
   */
  requestFavicons(urls: readonly string[], reply: (event: BookmarksEvent) => void): Promise<void> {
    return this.#whenReady('favicons/request', async () => {
      const hits: BookmarkFavicon[] = [];
      const misses: string[] = [];
      for (const url of new Set(urls)) {
        const cached = this.#favicons.get(url);
        if (cached === undefined) misses.push(url);
        else hits.push({ url, dataUrl: cached });
      }
      if (hits.length) reply({ type: 'bookmarks/favicons', entries: hits });
      for (let from = 0; from < misses.length; from += FAVICON_BATCH) {
        const entries = await browser.bentoPlaces.getFavicons(
          misses.slice(from, from + FAVICON_BATCH),
          FAVICON_WIDTH,
        );
        for (const { url, dataUrl } of entries) this.#favicons.set(url, dataUrl);
        reply({ type: 'bookmarks/favicons', entries });
      }
    });
  }

  // ---- Running actions ------------------------------------------------------------------

  /** Runs a write once the load has settled and the writes before it are done. */
  #write(label: string, task: () => Promise<void>): Promise<void> {
    this.#writes = this.#writes.then(() => this.#whenReady(label, task));
    return this.#writes;
  }

  /** Runs `task` when the store is loaded and not re-reading the tree; refuses it while the store
   * is `loadFailed`. Never rejects. */
  async #whenReady(label: string, task: () => Promise<void>): Promise<void> {
    await this.#reading;
    if (this.#status !== 'ready') {
      this.#refuse(label, 'the bookmarks are not loaded');
      return;
    }
    try {
      await task();
    } catch (err) {
      console.warn(`[bento-tools] bookmarks/${label} failed:`, err);
    }
  }

  #refuse(label: string, why: string): void {
    console.warn(`[bento-tools] bookmarks/${label} refused: ${why}`);
  }

  // ---- Reading the tree -----------------------------------------------------------------

  /** Reads the whole tree and replaces the mirror; `announce` sends the result to the windows as
   * a snapshot. Joins a read already under way, which then counts as possibly stale. */
  #read(announce: boolean): Promise<void> {
    if (this.#reading) {
      this.#staleRead = true;
      return this.#reading;
    }
    this.#clearQuiet();
    this.#bulk = false;
    this.#reading = this.#readTree(announce).finally(() => {
      this.#reading = null;
    });
    return this.#reading;
  }

  async #readTree(announce: boolean): Promise<void> {
    const loaded = this.#status === 'ready';
    try {
      // Listen first, so nothing between the read and the first event is missed.
      this.#listen();
      for (let pass = 1; ; pass++) {
        this.#staleRead = false;
        const [tree, tags] = await Promise.all([
          browser.bentoPlaces.getTree(),
          browser.bentoPlaces.fetchTags(),
        ]);
        this.#mirror.load(tree.nodes);
        this.#loads++;
        this.#tags = tags;
        this.#defaultFolderGuid = tree.defaultFolderGuid;
        if (!this.#staleRead) break;
        // Events arrived during the read; it may predate them. Read again, and if they keep
        // coming wait for quiet instead.
        if (pass === MAX_READ_PASSES) {
          this.#armQuiet();
          break;
        }
      }
      if (!loaded) await this.#loadViewMode();
      this.#status = 'ready';
      this.#needsRead = false;
      this.#dropPending();
      if (announce) this.#emit({ type: 'bookmarks/snapshot', snapshot: this.snapshot() });
    } catch (err) {
      console.error('[bento-tools] PlacesBookmarksStore: reading the bookmarks failed:', err);
      // A failed re-read keeps the last tree; a failed first read leaves nothing to show.
      if (loaded) this.#needsRead = true;
      else this.#status = 'loadFailed';
    }
  }

  async #loadViewMode(): Promise<void> {
    try {
      const stored: unknown = (await browser.storage.local.get(UI_KEY))[UI_KEY];
      const mode = (stored as { viewMode?: unknown } | undefined)?.viewMode;
      if (mode === 'grid' || mode === 'list') this.#viewMode = mode;
    } catch {
      // Unreadable preferences leave the default.
    }
  }

  async #refreshDefaultFolder(): Promise<void> {
    try {
      const guid = await browser.bentoPlaces.getDefaultFolder();
      if (guid === this.#defaultFolderGuid) return;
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
      default:
        if (!this.#accepts(false)) return;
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
        this.#mirror.setKeyword(event.guid, event.keyword, event.postData);
        break;
      case 'time':
        this.#mirror.setTimes(event.guid, event.dateAdded, event.lastModified);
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
   * Gives a bookmark whose URL changed the tags and keyword Places holds for the new URL. Firefox
   * moves the keyword (and reports it) before it reports the URL, so the node keeps what it has
   * until the answer arrives.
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
        console.warn("[bento-tools] bookmarks: reading a URL's tags and keyword failed:", err),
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
    browser.bentoPlaces
      .getFavicons([url], FAVICON_WIDTH)
      .then((entries) => {
        for (const entry of entries) this.#favicons.set(entry.url, entry.dataUrl);
        this.#emit({ type: 'bookmarks/favicons', entries });
      })
      .catch((err: unknown) =>
        console.warn('[bento-tools] bookmarks: favicon refresh failed:', err),
      );
  }

  // ---- Deltas ---------------------------------------------------------------------------

  #scheduleFlush(): void {
    this.#flushTimer ??= setTimeout(() => {
      this.#flushTimer = null;
      this.#flush();
    }, 0);
  }

  /** Sends what changed since the last flush as one `bookmarks/changed`. */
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
    this.#sendDefaultFolder = false;
    this.#sendViewMode = false;
    if (Object.keys(change).length) this.#emit({ type: 'bookmarks/changed', change });
  }

  /** Forgets the delta that has not gone out and the held changes: a snapshot is about to carry
   * them. */
  #dropPending(): void {
    if (this.#flushTimer !== null) clearTimeout(this.#flushTimer);
    this.#flushTimer = null;
    this.#held.clear();
    this.#mirror.takeChanges();
    this.#sendDefaultFolder = false;
    this.#sendViewMode = false;
  }

  #emit(event: BookmarksEvent): void {
    for (const listener of this.#listeners) listener(event);
  }
}
