// What each menu of the Bookmarks view offers, as data. The right-click menu of a bookmark, a
// folder, a separator, a selection, the background, the folder tree and an open tab, and the
// header's Sort and New menus, build their items here, so an action means the same thing
// wherever it is offered. `EntryList.tsx` draws a list with the public Mux `Menu` parts. Pure:
// nothing here touches the DOM or React.

import type { PlacesNode } from '@shared/protocol';

import { isPlaceQuery, isRootGuid, type FolderChoice } from './model';
import type { OpenTab, Roots, SortMode } from './types';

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
    }
  | { type: 'separator'; id: string }
  | { type: 'submenu'; id: string; label: string; entries: readonly MenuEntry[] };

export type CreateKind = 'bookmark' | 'folder' | 'separator';

/** What the entries call. The view and the inspector use the same ones. */
export interface MenuHandlers {
  open: (guids: readonly string[], where: 'panel' | 'tab') => void;
  openAll: (parentGuid: string) => void;
  copyUrl: (url: string) => void;
  /** Selects the bookmarks and puts the focus in the inspector's tag field. */
  editTags: (guids: readonly string[]) => void;
  rename: (guid: string) => void;
  moveTo: (guids: readonly string[], parentGuid: string) => void;
  remove: (guids: readonly string[]) => void;
  create: (kind: CreateKind, parentGuid: string) => void;
  sortFolder: (guid: string) => void;
  removeTag: (guids: readonly string[], tag: string) => void;
  saveTab: (tab: OpenTab, parentGuid: string) => void;
}

export interface MenuContext {
  roots: Roots;
  /** The folders a move of these nodes may target (see `folderChoices`). */
  choices: (moving: readonly PlacesNode[]) => FolderChoice[];
  /** The tag whose virtual folder is shown, if any. */
  tag: string | null;
}

const separator = (id: string): MenuEntry => ({ type: 'separator', id });

const action = (
  id: string,
  label: string,
  onAction: (() => void) | undefined,
  disabled = false,
): MenuEntry => ({ type: 'action', id, label, ...(disabled ? { disabled } : { onAction }) });

/** Every folder the nodes may move into, as an indented outline. A folder they already all sit
 * in is disabled. */
export function moveEntries(
  nodes: readonly PlacesNode[],
  { choices }: MenuContext,
  h: Pick<MenuHandlers, 'moveTo'>,
): MenuEntry[] {
  const guids = nodes.map((node) => node.guid);
  return choices(nodes).map((choice): MenuEntry => {
    const here = nodes.every((node) => node.parentGuid === choice.guid);
    return {
      type: 'action',
      id: `move:${choice.guid}`,
      label: choice.title,
      depth: choice.depth,
      ...(here ? { disabled: true } : { onAction: () => h.moveTo(guids, choice.guid) }),
    };
  });
}

/** "Move to…": `moveEntries` as a submenu. */
const moveTo = (nodes: readonly PlacesNode[], ctx: MenuContext, h: MenuHandlers): MenuEntry => ({
  type: 'submenu',
  id: 'move',
  label: 'Move to…',
  entries: moveEntries(nodes, ctx, h),
});

function bookmarkEntries(
  node: PlacesNode,
  ctx: MenuContext,
  h: MenuHandlers,
): MenuEntry[] {
  const remove = action('delete', 'Delete', () => h.remove([node.guid]));
  if (isPlaceQuery(node)) return [moveTo([node], ctx, h), separator('end'), remove];
  const entries: MenuEntry[] = [
    action('open-panel', 'Open in panel', () => h.open([node.guid], 'panel')),
    action('open-tab', 'Open in tab', () => h.open([node.guid], 'tab')),
    action('copy-url', 'Copy URL', () => h.copyUrl(node.url ?? '')),
    action('edit-tags', 'Edit tags', () => h.editTags([node.guid])),
    moveTo([node], ctx, h),
  ];
  if (ctx.tag) {
    entries.push(
      action('remove-tag', `Remove tag “${ctx.tag}”`, () =>
        h.removeTag([node.guid], ctx.tag!),
      ),
    );
  }
  return [...entries, separator('end'), remove];
}

function folderEntries(node: PlacesNode, ctx: MenuContext, h: MenuHandlers): MenuEntry[] {
  const entries: MenuEntry[] = [
    action('open-all', 'Open all in panels', () => h.openAll(node.guid)),
    action('new-bookmark', 'New bookmark', () => h.create('bookmark', node.guid)),
    action('new-folder', 'New folder', () => h.create('folder', node.guid)),
    action('new-separator', 'New separator', () => h.create('separator', node.guid)),
    action('sort', 'Sort by name', () => h.sortFolder(node.guid)),
  ];
  if (isRootGuid(ctx.roots, node.guid)) return entries;
  return [
    ...entries,
    action('rename', 'Rename', () => h.rename(node.guid)),
    moveTo([node], ctx, h),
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
  const entries: MenuEntry[] = [];
  if (bookmarks.length > 0) {
    entries.push(
      action('open-panel', 'Open in panels', () =>
        h.open(
          bookmarks.map((node) => node.guid),
          'panel',
        ),
      ),
      action('edit-tags', 'Add tag…', () =>
        h.editTags(bookmarks.map((node) => node.guid)),
      ),
    );
  }
  entries.push(moveTo(nodes, ctx, h));
  if (ctx.tag) {
    entries.push(
      action('remove-tag', `Remove tag “${ctx.tag}”`, () => h.removeTag(guids, ctx.tag!)),
    );
  }
  return [...entries, separator('end'), action('delete', 'Delete', () => h.remove(guids))];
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
      return [action('delete', 'Delete', () => h.remove([node.guid]))];
  }
}

/** New items for a folder: the header's New menu and the right-click menu of the background. */
export function createEntries(parentGuid: string | null, h: MenuHandlers): MenuEntry[] {
  const make = (kind: CreateKind, label: string) =>
    action(`new-${kind}`, label, parentGuid ? () => h.create(kind, parentGuid) : undefined, !parentGuid);
  return [make('bookmark', 'Bookmark'), make('folder', 'Folder'), make('separator', 'Separator')];
}

const SORTS: ReadonlyArray<[SortMode, string]> = [
  ['manual', 'Manual'],
  ['name', 'Name'],
  ['date', 'Date added'],
];

/** The Sort menu: a view-only ordering, with the current one ticked. */
export function sortEntries(current: SortMode, onSort: (mode: SortMode) => void): MenuEntry[] {
  return SORTS.map(
    ([mode, label]): MenuEntry => ({
      type: 'action',
      id: `sort:${mode}`,
      label,
      checked: mode === current,
      onAction: () => onSort(mode),
    }),
  );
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
  onSort: () => void;
  onToggleTabs: () => void;
  onOpenLibrary: () => void;
}

/** The "..." menu under the folder tree: the shown folder's sort, the open tabs drawer and the
 * Library, where Firefox keeps import, export and backups. */
export function footerEntries(h: FooterHandlers): MenuEntry[] {
  return [
    action('sort-folder', 'Sort folder by name', h.onSort, !h.canSort),
    { type: 'action', id: 'tabs', label: 'Show open tabs', checked: h.tabsOpen, onAction: h.onToggleTabs },
    separator('library-separator'),
    action('library', 'Import and backup…', h.onOpenLibrary),
  ];
}
