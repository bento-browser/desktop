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

/** A document that mounts after boot asks tools for the snapshot once the bus has answered; one
 * that joins a booting tools is sent it. A private window never gets one. */
export function useRequestBookmarksSnapshot(): void {
  const ready = useToolsReady();
  const isPrivate = usePrivateWindow();
  useEffect(() => {
    if (ready && !isPrivate) dispatch({ type: 'bookmarks/requestSnapshot' });
  }, [ready, isPrivate]);
}

/**
 * The bookmarks mirror's snapshot (status, roots, default folder, view mode, and the nodes as they
 * are now). Null until the first one, and always in a private window, which tools never sends it
 * to. Read the tree through the selectors of `state/bookmarks`.
 */
export function useBookmarksSnapshot(): BookmarksSnapshot | null {
  useRequestBookmarksSnapshot();
  return useBookmarksStore((state) => state.snapshot);
}
