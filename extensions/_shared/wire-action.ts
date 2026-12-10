// Runtime validation for Action messages on the shell <-> tools port.
//
// `Action` is a compile-time type; the port delivers whatever any
// extension-origin document posted. bento-tools parses every message here
// before dispatch: exact keys (plus the `__windowId` routing envelope), bounded
// strings and arrays, safe integer ids, and URL schemes the action may open.
// ACTION_FIELDS has one entry per Action type and one guard per field, both
// enforced by the compiler, so a new action or field cannot ship without a
// validator. Deeper domain checks stay with the stores.

import {
  ALLOWED_URL_SCHEMES,
  MAX_ID_LENGTH,
  MAX_NAME_LENGTH,
  MAX_TITLE_LENGTH,
  MAX_URL_LENGTH,
  isBoundedString,
  isFiniteNumber,
  isInteger,
  isRecord,
  isValidBentoSettingsPatch,
} from './export-schema';
import {
  BOOKMARK_LIMITS,
  BOOKMARKS_LIST_COLUMNS,
  isLatin1Keyword,
  type Action,
  type BentoSettings,
  type BookmarksSort,
  type DuplicateCloseGroup,
  type PanelLayoutMoveTarget,
  type Workspace,
} from './protocol';

type Guard<T> = (value: unknown) => value is T;
type ActionType = Action['type'];
type ActionOf<T extends ActionType> = Extract<Action, { type: T }>;
type Guards<T> = { [K in keyof T]-?: Guard<T[K]> };

const MAX_TAB_IDS = 20_000;
const MAX_ID_LIST = 5_000;
const MAX_QUERY_LENGTH = MAX_TITLE_LENGTH;
// The cap on a saved panel's favicon URL.
// Kept literal: scripts/bento-privacy-security.test.mjs reads it.
const MAX_FAVICON_URL_LENGTH = 262_144;
const MAX_PIXELS = 100_000;
const MAX_SCROLL_PIXELS = 10_000_000;
const MAX_CLOSE_DELAY_MS = 60_000;
const MAX_ADDRESS_RESULTS = 100;
const NAVIGATION_SCHEMES = new Set([...ALLOWED_URL_SCHEMES, 'view-source:', 'moz-extension:']);
const FAVICON_URL = /^(?:https?|data|moz-extension|chrome|resource|page-icon|moz-icon):/i;

/** Non-negative safe integer: tab, window, and index values. */
const nat: Guard<number> = (v): v is number => isInteger(v, 0, Number.MAX_SAFE_INTEGER);
/** Any safe integer: pinned-panel placeholders use negative tab ids. */
const int: Guard<number> = (v): v is number =>
  isInteger(v, Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER);
const bool: Guard<boolean> = (v): v is boolean => typeof v === 'boolean';
const text =
  (max: number, allowEmpty = true): Guard<string> =>
  (v): v is string =>
    isBoundedString(v, max, allowEmpty);
const id = text(MAX_ID_LENGTH, false);
const title = text(MAX_TITLE_LENGTH);
const name = text(MAX_NAME_LENGTH);
const bounded =
  (max: number, min = 1): Guard<number> =>
  (v): v is number =>
    isFiniteNumber(v, min, max);
const optional =
  <T>(guard: Guard<T>): Guard<T | undefined> =>
  (v): v is T | undefined =>
    v === undefined || guard(v);
const nullable =
  <T>(guard: Guard<T>): Guard<T | null> =>
  (v): v is T | null =>
    v === null || guard(v);
const list =
  <T>(guard: Guard<T>, max: number): Guard<T[]> =>
  (v): v is T[] =>
    Array.isArray(v) && v.length <= max && v.every(guard);
const oneOf =
  <const T extends string>(...values: T[]): Guard<T> =>
  (v): v is T =>
    typeof v === 'string' && (values as string[]).includes(v);

/** Exact-key object: no unknown keys, every field guard satisfied. */
function shape<T>(fields: Guards<T>): Guard<T> {
  const guards = Object.entries(fields) as [string, Guard<unknown>][];
  return (v): v is T =>
    isRecord(v) &&
    Object.keys(v).every((key) => Object.hasOwn(fields as object, key)) &&
    guards.every(([key, guard]) => guard(v[key]));
}

function hasScheme(
  value: string,
  schemes: ReadonlySet<string>,
  maxLength = MAX_URL_LENGTH,
): boolean {
  if (value.length > maxLength) return false;
  try {
    return schemes.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

/** URL a tab or panel may open. `allowEmpty` means the new-tab page. */
const navUrl =
  (allowEmpty = false): Guard<string> =>
  (v): v is string =>
    typeof v === 'string' && (v === '' ? allowEmpty : hasScheme(v, NAVIGATION_SCHEMES));

const favIconUrl: Guard<string> = (v): v is string =>
  typeof v === 'string' && v.length <= MAX_FAVICON_URL_LENGTH && (v === '' || FAVICON_URL.test(v));

/** The URL of a bookmark Bento creates or edits: any address Places itself takes (one that parses
 * as a URL), bookmarklets and `place:` queries included. Opening is limited separately, by tools. */
const bookmarkUrl: Guard<string> = (v): v is string => {
  if (typeof v !== 'string' || !v || v.length > BOOKMARK_LIMITS.url) return false;
  try {
    new URL(v);
    return true;
  } catch {
    return false;
  }
};
/** The URL of a bookmark Firefox already has, for the actions that only read or tag it. */
const existingUrl = text(BOOKMARK_LIMITS.url, false);
const bookmarkTitle = text(BOOKMARK_LIMITS.title);
/** A Places GUID: 12 characters of base64url. A request id has the same form. */
const GUID = /^[A-Za-z0-9_-]{12}$/;
const guid: Guard<string> = (v): v is string => typeof v === 'string' && GUID.test(v);
const guids = (max: number) => list(guid, max);
/** A tag as stored: trimmed, 1 to 100 characters, no comma (Firefox splits tag lists on commas). */
const tag: Guard<string> = (v): v is string =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length <= BOOKMARK_LIMITS.tag &&
  v === v.trim() &&
  !v.includes(',');
const tags = list(tag, BOOKMARK_LIMITS.tags);
/** A keyword as stored: trimmed and lowercased, 1 to `max` characters. */
const keywordOf =
  (max: number): Guard<string> =>
  (v): v is string =>
    typeof v === 'string' && v.length > 0 && v.length <= max && v === v.trim().toLowerCase();
/** A new keyword: also Latin-1 only (`isLatin1Keyword`). */
const keyword: Guard<string> = (v): v is string =>
  keywordOf(BOOKMARK_LIMITS.keyword)(v) && isLatin1Keyword(v);
const placesNodeType = oneOf('bookmark', 'folder', 'separator');
const openWhere = oneOf('panel', 'tab', 'window', 'privateWindow');
const sortKey = oneOf(
  'manual',
  'title',
  'tags',
  'url',
  'visitDate',
  'visitCount',
  'dateAdded',
  'lastModified',
);
const bookmarksSort = shape<BookmarksSort>({
  key: sortKey,
  direction: oneOf('ascending', 'descending'),
});
/** The file name of one of Firefox's automatic backups; never a path. The experiment looks it up
 * among the backups it lists. */
const backupName: Guard<string> = (v): v is string =>
  typeof v === 'string' && /^[\w.=+-]{1,255}$/.test(v) && !v.startsWith('.');
const isTrue: Guard<true> = (v): v is true => v === true;
/** A restore replaces every bookmark, so the sender must say the user agreed. */
const confirmed = isTrue;
/** Actions that name a folder or a list of bookmarks, never both or neither. */
const FOLDER_OR_GUIDS = new Set(['bookmarks/openAll', 'bookmarks/prepareOpen']);
/** The token the experiment gave a picked restore file. */
const restoreFileToken: Guard<string> = (v): v is string =>
  typeof v === 'string' && /^file-\d{1,15}$/.test(v);

const ids = list(nat, MAX_TAB_IDS);
const idStrings = list(id, MAX_ID_LIST);
const bypassCache = optional(bool);
/** A client-chosen id (`crypto.randomUUID()`): lowercase RFC 9562 UUID, versions 1 to 8. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const uuid: Guard<string> = (v): v is string => typeof v === 'string' && UUID.test(v);
/** A reviewed duplicates close: any tab URL (about: and file: included), and no more tab ids in
 * all than one tab list holds. */
const duplicateCloseGroup = shape<DuplicateCloseGroup>({
  url: text(MAX_URL_LENGTH, false),
  close: ids,
  keep: ids,
});
const duplicateCloseGroups: Guard<DuplicateCloseGroup[]> = (v): v is DuplicateCloseGroup[] =>
  list(duplicateCloseGroup, MAX_TAB_IDS)(v) &&
  v.reduce((total, group) => total + group.close.length + group.keep.length, 0) <= MAX_TAB_IDS;
const widthPx = bounded(MAX_PIXELS);
const pinKey = { workspaceId: id, tabId: int };
const pinned = shape<{ workspaceId: string; tabId: number }>(pinKey);

const MOVE_TARGETS: { [K in PanelLayoutMoveTarget['type']]: Guard<PanelLayoutMoveTarget> } = {
  root: shape<Extract<PanelLayoutMoveTarget, { type: 'root' }>>({
    type: oneOf('root'),
    index: nat,
  }),
  chooser: shape<Extract<PanelLayoutMoveTarget, { type: 'chooser' }>>({
    type: oneOf('chooser'),
    chooserId: id,
  }),
  horizontal: shape<Extract<PanelLayoutMoveTarget, { type: 'horizontal' }>>({
    type: oneOf('horizontal'),
    groupId: id,
    row: oneOf('top', 'bottom'),
    position: oneOf('before', 'after'),
  }),
};

const moveTarget: Guard<PanelLayoutMoveTarget> = (v): v is PanelLayoutMoveTarget =>
  isRecord(v) &&
  typeof v.type === 'string' &&
  Object.hasOwn(MOVE_TARGETS, v.type) &&
  MOVE_TARGETS[v.type as PanelLayoutMoveTarget['type']](v);

const workspaceChanges = shape<Partial<Pick<Workspace, 'name' | 'themeId' | 'icon'>>>({
  name: optional(name),
  themeId: optional(text(MAX_ID_LENGTH)),
  icon: optional(text(MAX_ID_LENGTH)),
});

const settingsChanges: Guard<Partial<BentoSettings>> = (v): v is Partial<BentoSettings> =>
  isValidBentoSettingsPatch(v);

/** One entry per Action type; adding a type or field without a guard fails to compile. */
const ACTION_FIELDS: { [T in ActionType]: Guards<Omit<ActionOf<T>, 'type'>> } = {
  'shell/hello': { windowId: nat },
  'tabs/requestSnapshot': {},
  'tabFolders/requestSnapshot': {},
  'tab/activate': { id: nat },
  'tab/goToCopy': { sourceId: nat, copyId: nat },
  'tab/close': { id: nat },
  'tabs/close': { ids },
  'tabs/reload': { ids, bypassCache },
  'tab/closeMain': { id: nat },
  'tab/rename': { id: nat, title },
  'tab/assignWorkspace': { id: nat, workspaceId: id },
  'tabs/assignWorkspace': { ids, workspaceId: id },
  'tabFolder/create': { id: optional(text(MAX_ID_LENGTH)), name: optional(name), tabIds: ids },
  'tabFolder/rename': { id, name },
  'tabFolder/delete': { id },
  'tabFolder/setCollapsed': { id, collapsed: bool },
  'tabFolder/reorder': { workspaceId: id, orderedIds: idStrings },
  'tabFolder/assignWorkspace': { id, workspaceId: id },
  'tabs/setFolder': { ids, folderId: nullable(id) },
  'tabs/moveToNewWorkspace': { ids, name: optional(name) },
  'tab/openUrl': { url: navUrl(), active: optional(bool), focusExisting: optional(bool) },
  'tab/reopenClosed': {},
  'tabs/closeDuplicates': { operationId: uuid, workspaceId: id, groups: duplicateCloseGroups },
  'tabs/undoCloseDuplicates': { operationId: uuid },
  'tab/create': { active: optional(bool), index: optional(nat) },
  'tab/reload': { id: nat, bypassCache },
  'tab/unload': { id: nat },
  'tab/setPinned': { id: nat, pinned: bool },
  'tab/togglePin': { id: nat },
  'tab/toggleMuted': { id: nat },
  'workspaces/requestSnapshot': {},
  'workspace/create': {
    name,
    themeId: optional(text(MAX_ID_LENGTH)),
    icon: optional(text(MAX_ID_LENGTH)),
  },
  'workspace/update': { id, changes: workspaceChanges },
  'workspace/delete': { id, closeTabs: optional(bool) },
  'workspace/activate': { id },
  'settings/requestSnapshot': {},
  'settings/update': { changes: settingsChanges },
  'panel/add': { id: nat },
  'panel/addDevtools': { tabId: nat, forTabId: nullable(nat), inspectedTabId: nat },
  'panel/focus': { workspaceId: id, id: nat },
  'panel/openAt': {
    url: navUrl(),
    sourceTabId: nullable(nat),
    position: optional(oneOf('after', 'end')),
  },
  'panel/focusedChanged': { tabId: nullable(nat) },
  'panels/clear': {},
  'panelLayout/reorderRoot': { rootNodeIds: idStrings },
  'panelLayout/movePanel': { tabId: nat, target: moveTarget },
  'panel/setWidth': { id: nat, widthPx },
  'panel/setHeaderHidden': { id: nat, hidden: bool },
  'panel/setMainWidth': { widthPx },
  'panel/setStripScroll': { workspaceId: id, scrollLeft: bounded(MAX_SCROLL_PIXELS, 0) },
  'panelLayout/subdivide': { tabId: nat },
  'panelLayout/splitTopPanel': { tabId: nat, url: optional(navUrl(true)) },
  'panelLayout/splitBottomPanel': { tabId: nat, url: optional(navUrl(true)) },
  'panelLayout/fillChooser': {
    chooserId: id,
    mode: oneOf('single', 'dual'),
    urls: list(navUrl(true), 2),
  },
  'panelLayout/breakOut': { tabId: nat },
  'panelLayout/removeVerticalGroup': {
    groupId: id,
    closeDelayMs: optional(bounded(MAX_CLOSE_DELAY_MS, 0)),
  },
  'panelLayout/setGroupRatio': { groupId: id, ratio: bounded(1, 0) },
  'privacy/requestSnapshot': {},
  'privacy/setProtectionLevel': { level: oneOf('standard', 'enhanced', 'hardened') },
  'privacy/setDefaultSearchEngine': { id },
  'searchEngines/requestSnapshot': {},
  'addrbar/query': {
    requestId: id,
    query: text(MAX_QUERY_LENGTH),
    limit: optional((v): v is number => isInteger(v, 1, MAX_ADDRESS_RESULTS)),
  },
  'addrbar/restoreClosed': { requestId: id, sessionId: id },
  'pinnedPanel/add': { workspaceId: id, tabId: nat },
  'pinnedPanel/remove': pinKey,
  'pinnedPanel/open': pinKey,
  'pinnedPanel/close': pinKey,
  'pinnedPanels/reorder': { orderedKeys: list(pinned, MAX_ID_LIST) },
  'pinnedPanels/requestSnapshot': {},
  'savedPanels/save': { url: navUrl(), title, favIconUrl: optional(favIconUrl) },
  'savedPanels/requestSnapshot': {},
  'bookmarks/requestSnapshot': {},
  'bookmarks/create': {
    requestId: optional(guid),
    parentGuid: guid,
    index: optional(nat),
    nodeType: placesNodeType,
    title: optional(bookmarkTitle),
    url: optional(bookmarkUrl),
    tags: optional(tags),
    keyword: optional(keyword),
  },
  'bookmarks/update': { guid, title: optional(bookmarkTitle), url: optional(bookmarkUrl) },
  'bookmarks/move': {
    guids: guids(BOOKMARK_LIMITS.guids),
    parentGuid: guid,
    index: nullable(nat),
  },
  'bookmarks/remove': { guids: guids(BOOKMARK_LIMITS.guids), requestId: optional(guid) },
  'bookmarks/setTags': { url: existingUrl, tags },
  'bookmarks/tag': { urls: list(existingUrl, BOOKMARK_LIMITS.guids), tags },
  'bookmarks/untag': { urls: list(existingUrl, BOOKMARK_LIMITS.guids), tags },
  'bookmarks/renameTag': { from: tag, to: tag },
  'bookmarks/setKeyword': {
    url: existingUrl,
    keyword: nullable(keyword),
    previous: optional(keywordOf(BOOKMARK_LIMITS.existingKeyword)),
  },
  'bookmarks/sortByName': { parentGuid: guid },
  'bookmarks/undo': { requestId: optional(guid) },
  'bookmarks/redo': {},
  'bookmarks/setDefaultFolder': { guid },
  'bookmarks/setViewMode': { mode: oneOf('grid', 'list') },
  'bookmarks/setListColumns': {
    columns: list(oneOf(...BOOKMARKS_LIST_COLUMNS), BOOKMARKS_LIST_COLUMNS.length),
  },
  'bookmarks/setSort': { sort: bookmarksSort },
  'bookmarks/open': { guid, where: openWhere, background: optional(isTrue) },
  // Exactly one of parentGuid and guids; parseWireAction checks that.
  'bookmarks/openAll': {
    parentGuid: optional(guid),
    guids: optional(guids(BOOKMARK_LIMITS.openAll)),
    where: openWhere,
    confirmed: optional(isTrue),
  },
  'bookmarks/prepareOpen': {
    requestId: guid,
    parentGuid: optional(guid),
    guids: optional(guids(BOOKMARK_LIMITS.openAll)),
  },
  'bookmarks/saveTabs': {
    parentGuid: guid,
    index: nullable(nat),
    tabIds: list(nat, BOOKMARK_LIMITS.saveTabs),
    requestId: optional(guid),
  },
  'bookmarks/favicons/request': { urls: list(existingUrl, BOOKMARK_LIMITS.favicons) },
  'bookmarks/copy': { guids: guids(BOOKMARK_LIMITS.guids) },
  'bookmarks/cut': { guids: guids(BOOKMARK_LIMITS.guids) },
  'bookmarks/paste': { parentGuid: guid, index: nullable(nat), requestId: optional(guid) },
  'bookmarks/clipboard/refresh': {},
  'bookmarks/exportHtml': { requestId: guid },
  'bookmarks/importHtml': { requestId: guid },
  'bookmarks/backup': { requestId: guid },
  'bookmarks/chooseRestoreFile': { requestId: guid },
  // Exactly one of backup and file; parseWireAction checks that.
  'bookmarks/restoreBackup': {
    requestId: guid,
    confirmed,
    backup: optional(backupName),
    file: optional(restoreFileToken),
  },
  'bookmarks/listBackups': { requestId: guid },
  'bookmarks/importFromBrowser': {},
  'externalMerge/requestSources': { requestId: id },
  'externalMerge/merge': {
    sourceId: id,
    operationId: id,
    targetIds: optional(idStrings),
  },
  'externalMerge/cancel': { operationId: id },
};

export interface ParsedWireAction {
  action: Action;
  /** The sender's claimed window; null when the envelope omits it. */
  windowId: number | null;
}

/**
 * Validates one port message. Returns null for anything that is not exactly an
 * Action (plus an optional integer `__windowId`); never throws.
 */
export function parseWireAction(message: unknown): ParsedWireAction | null {
  if (!isRecord(message)) return null;
  const { __windowId: windowId, ...action } = message;
  if (windowId !== undefined && !nat(windowId)) return null;
  const type = action.type;
  if (typeof type !== 'string' || !Object.hasOwn(ACTION_FIELDS, type)) return null;
  const fields: Record<string, Guard<unknown>> = ACTION_FIELDS[type as ActionType];
  if (
    FOLDER_OR_GUIDS.has(type) &&
    (action.parentGuid === undefined) === (action.guids === undefined)
  ) {
    return null;
  }
  if (
    type === 'bookmarks/restoreBackup' &&
    (action.backup === undefined) === (action.file === undefined)
  ) {
    return null;
  }
  const exact =
    Object.keys(action).every((key) => key === 'type' || Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, guard]) => guard(action[key]));
  // The per-type guards above are the proof for this assertion.
  return exact ? { action: action as unknown as Action, windowId: windowId ?? null } : null;
}
