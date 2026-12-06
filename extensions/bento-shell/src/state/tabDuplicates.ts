// Duplicate tabs and tabs open in other spaces, derived from the tabs, panels and workspaces
// mirrors. The rules live in `@shared/tab-duplicates`, which tools applies when it closes.
//
// A sidebar tab is a tab with a workspace that is not one of that workspace's panels: the set
// `useWorkspaceTabIds` lists. Row hooks read one index built in a single pass over the tabs store
// and cached per store state, so each row costs a lookup and re-renders only when its own value
// changes.

import { useMemo } from 'react';
import { useShallow } from 'zustand/shallow';
import type { TabSnapshot, Workspace } from '@shared/protocol';
import {
  groupDuplicates,
  isDedupableUrl,
  otherWorkspaceIds,
  workspacesByUrl,
  type DuplicateGroup,
  type GroupDuplicatesOptions,
} from '@shared/tab-duplicates';
import { sidebarTabOrder } from '../components/TabList/displayRows';
import { usePanelsStore } from './panels';
import { useSettingsStore } from './settings';
import { useWorkspaceFolders } from './tabFolders';
import { useTabsStore, useWorkspaceTabIds } from './tabs';
import { useWorkspacesStore } from './workspaces';

type TabsById = Readonly<Record<number, TabSnapshot>>;
type PanelsByWorkspace = ReadonlyMap<string, ReadonlySet<number>>;

interface SidebarTabIndex {
  /** Sidebar tabs per workspace, window and URL (`copyKey`). */
  copies: Map<string, number>;
  /** Workspaces with a sidebar tab, per URL. */
  workspacesByUrl: Map<string, Set<string>>;
}

const indexCache = new WeakMap<TabsById, WeakMap<PanelsByWorkspace, SidebarTabIndex>>();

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

/** The index of every sidebar tab, built once per tabs and panels state. */
export function sidebarTabIndex(byId: TabsById, panels: PanelsByWorkspace): SidebarTabIndex {
  let byPanels = indexCache.get(byId);
  const cached = byPanels?.get(panels);
  if (cached) return cached;
  const sidebarTabs = Object.values(byId).filter((tab) => isSidebarTab(tab, panels));
  const copies = new Map<string, number>();
  for (const tab of sidebarTabs) {
    if (!isDedupableUrl(tab.url)) continue;
    const key = copyKey(tab.workspaceId, tab.windowId, tab.url);
    copies.set(key, (copies.get(key) ?? 0) + 1);
  }
  const index = { copies, workspacesByUrl: workspacesByUrl(sidebarTabs) };
  if (!byPanels) {
    byPanels = new WeakMap();
    indexCache.set(byId, byPanels);
  }
  byPanels.set(panels, index);
  return index;
}

/** How many sidebar tabs of its workspace and window show this tab's URL, itself included; 0
 * when it has no duplicate (or is a panel, a blank page or unknown). */
export function duplicateCopies(byId: TabsById, panels: PanelsByWorkspace, tabId: number): number {
  const tab = byId[tabId];
  if (!tab || !isSidebarTab(tab, panels) || !isDedupableUrl(tab.url)) return 0;
  const copies =
    sidebarTabIndex(byId, panels).copies.get(copyKey(tab.workspaceId, tab.windowId, tab.url)) ?? 0;
  return copies > 1 ? copies : 0;
}

/** The ids of the other regular workspaces, any window, with a sidebar tab showing this tab's URL,
 * in `orderedWorkspaceIds` order. Workspaces of closed windows are not in the mirror. */
export function otherWorkspaceIdsOfTab(
  byId: TabsById,
  panels: PanelsByWorkspace,
  orderedWorkspaceIds: readonly string[],
  tabId: number,
): string[] {
  const tab = byId[tabId];
  if (!tab || !isSidebarTab(tab, panels)) return [];
  return otherWorkspaceIds(
    sidebarTabIndex(byId, panels).workspacesByUrl,
    tab.url,
    tab.workspaceId,
    orderedWorkspaceIds,
  );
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

/** How many tabs closing this sidebar's duplicates would close. */
export function useDuplicateCloseCount(
  workspaceId: string | null,
  windowId?: number | null,
): number {
  const groups = useDuplicateGroups(workspaceId, windowId);
  return groups.reduce((sum, group) => sum + group.close.length, 0);
}

/** Row hook: `duplicateCopies` for one tab. */
export function useTabDuplicateCopies(tabId: number): number {
  const panels = usePanelsStore((s) => s.byWorkspace);
  return useTabsStore((s) => duplicateCopies(s.byId, panels, tabId));
}

/** Row hook: the other regular workspaces with this tab's URL, in workspace order. Not gated by
 * `showTabsInOtherSpaces`, so the on-demand list can use it too. */
export function useTabOtherWorkspaces(tabId: number): Workspace[] {
  const panels = usePanelsStore((s) => s.byWorkspace);
  const order = useWorkspacesStore(
    useShallow((s) => s.orderedIds.filter((id) => s.byId[id] && !s.byId[id].private)),
  );
  const ids = useTabsStore(useShallow((s) => otherWorkspaceIdsOfTab(s.byId, panels, order, tabId)));
  return useWorkspacesStore(useShallow((s) => ids.flatMap((id) => s.byId[id] ?? [])));
}

/** The `showTabsInOtherSpaces` setting; false until settings arrive. */
export function useShowTabsInOtherSpaces(): boolean {
  return useSettingsStore((s) => s.current?.showTabsInOtherSpaces ?? false);
}
