// Hooks that tell a shell document whether Bento's bookmark manager is in charge of the star and
// the toolbar, and give it the manager's data. A private window and the Settings opt-out keep
// Firefox's own bookmark UI, so every Bento surface checks `useBookmarkManagerOn` first.

import { useEffect } from 'react';
import type { BookmarksSnapshot } from '@shared/protocol';

import { dispatch, useToolsReady } from '../bridge/useToolsPort';
import { useBookmarksStore } from '../state/bookmarks';
import { useSettingsStore } from '../state/settings';
import { usePrivateWindow } from '../state/privateWindow';

/** Whether the star, Cmd+D and the toolbar use Bento's bookmark manager in this window: a regular
 * window with the Settings switch on (it is off until the settings have arrived, as by default). */
export function useBookmarkManagerOn(): boolean {
  const isPrivate = usePrivateWindow();
  const enabled = useSettingsStore((state) => state.current?.bookmarksEnabled ?? false);
  return !isPrivate && enabled;
}

/** Whether a document asks tools for the snapshot: once the bus has answered (`ready`) and only
 * while the manager is on (`on`), since tools reads nothing while it is off. Both requesting hooks
 * run it again when either changes, so turning the manager on asks once more. */
export function shouldRequestBookmarksSnapshot(ready: boolean, on: boolean): boolean {
  return ready && on;
}

/** A document that mounts after boot asks tools for the snapshot once the bus has answered and
 * the manager is on, and again when the manager is turned on; one that joins a booting tools is
 * sent it. A private window, or the manager off, never asks: tools reads nothing while it is off. */
export function useRequestBookmarksSnapshot(): void {
  const ready = useToolsReady();
  const on = useBookmarkManagerOn();
  useEffect(() => {
    if (shouldRequestBookmarksSnapshot(ready, on)) dispatch({ type: 'bookmarks/requestSnapshot' });
  }, [ready, on]);
}

/**
 * The bookmarks mirror's snapshot (status, roots, default folder, view mode, and the nodes as they
 * are now). Null until the first one, while the manager is off, and always in a private window,
 * which tools never sends it to. Read the tree through the selectors of `state/bookmarks`.
 */
export function useBookmarksSnapshot(): BookmarksSnapshot | null {
  useRequestBookmarksSnapshot();
  return useBookmarksStore((state) => state.snapshot);
}
