// Duplicate tabs: the rules bento-tools (which closes duplicates) and bento-shell (which marks
// them) share. A duplicate is another tab of the same tab set with exactly the same URL string,
// query and fragment included. The caller chooses the set: one workspace's regular (non-panel)
// tabs in one window, in sidebar order.

import type { TabSnapshot } from './protocol';

/** What a new or empty tab shows. Copies of these are never duplicates. */
const NEVER_DUPLICATE_URLS: ReadonlySet<string> = new Set([
  'about:blank',
  'about:newtab',
  'about:home',
  'about:privatebrowsing',
]);

/** Whether tabs showing `url` can be duplicates: a URL that is not a blank or new-tab page. */
export function isDedupableUrl(url: string | undefined): url is string {
  return typeof url === 'string' && url.length > 0 && !NEVER_DUPLICATE_URLS.has(url);
}

/**
 * How many copies undo cannot recreate one close may close: the closed-tab entries the extension
 * can count on Firefox holding per window (`sessions.MAX_SESSION_RESULTS`, 25, the default of
 * `browser.sessionstore.max_tabs_undo`).
 */
export const NON_WEB_CLOSE_LIMIT = 25;

/**
 * Whether undo can open `url` again as a new tab once Firefox no longer holds its closed-tab
 * entry. `tabs.create` refuses what an extension may not load (`file:`, `data:`, `chrome:`,
 * privileged `about:` pages, other extensions' pages), so only web addresses count. The close
 * orders and caps by this, and recreation opens nothing else.
 */
export function canRecreateClosedDuplicate(url: string): boolean {
  return url.startsWith('https://') || url.startsWith('http://');
}

/**
 * `closing` without the copies undo could not bring back: past the first `NON_WEB_CLOSE_LIMIT`
 * that it cannot recreate. Tools closes only these; the duplicates view counts them.
 */
export function withinUndoLimit<T extends { url?: string }>(closing: readonly T[]): T[] {
  let room = NON_WEB_CLOSE_LIMIT;
  return closing.filter((tab) => canRecreateClosedDuplicate(tab.url ?? '') || room-- > 0);
}

/** The tab fields the duplicate rules read. */
export type DuplicateCandidate = Pick<
  TabSnapshot,
  'id' | 'url' | 'pinned' | 'active' | 'folderId' | 'lastAccessed'
>;

/** Every copy of one address, split into the copies that stay and the ones that close. */
export interface DuplicateGroup<T extends DuplicateCandidate = TabSnapshot> {
  url: string;
  /** Every copy, in the order the tabs were given. */
  tabs: T[];
  keep: T[];
  close: T[];
}

/**
 * The copies of one address that stay. Every pinned copy stays when there is one. Otherwise one
 * copy stays: the active tab, else a copy in a folder, else the most recently used, else the first.
 */
export function pickSurvivors<T extends DuplicateCandidate>(copies: readonly T[]): T[] {
  const pinned = copies.filter((tab) => tab.pinned);
  if (pinned.length > 0) return pinned;
  const survivor =
    copies.find((tab) => tab.active) ??
    copies.find((tab) => tab.folderId !== undefined) ??
    mostRecentlyUsed(copies) ??
    copies[0];
  return survivor ? [survivor] : [];
}

/** The copy with the latest `lastAccessed`; the first of a tie. Undefined when none has one. */
function mostRecentlyUsed<T extends DuplicateCandidate>(copies: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const tab of copies) {
    if (tab.lastAccessed === undefined) continue;
    if (!best || tab.lastAccessed > (best.lastAccessed ?? -Infinity)) best = tab;
  }
  return best;
}

export interface GroupDuplicatesOptions {
  /** Copies to keep instead of the default survivor. A group with none of these ids keeps its
   * default survivors; a group with some keeps them and its pinned copies, which never close. */
  keepIds?: ReadonlySet<number>;
}

/** The addresses open more than once in `tabs`, in order of first appearance. */
export function groupDuplicates<T extends DuplicateCandidate>(
  tabs: readonly T[],
  options: GroupDuplicatesOptions = {},
): DuplicateGroup<T>[] {
  const copiesByUrl = new Map<string, T[]>();
  for (const tab of tabs) {
    if (!isDedupableUrl(tab.url)) continue;
    const copies = copiesByUrl.get(tab.url);
    if (copies) copies.push(tab);
    else copiesByUrl.set(tab.url, [tab]);
  }
  const groups: DuplicateGroup<T>[] = [];
  for (const [url, copies] of copiesByUrl) {
    if (copies.length < 2) continue;
    const { keepIds } = options;
    const chosen = keepIds && copies.some((tab) => keepIds.has(tab.id));
    const keep = chosen
      ? copies.filter((tab) => tab.pinned || keepIds.has(tab.id))
      : pickSurvivors(copies);
    const kept = new Set(keep);
    groups.push({ url, tabs: copies, keep, close: copies.filter((tab) => !kept.has(tab)) });
  }
  return groups;
}

/** The tab fields the other-spaces lookup reads. */
export type SpaceCandidate = Pick<TabSnapshot, 'url' | 'workspaceId'>;

/** For each dedupable URL, the workspaces with a tab showing it. The caller leaves out tabs that
 * must not count (panels, private tabs). */
export function workspacesByUrl(tabs: Iterable<SpaceCandidate>): Map<string, Set<string>> {
  const byUrl = new Map<string, Set<string>>();
  for (const tab of tabs) {
    if (!tab.workspaceId || !isDedupableUrl(tab.url)) continue;
    const workspaceIds = byUrl.get(tab.url);
    if (workspaceIds) workspaceIds.add(tab.workspaceId);
    else byUrl.set(tab.url, new Set([tab.workspaceId]));
  }
  return byUrl;
}

/** The workspaces other than `workspaceId` with a tab showing `url`, in the order of
 * `orderedWorkspaceIds`; a workspace missing from that list (a private one) is left out. */
export function otherWorkspaceIds(
  byUrl: ReadonlyMap<string, ReadonlySet<string>>,
  url: string | undefined,
  workspaceId: string | undefined,
  orderedWorkspaceIds: readonly string[],
): string[] {
  const holders = url === undefined ? undefined : byUrl.get(url);
  if (!holders) return [];
  return orderedWorkspaceIds.filter((id) => id !== workspaceId && holders.has(id));
}
