// What each menu of the Bookmarks view offers, as data. The right-click menu of a bookmark, a
// folder, a separator, a selection, a tag, the background, the folder tree and an open tab, the
// header's Sort and New menus, the list's column menu and the footer's "..." build their items
// here, so an action means the same thing wherever it is offered. `EntryList.tsx` draws a list
// with the public Mux `Menu` parts. Pure: nothing here touches the DOM or React.

import {
  BOOKMARK_LIMITS,
  type BookmarksBackup,
  type BookmarksSort,
  type BookmarksUndoState,
  type PlacesNode,
} from '@shared/protocol';

import { OPTIONAL_COLUMNS, type ColumnId } from './listColumns';
import {
  canOpen,
  formatDate,
  isPlaceQuery,
  isRootGuid,
  openBlockedReason,
  plural,
  type FolderChoice,
} from './model';
import type { PasteTarget } from './paste';
import { SORT_KEYS, SORT_LABELS, pickSortDirection, pickSortKey } from './sortModel';
import type { OpenTab, OpenWhere, Roots } from './types';

export type MenuEntry =
  | {
      type: 'action';
      id: string;
      label: string;
      /** Missing on a disabled entry. */
      onAction?: () => void;
      disabled?: boolean;
      /** A tick after the label: the current choice. */
      checked?: boolean;
      /** How far a folder is indented in an outline of folders. */
      depth?: number;
      /** A second, muted line: why the entry is disabled. */
      hint?: string;
    }
  | { type: 'separator'; id: string }
  | { type: 'submenu'; id: string; label: string; entries: readonly MenuEntry[] };

export type CreateKind = 'bookmark' | 'folder' | 'separator';

/** What the entries call. The view and the inspector use the same ones. */
export interface MenuHandlers {
  /** Opens the bookmarks that open; several are counted first and may ask (Firefox's warning),
   * naming `from` (a tag; the selection by default). */
  open: (guids: readonly string[], where: OpenWhere, from?: string) => void;
  /** Opens the bookmarks of a folder, counted first like `open`. */
  openAll: (parentGuid: string, where: 'panel' | 'tab') => void;
  copyUrl: (url: string) => void;
  /** Selects the bookmarks and puts the focus in the inspector's tag field. */
  editTags: (guids: readonly string[]) => void;
  rename: (guid: string) => void;
  /** Opens the folder picker for these nodes, against `anchor` (a Move… button) or where the
   * right-click menu was. */
  chooseFolder: (guids: readonly string[], anchor?: Element) => void;
  moveTo: (guids: readonly string[], parentGuid: string) => void;
  remove: (guids: readonly string[]) => void;
  create: (kind: CreateKind, parentGuid: string) => void;
  sortFolder: (guid: string) => void;
  removeTag: (guids: readonly string[], tag: string) => void;
  /** Starts renaming a tag in the tag list. */
  renameTag: (name: string) => void;
  saveTab: (tab: OpenTab, parentGuid: string) => void;
  /** Puts the nodes on the system clipboard as the Library does; a cut moves them on paste. */
  cut: (guids: readonly string[]) => void;
  copy: (guids: readonly string[]) => void;
  paste: (target: PasteTarget) => void;
}

export interface MenuContext {
  roots: Roots;
  /** The folders a move of these nodes may target (see `folderChoices`). */
  choices: (moving: readonly PlacesNode[]) => FolderChoice[];
  /** The tag whose virtual folder is shown, if any. */
  tag: string | null;
  /** Where this menu's Paste goes; null disables it (nothing to paste, or no place for it). */
  paste: PasteTarget | null;
}

const separator = (id: string): MenuEntry => ({ type: 'separator', id });

type ActionEntry = Extract<MenuEntry, { type: 'action' }>;

const action = (
  id: string,
  label: string,
  onAction: (() => void) | undefined,
  disabled = false,
): ActionEntry => ({ type: 'action', id, label, ...(disabled ? { disabled } : { onAction }) });

/** "Move to…": opens the folder picker. */
const moveTo = (nodes: readonly PlacesNode[], h: MenuHandlers): MenuEntry =>
  action('move', 'Move to…', () => h.chooseFolder(nodes.map((node) => node.guid)));

/** Paste, at the menu's target. */
function pasteEntry(ctx: MenuContext, h: MenuHandlers): MenuEntry {
  const { paste } = ctx;
  return action('paste', 'Paste', paste ? () => h.paste(paste) : undefined, !paste);
}

/** Cut, Copy and Paste, the Library's group. A root cannot go on the clipboard, and one clipboard
 * write takes at most `BOOKMARK_LIMITS.guids` nodes (a second would replace the first). */
function clipboardEntries(
  nodes: readonly PlacesNode[],
  ctx: MenuContext,
  h: MenuHandlers,
): MenuEntry[] {
  const guids = nodes.map((node) => node.guid);
  const blocked =
    guids.length > BOOKMARK_LIMITS.guids || guids.some((guid) => isRootGuid(ctx.roots, guid));
  return [
    separator('clipboard'),
    action('cut', 'Cut', () => h.cut(guids), blocked),
    action('copy', 'Copy', () => h.copy(guids), blocked),
    pasteEntry(ctx, h),
  ];
}

const OPEN_LABELS: Record<OpenWhere, string> = {
  panel: 'Open in panel',
  tab: 'Open in tab',
  window: 'Open in new window',
  privateWindow: 'Open in new private window',
};

/** The four ways to open one bookmark; disabled, with the reason, for one Bento does not open. */
function openEntries(node: PlacesNode, h: MenuHandlers): MenuEntry[] {
  const reason = openBlockedReason(node);
  return (Object.keys(OPEN_LABELS) as OpenWhere[]).map(
    (where, index): MenuEntry => ({
      type: 'action',
      id: `open-${where}`,
      label: OPEN_LABELS[where],
      ...(reason
        ? { disabled: true, ...(index === 0 ? { hint: reason } : {}) }
        : { onAction: () => h.open([node.guid], where) }),
    }),
  );
}

function bookmarkEntries(
  node: PlacesNode,
  ctx: MenuContext,
  h: MenuHandlers,
): MenuEntry[] {
  const remove = action('delete', 'Delete', () => h.remove([node.guid]));
  if (isPlaceQuery(node)) {
    return [moveTo([node], h), ...clipboardEntries([node], ctx, h), separator('end'), remove];
  }
  const entries: MenuEntry[] = [
    ...openEntries(node, h),
    separator('after-open'),
    action('copy-url', 'Copy URL', () => h.copyUrl(node.url ?? '')),
    action('edit-tags', 'Edit tags', () => h.editTags([node.guid])),
    moveTo([node], h),
  ];
  if (ctx.tag) {
    entries.push(
      action('remove-tag', `Remove tag “${ctx.tag}”`, () =>
        h.removeTag([node.guid], ctx.tag!),
      ),
    );
  }
  return [...entries, ...clipboardEntries([node], ctx, h), separator('end'), remove];
}

function folderEntries(node: PlacesNode, ctx: MenuContext, h: MenuHandlers): MenuEntry[] {
  const entries: MenuEntry[] = [
    action('open-all', 'Open all in panels', () => h.openAll(node.guid, 'panel')),
    action('open-all-tabs', 'Open all in tabs', () => h.openAll(node.guid, 'tab')),
    separator('after-open'),
    action('new-bookmark', 'New bookmark', () => h.create('bookmark', node.guid)),
    action('new-folder', 'New folder', () => h.create('folder', node.guid)),
    action('new-separator', 'New separator', () => h.create('separator', node.guid)),
    action('sort', 'Sort by name', () => h.sortFolder(node.guid)),
  ];
  if (isRootGuid(ctx.roots, node.guid)) return [...entries, separator('clipboard'), pasteEntry(ctx, h)];
  return [
    ...entries,
    action('rename', 'Rename', () => h.rename(node.guid)),
    moveTo([node], h),
    ...clipboardEntries([node], ctx, h),
    separator('end'),
    action('delete', 'Delete', () => h.remove([node.guid])),
  ];
}

function selectionEntries(
  nodes: readonly PlacesNode[],
  ctx: MenuContext,
  h: MenuHandlers,
): MenuEntry[] {
  const guids = nodes.map((node) => node.guid);
  const bookmarks = nodes.filter((node) => node.type === 'bookmark' && !isPlaceQuery(node));
  const openable = bookmarks.filter(canOpen).map((node) => node.guid);
  const entries: MenuEntry[] = [];
  if (bookmarks.length > 0) {
    const none = openable.length === 0;
    entries.push(
      {
        ...action('open-panel', 'Open in panels', () => h.open(openable, 'panel'), none),
        ...(none ? { hint: 'Bento does not open these addresses' } : {}),
      },
      action('open-tab', 'Open in tabs', () => h.open(openable, 'tab'), none),
      action('open-window', 'Open in new window', () => h.open(openable, 'window'), none),
      separator('after-open'),
      action('edit-tags', 'Add tag…', () =>
        h.editTags(bookmarks.map((node) => node.guid)),
      ),
    );
  }
  entries.push(moveTo(nodes, h));
  if (ctx.tag) {
    entries.push(
      action('remove-tag', `Remove tag “${ctx.tag}”`, () => h.removeTag(guids, ctx.tag!)),
    );
  }
  return [
    ...entries,
    ...clipboardEntries(nodes, ctx, h),
    separator('end'),
    action('delete', 'Delete', () => h.remove(guids)),
  ];
}

/** How the open-many question names a tag's bookmarks. */
export const tagSource = (name: string) => `tag “${name}”`;

/** The right-click menu of a tag in the tag list (and the inspector's tag actions). */
export function tagEntries(name: string, guids: readonly string[], h: MenuHandlers): MenuEntry[] {
  const none = guids.length === 0;
  return [
    action('open-all', 'Open all in panels', () => h.open(guids, 'panel', tagSource(name)), none),
    action('open-all-tabs', 'Open all in tabs', () => h.open(guids, 'tab', tagSource(name)), none),
    separator('after-open'),
    action('rename-tag', 'Rename tag', () => h.renameTag(name)),
    action('remove-tag', 'Remove tag from all', () => h.removeTag(guids, name), none),
  ];
}

/** The right-click menu of one or more nodes. */
export function nodeEntries(
  nodes: readonly PlacesNode[],
  ctx: MenuContext,
  h: MenuHandlers,
): MenuEntry[] {
  const [node] = nodes;
  if (!node) return [];
  if (nodes.length > 1) return selectionEntries(nodes, ctx, h);
  switch (node.type) {
    case 'bookmark':
      return bookmarkEntries(node, ctx, h);
    case 'folder':
      return folderEntries(node, ctx, h);
    case 'separator':
      return [
        ...clipboardEntries([node], ctx, h).slice(1),
        separator('end'),
        action('delete', 'Delete', () => h.remove([node.guid])),
      ];
  }
}

/** New items for a folder: the header's New menu and the right-click menu of the background. */
export function createEntries(parentGuid: string | null, h: MenuHandlers): MenuEntry[] {
  const make = (kind: CreateKind, label: string) =>
    action(`new-${kind}`, label, parentGuid ? () => h.create(kind, parentGuid) : undefined, !parentGuid);
  return [make('bookmark', 'Bookmark'), make('folder', 'Folder'), make('separator', 'Separator')];
}

/** The right-click menu of the content's background: new items and Paste, at the end of the shown
 * folder. */
export function backgroundEntries(
  parentGuid: string,
  ctx: MenuContext,
  h: MenuHandlers,
): MenuEntry[] {
  return [...createEntries(parentGuid, h), separator('clipboard'), pasteEntry(ctx, h)];
}

/** The Sort menu, as the Library's View > Sort: every key with the current one ticked, then the
 * two directions (sortModel.ts decides what a pick means). */
export function sortEntries(
  current: BookmarksSort,
  onSort: (sort: BookmarksSort) => void,
): MenuEntry[] {
  const keys = SORT_KEYS.map(
    (key): MenuEntry => ({
      type: 'action',
      id: `sort:${key}`,
      label: SORT_LABELS[key],
      checked: key === current.key,
      onAction: () => onSort(pickSortKey(current, key)),
    }),
  );
  const directions = (['ascending', 'descending'] as const).map(
    (direction): MenuEntry => ({
      type: 'action',
      id: `sort:${direction}`,
      label: direction === 'ascending' ? 'Ascending' : 'Descending',
      checked: current.key !== 'manual' && current.direction === direction,
      onAction: () => onSort(pickSortDirection(current, direction)),
    }),
  );
  return [...keys, separator('sort-direction'), ...directions];
}

/** The list's column menu: every column with the shown ones ticked; Name always stays. */
export function columnEntries(
  shown: readonly ColumnId[],
  onToggle: (id: ColumnId) => void,
): MenuEntry[] {
  return [
    { type: 'action', id: 'column:name', label: 'Name', checked: true, disabled: true },
    ...OPTIONAL_COLUMNS.map(
      (column): MenuEntry => ({
        type: 'action',
        id: `column:${column.id}`,
        label: column.label,
        checked: shown.includes(column.id),
        onAction: () => onToggle(column.id),
      }),
    ),
  ];
}

/** The right-click menu of an open tab in the drawer: save it into the shown folder, or pick one. */
export function tabEntries(
  tab: OpenTab,
  parentGuid: string | null,
  ctx: MenuContext,
  h: MenuHandlers,
): MenuEntry[] {
  const entries: MenuEntry[] = [
    action('save-here', 'Save here', parentGuid ? () => h.saveTab(tab, parentGuid) : undefined, !parentGuid),
  ];
  const choices = ctx.choices([]).map(
    (choice): MenuEntry => ({
      type: 'action',
      id: `save:${choice.guid}`,
      label: choice.title,
      depth: choice.depth,
      onAction: () => h.saveTab(tab, choice.guid),
    }),
  );
  return [...entries, { type: 'submenu', id: 'save-to', label: 'Save to…', entries: choices }];
}

export interface FooterHandlers {
  canSort: boolean;
  tabsOpen: boolean;
  /** Firefox's shared bookmark undo stack. */
  undo: BookmarksUndoState;
  /** Firefox's automatic backups, newest first; null until listed. */
  backups: readonly BookmarksBackup[] | null;
  onUndo: () => void;
  onRedo: () => void;
  onSort: () => void;
  onToggleTabs: () => void;
  onBackup: () => void;
  /** Restores an automatic backup, or one picked from a file (null); asks first. */
  onRestore: (backup: BookmarksBackup | null) => void;
  onImportHtml: () => void;
  onExportHtml: () => void;
  onImportBrowser: () => void;
}

/** One automatic backup in the Restore submenu: its day, and its size when the name records it. */
const backupLabel = (backup: BookmarksBackup): string =>
  backup.count === null
    ? formatDate(backup.date)
    : `${formatDate(backup.date)} (${plural(backup.count, 'bookmark')})`;

/** The "..." menu under the folder tree: Undo and Redo, the shown folder's sort, the open tabs
 * drawer, then the Library's Import and Backup menu in its order. */
export function footerEntries(h: FooterHandlers): MenuEntry[] {
  const backups = (h.backups ?? []).map(
    (backup): MenuEntry => action(`backup:${backup.name}`, backupLabel(backup), () => h.onRestore(backup)),
  );
  return [
    action('undo', 'Undo', h.onUndo, !h.undo.canUndo),
    action('redo', 'Redo', h.onRedo, !h.undo.canRedo),
    separator('undo-separator'),
    action('sort-folder', 'Sort folder by name', h.onSort, !h.canSort),
    { type: 'action', id: 'tabs', label: 'Show open tabs', checked: h.tabsOpen, onAction: h.onToggleTabs },
    separator('backup-separator'),
    action('backup', 'Back up…', h.onBackup),
    {
      type: 'submenu',
      id: 'restore',
      label: 'Restore',
      entries: [
        ...backups,
        ...(backups.length > 0 ? [separator('restore-file-separator')] : []),
        action('restore-file', 'Choose file…', () => h.onRestore(null)),
      ],
    },
    separator('html-separator'),
    action('import-html', 'Import bookmarks from HTML…', h.onImportHtml),
    action('export-html', 'Export bookmarks to HTML…', h.onExportHtml),
    separator('browser-separator'),
    action('import-browser', 'Import from another browser…', h.onImportBrowser),
  ];
}
