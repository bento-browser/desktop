// What the view's menus, keys, inspector and drops do: each one is a `bookmarks/*` action handed to
// `send`. There is no optimistic state, so a rejected action leaves the screen as it was, and what
// should follow a change (select the folder just created and rename it, scroll to the bookmark
// just saved) waits for tools to say which GUIDs Places gave the request id it sent, and for those
// nodes to show in the mirror (followups.ts, `createdGuids`). The mirror
// is read through a ref, so the handlers stay the same objects between renders. A selection has no
// size limit but an action does (`BOOKMARK_LIMITS`), so a bulk move, delete or save is sent as
// several actions; tools runs its writes one after another, in the order they arrive.

import { useMemo } from 'react';
import type { RefObject } from 'react';
import { BOOKMARK_LIMITS, type PlacesNode } from '@shared/protocol';

import { createdGuids, newPlacesGuid } from '../../state/bookmarks';
import { exists, type Followup } from './followups';
import type { MenuHandlers } from './menuEntries';
import { isPlaceQuery, withTag } from './model';
import type { InspectorHandlers } from './Inspector';
import type { UndoToast } from './UndoToasts';
import { captureForRestore, deletedToast, restoredTops } from './undo';
import type { BookmarksAction, BookmarksMirror } from './types';

/** What the actions ask of the view: the parts of its state they change. */
export interface ActionUi {
  select: (guids: readonly string[]) => void;
  rename: (guid: string) => void;
  /** Opens the inspector's new-bookmark form for this folder. */
  createBookmark: (parentGuid: string) => void;
  closeCreate: () => void;
  toast: (toast: Omit<UndoToast, 'id'>) => void;
  reveal: (guid: string) => void;
  focusTags: () => void;
}

export interface ActionDeps {
  mirrorRef: RefObject<BookmarksMirror>;
  send: (action: BookmarksAction) => void;
  onClose: () => void;
  follow: (ready: Followup['ready'], run: Followup['run']) => void;
  ui: ActionUi;
}

export type BookmarkActions = MenuHandlers &
  InspectorHandlers & {
    /** Saves open tabs as bookmarks in a folder, at a slot (null appends). */
    saveTabs: (parentGuid: string, index: number | null, tabIds: readonly number[]) => void;
  };

/** `items` in runs of at most `size`, in order. */
function runsOf<T>(items: readonly T[], size: number): T[][] {
  const runs: T[][] = [];
  for (let from = 0; from < items.length; from += size) runs.push(items.slice(from, from + size));
  return runs;
}

const bookmarkOf = (mirror: BookmarksMirror, guid: string): PlacesNode | undefined => {
  const node = mirror.nodes.get(guid);
  return node?.type === 'bookmark' && node.url && !isPlaceQuery(node) ? node : undefined;
};

export function useBookmarkActions({
  mirrorRef,
  send,
  onClose,
  follow,
  ui,
}: ActionDeps): BookmarkActions {
  return useMemo<BookmarkActions>(() => {
    const mirror = () => mirrorRef.current;

    const setTags = (url: string, tags: readonly string[]) =>
      send({ type: 'bookmarks/setTags', url, tags: [...tags] });

    /** Saves open tabs as bookmarks and selects them once they show. */
    const saveTabs = (parentGuid: string, index: number | null, tabIds: readonly number[]) => {
      const runs = runsOf(tabIds, BOOKMARK_LIMITS.saveTabs).map((ids) => ({
        tabIds: ids,
        requestId: newPlacesGuid(),
      }));
      let selectedFor: BookmarksMirror | null = null;
      const selectSaved = () => {
        // Once per mirror update, however many of the runs it brought.
        if (mirror() === selectedFor) return;
        selectedFor = mirror();
        const saved = runs.flatMap((run) => createdGuids(mirror(), run.requestId) ?? []);
        ui.select(saved);
        if (saved[0]) ui.reveal(saved[0]);
      };
      // One follow-up per run: each arrival selects everything saved so far, so the last selects
      // them all. A run whose tabs were all skipped selects nothing.
      for (const run of runs) {
        follow((data) => createdGuids(data, run.requestId) !== null, selectSaved);
      }
      // Appended runs go in order. At a slot the later runs go first, all at that index, because a
      // skipped tab takes no slot and the next run's index cannot be known.
      for (const run of index === null ? runs : [...runs].reverse()) {
        send({ type: 'bookmarks/saveTabs', parentGuid, index, ...run });
      }
    };

    return {
      open: (guids, where) => {
        const bookmarks = guids.flatMap((guid) => bookmarkOf(mirror(), guid) ?? []);
        if (bookmarks.length === 0) return;
        // One action, because tools opens its list one after another, so the panels land in
        // selection order; separate `bookmarks/open` actions would open concurrently.
        send({
          type: 'bookmarks/openAll',
          guids: bookmarks.slice(0, BOOKMARK_LIMITS.openAll).map((node) => node.guid),
          where,
        });
        onClose();
      },
      openAll: (parentGuid) => {
        send({ type: 'bookmarks/openAll', parentGuid, where: 'panel' });
        onClose();
      },
      copyUrl: (url) => {
        // Needs the Clipboard API's user activation, which the menu item's click or key gives.
        void navigator.clipboard?.writeText(url).catch(() => {});
      },
      editTags: (guids) => {
        ui.select(guids);
        ui.focusTags();
      },
      rename: ui.rename,
      moveTo: (guids, parentGuid) => {
        // Appended run after run, so the nodes keep their order.
        for (const run of runsOf(guids, BOOKMARK_LIMITS.guids)) {
          send({ type: 'bookmarks/move', guids: run, parentGuid, index: null });
        }
      },
      remove: (guids) => {
        // The nodes are gone from the mirror once the removal shows, so copy them first.
        const captured = captureForRestore(mirror(), guids);
        if (captured.length === 0) return;
        const tops = restoredTops(captured);
        const runs = runsOf(tops, BOOKMARK_LIMITS.guids);
        // One removal is one step of Firefox's undo stack; the toast's Undo undoes that step while
        // it is still the top one. A removal sent as several runs has no Undo.
        const requestId = runs.length === 1 ? newPlacesGuid() : undefined;
        for (const run of runs) {
          send({ type: 'bookmarks/remove', guids: run, ...(requestId ? { requestId } : {}) });
        }
        ui.toast({
          ...deletedToast(captured),
          ...(requestId
            ? {
                onUndo: () => {
                  follow(exists(tops), () => {
                    ui.select(tops);
                    ui.reveal(tops[0]!);
                  });
                  send({ type: 'bookmarks/undo', requestId });
                },
              }
            : {}),
        });
      },
      create: (kind, parentGuid) => {
        if (kind === 'bookmark') {
          ui.createBookmark(parentGuid);
          return;
        }
        const requestId = newPlacesGuid();
        follow(
          (data) => createdGuids(data, requestId) !== null,
          () => {
            const [guid] = createdGuids(mirror(), requestId) ?? [];
            if (!guid) return;
            ui.select([guid]);
            ui.reveal(guid);
            if (kind === 'folder') ui.rename(guid);
          },
        );
        send({
          type: 'bookmarks/create',
          requestId,
          parentGuid,
          nodeType: kind,
          ...(kind === 'folder' ? { title: 'New folder' } : {}),
        });
      },
      sortFolder: (guid) => send({ type: 'bookmarks/sortByName', parentGuid: guid }),
      removeTag: (guids, tag) => {
        const lower = tag.toLowerCase();
        const done = new Set<string>();
        for (const guid of guids) {
          const node = mirror().nodes.get(guid);
          if (node?.type !== 'bookmark' || !node.url || done.has(node.url)) continue;
          done.add(node.url);
          setTags(
            node.url,
            (node.tags ?? []).filter((entry) => entry.toLowerCase() !== lower),
          );
        }
      },
      saveTab: (tab, parentGuid) => saveTabs(parentGuid, null, [tab.id]),
      saveTabs,

      update: (guid, fields) => send({ type: 'bookmarks/update', guid, ...fields }),
      setTags,
      setKeyword: (url, keyword) => send({ type: 'bookmarks/setKeyword', url, keyword }),
      addTag: (nodes, tag) => {
        // Tags belong to the address: one change per address, whichever bookmark carries it.
        const done = new Set<string>();
        for (const node of nodes) {
          if (!node.url || done.has(node.url)) continue;
          done.add(node.url);
          const next = withTag(node.tags ?? [], tag);
          if (next) setTags(node.url, next);
        }
      },
      createBookmark: ({ parentGuid, title, url, tags }) => {
        const requestId = newPlacesGuid();
        follow(
          (data) => createdGuids(data, requestId) !== null,
          () => {
            const [guid] = createdGuids(mirror(), requestId) ?? [];
            if (!guid) return;
            ui.select([guid]);
            ui.reveal(guid);
          },
        );
        send({
          type: 'bookmarks/create',
          requestId,
          parentGuid,
          nodeType: 'bookmark',
          title,
          url,
          ...(tags.length > 0 ? { tags: [...tags] } : {}),
        });
        ui.closeCreate();
      },
      cancelCreate: ui.closeCreate,
    };
  }, [mirrorRef, send, onClose, follow, ui]);
}
