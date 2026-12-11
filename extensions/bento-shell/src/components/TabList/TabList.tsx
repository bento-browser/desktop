import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { Workspace } from '@shared/protocol';
import { Button, IconButton, Input } from '@muxui/react';
import Plus from 'lucide-react/dist/esm/icons/plus';
import Search from 'lucide-react/dist/esm/icons/search';
import X from 'lucide-react/dist/esm/icons/x';

import { useTabsStore, useWorkspaceTabIds } from '../../state/tabs';
import { useActiveWorkspaceIdForWindow, useWorkspacesStore } from '../../state/workspaces';
import { usePanelsStore } from '../../state/panels';
import { useUiStore } from '../../state/ui';
import { dispatch, useCurrentWindowId } from '../../bridge/useToolsPort';
import { useTabFoldersStore, useWorkspaceFolders } from '../../state/tabFolders';
import { TabRow } from '../TabRow/TabRow';
import { FolderRow } from '../FolderRow/FolderRow';
import { TabListSkeleton } from './TabListSkeleton';
import { useActionHoverHighlight } from './useHoverHighlight';
import {
  buildDisplayRows,
  displayRowsLayoutKey,
  flattenTabOrder,
  pruneSelection,
  rowKey,
  sidebarTabOrder,
} from './displayRows';
import { matchesTabSearch, searchResultDomain } from './tabSearch';
import {
  INITIAL_SEARCH,
  hasSearchQuery,
  isSearchParked,
  openSearch,
  searchOnRailChange,
} from './searchState';
import { BentoIcon } from '../primitives';
import './TabList.css';
import { encodeTitlePayload, sendChromeTitle } from '../../bridge/chromeTitle';
import { afterMotion } from '../../motion/afterMotion';
import { useRailTransitioning } from '../../sidebar/railPhase';
import { useRailViewport } from '../../sidebar/railViewport';
import { useSettingsStore } from '../../state/settings';
import { useSidebarCardsStore } from '../../state/sidebarCards';
import { duplicateCopies, useDuplicateCloseCount } from '../../state/tabDuplicates';
import { subscribeToDuplicatesReview } from '../../bridge/duplicatesReview';
import { useDuplicatesViewStore } from '../../state/duplicatesView';
import { DuplicatesView } from '../DuplicatesView/DuplicatesView';
import { DuplicatesLine } from '../DuplicatesView/DuplicatesLine';
import { WorkspaceMark, workspaceMarkColor } from '../WorkspaceMark/WorkspaceMark';

export interface TabListProps {
  onActivate: (id: number) => void;
  onClose: (id: number) => void;
  onCloseSelected?: (ids: number[]) => void;
  onOpenNewMenu: (anchorRect: DOMRect) => void;
  onOpenInSidePanel: (id: number) => void;
  onTabContextMenu?: (
    id: number,
    event: React.MouseEvent<HTMLDivElement>,
    selectedIds: number[],
    visualTabOrder: number[],
  ) => void;
  onFolderContextMenu?: (id: string, event: React.MouseEvent<HTMLDivElement>) => void;
  /** Called when the user drops a tab at a new position. The dragged tab
   * should land immediately before (`before=true`) or after (`before=false`)
   * `anchorId` in the chrome window's tab strip. Anchor-based (not
   * absolute-index-based) because Bento panels assign each active tab a
   * plain-object `splitview` marker; browser.tabs.move's
   * index-with-splitview-transformation throws on those tabs. Chrome's
   * gBrowser.moveTabBefore / moveTabAfter operate on element references
   * and preserve tab identity, so anchor coords map cleanly. Optional so
   * stories can render without wiring a port. */
  onReorder?: (id: number, anchorId: number, before: boolean) => void;
}

// --bento-tab-row-slot-height until its probe resolves.
const ROW_SLOT_FALLBACK = 32;
// Motion that has to finish before a row or pane unmounts. Their durations live
// in TabList.css and TabRow.css (Mux motion tokens); afterMotion reads them.
const REMOVAL_MOTION = { properties: ['opacity', 'transform'] };
const WORKSPACE_SLIDE_EXIT_MOTION = {
  animations: ['bento-tab-list-exit-to-left', 'bento-tab-list-exit-to-right'],
};
const SELECTED_TABS_TITLE_PREFIX = 'BENTO_SELECTED_TABS:';
// Cmd/Ctrl+1-9 order for chrome: BENTO_TAB_ORDER:<ts>:<base64 { workspaceId, tabIds }>.
const TAB_ORDER_TITLE_PREFIX = 'BENTO_TAB_ORDER:';
const SCROLLBAR_THUMB_MIN_HEIGHT = 24;
const SCROLLBAR_SCROLL_VISIBLE_MS = 700;
// The footer's collapse button (App.tsx). A pointer press on it folds an open search field into
// the rail instead of closing it first, so the outside-press and blur closes skip that press.
const SIDEBAR_COLLAPSE_BUTTON = '[aria-label="Collapse sidebar"]';

interface ScrollMetrics {
  scrollTop: number;
  scrollHeight: number;
  clientHeight: number;
}

interface TabListSearchResult {
  id: number;
  kind: 'tab' | 'panel';
  title: string;
  /** Site shown under the title; absent for pages without one (single-line row). */
  domain?: string;
  favIconUrl?: string;
  workspaceId: string;
  workspace: Workspace;
}

function encodeSelectedTabIds(ids: number[]): string {
  return btoa(unescape(encodeURIComponent(JSON.stringify(ids))));
}

// Keeps removed ids in `displayedIds` until their row has finished its
// .bento-tab-row--removing transition, so the row can fade out before truly
// unmounting. Removed ids stay at their previous position until then; new ids
// appear at their orderedIds position immediately. The virtualizer sees
// `displayedIds.length`, so each fading row keeps its layout slot — siblings
// only shift up after the id has actually been pulled out. `rowsRef` is the
// element that holds the rendered rows; a removed row that is not rendered
// (scrolled out of the virtual window) has nothing to animate and goes at once.
function useDelayedRemovals(
  ids: number[],
  rowsRef: RefObject<HTMLElement | null>,
): { ids: number[]; removing: Set<number> } {
  const [displayed, setDisplayed] = useState<number[]>(ids);
  const [removing, setRemoving] = useState<Set<number>>(new Set());
  // Removed ids still shown: null until their motion wait starts, then its cancel.
  const pendingRef = useRef<Map<number, (() => void) | null>>(new Map());

  const settle = useCallback((id: number) => {
    pendingRef.current.delete(id);
    setDisplayed((cur) => cur.filter((x) => x !== id));
    setRemoving((cur) => {
      if (!cur.has(id)) return cur;
      const next = new Set(cur);
      next.delete(id);
      return next;
    });
  }, []);

  useEffect(() => {
    setDisplayed((prev) => {
      const orderedSet = new Set(ids);

      const newlyRemoved: number[] = [];
      for (const id of prev) {
        if (!orderedSet.has(id) && !pendingRef.current.has(id)) newlyRemoved.push(id);
      }

      // Each newly-removed id waits for its row's removal motion (see the
      // layout effect below); then it is filtered out of displayed and the
      // removing set, and siblings shift up via the virtualizer.
      for (const id of newlyRemoved) pendingRef.current.set(id, null);

      if (newlyRemoved.length > 0) {
        setRemoving((cur) => {
          const next = new Set(cur);
          for (const id of newlyRemoved) next.add(id);
          return next;
        });
      }

      // Build the next displayed list: keep ordered IDs in their new
      // positions, re-insert each still-removing id at the position it
      // held in the previous list (so it doesn't visually jump).
      const next = ids.slice();
      for (let i = 0; i < prev.length; i++) {
        const id = prev[i];
        if (id === undefined) continue;
        if (orderedSet.has(id)) continue;
        if (!pendingRef.current.has(id)) continue;
        // Insert at min(i, next.length) so trailing removes don't get
        // bunched at the front of a now-shorter list.
        next.splice(Math.min(i, next.length), 0, id);
      }

      // Skip state update if nothing changed (avoids loop when ids
      // reference is stable but content matches displayed already).
      if (next.length === prev.length && next.every((v, i) => v === prev[i])) return prev;
      return next;
    });
  }, [ids]);

  // An id that comes back while it is fading out is a live row again: drop
  // its wait so the finished fade does not remove it.
  useEffect(() => {
    const back = [...pendingRef.current.keys()].filter((id) => ids.includes(id));
    if (back.length === 0) return;
    for (const id of back) {
      pendingRef.current.get(id)?.();
      pendingRef.current.delete(id);
    }
    setRemoving((cur) => {
      const next = new Set(cur);
      for (const id of back) next.delete(id);
      return next;
    });
  }, [ids]);

  // After the commit that gives rows their --removing class, measure the
  // removal transition and wait for it.
  useLayoutEffect(() => {
    for (const [id, wait] of [...pendingRef.current]) {
      if (wait || !removing.has(id)) continue;
      const row = rowsRef.current?.querySelector(`[data-bento-tab-id="${id}"]`);
      if (!row) {
        settle(id);
        continue;
      }
      let settled = false;
      const cancel = afterMotion(row, REMOVAL_MOTION, () => {
        settled = true;
        settle(id);
      });
      if (!settled) pendingRef.current.set(id, cancel);
    }
  }, [removing, rowsRef, settle]);

  useEffect(() => {
    const pending = pendingRef.current;
    return () => {
      for (const cancel of pending.values()) cancel?.();
      pending.clear();
    };
  }, []);

  return { ids: displayed, removing };
}

interface TabListPaneProps {
  workspaceId: string | null;
  ids: number[];
  visualTabOrder: number[];
  tabsById: ReturnType<typeof useTabsStore.getState>['byId'];
  activeId: number | null;
  selectedIds: Set<number>;
  onSelectClick: (id: number, event: React.MouseEvent<HTMLDivElement>) => void;
  onClose: (id: number) => void;
  onOpenInSidePanel: (id: number) => void;
  onOpenNewMenu: (anchorRect: DOMRect) => void;
  onTabContextMenu?: (
    id: number,
    event: React.MouseEvent<HTMLDivElement>,
    selectedIds: number[],
    visualTabOrder: number[],
  ) => void;
  onFolderContextMenu?: (id: string, event: React.MouseEvent<HTMLDivElement>) => void;
  onSelectionContextMenu: (id: number) => number[];
  /** When defined, the pane enables HTML5 drag-and-drop reordering and
   * calls back with (id, anchorId, before) once the user drops. The
   * outgoing pane during a workspace-switch slide passes undefined so
   * its rows aren't grabbable while sliding off (it is also
   * pointer-events:none in CSS, but the prop gate is clearer). */
  onReorder?: (id: number, anchorId: number, before: boolean) => void;
  className: string;
  searchOpen: boolean;
  searchQuery: string;
  /** The field closed because the sidebar collapsed (SearchState.folded). */
  searchFolded: boolean;
  searchResults: TabListSearchResult[];
  onOpenSearch: () => void;
  onCloseSearch: () => void;
  onSearchQueryChange: (value: string) => void;
  onRunSearchResult: (result: TabListSearchResult) => void;
  /** The list's last scroll offset, kept by TabList while the duplicates view replaces the
   * pane: a pane mounting for the same workspace starts there, and the pane keeps it current. */
  scrollMemory?: { current: ListScroll };
}

interface ListScroll {
  workspaceId: string | null;
  top: number;
}

// One scrollable, virtualized tab list. The TabList stage composes one
// or two of these — a single steady-state pane, or two layered panes
// during a workspace-switch slide animation. Keeping the per-tab fade-
// removal logic inside the pane (rather than in the stage) means the
// outgoing pane during a workspace switch sees a stable `ids` snapshot
// from its parent and naturally won't trigger any per-tab animations of
// its own — the entire pane just slides off.
function TabListPane({
  workspaceId,
  ids,
  visualTabOrder,
  tabsById,
  activeId,
  selectedIds,
  onSelectClick,
  onClose,
  onOpenInSidePanel,
  onOpenNewMenu,
  onTabContextMenu,
  onFolderContextMenu,
  onSelectionContextMenu,
  onReorder,
  className,
  searchOpen,
  searchQuery,
  searchFolded,
  searchResults,
  onOpenSearch,
  onCloseSearch,
  onSearchQueryChange,
  onRunSearchResult,
  scrollMemory,
}: TabListPaneProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const { ids: displayedIds, removing } = useDelayedRemovals(ids, viewportRef);
  const folders = useWorkspaceFolders(workspaceId);
  // Layout state, not the setting: true while the shell is rendered as the rail.
  const sidebarCollapsed = useRailViewport();
  const parentRef = useRef<HTMLDivElement>(null);
  const scrollbarDragRef = useRef<{
    pointerId: number;
    startY: number;
    startScrollTop: number;
    trackHeight: number;
    thumbHeight: number;
    maxScrollTop: number;
  } | null>(null);
  const scrollbarHideTimerRef = useRef<number | null>(null);
  // Rows stack flush, so the slot is the row's whole pitch (bento-tokens.css).
  const [rowSlotSize, setRowSlotSize] = useState(ROW_SLOT_FALLBACK);
  const [scrollMetrics, setScrollMetrics] = useState<ScrollMetrics>({
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
  });
  const [scrollbarDragging, setScrollbarDragging] = useState(false);
  const [scrollbarScrolling, setScrollbarScrolling] = useState(false);
  const queryTyped = hasSearchQuery(searchQuery);
  const searchParked = isSearchParked({ open: searchOpen, query: searchQuery });
  // Results replace the rows only in the expanded layout and while no collapse or expand runs:
  // the choreography measures the rows when a phase starts, and a reversal (expanding during
  // a collapse) renders a reopened field while the collapse's phase is still the attribute.
  const railTransitioning = useRailTransitioning();
  const searchFiltering = searchOpen && queryTyped && !sidebarCollapsed && !railTransitioning;
  // The results a collapse fades out over the rows are the ones that were showing: not those
  // of an expand that is reversed (its rows were still up).
  const [seenFolded, setSeenFolded] = useState(searchFolded);
  const [foldedResults, setFoldedResults] = useState(false);
  if (seenFolded !== searchFolded) {
    setSeenFolded(searchFolded);
    setFoldedResults(searchFolded && !railTransitioning);
  }
  // Drag source — the tab id the user is currently grabbing, or null.
  // Removed-but-fading rows in displayedIds keep their slot; locking the
  // source id (not its filtered index) means the indicator math stays
  // correct even if a fade-out and the drag overlap.
  const [dragSourceId, setDragSourceId] = useState<number | null>(null);
  const [dragFolderId, setDragFolderId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const newMenuTriggerRef = useRef<HTMLButtonElement>(null);
  // The New menu is up in the chrome overlay. Read from the store, not held
  // here: a workspace switch remounts this pane while the menu stays open.
  const newMenuOpen = useUiStore((s) => s.newMenuContextId !== null);
  const folderToggleAnchorRef = useRef<{ folderId: string; offsetTop: number } | null>(null);
  const suppressAutoScrollLayoutRef = useRef<string | null>(null);
  // Drop slot — 0..displayedIds.length, where slot N means "insert above
  // the row that currently occupies filtered position N" (and `length`
  // means "drop at end"). Null when the cursor isn't over a valid drop
  // target so the indicator hides.
  const [dropSlot, setDropSlot] = useState<number | null>(null);
  const [folderDropTargetId, setFolderDropTargetId] = useState<string | null>(null);
  // Sliding hover highlight for the New and Search buttons (see useHoverHighlight).
  // Hidden for the whole drag and while the search field covers the buttons. Tab
  // and folder rows paint their own hover fill (TabRow.css, FolderRow.css).
  const dragging = dragSourceId !== null || dragFolderId !== null;
  const actionBarRef = useRef<HTMLDivElement>(null);
  const actionHighlightRef = useActionHoverHighlight(
    actionBarRef,
    dragging || searchOpen || newMenuOpen,
  );

  const updateScrollMetrics = useCallback(() => {
    const el = parentRef.current;
    if (!el) return;
    const next = {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    };
    setScrollMetrics((prev) =>
      prev.scrollTop === next.scrollTop &&
      prev.scrollHeight === next.scrollHeight &&
      prev.clientHeight === next.clientHeight
        ? prev
        : next,
    );
  }, []);

  useLayoutEffect(() => {
    // The custom scrollbar is visible only when collapsed. Read its current
    // position before showing it after an expanded scroll.
    if (sidebarCollapsed) updateScrollMetrics();
    else {
      if (scrollbarHideTimerRef.current !== null) {
        window.clearTimeout(scrollbarHideTimerRef.current);
        scrollbarHideTimerRef.current = null;
      }
      setScrollbarScrolling(false);
    }
  }, [sidebarCollapsed, updateScrollMetrics]);

  // Persistent probe + ResizeObserver. Vite injects CSS asynchronously in
  // dev, so a one-shot read can race the stylesheet and fall back. Watching
  // a live probe means we pick up the real slot height as soon as the vars
  // resolve — and again if it changes (theme swap, HMR, etc.).
  useEffect(() => {
    if (!parentRef.current) return;
    const slotProbe = document.createElement('div');
    slotProbe.style.cssText =
      'position:absolute;visibility:hidden;pointer-events:none;width:0;height:var(--bento-tab-row-slot-height);';
    parentRef.current.append(slotProbe);
    const update = () => {
      const next = slotProbe.getBoundingClientRect().height;
      if (next > 0) setRowSlotSize(next);
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(slotProbe);
    return () => {
      ro.disconnect();
      slotProbe.remove();
    };
  }, []);

  const rows = useMemo(
    () =>
      buildDisplayRows(displayedIds, tabsById, folders, activeId, {
        forceCollapsedFolders: dragFolderId !== null,
      }),
    [activeId, displayedIds, dragFolderId, folders, tabsById],
  );
  const rowLayoutKey = useMemo(() => displayRowsLayoutKey(rows), [rows]);
  const folderTabCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of ids) {
      const folderId = tabsById[id]?.folderId;
      if (folderId) counts.set(folderId, (counts.get(folderId) ?? 0) + 1);
    }
    return counts;
  }, [ids, tabsById]);
  const activeRowIndex = useMemo(() => {
    if (activeId === null) return -1;
    return rows.findIndex(
      (row) => (row.kind === 'tab' || row.kind === 'peek') && row.id === activeId,
    );
  }, [activeId, rows]);
  const topSectionRowCount = useMemo(() => {
    let count = 0;
    for (const row of rows) {
      if (row.kind === 'tab' && !row.indent && !tabsById[row.id]?.pinned) break;
      count += 1;
    }
    return count;
  }, [rows, tabsById]);
  const topSurfaceHeight = topSectionRowCount * rowSlotSize;
  const hasTopSurface = topSurfaceHeight > 0;
  const pinnedRunLength = useMemo(() => {
    let count = 0;
    for (const row of rows) {
      if (row.kind !== 'tab' || !tabsById[row.id]?.pinned) break;
      count += 1;
    }
    return count;
  }, [rows, tabsById]);
  const folderBlocks = useMemo(() => {
    const blocks: Array<{ folderId: string; start: number; end: number }> = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      if (!row || row.kind !== 'folder') continue;
      let end = i + 1;
      while (end < rows.length) {
        const child = rows[end];
        if (!child) break;
        if (child.kind === 'peek' && child.folderId === row.folderId) {
          end += 1;
          continue;
        }
        if (child.kind === 'tab' && tabsById[child.id]?.folderId === row.folderId) {
          end += 1;
          continue;
        }
        break;
      }
      blocks.push({ folderId: row.folderId, start: i, end });
    }
    return blocks;
  }, [rows, tabsById]);
  // The floating sidebar cards cover the end of the list (SidebarCards). The virtualizer
  // counts that room as part of its scroll size, so the last rows can scroll clear of the
  // cards, and keeps a row it scrolls into view above them.
  const cardsInset = useSidebarCardsStore((s) => s.inset);
  // The quiet duplicates line after the last row, in the expanded list only. It takes one row
  // slot at the end of the scroll size, before the room the cards cover.
  const windowId = useCurrentWindowId();
  const duplicatesCount = useDuplicateCloseCount(workspaceId, windowId);
  const showDuplicatesLine =
    duplicatesCount > 0 && !sidebarCollapsed && !railTransitioning && !searchFiltering;
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: useCallback(() => rowSlotSize, [rowSlotSize]),
    paddingEnd: cardsInset + (showDuplicatesLine ? rowSlotSize : 0),
    initialOffset: () =>
      scrollMemory?.current.workspaceId === workspaceId ? scrollMemory.current.top : 0,
    scrollPaddingEnd: cardsInset,
    // Keep adjacent rows painted while native scrolling advances before React's range update.
    overscan: 15,
  });
  const totalSize = virtualizer.getTotalSize();
  const viewportStyle = {
    height: searchFiltering ? '100%' : `${totalSize}px`,
    '--bento-tab-list-top-surface-height': `${topSurfaceHeight}px`,
  } as CSSProperties;

  useLayoutEffect(() => {
    virtualizer.measure();
  }, [rowSlotSize, rows.length, virtualizer]);

  // Back from the duplicates view the list opens where it was, and the active-row scroll below
  // skips that first layout (the user may have scrolled the active row away). Mount only.
  const scrollMemoryRef = useRef(scrollMemory);
  const mountWorkspaceRef = useRef(workspaceId);
  const mountLayoutKeyRef = useRef(rowLayoutKey);
  useLayoutEffect(() => {
    const memory = scrollMemoryRef.current;
    const scroller = parentRef.current;
    if (!memory || !scroller) return;
    if (memory.current.workspaceId === mountWorkspaceRef.current && memory.current.top > 0) {
      scroller.scrollTop = memory.current.top;
      suppressAutoScrollLayoutRef.current = mountLayoutKeyRef.current;
    }
    memory.current = { workspaceId: mountWorkspaceRef.current, top: scroller.scrollTop };
  }, []);

  useLayoutEffect(() => {
    const anchor = folderToggleAnchorRef.current;
    if (!anchor || searchFiltering || rowSlotSize <= 0) return;
    const scroller = parentRef.current;
    if (!scroller) return;
    const rowIndex = rows.findIndex(
      (row) => row.kind === 'folder' && row.folderId === anchor.folderId,
    );
    if (rowIndex < 0) {
      folderToggleAnchorRef.current = null;
      return;
    }
    const maxScrollTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
    const nextScrollTop = Math.max(
      0,
      Math.min(maxScrollTop, rowIndex * rowSlotSize - anchor.offsetTop),
    );
    if (Math.abs(scroller.scrollTop - nextScrollTop) > 0.5) {
      scroller.scrollTop = nextScrollTop;
    }
    folderToggleAnchorRef.current = null;
    suppressAutoScrollLayoutRef.current = rowLayoutKey;
    updateScrollMetrics();
  }, [rowLayoutKey, rowSlotSize, searchFiltering, updateScrollMetrics]);

  useLayoutEffect(() => {
    if (suppressAutoScrollLayoutRef.current === rowLayoutKey) {
      suppressAutoScrollLayoutRef.current = null;
      return;
    }
    if (searchFiltering || activeRowIndex < 0 || rowSlotSize <= 0) return;
    suppressAutoScrollLayoutRef.current = null;
    virtualizer.scrollToIndex(activeRowIndex, { align: 'auto' });
  }, [activeRowIndex, rowLayoutKey, rowSlotSize, searchFiltering, virtualizer]);

  useLayoutEffect(() => {
    updateScrollMetrics();
  }, [searchFiltering, searchResults.length, totalSize, updateScrollMetrics]);

  useEffect(() => {
    const scroller = parentRef.current;
    if (!scroller) return;
    const observer = new ResizeObserver(updateScrollMetrics);
    observer.observe(scroller);
    if (viewportRef.current) observer.observe(viewportRef.current);
    updateScrollMetrics();
    return () => observer.disconnect();
  }, [updateScrollMetrics]);

  useEffect(() => {
    return () => {
      if (scrollbarHideTimerRef.current !== null) {
        window.clearTimeout(scrollbarHideTimerRef.current);
      }
    };
  }, []);

  // The pointer's y in the viewport's coords, where row N spans
  // [N * rowSlotSize, (N + 1) * rowSlotSize). The viewport's rect already
  // carries the scroll offset and sits below the scroller's start padding.
  const viewportY = useCallback((clientY: number): number | null => {
    const el = viewportRef.current;
    return el ? clientY - el.getBoundingClientRect().top : null;
  }, []);

  // Translate the pointer's y position into a drop slot (0..displayedIds.length):
  // the nearest row boundary (top half = insert above, bottom half = insert
  // below). Returns null if the geometry isn't ready.
  const computeDropSlot = useCallback(
    (clientY: number): number | null => {
      const relY = viewportY(clientY);
      if (relY === null || rowSlotSize <= 0) return null;
      const len = rows.length;
      if (len === 0) return 0;
      let slot = Math.round(relY / rowSlotSize);
      if (slot < 0) slot = 0;
      if (slot > len) slot = len;
      return slot;
    },
    [rowSlotSize, rows.length, viewportY],
  );

  const computeHoverRowIndex = useCallback(
    (clientY: number): number | null => {
      const relY = viewportY(clientY);
      if (relY === null || relY < 0 || rowSlotSize <= 0) return null;
      const rowIndex = Math.floor(relY / rowSlotSize);
      return rowIndex < rows.length ? rowIndex : null;
    },
    [rowSlotSize, rows.length, viewportY],
  );

  const folderIdForSlot = useCallback(
    (slot: number): string | null => {
      for (const block of folderBlocks) {
        if (slot > block.start && slot <= block.end) return block.folderId;
      }
      return null;
    },
    [folderBlocks],
  );

  const computeFolderDropTarget = useCallback(
    (sourceId: number, clientY: number, slot: number | null): string | null => {
      const rowIndex = computeHoverRowIndex(clientY);
      if (rowIndex !== null) {
        const row = rows[rowIndex];
        if (row?.kind === 'folder') return row.folderId;
      }
      if (slot === null) return null;
      const slotFolderId = folderIdForSlot(slot);
      if (!slotFolderId) return null;
      return tabsById[sourceId]?.folderId === slotFolderId ? null : slotFolderId;
    },
    [computeHoverRowIndex, folderIdForSlot, rows, tabsById],
  );

  const isSlotInsideFolder = useCallback(
    (folderId: string, slot: number): boolean => {
      return folderBlocks.some(
        (block) => block.folderId === folderId && slot > block.start && slot <= block.end,
      );
    },
    [folderBlocks],
  );

  // Resolve the dragged tab's drop position to an anchor tab + side.
  // Picks the displayed tab adjacent to the drop slot (after removing the
  // source from the filtered list) and returns whether the dragged tab
  // should be inserted before or after it. Returns null if state is
  // incoherent (source not in displayedIds, empty list after removal,
  // etc.) so the caller skips dispatch.
  //
  // Anchor-based (not absolute-index) because Bento marks each active
  // tab's `.splitview` with a plain-object marker; Firefox's
  // browser.tabs.move() transforms `element = element.splitview` inside
  // moveTabTo, then throws "Can only move a tab, tab group, or split
  // view within the tab bar" because the marker isn't a real
  // MozTabSplitViewWrapper. Chrome's gBrowser.moveTabBefore/After don't
  // do that transformation — they operate on the original element
  // reference. So we pass anchor coords across title-IPC and let chrome
  // call the safe API.
  const resolveAnchor = useCallback(
    (sourceId: number, hoverSlot: number): { anchorId: number; before: boolean } | null => {
      const srcSlot = displayedIds.indexOf(sourceId);
      if (srcSlot < 0) return null;
      const tabRows = rows.filter((row) => row.kind === 'tab');
      const rowTabOrder = tabRows.map((row) => row.id);
      const rowSrcSlot = rowTabOrder.indexOf(sourceId);
      if (rowSrcSlot < 0) return null;
      const tabSlot = rows.slice(0, hoverSlot).filter((row) => row.kind === 'tab').length;
      const slotInRemoved = tabSlot <= rowSrcSlot ? tabSlot : tabSlot - 1;
      const without = rowTabOrder.filter((id) => id !== sourceId);
      if (without.length === 0) return null;
      if (slotInRemoved >= without.length) {
        const anchor = without[without.length - 1];
        if (anchor === undefined) return null;
        return { anchorId: anchor, before: false };
      }
      const anchor = without[slotInRemoved];
      if (anchor === undefined) return null;
      return { anchorId: anchor, before: true };
    },
    [displayedIds, rows],
  );

  const onPaneDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (dragSourceId === null && dragFolderId === null) return;
    // preventDefault opts this element in as a drop target — without it
    // Firefox blocks the drop and the cursor shows a "not allowed"
    // icon. dropEffect='move' mirrors the effectAllowed we set in
    // onDragStart so the cursor reads as a reorder.
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    const slot = computeDropSlot(e.clientY);
    const folderTarget =
      dragSourceId !== null ? computeFolderDropTarget(dragSourceId, e.clientY, slot) : null;
    if (folderTarget !== folderDropTargetId) setFolderDropTargetId(folderTarget);
    const nextDropSlot = folderTarget ? null : slot;
    if (nextDropSlot !== dropSlot) setDropSlot(nextDropSlot);
  };

  const onPaneDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    // dragleave fires when the cursor moves onto a child element too —
    // ignore those by gating on relatedTarget being outside the pane.
    const next = e.relatedTarget as Node | null;
    if (next && e.currentTarget.contains(next)) return;
    setDropSlot(null);
    setFolderDropTargetId(null);
  };

  const onPaneDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (dragSourceId === null && dragFolderId === null) return;
    e.preventDefault();
    const slot = computeDropSlot(e.clientY);
    const sourceId = dragSourceId;
    const sourceFolderId = dragFolderId;
    const folderTarget =
      sourceId !== null ? computeFolderDropTarget(sourceId, e.clientY, slot) : null;
    setDropSlot(null);
    setFolderDropTargetId(null);
    setDragSourceId(null);
    setDragFolderId(null);
    if (sourceId !== null && folderTarget) {
      dispatch({ type: 'tabs/setFolder', ids: [sourceId], folderId: folderTarget });
      return;
    }
    if (slot === null) return;
    if (sourceFolderId !== null && workspaceId) {
      const folderRows = rows
        .map((row) => (row.kind === 'folder' ? row.folderId : null))
        .filter((id): id is string => id !== null);
      const from = folderRows.indexOf(sourceFolderId);
      if (from < 0) return;
      const target = rows.slice(0, slot).filter((row) => row.kind === 'folder').length;
      const without = folderRows.filter((id) => id !== sourceFolderId);
      without.splice(Math.max(0, Math.min(target, without.length)), 0, sourceFolderId);
      dispatch({ type: 'tabFolder/reorder', workspaceId, orderedIds: without });
      return;
    }
    if (sourceId === null) return;
    const sourceTab = tabsById[sourceId];
    if (!sourceTab) return;
    const droppingInPinnedSection = slot <= pinnedRunLength;
    if (!sourceTab.pinned && droppingInPinnedSection) {
      dispatch({ type: 'tab/setPinned', id: sourceId, pinned: true });
      return;
    }
    if (sourceTab.pinned && !droppingInPinnedSection) {
      dispatch({ type: 'tab/setPinned', id: sourceId, pinned: false });
      return;
    }
    if (
      sourceTab.folderId &&
      !droppingInPinnedSection &&
      !isSlotInsideFolder(sourceTab.folderId, slot)
    ) {
      dispatch({ type: 'tabs/setFolder', ids: [sourceId], folderId: null });
      return;
    }
    if (!onReorder) return;
    const anchor = resolveAnchor(sourceId, slot);
    if (anchor === null || anchor.anchorId === sourceId) return;
    onReorder(sourceId, anchor.anchorId, anchor.before);
  };

  const handleDragStart = useCallback((id: number) => {
    setDragSourceId(id);
    setDragFolderId(null);
    setDropSlot(null);
    setFolderDropTargetId(null);
  }, []);
  const handleDragEnd = useCallback(() => {
    setDragSourceId(null);
    setDragFolderId(null);
    setDropSlot(null);
    setFolderDropTargetId(null);
  }, []);
  const handleFolderDragStart = useCallback((id: string) => {
    setDragFolderId(id);
    setDragSourceId(null);
    setDropSlot(null);
    setFolderDropTargetId(null);
  }, []);
  const handleFolderDragEnd = useCallback(() => {
    setDragFolderId(null);
    setDropSlot(null);
    setFolderDropTargetId(null);
  }, []);
  const handleFolderToggleCollapsed = useCallback(
    (folderId: string, collapsed: boolean) => {
      const scroller = parentRef.current;
      if (scroller && rowSlotSize > 0) {
        const rowIndex = rows.findIndex(
          (row) => row.kind === 'folder' && row.folderId === folderId,
        );
        if (rowIndex >= 0) {
          folderToggleAnchorRef.current = {
            folderId,
            offsetTop: rowIndex * rowSlotSize - scroller.scrollTop,
          };
        }
      }
      dispatch({ type: 'tabFolder/setCollapsed', id: folderId, collapsed });
    },
    [rowSlotSize, rows],
  );
  const handleRowContextMenu = useCallback(
    (tabId: number, event: React.MouseEvent<HTMLDivElement>) => {
      onTabContextMenu?.(tabId, event, onSelectionContextMenu(tabId), visualTabOrder);
    },
    [onSelectionContextMenu, onTabContextMenu, visualTabOrder],
  );

  const dragEnabled = onReorder !== undefined || workspaceId !== null;
  const dropIndicatorY = dropSlot === null ? 0 : dropSlot * rowSlotSize;
  const maxScrollTop = Math.max(0, scrollMetrics.scrollHeight - scrollMetrics.clientHeight);
  const hasScrollableOverflow = maxScrollTop > 1 && scrollMetrics.clientHeight > 0;
  const scrollbarThumbHeight = hasScrollableOverflow
    ? Math.min(
        scrollMetrics.clientHeight,
        Math.max(
          SCROLLBAR_THUMB_MIN_HEIGHT,
          (scrollMetrics.clientHeight / scrollMetrics.scrollHeight) * scrollMetrics.clientHeight,
        ),
      )
    : 0;
  const maxScrollbarThumbTop = Math.max(0, scrollMetrics.clientHeight - scrollbarThumbHeight);
  const scrollbarThumbTop =
    hasScrollableOverflow && maxScrollTop > 0
      ? (scrollMetrics.scrollTop / maxScrollTop) * maxScrollbarThumbTop
      : 0;
  const scrollbarThumbStyle = {
    height: `${scrollbarThumbHeight}px`,
    transform: `translateY(${scrollbarThumbTop}px)`,
  };

  const handlePaneScroll = useCallback(() => {
    if (scrollMemory && parentRef.current) {
      scrollMemory.current = { workspaceId, top: parentRef.current.scrollTop };
    }
    if (!sidebarCollapsed) return;
    updateScrollMetrics();
    setScrollbarScrolling(true);
    if (scrollbarHideTimerRef.current !== null) {
      window.clearTimeout(scrollbarHideTimerRef.current);
    }
    scrollbarHideTimerRef.current = window.setTimeout(() => {
      scrollbarHideTimerRef.current = null;
      setScrollbarScrolling(false);
    }, SCROLLBAR_SCROLL_VISIBLE_MS);
  }, [scrollMemory, sidebarCollapsed, updateScrollMetrics, workspaceId]);

  const handleCollapsedScrollbarPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const scroller = parentRef.current;
      if (!scroller) return;
      const trackHeight = scroller.clientHeight;
      const scrollHeight = scroller.scrollHeight;
      const nextMaxScrollTop = Math.max(0, scrollHeight - trackHeight);
      if (trackHeight <= 0 || nextMaxScrollTop <= 1) return;
      const thumbHeight = Math.min(
        trackHeight,
        Math.max(SCROLLBAR_THUMB_MIN_HEIGHT, (trackHeight / scrollHeight) * trackHeight),
      );
      const maxThumbTop = Math.max(1, trackHeight - thumbHeight);

      event.preventDefault();
      event.stopPropagation();

      const target = event.target as Element | null;
      let startScrollTop = scroller.scrollTop;
      if (!target?.closest('.bento-tab-list-pane__scrollbar-thumb')) {
        const rect = event.currentTarget.getBoundingClientRect();
        const targetThumbTop = Math.max(
          0,
          Math.min(maxThumbTop, event.clientY - rect.top - thumbHeight / 2),
        );
        scroller.scrollTop = (targetThumbTop / maxThumbTop) * nextMaxScrollTop;
        startScrollTop = scroller.scrollTop;
        updateScrollMetrics();
      }

      scrollbarDragRef.current = {
        pointerId: event.pointerId,
        startY: event.clientY,
        startScrollTop,
        trackHeight,
        thumbHeight,
        maxScrollTop: nextMaxScrollTop,
      };
      setScrollbarDragging(true);
      setScrollbarScrolling(true);
      if (scrollbarHideTimerRef.current !== null) {
        window.clearTimeout(scrollbarHideTimerRef.current);
        scrollbarHideTimerRef.current = null;
      }
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is best-effort; wheel/trackpad scrolling still works.
      }
    },
    [updateScrollMetrics],
  );

  const handleCollapsedScrollbarPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = scrollbarDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      const scroller = parentRef.current;
      if (!scroller) return;
      event.preventDefault();
      const maxThumbTravel = Math.max(1, drag.trackHeight - drag.thumbHeight);
      const nextScrollTop =
        drag.startScrollTop + ((event.clientY - drag.startY) / maxThumbTravel) * drag.maxScrollTop;
      scroller.scrollTop = Math.max(0, Math.min(drag.maxScrollTop, nextScrollTop));
      updateScrollMetrics();
    },
    [updateScrollMetrics],
  );

  const handleCollapsedScrollbarPointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = scrollbarDragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      scrollbarDragRef.current = null;
      setScrollbarDragging(false);
      scrollbarHideTimerRef.current = window.setTimeout(() => {
        scrollbarHideTimerRef.current = null;
        setScrollbarScrolling(false);
      }, SCROLLBAR_SCROLL_VISIBLE_MS);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      updateScrollMetrics();
    },
    [updateScrollMetrics],
  );

  // Opened in the rail (to expand the sidebar first) the field is not shown yet: it takes
  // the focus once the layout is expanded. A restored query keeps the caret at its end.
  // No scrolling: the field is still the Search square's width while it unfolds, and
  // scrolling its clipped row to the input would shift the icon.
  useEffect(() => {
    const input = searchInputRef.current;
    if (!searchOpen || sidebarCollapsed || !input) return;
    input.focus({ preventScroll: true });
    input.setSelectionRange(input.value.length, input.value.length);
  }, [searchOpen, sidebarCollapsed]);

  useLayoutEffect(() => {
    if (!searchOpen || sidebarCollapsed) return;
    searchInputRef.current?.focus({ preventScroll: true });
  }, [searchFiltering, searchOpen, sidebarCollapsed]);

  // A press on the collapse button lets the sidebar fold an empty field instead. The press
  // also blurs the input, so it is remembered until the pointer comes up.
  const keepSearchOpenRef = useRef(false);
  useEffect(() => {
    if (!searchOpen || queryTyped) return;
    const closeIfOutsideSearch = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target) return;
      const searchRoot = searchInputRef.current?.closest('.bento-tab-list-search');
      if (searchRoot?.contains(target)) return;
      if (target.closest(SIDEBAR_COLLAPSE_BUTTON)) {
        keepSearchOpenRef.current = true;
        document.addEventListener(
          'pointerup',
          () => {
            keepSearchOpenRef.current = false;
          },
          { once: true, capture: true },
        );
        return;
      }
      onCloseSearch();
    };
    const closeOnWindowBlur = () => onCloseSearch();
    document.addEventListener('pointerdown', closeIfOutsideSearch, true);
    window.addEventListener('blur', closeOnWindowBlur);
    return () => {
      document.removeEventListener('pointerdown', closeIfOutsideSearch, true);
      window.removeEventListener('blur', closeOnWindowBlur);
    };
  }, [onCloseSearch, queryTyped, searchOpen]);

  // A square icon at rest. Hover or keyboard focus widens it leftward; the label is
  // always rendered at full opacity and the button's clip reveals it as it widens
  // (TabList.css). The accessible name stays the aria-label.
  const renderSearchButton = () => (
    <span
      className="bento-tab-list__search-trigger"
      title="Search tabs and panels"
      data-parked={searchParked ? '' : undefined}
    >
      <Button
        variant="ghost"
        size="sm"
        className="bento-tab-list__search-button"
        aria-label="Search tabs and panels"
        onActivate={onOpenSearch}
      >
        <BentoIcon icon={Search} size="sm" />
        <span className="bento-tab-list__search-label">Search tabs</span>
      </Button>
    </span>
  );

  const renderNewButton = () => (
    <Button
      variant="ghost"
      size="sm"
      ref={newMenuTriggerRef}
      className="bento-tab-list__new-action-button"
      aria-label="New"
      aria-haspopup="menu"
      aria-expanded={newMenuOpen}
      data-bento-menu-open={newMenuOpen ? 'true' : undefined}
      onActivate={() => {
        const rect = newMenuTriggerRef.current?.getBoundingClientRect();
        if (rect) onOpenNewMenu(rect);
      }}
    >
      <BentoIcon icon={Plus} size="sm" />
      <span className="bento-tab-list__new-action-label">New</span>
    </Button>
  );

  // Always mounted so closing can animate back into the trigger. Closed, it is
  // inert and hidden (after the close transition, see TabList.css) and its field
  // row sits exactly on the trigger.
  const renderSearchOverlay = () => (
    <div
      className="bento-tab-list-search"
      data-open={searchOpen ? '' : undefined}
      data-folding={searchFolded ? '' : undefined}
      data-has-query={queryTyped ? '' : undefined}
      inert={!searchOpen}
      onBlur={(e) => {
        const nextFocus = e.relatedTarget as Node | null;
        if (nextFocus && e.currentTarget.contains(nextFocus)) return;
        // Only a press on the collapse button keeps it (the ref); tabbing to the button
        // closes an empty field like tabbing anywhere else.
        if (keepSearchOpenRef.current) return;
        if (!queryTyped) onCloseSearch();
      }}
    >
      <div className="bento-tab-list-search__field-row">
        <BentoIcon icon={Search} size="sm" className="bento-tab-list-search__field-icon" />
        <Input.Input
          ref={searchInputRef}
          className="bento-tab-list-search__input"
          aria-label="Search tabs and panels"
          value={searchQuery}
          placeholder="Search tabs and panels"
          onChange={(e) => onSearchQueryChange(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onCloseSearch();
            }
            if (e.key === 'Enter' && searchResults[0]) {
              e.preventDefault();
              onRunSearchResult(searchResults[0]);
            }
          }}
        />
        <span className="bento-tab-list-search__clear">
          <IconButton
            variant="ghost"
            size="sm"
            className="bento-tab-list-search__clear-button"
            aria-label={searchQuery.trim().length === 0 ? 'Close search' : 'Clear search'}
            onActivate={() => {
              // An empty field has nothing to clear, so the button closes it like Esc.
              if (searchQuery.trim().length === 0) {
                onCloseSearch();
                return;
              }
              onSearchQueryChange('');
              searchInputRef.current?.focus();
            }}
          >
            <BentoIcon icon={X} size="sm" />
          </IconButton>
        </span>
      </div>
      {(searchFiltering || (foldedResults && queryTyped && !sidebarCollapsed)) && (
        // While the field folds into the rail the results stay up to fade out over the rows
        // coming back. The floating cards cover the end of the pane here too, so the last result
        // scrolls clear of them, as the last row does.
        <div className="bento-tab-list-search__results" style={{ paddingBlockEnd: cardsInset }}>
          {searchResults.map((result) => {
            const style = {
              '--bento-search-result-accent': workspaceMarkColor(result.workspace),
            } as CSSProperties;
            return (
              <div
                key={`${result.kind}:${result.workspaceId}:${result.id}`}
                className={
                  'bento-tab-list-search__result' +
                  (result.domain ? ' bento-tab-list-search__result--with-domain' : '')
                }
                style={style}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="bento-tab-list-search__result-main"
                  aria-label={`${result.kind === 'panel' ? 'Panel' : 'Tab'}: ${result.title} in ${
                    result.workspace.name
                  }${result.domain ? `, ${result.domain}` : ''}`}
                  onActivate={() => onRunSearchResult(result)}
                >
                  <WorkspaceMark workspace={result.workspace} />
                  {result.favIconUrl ? (
                    <img
                      className="bento-tab-list-search__favicon"
                      src={result.favIconUrl}
                      alt=""
                    />
                  ) : (
                    <span className="bento-tab-list-search__favicon bento-tab-list-search__favicon--placeholder" />
                  )}
                  <span className="bento-tab-list-search__text">
                    <span className="bento-tab-list-search__title">{result.title}</span>
                    {result.domain && (
                      <span className="bento-tab-list-search__domain">{result.domain}</span>
                    )}
                  </span>
                  <span className="bento-tab-list-search__kind">
                    {result.kind === 'panel' ? 'Panel' : 'Tab'}
                  </span>
                </Button>
                <span className="bento-tab-list-search__result-actions">
                  <IconButton
                    variant="ghost"
                    size="sm"
                    className="bento-tab-list-search__result-close"
                    aria-label={`Close ${result.kind === 'panel' ? 'panel' : 'tab'}`}
                    onActivate={() => {
                      onClose(result.id);
                      searchInputRef.current?.focus();
                    }}
                  >
                    <BentoIcon icon={X} size="sm" />
                  </IconButton>
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className={className}>
      <div className="bento-tab-list-pane__sticky-actions">
        <div ref={actionBarRef} className="bento-tab-list__new-actions">
          {/* Painted behind the buttons (they are positioned and later in DOM
              order); positioned by useActionHoverHighlight. */}
          <div
            ref={actionHighlightRef}
            className="bento-tab-list__action-highlight"
            aria-hidden="true"
          />
          {renderNewButton()}
          {renderSearchButton()}
          {renderSearchOverlay()}
        </div>
      </div>
      <div
        ref={parentRef}
        className="bento-tab-list-pane__scroller"
        onScroll={handlePaneScroll}
        onDragOver={dragEnabled ? onPaneDragOver : undefined}
        onDragLeave={dragEnabled ? onPaneDragLeave : undefined}
        onDrop={dragEnabled ? onPaneDrop : undefined}
      >
        <div
          ref={viewportRef}
          className={
            'bento-tab-list__viewport' +
            (hasTopSurface && !searchFiltering ? ' bento-tab-list__viewport--top-surface' : '')
          }
          style={viewportStyle}
        >
          {dropSlot !== null && (dragSourceId !== null || dragFolderId !== null) && (
            <div
              className="bento-tab-list__drop-indicator"
              style={{ transform: `translateY(${dropIndicatorY}px)` }}
              aria-hidden="true"
            />
          )}
          {!searchFiltering &&
            virtualizer.getVirtualItems().map((vi) => {
              const row = rows[vi.index];
              if (!row) return null;
              if (row.kind === 'folder') {
                const folder = folders.find((candidate) => candidate.id === row.folderId);
                if (!folder) return null;
                return (
                  <div
                    key={rowKey(row)}
                    className="bento-tab-list__row"
                    style={{ transform: `translateY(${vi.start}px)`, height: `${rowSlotSize}px` }}
                  >
                    <FolderRow
                      folder={folder}
                      tabCount={folderTabCounts.get(folder.id) ?? 0}
                      dragging={row.folderId === dragFolderId}
                      dropTarget={row.folderId === folderDropTargetId}
                      onContextMenu={onFolderContextMenu}
                      onToggleCollapsed={handleFolderToggleCollapsed}
                      onDragStart={handleFolderDragStart}
                      onDragEnd={handleFolderDragEnd}
                    />
                  </div>
                );
              }

              const id = row.kind === 'tab' || row.kind === 'peek' ? row.id : undefined;
              if (id === undefined) return null;
              const indented = row.kind === 'peek' || row.indent;
              return (
                <div
                  key={rowKey(row)}
                  className="bento-tab-list__row"
                  style={{ transform: `translateY(${vi.start}px)`, height: `${rowSlotSize}px` }}
                >
                  <TabRow
                    id={id}
                    active={id === activeId}
                    selected={selectedIds.has(id)}
                    removing={removing.has(id)}
                    dragging={id === dragSourceId}
                    indent={indented}
                    onActivate={onSelectClick}
                    onClose={onClose}
                    onOpenInSidePanel={onOpenInSidePanel}
                    onContextMenu={onTabContextMenu ? handleRowContextMenu : undefined}
                    onDragStart={dragEnabled && row.kind === 'tab' ? handleDragStart : undefined}
                    onDragEnd={dragEnabled && row.kind === 'tab' ? handleDragEnd : undefined}
                  />
                </div>
              );
            })}
          {showDuplicatesLine && (
            <DuplicatesLine
              count={duplicatesCount}
              style={{ transform: `translateY(${rows.length * rowSlotSize}px)` }}
              onOpen={() => useDuplicatesViewStore.getState().openView()}
            />
          )}
        </div>
      </div>
      <div
        className={
          'bento-tab-list-pane__scrollbar' +
          (scrollbarDragging ? ' bento-tab-list-pane__scrollbar--dragging' : '') +
          (scrollbarScrolling ? ' bento-tab-list-pane__scrollbar--visible' : '')
        }
        hidden={!hasScrollableOverflow}
        onPointerDown={handleCollapsedScrollbarPointerDown}
        onPointerMove={handleCollapsedScrollbarPointerMove}
        onPointerUp={handleCollapsedScrollbarPointerUp}
        onPointerCancel={handleCollapsedScrollbarPointerUp}
        aria-hidden="true"
      >
        <div className="bento-tab-list-pane__scrollbar-thumb" style={scrollbarThumbStyle} />
      </div>
    </div>
  );
}

// Workspace-switch slide:
//   - When the active workspace changes, we capture the previous
//     workspace's ids (snapshotRef) and render the previous pane as
//     "outgoing" alongside the new pane as "incoming".
//   - Direction comes from comparing positions in the workspace switcher:
//     if the new workspace is later in the list, motion is rightward (new
//     enters from right, old exits to left); otherwise leftward.
//   - When the outgoing pane's exit animation ends it is dropped from the
//     DOM, leaving the steady-state layout (incoming pane fills the stage).
//
// Why a directional slide instead of cross-fading the per-tab removal
// animation: useDelayedRemovals interprets a workspace-induced id-set
// change as "every previous tab was just closed" and renders the union
// of both workspaces' tabs while the fade runs. With many tabs per
// workspace that flash of all-tabs-at-once was visibly jarring. The
// stage-level slide replaces it: the OLD pane carries OLD ids only, the
// NEW pane carries NEW ids only, and the user sees a directional swap.
export function TabList({
  onActivate,
  onClose,
  onCloseSelected,
  onOpenNewMenu,
  onOpenInSidePanel,
  onTabContextMenu,
  onFolderContextMenu,
  onReorder,
}: TabListProps) {
  // Per-window active workspace (phase A.3): each chrome window's TabList
  // resolves its active workspace via the document's captured windowId.
  // Falls back to the global activeId when the windowId hasn't yet
  // resolved or hasn't been activated per-window. Single-window users see
  // no behavioural change; multi-window users get independent tab lists
  // per window once they activate workspaces per-window.
  const windowId = useCurrentWindowId();
  const activeWorkspaceId = useActiveWorkspaceIdForWindow(windowId);
  const workspaceOrder = useWorkspacesStore((s) => s.orderedIds);
  const workspacesById = useWorkspacesStore((s) => s.byId);
  const tabsById = useTabsStore((s) => s.byId);
  const panelsByWorkspace = usePanelsStore((s) => s.byWorkspace);
  // Pass windowId so the filter ALSO restricts to tabs in this window's
  // gBrowser — cross-window tabs from another window with the same
  // workspaceId aren't actionable here (clicking them activates them in
  // their original window, not this one), so showing them confuses the
  // user. See useWorkspaceTabIds for the full rationale.
  const orderedIds = useWorkspaceTabIds(activeWorkspaceId, windowId);
  const activeId = useTabsStore((s) => s.activeId);
  const folders = useWorkspaceFolders(activeWorkspaceId);
  const visualRows = useMemo(
    () => buildDisplayRows(orderedIds, tabsById, folders, activeId, {}),
    [activeId, folders, orderedIds, tabsById],
  );
  const visualTabOrder = useMemo(() => flattenTabOrder(visualRows), [visualRows]);
  const shortcutTabOrder = useMemo(
    () => sidebarTabOrder(orderedIds, tabsById, folders),
    [folders, orderedIds, tabsById],
  );
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [search, setSearch] = useState(INITIAL_SEARCH);
  const { open: searchOpen, query: searchQuery } = search;
  // The setting, as App reads it: the shell learns of a collapse before chrome narrows the
  // host. The search state follows it during render, so the same commit that starts the
  // choreography already has the rows back (the choreography measures them).
  const railBound = useSettingsStore(
    (s) => (s.current?.sidebarCollapsed ?? false) || (s.current?.sidebarHidden ?? false),
  );
  const [seenRailBound, setSeenRailBound] = useState(railBound);
  if (seenRailBound !== railBound) {
    setSeenRailBound(railBound);
    setSearch(searchOnRailChange(search, railBound));
  }
  // The fold is over once the layout is the rail: the flag only draws it for the phase.
  const railLayout = useRailViewport();
  useEffect(() => {
    if (railLayout)
      setSearch((current) => (current.folded ? { ...current, folded: false } : current));
  }, [railLayout]);
  // The duplicates view takes the pane's place in the expanded layout only. It closes when the
  // sidebar folds into the rail or the window shows another space.
  const duplicatesViewOpen = useDuplicatesViewStore((s) => s.open);
  const railTransitioning = useRailTransitioning();
  const showDuplicatesView = duplicatesViewOpen && !railBound && !railLayout && !railTransitioning;
  useEffect(() => {
    if (railBound) useDuplicatesViewStore.getState().closeView();
  }, [railBound]);
  const listScrollRef = useRef<ListScroll>({ workspaceId: null, top: 0 });
  const reviewedWorkspaceRef = useRef(activeWorkspaceId);
  useLayoutEffect(() => {
    if (reviewedWorkspaceRef.current === activeWorkspaceId) return;
    reviewedWorkspaceRef.current = activeWorkspaceId;
    // The notice's Undo would bring back tabs of a space the window no longer shows.
    const { closeView, clearNotice } = useDuplicatesViewStore.getState();
    closeView();
    clearNotice();
  }, [activeWorkspaceId]);
  // The tab menu and the command palette ask for the view on the shell bus. From a duplicated
  // tab it opens at that address; from the rail it expands the sidebar first, as Search does.
  useEffect(
    () =>
      subscribeToDuplicatesReview((tabId) => {
        const { byId } = useTabsStore.getState();
        const panels = usePanelsStore.getState().byWorkspace;
        const focusUrl =
          tabId !== null && duplicateCopies(byId, panels, tabId) > 0
            ? (byId[tabId]?.url ?? null)
            : null;
        useDuplicatesViewStore.getState().openView(focusUrl);
        const settings = useSettingsStore.getState().current;
        if (settings?.sidebarCollapsed || settings?.sidebarHidden) {
          dispatch({
            type: 'settings/update',
            changes: { sidebarHidden: false, sidebarCollapsed: false },
          });
        }
      }),
    [],
  );
  const lastSelectedIdRef = useRef<number | null>(null);
  const mirroredSelectedTitleRef = useRef(false);
  const mirroredTabOrderRef = useRef<string | null>(null);

  const searchResults = useMemo<TabListSearchResult[]>(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    if (query.length === 0) return [];

    const workspaceRank = new Map(workspaceOrder.map((id, index) => [id, index]));
    const panelWorkspaceById = new Map<number, string>();
    for (const [workspaceId, ids] of panelsByWorkspace.entries()) {
      for (const id of ids) panelWorkspaceById.set(id, workspaceId);
    }

    return Object.values(tabsById)
      .flatMap((tab): TabListSearchResult[] => {
        const title = tab.customTitle || tab.title || 'Untitled';
        if (!matchesTabSearch(query, title, tab.url)) return [];
        const panelWorkspaceId = panelWorkspaceById.get(tab.id);
        const workspaceId = panelWorkspaceId ?? tab.workspaceId;
        if (!workspaceId) return [];
        const workspace = workspacesById[workspaceId];
        if (!workspace) return [];
        return [
          {
            id: tab.id,
            kind: panelWorkspaceId ? 'panel' : 'tab',
            title,
            domain: searchResultDomain(tab.url),
            favIconUrl: tab.favIconUrl,
            workspaceId,
            workspace,
          },
        ];
      })
      .sort((a, b) => {
        const workspaceDelta =
          (workspaceRank.get(a.workspaceId) ?? Number.MAX_SAFE_INTEGER) -
          (workspaceRank.get(b.workspaceId) ?? Number.MAX_SAFE_INTEGER);
        if (workspaceDelta !== 0) return workspaceDelta;
        return (tabsById[a.id]?.index ?? 0) - (tabsById[b.id]?.index ?? 0);
      })
      .slice(0, 50);
  }, [panelsByWorkspace, searchQuery, tabsById, workspaceOrder, workspacesById]);

  const closeSelectedTabs = useCallback(() => {
    if (!onCloseSelected || selectedIds.size === 0) return;
    const ids = visualTabOrder.filter((id) => selectedIds.has(id));
    if (ids.length === 0) return;
    onCloseSelected(ids);
    setSelectedIds(new Set());
    lastSelectedIdRef.current = null;
  }, [onCloseSelected, selectedIds, visualTabOrder]);

  useLayoutEffect(() => {
    setSelectedIds(new Set());
    lastSelectedIdRef.current = null;
  }, [activeWorkspaceId]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = pruneSelection(prev, visualTabOrder);
      if (next.size === prev.size) return prev;
      return next;
    });
    if (lastSelectedIdRef.current !== null && !visualTabOrder.includes(lastSelectedIdRef.current)) {
      lastSelectedIdRef.current = null;
    }
  }, [visualTabOrder]);

  useEffect(() => {
    if (selectedIds.size === 0) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName.toLowerCase();
      if (
        tagName === 'input' ||
        tagName === 'textarea' ||
        tagName === 'select' ||
        target?.isContentEditable
      ) {
        return;
      }
      const isAccel = navigator.platform.toLowerCase().includes('mac')
        ? event.metaKey
        : event.ctrlKey;
      if (!isAccel || event.shiftKey || event.altKey) return;
      if (event.key.toLowerCase() !== 'w') return;
      event.preventDefault();
      event.stopPropagation();
      closeSelectedTabs();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [closeSelectedTabs, selectedIds.size]);

  useEffect(() => {
    const ids = visualTabOrder.filter((id) => selectedIds.has(id));
    if (ids.length === 0 && !mirroredSelectedTitleRef.current) return;
    sendChromeTitle(`${SELECTED_TABS_TITLE_PREFIX}${Date.now()}:${encodeSelectedTabIds(ids)}`);
    mirroredSelectedTitleRef.current = ids.length > 0;
  }, [selectedIds, visualTabOrder]);

  // Sent only when the order or workspace changes (tab metadata updates
  // rebuild the array but not the payload), and not for the empty
  // pre-hydration list. Chrome ignores an order for another workspace.
  useEffect(() => {
    if (!activeWorkspaceId) return;
    if (shortcutTabOrder.length === 0 && mirroredTabOrderRef.current === null) return;
    const payload = encodeTitlePayload({
      workspaceId: activeWorkspaceId,
      tabIds: shortcutTabOrder,
    });
    if (payload === mirroredTabOrderRef.current) return;
    mirroredTabOrderRef.current = payload;
    sendChromeTitle(`${TAB_ORDER_TITLE_PREFIX}${Date.now()}:${payload}`);
  }, [activeWorkspaceId, shortcutTabOrder]);

  const handleSelectClick = useCallback(
    (id: number, event: React.MouseEvent<HTMLDivElement>) => {
      if (event.shiftKey) {
        event.preventDefault();
        const targetIndex = visualTabOrder.indexOf(id);
        if (targetIndex < 0) return;
        const anchorId = lastSelectedIdRef.current;
        const anchorIndex = anchorId === null ? -1 : visualTabOrder.indexOf(anchorId);
        if (anchorIndex < 0) {
          lastSelectedIdRef.current = id;
          setSelectedIds(new Set([id]));
          return;
        }
        const start = Math.min(anchorIndex, targetIndex);
        const end = Math.max(anchorIndex, targetIndex);
        setSelectedIds(new Set(visualTabOrder.slice(start, end + 1)));
        return;
      }

      if (event.metaKey || event.ctrlKey) {
        event.preventDefault();
        lastSelectedIdRef.current = id;
        setSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
        return;
      }

      if (selectedIds.size > 0) setSelectedIds(new Set());
      lastSelectedIdRef.current = id;
      onActivate(id);
    },
    [onActivate, selectedIds.size, visualTabOrder],
  );

  const handleSelectionContextMenu = useCallback(
    (id: number): number[] => {
      if (selectedIds.has(id) && selectedIds.size > 0) {
        return visualTabOrder.filter((candidate) => selectedIds.has(candidate));
      }
      return [id];
    },
    [selectedIds, visualTabOrder],
  );

  useEffect(() => {
    const channel = new BroadcastChannel('bento-shell-bus');
    channel.addEventListener('message', (message) => {
      const data = message.data;
      if (!data || data.kind !== 'action') return;
      const action = data.action as { type?: string };
      if (action.type !== 'ui/selectAllTabs') return;
      setSelectedIds(new Set(visualTabOrder));
      lastSelectedIdRef.current = visualTabOrder.at(-1) ?? null;
    });
    return () => channel.close();
  }, [visualTabOrder]);

  const handleRunSearchResult = useCallback(
    (result: TabListSearchResult) => {
      if (result.kind === 'panel') {
        dispatch({ type: 'panel/focus', workspaceId: result.workspaceId, id: result.id });
      } else {
        onActivate(result.id);
      }
      setSearch(INITIAL_SEARCH);
    },
    [onActivate],
  );

  // Closing is only for an open field: a field the sidebar folded keeps its parked query.
  const handleCloseSearch = useCallback(() => {
    setSearch((current) => (current.open ? INITIAL_SEARCH : current));
  }, []);
  // From the rail the Search square expands the sidebar first, the same setting the footer
  // toggle sets; the field opens as the expand begins.
  const handleOpenSearch = useCallback(() => {
    setSearch(openSearch);
    if (railBound) {
      dispatch({
        type: 'settings/update',
        changes: { sidebarHidden: false, sidebarCollapsed: false },
      });
    }
  }, [railBound]);
  const handleSearchQueryChange = useCallback((query: string) => {
    setSearch((current) => ({ ...current, query }));
  }, []);
  // Readiness gate: render the skeleton until BOTH stores have hydrated
  // for the active workspace. tabsStore.hydrated flips on the first
  // tabs/snapshot from bento-tools; panelsStore.hydratedWorkspaces gets
  // an entry for a workspace on its first panels/sync (even an empty
  // sync). Without this gate the sidebar momentarily shows the
  // unfiltered tab list (panels included as tabs) for one frame at boot
  // before panels/sync arrives. Rules of Hooks: the early return for
  // the skeleton MUST come after every hook call below, otherwise the
  // hook count diverges between the not-ready and ready renders and
  // React tears the subtree down (observed: blank sidebar after the
  // gate flipped).
  const tabsHydrated = useTabsStore((s) => s.hydrated);
  const activePanelsHydrated = usePanelsStore((s) =>
    activeWorkspaceId ? s.hydratedWorkspaces.has(activeWorkspaceId) : false,
  );
  const foldersHydrated = useTabFoldersStore((s) => s.hydrated);
  const ready = tabsHydrated && activePanelsHydrated && foldersHydrated;

  // Per-workspace ids snapshot, kept across renders so the outgoing pane
  // during a slide can render the workspace it represents (the store has
  // already moved on to the new active workspace by the time we render).
  // Updated on every render with the freshest ids for the current
  // active workspace — when the user later switches AWAY, the snapshot
  // for the leaving workspace is right-up-to-date.
  const snapshotRef = useRef<Map<string, number[]>>(new Map());
  if (activeWorkspaceId) snapshotRef.current.set(activeWorkspaceId, orderedIds);

  const prevWorkspaceRef = useRef<string | null>(activeWorkspaceId);
  const [outgoing, setOutgoing] = useState<{
    wsId: string;
    direction: 'left' | 'right';
  } | null>(null);

  // useLayoutEffect so the outgoing pane is in the DOM in the same paint
  // as the incoming pane — using useEffect would let the browser paint
  // the new pane alone for one frame before the outgoing pane mounts,
  // missing the opening frames of the slide animation.
  useLayoutEffect(() => {
    const prev = prevWorkspaceRef.current;
    prevWorkspaceRef.current = activeWorkspaceId;
    if (prev === activeWorkspaceId) return;
    if (prev === null || activeWorkspaceId === null) return;
    if (!snapshotRef.current.has(prev)) return;
    const prevIdx = workspaceOrder.indexOf(prev);
    const newIdx = workspaceOrder.indexOf(activeWorkspaceId);
    // 'right' = motion is leftward across the screen so the new pane
    // enters from the right edge (and old exits to the left). Mirrors a
    // mobile carousel: swiping to next page moves content leftward.
    const direction: 'left' | 'right' =
      newIdx >= 0 && prevIdx >= 0 && newIdx < prevIdx ? 'left' : 'right';
    setOutgoing({ wsId: prev, direction });
  }, [activeWorkspaceId, workspaceOrder]);

  // Drop the outgoing pane after its exit slide completes. Any subsequent
  // workspace switch replaces the outgoing state with a fresh entry (and
  // new direction), which cancels the wait for the previous one.
  const stageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!outgoing) return;
    const pane = stageRef.current?.querySelector(
      `.bento-tab-list-pane--exit-${outgoing.direction}`,
    );
    if (!pane) {
      setOutgoing(null);
      return;
    }
    return afterMotion(pane, WORKSPACE_SLIDE_EXIT_MOTION, () => setOutgoing(null));
  }, [outgoing]);

  const incomingClass =
    'bento-tab-list-pane' + (outgoing ? ` bento-tab-list-pane--enter-${outgoing.direction}` : '');

  if (!ready) {
    return <TabListSkeleton />;
  }

  return (
    <div className="bento-tab-list">
      <div ref={stageRef} className="bento-tab-list-stage">
        {showDuplicatesView && (
          <DuplicatesView
            key={activeWorkspaceId ?? 'none'}
            workspaceId={activeWorkspaceId}
            windowId={windowId}
          />
        )}
        {outgoing && !showDuplicatesView && (
          <TabListPane
            // Re-key by outgoing wsId so consecutive workspace switches each
            // remount the pane and cleanly re-trigger the exit animation.
            key={`out:${outgoing.wsId}`}
            workspaceId={outgoing.wsId}
            ids={snapshotRef.current.get(outgoing.wsId) ?? []}
            visualTabOrder={[]}
            tabsById={tabsById}
            activeId={activeId}
            selectedIds={selectedIds}
            onSelectClick={handleSelectClick}
            onClose={onClose}
            onOpenInSidePanel={onOpenInSidePanel}
            onOpenNewMenu={onOpenNewMenu}
            onTabContextMenu={onTabContextMenu}
            onFolderContextMenu={onFolderContextMenu}
            onSelectionContextMenu={handleSelectionContextMenu}
            className={`bento-tab-list-pane bento-tab-list-pane--exit-${outgoing.direction}`}
            searchOpen={false}
            searchQuery=""
            searchFolded={false}
            searchResults={[]}
            onOpenSearch={() => undefined}
            onCloseSearch={() => undefined}
            onSearchQueryChange={() => undefined}
            onRunSearchResult={() => undefined}
          />
        )}
        {!showDuplicatesView && (
          <TabListPane
            // Re-key when activeWorkspaceId changes so the incoming pane mounts
            // fresh — important for the virtualizer to recompute its window
            // against the new ids without carrying scroll position from the
            // departed workspace.
            key={`in:${activeWorkspaceId ?? 'none'}`}
            workspaceId={activeWorkspaceId}
            ids={orderedIds}
            visualTabOrder={visualTabOrder}
            tabsById={tabsById}
            activeId={activeId}
            selectedIds={selectedIds}
            onSelectClick={handleSelectClick}
            onClose={onClose}
            onOpenInSidePanel={onOpenInSidePanel}
            onOpenNewMenu={onOpenNewMenu}
            onTabContextMenu={onTabContextMenu}
            onFolderContextMenu={onFolderContextMenu}
            onSelectionContextMenu={handleSelectionContextMenu}
            // Only the steady-state incoming pane allows reorder. The
            // outgoing pane (rendered above during a workspace-switch slide)
            // is mid-animation and pointer-events:none anyway; gating here
            // also keeps `dragging` state from leaking between pane mounts.
            onReorder={onReorder}
            className={incomingClass}
            searchOpen={searchOpen}
            searchQuery={searchQuery}
            searchFolded={search.folded}
            searchResults={searchResults}
            onOpenSearch={handleOpenSearch}
            onCloseSearch={handleCloseSearch}
            onSearchQueryChange={handleSearchQueryChange}
            onRunSearchResult={handleRunSearchResult}
            scrollMemory={listScrollRef}
          />
        )}
      </div>
    </div>
  );
}
