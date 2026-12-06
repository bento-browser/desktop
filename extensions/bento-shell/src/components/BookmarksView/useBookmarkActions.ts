// What the view's menus, keys, inspector and drops do: each one is a `bookmarks/*` action handed to
// `send`. There is no optimistic state, so a rejected action leaves the screen as it was, and what
// should follow a change (select the folder just created and rename it, scroll to the bookmark
// just saved) waits for tools to say which GUIDs Places gave the request id it sent, and for those
// nodes to show in the mirror (followups.ts, `createdGuids`). The mirror
// is read through a ref, so the handlers stay the same objects between renders. A selection has no
// size limit but an action does (`BOOKMARK_LIMITS`), so a bulk move, delete, save or tag change is
// sent as several actions only past that cap; tools runs its writes one after another, in the
// order they arrive, and each action is one step of Firefox's undo stack. Opening more than one
// bookmark is counted first and may ask (`ActionUi.openMany`, openMany.ts).

import { useMemo } from 'react';
import type { RefObject } from 'react';
import {
  BOOKMARK_LIMITS,
  type BookmarksBackup,
  type BookmarksFileOperation,
  type PlacesNode,
} from '@shared/protocol';

import { createdGuids, newPlacesGuid } from '../../state/bookmarks';
import type { ConfirmRequest } from './ConfirmBar';
import { exists, type Followup } from './followups';
import type { MenuHandlers } from './menuEntries';
import {
  bookmarksWithTag,
  canOpen,
  displayTitle,
  formatDate,
  isPlaceQuery,
  parseTag,
  plural,
  tagRename,
} from './model';
import type { OpenSource } from './openMany';
import type { InspectorHandlers } from './Inspector';
import type { UndoToast } from './UndoToasts';
import { captureForRestore, deletedToast, restoredTops } from './undo';
import type { BookmarksAction, BookmarksMirror, OpenWhere } from './types';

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
  /** Counts a multiple open with tools first and asks when Firefox would (openMany.ts), naming
   * `from`; then `openNow`. */
  openMany: (source: OpenSource, where: OpenWhere, from: string, capped?: boolean) => void;
  /** Asks one plain question at the foot of the view. */
  confirm: (request: Omit<ConfirmRequest, 'id'>) => void;
  /** Starts renaming a tag in the tag list. */
  renameTag: (name: string) => void;
  /** A tag was renamed: a view of it follows the new name. */
  tagRenamed: (from: string, to: string) => void;
  /** Opens the folder picker for these nodes, at `anchor` or where the right-click menu was. */
  chooseFolder: (guids: readonly string[], anchor?: Element) => void;
  /** A file action went out with this request id: its `bookmarks/fileResult` is the view's. */
  fileSent: (requestId: string) => void;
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
    /** Opens several bookmarks without asking (after `ActionUi.openMany`). */
    /** `confirmed` once the user agreed to an open Firefox asks about. */
    openNow: (source: OpenSource, where: OpenWhere, confirmed?: boolean) => void;
    /** A middle-click: a tab behind the view, which stays and keeps the focus. */
    openInBackground: (guid: string) => void;
    /** The end of an inline tag rename: renames, or asks first when it merges two tags. */
    commitTagRename: (from: string, input: string) => void;
    /** Creates a folder for the folder picker and hands back the request id to wait on. */
    createFolder: (parentGuid: string, title: string) => string;
    /** Export, import, back up or list the backups; the answer is a `bookmarks/fileResult`. */
    file: (operation: Exclude<BookmarksFileOperation, 'restoreBackup' | 'chooseRestoreFile'>) => void;
    /** Replaces every bookmark with an automatic backup after a yes to the question naming its
     * date. Without one, a file is picked first (and checked by tools); `restoreFile` asks next. */
    restore: (backup: BookmarksBackup | null) => void;
    /** The question for a picked restore file, naming it; the restore goes on a yes. */
    restoreFile: (file: { name: string; token: string }) => void;
  };

/** `items` in runs of at most `size`, in order. */
function runsOf<T>(items: readonly T[], size: number): T[][] {
  const runs: T[][] = [];
  for (let from = 0; from < items.length; from += size) runs.push(items.slice(from, from + size));
  return runs;
}

/** A bookmark Bento opens (`openable`), by GUID. */
const openableOf = (mirror: BookmarksMirror, guid: string): PlacesNode | undefined => {
  const node = mirror.nodes.get(guid);
  return node && canOpen(node) ? node : undefined;
};

/** The URLs of these bookmarks, each once: tags belong to the address. */
function urlsOf(mirror: BookmarksMirror, guids: readonly string[]): string[] {
  const urls = new Set<string>();
  for (const guid of guids) {
    const node = mirror.nodes.get(guid);
    if (node?.type === 'bookmark' && node.url && !isPlaceQuery(node)) urls.add(node.url);
  }
  return [...urls];
}

/** A panel or tab takes the window, so the view closes; a new window leaves it as it is. */
const closesView = (where: OpenWhere) => where === 'panel' || where === 'tab';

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

    const openNow = (source: OpenSource, where: OpenWhere, confirmed = false) => {
      const agreed = confirmed ? { confirmed: true as const } : {};
      send(
        'parentGuid' in source
          ? { type: 'bookmarks/openAll', parentGuid: source.parentGuid, where, ...agreed }
          : { type: 'bookmarks/openAll', guids: [...source.guids], where, ...agreed },
      );
      if (closesView(where)) onClose();
    };

    /** The question before a restore, naming what replaces the bookmarks. Cancel has the focus:
     * a restore clears the undo history, so it cannot be taken back. */
    const askToRestore = (what: string, from: { backup: string } | { file: string }) => {
      ui.confirm({
        title: 'Replace all bookmarks?',
        detail: `All of your current bookmarks will be replaced with ${what}.`,
        confirmLabel: 'Replace all',
        focusCancel: true,
        onConfirm: () => {
          const requestId = newPlacesGuid();
          ui.fileSent(requestId);
          send({ type: 'bookmarks/restoreBackup', requestId, confirmed: true, ...from });
        },
      });
    };

    /** Adds or removes tags on every address of these bookmarks, one step per run of addresses. */
    const retag = (type: 'bookmarks/tag' | 'bookmarks/untag', guids: readonly string[], tag: string) => {
      for (const urls of runsOf(urlsOf(mirror(), guids), BOOKMARK_LIMITS.guids)) {
        send({ type, urls, tags: [tag] });
      }
    };

    return {
      open: (guids, where, from = 'the selection') => {
        const openable = guids.flatMap((guid) => openableOf(mirror(), guid) ?? []);
        const bookmarks = openable.slice(0, BOOKMARK_LIMITS.openAll).map((node) => node.guid);
        if (bookmarks.length === 0) return;
        if (bookmarks.length > 1) {
          ui.openMany({ guids: bookmarks }, where, from, openable.length > bookmarks.length);
          return;
        }
        send({ type: 'bookmarks/open', guid: bookmarks[0]!, where });
        if (closesView(where)) onClose();
      },
      openAll: (parentGuid, where) => {
        const folder = mirror().nodes.get(parentGuid);
        ui.openMany({ parentGuid }, where, folder ? `“${displayTitle(folder)}”` : 'the folder');
      },
      openNow,
      openInBackground: (guid) => {
        if (openableOf(mirror(), guid)) {
          send({ type: 'bookmarks/open', guid, where: 'tab', background: true });
        }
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
      chooseFolder: ui.chooseFolder,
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
      removeTag: (guids, tag) => retag('bookmarks/untag', guids, tag),
      renameTag: ui.renameTag,
      commitTagRename: (from, input) => {
        const plan = tagRename(mirror().tags, from, input);
        if (plan.kind === 'none') return;
        const rename = () => {
          const lower = plan.to.toLowerCase();
          follow(
            (data) =>
              [...data.nodes.values()].some((node) =>
                node.tags?.some((tag) => tag.toLowerCase() === lower),
              ),
            () => ui.tagRenamed(from, plan.to),
          );
          send({ type: 'bookmarks/renameTag', from, to: plan.to });
        };
        if (plan.kind === 'rename') {
          rename();
          return;
        }
        const count = bookmarksWithTag(mirror(), from).length;
        ui.confirm({
          title: `Merge “${from}” into “${plan.to}”?`,
          detail: `${plural(count, 'bookmark')} tagged “${from}” will be tagged “${plan.to}”.`,
          confirmLabel: 'Merge',
          onConfirm: rename,
        });
      },
      saveTab: (tab, parentGuid) => saveTabs(parentGuid, null, [tab.id]),
      cut: (guids) => {
        if (guids.length > 0) send({ type: 'bookmarks/cut', guids: [...guids] });
      },
      copy: (guids) => {
        if (guids.length > 0) send({ type: 'bookmarks/copy', guids: [...guids] });
      },
      paste: ({ parentGuid, index }) => {
        const requestId = newPlacesGuid();
        // What was pasted is selected once it shows; addresses that were not URLs are listed, as
        // the Library's paste error does.
        follow(
          (data) => createdGuids(data, requestId) !== null,
          () => {
            const pasted = createdGuids(mirror(), requestId) ?? [];
            if (pasted[0]) {
              ui.select(pasted);
              ui.reveal(pasted[0]);
            }
            const rejected = mirror().pasteInvalid;
            if (rejected?.requestId === requestId) {
              ui.toast({ title: 'Some addresses were not pasted', label: rejected.invalid.join(', ') });
            }
          },
        );
        send({ type: 'bookmarks/paste', parentGuid, index, requestId });
      },
      saveTabs,

      update: (guid, fields) => send({ type: 'bookmarks/update', guid, ...fields }),
      setTags,
      setKeyword: (url, keyword, previous) =>
        send({ type: 'bookmarks/setKeyword', url, keyword, ...(previous ? { previous } : {}) }),
      addTag: (nodes, input) => {
        const tag = parseTag(input);
        if (tag) retag('bookmarks/tag', nodes.map((node) => node.guid), tag);
      },
      createFolder: (parentGuid, title) => {
        const requestId = newPlacesGuid();
        send({ type: 'bookmarks/create', requestId, parentGuid, nodeType: 'folder', title });
        return requestId;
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

      file: (operation) => {
        const requestId = newPlacesGuid();
        ui.fileSent(requestId);
        send({ type: `bookmarks/${operation}`, requestId });
      },
      restore: (backup) => {
        if (!backup) {
          const requestId = newPlacesGuid();
          ui.fileSent(requestId);
          send({ type: 'bookmarks/chooseRestoreFile', requestId });
          return;
        }
        askToRestore(`the backup from ${formatDate(backup.date)}`, { backup: backup.name });
      },
      restoreFile: (file) => askToRestore(`“${file.name}”`, { file: file.token }),
    };
  }, [mirrorRef, send, onClose, follow, ui]);
}
