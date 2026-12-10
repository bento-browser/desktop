// The save the star and Cmd+D make when they open the edit popover, without React so the timing and
// the de-duplication are tested directly (EditPopover wraps it in a hook).
//
// Opening the popover saves the page unless it is already bookmarked: one `bookmarks/create` into
// the default folder with a request id, which tools answers with the GUID Places gave the bookmark
// (`resolveGuid`), so the popover can edit it as soon as the mirror shows it. A page that is already bookmarked is edited in place: the bookmark in the
// default folder, else the first by tree order.
//
// A create reaches the mirror a moment after it is sent, and the popup document can be asked again
// in between (Cmd+D twice, a star press while Cmd+D is still saving). Each ask is a new popover that
// starts from nothing, so the in-flight saves live in a ledger at module scope, keyed by page, and
// a repeat reuses the request of the save already sent instead of sending another.

import { BOOKMARK_LIMITS, type BookmarksSnapshot, type PlacesNode } from '@shared/protocol';

import {
  bookmarksForUrl,
  newPlacesGuid,
  pathOf,
  resolveGuid,
  urlKey,
  type BookmarksData,
} from '../../state/bookmarks';
import type { BookmarksAction, SendBookmarks } from './types';

/** How long a sent save may take to reach the mirror before it counts as lost: the popover
 * closes and a later ask saves again. */
export const SAVE_ACK_MS = 3000;

/** Where a new bookmark goes: Firefox's default folder, or the Bookmarks Toolbar when that folder
 * is gone (a stale preference would make the create fail). */
export function saveFolderGuid(data: BookmarksData, snapshot: BookmarksSnapshot): string {
  const folder = data.nodes.get(snapshot.defaultFolderGuid);
  return folder?.type === 'folder' && folder.guid !== snapshot.roots.root
    ? folder.guid
    : snapshot.roots.toolbar;
}

/** `a` before `b` when its path of indexes from the roots sorts first: the order of the tree. */
function compareTreeOrder(data: BookmarksData, a: PlacesNode, b: PlacesNode): number {
  const pathA = pathOf(data, a.guid);
  const pathB = pathOf(data, b.guid);
  for (let i = 0; i < Math.min(pathA.length, pathB.length); i += 1) {
    const difference = pathA[i]!.index - pathB[i]!.index;
    if (difference !== 0) return difference;
  }
  return pathA.length - pathB.length;
}

/**
 * The bookmark the popover edits for a page that is already bookmarked: the one in the default
 * folder if any, else the first by tree order. Null when the page has none.
 */
export function bookmarkToEdit(
  data: BookmarksData,
  snapshot: BookmarksSnapshot,
  url: string,
): PlacesNode | null {
  const sorted = [...bookmarksForUrl(data, url)].sort((a, b) => compareTreeOrder(data, a, b));
  return sorted.find((node) => node.parentGuid === snapshot.defaultFolderGuid) ?? sorted[0] ?? null;
}

/** What to do for one ask: the bookmark the popover will edit, and the actions that make it.
 * `actions` is empty when the page is already bookmarked or an earlier ask is still saving it.
 * `guid` is the bookmark's GUID, or the request id of the save (see `resolveGuid`). */
export interface SavePlan {
  guid: string;
  actions: BookmarksAction[];
}

/** The page an ask is for. */
export interface SaveRequest {
  url: string;
  title: string;
}

export interface SaveLedger {
  /** Plans the save of `request`. Null when it cannot be saved (not a URL, or one the store would
   * refuse as too long). */
  plan(data: BookmarksData, snapshot: BookmarksSnapshot, request: SaveRequest): SavePlan | null;
  /** The attempt that made `guid` is over (acknowledged, lost or failed): the next ask for its
   * page starts afresh. */
  settle(guid: string): void;
}

interface Pending {
  guid: string;
  sentAt: number;
}

export function createSaveLedger(options: { ttlMs?: number; now?: () => number } = {}): SaveLedger {
  const { ttlMs = SAVE_ACK_MS, now = () => Date.now() } = options;
  /** Saves sent and not yet in the mirror, by page. */
  const saves = new Map<string, Pending>();

  /** Forgets what the mirror shows, or what has waited too long. */
  const prune = (data: BookmarksData) => {
    for (const [key, pending] of saves) {
      if (data.nodes.has(resolveGuid(data, pending.guid)) || now() - pending.sentAt >= ttlMs) {
        saves.delete(key);
      }
    }
  };

  return {
    plan(data, snapshot, { url, title }) {
      const key = urlKey(url);
      if (key === null || url.length > BOOKMARK_LIMITS.url) return null;
      prune(data);
      const existing = bookmarkToEdit(data, snapshot, url);
      if (existing) return { guid: existing.guid, actions: [] };
      const inFlight = saves.get(key);
      if (inFlight) return { guid: inFlight.guid, actions: [] };

      const guid = newPlacesGuid();
      saves.set(key, { guid, sentAt: now() });
      return {
        guid,
        actions: [
          {
            type: 'bookmarks/create',
            requestId: guid,
            parentGuid: saveFolderGuid(data, snapshot),
            nodeType: 'bookmark',
            // A page without a title is saved under its address, as Firefox's own star does.
            title: (title.trim() || url).slice(0, BOOKMARK_LIMITS.title),
            url,
          },
        ],
      };
    },

    settle(guid) {
      for (const [key, pending] of saves) {
        if (pending.guid === guid) saves.delete(key);
      }
    },
  };
}

/** The saves in flight in this document, shared by every popover it shows. */
export const saveLedger = createSaveLedger();

export interface SaveFlowOptions {
  request: SaveRequest;
  ledger?: SaveLedger;
  send: SendBookmarks;
  /** Closes the popover; safe to call more than once. */
  close: () => void;
  /** The bookmark the popover edits is known (found or being saved). It is not in the mirror yet
   * when the save has just been sent: then this is the request id first, and the GUID once tools
   * answers with it. */
  onGuid: (guid: string) => void;
  /** Tools answered the save with no bookmark: it failed or was refused. */
  onFailed: () => void;
  waitMs?: number;
}

export interface SaveFlow {
  /** Feeds the latest snapshot (null until the first arrives) and the tree it carries. Call it on
   * every change. */
  update(snapshot: BookmarksSnapshot | null, data: BookmarksData): void;
  dispose(): void;
}

/**
 * One popover's save. It saves once, on the first ready snapshot, and then waits `waitMs` for the
 * mirror to show the bookmark: that wait starts when the save is sent, so loading the snapshot does
 * not use it up. A bookmark that was shown and later disappears (removed in the Library) closes
 * the popover. Waiting for the first snapshot is bounded by the popup, which closes without one.
 */
export function createSaveFlow(options: SaveFlowOptions): SaveFlow {
  const {
    request,
    send,
    close,
    onGuid,
    onFailed,
    ledger = saveLedger,
    waitMs = SAVE_ACK_MS,
  } = options;
  let guid: string | null = null;
  let seen = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stopWaiting = () => {
    clearTimeout(timer);
    timer = undefined;
  };

  return {
    update(snapshot, data) {
      if (disposed || !snapshot) return;
      if (snapshot.status === 'loadFailed') {
        // The popover shows its own notice. What was sent is no longer being waited for, and a
        // Retry that loads again picks the wait up again.
        stopWaiting();
        if (guid !== null) ledger.settle(guid);
        return;
      }
      if (guid === null) {
        const plan = ledger.plan(data, snapshot, request);
        if (!plan) {
          close();
          return;
        }
        for (const action of plan.actions) send(action);
        guid = plan.guid;
        onGuid(guid);
      }
      // The save's answer came back without a GUID: nothing was saved.
      if (data.created?.get(guid)?.every((created) => created === null)) {
        stopWaiting();
        ledger.settle(guid);
        disposed = true;
        onFailed();
        return;
      }
      const resolved = resolveGuid(data, guid);
      if (resolved !== guid) {
        ledger.settle(guid);
        guid = resolved;
        onGuid(guid);
      }
      if (data.nodes.get(guid)?.type === 'bookmark') {
        seen = true;
        stopWaiting();
        ledger.settle(guid);
        return;
      }
      if (seen) {
        stopWaiting();
        close();
        return;
      }
      const sent = guid;
      timer ??= setTimeout(() => {
        ledger.settle(sent);
        close();
      }, waitMs);
    },

    dispose() {
      disposed = true;
      stopWaiting();
    },
  };
}
