// Bento Tools — background entry point.
//
// Owns the persistent state: tab registry, future workspace store, future
// keyboard registry. Accepts long-lived ports from bento-shell, sends an
// initial snapshot + tools/booted Event, then streams batched deltas.

import { forgetDuplicateCloses, handle } from './messaging/protocol-handler';
import { createShellActionIntake, createWindowRegistry } from './messaging/shell-action-intake';
import { TabRegistry } from './tabs/TabRegistry';
import type { WindowClosingTabSnapshot } from './tabs/TabRegistry';
import {
  bentoTabMoves,
  createAdoptionGate,
  moveWorkspaceTabsToWindow,
  releaseAdoptedTab,
  settleWorkspaceTabs,
  tabsToAdopt,
} from './tabs/AdoptedTab';
import { wasHandedOver } from './tabs/Handover';
import { createCreatedTabs, readTabSessionValueWithRetries } from './tabs/CreatedTab';
import { afterTabRemoved, createWindowHandoffGuard } from './workspaces/EmptiedWorkspace';
import { openWorkspaceFirstTabOnce } from './workspaces/FirstTab';
import { persistFirstLaunchWorkspace } from './workspaces/FirstLaunchMarkers';
import {
  createActivationGenerations,
  hasSelectedWorkspaceTab,
  isActivationCurrent,
  selectTabIfCurrent,
  selectThenEmitPanels,
} from './workspaces/ActivationGuard';
import { panelToPromoteAfterDetach } from './panels/PanelPromotion';
import { dropRemovedTabFromPanels } from './panels/RemovedTab';
import { SleepPolicy } from './tabs/SleepPolicy';
import { createBrowserStartup } from './tabs/BrowserStartup';
import { WorkspaceStore } from './workspaces/WorkspaceStore';
import { isEphemeralWorkspaceId } from './workspaces/ephemeral';
import { adoptPrivateTabs, joinPrivateWorkspace } from './workspaces/privateTabs';
import { SettingsStore } from './settings/SettingsStore';
import { createChromeColorModeSignal } from './settings/ChromeColorModeSignal';
import { PanelStore } from './panels/PanelStore';
import { createAddPanelMarkerHandler } from './panels/AddPanelGrant';
import type { AddPanelGrant } from './panels/AddPanelGrant';
import { createPanelsSyncScheduler } from './panels/PanelsSyncScheduler';
import { planPanelRestore } from './panels/PanelRestore';
import { createPanelMarkerSync } from './panels/PanelMarkerSync';
import {
  parkedWorkspacesToDiscard,
  planWorkspaceParking,
  type ParkedWorkspaceTab,
} from './panels/ParkedWorkspace';
import { restoreParkedEntries } from './panels/ParkedRestore';
import { PinnedPanelsStore } from './pinnedPanels/PinnedPanelsStore';
import { TabFolderStore } from './tabFolders/TabFolderStore';
import { SavedPanelsStore } from './saved-panels/SavedPanelsStore';
import { PlacesBookmarksStore } from './places/PlacesBookmarksStore';
import { followBookmarksSetting } from './places/followBookmarksSetting';
import { BackupStore } from './backup/BackupStore';
import {
  clearDevtoolsPanelMarker,
  clearPanelMarker,
  readDevtoolsPanelMarker,
  readPanelMarker,
  readPanelMarkerWithRetries,
} from './panels/SessionMarker';
import { KeyRegistry } from './keyboard/KeyRegistry';
import { applyBootDefaultSearchEngine } from './privacy/BootSearchDefault';
import { applyPrivacyLevel } from './privacy/ProtectionLevels';
import { seedBootPrivacyLevel } from './privacy/BootPrivacyDefault';
import type { BentoSettings, Event, PinnedPanelDelta } from '@shared/protocol';
import { uiScaleFactor } from '@shared/ui-scale';
import { isAuthorizedShellPort } from './messaging/external-port-auth';
import { SettingsDomainService } from './settings-domain/SettingsDomainService';
import { createSettingsClientTransport } from './settings-domain/SettingsClientTransport';
import { BentoMutationCoordinator } from './mutations/BentoMutationCoordinator';
import { OperationRegistry } from './settings-domain/OperationRegistry';
import { GraphOperationJournal, GraphOperationRecovery } from './replacement/GraphOperationJournal';
import { PrivacyMutationService } from './privacy/PrivacyMutationService';
import {
  audienceMessage,
  partitionTabDeltas,
  sendWorkspaceEvent,
  type Audience,
} from './messaging/audience';

const tabs = new TabRegistry();
const workspaces = new WorkspaceStore();
// Windows that exist before startup has settled never adopt unassigned tabs: those may be
// restored tabs whose session values are not read yet (see tabs/AdoptedTab.ts).
const adoptionGate = createAdoptionGate();
browser.windows.onCreated.addListener((win) => {
  if (typeof win.id === 'number') adoptionGate.noteWindow(win.id);
});
const windowHandoff = createWindowHandoffGuard();
const settings = new SettingsStore();
const panels = new PanelStore();
const pinnedPanels = new PinnedPanelsStore({
  getPanelKey: (workspaceId, tabId) => panels.getPanelKey(workspaceId, tabId),
});
const tabFolders = new TabFolderStore();
const savedPanels = new SavedPanelsStore();
// Started and stopped with the Bookmarks manager setting (followBookmarksSetting below); while it
// is off the store reads nothing and refuses every `bookmarks/*` action.
const bookmarks = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => savedPanels.folderGuid });
const backup = new BackupStore({ workspaces, tabs, panels, pinnedPanels, settings, savedPanels });
const mutationCoordinator = new BentoMutationCoordinator();
const operationRegistry = new OperationRegistry();
const graphJournal = new GraphOperationJournal();
const privacyMutations = new PrivacyMutationService(settings);
const graphRecovery = new GraphOperationRecovery({
  journal: graphJournal,
  operations: operationRegistry,
  workspaces,
  tabs,
  panels,
  pinnedPanels,
  settings,
  savedPanels,
  privacyMutations,
});

tabs.onDeltas(() => mutationCoordinator.noteExternalGraphChange());
workspaces.onDeltas(() => mutationCoordinator.noteExternalGraphChange());
pinnedPanels.onDeltas(() => mutationCoordinator.noteExternalGraphChange());

function setPinnedPanelTabPinned(tabId: number, pinned: boolean, label: string): void {
  if (!Number.isFinite(tabId) || tabId < 0) return;
  void browser.tabs.update(tabId, { pinned }).catch((err) => {
    if (String(err).includes('Invalid tab ID')) return;
    console.warn(`[bento-tools] ${label} failed:`, tabId, err);
  });
}

function syncUnderlyingPinnedPanelTabs(deltas: PinnedPanelDelta[]): void {
  for (const delta of deltas) {
    if (delta.kind === 'added') {
      setPinnedPanelTabPinned(delta.entry.tabId, true, 'pinned-panel tab pin');
      continue;
    }
    if (delta.kind === 'removed') {
      setPinnedPanelTabPinned(delta.tabId, false, 'pinned-panel tab unpin');
    }
  }
}

pinnedPanels.onDeltas(syncUnderlyingPinnedPanelTabs);

const preferredActivationTabByWorkspace = new Map<string, number>();

function preferredActivationKey(workspaceId: string, windowId: number | null): string {
  return `${windowId ?? 'global'}:${workspaceId}`;
}

function preferWorkspaceActivationTab(
  workspaceId: string,
  tabId: number,
  windowId?: number | null,
): void {
  preferredActivationTabByWorkspace.set(
    preferredActivationKey(workspaceId, typeof windowId === 'number' ? windowId : null),
    tabId,
  );
}

function takePreferredWorkspaceActivationTab(
  workspaceId: string,
  windowId: number | null,
): number | undefined {
  const key = preferredActivationKey(workspaceId, windowId);
  const tabId = preferredActivationTabByWorkspace.get(key);
  preferredActivationTabByWorkspace.delete(key);
  return tabId;
}

// Entries are keyed "<windowId|global>:<workspaceId>" (the window part never
// contains a colon). Drop the ones a removed workspace or closed window can no
// longer consume.
function prunePreferredActivationTabs(
  shouldDrop: (windowKey: string, workspaceId: string) => boolean,
): void {
  for (const key of preferredActivationTabByWorkspace.keys()) {
    const split = key.indexOf(':');
    if (shouldDrop(key.slice(0, split), key.slice(split + 1))) {
      preferredActivationTabByWorkspace.delete(key);
    }
  }
}

async function sweepStaleFolderIds(): Promise<void> {
  const snapshot = tabs.snapshot();
  for (const tab of snapshot) {
    if (!tab.folderId) continue;
    if (tabFolders.has(tab.folderId)) continue;
    await tabs.setFolder(tab.id, null);
  }
}

async function sweepRestoredDevtoolsPanels(): Promise<void> {
  const liveTabs = await browser.tabs.query({});
  for (const tab of liveTabs) {
    if (typeof tab.id !== 'number') continue;
    const isDevtoolsUrl = tab.url?.startsWith('about:devtools-toolbox');
    const hasMarker = await readDevtoolsPanelMarker(tab.id);
    if (!isDevtoolsUrl && !hasMarker) continue;
    await tabs.markClosing(tab.id);
    pinnedPanels.removeForTab(tab.id);
    void clearPanelMarker(tab.id);
    void clearDevtoolsPanelMarker(tab.id);
    browser.tabs
      .remove(tab.id)
      .catch((err) =>
        console.warn('[bento-tools] restored devtools panel sweep failed:', tab.id, err),
      );
  }
}

function closeDevtoolsPanelTabs(tabIds: Iterable<number>, label: string): void {
  for (const tabId of new Set(tabIds)) {
    void tabs.markClosing(tabId);
    pinnedPanels.removeForTab(tabId);
    void clearPanelMarker(tabId);
    void clearDevtoolsPanelMarker(tabId);
    browser.tabs
      .remove(tabId)
      .catch((err) => console.warn(`[bento-tools] ${label} failed:`, tabId, err));
  }
}

// Push contentColorMode to Firefox's prefers-color-scheme content
// override. Tracked separately from uiColorMode (which only affects
// Bento's chrome + shell) so users can keep e.g. light pages on a dark
// chrome. ColorModePref is now 'light' | 'dark' only — pass straight
// through to Firefox's overrideContentColorScheme API. Re-applied on
// every settings change so a fresh launch with persisted overrides
// reaches the right state without the user having to re-toggle.
let lastAppliedContentColorMode: BentoSettings['contentColorMode'] | null = null;
async function applyContentColorMode(mode: BentoSettings['contentColorMode']): Promise<void> {
  if (lastAppliedContentColorMode === mode) return;
  lastAppliedContentColorMode = mode;
  try {
    await browser.browserSettings.overrideContentColorScheme.set({ value: mode });
  } catch (err) {
    console.warn('[bento-tools] overrideContentColorScheme failed:', err);
  }
}

// Scales the whole window by the saved `uiScale`. The experiment owns the work: it multiplies the
// factor by the display's own size for Firefox's absolute layout.css.devPixelsPerPx, clears the
// pref at 1, and re-reads the display as windows move (theming.md, "Interface scale").
async function applyUiScale(scale: BentoSettings['uiScale']): Promise<void> {
  try {
    await browser.bentoPrivacy.applyUiScale(uiScaleFactor(scale));
  } catch (err) {
    console.warn('[bento-tools] applyUiScale failed:', err);
  }
}

// uBlock Origin is installed by Firefox from the app's distribution folder, so the user can remove
// it. The experiment allows it in private windows once per profile, on the first start; every later
// start returns at once, which keeps a switch-off or a removal in about:addons.
async function allowUBlockInPrivateWindows(): Promise<void> {
  try {
    await browser.bentoPrivacy.grantUBlockPrivateAccess();
  } catch (err) {
    console.warn('[bento-tools] uBlock Origin private window access failed:', err);
  }
}

// Set of currently-connected shell document ports. Tools can broadcast
// events to all of them — needed for tools-initiated UI events like
// ui/openCommandPalette (fired by the global Cmd+K shortcut). Per-port
// state-delta sends still happen inside the onConnect handler closure.
const connectedPorts = new Set<browser.runtime.Port>();
function broadcastEvent(event: Event): void {
  for (const port of connectedPorts) {
    try {
      port.postMessage(event);
    } catch (err) {
      console.warn('[bento-tools] broadcast failed:', err);
    }
  }
}

/** Like broadcastEvent, to one audience of shell documents only. */
function broadcastAudience(audience: Audience, event: Event): void {
  for (const port of connectedPorts) {
    try {
      port.postMessage(audienceMessage(audience, event));
    } catch (err) {
      console.warn('[bento-tools] audience broadcast failed:', err);
    }
  }
}

// ---- Private windows -------------------------------------------------------
// Each private window gets a temporary "Private" workspace (WorkspaceStore keeps
// it in memory only). Its tabs belong to it, its events reach that window's
// documents only (broadcastAudience), and it is discarded with the window.

/** A window announced as private: make its workspace and adopt tabs it already has. */
function adoptPrivateWindow(windowId: number): void {
  workspaces.ensurePrivate(windowId);
  adoptPrivateTabs(workspaces, tabs, windowId);
}

/** Gives a private window's documents their state: its tabs, its Private workspace,
 * and its panels. Nothing of the regular workspaces is in it. */
function syncPrivateWindow(windowId: number): void {
  void bootReady.then(() => {
    adoptPrivateWindow(windowId);
    const workspace = workspaces.privateWorkspaceOf(windowId);
    if (!workspace) return;
    const audience = { privateWindowId: windowId };
    const snapshot = workspaces.snapshotForPrivateWindow(windowId);
    broadcastAudience(audience, { type: 'tabs/snapshot', tabs: tabs.snapshotPrivate(windowId) });
    broadcastAudience(audience, {
      type: 'workspaces/snapshot',
      workspaces: snapshot.workspaces,
      activeId: snapshot.activeId,
      activeIdByWindow: snapshot.activeIdByWindow,
    });
    broadcastAudience(audience, { type: 'pinnedPanels/snapshot', entries: [] });
    broadcastAudience(audience, { type: 'tabFolders/snapshot', folders: [] });
    void emitPanelsSync(workspace.id);
  });
}

/** The window closed: drop everything its Private workspace held. */
function discardPrivateWindow(windowId: number): void {
  const workspace = workspaces.forgetPrivateWindow(windowId);
  if (!workspace) return;
  panels.removeWorkspace(workspace.id);
  lastActiveTabByWorkspace.delete(workspace.id);
  prunePreferredActivationTabs((_windowKey, workspaceId) => workspaceId === workspace.id);
}

const PARKED_WORKSPACE_TABS_STORAGE_KEY = 'bento.parkedWorkspaceTabs';
const IMPORT_PINNED_PANEL_SESSION_KEY = 'bento.importPinnedPanel';
const SESSION_READ_RETRY_DELAY_MS = 50;

let parkedWorkspaceTabs = new Map<string, ParkedWorkspaceTab[]>();

async function loadParkedWorkspaceTabs(): Promise<void> {
  try {
    const raw = (await browser.storage.local.get(PARKED_WORKSPACE_TABS_STORAGE_KEY)) as Record<
      string,
      unknown
    >;
    const stored = raw[PARKED_WORKSPACE_TABS_STORAGE_KEY];
    if (!stored || typeof stored !== 'object') return;
    const next = new Map<string, ParkedWorkspaceTab[]>();
    for (const [workspaceId, value] of Object.entries(stored as Record<string, unknown>)) {
      if (!Array.isArray(value)) continue;
      const entries: ParkedWorkspaceTab[] = [];
      for (const item of value) {
        if (!item || typeof item !== 'object') continue;
        const tab = item as Partial<ParkedWorkspaceTab>;
        if (typeof tab.url !== 'string' || tab.url.length === 0) continue;
        entries.push({
          url: tab.url,
          title: typeof tab.title === 'string' ? tab.title : '',
          customTitle: typeof tab.customTitle === 'string' ? tab.customTitle : undefined,
          pinned: tab.pinned === true,
          index:
            typeof tab.index === 'number' && Number.isFinite(tab.index)
              ? tab.index
              : entries.length,
        });
      }
      if (entries.length > 0) next.set(workspaceId, entries);
    }
    parkedWorkspaceTabs = next;
  } catch (err) {
    console.warn('[bento-tools] parked workspace tabs load failed:', err);
  }
}

function persistParkedWorkspaceTabs(): void {
  const payload: Record<string, ParkedWorkspaceTab[]> = {};
  for (const [workspaceId, entries] of parkedWorkspaceTabs) {
    if (entries.length > 0) payload[workspaceId] = entries;
  }
  const op =
    Object.keys(payload).length > 0
      ? browser.storage.local.set({ [PARKED_WORKSPACE_TABS_STORAGE_KEY]: payload })
      : browser.storage.local.remove(PARKED_WORKSPACE_TABS_STORAGE_KEY);
  void op.catch((err) => console.warn('[bento-tools] parked workspace tabs save failed:', err));
}

function takeParkedWorkspaceTabs(workspaceId: string): ParkedWorkspaceTab[] {
  const entries = parkedWorkspaceTabs.get(workspaceId) ?? [];
  if (entries.length > 0) {
    parkedWorkspaceTabs.delete(workspaceId);
    persistParkedWorkspaceTabs();
  }
  return entries;
}

// Puts back what a superseded restore did not start, ahead of anything parked for the workspace
// since, so the next activation restores it.
function returnParkedWorkspaceTabs(workspaceId: string, entries: ParkedWorkspaceTab[]): void {
  parkedWorkspaceTabs.set(workspaceId, [
    ...entries,
    ...(parkedWorkspaceTabs.get(workspaceId) ?? []),
  ]);
  persistParkedWorkspaceTabs();
}

// At a browser start Firefox has already restored the tabs of every window that came back, so
// the lists parked for their workspaces at quit would only open each tab a second time. Only a
// real start may drop them (`browserStarted`): when bento-tools reloads under a running browser,
// a surviving window can hold tabs a closed window handed over while the list still holds the tab
// that window could not move, so the lists stay and replay on activation as before.
function discardParkedTabsOfRestoredWorkspaces(
  restoredWindowIds: ReadonlySet<number>,
  browserStarted: boolean,
): void {
  const discard = parkedWorkspacesToDiscard(
    parkedWorkspaceTabs.keys(),
    tabs.snapshot().filter((tab) => !tabs.isClosing(tab.id) && !tabs.isPrivate(tab.id)),
    restoredWindowIds,
    browserStarted,
  );
  for (const workspaceId of discard) parkedWorkspaceTabs.delete(workspaceId);
  if (discard.length > 0) persistParkedWorkspaceTabs();
}

function parkTabsForClosingWindow(windowId: number, closingTabs: WindowClosingTabSnapshot[]): void {
  const byWorkspace = new Map<string, WindowClosingTabSnapshot[]>();
  for (const tab of closingTabs) {
    if (!tab.workspaceId) continue;
    const existing = byWorkspace.get(tab.workspaceId) ?? [];
    existing.push(tab);
    byWorkspace.set(tab.workspaceId, existing);
  }

  for (const [workspaceId, workspaceTabs] of byWorkspace) {
    // A private window's Private workspace is discarded with its window, never parked.
    if (isEphemeralWorkspaceId(workspaceId)) continue;
    // Private tabs are never parked; panel slots without a URL are omitted
    // from the persisted layout.
    const panelTabIds = new Set(panels.getPanels(workspaceId));
    const { urlByTabId, sidebarTabs, keepPanelLayout } = planWorkspaceParking({
      workspaceTabs,
      panelTabIds,
      tabsNow: tabs.snapshot(),
      windowId,
      isPrivate: (id) => tabs.isPrivate(id),
    });
    // Panels that moved to another window with the workspace keep their layout.
    const parkedPanels = keepPanelLayout
      ? false
      : panels.parkWorkspaceWithResolvedUrls(workspaceId, (tabId) => urlByTabId.get(tabId));

    const hadParkedSidebarTabs = parkedWorkspaceTabs.has(workspaceId);
    if (sidebarTabs.length > 0) {
      parkedWorkspaceTabs.set(workspaceId, sidebarTabs);
    } else {
      parkedWorkspaceTabs.delete(workspaceId);
    }
    if (sidebarTabs.length > 0 || parkedPanels || hadParkedSidebarTabs)
      persistParkedWorkspaceTabs();
  }

  workspaces.forgetWindow(windowId);
}

// `stillCurrent` is asked before each entry is restored: restoring awaits tab reads and creates,
// and the window may move to another workspace meanwhile. A superseded restore opens and selects
// nothing more and leaves the entries it did not start in the parked list (`restoreParkedEntries`).
async function restoreParkedTabsForWorkspace(
  workspaceId: string,
  targetWindowId: number | null,
  stillCurrent: () => boolean = () => true,
): Promise<boolean> {
  const parked = takeParkedWorkspaceTabs(workspaceId).sort((a, b) => a.index - b.index);
  if (parked.length === 0) return false;

  const { restored, unrestored } = await restoreParkedEntries({
    workspaceId,
    targetWindowId,
    parked,
    tabs,
    stillCurrent,
    findOwningWindow: (id) => workspaces.findOwningWindow(id),
  });
  if (unrestored.length > 0) returnParkedWorkspaceTabs(workspaceId, unrestored);
  return restored;
}

// Session markers of the panels, and the layout keys the restored ones carried until their
// persisted entries are bound (`restorePanelsForWorkspace`); see `createPanelMarkerSync`.
const markerSync = createPanelMarkerSync(panels);
// A panel the user closes before its workspace's entries are applied leaves them too; a window
// closing takes its tabs away and keeps them (`PanelMarkerSync.tabRemoved`).
browser.tabs.onRemoved.addListener((tabId, removeInfo) => markerSync.tabRemoved(tabId, removeInfo));

// Restore a workspace's panels from URLs persisted across the last
// shutdown. Idempotent: takePersistedUrls clears the entry on first call,
// so subsequent activations of the same workspace are no-ops.
//
// Entry → tabId matching (`planPanelRestore`): an entry binds to the
// panel Firefox already restored through its session marker when the
// marker carries the entry's panelKey, even when that panel's URL cannot
// be read yet (a pinned panel reports about:blank until SessionStore sets
// its saved address) or has changed, so the slot is never opened a second
// time and no sidebar tab can take it. Entries left over bind by exact URL, panels before
// sidebar tabs; a marker written before keys existed has no key and
// matches only this way. Only an entry with no tab at all (Firefox
// sessionstore lost it, or the panel was closed at shutdown) opens a new
// tab with the URL, assigned to the workspace. Either way, each entry
// becomes a tabId in the panels list. A marker panel no entry binds to
// keeps a slot at the end of the strip (`PanelStore.restorePersistedLayout`).
//
// Multi-workspace restore is lazy: only the active workspace restores at
// boot. Inactive workspaces restore on first activation (see
// workspaces.onDeltas handler). A profile with 20 workspaces × 5 panels
// each shouldn't pay the URL→tab matching cost up front.
async function restorePanelsForWorkspace(
  workspaceId: string,
  targetWindowId: number | null = null,
): Promise<void> {
  const persisted = panels.takePersistedWorkspace(workspaceId);
  const entries = persisted?.entries;
  if (!persisted || !entries || entries.length === 0) {
    // No panels to restore, but the workspace might still have pending
    // pinned-panel entries waiting. Drop those — the panels they
    // depended on are gone (no persistence), so the pins can't bind.
    pinnedPanels.recoverTabIdsAfterPanelRestore(workspaceId, new Map());
    return;
  }
  // Tabs eligible for matching: this workspace's existing tabs.
  const wsTabs = tabs.snapshot().filter((t) => t.workspaceId === workspaceId);
  // TabSnapshot normally carries the URL. Keep a live fallback for any candidate
  // whose URL is unavailable in the snapshot.
  const tabUrls = new Map<number, string>();
  for (const t of wsTabs) {
    if (t.url) {
      tabUrls.set(t.id, t.url);
      continue;
    }
    try {
      const live = await browser.tabs.get(t.id);
      if (live.url) tabUrls.set(t.id, live.url);
    } catch {
      /* tab gone */
    }
  }
  // URL → tabId map for the pinned-panel restorer below. Built up as
  // each persisted panel entry is reconciled, so a pin whose URL
  // matches a panel created mid-restore (no existing tab — see
  // tabs.create branch) also rebinds correctly.
  const urlToTabId = new Map<string, number>();
  const panelKeyToTabId = new Map<string, number>();

  // No existing tab — open one. active:false so panel restoration
  // doesn't yank focus from the user's current tab.
  const openTabForUrl = async (url: string): Promise<number | null> => {
    try {
      const created = await browser.tabs.create({
        url,
        active: false,
        ...(targetWindowId !== null ? { windowId: targetWindowId } : {}),
      });
      if (typeof created.id === 'number') {
        await tabs.assignWorkspaceEagerly(created.id, workspaceId);
        return created.id;
      }
    } catch (err) {
      console.warn('[bento-tools] panel restore: tabs.create failed for', url, err);
    }
    return null;
  };

  const layoutPanels = panels
    .getPanels(workspaceId)
    .map((tabId) => ({ tabId, panelKey: markerSync.capturedKey(tabId) }));
  const plan = planPanelRestore(
    entries,
    wsTabs.map((t) => ({ id: t.id, url: tabUrls.get(t.id) })),
    layoutPanels,
  );
  for (const { entry, tabId } of plan) {
    const url = entry.url;
    const matchedId = tabId ?? (await openTabForUrl(url));
    if (matchedId !== null) {
      panelKeyToTabId.set(entry.panelKey, matchedId);
      urlToTabId.set(url, matchedId);
      // Re-apply the persisted width so chrome's reconcile sees a width
      // in the panels/sync payload and applies it to the panel element.
      if (typeof entry.widthPx === 'number' && entry.widthPx > 0) {
        panels.setWidth(matchedId, entry.widthPx);
      }
      if (entry.headerHidden === true) {
        panels.setHeaderHidden(matchedId, true);
      }
    }
  }
  panels.restorePersistedLayout(workspaceId, persisted.layout, panelKeyToTabId);
  markerSync.releaseKeys(layoutPanels.map(({ tabId }) => tabId));
  // The layout is final now: give every panel's marker the key and slot it has in it.
  syncPanelMarkersForWorkspace(workspaceId);
  // Restore pinned-panel bindings for this workspace now that we know
  // which URLs map to which live tabIds. Pins whose URL doesn't match
  // any restored panel are dropped — the panel they referred to is
  // gone, so there's nothing to pin.
  pinnedPanels.recoverTabIdsAfterPanelRestore(workspaceId, { panelKeyToTabId, urlToTabId });
  // Broadcast even when this workspace isn't currently active —
  // emitPanelsSync gates on activeId so the call is cheap. When the
  // workspace IS active (boot path or just-activated lazy path),
  // chrome reconciles the panel strip. Awaited so the boot path
  // doesn't return until the shell has had a chance to process the
  // broadcast — without this, downstream boot code (or onConnect's
  // bootReady await) can race ahead and the panels/sync gets dropped
  // when the addon-upgrade-mid-init kills the bg port.
  await emitPanelsSyncNow(workspaceId);
}

async function restorePanelsFromSessionMarkersAtBoot(): Promise<Set<string>> {
  const restoredWorkspaceIds = new Set<string>();
  const candidateTabs = tabs
    .snapshot()
    .filter(
      (tab) => !tabs.isClosing(tab.id) && panels.findWorkspacesContainingTab(tab.id).length === 0,
    );
  const markedTabs = await readPanelMarkersForTabsWithRetries(candidateTabs);

  markedTabs.sort((a, b) => {
    const byWorkspace = a.marker.workspaceId.localeCompare(b.marker.workspaceId);
    if (byWorkspace) return byWorkspace;
    const byRootIndex = a.marker.rootIndex - b.marker.rootIndex;
    if (byRootIndex) return byRootIndex;
    return a.tab.index - b.tab.index;
  });

  for (const { tab, marker } of markedTabs) {
    const restoredTab = await browser.tabs.get(tab.id).catch(() => null);
    const restoredWindowId =
      typeof restoredTab?.windowId === 'number' && restoredTab.windowId >= 0
        ? restoredTab.windowId
        : null;
    if (!workspaces.has(marker.workspaceId)) {
      await workspaces
        .adoptImportedWorkspacesFromSession(restoredWindowId)
        .catch((err) => console.warn('[bento-tools] imported workspace adoption failed:', err));
    }
    const workspace = workspaces.snapshot().workspaces.find((w) => w.id === marker.workspaceId);
    if (!workspace) {
      void clearPanelMarker(tab.id);
      continue;
    }

    markerSync.captureKey(tab.id, marker);
    tabs.assignWorkspaceEagerly(tab.id, marker.workspaceId);
    const alreadyPanel = panels.findWorkspacesContainingTab(tab.id).includes(marker.workspaceId);
    const inserted =
      alreadyPanel || panels.insertAtRestoreLocation(marker.workspaceId, tab.id, marker);
    if (!inserted) continue;

    const defaultWidth = settings.snapshot().defaultPanelWidthPx;
    if (!alreadyPanel && defaultWidth > 0) {
      panels.setWidth(tab.id, defaultWidth);
    }

    const importedPinMarker = await readTabSessionValueWithRetries(
      tab.id,
      IMPORT_PINNED_PANEL_SESSION_KEY,
    );
    const hasDevtoolsMarker = await readDevtoolsPanelMarker(tab.id);
    if ((marker.pinnedPanel === true || importedPinMarker === true) && !hasDevtoolsMarker) {
      pinnedPanels.add(marker.workspaceId, tab.id);
    }
    if (importedPinMarker !== undefined) {
      void browser.sessions
        .removeTabValue(tab.id, IMPORT_PINNED_PANEL_SESSION_KEY)
        .catch((err) =>
          console.warn('[bento-tools] imported pinned-panel marker cleanup failed:', err),
        );
    }
    restoredWorkspaceIds.add(marker.workspaceId);
  }

  for (const workspaceId of restoredWorkspaceIds) {
    syncPanelMarkersForWorkspace(workspaceId);
    await emitPanelsSyncNow(workspaceId);
  }

  return restoredWorkspaceIds;
}

async function readPanelMarkersForTabsWithRetries(
  candidateTabs: Array<ReturnType<TabRegistry['snapshot']>[number]>,
  attempts = 8,
): Promise<
  Array<{
    tab: ReturnType<TabRegistry['snapshot']>[number];
    marker: NonNullable<Awaited<ReturnType<typeof readPanelMarker>>>;
  }>
> {
  const remaining = new Map(candidateTabs.map((tab) => [tab.id, tab]));
  const markedTabs: Array<{
    tab: ReturnType<TabRegistry['snapshot']>[number];
    marker: NonNullable<Awaited<ReturnType<typeof readPanelMarker>>>;
  }> = [];

  for (let i = 0; i < attempts && remaining.size > 0; i++) {
    const reads = await Promise.all(
      Array.from(remaining.values()).map(async (tab) => ({
        tab,
        marker: await readPanelMarker(tab.id),
      })),
    );
    for (const { tab, marker } of reads) {
      if (!marker) continue;
      remaining.delete(tab.id);
      markedTabs.push({ tab, marker });
    }
    if (remaining.size > 0 && i < attempts - 1) {
      await new Promise((resolve) => setTimeout(resolve, SESSION_READ_RETRY_DELAY_MS));
    }
  }

  return markedTabs;
}

// Resolve a workspace's panel tabIds to {tabId, url} entries and broadcast
// to all connected shells. Each shell forwards the snapshot to chrome via
// title-IPC; chrome reconciles its panel strip. Only the ACTIVE workspace's
// panels render — emitting for an inactive workspace is wasted work.
//
// This is the immediate emit. Boot/restore paths that must not continue
// before the broadcast has gone out await it directly; everything else goes
// through the coalescing `emitPanelsSync` below.
type PanelsSyncOptions = {
  scrollToPanelTabId?: number;
  scrollToPanelReveal?: 'full' | 'right-edge';
  windowId?: number;
};

async function emitPanelsSyncNow(
  workspaceId: string,
  options: PanelsSyncOptions = {},
): Promise<void> {
  // The audience is fixed before the reads below await: a Private workspace's window can
  // close meanwhile, and a lookup after the await would then call its panels regular.
  await sendWorkspaceEvent(
    workspaces,
    workspaceId,
    () => buildPanelsSync(workspaceId, options),
    broadcastAudience,
  );
}

async function buildPanelsSync(
  workspaceId: string,
  options: PanelsSyncOptions,
): Promise<Event | null> {
  // No active-workspace gate. Sidebar's tab-list filter
  // (useWorkspaceTabIds) needs panel ids for EVERY workspace so the
  // workspace-switch slide animation can render the new pane with
  // the correct panel filter from frame 1, not after panels/sync
  // arrives a frame later. Chrome's title-IPC forward in
  // useToolsPort gates on activeId so only the active workspace's
  // panels reach the chrome reconciler.
  const tabIds = panels.getVisiblePanelIds(workspaceId);
  const resolved = await Promise.all(
    tabIds.map((id) =>
      browser.tabs
        .get(id)
        .then((tab) => {
          const widthPx = panels.getWidth(id);
          const entry: {
            tabId: number;
            url: string;
            title: string;
            favIconUrl: string;
            audible: boolean;
            muted: boolean;
            discarded: boolean;
            widthPx?: number;
            headerHidden?: boolean;
          } = {
            tabId: id,
            url: tab.url ?? '',
            title: tab.title ?? '',
            favIconUrl: tab.favIconUrl ?? '',
            audible: tab.audible ?? false,
            muted: tab.mutedInfo?.muted ?? false,
            discarded: tab.discarded ?? false,
          };
          if (typeof widthPx === 'number' && widthPx > 0) entry.widthPx = widthPx;
          if (panels.getHeaderHidden(id)) entry.headerHidden = true;
          return entry;
        })
        .catch(() => null),
    ),
  );
  const valid = resolved.filter(
    (
      p,
    ): p is {
      tabId: number;
      url: string;
      title: string;
      favIconUrl: string;
      audible: boolean;
      muted: boolean;
      discarded: boolean;
      widthPx?: number;
      headerHidden?: boolean;
    } => p !== null,
  );
  const validPanelIds = new Set(valid.map((panel) => panel.tabId));
  const missingPanelIds = tabIds.filter((id) => !validPanelIds.has(id));
  if (missingPanelIds.length > 0) {
    for (const id of missingPanelIds) {
      panels.remove(workspaceId, id);
    }
    syncPanelMarkersForWorkspace(workspaceId);
    await emitPanelsSyncNow(workspaceId, options);
    return null;
  }
  const mainWidthPx = panels.getMainWidth(workspaceId);
  const defaultPanelWidthPx = settings.snapshot().defaultPanelWidthPx;
  const stripScrollLeft = panels.getStripScroll(workspaceId);
  const themeId = workspaces.snapshot().workspaces.find((w) => w.id === workspaceId)?.themeId;
  const pinnedTabIdsInWorkspace = pinnedPanels.entriesForWorkspace(workspaceId);
  // Saved-panel count is GLOBAL (not workspace-scoped) but rides on this
  // event because chrome already polls BENTO_PANELS and needs the count
  // to size the Add-panel trailer's inline favicon row. Always include
  // when the store has initialized (zero counts matter — chrome shrinks
  // the trailer back to its base width when the user empties the folder).
  const savedPanelItems = savedPanels.list();
  const savedPanelCount = savedPanelItems.length;

  const event: {
    type: 'panels/sync';
    workspaceId: string;
    windowId?: number;
    themeId?: string;
    panels: typeof valid;
    mainWidthPx?: number;
    defaultPanelWidthPx?: number;
    stripScrollLeft?: number;
    pinnedTabIdsInWorkspace?: number[];
    savedPanelCount?: number;
    savedPanelItems?: typeof savedPanelItems;
    devtoolsPairs?: ReturnType<typeof panels.getDevtoolsLinks>;
    scrollToPanelTabId?: number;
    scrollToPanelReveal?: 'full' | 'right-edge';
    layout: ReturnType<typeof panels.getPanelLayoutSync>;
    panelStatusByTabId: ReturnType<typeof panels.getPanelStatusMap>;
  } = {
    type: 'panels/sync',
    workspaceId,
    // Preserve any explicit raw workspace id on the event; shell/chrome
    // presentation boundaries resolve unknown ids to Default without
    // mutating storage. Undefined still has an explicit Default hint.
    themeId: themeId ?? 'default',
    panels: valid,
    savedPanelCount,
    savedPanelItems,
    devtoolsPairs: panels.getDevtoolsLinks(workspaceId),
    layout: panels.getPanelLayoutSync(workspaceId),
    panelStatusByTabId: panels.getPanelStatusMap(workspaceId),
  };
  if (typeof mainWidthPx === 'number' && mainWidthPx > 0) event.mainWidthPx = mainWidthPx;
  if (typeof defaultPanelWidthPx === 'number' && defaultPanelWidthPx > 0) {
    event.defaultPanelWidthPx = Math.round(defaultPanelWidthPx);
  }
  if (typeof options.windowId === 'number' && options.windowId >= 0) {
    event.windowId = options.windowId;
  }
  if (typeof stripScrollLeft === 'number' && stripScrollLeft >= 0) {
    event.stripScrollLeft = stripScrollLeft;
  }
  if (pinnedTabIdsInWorkspace.length > 0) {
    event.pinnedTabIdsInWorkspace = pinnedTabIdsInWorkspace;
  }
  if (
    typeof options.scrollToPanelTabId === 'number' &&
    valid.some((panel) => panel.tabId === options.scrollToPanelTabId)
  ) {
    event.scrollToPanelTabId = options.scrollToPanelTabId;
    if (options.scrollToPanelReveal === 'right-edge') {
      event.scrollToPanelReveal = 'right-edge';
    }
  }
  return event;
}

// Coalesced entry point for every other caller: requests for one workspace
// made in the same task (for example the two refreshes a tab-delta batch can
// issue, or a handler that mutates layout and width) become one panels/sync
// broadcast that reads state after the whole burst. Every shell document's
// BENTO_PANELS title write sits downstream of this, so each avoided emit
// saves work in all documents of all windows.
const emitPanelsSync = createPanelsSyncScheduler(emitPanelsSyncNow);

const keys = new KeyRegistry({ workspaces });

function getActiveWorkspacePanelTabIds(): number[] {
  const tabIds = new Set<number>();
  for (const workspaceId of workspaces.shownWorkspaceIds()) {
    for (const tabId of panels.getVisiblePanelIds(workspaceId)) {
      tabIds.add(tabId);
    }
  }
  return Array.from(tabIds);
}

// Whether the browser itself started (see tabs/BrowserStartup.ts): runtime.onStartup fires for
// that alone, not on a dev reload, install or update. It must be registered during this first
// script run.
const browserStartup = createBrowserStartup();
browser.runtime.onStartup.addListener(browserStartup.noteStartup);

const sleep = new SleepPolicy(tabs, settings, {
  getProtectedTabIds: getActiveWorkspacePanelTabIds,
});
// Sleep depends on TabRegistry + SettingsStore being populated for its first
// sweep. Workspaces + panels are also consulted so visible active-workspace
// panel tabs stay awake instead of being discarded and immediately reloaded.
// Defer init until they're ready.
//
// `bootReady` is awaited inside runtime.onConnectExternal so the initial
// snapshots sent to a freshly-connected shell reflect post-restore state
// (active workspace's panels populated, widths applied). Without this
// gate, onConnect runs immediately at module-eval time, sends an empty
// panels/sync (the in-memory store hasn't received restorePanelsForWorkspace's
// adds yet), and the shell renders the unfiltered tab list for the
// few hundred ms between that empty sync and the post-restore broadcast.
const storesReady = Promise.all([
  tabs.init().catch((err) => console.error('[bento-tools] TabRegistry init failed:', err)),
  workspaces.init().catch((err) => console.error('[bento-tools] WorkspaceStore init failed:', err)),
  // The Bookmarks manager's store starts only once the setting is known, and only when it is on.
  // Boot does not wait for its Places read: the start announces its snapshot when done. Its start
  // never rejects: a failed read leaves the store `loadFailed` and `bookmarks/requestSnapshot`
  // retries it.
  settings
    .init()
    .catch((err) => console.error('[bento-tools] SettingsStore init failed:', err))
    .then(() => {
      void followBookmarksSetting(settings, bookmarks);
    }),
  panels.init().catch((err) => console.error('[bento-tools] PanelStore init failed:', err)),
  pinnedPanels
    .init()
    .catch((err) => console.error('[bento-tools] PinnedPanelsStore init failed:', err)),
  tabFolders.init().catch((err) => console.error('[bento-tools] TabFolderStore init failed:', err)),
  savedPanels
    .init()
    .catch((err) => console.error('[bento-tools] SavedPanelsStore init failed:', err)),
  // The prototype Bookmarks manager's own data (links, notes, to-dos) is discarded, not migrated:
  // the manager now reads Firefox's bookmarks.
  browser.storage.local
    .remove('bento.bookmarks.v1')
    .catch((err) => console.error('[bento-tools] removing the old bookmarks data failed:', err)),
  loadParkedWorkspaceTabs(),
]);

// Workspace activations that arrive while boot is still restoring wait here, released once the
// restored tabs are hydrated and the panels are rebuilt (see the end of the restore in `bootReady`).
// Acting earlier meant deciding with half the restored tabs unassigned: a parked tab was opened
// again beside its restored twin, and the window's selected tab was replaced by the first one.
let releaseStartupActivations = () => {};
const startupRestored = new Promise<void>((resolve) => {
  releaseStartupActivations = resolve;
});
// Which activation is the latest per window (`handleWorkspaceActivation`).
const activationGenerations = createActivationGenerations();

const bootReady = storesReady.then(async () => {
  await mutationCoordinator.runExclusive(() => graphRecovery.bootstrap());
  sleep.init();
  // Push the persisted contentColorMode to Firefox's content
  // prefers-color-scheme override at boot. Subsequent changes flow
  // via settings.onChange below. Fire-and-forget: if the API errors
  // (rare), the user can re-toggle to retry.
  void applyContentColorMode(settings.snapshot().contentColorMode);
  // Bento owns the scale pref: the stored scale is applied at every start, and 1.00x clears it, so
  // a value set by hand in about:config does not outlive a restart.
  void applyUiScale(settings.snapshot().uiScale);
  void allowUBlockInPrivateWindows();
  // A stored choice is applied at boot. A profile with none gets Standard on its first launch only
  // (`seedBootPrivacyLevel`); on later launches Firefox's prefs, and any switch changed since, stand.
  if (settings.hasOverride('privacyProtectionLevel')) {
    void applyPrivacyLevel(settings.snapshot().privacyProtectionLevel).catch((err) =>
      console.warn('[bento-tools] boot privacy level apply failed:', err),
    );
  } else {
    void seedBootPrivacyLevel(settings, workspaces.firstLaunch, mutationCoordinator);
  }
  void applyBootDefaultSearchEngine(settings);
  await sweepStaleFolderIds();
  let lastUiColorMode: BentoSettings['uiColorMode'] = settings.snapshot().uiColorMode;
  let lastUiScale: BentoSettings['uiScale'] = settings.snapshot().uiScale;
  let lastSidebarCollapsed: BentoSettings['sidebarCollapsed'] =
    settings.snapshot().sidebarCollapsed;
  let lastSidebarHidden: BentoSettings['sidebarHidden'] = settings.snapshot().sidebarHidden;
  let lastSidebarShortcutBehavior: BentoSettings['sidebarShortcutBehavior'] =
    settings.snapshot().sidebarShortcutBehavior;
  let lastCustomPanelSizesKey: string = JSON.stringify(settings.snapshot().customPanelSizes ?? []);
  let lastDefaultPanelWidthPx: BentoSettings['defaultPanelWidthPx'] =
    settings.snapshot().defaultPanelWidthPx;
  let lastPanelCycleWraparound: BentoSettings['panelCycleWraparound'] =
    settings.snapshot().panelCycleWraparound;
  let lastPanelShadowsEnabled: BentoSettings['panelShadowsEnabled'] =
    settings.snapshot().panelShadowsEnabled;
  let lastPanelCornerRadiusPx: BentoSettings['panelCornerRadiusPx'] =
    settings.snapshot().panelCornerRadiusPx;
  let lastPanelSplitterSizePx: BentoSettings['panelSplitterSizePx'] =
    settings.snapshot().panelSplitterSizePx;
  let lastBookmarksEnabled: BentoSettings['bookmarksEnabled'] =
    settings.snapshot().bookmarksEnabled;
  // The direct leg of a colour flip to chrome; the panels/sync below carries the value too.
  const signalChromeColorMode = createChromeColorModeSignal(
    (mode, stamp) => browser.bentoPrivacy.notifyUiColorMode(mode, stamp),
    settings.snapshot().uiColorMode,
  );
  settings.onChange((next) => {
    signalChromeColorMode(next.uiColorMode, settings.colorStamp());
    void applyContentColorMode(next.contentColorMode);
    if (next.uiScale !== lastUiScale) {
      lastUiScale = next.uiScale;
      void applyUiScale(next.uiScale);
    }
    // Re-fire panels/sync for every active workspace whenever a
    // chrome-bound setting changes (uiColorMode, sidebarCollapsed,
    // sidebarHidden, sidebarShortcutBehavior, customPanelSizes,
    // defaultPanelWidthPx, panelCycleWraparound,
    // panelShadowsEnabled, panelCornerRadiusPx, panelSplitterSizePx,
    // bookmarksEnabled)
    // so chrome picks up the new value via the BENTO_PANELS title
    // (which carries those fields in its payload). The shell no longer
    // writes dedicated title channels for these — they raced BENTO_PANELS via
    // document.title and the shell would lose the panels message at
    // boot. Single channel = no race.
    //
    // CRITICAL: broadcast for every workspace currently active in any
    // window, not just `getActiveId()` (which returns the GLOBAL
    // fallback). Each window's chrome only honors panels/sync whose
    // workspaceId matches THAT window's active workspace
    // (useToolsPort.ts:218). If we broadcast only the global fallback
    // (e.g. "Personal") while the user is on "Support" in their
    // current window, the chrome filter rejects the message, the
    // BENTO_PANELS title never updates, and only the sidebar (which
    // caches uiColorMode in React state) reflects the change.
    const colorChanged = next.uiColorMode !== lastUiColorMode;
    const collapsedChanged = next.sidebarCollapsed !== lastSidebarCollapsed;
    const hiddenChanged = next.sidebarHidden !== lastSidebarHidden;
    const shortcutBehaviorChanged = next.sidebarShortcutBehavior !== lastSidebarShortcutBehavior;
    // Array compare via JSON — customPanelSizes is small (typically <8
    // numbers) so the stringify cost is negligible, and it correctly
    // detects content changes that the SettingsStore's referential
    // dirty check would also have to handle (every settings/update
    // dispatch creates a new array reference).
    const sizesKey = JSON.stringify(next.customPanelSizes ?? []);
    const sizesChanged = sizesKey !== lastCustomPanelSizesKey;
    const defaultPanelWidthChanged = next.defaultPanelWidthPx !== lastDefaultPanelWidthPx;
    const wraparoundChanged = next.panelCycleWraparound !== lastPanelCycleWraparound;
    const shadowsChanged = next.panelShadowsEnabled !== lastPanelShadowsEnabled;
    const cornerRadiusChanged = next.panelCornerRadiusPx !== lastPanelCornerRadiusPx;
    const splitterSizeChanged = next.panelSplitterSizePx !== lastPanelSplitterSizePx;
    const bookmarksChanged = next.bookmarksEnabled !== lastBookmarksEnabled;
    if (colorChanged) lastUiColorMode = next.uiColorMode;
    if (collapsedChanged) lastSidebarCollapsed = next.sidebarCollapsed;
    if (hiddenChanged) lastSidebarHidden = next.sidebarHidden;
    if (shortcutBehaviorChanged) lastSidebarShortcutBehavior = next.sidebarShortcutBehavior;
    if (sizesChanged) lastCustomPanelSizesKey = sizesKey;
    if (defaultPanelWidthChanged) lastDefaultPanelWidthPx = next.defaultPanelWidthPx;
    if (wraparoundChanged) lastPanelCycleWraparound = next.panelCycleWraparound;
    if (shadowsChanged) lastPanelShadowsEnabled = next.panelShadowsEnabled;
    if (cornerRadiusChanged) lastPanelCornerRadiusPx = next.panelCornerRadiusPx;
    if (splitterSizeChanged) lastPanelSplitterSizePx = next.panelSplitterSizePx;
    if (bookmarksChanged) lastBookmarksEnabled = next.bookmarksEnabled;
    if (
      colorChanged ||
      collapsedChanged ||
      hiddenChanged ||
      shortcutBehaviorChanged ||
      sizesChanged ||
      defaultPanelWidthChanged ||
      wraparoundChanged ||
      shadowsChanged ||
      cornerRadiusChanged ||
      splitterSizeChanged ||
      bookmarksChanged
    ) {
      for (const wsId of workspaces.shownWorkspaceIds()) void emitPanelsSync(wsId);
    }
    backup.onSettingsChanged(next);
  });
  backup.startAutoBackup(settings.snapshot());
  // Phase G.1 — restore per-window active workspace from SessionStore
  // before any backfill runs. Each window's `bento.activeWorkspaceId`
  // session value was written by WorkspaceStore.activate / assignAvailable
  // across the previous session; rehydrating it now means the downstream
  // backfill (`getActiveId(windowId)`) sees the correct per-window
  // workspace rather than the global fallback. Windows with no saved
  // value (first launch, brand-new windows mid-session) fall through
  // unchanged and pick up assignAvailable when their shell connects.
  //
  // Windows that came back from the session with their workspace, so with their tabs.
  const restoredWindowIds = new Set<number>();
  try {
    const allWindows = await browser.windows.getAll();
    for (const win of allWindows) {
      if (typeof win.id !== 'number') continue;
      adoptionGate.noteWindow(win.id);
      if (await workspaces.restoreFromSession(win.id)) restoredWindowIds.add(win.id);
    }
  } catch (err) {
    console.warn('[bento-tools] per-window workspace restore failed:', err);
  }

  // Boot-time global active workspace, used by the orchestration steps
  // below (selected-tab activation, second backfill, panel restore).
  // Pass null to getActiveId so it returns `#fallbackActiveId` — the
  // persisted fallback that every window falls back to before activating
  // its own per-window workspace.
  const wsId = workspaces.getActiveId(null);

  // Do not backfill restored tabs before SessionStore tab extData has settled.
  // A pre-settle persistent write can overwrite a restored `bento.workspaceId`
  // with the active workspace id, which makes imported workspaces come back
  // empty on the next launch. The only boot backfill now happens after the
  // settle wait + hydrate retries below, and it is intentionally in-memory.
  // Wait for SessionStore restoration to settle. Firefox's session
  // restore fires browser.tabs.onCreated for each restored tab AFTER
  // bento-tools' init promise resolves (browserStartupPromise resolves
  // on `sessionstore-windows-restored`, but the WINDOWS' tabs are
  // restored asynchronously after that). Without this wait, restore
  // sees an empty tabs.snapshot(), URL match fails for every persisted
  // URL, and tabs.create gets called for each — duplicating panels.
  // Settle-detect: wait for snapshot count to stop growing for ~300ms,
  // capped at 3s so a hung restore doesn't block boot indefinitely.
  await (async () => {
    let lastCount = tabs.snapshot().length;
    let stableTicks = 0;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const count = tabs.snapshot().length;
      if (count === lastCount) {
        stableTicks++;
        if (stableTicks >= 3) return;
      } else {
        stableTicks = 0;
      }
      lastCount = count;
    }
    console.warn(
      '[bento-tools] tab settlement timeout — proceeding with',
      tabs.snapshot().length,
      'tabs',
    );
  })();
  // Re-hydrate workspaceId session values for every tab. SessionStore
  // restores tabs via onCreated after our init() resolves, and the
  // WebExtension Tab object in onCreated doesn't include session
  // values — so without this, restored tabs sit in the registry with
  // workspaceId=undefined and the backfill below would clobber them
  // (assigning to active workspace, leaking Personal panel tabs into
  // a Workspace 2 boot, etc).
  await tabs.hydrateWorkspaceIds();
  await tabs.closeMarkedTabs();
  adoptionGate.settle();
  // Read before the pre-assignment and backfill below give tabs a workspace in memory.
  const sessionHadMarkers = tabs
    .snapshot()
    .some((tab) => !tabs.isPrivate(tab.id) && tab.workspaceId !== undefined);
  // Before the backfill below gives unassigned tabs a workspace, so only tabs Firefox restored
  // with theirs count. A real browser start only: `runtime.onStartup` fires right after the
  // background script's first run, long before the settle wait above ends. If it has not
  // arrived, the lists stay, as they do on a reload (see the function).
  discardParkedTabsOfRestoredWorkspaces(restoredWindowIds, browserStartup.browserStarted());

  // Pre-assign workspaceIds for sessionstore-restored tabs whose URL
  // matches a panel in bento.panels storage. The panel storage is a
  // second source of truth for workspace ownership: a URL stored under
  // workspace X's panel list means any live tab with that URL belongs
  // to workspace X. We do this BEFORE backfill because session values
  // can be unhydrated at boot (sessionstore's extData attaches lazily,
  // even after browserStartupPromise resolves), and a backfill that
  // ran with stale undefined workspaceIds would overwrite the real
  // session value with the active workspace — fixed before in
  // hydrateWorkspaceIds for tabs whose values had hydrated, but
  // unhydrated tabs still slip through. Walking panels storage closes
  // that gap for panel tabs (the user's primary workspace-binding
  // data); non-panel tabs still depend on session-value hydration +
  // backfill, but their cross-workspace-leak blast radius is much
  // smaller (they don't anchor a workspace's identity).
  {
    const allPanels = panels.peekAllPersistedEntries();
    const tabUrls = new Map<number, string>();
    for (const t of tabs.snapshot()) {
      if (tabs.isClosing(t.id)) continue;
      if (tabs.isPrivate(t.id)) continue;
      if (t.workspaceId) continue; // already hydrated; respect it
      try {
        const live = await browser.tabs.get(t.id);
        if (live.url) tabUrls.set(t.id, live.url);
      } catch {
        /* tab gone */
      }
    }
    const consumed = new Set<number>();
    for (const [panelWsId, entries] of allPanels) {
      for (const entry of entries) {
        for (const [tabId, url] of tabUrls) {
          if (consumed.has(tabId)) continue;
          if (url !== entry.url) continue;
          consumed.add(tabId);
          // In-memory only — preserves any existing session value (or
          // absence). The user's explicit assignments remain canonical
          // across launches; this is just a boot-time best-guess
          // hint based on panel storage.
          tabs.setWorkspaceInMemory(tabId, panelWsId);
          break;
        }
      }
    }
  }

  // Backfill: any tab still without a workspaceId after hydration +
  // panel-URL pre-assignment gets assigned to the active workspace —
  // but ONLY in memory. Without the in-memory-only constraint, a
  // sessions API hiccup (extData not yet fully attached for a
  // session-restored tab) would have hydrate return undefined,
  // backfill would write the active workspace to sessions, and the
  // tab's original workspace assignment would be permanently
  // overwritten. With the in-memory variant, the original session
  // value is preserved across launches — the next launch's hydrate
  // gets another chance to pick it up correctly. The one exception is the
  // launch that created the default workspace because Bento never stored
  // workspaces (both storage keys absent) and no tab came back with a
  // marker: that default is the only one and the guess is certain
  // (persistFirstLaunchWorkspace).
  if (wsId) {
    const backfilled: number[] = [];
    for (const tab of tabs.snapshot()) {
      if (tabs.isClosing(tab.id)) continue;
      if (tabs.isPrivate(tab.id)) continue;
      if (tab.workspaceId) continue;
      tabs.setWorkspaceInMemory(tab.id, wsId);
      backfilled.push(tab.id);
    }
    await persistFirstLaunchWorkspace(
      {
        bootstrappedDefaultId: workspaces.bootstrappedDefaultId,
        workspaceIds: () => workspaces.snapshot().workspaces.map((workspace) => workspace.id),
        sessionHadMarkers,
        tabs,
      },
      wsId,
      backfilled,
    ).catch((err) => console.warn('[bento-tools] first-launch workspace markers failed:', err));
  }
  // Zen import can live-restore tabs with bento.isPanel markers before
  // bento-tools has registered its tabs.onCreated listener. Promote
  // those already-present tabs into PanelStore here; otherwise the stale
  // marker sweep below would clear the markers and essentials would stay
  // as ordinary workspace tabs instead of pinned panels.
  await sweepRestoredDevtoolsPanels();
  await restorePanelsFromSessionMarkersAtBoot();
  // Ensure Firefox's selectedTab belongs to the active workspace.
  // SessionStore restores whichever tab was last selected at shutdown,
  // which may be in a workspace OTHER than the one bento-tools considers
  // active. MUST happen BEFORE restorePanelsForWorkspace below: tabs.update
  // triggers TabSelect in chrome, which kicks chrome's reconciler with the
  // current __lastPanelsPayload (empty at boot, since no panels/sync has
  // arrived yet). If we did this AFTER restore, the TabSelect reconcile
  // would race against the in-flight panels/sync from restore's
  // emitPanelsSync — chrome's poll might miss the title or the addon
  // restart-mid-init (version bump) drops the broadcast, leaving chrome
  // showing main-only. Doing it FIRST guarantees the late panels/sync
  // overwrites the empty initial reconcile correctly.
  //
  // wsTabs filter excludes panel tabs (panels live in their own slots;
  // mainTab should be a sidebar tab). The panels that came back through
  // their session marker are in getPanels by now; the rest of the
  // workspace's panels are restored below.
  if (wsId) {
    const panelTabIds = new Set(panels.getPanels(wsId));
    const wsTabs = tabs.snapshot().filter((t) => t.workspaceId === wsId && !panelTabIds.has(t.id));
    // A selected panel of the workspace is a selection too: Firefox restored the tab the user was
    // on, and the first sidebar tab would take it away.
    if (wsTabs.length > 0 && !hasSelectedWorkspaceTab(tabs.snapshot(), wsId, null)) {
      const target = wsTabs[0]!;
      await activateNonPanelTab(target.id, 'activate workspace tab at boot', target.windowId);
    }
  }

  // Restore persisted panels for the active workspace. Inactive
  // workspaces are restored lazily on first activation (see the
  // workspaces.onDeltas handler below) so a profile with many
  // workspaces doesn't pay the URL→tab matching cost up front.
  if (wsId) await restorePanelsForWorkspace(wsId);

  // The restored tabs are known now. bootReady does not wait for what the held activations do
  // (they may open tabs).
  releaseStartupActivations();

  // Sweep stale `bento.isPanel` markers on session-restored tabs. The
  // marker is supposed to track tabs that ARE panels (so Cmd+Shift+T
  // restoration can put a closed panel back in its slot). When a tab
  // stops being a panel (`panels/clear`, or the tab closes) the marker
  // gets cleared correctly, but session-restored tabs can end up with
  // markers that don't match the current panel list (e.g., the panel
  // URL got reassigned to a different tab on restore, or a duplicate
  // tab inherited the marker via session state). A stale marker
  // triggers the onActivated revert path below — symptom: clicking
  // a sidebar tab flickers content briefly, then snaps back. Clear
  // markers for any tab that's not in any workspace's panels list.
  try {
    const { workspaces: wss } = workspaces.snapshot();
    const allPanelTabIds = new Set<number>();
    for (const ws of wss) {
      for (const tabId of panels.getPanels(ws.id)) {
        allPanelTabIds.add(tabId);
      }
    }
    for (const tab of tabs.snapshot()) {
      if (allPanelTabIds.has(tab.id)) continue;
      const marker = await readPanelMarker(tab.id);
      if (marker) {
        await clearPanelMarker(tab.id);
      }
    }
  } catch (err) {
    console.warn('[bento-tools] stale-marker sweep failed:', err);
  }
});
// A boot that fails must not leave activations waiting for good.
void bootReady.then(releaseStartupActivations, releaseStartupActivations);

const settingsDomain = new SettingsDomainService({
  ready: bootReady,
  settings,
  backup,
  workspaces,
  tabs,
  panels,
  pinnedPanels,
  savedPanels,
  coordinator: mutationCoordinator,
  operations: operationRegistry,
  journal: graphJournal,
  recovery: graphRecovery,
  privacyMutations,
  broadcast: broadcastEvent,
});
// Windows the shell may claim as a source: shell actions and Settings requests both check them.
const shellWindows = createWindowRegistry(browser.windows, undefined, (window) => {
  if (window.incognito === true && typeof window.id === 'number') adoptPrivateWindow(window.id);
});
const settingsClient = createSettingsClientTransport({
  service: settingsDomain,
  windows: shellWindows,
});
keys.init();

// Per-workspace memory of the last-focused tab. When the user switches
// away from a workspace and returns, we restore them to the tab they
// were viewing rather than always landing on wsTabs[0]. In-memory only
// — session-scoped; on browser restart the memory resets and the
// activate handler falls back to the first workspace tab.
//
// Updated on every tabs/activated delta (see the second tabs.onDeltas
// listener below). Cleared on tabs/removed for the matching id and on
// workspaces/removed for the matching workspace.
const lastActiveTabByWorkspace = new Map<string, number>();

// Tab delta orchestrator. Two responsibilities:
//   1. Auto-assign newly created tabs to the currently active workspace.
//      Existing tabs without an assignment (first-boot upgrade from a pre-
//      workspaces session) are NOT retroactively assigned here — that
//      would clobber a future "leave unassigned" semantic if we ever
//      add it. The shell can backfill on demand via tab/assignWorkspace.
//   2. When a panel tab's title/favicon/audio state changes, re-emit
//      panels/sync for the owning workspace so chrome receives the current
//      metadata even when the layout did not change.
//   3. When a tab is closed, remove it from any workspace's panels list
//      so closing a tab from the sidebar doesn't leave a stale panel
//      pinned to a tab that no longer exists. Re-emit panels/sync if
//      the affected workspace is active.
tabs.onDeltas((deltas) => {
  const panelMetadataRefreshWorkspaces = new Set<string>();
  for (const d of deltas) {
    if (d.kind === 'created') {
      if (tabs.isPrivate(d.tab.id)) {
        // Never assigned like a regular tab (no session value).
        joinPrivateWorkspace(workspaces, tabs, d.tab.id, d.tab.windowId);
        continue;
      }
      if (d.tab.folderId && !tabFolders.has(d.tab.folderId)) {
        void tabs.setFolder(d.tab.id, null);
      }
      // Read CURRENT in-memory state, not the delta's frozen snapshot.
      // Two paths can race:
      //   - SessionStore-restored tabs: TabRegistry.#hydrateOne is
      //     async; the workspaceId may have been set by the time this
      //     listener runs even though it wasn't in the delta.
      //   - restorePanelsForWorkspace: creates new tabs and immediately
      //     calls assignWorkspaceEagerly; if its writes land before this
      //     listener, the live snapshot already has the right workspace.
      // Reading live state means we don't trample either of those.
      //
      // A tab still without one joins the workspace its own window showed
      // when it opened (per window, so a Cmd+T in window A showing Personal
      // creates a Personal tab while window B shows another workspace),
      // unless it is a panel or SessionStore restores a workspace into it.
      // See tabs/CreatedTab.ts.
      const live = tabs.snapshot().find((t) => t.id === d.tab.id);
      if (live && !live.workspaceId) {
        void createdTabs.placeUnassigned(d.tab.id, d.tab.windowId, lastActiveNonPanelTabId);
      }
      // URL-marker check stays in a dedicated browser.tabs.onCreated listener
      // below. TabSnapshot carries url when available for shell mirrors, but
      // the native WebExtension Tab object is still the earliest source for
      // this marker flow.
      continue;
    }
    if (d.kind === 'updated') {
      if ('folderId' in d.changes && d.changes.folderId && !tabFolders.has(d.changes.folderId)) {
        void tabs.setFolder(d.id, null);
        continue;
      }
      if (
        'favIconUrl' in d.changes ||
        'title' in d.changes ||
        'audible' in d.changes ||
        'muted' in d.changes ||
        'discarded' in d.changes
      ) {
        for (const wsId of panels.findWorkspacesContainingPanelOrSubPanel(d.id)) {
          panelMetadataRefreshWorkspaces.add(wsId);
        }
      }
      continue;
    }
    if (d.kind === 'removed') {
      createdTabs.forget(d.id);
      dropRemovedTabFromPanels(
        {
          panels,
          pinnedPanels,
          closeDevtoolsPanelTabs,
          syncPanelMarkers: syncPanelMarkersForWorkspace,
          emitPanelsSync: (workspaceId) => void emitPanelsSync(workspaceId),
        },
        d.id,
      );
      continue;
    }
  }
  for (const wsId of panelMetadataRefreshWorkspaces) {
    void emitPanelsSync(wsId);
  }
});

// Per-workspace last-active tab tracker. Separate listener so the panels
// orchestrator above stays focused on its own concern. Watches activated
// + removed deltas to keep lastActiveTabByWorkspace in sync with reality:
//   - activated: record (tab.workspaceId → tab.id) for non-panel tabs.
//     Panel tabs are excluded — they're not in the sidebar tab list, so
//     the user wouldn't expect to "land back" on a panel after a
//     workspace round-trip.
//   - removed: drop any entry that pointed at the gone tab so the next
//     workspace activation falls back to wsTabs[0] instead of trying to
//     restore a tab that no longer exists.
tabs.onDeltas((deltas) => {
  for (const d of deltas) {
    if (d.kind === 'activated') {
      const tab = tabs.snapshot().find((t) => t.id === d.id);
      if (!tab || !tab.workspaceId) continue;
      if (panels.findWorkspacesContainingTab(d.id).length > 0) continue;
      lastActiveTabByWorkspace.set(tab.workspaceId, d.id);
      continue;
    }
    if (d.kind === 'updated') {
      if (
        !('favIconUrl' in d.changes) &&
        !('title' in d.changes) &&
        !('customTitle' in d.changes)
      ) {
        continue;
      }
      const tab = tabs.snapshot().find((t) => t.id === d.id);
      if (!tab) continue;
      pinnedPanels.updateMetadataForTab(d.id, {
        title: tab.customTitle || tab.title,
        favIconUrl: tab.favIconUrl,
      });
      continue;
    }
    if (d.kind === 'removed') {
      for (const [wsId, tabId] of lastActiveTabByWorkspace) {
        if (tabId === d.id) lastActiveTabByWorkspace.delete(wsId);
      }
      continue;
    }
  }
});

// Track recently removed panel tab ids for restore/reconcile guards. Pins
// intentionally survive panel and tab closure; users remove pinned rail
// entries explicitly from the rail context menu.
const recentlyRemovedPanelTabIds = new Set<number>();
panels.onPanelRemoved((_workspaceId, tabId) => {
  recentlyRemovedPanelTabIds.add(tabId);
  setTimeout(() => recentlyRemovedPanelTabIds.delete(tabId), 5000);
});

// Drop pins for a deleted workspace. A pin is workspace-scoped, so deleting
// the workspace removes the only context in which the pin can be restored.
workspaces.onDeltas((deltas) => {
  for (const d of deltas) {
    if (d.kind === 'removed') {
      pinnedPanels.removeForWorkspace(d.id);
      const removed = tabFolders.removeForWorkspace(d.id);
      if (removed.length > 0) {
        const removedIds = new Set(removed.map((folder) => folder.id));
        for (const tab of tabs.snapshot()) {
          if (tab.folderId && removedIds.has(tab.folderId)) void tabs.setFolder(tab.id, null);
        }
      }
    }
  }
});

// "Saved panels" folder list changes propagate two places:
//   1. Direct savedPanels/snapshot broadcast — the panel-trailer iframe
//      (and any other shell entry that mirrors the list) updates its
//      Zustand store and re-renders.
//   2. panels/sync re-emit for every active workspace — chrome's
//      BENTO_PANELS title carries the new savedPanelCount, which
//      drives the trailer's outer-vbox width. Without this, the
//      trailer doesn't grow until an unrelated workspace switch /
//      panel mutation re-fires panels/sync.
//
// Mirrors the settings.onChange wiring above: collect the set of every
// per-window active workspace plus the global fallback, then sync each.
savedPanels.onChange((items) => {
  broadcastEvent({ type: 'savedPanels/snapshot', items });
  for (const wsId of workspaces.shownWorkspaceIds()) void emitPanelsSync(wsId);
});

// Firefox's bookmarks are shared with the regular windows and are not private, so the Bookmarks
// manager's snapshots and deltas reach the documents of regular windows only. The store emits
// nothing while the manager is off.
bookmarks.onEvent((event) => broadcastAudience('regular', event));

// "Add panel" trailer button (bento-shell-mount.js addNewPanel) creates the
// tab at
//   about:blank?bento_add_as_panel=<uuid>
// and attaches a one-time, tab-bound grant for that token in chrome. The URL
// is only a hint a web page can imitate: AddPanelGrant.ts asks the
// bentoPrivacy.consumeAddPanelGrant experiment to check and delete the grant
// for (tabId, token) and returns chrome's recorded window and insertion
// source. URLs without a live grant are ignored. Chrome then redirects the
// tab to the new-tab page once the grant is consumed (or expires). The active
// flag pulls Firefox focus into the new tab — chrome's reconciler then scrolls
// + focuses the matching panel browser.
//
// Listen on BOTH onCreated and onUpdated: the WebExtension API can fire
// onCreated before the URL is committed (the tab object's url is empty
// or about:blank initially), then onUpdated when the URL lands. We'd
// miss the marker if we only watched onCreated. The handler dedupes per
// tab so a marker seen on both events is consumed once.
const addPanelMarker = createAddPanelMarkerHandler({
  consume: (tabId, token) => browser.bentoPrivacy.consumeAddPanelGrant(tabId, token),
  getTabWindowId: async (tabId) => {
    try {
      return (await browser.tabs.get(tabId)).windowId ?? null;
    } catch {
      return null;
    }
  },
  apply: applyAddPanelGrant,
});

function maybeHandleAddPanelMarker(
  tabId: number,
  url: string,
  source: string,
  windowId: number | null,
): void {
  void source;
  void windowId;
  addPanelMarker.handle(tabId, url);
}

function applyAddPanelGrant(tabId: number, grant: AddPanelGrant): void {
  // Chrome (bento-shell-mount.js) owns the redirect of the underlying
  // tab away from the marker URL — its loadURI bypasses any
  // WebExtension API restrictions on about:newtab. Our only job here is to
  // add the tab to THAT WINDOW's active workspace's panel list and
  // broadcast — the "+" button lives in a per-window chrome strip so the
  // panel belongs to the window's own active workspace, not the global
  // fallback.
  const wsId = workspaces.getActiveId(grant.windowId);
  if (!wsId) {
    console.warn('[bento-tools] add-as-panel: no active workspace, dropping');
    return;
  }
  let inserted = false;
  if (grant.source === 'main') {
    inserted = panels.insertAt(wsId, tabId, 0);
  } else if (grant.source === 'end') {
    inserted = insertPanelAtEnd(wsId, tabId);
  } else {
    inserted = insertPanelAfterSource(wsId, tabId, grant.source);
  }
  if (inserted) {
    tabs.assignWorkspaceEagerly(tabId, wsId);
    // Stamp the configured default width so the new panel renders at
    // the user's preferred size on first paint instead of Firefox's
    // flex default (--bento-panel-min-width = 380px). The setting is
    // mirrored in PanelStore via setWidth so it persists alongside
    // any later drag-resize.
    const defaultWidth = settings.snapshot().defaultPanelWidthPx;
    if (defaultWidth > 0) panels.setWidth(tabId, defaultWidth);
    syncPanelMarkersForWorkspace(wsId);
    void emitPanelsSync(wsId, {
      scrollToPanelTabId: tabId,
      scrollToPanelReveal: 'right-edge',
    });
  } else {
    console.warn('[bento-tools] add-as-panel: panel insert returned false');
  }
}

// Restore a tab to its workspace's panel set after Cmd+Shift+T (Firefox
// SessionStore preserves the bento.isPanel session value across the
// close → restore round-trip; readPanelMarker pulls it back). Idempotent
// via panels.add returning false when the tabId is already present.
//
// Workspace-not-loaded edge case: if the marker references a workspace
// that no longer exists (deleted) or hasn't been loaded yet (boot path
// before WorkspaceStore.init resolves), clear the marker silently and
// skip — the user reopened the tab as a regular sidebar tab. The
// boot-path URL-based persistence in PanelStore handles cold-start
// restoration of all-workspace panel state.
// Track the last "real" (non-panel) active tab so panel tabs activated
// during Cmd+Shift+T restore can be reverted to that tab. Without this,
// SessionStore's undoCloseTab activates the restored panel tab, our
// reconciler treats it as the new mainTab, and the panel briefly
// covers the main slot until the user clicks back to a sidebar tab.
//
// Seeded at startup from browser.tabs.query because tabs.onActivated
// does NOT fire for the already-active tab at the moment our listener
// attaches — without seeding, lastActiveNonPanelTabId stays null until
// the user manually switches tabs, and Cmd+Shift+T on a fresh launch
// fails to revert.
let lastActiveNonPanelTabId: number | null = null;

function isPanelOrSubPanelTabId(tabId: number): boolean {
  return panels.findWorkspacesContainingPanelOrSubPanel(tabId).length > 0;
}

// `stillCurrent` is asked once the tab has been read, the last await before the selection.
async function activateNonPanelTab(
  tabId: number,
  label: string,
  windowId?: number,
  stillCurrent: () => boolean = () => true,
): Promise<boolean> {
  if (!Number.isFinite(tabId)) return false;
  if (tabs.isClosing(tabId)) return false;
  if (isPanelOrSubPanelTabId(tabId)) return false;
  const snap = tabs.snapshot().find((candidate) => candidate.id === tabId);
  if (!snap) return false;
  if (typeof windowId === 'number' && snap.windowId !== windowId) return false;
  try {
    return await selectTabIfCurrent(tabId, stillCurrent);
  } catch (err) {
    console.warn(`[bento-tools] ${label} failed:`, err);
    return false;
  }
}

function rememberLastActiveNonPanelTab(tabId: number): void {
  if (!Number.isFinite(tabId)) return;
  if (tabs.isClosing(tabId)) return;
  if (isPanelOrSubPanelTabId(tabId)) return;
  lastActiveNonPanelTabId = tabId;
}

void (async () => {
  try {
    const [active] = await browser.tabs.query({ active: true, currentWindow: true });
    if (typeof active?.id !== 'number') return;
    const marker = await readPanelMarker(active.id);
    if (!marker) {
      rememberLastActiveNonPanelTab(active.id);
    }
  } catch (err) {
    console.warn('[bento-tools] seed lastActiveNonPanelTabId failed:', err);
  }
})();

// Rewrite session markers for every panel in `workspaceId` with their
// current indexes and persisted layout keys. Call after any mutation that
// changes panel order (add, remove, reorder) so Cmd+Shift+T restores land
// in the same slot the panel was in WHEN IT WAS CLOSED, not the end of the
// list, and so a restart binds each persisted entry to the tab carrying its
// key (the key is the panel's position in the layout, so it moves with it).
// A workspace whose persisted entries are not applied yet keeps its markers
// (`createPanelMarkerSync`). Fire-and-forget per tab — the marker writes are
// independent and only matter at the next close→restore round-trip.
function syncPanelMarkersForWorkspace(workspaceId: string): void {
  markerSync.sync(workspaceId);
}

function panelInsertLocationAfterSource(workspaceId: string, sourceTabId: number | null) {
  if (sourceTabId === null) return { rootIndex: 0 };
  if (!Number.isFinite(sourceTabId)) {
    return { rootIndex: panels.getRootNodeIds(workspaceId).length };
  }
  return panels.getPanelRestoreLocation(workspaceId, sourceTabId);
}

function insertPanelAfterSource(workspaceId: string, tabId: number, sourceTabId: number | null) {
  const location = panelInsertLocationAfterSource(workspaceId, sourceTabId);
  if (sourceTabId === null) return panels.insertAt(workspaceId, tabId, 0);
  return panels.insertAtRestoreLocation(workspaceId, tabId, location);
}

function insertPanelAtEnd(workspaceId: string, tabId: number) {
  return panels.insertAt(workspaceId, tabId, panels.getRootNodeIds(workspaceId).length);
}

function findNonPanelTabForWorkspace(
  workspaceId: string,
  excludeTabId: number,
  windowId?: number,
): number | null {
  const panelTabIds = new Set(panels.getPanels(workspaceId));
  const candidate = tabs.snapshot().find((tab) => {
    if (tab.id === excludeTabId) return false;
    if (tab.workspaceId !== workspaceId) return false;
    if (panelTabIds.has(tab.id)) return false;
    if (typeof windowId === 'number' && tab.windowId !== windowId) return false;
    return true;
  });
  return candidate?.id ?? null;
}

// One placement per created tab, shared by tabs.onCreated and the 'created' delta below.
const createdTabs = createCreatedTabs({
  adoptionSettled: () => adoptionGate.isSettled(),
  isPrivate: (tabId) => tabs.isPrivate(tabId),
  activeWorkspaceId: (windowId) => workspaces.getActiveId(windowId),
  restorePanel: (tabId, previousNonPanelTabId) =>
    restorePanelFromMarkerOnce(tabId, previousNonPanelTabId),
  // Its panel insertion runs before the first await.
  promoteFromPanelOpener: (tab, previousNonPanelTabId) =>
    void maybePromotePanelOpenerTab(tab, previousNonPanelTabId),
  isPanel: isPanelOrSubPanelTabId,
  workspaceOf: (tabId) => tabs.snapshot().find((t) => t.id === tabId)?.workspaceId,
  hasWorkspace: (workspaceId) => workspaces.has(workspaceId),
  adoptImportedWorkspaces: (windowId) => workspaces.adoptImportedWorkspacesFromSession(windowId),
  tabs,
});

// The palette awaits the same classification as onCreated before choosing tab or panel focus.
const panelRestoreTasks = new Map<number, Promise<boolean>>();
function restorePanelFromMarkerOnce(
  tabId: number,
  previousNonPanelTabId: number | null,
): Promise<boolean> {
  if (!adoptionGate.isSettled()) return Promise.resolve(false);
  const pending = panelRestoreTasks.get(tabId);
  if (pending) return pending;
  if (isPanelOrSubPanelTabId(tabId)) return Promise.resolve(false);
  const task = maybeRestorePanelFromMarker(tabId, previousNonPanelTabId);
  panelRestoreTasks.set(tabId, task);
  void task.then(
    () => panelRestoreTasks.delete(tabId),
    () => panelRestoreTasks.delete(tabId),
  );
  return task;
}

async function maybeRestorePanelFromMarker(
  tabId: number,
  previousNonPanelTabId: number | null,
): Promise<boolean> {
  const marker = await readPanelMarkerWithRetries(tabId);
  const bentoClosed = await tabs.hydrateRestoredTab(tabId, {
    hasWorkspace: (workspaceId) => workspaces.has(workspaceId),
    folderWorkspaceId: (folderId) => tabFolders.get(folderId)?.workspaceId,
  });
  if (!marker) return bentoClosed;
  const restoredTab = await browser.tabs.get(tabId).catch(() => null);
  const restoredWindowId =
    typeof restoredTab?.windowId === 'number' && restoredTab.windowId >= 0
      ? restoredTab.windowId
      : null;
  if (!bentoClosed && !workspaces.has(marker.workspaceId)) {
    await workspaces
      .adoptImportedWorkspacesFromSession(restoredWindowId)
      .catch((err) => console.warn('[bento-tools] imported workspace adoption failed:', err));
  }
  const importedPinMarker = await readTabSessionValueWithRetries(
    tabId,
    IMPORT_PINNED_PANEL_SESSION_KEY,
  );
  const hasDevtoolsMarker = await readDevtoolsPanelMarker(tabId);
  const shouldPinImportedPanel =
    (marker.pinnedPanel === true || importedPinMarker === true) && !hasDevtoolsMarker;
  const workspace = workspaces.snapshot().workspaces.find((w) => w.id === marker.workspaceId);
  if (!workspace) {
    await clearPanelMarker(tabId);
    return bentoClosed;
  }
  markerSync.captureKey(tabId, marker);
  tabs.assignWorkspaceEagerly(tabId, marker.workspaceId);
  const inserted = panels.insertAtRestoreLocation(marker.workspaceId, tabId, marker);
  const defaultWidth = settings.snapshot().defaultPanelWidthPx;
  if (inserted && defaultWidth > 0) {
    panels.setWidth(tabId, defaultWidth);
  }
  if (inserted) {
    if (shouldPinImportedPanel) {
      pinnedPanels.add(marker.workspaceId, tabId);
      void browser.sessions
        .removeTabValue(tabId, IMPORT_PINNED_PANEL_SESSION_KEY)
        .catch((err) =>
          console.warn('[bento-tools] imported pinned-panel marker cleanup failed:', err),
        );
    }
    syncPanelMarkersForWorkspace(marker.workspaceId);
    void emitPanelsSync(marker.workspaceId);
  }
  // Cmd+Shift+T activates the restored tab. If it's a panel, revert
  // activation to the last non-panel tab so the panel lands in its side
  // slot instead of overlaying the main slot. Uses
  // `previousNonPanelTabId` captured synchronously in tabs.onCreated:
  // the concurrent tabs.onActivated handler often clobbers the
  // module-level lastActiveNonPanelTabId because SessionStore hasn't
  // restored the marker yet at activation time.
  try {
    const workspaceFallbackTabId = findNonPanelTabForWorkspace(
      marker.workspaceId,
      tabId,
      restoredWindowId ?? undefined,
    );
    const preferredFallbackTabId =
      previousNonPanelTabId !== null && previousNonPanelTabId !== tabId
        ? previousNonPanelTabId
        : workspaceFallbackTabId;
    if (preferredFallbackTabId === null || preferredFallbackTabId === tabId) return bentoClosed;
    const query =
      restoredWindowId !== null
        ? { active: true, windowId: restoredWindowId }
        : { active: true, currentWindow: true };
    const [active] = await browser.tabs.query(query);
    if (active?.id !== tabId) return bentoClosed;
    const reverted = await activateNonPanelTab(
      preferredFallbackTabId,
      'revert from panel restore',
      restoredWindowId ?? undefined,
    );
    if (
      !reverted &&
      workspaceFallbackTabId !== null &&
      workspaceFallbackTabId !== preferredFallbackTabId
    ) {
      await activateNonPanelTab(
        workspaceFallbackTabId,
        'fallback revert from panel restore',
        restoredWindowId ?? undefined,
      );
    }
  } catch (err) {
    console.warn('[bento-tools] revert from panel restore failed:', err);
  }
  return bentoClosed;
}

async function maybePromotePanelOpenerTab(
  tab: browser.tabs.Tab,
  previousNonPanelTabId: number | null,
): Promise<void> {
  if (typeof tab.id !== 'number') return;
  if (typeof tab.openerTabId !== 'number') return;

  const sourceWorkspaceIds = panels.findWorkspacesContainingTab(tab.openerTabId);
  if (sourceWorkspaceIds.length === 0) return;

  const windowId = typeof tab.windowId === 'number' && tab.windowId >= 0 ? tab.windowId : null;
  const activeWorkspaceId = workspaces.getActiveId(windowId);
  const workspaceId =
    activeWorkspaceId && sourceWorkspaceIds.includes(activeWorkspaceId)
      ? activeWorkspaceId
      : sourceWorkspaceIds[0];
  if (!workspaceId) return;

  if (!insertPanelAfterSource(workspaceId, tab.id, tab.openerTabId)) return;

  const defaultWidth = settings.snapshot().defaultPanelWidthPx;
  if (typeof defaultWidth === 'number' && defaultWidth > 0) {
    panels.setWidth(tab.id, defaultWidth);
  }
  syncPanelMarkersForWorkspace(workspaceId);
  void emitPanelsSync(workspaceId);

  if (previousNonPanelTabId === null || previousNonPanelTabId === tab.id) return;
  try {
    const query =
      typeof tab.windowId === 'number' && tab.windowId >= 0
        ? { active: true, windowId: tab.windowId }
        : { active: true, currentWindow: true };
    const [active] = await browser.tabs.query(query);
    if (active?.id !== tab.id) return;
    await activateNonPanelTab(
      previousNonPanelTabId,
      'revert from panel opener promotion',
      windowId ?? undefined,
    );
  } catch (err) {
    console.warn('[bento-tools] revert from panel opener promotion failed:', err);
  }
}

// Through the registry, so the tab's placement has started when its 'created' delta asks for it.
tabs.onTabCreated((tab) => {
  if (typeof tab.id !== 'number') return;
  // Capture synchronously, BEFORE any await — the concurrent
  // tabs.onActivated handler awaits readPanelMarker and, on a miss,
  // overwrites lastActiveNonPanelTabId with the new (panel) tab's id.
  const previousNonPanelTabId = lastActiveNonPanelTabId;
  const windowId = typeof tab.windowId === 'number' && tab.windowId >= 0 ? tab.windowId : null;
  maybeHandleAddPanelMarker(tab.id, tab.url ?? '', 'onCreated', windowId);
  createdTabs.onCreated(tab, previousNonPanelTabId);
});

browser.tabs.onActivated.addListener(async ({ tabId }) => {
  const marker = await readPanelMarker(tabId);
  if (!marker) {
    rememberLastActiveNonPanelTab(tabId);
    return;
  }
  // Backstop revert: if SessionStore restored the marker before
  // onActivated fires, this catches it. The primary revert lives in
  // maybeRestorePanelFromMarker because session values are usually
  // not yet readable here.
  if (lastActiveNonPanelTabId === null || lastActiveNonPanelTabId === tabId) {
    return;
  }
  try {
    const reverted = await activateNonPanelTab(
      lastActiveNonPanelTabId,
      'revert panel-tab activation',
    );
    if (!reverted) lastActiveNonPanelTabId = null;
  } catch (err) {
    console.warn('[bento-tools] revert panel-tab activation failed (may have been closed):', err);
    // Stale lastActiveNonPanelTabId — clear so we don't keep trying.
    lastActiveNonPanelTabId = null;
  }
});

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    const windowId = typeof tab.windowId === 'number' && tab.windowId >= 0 ? tab.windowId : null;
    maybeHandleAddPanelMarker(tabId, changeInfo.url, 'onUpdated', windowId);
    if (
      changeInfo.url !== 'about:blank' &&
      panels.findWorkspacesContainingPanelOrSubPanel(tabId).length > 0
    ) {
      panels.schedulePersistCurrentState();
    }
  }
});

tabs.onWindowClosing(({ windowId, tabs: closingTabs }) => {
  parkTabsForClosingWindow(windowId, closingTabs);
});

// Release per-window workspace ownership when a chrome window closes so
// the workspace it was displaying becomes available to other windows
// (or to a future re-opened window). Without this, closing a window
// would leave its workspace permanently "taken" in
// WorkspaceStore.#activeIdByWindow — assignAvailable on the next new
// window would skip past it, and workspace/activate would forever
// route to a windowId that no longer exists (browser.windows.update
// would throw, but the activation would have been refused anyway).
browser.windows.onRemoved.addListener((windowId) => {
  workspaces.forgetWindow(windowId);
  discardPrivateWindow(windowId);
  activationGenerations.forget(windowId);
  prunePreferredActivationTabs((windowKey) => windowKey === String(windowId));
  // A private window's closed addresses must not outlive it in an undo record.
  forgetDuplicateCloses(windowId);
});

// A tab that leaves a window without closing (tear-out, drag to another window) never
// fires tabs.onRemoved, so the last-tab handler below does not see the workspace lose its
// last sidebar tab. Promote a panel here, as that handler would, instead of leaving a
// panel selected as the main tab of a workspace with an empty sidebar.
browser.tabs.onDetached.addListener(async (tabId, { oldWindowId }) => {
  const snapshot = tabs.snapshot();
  const workspaceId = snapshot.find((candidate) => candidate.id === tabId)?.workspaceId;
  const leftShownWorkspace = !!workspaceId && workspaces.getActiveId(oldWindowId) === workspaceId;
  // A closing window handing its tabs over is not the workspace losing its last tab. Asked for
  // every detach, so the hop's detach side is spent even when nothing here needs it: left over,
  // it would pass a later drag out of this window as the handover.
  const handedOver = await wasHandedOver(tabId, { from: oldWindowId });
  if (!leftShownWorkspace || handedOver) return;
  const panelId = panelToPromoteAfterDetach({
    workspaceId,
    leavingTabId: tabId,
    windowId: oldWindowId,
    tabs: snapshot,
    panelTabIds: panels.getPanels(workspaceId),
    isClosing: (id) => tabs.isClosing(id),
  });
  if (panelId !== null) void promoteLeftmostPanelToTab(workspaceId, panelId);
});

// A tab torn out of, dragged into, or adopted by another window arrives with the
// workspace (and panel slot) of the window it left. Release that so the tab joins
// the destination window's workspace; see tabs/AdoptedTab.ts.
browser.tabs.onAttached.addListener((tabId, { newWindowId }) => {
  // A private tab moved to another private window joins that window's Private workspace.
  if (tabs.isPrivate(tabId)) {
    joinPrivateWorkspace(workspaces, tabs, tabId, newWindowId);
    return;
  }
  // Nothing is written to a tab before startup has hydrated the registry.
  if (!adoptionGate.isSettled()) return;
  void releaseAdoptedTab(
    {
      tabs,
      workspaces,
      panels,
      moves: bentoTabMoves,
      handedOver: (id, windowId) => wasHandedOver(id, { to: windowId }),
      clearPanelMarker,
      syncPanelMarkers: syncPanelMarkersForWorkspace,
      emitPanelsSync: (workspaceId) => void emitPanelsSync(workspaceId),
    },
    tabId,
    newWindowId,
  ).catch((err) => console.warn('[bento-tools] adopted tab release failed:', tabId, err));
});

async function promoteLeftmostPanelToTab(workspaceId: string, tabId: number): Promise<void> {
  const originalPosition = panels.getPanels(workspaceId).indexOf(tabId);
  if (!panels.remove(workspaceId, tabId)) return;

  // Clear the panel session marker BEFORE activation. onActivated treats
  // a marked tab as a restored panel and bounces focus back to the last
  // non-panel tab; in the last-sidebar-tab-close path that fallback is
  // the tab being closed, so promotion can lose the race.
  await clearPanelMarker(tabId);
  tabs.assignWorkspaceEagerly(tabId, workspaceId);
  rememberLastActiveNonPanelTab(tabId);

  syncPanelMarkersForWorkspace(workspaceId);

  let promotedWindowId: number | undefined;
  try {
    const live = await browser.tabs.get(tabId);
    promotedWindowId =
      typeof live.windowId === 'number' && live.windowId >= 0 ? live.windowId : undefined;
    await browser.tabs.update(tabId, { active: true });
  } catch (err) {
    console.warn('[bento-tools] promote-panel activate failed:', err);
    panels.insertAt(workspaceId, tabId, originalPosition >= 0 ? originalPosition : 0);
    syncPanelMarkersForWorkspace(workspaceId);
    void emitPanelsSync(workspaceId);
    return;
  }

  void emitPanelsSync(
    workspaceId,
    promotedWindowId !== undefined ? { windowId: promotedWindowId } : undefined,
  );
}

// When the last tab in a window's ACTIVE workspace is closed, close the whole window
// (or move it on to a free workspace) instead of letting Firefox select an orphan tab of
// a workspace the window left earlier: that tab belongs to no sidebar the user sees, and
// a window that Firefox empties itself hands focus to the next window, so the next Cmd+W
// closes tabs there. An earlier iteration spawned a fresh tab here, which made Cmd+W spin
// (spawn, close, spawn). Cmd+Shift+W closes a window with tabs left and skips this.
// The decision lives in workspaces/EmptiedWorkspace.ts.
browser.tabs.onRemoved.addListener((tabId, removeInfo) => {
  // Firefox is already tearing the window down — don't double-close.
  if (removeInfo.isWindowClosing) return;
  const windowId =
    typeof removeInfo.windowId === 'number' && removeInfo.windowId >= 0
      ? removeInfo.windowId
      : null;
  if (windowId === null) return;
  const action = afterTabRemoved(
    {
      tabs,
      panels,
      workspaces,
      handoff: windowHandoff,
      takeRecentlyRemovedPanel: (id) => recentlyRemovedPanelTabIds.delete(id),
    },
    tabId,
    windowId,
  );
  switch (action.kind) {
    case 'none':
      return;
    case 'promote-panel':
      // The panel's tab keeps its docShell; chrome moves its <browser> to the main slot
      // without a reload, so repeated Cmd+W chews through one panel per press.
      void promoteLeftmostPanelToTab(action.workspaceId, action.panelTabId);
      return;
    case 'switch-window': {
      // Release ownership BEFORE delete so delete()'s own reassignment is a no-op for
      // this window; the activate() below picks the workspace instead.
      workspaces.forgetWindow(windowId);
      workspaces.delete(action.deleteWorkspaceId, { announceFallback: false });
      const result = workspaces.activate(action.candidateId, windowId);
      if (result !== 'activated') {
        console.warn(
          '[bento-tools] post-delete activate returned',
          result,
          '— window may be left with no active workspace',
        );
      }
      return;
    }
    case 'close-window':
      browser.windows
        .remove(windowId)
        .catch((err) => console.warn('[bento-tools] close-window-on-empty-workspace failed:', err));
      return;
  }
});

browser.tabs.onRemoved.addListener((tabId) => {
  addPanelMarker.forget(tabId);
});

// Workspace activation orchestrator. Two responsibilities the WorkspaceStore
// can't shoulder alone (it has no access to TabRegistry or browser.tabs):
//   1. Tabs always belong to a workspace, and the active workspace must
//      always have a focused tab. If the activated workspace has no tabs,
//      open a fresh newtab (which the tabs.onDeltas listener above will
//      auto-assign to the now-active workspace). If it has tabs, move the
//      Firefox tab focus into one of them so the content area matches what
//      the sidebar shows.
//   2. Side panels are per-workspace. Re-broadcast panels/sync on every
//      activation so chrome reconciles its panel strip to the new active
//      workspace's panels (could be empty, could be many — chrome handles
//      both via the same reconciler).
// Removed-workspace cleanup keeps the panel store from leaking entries.
async function handleWorkspaceActivation(
  wsId: string,
  targetWindowId: number | null,
): Promise<void> {
  // Taken when the activation is requested, before it waits: a later activation for the same
  // window (the window going A, B, A) supersedes this one even when the workspace matches again.
  const isLatestActivation = activationGenerations.begin(targetWindowId);
  // At startup this waits for the restore to finish; afterwards it resolves at once.
  await startupRestored;

  // Every await below can let the window switch to another workspace, and activations held
  // during boot all resume together: this one may be old news by the time it would act. Each
  // check sits after the await that precedes tabs being moved, created or selected, and a
  // superseded activation stops; the later one that replaced it does the work for its window.
  // The workspace alone cannot say so for A, B, A, which is why the generation was taken above.
  const isCurrent = () =>
    isLatestActivation() &&
    isActivationCurrent(wsId, targetWindowId, (windowId) => workspaces.getActiveId(windowId));
  if (!isCurrent()) return;

  // (0) Cross-window tab move: with the "one workspace per window"
  // invariant, a workspace's tabs (sidebar tabs AND panel tabs) follow
  // workspace ownership. When window B claims a workspace whose tabs
  // currently live in window A's gBrowser (orphans from a prior
  // workspace switch, or panels created when another window owned
  // this workspace), those tabs MUST relocate to B so the panel
  // reconciler in B can materialize <browser> elements and the user
  // can interact with them. Skipped for activations without a
  // windowId — those are tools-internal and don't have a target
  // window. Filtered STRICTLY by workspaceId === wsId so other
  // workspaces' tabs that happen to share a window aren't touched.
  if (targetWindowId !== null) {
    const stray = tabs
      .snapshot()
      .filter((t) => t.workspaceId === wsId && t.windowId !== targetWindowId)
      .map((t) => ({ id: t.id, pinned: t.pinned }));
    if (stray.length > 0) {
      try {
        await moveWorkspaceTabsToWindow(stray, targetWindowId, wsId);
      } catch (err) {
        console.warn('[bento-tools] cross-window tab move failed:', err);
      }
    }
  }

  if (!isCurrent()) return;

  const restoredParkedTabs = await restoreParkedTabsForWorkspace(wsId, targetWindowId, isCurrent);
  if (!isCurrent()) return;

  // (1) Ensure the workspace has a tab and that tab is focused. Panel
  // tabs are excluded from candidates here — they live in their own
  // <browser> elements in the side strip, not the main panel, so
  // making one the active gBrowser tab would put its content in the
  // main panel area (where another panel browser is already showing
  // the same URL). The sidebar's tab list also excludes panels via
  // useWorkspaceTabIds, so this matches what the user sees.
  //
  // wsTabs is filtered globally (across all windows) for an
  // activation without a windowId. For per-window activations we additionally
  // restrict to the target window — combined with the move step above,
  // every wsId tab now lives in targetWindowId, so this filter just
  // doubles as a safety check.
  const preferred = takePreferredWorkspaceActivationTab(wsId, targetWindowId);
  // A window that opened with tabs of its own (its initial tab, or tabs torn out of
  // another window) has no workspace tab yet only because they are not assigned.
  const {
    tabs: wsTabs,
    adopt: adoptable,
    create,
  } = await settleWorkspaceTabs({
    readTabs: () => {
      const panelTabIds = new Set(panels.getPanels(wsId));
      const inWorkspace = tabs
        .snapshot()
        .filter((t) => t.workspaceId === wsId && !panelTabIds.has(t.id));
      return targetWindowId !== null
        ? inWorkspace.filter((t) => t.windowId === targetWindowId)
        : inWorkspace;
    },
    parkedTabsRestored: Boolean(restoredParkedTabs),
    adoptable: async () =>
      targetWindowId === null
        ? []
        : tabsToAdopt({
            gate: adoptionGate,
            windowId: targetWindowId,
            snapshot: () => tabs.snapshot(),
            isClosing: (tabId) => tabs.isClosing(tabId),
            isPrivate: (tabId) => tabs.isPrivate(tabId),
            confirmUnassigned: (ids) => tabs.confirmUnassigned(ids),
          }),
  });
  if (!isCurrent()) return;
  // The tab selection below, awaited before the panels are emitted (selectThenEmitPanels).
  let selection: Promise<unknown> | null = null;
  if (adoptable.length > 0) {
    for (const adopted of adoptable) {
      tabs.assignWorkspaceEagerly(adopted.id, wsId);
      // A torn-out tab's SessionStore values are copied onto the new window's tab after
      // Bento's attach handler ran, so a panel marker can come back on a tab that is no
      // longer a panel (onActivated would treat it as a restored panel).
      if (!isPanelOrSubPanelTabId(adopted.id)) {
        void clearPanelMarker(adopted.id);
        void clearDevtoolsPanelMarker(adopted.id);
      }
    }
    if (!adoptable.some((adopted) => adopted.active)) {
      selection = activateNonPanelTab(
        adoptable[0]!.id,
        'activate adopted tab',
        targetWindowId ?? undefined,
        isCurrent,
      );
    }
  } else if (create) {
    try {
      // Selected only once its workspace marker is written, so chrome fades the switch. A tab
      // dragged away or closed meanwhile is replaced once while the window still shows wsId.
      await openWorkspaceFirstTabOnce({
        workspaceId: wsId,
        windowId: targetWindowId,
        tabs,
        stillCurrent: isCurrent,
      });
    } catch (err) {
      console.warn('[bento-tools] newtab for empty workspace failed:', err);
    }
  } else if (wsTabs.length > 0 && !hasSelectedWorkspaceTab(tabs.snapshot(), wsId, targetWindowId)) {
    // No tab of the workspace is selected in the window (a selected panel counts as one).
    // Restore the tab the user was last viewing in this workspace.
    // Falls back to the first tab when memory is empty (first
    // activation this session) or the remembered tab is gone /
    // moved / now a panel — wsTabs.find returns undefined in those
    // cases so the wsTabs[0] branch fires.
    const remembered = lastActiveTabByWorkspace.get(wsId);
    const target =
      (preferred !== undefined && wsTabs.find((t) => t.id === preferred)) ||
      (remembered !== undefined && wsTabs.find((t) => t.id === remembered)) ||
      wsTabs[0]!;
    selection = activateNonPanelTab(
      target.id,
      'activate workspace tab',
      target.windowId,
      isCurrent,
    );
  }
  if (!isCurrent()) return;

  // Panels go out only once the selection has settled: chrome must see the destination tab's
  // TabSelect first (selectThenEmitPanels).
  await selectThenEmitPanels(selection, isCurrent, () => {
    // (2) Lazy panel restore for inactive workspaces — runs once per
    // workspace per session. takePersistedUrls clears the entry so a
    // second activation is a no-op. restorePanelsForWorkspace also
    // emits panels/sync at the end, so we skip the explicit sync below
    // when restore actually had work to do.
    const hadPersisted = panels.workspacesWithPersistedUrls().includes(wsId);
    if (hadPersisted) {
      void restorePanelsForWorkspace(wsId, targetWindowId);
    } else {
      // (3) Sync panels for the now-active workspace.
      void emitPanelsSync(wsId, targetWindowId !== null ? { windowId: targetWindowId } : undefined);
    }
  });
}

workspaces.onDeltas((deltas) => {
  // Returned so a caller that flushes the store (a workspace delete) can wait for them.
  const activations: Promise<void>[] = [];
  for (const d of deltas) {
    if (d.kind === 'removed') {
      panels.removeWorkspace(d.id);
      lastActiveTabByWorkspace.delete(d.id);
      prunePreferredActivationTabs((_windowKey, workspaceId) => workspaceId === d.id);
      // A deleted workspace never activates again, so its parked sidebar tabs
      // would otherwise stay in storage forever.
      if (parkedWorkspaceTabs.delete(d.id)) persistParkedWorkspaceTabs();
      continue;
    }
    if (d.kind !== 'activated') continue;
    const targetWindowId = typeof d.windowId === 'number' ? d.windowId : null;
    activations.push(handleWorkspaceActivation(d.id, targetWindowId));
  }
  return Promise.all(activations).then(() => undefined);
});

browser.runtime.onConnectExternal.addListener((port) => {
  if (!isAuthorizedShellPort(port)) {
    console.warn('[bento-tools] rejecting unauthorized external port:', {
      name: port.name,
      senderId: port.sender?.id ?? null,
    });
    try {
      port.disconnect();
    } catch {
      // The sender may already have disconnected.
    }
    return;
  }
  connectedPorts.add(port);

  const send = (event: Event) => {
    try {
      port.postMessage(event);
    } catch (err) {
      console.warn('[bento-tools] postMessage failed (port may be disconnected):', err);
    }
  };

  // Subscribe to deltas synchronously so any tab/workspace/settings
  // mutations that happen DURING the bootReady await still reach this
  // port. Delivery is buffered (each onDeltas listener is invoked in
  // emit order); without this synchronous subscribe, mutations that
  // fire between addListener and the awaited send-snapshot would race
  // and the shell would miss them.
  const sendAudience = (audience: Audience, event: Event) => {
    try {
      port.postMessage(audienceMessage(audience, event));
    } catch (err) {
      console.warn('[bento-tools] postMessage failed (port may be disconnected):', err);
    }
  };
  // Workspace-bound state is addressed: regular documents get the regular graph,
  // a private window's documents get only that window's tabs and Private
  // workspace. Settings and other global events go to everyone.
  const unsubTabs = tabs.onDeltas((deltas) => {
    const { regular, privateByWindow } = partitionTabDeltas(tabs, deltas);
    if (regular.length > 0) sendAudience('regular', { type: 'tabs/changed', deltas: regular });
    for (const [privateWindowId, windowDeltas] of privateByWindow) {
      sendAudience({ privateWindowId }, { type: 'tabs/changed', deltas: windowDeltas });
    }
  });
  const unsubWorkspaces = workspaces.onDeltas((deltas) => {
    sendAudience('regular', { type: 'workspaces/changed', deltas });
  });
  const unsubPrivateWorkspaces = workspaces.onPrivateDeltas((privateWindowId, deltas) => {
    sendAudience({ privateWindowId }, { type: 'workspaces/changed', deltas });
  });
  const unsubSettings = settings.onChange((next) => {
    send({ type: 'settings/changed', settings: next, colorStamp: settings.colorStamp() });
  });
  const unsubPinnedPanels = pinnedPanels.onDeltas((deltas) => {
    sendAudience('regular', { type: 'pinnedPanels/changed', deltas });
  });
  const unsubTabFolders = tabFolders.onDeltas((deltas) => {
    sendAudience('regular', { type: 'tabFolders/changed', deltas });
  });

  // Every other message is a shell Action. shellActionIntake validates it
  // (exact keys, bounded fields, allowed URL schemes), drops claims of a source
  // window that no longer exists, and never throws. The shell document stamps
  // each dispatch with the WebExtension windowId of its chrome window; tools
  // uses it to scope per-window state (active workspace, panels/sync
  // emission). It is null only for a document outside Bento's chrome (Ladle, the
  // standalone preview) or when the mount script's window lookup failed;
  // handlers that need it then act on the workspace store's fallback.
  const shellActionIntake = createShellActionIntake({
    windows: shellWindows,
    run: (action, sourceWindowId) =>
      handle(action, {
        tabs,
        workspaces,
        settings,
        panels,
        pinnedPanels,
        tabFolders,
        savedPanels,
        bookmarks,
        send,
        sendAudience,
        syncPrivateWindow,
        sourceWindowPrivate: workspaces.isPrivateWindow(sourceWindowId),
        prepareRestoredTab: async (tabId) => {
          await restorePanelFromMarkerOnce(tabId, lastActiveNonPanelTabId);
        },
        broadcast: broadcastEvent,
        settingsDomain,
        emitPanelsSync,
        syncPanelMarkers: syncPanelMarkersForWorkspace,
        handoff: windowHandoff,
        preferWorkspaceActivationTab,
        sourceWindowId,
      }),
  });

  port.onMessage.addListener((message: unknown) => {
    // Settings results go back on this port only, never through the broadcast set.
    const claimed = settingsClient.handle(message, (result) => {
      try {
        port.postMessage(result);
      } catch (err) {
        console.warn(
          '[bento-tools] settings result not delivered (port may be disconnected):',
          err,
        );
      }
    });
    if (claimed) return;
    shellActionIntake(message);
  });

  port.onDisconnect.addListener(() => {
    connectedPorts.delete(port);
    unsubTabs();
    unsubWorkspaces();
    unsubPrivateWorkspaces();
    unsubSettings();
    unsubPinnedPanels();
    unsubTabFolders();
  });

  // Wait for bento-tools' init + restore + sweep chain to complete
  // before sending the initial snapshots. Without this, on cold boot
  // the initial panels/sync reflects pre-restore state (empty for the
  // active workspace) and the shell's readiness gate flips with an
  // empty panel filter — symptom: sidebar shows the unfiltered tab
  // list for ~hundreds of ms before the post-restore panels/sync
  // arrives and the filter kicks in.
  //
  // Shell documents that are listening during this sequence request no
  // snapshots of their own (see useToolsPort.ts, "Shell bus bootstrap" in
  // docs/technical/shell-chrome-bridge.md). Keep the snapshots below and
  // the per-workspace panels/sync complete, or those documents stay empty.
  // The bookmarks snapshot goes out only while the manager is on.
  void bootReady.then(() => {
    send({ type: 'tools/booted', version: '0.0.0' });
    sendAudience('regular', { type: 'tabs/snapshot', tabs: tabs.snapshotRegular() });
    const wsSnap = workspaces.snapshot();
    sendAudience('regular', {
      type: 'workspaces/snapshot',
      workspaces: wsSnap.workspaces,
      activeId: wsSnap.activeId,
      activeIdByWindow: wsSnap.activeIdByWindow,
    });
    send({
      type: 'settings/snapshot',
      settings: settings.snapshot(),
      colorStamp: settings.colorStamp(),
    });
    sendAudience('regular', { type: 'pinnedPanels/snapshot', entries: pinnedPanels.entries() });
    sendAudience('regular', { type: 'tabFolders/snapshot', folders: tabFolders.snapshot() });
    send({ type: 'savedPanels/snapshot', items: savedPanels.list() });
    // Not while a start (at boot or at runtime) is reading: the snapshot would say loadFailed, and
    // the start's announce (or the document's own request) follows.
    if (bookmarks.active && !bookmarks.loading) {
      sendAudience('regular', { type: 'bookmarks/snapshot', snapshot: bookmarks.snapshot() });
    }
    // Replay panels for EVERY workspace so a freshly mounted shell can
    // pre-populate its per-workspace panelsStore. Without this, the
    // sidebar tab-list filter (useWorkspaceTabIds) for non-active
    // workspaces would see an empty panel set, leaking panel tabs into
    // the sidebar during the workspace-switch slide animation until
    // the per-workspace panels/sync arrived. The active workspace has
    // had restorePanelsForWorkspace run by now (bootReady awaited it);
    // inactive workspaces stay lazy-restored on first activation, so
    // their sync here is the empty initial state until then.
    for (const ws of wsSnap.workspaces) {
      void emitPanelsSync(ws.id);
    }
    // Private windows that already said hello (tools restarted under them).
    for (const privateWindowId of workspaces.privateWindowIds()) syncPrivateWindow(privateWindowId);
  });
});
