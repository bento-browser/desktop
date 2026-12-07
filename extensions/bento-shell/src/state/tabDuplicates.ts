// Duplicate tabs and tabs open in other spaces, derived from the tabs, panels and workspaces
// mirrors. The rules live in `@shared/tab-duplicates`, which tools applies when it closes.
//
// A sidebar tab is a tab with a workspace that is not one of that workspace's panels: the set
// `useWorkspaceTabIds` lists. The row hook reads one count index built in a single pass over the
// tabs store and cached per store state, so each row costs a lookup and re-renders only when its
// own count changes.

import { useMemo } from 'react';
import type { TabSnapshot } from '@shared/protocol';
import {
  groupDuplicates,
  isDedupableUrl,
  pickSurvivors,
  type DuplicateGroup,
  type GroupDuplicatesOptions,
} from '@shared/tab-duplicates';
import { sidebarTabOrder } from '../components/TabList/displayRows';
import { usePanelsStore } from './panels';
import { useWorkspaceFolders } from './tabFolders';
import { useTabsStore, useWorkspaceTabIds } from './tabs';

type TabsById = Readonly<Record<number, TabSnapshot>>;
type PanelsByWorkspace = ReadonlyMap<string, ReadonlySet<number>>;

const countsCache = new WeakMap<TabsById, WeakMap<PanelsByWorkspace, Map<string, number>>>();

function copyKey(workspaceId: string, windowId: number, url: string): string {
  return `${workspaceId}\u0000${windowId}\u0000${url}`;
}

function isSidebarTab(
  tab: TabSnapshot,
  panels: PanelsByWorkspace,
): tab is TabSnapshot & {
  workspaceId: string;
} {
  return tab.workspaceId !== undefined && !panels.get(tab.workspaceId)?.has(tab.id);
}

/** Sidebar tabs per workspace, window and URL (`copyKey`), counted once per tabs and panels
 * state. */
export function sidebarCopyCounts(byId: TabsById, panels: PanelsByWorkspace): Map<string, number> {
  let byPanels = countsCache.get(byId);
  const cached = byPanels?.get(panels);
  if (cached) return cached;
  const copies = new Map<string, number>();
  for (const tab of Object.values(byId)) {
    if (!isSidebarTab(tab, panels) || !isDedupableUrl(tab.url)) continue;
    const key = copyKey(tab.workspaceId, tab.windowId, tab.url);
    copies.set(key, (copies.get(key) ?? 0) + 1);
  }
  if (!byPanels) {
    byPanels = new WeakMap();
    countsCache.set(byId, byPanels);
  }
  byPanels.set(panels, copies);
  return copies;
}

/** How many sidebar tabs of its workspace and window show this tab's URL, itself included; 0
 * when it has no duplicate (or is a panel, a blank page or unknown). */
export function duplicateCopies(byId: TabsById, panels: PanelsByWorkspace, tabId: number): number {
  const tab = byId[tabId];
  if (!tab || !isSidebarTab(tab, panels) || !isDedupableUrl(tab.url)) return 0;
  const copies =
    sidebarCopyCounts(byId, panels).get(copyKey(tab.workspaceId, tab.windowId, tab.url)) ?? 0;
  return copies > 1 ? copies : 0;
}

/** How many tabs closing these groups closes. */
export function closeCount(groups: readonly DuplicateGroup[]): number {
  return groups.reduce((sum, group) => sum + group.close.length, 0);
}

/** How many tabs closing one sidebar's duplicates would close by default: the "N duplicates"
 * figure and the gate of the menu and palette entries (the view's button counts with the
 * non-web cap, `closeTally`). The
 * sidebar is the workspace's sidebar tabs in `windowId` (any window when it is not a number).
 * An address open only as pinned copies closes nothing, since pinned copies always stay. */
export function duplicateCloseCount(
  byId: TabsById,
  panels: PanelsByWorkspace,
  workspaceId: string | null,
  windowId?: number | null,
): number {
  if (!workspaceId) return 0;
  const tabs = Object.values(byId).filter(
    (tab) =>
      tab.workspaceId === workspaceId &&
      isSidebarTab(tab, panels) &&
      (typeof windowId !== 'number' || tab.windowId === windowId),
  );
  return closeCount(groupDuplicates(tabs));
}

/**
 * For each address, the copy to go to in every workspace other than `workspaceId`: a sidebar tab
 * showing it there, preferring one in `windowId` (where the switch happens), then the copy closing
 * duplicates would keep. "Also open in" and the duplicates view go there. The caller orders the workspaces and drops private ones.
 */
export function copiesInOtherSpaces(
  byId: TabsById,
  panels: PanelsByWorkspace,
  workspaceId: string | null,
  windowId: number | null,
): Map<string, Map<string, TabSnapshot>> {
  const copies = new Map<string, Map<string, TabSnapshot[]>>();
  for (const tab of Object.values(byId)) {
    if (tab.workspaceId === workspaceId || !isSidebarTab(tab, panels)) continue;
    if (!isDedupableUrl(tab.url)) continue;
    let bySpace = copies.get(tab.url);
    if (!bySpace) copies.set(tab.url, (bySpace = new Map()));
    const inSpace = bySpace.get(tab.workspaceId);
    if (inSpace) inSpace.push(tab);
    else bySpace.set(tab.workspaceId, [tab]);
  }
  const targets = new Map<string, Map<string, TabSnapshot>>();
  for (const [url, bySpace] of copies) {
    const toGo = new Map<string, TabSnapshot>();
    for (const [space, tabs] of bySpace) {
      const here = tabs.filter((tab) => tab.windowId === windowId);
      const target = pickSurvivors(here.length > 0 ? here : tabs)[0];
      if (target) toGo.set(space, target);
    }
    targets.set(url, toGo);
  }
  return targets;
}

/** The duplicate groups of one sidebar: the tabs `useWorkspaceTabIds(workspaceId, windowId)`
 * lists, in sidebar order (`sidebarTabOrder`: pinned, folder members, then the rest).
 * Recomputed when a tab of the store changes, or when `options` is a new object, so keep it
 * stable (`useMemo`). */
export function useDuplicateGroups(
  workspaceId: string | null,
  windowId?: number | null,
  options?: GroupDuplicatesOptions,
): DuplicateGroup[] {
  const tabIds = useWorkspaceTabIds(workspaceId, windowId);
  const byId = useTabsStore((s) => s.byId);
  const folders = useWorkspaceFolders(workspaceId);
  return useMemo(() => {
    const order = sidebarTabOrder(tabIds, byId, folders);
    return groupDuplicates(
      order.flatMap((id) => byId[id] ?? []),
      options,
    );
  }, [tabIds, byId, folders, options]);
}

/** Hook: `duplicateCloseCount` for one sidebar. Re-renders only when the number changes. */
export function useDuplicateCloseCount(
  workspaceId: string | null,
  windowId?: number | null,
): number {
  const panels = usePanelsStore((s) => s.byWorkspace);
  return useTabsStore((s) => duplicateCloseCount(s.byId, panels, workspaceId, windowId));
}

/** Row hook: `duplicateCopies` for one tab. */
export function useTabDuplicateCopies(tabId: number): number {
  const panels = usePanelsStore((s) => s.byWorkspace);
  return useTabsStore((s) => duplicateCopies(s.byId, panels, tabId));
}
