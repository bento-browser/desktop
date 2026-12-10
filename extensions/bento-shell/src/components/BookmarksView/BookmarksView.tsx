// Layer-2 component: BookmarksView.
//
// The Bookmarks manager as a full-window view on Firefox's own bookmarks (Places): a header, the
// folder tree and tag list on the left, the shown folder as a grid or list of tiles, an inspector
// on the right and an optional drawer of the workspace's open tabs. It is presentational: it takes
// the shell's mirror of the bookmark tree and the open tabs, and every change is a `bookmarks/*`
// action handed to `send`; the entry (bookmarks/main.tsx) binds those to tools, and stories bind
// them to a fake. Persistent state lives in Firefox and bento-tools; what is local here is
// transient: where the view is, the selection, the search text, one rename (of a node or a tag),
// the new bookmark form, the drawer, the folder picker, one question and the toasts. The sort is
// Firefox's (`snapshot.sort`, one for every folder) and the list's columns are bento-tools'
// (`snapshot.listColumns`).
//
// Cmd+Z and Shift+Cmd+Z step Firefox's shared bookmark undo stack (the Library's Undo and Redo),
// and Cmd+X, Cmd+C and Cmd+V cut, copy and paste through the system clipboard in Firefox's own
// formats, so the Library and other apps read them; in a text field every one of them stays the
// field's, and so does a key that does nothing here or meets selected text on the page
// (shortcuts.ts). Paste goes where the Library puts it (paste.ts); from a folder row of the tree it
// opens that folder first. The "..." menu has the
// Library's Import and Backup entries; each file action answers with a toast (fileNotice.ts), and
// a restore asks first. An action that fails, is refused or does less than asked says so in a
// toast too (actionNotice.ts): tools answers it to this window. Whatever an undo or redo
// takes away (the folder shown, a node being renamed, a tag) the view lets go of: the location
// falls back and stays there, and the selection keeps only what is still shown.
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

import { BOOKMARK_LIMITS, type BookmarkVisit, type BookmarksBackup } from '@shared/protocol';

import { canPasteInto, newPlacesGuid } from '../../state/bookmarks';
import { ConfirmBar, type ConfirmRequest } from './ConfirmBar';
import { ContextMenu } from './ContextMenu';
import {
  routeContextKey,
  routeContextMenu,
  type ContextTarget,
} from './contextMenuModel';
import { Content } from './Content';
import { dropMoves, indexForSlot, isMoveNoop } from './drop';
import { FailedView } from './FailedView';
import { actionNotice } from './actionNotice';
import { fileNotice } from './fileNotice';
import { settleFollowups, type Followup } from './followups';
import {
  CONTENT_SELECTOR,
  CREATE_NAME_SELECTOR,
  TAGS_INPUT_SELECTOR,
  nodeElementId,
  nodeSelector,
} from './focus';
import { playFlip, type FlipRecord } from './flip';
import { FolderPicker, type FolderPickerRequest } from './FolderPicker';
import { FolderTree } from './FolderTree';
import { focusReturnTarget, focusWhenReady } from './focusWhenReady';
import { Header } from './Header';
import { Inspector } from './Inspector';
import { listColumns, toggleColumn, type ColumnId } from './listColumns';
import {
  backgroundEntries,
  columnEntries,
  createEntries,
  nodeEntries,
  tabEntries,
  tagEntries,
  type MenuContext,
  type MenuEntry,
} from './menuEntries';
import {
  ancestorsOf,
  bookmarksWithTag,
  breadcrumb,
  canOpen,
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
import { openManyDecision, openManyQuestion, type OpenSource } from './openMany';
import { contentPasteTarget, treePasteTarget, type PasteTarget } from './paste';
import { SelectionBar } from './SelectionBar';
import { clipboardScope, clipboardShortcut, undoShortcut } from './shortcuts';
import { nextHeaderSort } from './sortModel';
import { TabsDrawer } from './TabsDrawer';
import { Toasts, type Toast } from './Toasts';
import { useBookmarkActions, type ActionUi } from './useBookmarkActions';
import { useNodeDrag, type DragSource, type DropTarget } from './useNodeDrag';
import { usePresence } from './usePresence';
import { useVisibleFavicons } from './useVisibleFavicons';
import type {
  BookmarksAction,
  BookmarksMirror,
  Location,
  OpenTab,
  OpenWhere,
} from './types';
import './BookmarksView.css';

export interface BookmarksViewProps {
  /** The shell's mirror of Firefox's bookmark tree. Its snapshot is null until tools has sent one. */
  mirror: BookmarksMirror;
  openTabs: readonly OpenTab[];
  send: (action: BookmarksAction) => void;
  /** Leaves the view. */
  onClose: () => void;
  /** Changes on every show: the view starts fresh and, unless `focusSearchOnOpen` is false, puts
   * the focus in the search field. */
  openToken?: number;
  /** Whether a show may take the focus. Chrome says no when something above the view has it (a
   * prompt, another overlay); default true. Read when `openToken` changes. */
  focusSearchOnOpen?: boolean;
  /** Changes whenever the view is hidden: an unfinished edit and the search are dropped. */
  hideToken?: number;
  /** Starting state, for stories. */
  initialLocation?: Location;
  initialQuery?: string;
  initialSelection?: readonly string[];
  initialDrawerOpen?: boolean;
  initialInspectorOpen?: boolean;
  initialRenaming?: string;
  initialCreatingIn?: string;
  initialRenamingTag?: string;
}

/** The open right-click menu: what it is about and where it opened (from the view's top left). */
interface ContextState {
  target: ContextTarget;
  /** The nodes a menu of the content is about: the selection, or the one pressed. */
  guids: readonly string[];
  x: number;
  y: number;
}

/** Toasts on screen at once; an older one goes when a newer arrives past this. */
const MAX_TOASTS = 3;
const NO_VISITS: ReadonlyMap<string, BookmarkVisit> = new Map();

/** Whether an element has been lifted out of the layout (the narrow window's overlays). */
const overlays = (element: Element | null): boolean =>
  !!element && getComputedStyle(element).position === 'absolute';

function ReadyView({
  mirror,
  openTabs,
  send,
  onClose,
  openToken = 0,
  focusSearchOnOpen = true,
  hideToken = 0,
  initialLocation,
  initialQuery = '',
  initialSelection,
  initialDrawerOpen = false,
  initialInspectorOpen = false,
  initialRenaming,
  initialCreatingIn,
  initialRenamingTag,
  snapshot,
}: BookmarksViewProps & { snapshot: NonNullable<BookmarksMirror['snapshot']> }) {
  const { roots, viewMode: layout, sort, listColumns: shownColumns, clipboard } = snapshot;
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
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set([roots.toolbar]));
  const [renaming, setRenaming] = useState<string | null>(initialRenaming ?? null);
  const [creatingIn, setCreatingIn] = useState<string | null>(initialCreatingIn ?? null);
  const [drawerOpen, setDrawerOpen] = useState(initialDrawerOpen);
  const [inspectorOpen, setInspectorOpen] = useState(initialInspectorOpen);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [contextMenu, setContextMenu] = useState<ContextState | null>(null);
  const [renamingTag, setRenamingTag] = useState<string | null>(initialRenamingTag ?? null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [picker, setPicker] = useState<FolderPickerRequest | null>(null);
  /** Firefox's automatic backups, listed as the "..." menu opens. */
  const [backups, setBackups] = useState<readonly BookmarksBackup[] | null>(null);
  const nextToastId = useRef(0);
  /** Numbers the questions and the folder picker's openings. */
  const nextRequestId = useRef(0);
  /** Where the last right-click menu opened: Move to… opens the folder picker there. */
  const contextPoint = useRef({ x: 0, y: 0 });
  /** A multiple open waiting for tools' count (openMany.ts). */
  const pendingOpen = useRef<{
    requestId: string;
    source: OpenSource;
    where: OpenWhere;
    from: string;
    /** The view cut a selection to the cap before counting. */
    capped: boolean;
    returnFocus: () => HTMLElement | null;
  } | null>(null);
  /** File actions sent from here and not answered yet: only their results are this view's. */
  const pendingFiles = useRef(new Set<string>());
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

  // Only a sort by visits reads them, so a visit does not re-sort any other list.
  const sortVisits = sort.key === 'visitDate' || sort.key === 'visitCount' ? mirror.visits : NO_VISITS;
  const items = useMemo(
    () =>
      searching
        ? searchItems(data, roots, deferredQuery, tag)
        : contentItems(data, location, sort, sortVisits),
    [searching, data, roots, deferredQuery, tag, location, sort, sortVisits],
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
  const reorderable = createParent !== null && sort.key === 'manual';
  const columns = useMemo(() => listColumns(shownColumns, searching), [shownColumns, searching]);
  const cutGuids = useMemo(() => new Set(clipboard.cut), [clipboard.cut]);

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
    undo: snapshot.undo,
    snapshot,
    confirm,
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
    undo: snapshot.undo,
    snapshot,
    confirm,
  };

  const followupsRef = useRef<Followup[]>([]);
  const flipRef = useRef<FlipRecord | null>(null);
  const follow = useCallback((ready: Followup['ready'], run: Followup['run']) => {
    followupsRef.current.push({ ready, run });
  }, []);

  useEffect(() => {
    followupsRef.current = settleFollowups(followupsRef.current, data);
  }, [data]);

  // What the mirror no longer has (an undo, another window) is let go of. A place that is gone
  // stays fallen back, so a redo does not jump the view back into it; a follow-up that moved the
  // view on meanwhile (a renamed tag, above) wins.
  useEffect(() => {
    if (location !== rawLocation) {
      setRawLocation((raw) => (raw === rawLocation ? location : raw));
    }
    if (renaming !== null && !data.nodes.has(renaming)) setRenaming(null);
    if (creatingIn !== null && data.nodes.get(creatingIn)?.type !== 'folder') setCreatingIn(null);
  }, [data, location, rawLocation, renaming, creatingIn]);

  useEffect(() => {
    const lower = renamingTag?.toLowerCase();
    if (lower && !mirror.tags.some((entry) => entry.name.toLowerCase() === lower)) {
      setRenamingTag(null);
    }
  }, [mirror.tags, renamingTag]);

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

  /** Where the focus goes back when a question or the folder picker closes and leaves it on the
   * body, decided while the element that asked still has it (focusReturnTarget). */
  const focusReturner = useCallback((): (() => HTMLElement | null) => {
    const active = document.activeElement;
    const origin = active instanceof HTMLElement && active !== document.body ? active : null;
    const fromTree = origin !== null && !!treeRef.current?.contains(origin);
    return () =>
      focusReturnTarget(
        origin,
        fromTree,
        treeRef.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ?? null,
        contentRef.current,
      );
  }, []);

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
      openMany: (source, where, from, capped = false) => {
        const requestId = newPlacesGuid();
        pendingOpen.current = {
          requestId,
          source,
          where,
          from,
          capped,
          returnFocus: focusReturner(),
        };
        send(
          'parentGuid' in source
            ? { type: 'bookmarks/prepareOpen', requestId, parentGuid: source.parentGuid }
            : { type: 'bookmarks/prepareOpen', requestId, guids: [...source.guids] },
        );
      },
      confirm: (request) => {
        nextRequestId.current += 1;
        setConfirm({ ...request, id: nextRequestId.current, returnFocus: focusReturner() });
      },
      renameTag: (name) => setRenamingTag(name),
      tagRenamed: (from, to) => {
        const lower = from.toLowerCase();
        setRawLocation((raw) =>
          raw.kind === 'tag' && raw.name.toLowerCase() === lower ? { kind: 'tag', name: to } : raw,
        );
      },
      fileSent: (requestId) => pendingFiles.current.add(requestId),
      chooseFolder: (guids, anchor) => {
        const origin = rootRef.current?.getBoundingClientRect();
        const left = origin?.left ?? 0;
        const top = origin?.top ?? 0;
        const box = anchor?.getBoundingClientRect();
        const point = contextPoint.current;
        nextRequestId.current += 1;
        setPicker({
          id: nextRequestId.current,
          returnFocus: focusReturner(),
          guids: [...guids],
          rect: box
            ? { left: box.left - left, top: box.top - top, width: box.width, height: box.height }
            : { left: point.x, top: point.y, width: 0, height: 0 },
        });
      },
    }),
    [focusLater, focusReturner, send],
  );

  const actions = useBookmarkActions({ mirrorRef, send, onClose, follow, ui });
  const actionsRef = useRef(actions);
  actionsRef.current = actions;

  // Tools' count for a multiple open: open now, or ask first past Firefox's warning count.
  useEffect(() => {
    const prepared = mirror.openPrepared;
    const pending = pendingOpen.current;
    if (!prepared || !pending || prepared.requestId !== pending.requestId) return;
    pendingOpen.current = null;
    const decision = openManyDecision(prepared);
    if (decision === 'open') actionsRef.current.openNow(pending.source, pending.where);
    else if (decision === 'confirm') {
      nextRequestId.current += 1;
      setConfirm({
        id: nextRequestId.current,
        ...openManyQuestion(
          prepared.count,
          pending.where,
          pending.from,
          prepared.capped || pending.capped,
        ),
        onConfirm: () => actionsRef.current.openNow(pending.source, pending.where, true),
        returnFocus: pending.returnFocus,
        dropOnNavigate: true,
      });
    }
  }, [mirror.openPrepared]);

  // The answer to a file action sent from here: the backups fill the Restore submenu, anything
  // else is said in a toast.
  useEffect(() => {
    const result = mirror.fileResult;
    if (!result || !pendingFiles.current.delete(result.requestId)) return;
    if (result.operation === 'listBackups') {
      if (result.outcome === 'done') setBackups(result.backups ?? []);
      return;
    }
    if (result.outcome === 'picked' && result.file) {
      actionsRef.current.restoreFile(result.file);
      return;
    }
    const notice = fileNotice(result);
    if (notice) ui.toast(notice);
  }, [mirror.fileResult, ui]);

  // What tools says about an action this window sent: why it failed, or what it did not do.
  useEffect(() => {
    if (mirror.notice) ui.toast({ ...actionNotice(mirror.notice), wrap: true });
  }, [mirror.notice, ui]);

  const refreshClipboard = useCallback(() => send({ type: 'bookmarks/clipboard/refresh' }), [send]);

  // Another app may have changed the clipboard while the window was in the background.
  useEffect(() => {
    window.addEventListener('focus', refreshClipboard);
    return () => window.removeEventListener('focus', refreshClipboard);
  }, [refreshClipboard]);

  /** A paste target, if the clipboard can go there now. */
  const pasteable = useCallback((target: PasteTarget | null): PasteTarget | null => {
    if (!target) return null;
    return canPasteInto(mirrorRef.current, live.current.snapshot, target.parentGuid) ? target : null;
  }, []);

  /** Where Paste goes from the content: before the last selected item, or at the end. */
  const contentPaste = useCallback(
    (guids: readonly string[]): PasteTarget | null => {
      const { location: here, query: text } = live.current;
      const open = here.kind === 'folder' && text.trim() === '' ? here.guid : null;
      const last = guids.length > 0 ? mirrorRef.current.nodes.get(guids[guids.length - 1]!) : undefined;
      return pasteable(contentPasteTarget(open, last, live.current.snapshot.sort.key !== 'manual'));
    },
    [pasteable],
  );

  /** An open of many bookmarks that waits for its count, or asks about what was shown, goes when
   * the view moves elsewhere. */
  const dropShownQuestion = useCallback(() => {
    pendingOpen.current = null;
    setConfirm((open) => (open?.dropOnNavigate ? null : open));
  }, []);

  const navigate = useCallback(
    (next: Location, select: readonly string[] = []) => {
      setRawLocation(next);
      setQuery('');
      setRenaming(null);
      setCreatingIn(null);
      setSelection(selectGuids(select));
      dropShownQuestion();
    },
    [dropShownQuestion],
  );

  /** The tag filter goes off: back to the last folder, the search kept. */
  const clearTag = useCallback(() => {
    setRawLocation(lastFolder.current);
    setRenaming(null);
    setSelection(selectGuids([]));
    dropShownQuestion();
  }, [dropShownQuestion]);

  const goUp = useCallback(() => {
    const { location: here } = live.current;
    if (here.kind !== 'folder') return;
    const parentGuid = mirrorRef.current.nodes.get(here.guid)?.parentGuid;
    if (parentGuid && parentGuid !== roots.root) {
      navigate({ kind: 'folder', guid: parentGuid }, [here.guid]);
    }
  }, [navigate, roots.root]);

  /** Enter and a double-click: a folder opens in the view, bookmarks open in the window. A
   * bookmark Bento does not open (a bookmarklet) is selected instead, for the inspector. */
  const activate = useCallback(
    (guids: readonly string[], where: 'panel' | 'tab') => {
      const only = guids.length === 1 ? mirrorRef.current.nodes.get(guids[0]!) : undefined;
      if (only?.type === 'folder') navigate({ kind: 'folder', guid: only.guid });
      else if (only && !canOpen(only)) setSelection(selectOnly(only.guid));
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

  // The hide resets the view, so a reopen paints the reset state on its first frame (chrome shows
  // the view at once, with no fade to cover a late reset). The show repeats the resets for a show
  // while the view is already open (the command palette's Open Bookmarks over it): an open inline
  // editor is dropped there before the search field takes the focus, whose blur would commit it.
  useEffect(() => {
    if (openToken === 0) return;
    cancelDrag();
    followupsRef.current = [];
    setQuery('');
    setRenaming(null);
    setCreatingIn(null);
    setContextMenu(null);
    setRenamingTag(null);
    setConfirm(null);
    setPicker(null);
    pendingOpen.current = null;
    refreshClipboard();
    if (live.current.focusSearchOnOpen) searchRef.current?.focus();
  }, [openToken, cancelDrag, refreshClipboard]);

  useEffect(() => {
    if (hideToken === 0) return;
    cancelDrag();
    followupsRef.current = [];
    setQuery('');
    setRenaming(null);
    setCreatingIn(null);
    setContextMenu(null);
    setRenamingTag(null);
    setConfirm(null);
    setPicker(null);
    pendingOpen.current = null;
    setToasts([]);
  }, [hideToken, cancelDrag]);

  /** Cmd+X, Cmd+C or Cmd+V on a folder row of the tree (that folder, pasting inside it) or in the
   * content (its selection). Buttons, menus and the inspector keep the keys. True only when an
   * action was sent: a key that does nothing here keeps its own meaning. */
  const clipboardKey = useCallback(
    (edit: 'cut' | 'copy' | 'paste', target: Element): boolean => {
      const treeGuid = target.closest<HTMLElement>('[data-bm-tree-guid]')?.dataset.bmTreeGuid;
      const scope = clipboardScope(
        {
          treeRow: treeGuid !== undefined,
          inContent: !!contentRef.current?.contains(target),
          onPage: target === document.body || target === rootRef.current,
          textSelected: document.getSelection()?.isCollapsed === false,
        },
        edit,
      );
      if (scope === null) return false;
      const guids =
        scope === 'tree' && treeGuid
          ? [treeGuid]
          : selectedInOrder(live.current.current, live.current.order);
      if (edit === 'paste') {
        if (scope === 'tree' && treeGuid) {
          const { location: here, query: text } = live.current;
          const shown = here.kind === 'folder' && text.trim() === '' ? here.guid : null;
          const { target: into, open } = treePasteTarget(treeGuid, shown);
          if (!pasteable(into)) return false;
          if (open) navigate({ kind: 'folder', guid: treeGuid });
          actions.paste(into);
          return true;
        }
        const at = contentPaste(guids);
        if (at) actions.paste(at);
        return at !== null;
      }
      if (
        guids.length === 0 ||
        guids.length > BOOKMARK_LIMITS.guids ||
        guids.some((guid) => isRootGuid(roots, guid))
      ) {
        return false;
      }
      actions[edit](guids);
      return true;
    },
    [actions, contentPaste, navigate, pasteable, roots],
  );

  // Esc: an inline edit, the new bookmark form, a search with text, a panel that covers the
  // content (narrow window), then the view. A menu, a field's own Esc, the folder picker, a
  // question and an open drag take theirs before it gets here. Cmd+F goes to the search field;
  // Cmd+Z and Shift+Cmd+Z step the undo stack outside text fields.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'f' && (event.metaKey || event.ctrlKey) && !event.altKey) {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
        return;
      }
      const step = event.defaultPrevented
        ? null
        : undoShortcut(event, event.target instanceof Element ? event.target : null);
      if (step) {
        event.preventDefault();
        const { undo } = live.current;
        if (step === 'undo' && undo.canUndo) send({ type: 'bookmarks/undo' });
        if (step === 'redo' && undo.canRedo) send({ type: 'bookmarks/redo' });
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      const edit = event.defaultPrevented ? null : clipboardShortcut(event, target);
      if (edit && target && clipboardKey(edit, target)) {
        event.preventDefault();
        return;
      }
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const state = live.current;
      // A question whose buttons do not have the focus (it may not have got it) goes first.
      if (state.confirm !== null) setConfirm(null);
      else if (state.renaming !== null) setRenaming(null);
      else if (state.creatingIn !== null) setCreatingIn(null);
      else if (state.query !== '') setQuery('');
      else if (state.inspectorOpen && overlays(inspectorRef.current)) setInspectorOpen(false);
      else if (overlays(drawer.ref.current)) setDrawerOpen(false);
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawer.ref, onClose, send, clipboardKey]);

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

  const onAuxActivate = useCallback(
    (guid: string) => actions.openInBackground(guid),
    [actions],
  );

  const onToggleColumn = useCallback(
    (id: ColumnId) =>
      send({ type: 'bookmarks/setListColumns', columns: toggleColumn(shownColumns, id) }),
    [shownColumns, send],
  );

  const onTagRenamed = useCallback(
    (from: string, text: string) => {
      setRenamingTag(null);
      actions.commitTagRename(from, text);
    },
    [actions],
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
        if (mod) break;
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
      paste: null,
    }),
    [data, roots, tag, snapshot.showMobileRoot],
  );

  const contextContent = useMemo((): { label: string; entries: MenuEntry[] } | null => {
    if (!contextMenu) return null;
    const { target, guids } = contextMenu;
    const nodes = (target.kind === 'node' ? guids : target.kind === 'tree' ? [target.guid] : []).flatMap(
      (guid) => data.nodes.get(guid) ?? [],
    );
    let content: { label: string; entries: MenuEntry[] } | null = null;
    // A folder of the tree takes the paste inside it; the content puts it where the Library does.
    const paste =
      target.kind === 'tree'
        ? pasteable({ parentGuid: target.guid, index: null })
        : target.kind === 'background'
          ? pasteable(createParent ? { parentGuid: createParent, index: null } : null)
          : contentPaste(guids);
    const ctx = { ...menuContext, paste };
    if (target.kind === 'tab') {
      const tab = openTabs.find((entry) => entry.id === target.id);
      if (tab) {
        content = {
          label: `Save ${tab.title || tab.url}`,
          entries: tabEntries(tab, createParent, ctx, actions),
        };
      }
    } else if (target.kind === 'tag') {
      const lower = target.name.toLowerCase();
      if (mirror.tags.some((entry) => entry.name.toLowerCase() === lower)) {
        content = {
          label: `Actions for tag ${target.name}`,
          entries: tagEntries(
            target.name,
            bookmarksWithTag(data, target.name).map((node) => node.guid),
            actions,
          ),
        };
      }
    } else if (target.kind === 'columns') {
      content = { label: 'Show columns', entries: columnEntries(shownColumns, onToggleColumn) };
    } else if (target.kind === 'background') {
      content = createParent
        ? { label: 'Folder actions', entries: backgroundEntries(createParent, ctx, actions) }
        : null;
    } else if (nodes.length > 0) {
      content = {
        label: nodes.length > 1 ? 'Actions for selection' : `Actions for ${displayTitle(nodes[0]!)}`,
        entries: nodeEntries(nodes, ctx, actions),
      };
    }
    return content && content.entries.length > 0 ? content : null;
  }, [
    contextMenu,
    data,
    mirror.tags,
    openTabs,
    createParent,
    menuContext,
    actions,
    shownColumns,
    onToggleColumn,
    pasteable,
    contentPaste,
    // Paste follows the clipboard while the menu is open.
    clipboard,
  ]);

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
    const x = clientX - (origin?.left ?? 0);
    const y = clientY - (origin?.top ?? 0);
    contextPoint.current = { x, y };
    refreshClipboard();
    setContextMenu({ target, guids, x, y });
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
        onSort={(next) => send({ type: 'bookmarks/setSort', sort: next })}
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
            undo: snapshot.undo,
            backups,
            onUndo: () => send({ type: 'bookmarks/undo' }),
            onRedo: () => send({ type: 'bookmarks/redo' }),
            onSort: () => folderGuid && actions.sortFolder(folderGuid),
            onToggleTabs: () => setDrawerOpen((open) => !open),
            onBackup: () => actions.file('backup'),
            onRestore: actions.restore,
            onImportHtml: () => actions.file('importHtml'),
            onExportHtml: () => actions.file('exportHtml'),
            onImportBrowser: () => {
              // Firefox opens its wizard in a tab of this window, under the view.
              send({ type: 'bookmarks/importFromBrowser' });
              onClose();
            },
          }}
          onFooterOpen={() => actions.file('listBackups')}
          cut={cutGuids}
          renamingTag={renamingTag}
          onNavigate={navigate}
          onToggle={toggleFolder}
          onRenameTag={setRenamingTag}
          onTagRenamed={onTagRenamed}
          onTagRenameCancel={() => setRenamingTag(null)}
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
            cut={cutGuids}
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
            columns={columns}
            shownColumns={shownColumns}
            sort={sort}
            onSortColumn={(key) =>
              send({
                type: 'bookmarks/setSort',
                sort: nextHeaderSort(sort, key, location.kind === 'folder'),
              })
            }
            onToggleColumn={onToggleColumn}
            onAuxActivate={onAuxActivate}
          />
          {bar.mounted ? (
            <SelectionBar
              barRef={bar.ref}
              nodes={barNodes.current}
              exiting={bar.exiting}
              onMove={actions.chooseFolder}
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
      <Toasts
        toasts={toasts}
        onRemove={(id) => setToasts((open) => open.filter((toast) => toast.id !== id))}
      />
      <ConfirmBar request={confirm} onClose={() => setConfirm(null)} />
      <FolderPicker
        request={picker}
        mirror={mirror}
        roots={roots}
        onMove={actions.moveTo}
        onCreateFolder={actions.createFolder}
        onClose={() => setPicker(null)}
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
