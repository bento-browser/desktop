// Layer-2 component: BookmarksView.
//
// The Bookmarks manager as a full-window view on Firefox's own bookmarks (Places): a header, the
// folder tree and tag list on the left, the shown folder as a grid or list of tiles, an inspector
// on the right and an optional drawer of the workspace's open tabs. It is presentational: it takes
// the shell's mirror of the bookmark tree and the open tabs, and every change is a `bookmarks/*`
// action handed to `send`; the entry (bookmarks/main.tsx) binds those to tools, and stories bind
// them to a fake. Persistent state lives in Firefox and bento-tools; what is local here is
// transient: where the view is, the selection, the search text, the sort, one rename, the new
// bookmark form, the drawer and the undo toasts.
//
// There is no optimistic state: a change shows when the mirror reports it. What follows a create
// (select the new folder and rename it) waits for its request's GUID in the mirror (followups.ts).
// Everything a drag does has a menu or a key: Move to… in the right-click menu, Save here on an
// open tab. The page's own right-click menu is replaced (contextMenuModel.ts); a text field keeps
// the native one.

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

import { ContextMenu } from './ContextMenu';
import {
  routeContextKey,
  routeContextMenu,
  type ContextTarget,
} from './contextMenuModel';
import { Content } from './Content';
import { dropMoves, indexForSlot, isMoveNoop } from './drop';
import { FailedView } from './FailedView';
import { settleFollowups, type Followup } from './followups';
import {
  CONTENT_SELECTOR,
  CREATE_NAME_SELECTOR,
  TAGS_INPUT_SELECTOR,
  nodeElementId,
  nodeSelector,
} from './focus';
import { playFlip, type FlipRecord } from './flip';
import { FolderTree } from './FolderTree';
import { focusWhenReady } from './focusWhenReady';
import { Header } from './Header';
import { Inspector } from './Inspector';
import {
  createEntries,
  moveEntries,
  nodeEntries,
  tabEntries,
  type MenuContext,
  type MenuEntry,
} from './menuEntries';
import {
  ancestorsOf,
  breadcrumb,
  contentItems,
  displayTitle,
  folderChoices,
  folderPreview,
  isRootGuid,
  isWithin,
  moveExclusions,
  plural,
  resolveLocation,
  searchItems,
  treeRows,
} from './model';
import {
  isNavKey,
  move,
  press,
  prune,
  selectAll,
  selectGuids,
  selectOnly,
  selectedInOrder,
  type GridPosition,
  type Selection,
} from './selection';
import { SelectionBar } from './SelectionBar';
import { TabsDrawer } from './TabsDrawer';
import { UndoToasts, type UndoToast } from './UndoToasts';
import { useBookmarkActions, type ActionUi } from './useBookmarkActions';
import { useNodeDrag, type DragSource, type DropTarget } from './useNodeDrag';
import { usePresence } from './usePresence';
import { useVisibleFavicons } from './useVisibleFavicons';
import type {
  BookmarksAction,
  BookmarksMirror,
  Location,
  OpenTab,
  SortMode,
} from './types';
import './BookmarksView.css';

export interface BookmarksViewProps {
  /** The shell's mirror of Firefox's bookmark tree. Its snapshot is null until tools has sent one. */
  mirror: BookmarksMirror;
  openTabs: readonly OpenTab[];
  send: (action: BookmarksAction) => void;
  /** Leaves the view. */
  onClose: () => void;
  /** Leaves the view for Firefox's Library (import, export and backups live there). */
  onOpenLibrary: () => void;
  /** Changes on every show: the view starts fresh and, unless `focusSearchOnOpen` is false, puts
   * the focus in the search field. */
  openToken?: number;
  /** Whether a show may take the focus. Chrome says no when something above the view has it (a
   * prompt, another overlay); default true. Read when `openToken` changes. */
  focusSearchOnOpen?: boolean;
  /** Changes whenever the view is hidden: an unfinished edit is dropped. */
  hideToken?: number;
  /** Starting state, for stories. */
  initialLocation?: Location;
  initialQuery?: string;
  initialSort?: SortMode;
  initialSelection?: readonly string[];
  initialDrawerOpen?: boolean;
  initialInspectorOpen?: boolean;
  initialRenaming?: string;
  initialCreatingIn?: string;
}

/** The open right-click menu: what it is about and where it opened (from the view's top left). */
interface ContextState {
  target: ContextTarget;
  /** The nodes a menu of the content is about: the selection, or the one pressed. */
  guids: readonly string[];
  x: number;
  y: number;
}

/** Deleted-node toasts on screen at once; an older one goes when a newer arrives past this. */
const MAX_TOASTS = 3;

/** Whether an element has been lifted out of the layout (the narrow window's overlays). */
const overlays = (element: Element | null): boolean =>
  !!element && getComputedStyle(element).position === 'absolute';

function ReadyView({
  mirror,
  openTabs,
  send,
  onClose,
  onOpenLibrary,
  openToken = 0,
  focusSearchOnOpen = true,
  hideToken = 0,
  initialLocation,
  initialQuery = '',
  initialSort = 'manual',
  initialSelection,
  initialDrawerOpen = false,
  initialInspectorOpen = false,
  initialRenaming,
  initialCreatingIn,
  snapshot,
}: BookmarksViewProps & { snapshot: NonNullable<BookmarksMirror['snapshot']> }) {
  const { roots, viewMode: layout } = snapshot;
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLElement>(null);
  const inspectorRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const [rawLocation, setRawLocation] = useState<Location>(
    initialLocation ?? { kind: 'folder', guid: roots.toolbar },
  );
  const [selection, setSelection] = useState<Selection>(() =>
    selectGuids(initialSelection ?? []),
  );
  const [query, setQuery] = useState(initialQuery);
  const [sort, setSort] = useState<SortMode>(initialSort);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([roots.toolbar]));
  const [renaming, setRenaming] = useState<string | null>(initialRenaming ?? null);
  const [creatingIn, setCreatingIn] = useState<string | null>(initialCreatingIn ?? null);
  const [drawerOpen, setDrawerOpen] = useState(initialDrawerOpen);
  const [inspectorOpen, setInspectorOpen] = useState(initialInspectorOpen);
  const [toasts, setToasts] = useState<UndoToast[]>([]);
  const [contextMenu, setContextMenu] = useState<ContextState | null>(null);
  const nextToastId = useRef(0);
  const drawer = usePresence(drawerOpen, 'bento-bookmarks-drawer-out');
  const deferredQuery = useDeferredValue(query);
  const searching = query.trim() !== '';

  // The tree indexes. Tags and favicons change without touching them, so memos below keep them.
  const data = useMemo(
    () => ({
      nodes: mirror.nodes,
      children: mirror.children,
      byUrl: mirror.byUrl,
      created: mirror.created,
    }),
    [mirror.nodes, mirror.children, mirror.byUrl, mirror.created],
  );
  const location = useMemo(
    () => resolveLocation(data, roots, rawLocation),
    [data, roots, rawLocation],
  );
  const tag = location.kind === 'tag' ? location.name : null;
  const folderGuid = location.kind === 'folder' ? location.guid : null;
  // Where turning the tag filter off goes back to.
  const lastFolder = useRef<Location>({ kind: 'folder', guid: roots.toolbar });
  if (location.kind === 'folder') lastFolder.current = location;

  const items = useMemo(
    () =>
      searching
        ? searchItems(data, roots, deferredQuery, tag)
        : contentItems(data, location, sort),
    [searching, data, roots, deferredQuery, tag, location, sort],
  );
  const order = useMemo(() => items.map((item) => item.node.guid), [items]);
  const current = useMemo(() => prune(selection, order), [selection, order]);
  const selectedNodes = useMemo(
    () => items.filter((item) => current.selected.has(item.node.guid)).map((item) => item.node),
    [items, current],
  );
  const tabIcons = useMemo(() => {
    const icons = new Map<string, string>();
    for (const tab of openTabs) if (tab.favIconUrl) icons.set(tab.url, tab.favIconUrl);
    return icons;
  }, [openTabs]);
  const rows = useMemo(
    () => treeRows(data, roots, expanded, snapshot.showMobileRoot),
    [data, roots, expanded, snapshot.showMobileRoot],
  );
  // Search results are always a list (Content.tsx); only grid tiles preview a folder.
  const shownLayout = searching ? 'list' : layout;
  const previews = useMemo(() => {
    const map = new Map<string, string[]>();
    if (shownLayout !== 'grid') return map;
    for (const { node } of items) {
      if (node.type === 'folder') map.set(node.guid, folderPreview(data, node.guid));
    }
    return map;
  }, [shownLayout, items, data]);

  /** Where New puts a bookmark, folder or separator: the shown folder, unless a tag or a search is. */
  const createParent = folderGuid !== null && !searching ? folderGuid : null;
  const reorderable = createParent !== null && sort === 'manual';

  // Latest values for handlers that outlive a render (the Esc listener, drag callbacks, actions).
  const mirrorRef = useRef(mirror);
  mirrorRef.current = mirror;
  const live = useRef({
    current,
    order,
    query,
    renaming,
    creatingIn,
    inspectorOpen,
    location,
    createParent,
    items,
    focusSearchOnOpen,
  });
  live.current = {
    current,
    order,
    query,
    renaming,
    creatingIn,
    inspectorOpen,
    location,
    createParent,
    items,
    focusSearchOnOpen,
  };

  const followupsRef = useRef<Followup[]>([]);
  const flipRef = useRef<FlipRecord | null>(null);
  const follow = useCallback((ready: Followup['ready'], run: Followup['run']) => {
    followupsRef.current.push({ ready, run });
  }, []);

  useEffect(() => {
    followupsRef.current = settleFollowups(followupsRef.current, data);
  }, [data]);

  // The settle of a reorder: positions recorded before the drop, played once the mirror changes.
  useLayoutEffect(() => {
    const record = flipRef.current;
    flipRef.current = null;
    if (record && rootRef.current) playFlip(rootRef.current, record);
  }, [data.nodes]);

  // The folder shown is visible in the tree.
  useEffect(() => {
    if (location.kind !== 'folder') return;
    const above = ancestorsOf(data, location.guid);
    setExpanded((open) =>
      above.every((guid) => open.has(guid)) ? open : new Set([...open, ...above]),
    );
  }, [data, location]);

  // The node the keyboard is on stays in view.
  useLayoutEffect(() => {
    if (current.cursor) {
      document
        .getElementById(nodeElementId(current.cursor))
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [current.cursor]);

  // Re-watched whenever the nodes, the layout or a folder's preview change.
  const faviconKey = useMemo(
    () => [shownLayout, order.join(), ...[...previews.values()].map((urls) => urls.join(' '))].join('|'),
    [shownLayout, order, previews],
  );
  useVisibleFavicons(contentRef, mirror.favicons, send, faviconKey);

  // ---- Actions ----------------------------------------------------------------------------

  const focusLater = useCallback((selector: string) => {
    requestAnimationFrame(() => {
      const field = rootRef.current?.querySelector<HTMLElement>(selector);
      if (field) focusWhenReady(field);
    });
  }, []);

  const ui = useMemo<ActionUi>(
    () => ({
      select: (guids) => setSelection(selectGuids(guids)),
      rename: (guid) => {
        // A folder from the tree may not be on screen: go to the folder it is in.
        const parentGuid = mirrorRef.current.nodes.get(guid)?.parentGuid;
        if (!live.current.order.includes(guid) && parentGuid) {
          setRawLocation({ kind: 'folder', guid: parentGuid });
          setQuery('');
        }
        setSelection(selectOnly(guid));
        setRenaming(guid);
      },
      createBookmark: (parentGuid) => {
        setCreatingIn(parentGuid);
        setInspectorOpen(true);
        focusLater(CREATE_NAME_SELECTOR);
      },
      closeCreate: () => setCreatingIn(null),
      toast: (toast) => {
        nextToastId.current += 1;
        const id = nextToastId.current;
        setToasts((open) => [...open, { ...toast, id }].slice(-MAX_TOASTS));
      },
      reveal: (guid) => {
        rootRef.current
          ?.querySelector(nodeSelector(guid))
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      },
      focusTags: () => {
        setInspectorOpen(true);
        focusLater(TAGS_INPUT_SELECTOR);
      },
    }),
    [focusLater],
  );

  const actions = useBookmarkActions({ mirrorRef, send, onClose, follow, ui });

  const navigate = useCallback((next: Location, select: readonly string[] = []) => {
    setRawLocation(next);
    setQuery('');
    setRenaming(null);
    setCreatingIn(null);
    setSelection(selectGuids(select));
  }, []);

  /** The tag filter goes off: back to the last folder, the search kept. */
  const clearTag = useCallback(() => {
    setRawLocation(lastFolder.current);
    setRenaming(null);
    setSelection(selectGuids([]));
  }, []);

  const goUp = useCallback(() => {
    const { location: here } = live.current;
    if (here.kind !== 'folder') return;
    const parentGuid = mirrorRef.current.nodes.get(here.guid)?.parentGuid;
    if (parentGuid && parentGuid !== roots.root) {
      navigate({ kind: 'folder', guid: parentGuid }, [here.guid]);
    }
  }, [navigate, roots.root]);

  /** Enter and a double-click: a folder opens in the view, bookmarks open in the window. */
  const activate = useCallback(
    (guids: readonly string[], where: 'panel' | 'tab') => {
      const only = guids.length === 1 ? mirrorRef.current.nodes.get(guids[0]!) : undefined;
      if (only?.type === 'folder') navigate({ kind: 'folder', guid: only.guid });
      else actions.open(guids, where);
    },
    [actions, navigate],
  );

  const toggleFolder = useCallback((guid: string, open: boolean) => {
    setExpanded((now) => {
      const next = new Set(now);
      if (open) next.add(guid);
      else next.delete(guid);
      return next;
    });
  }, []);

  // ---- Drag and drop ----------------------------------------------------------------------

  const canDropInto = useCallback((guid: string, source: DragSource) => {
    if (source.kind === 'tab') return true;
    const data = mirrorRef.current;
    if (source.guids.some((dragged) => isWithin(data, guid, dragged))) return false;
    return !source.guids.every((dragged) => data.nodes.get(dragged)?.parentGuid === guid);
  }, []);

  const onDrop = useCallback(
    (source: DragSource, target: DropTarget) => {
      const { createParent: parent, items: shown } = live.current;
      const into = target.kind === 'into' ? target.guid : parent;
      if (into === null) return;
      const index = target.kind === 'slot' ? indexForSlot(target.slot, shown.length) : null;
      if (source.kind === 'tab') {
        actions.saveTabs(into, index, [source.id]);
        return;
      }
      const siblings = mirrorRef.current.children.get(into) ?? [];
      if (
        target.kind === 'slot' &&
        isMoveNoop(
          siblings.map((guid) => ({ guid })),
          source.guids,
          target.slot,
        )
      ) {
        return;
      }
      // More nodes than one move takes go as several, each landing before the one sent before it.
      for (const move of dropMoves(siblings, source.guids, index)) {
        send({ type: 'bookmarks/move', parentGuid: into, ...move });
      }
    },
    [actions, send],
  );

  const drag = useNodeDrag({
    rootRef,
    contentRef,
    layout: searching ? 'list' : layout,
    count: items.length,
    reorderable,
    appendable: createParent !== null,
    canDropInto,
    onDrop,
    onFlip: (record) => {
      flipRef.current = record;
    },
  });
  // The drag hook returns a new object each render; its callbacks are what stays the same.
  const { begin: beginDrag, isSuppressed, cancel: cancelDrag, active: dragActive } = drag;

  // ---- Shown and hidden by chrome ---------------------------------------------------------

  useEffect(() => {
    if (openToken === 0) return;
    cancelDrag();
    followupsRef.current = [];
    setQuery('');
    setRenaming(null);
    setCreatingIn(null);
    setContextMenu(null);
    if (live.current.focusSearchOnOpen) searchRef.current?.focus();
  }, [openToken, cancelDrag]);

  useEffect(() => {
    if (hideToken === 0) return;
    cancelDrag();
    followupsRef.current = [];
    setRenaming(null);
    setCreatingIn(null);
    setContextMenu(null);
    setToasts([]);
  }, [hideToken, cancelDrag]);

  // Esc: an inline edit, the new bookmark form, a search with text, a panel that covers the
  // content (narrow window), then the view. A menu, a field's own Esc and an open drag take theirs
  // before it gets here. Cmd+F goes to the search field.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'f' && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const state = live.current;
      if (state.renaming !== null) setRenaming(null);
      else if (state.creatingIn !== null) setCreatingIn(null);
      else if (state.query !== '') setQuery('');
      else if (state.inspectorOpen && overlays(inspectorRef.current)) setInspectorOpen(false);
      else if (overlays(drawer.ref.current)) setDrawerOpen(false);
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawer.ref, onClose]);

  // ---- Content: presses, clicks and keys --------------------------------------------------

  const onPress = useCallback(
    (event: ReactPointerEvent<HTMLElement>, guid: string) => {
      if (event.button !== 0 || live.current.renaming !== null) return;
      const { current: selected, order: shown } = live.current;
      const mods = { shift: event.shiftKey, toggle: event.metaKey || event.ctrlKey };
      // A press inside a selection keeps it for a drag; the click that follows narrows it.
      const next =
        !mods.shift && !mods.toggle && selected.selected.has(guid)
          ? { ...selected, cursor: guid }
          : press(selected, shown, guid, mods);
      setSelection(next);
      beginDrag(event, { kind: 'nodes', guids: selectedInOrder(next, shown) });
    },
    [beginDrag],
  );

  const onClickNode = useCallback(
    (event: ReactMouseEvent<HTMLElement>, guid: string) => {
      if (isSuppressed() || event.shiftKey || event.metaKey || event.ctrlKey) return;
      if (live.current.current.selected.size > 1) setSelection(selectOnly(guid));
    },
    [isSuppressed],
  );

  const onActivateNode = useCallback(
    (guid: string) => {
      if (!isSuppressed()) activate([guid], 'panel');
    },
    [activate, isSuppressed],
  );

  const onRenamed = useCallback(
    (guid: string, title: string, reason: 'enter' | 'blur') => {
      const node = mirrorRef.current.nodes.get(guid);
      const next = title.trim();
      setRenaming(null);
      // A folder keeps its name rather than losing it.
      if (node && next !== node.title && (next !== '' || node.type !== 'folder')) {
        actions.update(guid, { title: next });
      }
      if (reason === 'enter') focusLater(CONTENT_SELECTOR);
    },
    [actions, focusLater],
  );

  const onRenameCancel = useCallback(() => {
    setRenaming(null);
    focusLater(CONTENT_SELECTOR);
  }, [focusLater]);

  const onContentKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    // Keys typed into an inline editor are the editor's.
    if (event.target !== event.currentTarget || event.nativeEvent.isComposing) return;
    const { current: selected, order: shown } = live.current;
    const mod = event.metaKey || event.ctrlKey;
    const guids = selectedInOrder(selected, shown);

    if (isNavKey(event.key) && !mod) {
      event.preventDefault();
      let grid: Map<string, GridPosition> | null = null;
      if (!searching && layout === 'grid') {
        grid = new Map();
        for (const element of event.currentTarget.querySelectorAll<HTMLElement>('[data-bm-guid]')) {
          const guid = element.dataset.bmGuid;
          if (guid) grid.set(guid, { left: element.offsetLeft, top: element.offsetTop });
        }
      }
      setSelection(move(selected, shown, event.key, grid, event.shiftKey));
      return;
    }
    switch (event.key) {
      case 'Enter':
        if (guids.length > 0) {
          event.preventDefault();
          activate(guids, mod ? 'tab' : 'panel');
        }
        break;
      case 'Delete':
      case 'Backspace':
        event.preventDefault();
        if (guids.length > 0) actions.remove(guids);
        else if (event.key === 'Backspace') goUp();
        break;
      case 'F2': {
        const only = guids.length === 1 ? mirror.nodes.get(guids[0]!) : undefined;
        if (only && only.type !== 'separator' && !isRootGuid(roots, only.guid)) {
          event.preventDefault();
          setRenaming(only.guid);
        }
        break;
      }
      case 'a':
        if (mod) {
          event.preventDefault();
          setSelection(selectAll(shown));
        }
        break;
    }
  };

  // ---- Context menu -----------------------------------------------------------------------

  const menuContext = useMemo<MenuContext>(
    () => ({
      roots,
      choices: (moving) =>
        folderChoices(
          data,
          roots,
          snapshot.showMobileRoot,
          moveExclusions(
            data,
            moving.map((node) => node.guid),
          ),
        ),
      tag,
    }),
    [data, roots, tag],
  );

  const contextContent = useMemo((): { label: string; entries: MenuEntry[] } | null => {
    if (!contextMenu) return null;
    const { target, guids } = contextMenu;
    const nodes = (target.kind === 'node' ? guids : target.kind === 'tree' ? [target.guid] : []).flatMap(
      (guid) => data.nodes.get(guid) ?? [],
    );
    let content: { label: string; entries: MenuEntry[] } | null = null;
    if (target.kind === 'tab') {
      const tab = openTabs.find((entry) => entry.id === target.id);
      if (tab) {
        content = {
          label: `Save ${tab.title || tab.url}`,
          entries: tabEntries(tab, createParent, menuContext, actions),
        };
      }
    } else if (target.kind === 'background') {
      content = createParent
        ? { label: 'Folder actions', entries: createEntries(createParent, actions) }
        : null;
    } else if (nodes.length > 0) {
      content = {
        label: nodes.length > 1 ? 'Actions for selection' : `Actions for ${displayTitle(nodes[0]!)}`,
        entries: nodeEntries(nodes, menuContext, actions),
      };
    }
    return content && content.entries.length > 0 ? content : null;
  }, [contextMenu, data, openTabs, createParent, menuContext, actions]);

  // The thing the menu is about is gone (another window deleted it): the menu goes with it.
  useEffect(() => {
    if (contextMenu && !contextContent) setContextMenu(null);
  }, [contextMenu, contextContent]);

  const openContextMenu = (target: ContextTarget, clientX: number, clientY: number) => {
    let guids: readonly string[] = [];
    if (target.kind === 'node') {
      const { current: selected, order: shown } = live.current;
      if (selected.selected.has(target.guid)) {
        guids = selectedInOrder(selected, shown);
      } else {
        guids = [target.guid];
        setSelection(selectOnly(target.guid));
      }
    }
    const origin = rootRef.current?.getBoundingClientRect();
    setContextMenu({
      target,
      guids,
      x: clientX - (origin?.left ?? 0),
      y: clientY - (origin?.top ?? 0),
    });
  };

  /** The page's menu never shows here. A text field keeps the native one; an element with actions
   * gets the Bento menu at the pointer; anything else gets nothing. */
  const onContextMenu = (event: ReactMouseEvent<HTMLElement>) => {
    const route = routeContextMenu(event.target instanceof Element ? event.target : null);
    if (route.route === 'native') return;
    event.preventDefault();
    if (route.route === 'menu' && !dragActive) {
      openContextMenu(route.target, event.clientX, event.clientY);
    }
  };

  /** The Menu key and Shift+F10 open the menu of the focused element, below it: in the content,
   * the node the keyboard is on. */
  const onKeyDownCapture = (event: ReactKeyboardEvent<HTMLElement>) => {
    const focused = event.target instanceof Element ? event.target : null;
    const route = routeContextKey(event.nativeEvent, focused);
    if (!focused || !route || route.route === 'native') return;
    event.preventDefault();
    if (route.route !== 'menu' || dragActive) return;
    let { target } = route;
    let anchor: Element = focused;
    const { cursor } = live.current.current;
    if (target.kind === 'background' && cursor) {
      target = { kind: 'node', guid: cursor };
      anchor = document.getElementById(nodeElementId(cursor)) ?? focused;
    }
    const box = anchor.getBoundingClientRect();
    openContextMenu(target, box.left, box.bottom);
  };

  // ---- Render -----------------------------------------------------------------------------

  const canCreate = createParent !== null;
  const summary = searching
    ? plural(items.length, 'result')
    : plural(items.filter((item) => item.node.type !== 'separator').length, 'item');
  const draggingGuids = useMemo(
    () => new Set(dragActive?.kind === 'nodes' ? dragActive.guids : []),
    [dragActive],
  );
  // The selection bar keeps the nodes it showed while it plays its exit.
  const barOpen = selectedNodes.length > 1;
  const bar = usePresence<HTMLDivElement>(barOpen, 'bento-bookmarks-bar-out');
  const barNodes = useRef(selectedNodes);
  if (barOpen) barNodes.current = selectedNodes;

  return (
    <div
      ref={rootRef}
      className="bento-bookmarks"
      data-inspector={inspectorOpen ? 'open' : 'closed'}
      onContextMenu={onContextMenu}
      onKeyDownCapture={onKeyDownCapture}
    >
      <Header
        crumbs={breadcrumb(data, location)}
        summary={summary}
        tag={tag}
        onClearTag={clearTag}
        query={query}
        searchRef={searchRef}
        layout={layout}
        sort={sort}
        newEntries={createEntries(createParent, actions)}
        canCreate={canCreate}
        inspectorOpen={inspectorOpen}
        onBack={onClose}
        onNavigate={navigate}
        onQuery={setQuery}
        onSearchDown={() => {
          if (items[0]) setSelection(selectOnly(items[0].node.guid));
          focusLater(CONTENT_SELECTOR);
        }}
        onLayout={(mode) => send({ type: 'bookmarks/setViewMode', mode })}
        onSort={setSort}
        onToggleInspector={() => setInspectorOpen((open) => !open)}
      />
      <div
        className="bento-bookmarks__frame"
        data-drawer={drawer.mounted ? 'open' : 'closed'}
      >
        <FolderTree
          roots={roots}
          rows={rows}
          tags={mirror.tags}
          location={location}
          treeRef={treeRef}
          footer={{
            canSort: folderGuid !== null,
            tabsOpen: drawerOpen,
            onSort: () => folderGuid && actions.sortFolder(folderGuid),
            onToggleTabs: () => setDrawerOpen((open) => !open),
            onOpenLibrary,
          }}
          onNavigate={navigate}
          onToggle={toggleFolder}
        />
        <main className="bento-bookmarks__main">
          <Content
            mirror={mirror}
            items={items}
            layout={layout}
            query={query}
            tag={tag}
            previews={previews}
            selection={current}
            renaming={renaming}
            dragging={draggingGuids}
            tabIcons={tabIcons}
            contentRef={contentRef}
            canCreate={canCreate}
            tabsOpen={drawerOpen}
            onPress={onPress}
            onClick={onClickNode}
            onActivate={onActivateNode}
            onRenamed={onRenamed}
            onRenameCancel={onRenameCancel}
            onKeyDown={onContentKeyDown}
            onNewBookmark={() => createParent && actions.create('bookmark', createParent)}
            onShowTabs={() => setDrawerOpen(true)}
            onClearSearch={() => setQuery('')}
            onSearchAll={clearTag}
          />
          {bar.mounted ? (
            <SelectionBar
              barRef={bar.ref}
              nodes={barNodes.current}
              exiting={bar.exiting}
              moveEntries={moveEntries(barNodes.current, menuContext, actions)}
              onOpen={(guids) => actions.open(guids, 'panel')}
              onTag={actions.editTags}
              onDelete={actions.remove}
              onClear={() => setSelection(selectGuids([]))}
            />
          ) : null}
        </main>
        <Inspector
          mirror={mirror}
          roots={roots}
          location={location}
          nodes={selectedNodes}
          creatingIn={creatingIn}
          tabIcons={tabIcons}
          inspectorRef={inspectorRef}
          open={inspectorOpen}
          handlers={actions}
        />
        {drawer.mounted ? (
          <TabsDrawer
            ref={drawer.ref}
            tabs={openTabs}
            exiting={drawer.exiting}
            draggingTabId={dragActive?.kind === 'tab' ? dragActive.id : null}
            canSave={canCreate}
            onClose={() => setDrawerOpen(false)}
            onSaveAll={() =>
              createParent !== null &&
              actions.saveTabs(
                createParent,
                null,
                openTabs.map((tab) => tab.id),
              )
            }
            onSaveTab={(tab) => createParent && actions.saveTab(tab, createParent)}
            onPointerDown={beginDrag}
          />
        ) : null}
      </div>
      <div ref={drag.lineRef} className="bento-bookmarks__drop-line" hidden aria-hidden="true" />
      <UndoToasts
        toasts={toasts}
        onRemove={(id) => setToasts((open) => open.filter((toast) => toast.id !== id))}
      />
      <ContextMenu
        request={
          contextMenu && contextContent
            ? { x: contextMenu.x, y: contextMenu.y, ...contextContent }
            : null
        }
        onClose={() => setContextMenu(null)}
      />
    </div>
  );
}

export default function BookmarksView(props: BookmarksViewProps) {
  const { snapshot } = props.mirror;
  if (!snapshot) return <div className="bento-bookmarks" aria-busy="true" />;
  if (snapshot.status === 'loadFailed') {
    return (
      <FailedView
        snapshot={snapshot}
        onRetry={() => props.send({ type: 'bookmarks/requestSnapshot' })}
        onClose={props.onClose}
      />
    );
  }
  return <ReadyView {...props} snapshot={snapshot} />;
}
