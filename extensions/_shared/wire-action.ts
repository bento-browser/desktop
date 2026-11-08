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
  type Action,
  type BentoSettings,
  type PanelLayoutMoveTarget,
  type PlacesNode,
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

/** Schemes a bookmark may point at. `data:` is how Firefox's own separator marker round-trips
 * and `place:` is a query bookmark. */
const BOOKMARK_SCHEMES = new Set([
  'http:',
  'https:',
  'file:',
  'about:',
  'moz-extension:',
  'data:',
  'place:',
]);
/** The URL of a bookmark Bento creates or edits. */
const bookmarkUrl: Guard<string> = (v): v is string =>
  typeof v === 'string' && hasScheme(v, BOOKMARK_SCHEMES, BOOKMARK_LIMITS.url);
/** The URL of a bookmark Firefox already has (any scheme, such as ftp: or a bookmarklet), for
 * the actions that only read it, tag it, or put it back. */
const existingUrl = text(BOOKMARK_LIMITS.url, false);
const bookmarkTitle = text(BOOKMARK_LIMITS.title);
/** A Places GUID: 12 characters of base64url. */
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
const keyword = keywordOf(BOOKMARK_LIMITS.keyword);
const placesNodeType = oneOf('bookmark', 'folder', 'separator');
/** A node to put back, with the restore caps: Firefox can hold more tags and a longer keyword than
 * the editors allow, and Undo must not drop them. */
const placesNodeFields = shape<PlacesNode>({
  guid,
  parentGuid: guid,
  index: nat,
  type: placesNodeType,
  title: bookmarkTitle,
  url: optional(existingUrl),
  dateAdded: nat,
  lastModified: nat,
  tags: optional(list(tag, BOOKMARK_LIMITS.restoreTags)),
  keyword: optional(keywordOf(BOOKMARK_LIMITS.restoreKeyword)),
  postData: optional(text(BOOKMARK_LIMITS.postData, false)),
});
/** A node to put back: a bookmark has a URL, and POST data only beside a keyword; a folder or
 * separator has no URL, tags, keyword or POST data. The parent is a node, never the root. */
const restoredNode: Guard<PlacesNode> = (v): v is PlacesNode =>
  placesNodeFields(v) &&
  (v.type === 'bookmark'
    ? v.url !== undefined && (v.postData === undefined || v.keyword !== undefined)
    : v.url === undefined &&
      v.tags === undefined &&
      v.keyword === undefined &&
      v.postData === undefined);
const openWhere = oneOf('panel', 'tab');

const ids = list(nat, MAX_TAB_IDS);
const idStrings = list(id, MAX_ID_LIST);
const bypassCache = optional(bool);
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
    guid: optional(guid),
    parentGuid: guid,
    index: optional(nat),
    nodeType: placesNodeType,
    title: optional(bookmarkTitle),
    url: optional(bookmarkUrl),
    tags: optional(tags),
  },
  'bookmarks/update': { guid, title: optional(bookmarkTitle), url: optional(bookmarkUrl) },
  'bookmarks/move': {
    guids: guids(BOOKMARK_LIMITS.guids),
    parentGuid: guid,
    index: nullable(nat),
  },
  'bookmarks/remove': { guids: guids(BOOKMARK_LIMITS.guids) },
  'bookmarks/restore': { nodes: list(restoredNode, BOOKMARK_LIMITS.restore) },
  'bookmarks/setTags': { url: existingUrl, tags },
  'bookmarks/setKeyword': { url: existingUrl, keyword: nullable(keyword) },
  'bookmarks/sortByName': { parentGuid: guid },
  'bookmarks/setDefaultFolder': { guid },
  'bookmarks/setViewMode': { mode: oneOf('grid', 'list') },
  'bookmarks/open': { guid, where: openWhere },
  // Exactly one of parentGuid and guids; parseWireAction checks that.
  'bookmarks/openAll': {
    parentGuid: optional(guid),
    guids: optional(guids(BOOKMARK_LIMITS.openAll)),
    where: openWhere,
  },
  'bookmarks/saveTabs': {
    parentGuid: guid,
    index: nullable(nat),
    tabIds: list(nat, BOOKMARK_LIMITS.saveTabs),
    guids: optional(guids(BOOKMARK_LIMITS.saveTabs)),
  },
  'bookmarks/favicons/request': { urls: list(existingUrl, BOOKMARK_LIMITS.favicons) },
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
  // `bookmarks/openAll` names a folder or a list of bookmarks, never both or neither.
  if (
    type === 'bookmarks/openAll' &&
    (action.parentGuid === undefined) === (action.guids === undefined)
  ) {
    return null;
  }
  const exact =
    Object.keys(action).every((key) => key === 'type' || Object.hasOwn(fields, key)) &&
    Object.entries(fields).every(([key, guard]) => guard(action[key]));
  // The per-type guards above are the proof for this assertion.
  return exact ? { action: action as unknown as Action, windowId: windowId ?? null } : null;
}
