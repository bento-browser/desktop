// The sidebar's report to chrome of which tabs show a bookmarked page. Its own module because it
// reads the tabs mirror: the bookmark toolbar and popup import useBookmarkManager and mirror no tabs.

import { useEffect, useMemo, useRef } from 'react';

import { sendBookmarkedTabs } from '../bridge/bookmarkPopup';
import { useCurrentWindowId } from '../bridge/useToolsPort';
import { bookmarkedTabIds, useBookmarksStore } from '../state/bookmarks';
import { useTabsStore } from '../state/tabs';
import { useBookmarkManagerOn, useRequestBookmarksSnapshot } from './useBookmarkManager';

/**
 * Sidebar only: tells chrome which of this window's tabs show a bookmarked page, so the panel
 * header star fills. Sent when the set changes, and once when the manager (re)starts to report,
 * because chrome may hold a set from before. A window that is private, or has the manager off,
 * sends nothing and forgets what it sent; neither does one whose snapshot has not arrived or
 * failed.
 */
export function useBookmarkedTabsSignal(): void {
  const on = useBookmarkManagerOn();
  const windowId = useCurrentWindowId();
  useRequestBookmarksSnapshot();
  const ready = useBookmarksStore((state) => state.snapshot?.status === 'ready');
  const byUrl = useBookmarksStore((state) => state.byUrl);
  const tabsById = useTabsStore((state) => state.byId);
  const lastSent = useRef<string | null>(null);
  const reports = on && ready;
  const ids = useMemo(
    () => (reports ? bookmarkedTabIds({ byUrl }, Object.values(tabsById), windowId) : null),
    [reports, tabsById, byUrl, windowId],
  );

  useEffect(() => {
    if (ids === null) {
      lastSent.current = null;
      return;
    }
    const signature = ids.join(',');
    if (signature === lastSent.current) return;
    lastSent.current = signature;
    sendBookmarkedTabs(ids);
  }, [ids]);
}
