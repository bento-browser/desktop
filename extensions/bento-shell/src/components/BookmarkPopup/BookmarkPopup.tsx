// The bookmark popup: the one component the popup overlay document renders for whatever chrome
// opened it (bridge/bookmarkPopup.ts): the save popover for the star and Cmd+D, or one of the
// toolbar's menus (a folder's contents, the items that did not fit). It owns closing: `close` is
// idempotent, so Esc, an outside press and an item choice that all end the same popup send one
// close. The bookmarks come from the mirror (state/bookmarks), which the owner keeps current.

import { useCallback, useEffect, useMemo, useRef } from 'react';

import type { BookmarkPopupRequest } from '../../bridge/bookmarkPopup';
import { useBookmarksStore } from '../../state/bookmarks';
import { FolderMenu, OverflowMenu, type MenuActions } from './BookmarkMenus';
import { EditPopover } from './EditPopover';
import { useHostHidden } from './parts';
import type { SendBookmarks } from './types';
import './BookmarkPopup.css';

/** How long a popup waits for the first snapshot before it closes. */
const SNAPSHOT_WAIT_MS = 3000;

export interface BookmarkPopupProps {
  request: BookmarkPopupRequest;
  send: SendBookmarks;
  /** The popup is done, for whatever reason; the owner hides it. Called at most once. */
  onClose: () => void;
  /** Shows the Bookmarks view. */
  onOpenBookmarks: () => void;
}

export function BookmarkPopup({ request, send, onClose, onOpenBookmarks }: BookmarkPopupProps) {
  const snapshot = useBookmarksStore((state) => state.snapshot);
  const latestOnClose = useRef(onClose);
  useEffect(() => {
    latestOnClose.current = onClose;
  });
  const closed = useRef(false);
  const close = useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    latestOnClose.current();
  }, []);

  // Chrome hid the overlay itself: the popup is gone, so end it like any other close. The save
  // popover commits what is half typed first (its own listener, on the same event).
  useHostHidden(close);

  // No snapshot (tools not answering) leaves nothing to show; do not hold the overlay open.
  const hasSnapshot = snapshot !== null;
  useEffect(() => {
    if (hasSnapshot) return;
    const timer = window.setTimeout(close, SNAPSHOT_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [hasSnapshot, close]);

  // A menu has nothing to list when the load failed (the popover says so itself), and it would
  // leave the transparent overlay up with no way to dismiss it.
  const menuWithoutData = request.kind !== 'edit' && snapshot?.status === 'loadFailed';
  useEffect(() => {
    if (menuWithoutData) close();
  }, [menuWithoutData, close]);

  const actions = useMemo<MenuActions>(
    () => ({ send, openBookmarks: onOpenBookmarks, close }),
    [send, onOpenBookmarks, close],
  );

  if (request.kind === 'edit') {
    return (
      <EditPopover
        request={request}
        snapshot={snapshot}
        send={send}
        close={close}
        onOpenBookmarks={onOpenBookmarks}
      />
    );
  }
  // A failed load has no folders to list; the toolbar shows nothing then either.
  if (snapshot?.status !== 'ready') return null;
  switch (request.kind) {
    case 'folder':
      return <FolderMenu anchor={request.anchor} actions={actions} guid={request.guid} />;
    case 'overflow':
      return <OverflowMenu anchor={request.anchor} actions={actions} guids={request.guids} />;
  }
}
