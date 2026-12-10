// Downstream mirror of Firefox's bookmark tree (Places), as bento-tools reads it (§4.2 mirror
// pattern). Tools is the only writer: the Bookmarks view dispatches `bookmarks/*` actions, tools
// writes to Places, and the bridge hands the answers to the setters below: `apply` for a full
// `bookmarks/snapshot`, `applyChange` for a live `bookmarks/changed` delta, `applyFavicons` for
// `bookmarks/favicons`, `applyOpenPrepared` for `bookmarks/openPrepared`, `applyFileResult` for
// `bookmarks/fileResult`, `applyNotice` for `bookmarks/notice`, and `reset` when the Bookmarks
// manager is off (tools has dropped its mirror too). There is no other setter on purpose. A direct
// edit here would put the view ahead of what Firefox stores.
//
// The snapshot is null until the first one arrives, and again after `reset`. Tools sends it to the
// documents of regular windows only, so a private window's mirror stays null.
//
// `nodes`, `children`, `byUrl`, `tags`, `visits` and `created` are the data; `snapshot` carries the
// rest (`status`, `roots`, `defaultFolderGuid`, `savedPanelsFolderGuid`, `viewMode`, `listColumns`, `sort`,
// `showMobileRoot`, `undo`, `clipboard`) and is kept current, nodes, tags and visits included, so it can be read
// like a full snapshot. Maps and arrays are replaced, never edited in place, so a selector that
// returns one stays stable between changes.
//
// Places chooses the GUID of a new node. A create or save sends a request id (`newPlacesGuid()`),
// and tools answers which GUIDs it got in `BookmarksChange.created`; `createdGuids` and
// `resolveGuid` turn a request id into those GUIDs once the nodes are in the mirror.

import { create } from 'zustand';
import type {
  BookmarkFavicon,
  BookmarkVisit,
  BookmarksChange,
  BookmarksFileResult,
  BookmarksNotice,
  BookmarksOpenPrepared,
  BookmarksSnapshot,
  PlacesNode,
  PlacesTag,
} from '@shared/protocol';

export interface BookmarksData {
  nodes: ReadonlyMap<string, PlacesNode>;
  /** Child GUIDs of each folder (and of the root), sorted by `index`. */
  children: ReadonlyMap<string, readonly string[]>;
  /** GUIDs of the bookmarks at each `urlKey`. */
  byUrl: ReadonlyMap<string, readonly string[]>;
  /** The GUIDs Places gave the nodes of each recent request, by request id; null where a request
   * created nothing (a skipped tab). */
  created?: ReadonlyMap<string, readonly (string | null)[]>;
}

interface BookmarksState extends BookmarksData {
  snapshot: BookmarksSnapshot | null;
  nodes: Map<string, PlacesNode>;
  children: Map<string, string[]>;
  byUrl: Map<string, string[]>;
  created: Map<string, readonly (string | null)[]>;
  tags: PlacesTag[];
  /** The history of bookmarked URLs, by URL as tools sends it (the node's `url`). Only URLs with
   * a visit are present. */
  visits: Map<string, BookmarkVisit>;
  /** Page URL to a data URI, or null when Firefox has no icon for it. */
  favicons: Map<string, string | null>;
  /** The latest answer to `bookmarks/prepareOpen`; match its `requestId`. */
  openPrepared: BookmarksOpenPrepared | null;
  /** The latest answer to a file action (export, import, backup, restore, list of backups); match
   * its `requestId`. */
  fileResult: BookmarksFileResult | null;
  /** The latest thing an action this window sent has to say (it failed, was refused, or did less
   * than asked). A new object for every notice, so the same text twice is two notices. */
  notice: BookmarksNotice | null;
  /** The latest paste whose clipboard held addresses that are not URLs (the Library's paste
   * error); match its `requestId`. */
  pasteInvalid: { requestId: string; invalid: readonly string[] } | null;
  apply: (snapshot: BookmarksSnapshot) => void;
  applyChange: (change: BookmarksChange) => void;
  applyFavicons: (entries: readonly BookmarkFavicon[]) => void;
  applyOpenPrepared: (prepared: BookmarksOpenPrepared) => void;
  applyFileResult: (result: BookmarksFileResult) => void;
  applyNotice: (notice: BookmarksNotice) => void;
  /** Back to the state before the first snapshot; nothing to do when it is there already. */
  reset: () => void;
}

/**
 * The key "this page is already bookmarked" compares on: the URL in its canonical form (a web
 * address gets a lowercased host and an explicit path). Null for text that is not a URL.
 */
export function urlKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    return new URL(url).href;
  } catch {
    return null;
  }
}

/** 9 random bytes as base64url, which is 12 characters: the shape of a Places GUID, used as the
 * request id of a create or save (and of a removal the view may undo). */
export function newPlacesGuid(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_');
}

// --- Building and editing the indexes ---------------------------------------------------------

type Indexes = Pick<BookmarksState, 'nodes' | 'children' | 'byUrl'>;

const indexOf = (nodes: ReadonlyMap<string, PlacesNode>) => (a: string, b: string) =>
  (nodes.get(a)?.index ?? 0) - (nodes.get(b)?.index ?? 0);

function bookmarkKey(node: PlacesNode): string | null {
  return node.type === 'bookmark' ? urlKey(node.url) : null;
}

function addUrl(byUrl: Map<string, string[]>, node: PlacesNode): void {
  const key = bookmarkKey(node);
  if (key !== null) byUrl.set(key, [...(byUrl.get(key) ?? []), node.guid]);
}

function dropUrl(byUrl: Map<string, string[]>, node: PlacesNode): void {
  const key = bookmarkKey(node);
  if (key === null) return;
  const rest = (byUrl.get(key) ?? []).filter((guid) => guid !== node.guid);
  if (rest.length) byUrl.set(key, rest);
  else byUrl.delete(key);
}

function build(list: readonly PlacesNode[]): Indexes {
  const nodes = new Map(list.map((node) => [node.guid, node]));
  const children = new Map<string, string[]>();
  const byUrl = new Map<string, string[]>();
  for (const node of nodes.values()) {
    if (node.parentGuid !== null) {
      const siblings = children.get(node.parentGuid);
      if (siblings) siblings.push(node.guid);
      else children.set(node.parentGuid, [node.guid]);
    }
    addUrl(byUrl, node);
  }
  for (const siblings of children.values()) siblings.sort(indexOf(nodes));
  return { nodes, children, byUrl };
}

/** A copy of the indexes with the change applied: removals first, so a node removed and put back
 * in the same change ends up present, then upserts. Tools lists every removed node, a folder's
 * descendants included, so exactly those go: a child that moved out of a removed folder in the
 * same change keeps its own subtree. Touched folders are re-sorted by index. */
function edit(current: Indexes, change: BookmarksChange): Indexes {
  const data: Indexes = {
    nodes: new Map(current.nodes),
    children: new Map(current.children),
    byUrl: new Map(current.byUrl),
  };
  const unlink = (parentGuid: string, guid: string) => {
    const siblings = data.children.get(parentGuid);
    if (siblings)
      data.children.set(
        parentGuid,
        siblings.filter((entry) => entry !== guid),
      );
  };

  const gone = new Set(change.removed);
  // Each folder that loses children is filtered once; a removed folder's own list just goes.
  const losing = new Set<string>();
  for (const guid of gone) {
    const node = data.nodes.get(guid);
    if (!node) continue;
    dropUrl(data.byUrl, node);
    data.nodes.delete(guid);
    data.children.delete(guid);
    if (node.parentGuid) losing.add(node.parentGuid);
  }
  for (const parentGuid of losing) {
    const siblings = data.children.get(parentGuid);
    if (siblings)
      data.children.set(
        parentGuid,
        siblings.filter((guid) => !gone.has(guid)),
      );
  }

  const touched = new Set<string>();
  for (const node of change.upserts ?? []) {
    const previous = data.nodes.get(node.guid);
    if (previous) {
      dropUrl(data.byUrl, previous);
      if (previous.parentGuid && previous.parentGuid !== node.parentGuid) {
        unlink(previous.parentGuid, node.guid);
      }
    }
    data.nodes.set(node.guid, node);
    addUrl(data.byUrl, node);
    if (node.parentGuid !== null) {
      const siblings = data.children.get(node.parentGuid) ?? [];
      if (!siblings.includes(node.guid))
        data.children.set(node.parentGuid, [...siblings, node.guid]);
      touched.add(node.parentGuid);
    }
  }
  const byIndex = indexOf(data.nodes);
  for (const parentGuid of touched) {
    data.children.set(parentGuid, [...(data.children.get(parentGuid) ?? [])].sort(byIndex));
  }
  return data;
}

// --- The store ----------------------------------------------------------------------------------

const EMPTY: Indexes = { nodes: new Map(), children: new Map(), byUrl: new Map() };
/** Requests whose created GUIDs are kept, oldest dropped first. */
const MAX_CREATED = 100;

const hasVisit = (visit: BookmarkVisit) => visit.visitCount > 0 || visit.lastVisitDate !== null;

function withVisits(
  current: ReadonlyMap<string, BookmarkVisit>,
  entries: readonly BookmarkVisit[],
): Map<string, BookmarkVisit> {
  const visits = new Map(current);
  for (const visit of entries) {
    if (hasVisit(visit)) visits.set(visit.url, visit);
    else visits.delete(visit.url);
  }
  return visits;
}

/** The newest paste in the change that could not read some addresses. */
function latestInvalid(change: BookmarksChange): Pick<BookmarksState, 'pasteInvalid'> | null {
  const found = [...(change.created ?? [])].reverse().find((entry) => entry.invalid?.length);
  return found?.invalid
    ? { pasteInvalid: { requestId: found.requestId, invalid: found.invalid } }
    : null;
}

function withCreated(
  current: ReadonlyMap<string, readonly (string | null)[]>,
  change: BookmarksChange,
): Map<string, readonly (string | null)[]> {
  const created = new Map(current);
  for (const { requestId, guids } of change.created ?? []) {
    created.delete(requestId);
    created.set(requestId, guids);
  }
  for (const requestId of created.keys()) {
    if (created.size <= MAX_CREATED) break;
    created.delete(requestId);
  }
  return created;
}

/** The store without its setters. */
type MirrorData = Omit<BookmarksState, `apply${string}` | 'reset'>;

/** The mirror before the first snapshot. */
const initialData = (): MirrorData => ({
  snapshot: null,
  ...EMPTY,
  created: new Map(),
  tags: [],
  visits: new Map(),
  favicons: new Map(),
  openPrepared: null,
  fileResult: null,
  notice: null,
  pasteInvalid: null,
});

const isInitial = (state: BookmarksState) =>
  state.snapshot === null &&
  state.nodes.size === 0 &&
  state.created.size === 0 &&
  state.tags.length === 0 &&
  state.visits.size === 0 &&
  state.favicons.size === 0 &&
  state.openPrepared === null &&
  state.fileResult === null &&
  state.notice === null &&
  state.pasteInvalid === null;

/** Pages whose favicons this document has asked tools for (`BookmarkPopup/favicons.ts`), so it
 * asks once per page. Nothing draws it, so it is not store state, but it goes with the mirror:
 * `reset` empties it, or a document left loaded across Off and On would never ask again. */
export const requestedFavicons = new Set<string>();

export const useBookmarksStore = create<BookmarksState>((set) => ({
  ...initialData(),
  reset: () => {
    requestedFavicons.clear();
    set((state) => (isInitial(state) ? state : initialData()));
  },
  apply: (snapshot) =>
    set({
      snapshot,
      ...build(snapshot.nodes),
      tags: snapshot.tags,
      visits: withVisits(new Map(), snapshot.visits),
    }),
  applyChange: (change) =>
    set((state) => {
      // A delta can only follow the snapshot it patches.
      if (!state.snapshot) return state;
      const edited = change.upserts?.length || change.removed?.length ? edit(state, change) : null;
      const tags = change.tags ?? state.tags;
      const visits = change.visits?.length ? withVisits(state.visits, change.visits) : state.visits;
      return {
        ...edited,
        tags,
        visits,
        ...(change.created?.length ? { created: withCreated(state.created, change) } : {}),
        ...latestInvalid(change),
        snapshot: {
          ...state.snapshot,
          nodes: edited ? [...edited.nodes.values()] : state.snapshot.nodes,
          tags,
          visits: visits === state.visits ? state.snapshot.visits : [...visits.values()],
          defaultFolderGuid: change.defaultFolderGuid ?? state.snapshot.defaultFolderGuid,
          viewMode: change.viewMode ?? state.snapshot.viewMode,
          listColumns: change.listColumns ?? state.snapshot.listColumns,
          sort: change.sort ?? state.snapshot.sort,
          showMobileRoot: change.showMobileRoot ?? state.snapshot.showMobileRoot,
          undo: change.undo ?? state.snapshot.undo,
          clipboard: change.clipboard ?? state.snapshot.clipboard,
        },
      };
    }),
  applyFavicons: (entries) =>
    set((state) => {
      if (!entries.length) return state;
      const favicons = new Map(state.favicons);
      for (const { url, dataUrl } of entries) favicons.set(url, dataUrl);
      return { favicons };
    }),
  applyOpenPrepared: (openPrepared) => set({ openPrepared }),
  applyFileResult: (fileResult) => set({ fileResult }),
  applyNotice: (notice) => set({ notice: { ...notice } }),
}));

// --- Selectors ----------------------------------------------------------------------------------

const NO_NODES: PlacesNode[] = [];

/** A selector that builds an array hands back the previous one when nothing in it changed, so
 * `useBookmarksStore((state) => childrenOf(state, guid))` does not loop or re-render. */
function stable<K extends object>(cache: WeakMap<K, PlacesNode[]>, key: K, next: PlacesNode[]) {
  const previous = cache.get(key);
  if (previous?.length === next.length && previous.every((node, i) => node === next[i])) {
    return previous;
  }
  cache.set(key, next);
  return next;
}

const resolve = (nodes: ReadonlyMap<string, PlacesNode>, guids: readonly string[]) =>
  guids.flatMap((guid) => nodes.get(guid) ?? []);

const childrenCache = new WeakMap<readonly string[], PlacesNode[]>();

/** The children of a folder in index order; empty for a bookmark or an unknown GUID. */
export function childrenOf(state: BookmarksData, guid: string): PlacesNode[] {
  const guids = state.children.get(guid);
  return guids ? stable(childrenCache, guids, resolve(state.nodes, guids)) : NO_NODES;
}

/** Firefox lists Mobile Bookmarks while it holds anything, and always once Sync has set
 * `browser.bookmarks.showMobileBookmarks` (`snapshot.showMobileRoot`). */
export function showsMobileRoot(
  data: BookmarksData,
  { roots, showMobileRoot }: Pick<BookmarksSnapshot, 'roots' | 'showMobileRoot'>,
): boolean {
  return showMobileRoot || (data.children.get(roots.mobile)?.length ?? 0) > 0;
}

const pathCache = new WeakMap<ReadonlyMap<string, PlacesNode>, Map<string, PlacesNode[]>>();

/** The folders from the top root (Bookmarks Toolbar, Menu, Other or Mobile) down to the node, the
 * node last. The invisible `root________` is left out, and an unknown GUID has no path. */
export function pathOf(state: BookmarksData, guid: string): PlacesNode[] {
  const path: PlacesNode[] = [];
  for (let node = state.nodes.get(guid); node && node.parentGuid !== null;) {
    path.unshift(node);
    if (path.length > state.nodes.size) return NO_NODES; // a cycle: the data is broken
    node = state.nodes.get(node.parentGuid);
  }
  let byGuid = pathCache.get(state.nodes);
  if (!byGuid) pathCache.set(state.nodes, (byGuid = new Map()));
  const previous = byGuid.get(guid);
  if (previous?.length === path.length && previous.every((node, i) => node === path[i])) {
    return previous;
  }
  byGuid.set(guid, path);
  return path;
}

/** Whether Paste into `parentGuid` is offered: the clipboard holds something to paste (Firefox's
 * own test, kept current by `bookmarks/clipboard/refresh`) and the target is a folder below the
 * invisible root. A cut folder cannot go into itself or below itself. */
export function canPasteInto(
  data: BookmarksData,
  snapshot: Pick<BookmarksSnapshot, 'roots' | 'clipboard'> | null,
  parentGuid: string,
): boolean {
  if (!snapshot?.clipboard.canPaste || parentGuid === snapshot.roots.root) return false;
  if (data.nodes.get(parentGuid)?.type !== 'folder') return false;
  const cut = new Set(snapshot.clipboard.cut);
  return !pathOf(data, parentGuid).some((node) => cut.has(node.guid));
}

/** The GUIDs a request created, in request order without the slots that created nothing, once
 * tools has answered and every one of them is in the mirror; null before. */
export function createdGuids(data: BookmarksData, requestId: string): string[] | null {
  const guids = data.created?.get(requestId);
  if (!guids) return null;
  const made = guids.filter((guid): guid is string => guid !== null);
  return made.every((guid) => data.nodes.has(guid)) ? made : null;
}

/** The GUID `id` stands for: the first node a request with that id created, once it is in the
 * mirror, else `id` itself (a GUID, or a request still on its way). */
export function resolveGuid(data: BookmarksData, id: string): string {
  return createdGuids(data, id)?.[0] ?? id;
}

const byUrlCache = new WeakMap<readonly string[], PlacesNode[]>();

/** Every bookmark of a page, whichever folder it is in. */
export function bookmarksForUrl(
  state: BookmarksData,
  url: string | null | undefined,
): PlacesNode[] {
  const key = urlKey(url);
  const guids = key === null ? undefined : state.byUrl.get(key);
  return guids ? stable(byUrlCache, guids, resolve(state.nodes, guids)) : NO_NODES;
}

/** The tab shape the bookmarked-tabs signal reads. */
interface TabForUrl {
  id: number;
  windowId: number;
  url?: string;
}

/** The ids of the tabs whose page is bookmarked, ascending; only this window's when it is given. */
export function bookmarkedTabIds(
  state: Pick<BookmarksData, 'byUrl'>,
  tabs: Iterable<TabForUrl>,
  windowId: number | null = null,
): number[] {
  const ids: number[] = [];
  for (const tab of tabs) {
    if (windowId !== null && tab.windowId !== windowId) continue;
    const key = urlKey(tab.url);
    if (key !== null && state.byUrl.has(key)) ids.push(tab.id);
  }
  return ids.sort((a, b) => a - b);
}
