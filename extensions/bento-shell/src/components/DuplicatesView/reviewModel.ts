// What the duplicates view shows and what its button closes. Pure, for tests and stories.
//
// The rules (`groupDuplicates`) decide which copies stay; the view only adds the user's choice:
// one chosen copy per address, given to the rules as `keepIds`.

import { MAX_URL_LENGTH } from '@shared/export-schema';
import type { DuplicateCloseGroup, TabSnapshot, Workspace } from '@shared/protocol';
import { NON_WEB_CLOSE_LIMIT, withinUndoLimit, type DuplicateGroup } from '@shared/tab-duplicates';
import type { DuplicateChoices, DuplicatesScope } from '../../state/duplicatesView';

/** The ids to keep for the rules: each chosen copy that still shows the address it was chosen
 * for. A tab that has since moved to another address must not become a survivor there. */
export function keepIdsFor(
  choices: DuplicateChoices,
  byId: Readonly<Record<number, TabSnapshot>>,
): Set<number> {
  const ids = new Set<number>();
  for (const [url, id] of choices) if (byId[id]?.url === url) ids.add(id);
  return ids;
}

/**
 * The choices after the user activates `tab` in `group`. A loose or folder copy becomes the one
 * that stays. With a pinned copy (pinned copies always stay) it is kept beside them, and
 * activating it again closes it once more. Activating a pinned copy drops the choice.
 */
export function chooseCopy(
  choices: DuplicateChoices,
  group: DuplicateGroup,
  tab: TabSnapshot,
): DuplicateChoices {
  const next = new Map(choices);
  const hasPinned = group.tabs.some((copy) => copy.pinned);
  if (tab.pinned || (hasPinned && choices.get(group.url) === tab.id)) next.delete(group.url);
  else next.set(group.url, tab.id);
  return next;
}

/**
 * What the button sends: per address with copies to close, those copies and the copies the
 * review keeps, so tools can check both again when it closes. An address longer than the wire
 * allows is left out (and stays open) rather than failing the whole close.
 */
export function closeGroups(groups: readonly DuplicateGroup[]): DuplicateCloseGroup[] {
  return groups.flatMap((group) =>
    group.close.length > 0 && group.url.length <= MAX_URL_LENGTH
      ? [
          {
            url: group.url,
            close: group.close.map((tab) => tab.id),
            keep: group.keep.map((tab) => tab.id),
          },
        ]
      : [],
  );
}

/**
 * What the button really closes: tools closes at most `NON_WEB_CLOSE_LIMIT` copies that are not
 * web pages in one action (`withinUndoLimit`), and the rest stay open.
 */
export function closeTally(groups: readonly DuplicateGroup[]): {
  closes: number;
  staysOpen: number;
} {
  const sent = closeGroups(groups).flatMap((group) => group.close.map(() => ({ url: group.url })));
  const closes = withinUndoLimit(sent).length;
  return { closes, staysOpen: sent.length - closes };
}

export const duplicatesLabel = (n: number) => `${n} ${n === 1 ? 'duplicate' : 'duplicates'}`;
export const closeButtonLabel = (n: number) => `Close ${duplicatesLabel(n)}`;
export const staysOpenLabel = (n: number) =>
  `${n} ${n === 1 ? 'stays' : 'stay'} open: Undo can bring back only ${NON_WEB_CLOSE_LIMIT} pages that are not websites`;
export const noticeLabel = (n: number) => `Closed ${n} duplicate ${n === 1 ? 'tab' : 'tabs'}`;

/** Where a copy lives, since the copies share a title. */
export function copyPlace(
  tab: TabSnapshot,
  folderName: (id: string) => string | undefined,
): string {
  if (tab.active) return 'This tab';
  const place = tab.pinned
    ? 'Pinned'
    : tab.folderId !== undefined
      ? `In ${folderName(tab.folderId) ?? 'folder'}`
      : 'Loose';
  return tab.discarded ? `${place}, sleeping` : place;
}

export type ReviewRow =
  | { kind: 'copy'; tab: TabSnapshot; place: string; keep: boolean }
  | { kind: 'elsewhere'; workspace: Workspace; tabId: number }
  /** The single copy of an address that is also open elsewhere: it has no fate. */
  | { kind: 'here' };

export interface ReviewGroup {
  url: string;
  /** Supplies the group line's favicon and title. */
  lead: TabSnapshot;
  /**
   * How the copy rows choose: `single` when exactly one copy stays (no pinned copy), `toggle`
   * when the pinned copies stay and one other may stay beside them, `none` for an address open
   * once here. The source group, for `chooseCopy`; absent for `none`.
   */
  choice: 'single' | 'toggle' | 'none';
  source?: DuplicateGroup;
  rows: ReviewRow[];
}

export interface ReviewInputs {
  /** This space's groups under the current choices, in sidebar order. */
  groups: readonly DuplicateGroup[];
  scope: DuplicatesScope;
  /** This space's sidebar tabs, in sidebar order: the addresses open once here come from them. */
  sidebarTabs: readonly TabSnapshot[];
  /** Per address, the copy to go to in each other space (`copiesInOtherSpaces` in
   * state/tabDuplicates.ts). */
  elsewhere: ReadonlyMap<string, ReadonlyMap<string, TabSnapshot>>;
  /** The other regular workspaces, in switcher order. */
  workspaces: readonly Workspace[];
  folderName: (id: string) => string | undefined;
}

/** The view's groups: this space's duplicates, then (All spaces) its addresses that are open
 * once here and also in another space. Each All spaces group lists the other spaces' copies. */
export function buildReviewGroups({
  groups,
  scope,
  sidebarTabs,
  elsewhere,
  workspaces,
  folderName,
}: ReviewInputs): ReviewGroup[] {
  const otherRows = (url: string): ReviewRow[] => {
    if (scope !== 'all') return [];
    const bySpace = elsewhere.get(url);
    if (!bySpace) return [];
    return workspaces.flatMap((workspace): ReviewRow[] => {
      const tab = bySpace.get(workspace.id);
      return tab ? [{ kind: 'elsewhere', workspace, tabId: tab.id }] : [];
    });
  };
  const out: ReviewGroup[] = groups.map((group) => {
    const kept = new Set(group.keep);
    return {
      url: group.url,
      lead: group.tabs[0]!,
      choice: group.tabs.some((tab) => tab.pinned) ? 'toggle' : 'single',
      source: group,
      rows: [
        ...group.tabs.map((tab): ReviewRow => ({
          kind: 'copy',
          tab,
          place: copyPlace(tab, folderName),
          keep: kept.has(tab),
        })),
        ...otherRows(group.url),
      ],
    };
  });
  if (scope !== 'all') return out;
  const grouped = new Set(groups.map((group) => group.url));
  for (const tab of sidebarTabs) {
    if (!tab.url || grouped.has(tab.url)) continue;
    const rows = otherRows(tab.url);
    if (rows.length === 0) continue;
    grouped.add(tab.url);
    out.push({ url: tab.url, lead: tab, choice: 'none', rows: [{ kind: 'here' }, ...rows] });
  }
  return out;
}
