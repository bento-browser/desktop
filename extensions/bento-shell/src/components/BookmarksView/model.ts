// What the Bookmarks view shows, worked out from the shell's mirror of Firefox's bookmark tree:
// the folder tree, the content of a folder or tag, search results, the breadcrumb and the
// choices of a folder picker. Pure: nothing here reads the DOM or React, and nothing writes the
// mirror.

import {
  BOOKMARK_LIMITS,
  type BookmarkVisit,
  type BookmarksSort,
  type PlacesNode,
  type PlacesTag,
} from '@shared/protocol';

import {
  bookmarksForUrl,
  childrenOf,
  pathOf,
  showsMobileRoot,
  urlKey,
  type BookmarksData,
} from '../../state/bookmarks';
import { sortForView } from './sortModel';
import type { ContentItem, Location, Roots } from './types';

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** The four roots a user sees, in the order Firefox lists them. */
export const topRootGuids = (roots: Roots): string[] => [
  roots.toolbar,
  roots.menu,
  roots.unfiled,
  roots.mobile,
];

/** `root________` or one of the four roots: never renamed, moved or deleted. */
export const isRootGuid = (roots: Roots, guid: string): boolean =>
  guid === roots.root || topRootGuids(roots).includes(guid);

/** A query bookmark (`place:`): shown dimmed, and only moved or deleted. */
export const isPlaceQuery = (node: PlacesNode): boolean =>
  node.type === 'bookmark' && !!node.url?.startsWith('place:');

/** Whether Bento opens this bookmark (a web, file or about: page; tools sets `openable`). */
export const canOpen = (node: PlacesNode): boolean =>
  node.type === 'bookmark' && node.openable === true;

/** Why a bookmark does not open, for a menu: "Bento does not open javascript: addresses". Null for
 * one that opens, and for folders and separators. */
export function openBlockedReason(node: PlacesNode): string | null {
  if (node.type !== 'bookmark' || canOpen(node)) return null;
  const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(node.url ?? '')?.[0].toLowerCase();
  return scheme ? `Bento does not open ${scheme} addresses` : 'Bento does not open this address';
}

/** What a node is called on screen: a folder with no title is "Untitled", a bookmark with none
 * shows its address. */
export function displayTitle(node: PlacesNode): string {
  if (node.title) return node.title;
  if (node.type === 'folder') return 'Untitled';
  return node.type === 'bookmark' ? (node.url ?? '') : '';
}

export function hostOf(url: string | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '') || url;
  } catch {
    return url;
  }
}

/** The items of a folder: its bookmarks and folders, not the separators between them. */
export function countOf(data: BookmarksData, guid: string): number {
  return childrenOf(data, guid).filter((child) => child.type !== 'separator').length;
}

/** Icons a folder tile previews. */
export const MOSAIC_SIZE = 4;

/** The addresses a folder tile previews: its first bookmarks (not queries), at most four. */
export function folderPreview(data: BookmarksData, guid: string): string[] {
  const urls: string[] = [];
  for (const child of childrenOf(data, guid)) {
    if (child.type === 'bookmark' && child.url && !isPlaceQuery(child)) urls.push(child.url);
    if (urls.length === MOSAIC_SIZE) break;
  }
  return urls;
}

export const plural = (count: number, one: string, many = `${one}s`): string =>
  `${count} ${count === 1 ? one : many}`;

// ---- Folder tree ---------------------------------------------------------------------------

export interface TreeRow {
  guid: string;
  title: string;
  depth: number;
  /** Direct items (bookmarks and folders). */
  count: number;
  /** Has folders below it, so it can open. */
  expandable: boolean;
  expanded: boolean;
  root: boolean;
}

/** The visible rows of the folder tree: the four roots (Mobile Bookmarks only when
 * `showsMobileRoot`), and the folders of each root that is open. */
export function treeRows(
  data: BookmarksData,
  roots: Roots,
  expanded: ReadonlySet<string>,
  showMobileRoot: boolean,
): TreeRow[] {
  const rows: TreeRow[] = [];
  const visit = (node: PlacesNode, depth: number, root: boolean) => {
    const folders = childrenOf(data, node.guid).filter((child) => child.type === 'folder');
    const open = expanded.has(node.guid) && folders.length > 0;
    rows.push({
      guid: node.guid,
      title: displayTitle(node),
      depth,
      count: countOf(data, node.guid),
      expandable: folders.length > 0,
      expanded: open,
      root,
    });
    if (open) for (const folder of folders) visit(folder, depth + 1, false);
  };
  for (const guid of topRootGuids(roots)) {
    const node = data.nodes.get(guid);
    if (!node) continue;
    if (guid === roots.mobile && !showsMobileRoot(data, { roots, showMobileRoot })) continue;
    visit(node, 0, true);
  }
  return rows;
}

/** The folders above `guid`, top root first, `guid` itself left out. */
export const ancestorsOf = (data: BookmarksData, guid: string): string[] =>
  pathOf(data, guid)
    .slice(0, -1)
    .map((node) => node.guid);

export interface FolderChoice {
  guid: string;
  title: string;
  depth: number;
}

/** Every folder a node can be moved into, as an indented outline. Folders in `exclude` and
 * everything below them are left out (a folder cannot go into itself), and Mobile Bookmarks
 * unless `showsMobileRoot`. */
export function folderChoices(
  data: BookmarksData,
  roots: Roots,
  showMobileRoot: boolean,
  exclude: ReadonlySet<string> = new Set(),
): FolderChoice[] {
  const choices: FolderChoice[] = [];
  const visit = (node: PlacesNode, depth: number) => {
    if (exclude.has(node.guid)) return;
    choices.push({ guid: node.guid, title: displayTitle(node), depth });
    for (const child of childrenOf(data, node.guid)) {
      if (child.type === 'folder') visit(child, depth + 1);
    }
  };
  for (const guid of topRootGuids(roots)) {
    const node = data.nodes.get(guid);
    if (!node) continue;
    if (guid === roots.mobile && !showsMobileRoot(data, { roots, showMobileRoot })) continue;
    visit(node, 0);
  }
  return choices;
}

export interface FolderTreeNode {
  guid: string;
  title: string;
  root: boolean;
  children: FolderTreeNode[];
}

/** The folders a move may target as a nested tree (the folder picker), with the same exclusions as
 * `folderChoices`. */
export function folderTree(
  data: BookmarksData,
  roots: Roots,
  showMobileRoot: boolean,
  exclude: ReadonlySet<string> = new Set(),
): FolderTreeNode[] {
  const visit = (node: PlacesNode, root: boolean): FolderTreeNode[] =>
    exclude.has(node.guid)
      ? []
      : [
          {
            guid: node.guid,
            title: displayTitle(node),
            root,
            children: childrenOf(data, node.guid)
              .filter((child) => child.type === 'folder')
              .flatMap((child) => visit(child, false)),
          },
        ];
  return topRootGuids(roots).flatMap((guid) => {
    const node = data.nodes.get(guid);
    if (!node) return [];
    if (guid === roots.mobile && !showsMobileRoot(data, { roots, showMobileRoot })) return [];
    return visit(node, true);
  });
}

/** True when `guid` is `ancestor` or sits anywhere below it. */
export function isWithin(data: BookmarksData, guid: string, ancestor: string): boolean {
  return guid === ancestor || pathOf(data, guid).some((node) => node.guid === ancestor);
}

/** The folders a move of `guids` must not target: each folder among them (and so its subtree). */
export const moveExclusions = (data: BookmarksData, guids: readonly string[]): Set<string> =>
  new Set(guids.filter((guid) => data.nodes.get(guid)?.type === 'folder'));

// ---- Content -------------------------------------------------------------------------------

/** The location the mirror can still show: a folder that is gone falls back to the toolbar, a
 * tag nothing carries any more falls back too. */
export function resolveLocation(data: BookmarksData, roots: Roots, wanted: Location): Location {
  // The toolbar is the fallback even when the mirror lacks it (it shows empty): `wanted` itself
  // comes back, since a new object each time would make the view store it again and again.
  if (wanted.kind === 'folder' && wanted.guid === roots.toolbar) return wanted;
  const fallback: Location = { kind: 'folder', guid: roots.toolbar };
  if (wanted.kind === 'folder') {
    const node = data.nodes.get(wanted.guid);
    return node?.type === 'folder' && wanted.guid !== roots.root ? wanted : fallback;
  }
  const known = [...data.nodes.values()].some(
    (node) => node.type === 'bookmark' && hasTag(node, wanted.name),
  );
  return known ? wanted : fallback;
}

const hasTag = (node: PlacesNode, name: string): boolean => {
  const lower = name.toLowerCase();
  return !!node.tags?.some((tag) => tag.toLowerCase() === lower);
};

/** Every bookmark with the tag, by title. */
export function bookmarksWithTag(data: BookmarksData, name: string): PlacesNode[] {
  return [...data.nodes.values()]
    .filter((node) => node.type === 'bookmark' && hasTag(node, name))
    .sort((a, b) => collator.compare(displayTitle(a), displayTitle(b)));
}

/** What the content area lists for a folder or a tag, in the view's sort (sortModel.ts). A tag
 * has no manual order of its own, so "manual" lists its bookmarks by title. */
export function contentItems(
  data: BookmarksData,
  location: Location,
  sort: BookmarksSort,
  visits: ReadonlyMap<string, BookmarkVisit>,
): ContentItem[] {
  const nodes =
    location.kind === 'folder'
      ? sortForView(childrenOf(data, location.guid), sort, visits)
      : sortForView(bookmarksWithTag(data, location.name), sort, visits);
  return nodes.map((node) => ({ node, path: null }));
}

/** How well a node matches a query, lower first: title prefix, title, address, tag. */
function matchRank(node: PlacesNode, query: string): number {
  const title = displayTitle(node).toLowerCase();
  if (title.startsWith(query)) return 0;
  if (title.includes(query)) return 1;
  if (node.type !== 'bookmark') return -1;
  if (node.url?.toLowerCase().includes(query)) return 2;
  if (node.tags?.some((tag) => tag.toLowerCase().includes(query))) return 3;
  return -1;
}

/** Search across every bookmark and folder: title, address and tags that contain the query,
 * title prefixes first, then tree order. Each hit carries the folders above it. With a `tag`
 * (the tag filter is on) only the bookmarks with that tag are searched. */
export function searchItems(
  data: BookmarksData,
  roots: Roots,
  query: string,
  tag: string | null = null,
): ContentItem[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const hits: Array<{ item: ContentItem; rank: number }> = [];
  const visit = (guid: string) => {
    for (const node of childrenOf(data, guid)) {
      const rank =
        node.type === 'separator' || (tag !== null && !hasTag(node, tag))
          ? -1
          : matchRank(node, needle);
      if (rank !== -1) {
        hits.push({ item: { node, path: pathOf(data, node.guid).slice(0, -1) }, rank });
      }
      if (node.type === 'folder') visit(node.guid);
    }
  };
  for (const guid of topRootGuids(roots)) visit(guid);
  return hits.sort((a, b) => a.rank - b.rank).map((hit) => hit.item);
}

export const pathLabel = (path: readonly PlacesNode[]): string =>
  path.map(displayTitle).join(' › ');

export interface Crumb {
  label: string;
  /** Null for the crumb that is the current place. */
  location: Location | null;
}

/** The trail to the current place: the folders from its root down, or the tag. */
export function breadcrumb(data: BookmarksData, location: Location): Crumb[] {
  if (location.kind === 'tag') return [{ label: `Tag: ${location.name}`, location: null }];
  const path = pathOf(data, location.guid);
  return path.map((node, index) => ({
    label: displayTitle(node),
    location: index === path.length - 1 ? null : { kind: 'folder', guid: node.guid },
  }));
}

export interface FolderStats {
  bookmarks: number;
  folders: number;
}

export function folderStats(data: BookmarksData, guid: string): FolderStats {
  const children = childrenOf(data, guid);
  return {
    bookmarks: children.filter((child) => child.type === 'bookmark').length,
    folders: children.filter((child) => child.type === 'folder').length,
  };
}

// ---- Tags and addresses --------------------------------------------------------------------

/** A tag as stored: trimmed, 1 to 100 characters, no comma. Null for text that is not one. */
export function parseTag(input: string): string | null {
  const tag = input.trim();
  return tag && tag.length <= BOOKMARK_LIMITS.tag && !tag.includes(',') ? tag : null;
}

/** `tags` with `input` added, or null when the text is not a tag, the list is full or it is
 * there already (tags ignore case). */
export function withTag(tags: readonly string[], input: string): string[] | null {
  const tag = parseTag(input);
  if (!tag || tags.length >= BOOKMARK_LIMITS.tags) return null;
  const lower = tag.toLowerCase();
  return tags.some((entry) => entry.toLowerCase() === lower) ? null : [...tags, tag];
}

/** What renaming the tag `from` to the typed text does: nothing (empty, not a tag, or the same
 * name), a rename, or a merge into a tag that already exists under another name (tags ignore
 * case, so a change of case alone is a rename). A merge names the existing tag as it is spelled. */
export type TagRename =
  | { kind: 'none' }
  | { kind: 'rename'; to: string }
  | { kind: 'merge'; to: string };

export function tagRename(all: readonly PlacesTag[], from: string, input: string): TagRename {
  const to = parseTag(input);
  if (!to || to === from) return { kind: 'none' };
  const lower = to.toLowerCase();
  const existing = all.find(
    (tag) => tag.name.toLowerCase() === lower && tag.name.toLowerCase() !== from.toLowerCase(),
  );
  return existing ? { kind: 'merge', to: existing.name } : { kind: 'rename', to };
}

/** Known tags the bookmark does not have yet, most used first, narrowed by what was typed. */
export function suggestTags(
  all: readonly PlacesTag[],
  applied: readonly string[],
  typed: string,
  limit = 5,
): PlacesTag[] {
  const have = new Set(applied.map((tag) => tag.toLowerCase()));
  const prefix = typed.trim().toLowerCase();
  return all
    .filter((tag) => !have.has(tag.name.toLowerCase()) && tag.name.toLowerCase().startsWith(prefix))
    .sort((a, b) => b.count - a.count || collator.compare(a.name, b.name))
    .slice(0, limit);
}

/** Schemes Firefox opens, or hands to the system, itself: `name:digits` with one of these is an
 * address of that scheme (`tel:123`, `sms:12345`), never a host and a port. */
const KNOWN_SCHEMES = new Set([
  'about',
  'blob',
  'callto',
  'chrome',
  'data',
  'facetime',
  'facetime-audio',
  'file',
  'ftp',
  'geo',
  'http',
  'https',
  'irc',
  'ircs',
  'javascript',
  'magnet',
  'mailto',
  'maps',
  'moz-extension',
  'news',
  'nntp',
  'place',
  'resource',
  'sip',
  'sips',
  'sms',
  'snews',
  'ssh',
  'tel',
  'view-source',
  'webcal',
  'ws',
  'wss',
  'xmpp',
]);

/** The address a typed text means, or null when it is not one. An explicit scheme is kept, as
 * Firefox keeps it (`tel:123`, a bookmarklet's `javascript:`); whether Bento opens it is tools'
 * `openable`. Text with no scheme becomes a web address, and so does a name and a port with an
 * optional path (`intranet:8080`, `localhost:3000/app`, `example.com:8080/x`), unless the name is
 * a scheme Firefox knows. */
export function parseBookmarkUrl(input: string): string | null {
  const text = input.trim();
  if (!text || text.length > BOOKMARK_LIMITS.url) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(text)?.[1]?.toLowerCase();
  const hostAndPort =
    scheme !== undefined && !KNOWN_SCHEMES.has(scheme) && /^[^/\s:?#]+:\d+([/?#]|$)/.test(text);
  try {
    return new URL(scheme !== undefined && !hostAndPort ? text : `https://${text}`).href;
  } catch {
    return null;
  }
}

/** Why a new address is refused when it has keywords. */
export const KEYWORDS_LOST =
  'That address has keywords of its own, which this change would move or delete';

/** Whether changing a bookmark's address from `from` to `to` would move or delete keywords:
 * Places moves the old address's keywords to the new one and drops the ones the new address had,
 * and Undo moves what the new address then holds back to the old one, so the change is refused
 * whenever the new address has keywords (tools refuses it too). */
export function keywordsWouldBeLost(data: BookmarksData, from: string, to: string): boolean {
  return from !== to && hasKeywords(data, to);
}

const hasKeywords = (data: BookmarksData, url: string) =>
  bookmarksForUrl(data, url).some((node) => node.url === url && Boolean(node.keyword));

/** Why a keyword is refused when another address has it. */
export const KEYWORD_TAKEN = 'Another address has that keyword';

/** Whether a bookmarked address other than `url` has `keyword` (a keyword names one address;
 * tools refuses to move it, and refuses one an address without a bookmark has too). */
export function keywordTaken(data: BookmarksData, url: string, keyword: string): boolean {
  for (const node of data.nodes.values()) {
    if (node.url !== url && node.keywords?.some((entry) => entry.keyword === keyword)) return true;
  }
  return false;
}

// ---- Favicons ------------------------------------------------------------------------------

/** The icon of a bookmark: Firefox's, else the one an open tab of the same page shows (`tabIcons`
 * is keyed by `urlKey`). Null shows a globe. */
export function resolveFavicon(
  favicons: ReadonlyMap<string, string | null>,
  tabIcons: ReadonlyMap<string, string>,
  url: string | undefined,
): string | null {
  if (!url) return null;
  const key = urlKey(url);
  return favicons.get(url) ?? (key === null ? null : (tabIcons.get(key) ?? null));
}

// ---- Dates ---------------------------------------------------------------------------------

/** A date as the content list and the inspector show it: "8 Nov 2026" and, with `time`, the
 * hour and minute as well. Empty for a node with no date. */
export function formatDate(ms: number, time = false, locale?: string): string {
  if (!ms) return '';
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    ...(time ? { timeStyle: 'short' } : {}),
  }).format(ms);
}
