// Routes incoming Action messages from bento-shell to the appropriate
// tools-side handler. Each Action either fires a side effect (close tab,
// switch tab, mutate workspace) or asks tools to broadcast state.
//
// Per-tab workspace assignment (tab/assignWorkspace) lands in PR-3b once
// the browser.sessions wrapper exists; until then it's a no-op stub so the
// type union stays exhaustive.

import type { AudienceEvent } from '@shared/audience-event';
import type {
  Action,
  AddrbarRestoreOutcome,
  Event,
  ExternalMergeErrorCode,
  ExternalMergeProgress,
  PinnedPanelEntry,
  TabSnapshot,
  WireAction,
} from '@shared/protocol';
import { isDedupableUrl } from '@shared/tab-duplicates';
import { splitWindowLocalSettings } from '@shared/windowLocalSettings';
import { isEphemeralWorkspaceId } from '../workspaces/ephemeral';
import { moveWorkspaceTabsToWindow } from '../tabs/AdoptedTab';
import type { TabRegistry } from '../tabs/TabRegistry';
import type { WorkspaceStore } from '../workspaces/WorkspaceStore';
import type { WindowHandoffGuard } from '../workspaces/EmptiedWorkspace';
import { activateWorkspaceInWindow } from '../workspaces/activateInWindow';
import { openWorkspaceFirstTabOnce } from '../workspaces/FirstTab';
import type { SettingsStore } from '../settings/SettingsStore';
import type { PanelStore } from '../panels/PanelStore';
import type { PinnedPanelsStore } from '../pinnedPanels/PinnedPanelsStore';
import type { PanelRestoreLocation } from '../panels/PanelLayout';
import { livePanelIds } from '../panels/PanelPromotion';
import type { TabFolderStore } from '../tabFolders/TabFolderStore';
import type { SavedPanelsStore } from '../saved-panels/SavedPanelsStore';
import type { BookmarksStore } from '../bookmarks/BookmarksStore';
import { handleBookmarksAction, isBookmarksAction } from '../bookmarks/bookmarksActions';
import type { SettingsDomainService } from '../settings-domain/SettingsDomainService';
import {
  clearDevtoolsPanelMarker,
  clearPanelMarker,
  readDevtoolsPanelMarker,
  setDevtoolsPanelMarker,
} from '../panels/SessionMarker';
import { searchAddressResults } from '../search/AddressSearch';
import { eligibleClosedTabs } from '../search/ClosedSessions';
import { readPrivacySnapshot, readSearchEnginesSnapshot } from '../privacy/ProtectionLevels';
import { executeExternalMerge } from '../externalMerge/ExternalMergeExecutor';
import { loadExternalMergeSources } from '../externalMerge/loadExternalMergeSources';
import { normalizeExternalSession } from '../externalMerge/normalizeExternalSession';
import {
  ExternalMergeError,
  externalMergeErrorCode,
  type ExternalSessionSnapshot,
} from '../externalMerge/sourceTypes';

let externalMergeInFlightOperationId: string | null = null;
let externalMergeAbortController: AbortController | null = null;
let externalMergeCancelSentOperationId: string | null = null;
const EXTERNAL_MERGE_CANCELLED_MESSAGE = 'Browser session merge was cancelled.';

async function emitPrivacySnapshot(ctx: HandlerContext): Promise<void> {
  try {
    const privacy = await readPrivacySnapshot();
    ctx.send({ type: 'privacy/snapshot', privacy });
  } catch (err) {
    console.warn('[bento-tools] emitPrivacySnapshot failed:', err);
  }
}

async function emitSearchEnginesSnapshot(ctx: HandlerContext): Promise<void> {
  try {
    const snapshot = await readSearchEnginesSnapshot();
    ctx.send({ type: 'searchEngines/snapshot', snapshot });
  } catch (err) {
    console.warn('[bento-tools] emitSearchEnginesSnapshot failed:', err);
    ctx.send({
      type: 'searchEngines/snapshot',
      snapshot: { defaultSearchEngine: '', availableSearchEngines: [] },
    });
  }
}

function externalMergeMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  if (!message || message.includes('/') || message.includes('\\')) {
    return 'Browser session merge failed.';
  }
  return message;
}

function externalMergeCode(err: unknown): ExternalMergeErrorCode | undefined {
  const explicit = externalMergeErrorCode(err);
  if (explicit) return explicit;
  const message = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  if (message.includes('unknown')) return 'unknown-source';
  if (message.includes('unreadable')) return 'unreadable';
  if (message.includes('unsupported')) return 'unsupported-session';
  return undefined;
}

function externalMergeCancellationError(): ExternalMergeError {
  return new ExternalMergeError('cancelled', EXTERNAL_MERGE_CANCELLED_MESSAGE);
}

function throwIfExternalMergeCancelled(signal: AbortSignal): void {
  if (signal.aborted) throw externalMergeCancellationError();
}

function getTabLoadUrl(tab: browser.tabs.Tab): string | null {
  const pendingUrl =
    typeof (tab as browser.tabs.Tab & { pendingUrl?: unknown }).pendingUrl === 'string'
      ? ((tab as browser.tabs.Tab & { pendingUrl?: string }).pendingUrl ?? '')
      : '';
  const url = tab.url && tab.url !== 'about:blank' ? tab.url : pendingUrl;
  return url && url !== 'about:blank' ? url : null;
}

const pinnedPanelOpenInFlight = new Set<string>();

function pinnedPanelOpenKey(workspaceId: string, entry: PinnedPanelEntry): string {
  return `${workspaceId}\u0000${entry.order}\u0000${entry.url ?? entry.tabId}`;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function setTabPinned(ctx: HandlerContext, tabId: number, pinned: boolean): Promise<void> {
  const before = ctx.tabs.snapshot().find((tab) => tab.id === tabId);
  try {
    if (before?.pinned !== pinned) {
      await browser.tabs.update(tabId, { pinned });
    }
    if (before?.folderId !== undefined) {
      await ctx.tabs.setFolder(tabId, null);
    }
  } catch (err) {
    console.warn('[bento-tools] tab/setPinned failed:', err);
  }
}

async function activatePromotedPanelTab(
  ctx: HandlerContext,
  workspaceId: string,
  tabId: number,
  label: string,
): Promise<{ ok: true; windowId?: number } | { ok: false }> {
  if (!Number.isFinite(tabId)) return { ok: false };
  if (ctx.tabs.isClosing(tabId)) return { ok: false };
  ctx.tabs.assignWorkspaceEagerly(tabId, workspaceId);
  try {
    const live = await browser.tabs.get(tabId);
    const windowId =
      typeof live.windowId === 'number' && live.windowId >= 0 ? live.windowId : undefined;
    await browser.tabs.update(tabId, { active: true });
    return windowId !== undefined ? { ok: true, windowId } : { ok: true };
  } catch (err) {
    console.warn(`[bento-tools] ${label} failed:`, tabId, err);
    return { ok: false };
  }
}

async function promoteLeftmostPanelToTabAfterMove(
  ctx: HandlerContext,
  workspaceId: string,
  tabId: number,
): Promise<void> {
  if (!ctx.panels.remove(workspaceId, tabId)) return;

  // Clear the marker before activation. A promoted panel is now a normal
  // sidebar tab; leaving bento.isPanel set makes the activation guard in
  // background.ts treat it as a restored panel and bounce focus away.
  await clearPanelMarker(tabId);
  ctx.syncPanelMarkers(workspaceId);

  const activated = await activatePromotedPanelTab(
    ctx,
    workspaceId,
    tabId,
    'assignWorkspace promote-panel activate',
  );

  ctx.emitPanelsSync(
    workspaceId,
    activated.ok && activated.windowId !== undefined ? { windowId: activated.windowId } : undefined,
  );
}

async function promoteLeftmostPanelBeforeMainClose(
  ctx: HandlerContext,
  workspaceId: string,
  tabId: number,
): Promise<boolean> {
  const originalPosition = ctx.panels.getPanels(workspaceId).indexOf(tabId);
  if (!ctx.panels.remove(workspaceId, tabId)) return false;

  // A promoted panel becomes the real main tab before the old main tab
  // is removed. Clearing the marker first prevents the activation guard
  // in background.ts from bouncing focus back to the tab we are closing.
  await clearPanelMarker(tabId);
  ctx.syncPanelMarkers(workspaceId);

  const activated = await activatePromotedPanelTab(
    ctx,
    workspaceId,
    tabId,
    'tab/closeMain promote-panel activate',
  );
  if (!activated.ok) {
    ctx.panels.insertAt(workspaceId, tabId, originalPosition);
    ctx.syncPanelMarkers(workspaceId);
    ctx.emitPanelsSync(workspaceId);
    return false;
  }

  ctx.emitPanelsSync(
    workspaceId,
    activated.windowId !== undefined ? { windowId: activated.windowId } : undefined,
  );
  return true;
}

/**
 * The workspace a main-slot close concerns: the tab's own, else the one its window shows.
 * Read before the tab is marked closing, which drops the tab's workspace.
 */
function mainTabWorkspaceId(ctx: HandlerContext, tabId: number): string | null {
  const tab = ctx.tabs.snapshot().find((candidate) => candidate.id === tabId);
  return (
    tab?.workspaceId ??
    (typeof ctx.sourceWindowId === 'number' ? ctx.workspaces.getActiveId(ctx.sourceWindowId) : null)
  );
}

/**
 * The panel that takes over when the main tab `tabId` of `workspaceId` closes: the leftmost
 * panel still open, when no normal tab of the workspace would remain. Callers mark `tabId`
 * (and any tabs closing with it) closing first: marking drops a tab's workspace, so those
 * tabs no longer count.
 */
function panelToPromoteOnMainClose(
  ctx: HandlerContext,
  tabId: number,
  workspaceId: string,
): number | undefined {
  const sourceWindowId = ctx.sourceWindowId;
  const panelTabIds = ctx.panels.getPanels(workspaceId);
  const panelTabIdSet = new Set(panelTabIds);
  const snapshot = ctx.tabs.snapshot();
  const hasRemainingNormalTab = snapshot.some((candidate) => {
    if (candidate.id === tabId) return false;
    if (candidate.workspaceId !== workspaceId) return false;
    if (typeof sourceWindowId === 'number' && candidate.windowId !== sourceWindowId) return false;
    return !panelTabIdSet.has(candidate.id);
  });
  if (hasRemainingNormalTab) return undefined;
  // A panel whose own close is in flight cannot become the main tab.
  return livePanelIds(panelTabIds, snapshot, (id) => ctx.tabs.isClosing(id))[0];
}

/** Make `panelTabId` the main tab, then close `tabId`, which is already marked closing. */
async function promoteThenCloseMainTab(
  ctx: HandlerContext,
  tabId: number,
  workspaceId: string,
  panelTabId: number,
  closeOptions: SidebarCloseOptions,
): Promise<void> {
  const promoted = await promoteLeftmostPanelBeforeMainClose(ctx, workspaceId, panelTabId);
  await closeTabAsRemoved(ctx, tabId, {
    delayMs: promoted ? 80 : 0,
    label: 'tab/closeMain',
    ...closeOptions,
  });
}

async function closeMainTabWithPanelPromotion(ctx: HandlerContext, tabId: number): Promise<void> {
  const workspaceId = mainTabWorkspaceId(ctx, tabId);
  const close = beginSidebarClose(ctx, tabId, await isDevtoolsTab(ctx, tabId));
  await close.marked;

  const panelTabId = workspaceId ? panelToPromoteOnMainClose(ctx, tabId, workspaceId) : undefined;
  if (workspaceId && panelTabId !== undefined) {
    await promoteThenCloseMainTab(ctx, tabId, workspaceId, panelTabId, close.options);
    return;
  }
  await closeTabAsRemoved(ctx, tabId, { label: 'tab/closeMain', ...close.options });
}

function shouldCloseTabThroughMainPromotion(ctx: HandlerContext, tabId: number): boolean {
  const tab = ctx.tabs.snapshot().find((candidate) => candidate.id === tabId);
  if (!tab?.active) return false;
  if (
    typeof ctx.sourceWindowId === 'number' &&
    typeof tab.windowId === 'number' &&
    tab.windowId !== ctx.sourceWindowId
  ) {
    return false;
  }
  return ctx.panels.findWorkspacesContainingTab(tabId).length === 0;
}

function pickAvailableWorkspaceAfterDeleting(
  ctx: HandlerContext,
  deletingWorkspaceId: string,
  preferredWorkspaceId: string,
  windowId: number,
): string | null {
  const ownedByOthers = new Set(
    Object.entries(ctx.workspaces.getActiveIdByWindow())
      .filter(([k]) => Number(k) !== windowId)
      .map(([, v]) => v),
  );
  const workspaces = ctx.workspaces.snapshot().workspaces;
  const preferred = workspaces.find(
    (w) =>
      w.id === preferredWorkspaceId && w.id !== deletingWorkspaceId && !ownedByOthers.has(w.id),
  );
  if (preferred) return preferred.id;
  return (
    workspaces.find((w) => w.id !== deletingWorkspaceId && !ownedByOthers.has(w.id))?.id ?? null
  );
}

function nextDefaultWorkspaceName(ctx: HandlerContext): string {
  const existing = ctx.workspaces.snapshot().workspaces;
  const taken = new Set(existing.map((w) => w.name));
  let idx = existing.length + 1;
  let name = `Workspace ${idx}`;
  while (taken.has(name)) {
    idx += 1;
    name = `Workspace ${idx}`;
  }
  return name;
}

function uniqueTabIds(ids: readonly unknown[] | undefined): number[] {
  if (!Array.isArray(ids)) return [];
  return Array.from(
    new Set(ids.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id >= 0)),
  );
}

async function assignTabsToWorkspace(
  ctx: HandlerContext,
  ids: number[],
  workspaceId: string,
  options: { cleanup?: boolean } = {},
): Promise<Set<string>> {
  if (!ctx.workspaces.has(workspaceId)) return new Set();
  const sourceWorkspaceIds = new Set<string>();
  const knownTabs = new Set(ctx.tabs.snapshot().map((tab) => tab.id));

  for (const id of uniqueTabIds(ids)) {
    if (!knownTabs.has(id)) continue;
    const before = ctx.tabs.snapshot().find((t) => t.id === id);
    if (!before || before.workspaceId === workspaceId) continue;
    const fromWorkspaceId = before.workspaceId;
    await ctx.tabs.assignWorkspace(id, workspaceId);
    if (fromWorkspaceId && fromWorkspaceId !== workspaceId) {
      sourceWorkspaceIds.add(fromWorkspaceId);
    }
  }

  if (options.cleanup !== false) {
    for (const fromWorkspaceId of sourceWorkspaceIds) {
      await cleanupWorkspaceAfterTabMove(ctx, -1, fromWorkspaceId, workspaceId);
    }
  }
  return sourceWorkspaceIds;
}

async function cleanupWorkspaceAfterTabMove(
  ctx: HandlerContext,
  movedTabId: number,
  fromWorkspaceId: string,
  toWorkspaceId: string,
): Promise<void> {
  const panelTabIds = ctx.panels.getPanels(fromWorkspaceId);
  const panelTabIdSet = new Set(panelTabIds);
  const remainingNormalTabs = ctx.tabs
    .snapshot()
    .filter(
      (t) => t.id !== movedTabId && t.workspaceId === fromWorkspaceId && !panelTabIdSet.has(t.id),
    );
  if (remainingNormalTabs.length > 0) return;

  const promotablePanelIds = livePanelIds(panelTabIds, ctx.tabs.snapshot(), (id) =>
    ctx.tabs.isClosing(id),
  );
  if (promotablePanelIds.length > 0) {
    await promoteLeftmostPanelToTabAfterMove(ctx, fromWorkspaceId, promotablePanelIds[0]!);
    return;
  }

  const sourceWindowId = ctx.sourceWindowId;
  const isActiveInSourceWindow =
    typeof sourceWindowId === 'number' &&
    ctx.workspaces.getActiveId(sourceWindowId) === fromWorkspaceId;

  if (isActiveInSourceWindow) {
    const candidate = pickAvailableWorkspaceAfterDeleting(
      ctx,
      fromWorkspaceId,
      toWorkspaceId,
      sourceWindowId,
    );
    if (candidate) {
      ctx.workspaces.forgetWindow(sourceWindowId);
      ctx.workspaces.delete(fromWorkspaceId, { announceFallback: false });
      const result = ctx.workspaces.activate(candidate, sourceWindowId);
      if (result !== 'activated' && result !== 'noop') {
        console.warn(
          '[bento-tools] assignWorkspace post-delete activate returned',
          result,
          '— window may be left with no active workspace',
        );
      }
      return;
    }
  }

  ctx.workspaces.delete(fromWorkspaceId);
}

const TAB_REMOVE_RETRY_DELAYS_MS = [150, 500, 1200];

async function tabWindowId(tabId: number): Promise<number | null> {
  try {
    const { windowId } = await browser.tabs.get(tabId);
    return typeof windowId === 'number' && windowId >= 0 ? windowId : null;
  } catch {
    return null;
  }
}

async function tabStillExists(tabId: number): Promise<boolean> {
  try {
    await browser.tabs.get(tabId);
    return true;
  } catch {
    return false;
  }
}

/**
 * What a close must put back if Firefox keeps the tab. `markClosing` and the
 * panel removal drop these bindings before Firefox commits the close, so they
 * are captured first.
 */
interface CloseUndo {
  workspaceId?: string;
  folderId?: string;
  widthPx?: number;
  headerHidden: boolean;
  panels: Array<{ workspaceId: string; location: PanelRestoreLocation }>;
}

function captureCloseUndo(ctx: HandlerContext, tabId: number): CloseUndo {
  const tab = ctx.tabs.snapshot().find((candidate) => candidate.id === tabId);
  return {
    workspaceId: tab?.workspaceId,
    folderId: tab?.folderId,
    widthPx: ctx.panels.getWidth(tabId),
    headerHidden: ctx.panels.getHeaderHidden(tabId),
    panels: ctx.panels.findWorkspacesContainingTab(tabId).map((workspaceId) => ({
      workspaceId,
      location: ctx.panels.getPanelRestoreLocation(workspaceId, tabId),
    })),
  };
}

/**
 * Undo a close that Firefox did not carry out (the user chose "Stay" on a
 * beforeunload prompt): clear the closing marker, give the tab its workspace
 * and folder back, and re-insert it where it was in each panel layout.
 *
 * The prompt can stay open while windows switch workspace. If the window that
 * holds the tab no longer shows the workspace the tab was closed from, putting
 * it back there would leave the tab (or its panel slot) in a workspace the tab's
 * window is not rendering. The tab then joins the workspace its window shows, as
 * a normal tab.
 */
async function restoreKeptTab(ctx: HandlerContext, tabId: number, undo: CloseUndo): Promise<void> {
  const windowId = (await tabWindowId(tabId)) ?? ctx.sourceWindowId;
  const shownWorkspaceId = ctx.workspaces.getActiveId(windowId);
  const originalId = undo.workspaceId;
  // A private window's Private workspace is not in the regular list, so existence is asked
  // for the window the tab is in.
  if (
    originalId === undefined ||
    !ctx.workspaces.hasForWindow(originalId, windowId) ||
    shownWorkspaceId !== originalId
  ) {
    // An opted-in close kept the old session keys after clearing live membership.
    // The fallback must discard them before the kept tab joins its window's workspace.
    await Promise.all(
      ['bento.workspaceId', 'bento.folderId'].map((key) =>
        browser.sessions.removeTabValue(tabId, key).catch(() => {
          // A missing value is already the desired state.
        }),
      ),
    );
    await ctx.tabs.unmarkClosing(tabId);
    if (shownWorkspaceId) await ctx.tabs.assignWorkspace(tabId, shownWorkspaceId);
    if (undo.panels.length > 0) {
      // The panel marker stays on a closing tab; a marked tab that is no longer a panel
      // would be treated as a restored panel when it activates.
      void clearPanelMarker(tabId);
      void clearDevtoolsPanelMarker(tabId);
    }
    return;
  }
  await ctx.tabs.unmarkClosing(tabId);
  await ctx.tabs.assignWorkspace(
    tabId,
    originalId,
    undo.folderId ? { preserveFolderId: undo.folderId } : {},
  );
  const restoredIn = undo.panels.filter(
    ({ workspaceId: panelWorkspaceId, location }) =>
      ctx.workspaces.hasForWindow(panelWorkspaceId, windowId) &&
      ctx.panels.insertAtRestoreLocation(panelWorkspaceId, tabId, location),
  );
  if (restoredIn.length === 0) return;
  // PanelStore.remove dropped these once the tab left its last layout.
  if (undo.widthPx !== undefined) ctx.panels.setWidth(tabId, undo.widthPx);
  if (undo.headerHidden) ctx.panels.setHeaderHidden(tabId, true);
  for (const { workspaceId: panelWorkspaceId } of restoredIn) {
    ctx.syncPanelMarkers(panelWorkspaceId);
    ctx.emitPanelsSync(panelWorkspaceId);
  }
}

/**
 * Remove a tab Bento already marked closing, retrying transient failures.
 * Resolves 'kept' when the tab is still alive afterwards: `tabs.remove`
 * resolves even when the user cancels a beforeunload prompt, and a committed
 * close has already dropped the tab id (TabClose) when it does.
 */
async function removeMarkedTab(tabId: number, label: string): Promise<'removed' | 'kept'> {
  for (let attempt = 0; ; attempt++) {
    try {
      await browser.tabs.remove(tabId);
      return (await tabStillExists(tabId)) ? 'kept' : 'removed';
    } catch (err) {
      await delay(80);
      if (!(await tabStillExists(tabId))) return 'removed';
      const retryDelayMs = TAB_REMOVE_RETRY_DELAYS_MS[attempt];
      if (retryDelayMs === undefined) {
        if (!String(err).includes('Invalid tab ID')) {
          console.warn(`[bento-tools] ${label}: tabs.remove failed after retries:`, tabId, err);
        }
        return 'kept';
      }
      await delay(retryDelayMs);
    }
  }
}

/** Settles once the tab is gone, or was kept and put back; callers that do not wait `void` it. */
function removeMarkedTabAndRestoreIfKept(
  ctx: HandlerContext,
  tabId: number,
  label: string,
  undo: CloseUndo | null,
): Promise<void> {
  return removeMarkedTab(tabId, label)
    .then((outcome) => (outcome === 'kept' && undo ? restoreKeptTab(ctx, tabId, undo) : undefined))
    .catch((err) =>
      console.warn(`[bento-tools] ${label}: restoring a kept tab failed:`, tabId, err),
    );
}

interface CloseTabOptions {
  delayMs?: number;
  label?: string;
  clearPanelMarker?: boolean;
  /** Captured by callers that already stripped the tab's bindings. */
  undo?: CloseUndo;
  /** False for ephemeral tabs (DevTools) that should not outlive a failed close. */
  restoreIfKept?: boolean;
  preserveSessionMembership?: boolean;
}

async function closeTabAsRemoved(
  ctx: HandlerContext,
  tabId: number,
  options: CloseTabOptions = {},
): Promise<void> {
  const undo =
    options.restoreIfKept === false ? null : (options.undo ?? captureCloseUndo(ctx, tabId));
  await ctx.tabs.markClosing(tabId, {
    preserveSessionMembership: options.preserveSessionMembership,
  });
  if (options.clearPanelMarker) {
    void clearPanelMarker(tabId);
    void clearDevtoolsPanelMarker(tabId);
  }
  const start = () =>
    removeMarkedTabAndRestoreIfKept(ctx, tabId, options.label ?? 'tab/close', undo);
  if (typeof options.delayMs === 'number' && options.delayMs > 0) {
    setTimeout(start, options.delayMs);
  } else {
    start();
  }
}

function closeDevtoolsTabs(ctx: HandlerContext, tabIds: Set<number>, label: string): void {
  for (const tabId of tabIds) {
    ctx.pinnedPanels.removeForTab(tabId);
    void closeTabAsRemoved(ctx, tabId, {
      label,
      clearPanelMarker: true,
      restoreIfKept: false,
    });
  }
}

async function isDevtoolsTab(ctx: HandlerContext, tabId: number): Promise<boolean> {
  return (
    ctx.panels
      .findWorkspacesContainingTab(tabId)
      .some((workspaceId) => ctx.panels.isDevtoolsPanel(workspaceId, tabId)) ||
    (await readDevtoolsPanelMarker(tabId))
  );
}

/** How long a panel's own removal waits when closing it promotes a child, so the layout settles first. */
const PROMOTED_CHILD_REMOVE_DELAY_MS = 500;

type SidebarCloseOptions = Pick<
  CloseTabOptions,
  'undo' | 'preserveSessionMembership' | 'restoreIfKept' | 'clearPanelMarker'
>;

interface SidebarClose {
  /** Settles once the tab's closing mark is persisted. */
  marked: Promise<void>;
  /** What `closeTabAsRemoved` needs to finish this close. */
  options: SidebarCloseOptions;
}

/**
 * Start closing a sidebar tab: capture what a kept tab gets back, drop a DevTools tab's pinned
 * binding, and mark the tab closing. Everything but the mark's session writes happens
 * synchronously, and the shell's row delta is queued before the first await, so a batch can
 * start many of these in one pass and have all their rows leave in one frame.
 */
function beginSidebarClose(ctx: HandlerContext, tabId: number, isDevtools: boolean): SidebarClose {
  // Captured first: marking drops the bindings a kept tab must get back.
  const undo = isDevtools ? undefined : captureCloseUndo(ctx, tabId);
  if (isDevtools) ctx.pinnedPanels.removeForTab(tabId);
  return {
    marked: ctx.tabs.markClosing(tabId, { preserveSessionMembership: !isDevtools }),
    options: {
      undo,
      preserveSessionMembership: !isDevtools,
      restoreIfKept: !isDevtools,
      clearPanelMarker: isDevtools,
    },
  };
}

/**
 * Take a closing tab out of every panel layout that holds it; the workspaces whose panels changed
 * are added to `touched` for `syncPanelLayouts`. True when a child was promoted into the layout, so
 * the tab's own removal should wait for the layout to settle.
 *
 * The tab's bento.isPanel session marker stays in place: Firefox carries it through the
 * closed-tab entry, and Cmd+Shift+T uses it to restore the tab as a panel instead of a normal tab.
 */
function removeFromPanelLayouts(ctx: HandlerContext, tabId: number, touched: Set<string>): boolean {
  let promotesChild = false;
  for (const workspaceId of ctx.panels.findWorkspacesContainingTab(tabId)) {
    const status = ctx.panels.getPanelLayoutStatus(workspaceId, tabId);
    const promoted =
      status === 'subdivision-top' ||
      status === 'chooser-owner' ||
      status === 'subdivision-bottom' ||
      status === 'split-child';
    if (ctx.panels.remove(workspaceId, tabId) && promoted) promotesChild = true;
    touched.add(workspaceId);
  }
  return promotesChild;
}

function syncPanelLayouts(ctx: HandlerContext, workspaceIds: Iterable<string>): void {
  for (const workspaceId of workspaceIds) {
    ctx.syncPanelMarkers(workspaceId);
    ctx.emitPanelsSync(workspaceId);
  }
}

async function closeTabFromSidebar(ctx: HandlerContext, tabId: number): Promise<void> {
  if (shouldCloseTabThroughMainPromotion(ctx, tabId)) {
    await closeMainTabWithPanelPromotion(ctx, tabId);
    return;
  }
  // Removing the panel also drops its DevTools link. Capture classification first,
  // including the marker fallback for a toolbox no longer present in a layout.
  const close = beginSidebarClose(ctx, tabId, await isDevtoolsTab(ctx, tabId));
  await close.marked;
  const touched = new Set<string>();
  const promotesChild = removeFromPanelLayouts(ctx, tabId, touched);
  syncPanelLayouts(ctx, touched);
  await closeTabAsRemoved(ctx, tabId, {
    delayMs: promotesChild ? PROMOTED_CHILD_REMOVE_DELAY_MS : 0,
    label: 'tab/close',
    ...close.options,
  });
}

/**
 * Close several sidebar tabs as one motion. Every tab is marked closing in one synchronous pass, so
 * the shell's delta flush drops all their rows together, and Firefox removes them with one
 * `tabs.remove`. A single tab takes the single-tab path.
 *
 * Where the batch differs from closing the tabs one by one:
 * - A tab whose panel removal promotes a child keeps its delayed single removal, and counts as
 *   pending for the last-tab policy until that settles.
 * - The active main tab goes through panel promotion when none of the workspace's normal tabs
 *   would remain (judged after every tab is marked), else it joins the batch, where Firefox closes
 *   it last and selects a successor outside the batch.
 * - `tabs.remove` resolves after every beforeunload prompt is answered, so a batch tab that still
 *   exists afterwards was kept ("Stay") and gets its bindings back.
 */
async function closeTabsFromSidebar(
  ctx: HandlerContext,
  requestedIds: readonly unknown[] | undefined,
): Promise<void> {
  const liveOf = (ids: readonly number[]) => {
    const live = new Set(ctx.tabs.snapshot().map((tab) => tab.id));
    return ids.filter((id) => live.has(id));
  };
  const requested = liveOf(uniqueTabIds(requestedIds));
  if (requested.length < 2) {
    if (requested[0] !== undefined) await closeTabFromSidebar(ctx, requested[0]);
    return;
  }

  // Classify first, without changing anything: the reads are async, and the marking pass below
  // must not wait between tabs.
  const devtoolsById = new Map(
    await Promise.all(requested.map(async (id) => [id, await isDevtoolsTab(ctx, id)] as const)),
  );
  const ids = liveOf(requested);
  // Read before the pass: marking drops the main tab's workspace.
  const mainTabId = ids.find((id) => shouldCloseTabThroughMainPromotion(ctx, id));
  const mainWorkspaceId = mainTabId === undefined ? null : mainTabWorkspaceId(ctx, mainTabId);

  const touched = new Set<string>();
  const closes = ids.map((id) => {
    const close = beginSidebarClose(ctx, id, devtoolsById.get(id) === true);
    return { id, close, delayRemove: removeFromPanelLayouts(ctx, id, touched) };
  });
  syncPanelLayouts(ctx, touched);

  const mainPanelTabId =
    mainTabId !== undefined && mainWorkspaceId
      ? panelToPromoteOnMainClose(ctx, mainTabId, mainWorkspaceId)
      : undefined;
  const batch: typeof closes = [];
  const delayed: typeof closes = [];
  for (const entry of closes) {
    if (entry.delayRemove) {
      delayed.push(entry);
    } else if (entry.id === mainTabId && mainWorkspaceId && mainPanelTabId !== undefined) {
      void promoteThenCloseMainTab(
        ctx,
        entry.id,
        mainWorkspaceId,
        mainPanelTabId,
        entry.close.options,
      );
    } else {
      batch.push(entry);
    }
  }
  const pending = [...batch, ...delayed];
  if (pending.length === 0) return;

  const endBatch = ctx.tabs.beginBatchRemoval(pending.map(({ id }) => id));
  try {
    await Promise.all(pending.map(({ close }) => close.marked));
    for (const { id, close } of pending) {
      if (!close.options.clearPanelMarker) continue;
      void clearPanelMarker(id);
      void clearDevtoolsPanelMarker(id);
    }
    await Promise.all([
      batch.length > 0
        ? removeMarkedTabs(
            ctx,
            batch.map(({ id, close }) => ({ id, undo: close.options.undo })),
          )
        : undefined,
      ...delayed.map(async ({ id, close }) => {
        await delay(PROMOTED_CHILD_REMOVE_DELAY_MS);
        await removeMarkedTabAndRestoreIfKept(ctx, id, 'tabs/close', close.options.undo ?? null);
      }),
    ]);
  } finally {
    endBatch();
  }
}

/**
 * Remove tabs already marked closing with one `tabs.remove`, then restore the ones Firefox kept.
 * `tabs.remove(ids)` checks every id before closing anything, so one tab that is already gone
 * rejects the whole call; each tab is then closed on its own, which tolerates that.
 */
async function removeMarkedTabs(
  ctx: HandlerContext,
  tabs: ReadonlyArray<{ id: number; undo: CloseUndo | undefined }>,
): Promise<void> {
  try {
    await browser.tabs.remove(tabs.map(({ id }) => id));
  } catch (err) {
    if (!String(err).includes('Invalid tab ID')) {
      console.warn('[bento-tools] tabs/close: tabs.remove failed, closing one by one:', err);
    }
    await Promise.all(
      tabs.map(({ id, undo }) =>
        removeMarkedTabAndRestoreIfKept(ctx, id, 'tabs/close', undo ?? null),
      ),
    );
    return;
  }
  // The call returns after Firefox settled every beforeunload prompt: a tab still here was kept.
  await Promise.all(
    tabs.map(async ({ id, undo }) => {
      if (!undo || !(await tabStillExists(id))) return;
      await restoreKeptTab(ctx, id, undo).catch((err) =>
        console.warn('[bento-tools] tabs/close: restoring a kept tab failed:', id, err),
      );
    }),
  );
}

/**
 * The "close duplicates" that can still be undone, per window: a newer close in the same window
 * replaces it and its undo consumes it. Firefox gives a closed tab a session entry but keeps no
 * tab id in it, so the entries are found at undo time: those not in `before`, from the same
 * window, with the closed addresses.
 */
const duplicateCloseUndo = new Map<
  number,
  {
    operationId: string;
    /** Session ids of the closed entries that existed before this close. */
    before: ReadonlySet<string>;
    /** One address per closed tab, in close order. */
    urls: string[];
    /** The position in `urls` of the active tab the close took away, if it did. */
    activeIndex?: number;
    /** The space the window showed at the close. */
    workspaceId: string | null;
  }
>();

type ClosedTab = browser.sessions.Session & {
  tab: browser.tabs.Tab & { sessionId: string; url: string };
};

async function recentlyClosedTabs(): Promise<ClosedTab[]> {
  const sessions = await browser.sessions.getRecentlyClosed();
  return sessions.filter(
    (session): session is ClosedTab =>
      !session.window &&
      typeof session.tab?.sessionId === 'string' &&
      typeof session.tab.url === 'string',
  );
}

/**
 * Close the duplicates the sidebar named, as one sidebar batch close (`closeTabsFromSidebar`).
 * A tab closes only when it is an unpinned regular tab of the sending window and another copy of
 * its address stays open in its workspace, so a stale request never closes the last copy or a
 * pinned one. When the active tab closes, a kept copy (pinned first) is selected first, so Firefox
 * does not pick an unrelated one.
 */
async function closeDuplicateTabs(
  ctx: HandlerContext,
  operationId: string,
  requestedIds: readonly number[],
): Promise<void> {
  const windowId = ctx.sourceWindowId;
  if (typeof windowId !== 'number') return;
  const isSidebarTab = (tab: TabSnapshot) =>
    tab.windowId === windowId &&
    tab.workspaceId !== undefined &&
    isDedupableUrl(tab.url) &&
    !ctx.tabs.isClosing(tab.id) &&
    ctx.panels.findWorkspacesContainingTab(tab.id).length === 0;
  const sidebarTabs = ctx.tabs.snapshot().filter(isSidebarTab);
  const named = new Set(uniqueTabIds(requestedIds));
  // Pinned copies always stay, so they count as kept copies.
  const requested = new Set(
    sidebarTabs.filter((tab) => named.has(tab.id) && !tab.pinned).map((tab) => tab.id),
  );
  const survivorOf = (tab: TabSnapshot) => {
    const copies = sidebarTabs.filter(
      (other) =>
        !requested.has(other.id) && other.url === tab.url && other.workspaceId === tab.workspaceId,
    );
    return copies.find((copy) => copy.pinned) ?? copies[0];
  };
  const closing = sidebarTabs.filter((tab) => requested.has(tab.id) && survivorOf(tab));
  if (closing.length === 0) return;

  const activeIndex = closing.findIndex((tab) => tab.active);
  const active = closing[activeIndex];
  if (active) {
    const survivor = survivorOf(active);
    if (survivor) await activateNonPanelTab(ctx, survivor.id, 'tabs/closeDuplicates');
  }
  let before: ReadonlySet<string> | null = null;
  try {
    before = new Set((await recentlyClosedTabs()).map((session) => session.tab.sessionId));
  } catch (err) {
    console.warn('[bento-tools] tabs/closeDuplicates: reading closed tabs failed:', err);
  }
  if (before) {
    duplicateCloseUndo.set(windowId, {
      operationId,
      before,
      urls: closing.map((tab) => tab.url ?? ''),
      ...(active ? { activeIndex } : {}),
      workspaceId: ctx.workspaces.getActiveId(windowId),
    });
  } else {
    duplicateCloseUndo.delete(windowId);
  }
  await closeTabsFromSidebar(
    ctx,
    closing.map((tab) => tab.id),
  );
}

/**
 * Reopen what the latest "close duplicates" in this window closed, through Firefox session
 * restore as Cmd+Shift+T does: each tab returns to its window position, and the restore path gives
 * it back the workspace and folder the close kept in its session values. Entries are restored
 * newest first, the reverse of the close, so the positions Firefox recorded line up. Firefox
 * selects each restored tab, so afterwards the restored copy of the active tab the close took away
 * is selected, or else the tab the user was on. When the window has shown another space since the
 * close, the user stays on the tab they were on.
 */
async function undoCloseDuplicateTabs(ctx: HandlerContext, operationId: string): Promise<void> {
  const windowId = ctx.sourceWindowId;
  if (typeof windowId !== 'number') return;
  const record = duplicateCloseUndo.get(windowId);
  if (!record || record.operationId !== operationId) return;
  duplicateCloseUndo.delete(windowId);
  // The closed tabs of each address, by position in the close, waiting for an entry.
  const waiting = new Map<string, number[]>();
  record.urls.forEach((url, index) => waiting.set(url, [...(waiting.get(url) ?? []), index]));
  // Newest first from Firefox; matched oldest first, in close order, so a later close of the
  // same address by the user is the one left out.
  const matched: { session: ClosedTab; index: number }[] = [];
  for (const session of (await recentlyClosedTabs()).reverse()) {
    const { sessionId, url } = session.tab;
    if (session.tab.windowId !== windowId || record.before.has(sessionId)) continue;
    const index = waiting.get(url)?.shift();
    if (index !== undefined) matched.push({ session, index });
  }
  const selected = ctx.tabs.snapshot().find((tab) => tab.windowId === windowId && tab.active)?.id;
  let restoredActiveId: number | undefined;
  for (const { session, index } of matched.reverse()) {
    try {
      const restored = await browser.sessions.restore(session.tab.sessionId);
      if (index === record.activeIndex && typeof restored.tab?.id === 'number') {
        restoredActiveId = restored.tab.id;
      }
    } catch (err) {
      console.warn('[bento-tools] tabs/undoCloseDuplicates: restore failed:', err);
    }
  }
  const sameSpace = ctx.workspaces.getActiveId(windowId) === record.workspaceId;
  if (restoredActiveId !== undefined && sameSpace) {
    // The registry may not have seen the restored tab yet, so it is selected directly.
    await browser.tabs
      .update(restoredActiveId, { active: true })
      .catch((err) => console.warn('[bento-tools] tabs/undoCloseDuplicates: select failed:', err));
  } else if (selected !== undefined) {
    await activateNonPanelTab(ctx, selected, 'tabs/undoCloseDuplicates');
  }
}

/** Reveal only the restored tab, in the window that owns its hydrated workspace. */
async function revealRestoredTab(ctx: HandlerContext, tabId: number): Promise<number> {
  await ctx.prepareRestoredTab?.(tabId);
  const panelWorkspaceId = ctx.panels.findWorkspacesContainingPanelOrSubPanel(tabId)[0];
  const workspaceId =
    panelWorkspaceId ?? ctx.tabs.snapshot().find((tab) => tab.id === tabId)?.workspaceId;
  const live = await browser.tabs.get(tabId);
  const windowId =
    (workspaceId ? ctx.workspaces.findOwningWindow(workspaceId) : null) ?? live.windowId;
  if (typeof windowId !== 'number') throw new Error('Restored tab has no window');
  const destination = await browser.windows.get(windowId);
  const privateSource = ctx.sourceWindowPrivate === true;
  if (
    Boolean(live.incognito) !== privateSource ||
    Boolean(destination.incognito) !== privateSource ||
    (privateSource && windowId !== ctx.sourceWindowId)
  ) {
    throw new Error('Restored tab crosses a private-window boundary');
  }
  const stillOwned = () =>
    !ctx.tabs.isClosing(tabId) &&
    (!workspaceId ||
      (ctx.workspaces.hasForWindow(workspaceId, windowId) &&
        ctx.tabs.snapshot().some((tab) => tab.id === tabId && tab.workspaceId === workspaceId) &&
        (ctx.workspaces.findOwningWindow(workspaceId) ?? windowId) === windowId));
  if (!stillOwned()) throw new Error('Restored workspace changed');
  if (live.windowId !== windowId) {
    if (!workspaceId) throw new Error('Restored tab has no workspace to move');
    await moveWorkspaceTabsToWindow([{ id: tabId, pinned: live.pinned }], windowId, workspaceId);
  }
  // Firefox may resolve a move without moving a tab (for example a pinned tab).
  if ((await browser.tabs.get(tabId)).windowId !== windowId || !stillOwned()) {
    throw new Error('Restored tab did not reach its workspace owner');
  }
  if (workspaceId && !privateSource) {
    const result = ctx.workspaces.activate(workspaceId, windowId);
    if (result === 'conflict') throw new Error('Restored workspace ownership changed');
    if (result === 'activated' && !panelWorkspaceId) {
      ctx.preferWorkspaceActivationTab(workspaceId, tabId, windowId);
    }
    // Reuse the activation orchestrator before selecting/revealing our explicit target.
    await ctx.workspaces.flush();
  }
  const stillShown = () =>
    stillOwned() && (!workspaceId || ctx.workspaces.getActiveId(windowId) === workspaceId);
  if (!stillShown()) throw new Error('Restored workspace is no longer shown');
  if (panelWorkspaceId) {
    await ctx.emitPanelsSync(panelWorkspaceId, { scrollToPanelTabId: tabId, windowId });
    if (!ctx.panels.findWorkspacesContainingPanelOrSubPanel(tabId).includes(panelWorkspaceId)) {
      throw new Error('Restored panel disappeared');
    }
  } else if (!(await activateNonPanelTab(ctx, tabId, 'restore closed tab'))) {
    throw new Error('Restored tab could not be activated');
  }
  if (!stillShown()) throw new Error('Restored workspace changed during reveal');
  await browser.windows.update(windowId, { focused: true });
  const revealed = await browser.tabs.get(tabId);
  if (revealed.windowId !== windowId || !stillShown() || (!panelWorkspaceId && !revealed.active)) {
    throw new Error('Restored tab is no longer revealed');
  }
  return windowId;
}

async function activateNonPanelTab(
  ctx: HandlerContext,
  tabId: number,
  label: string,
): Promise<boolean> {
  if (!Number.isFinite(tabId)) return false;
  if (ctx.tabs.isClosing(tabId)) return false;
  if (ctx.panels.findWorkspacesContainingPanelOrSubPanel(tabId).length > 0) return false;
  if (!ctx.tabs.snapshot().some((tab) => tab.id === tabId)) return false;
  try {
    await browser.tabs.get(tabId);
    await browser.tabs.update(tabId, { active: true });
    return true;
  } catch (err) {
    console.warn(`[bento-tools] ${label} failed:`, tabId, err);
    return false;
  }
}

function insertPanelAfterSource(
  ctx: HandlerContext,
  workspaceId: string,
  tabId: number,
  sourceTabId: number | null,
): boolean {
  if (sourceTabId === null) return ctx.panels.insertAt(workspaceId, tabId, 0);
  if (!ctx.panels.containsPanel(workspaceId, sourceTabId)) {
    return ctx.panels.insertAt(workspaceId, tabId, ctx.panels.getRootNodeIds(workspaceId).length);
  }
  return ctx.panels.insertAtRestoreLocation(
    workspaceId,
    tabId,
    ctx.panels.getPanelRestoreLocation(workspaceId, sourceTabId),
  );
}

async function createInactiveTab(
  ctx: HandlerContext,
  url: string | null | undefined,
): Promise<number | null> {
  const tab = await browser.tabs.create({
    ...(!url || url === 'about:newtab' ? {} : { url }),
    active: false,
    ...(typeof ctx.sourceWindowId === 'number' ? { windowId: ctx.sourceWindowId } : {}),
  });
  return typeof tab.id === 'number' ? tab.id : null;
}

function finishAddedPanel(ctx: HandlerContext, workspaceId: string, tabId: number): void {
  const defaultWidth = ctx.settings.snapshot().defaultPanelWidthPx;
  if (defaultWidth > 0) ctx.panels.setWidth(tabId, defaultWidth);
  ctx.syncPanelMarkers(workspaceId);
  ctx.emitPanelsSync(workspaceId, {
    scrollToPanelTabId: tabId,
    scrollToPanelReveal: 'right-edge',
  });
}

async function splitPanel(
  ctx: HandlerContext,
  workspaceId: string,
  sourceTabId: number,
  url: string | undefined,
  operation: 'splitTopPanel' | 'splitBottomPanel',
): Promise<void> {
  try {
    const tabId = await createInactiveTab(ctx, url);
    if (tabId === null) return;
    ctx.tabs.assignWorkspaceEagerly(tabId, workspaceId);
    const split =
      operation === 'splitTopPanel'
        ? ctx.panels.splitTopPanel(workspaceId, sourceTabId, tabId)
        : ctx.panels.splitBottomPanel(workspaceId, sourceTabId, tabId);
    if (split) {
      ctx.syncPanelMarkers(workspaceId);
      ctx.emitPanelsSync(workspaceId);
    }
  } catch (err) {
    console.warn(`[bento-tools] panelLayout/${operation} failed:`, err);
  }
}

/**
 * The replacement workspace has a tab to show in the window and the window still shows it. Its
 * activation opens one when the workspace is empty, but that step swallows its own failure, so
 * awaiting the activation does not prove it. Opens one here if it is missing (one more when the
 * first was dragged to another window or closed during its marker write). Either way it resolves
 * true only when, after every await, the window still shows the workspace and its selected tab
 * is one of the workspace's (`replacementIsSelected`): a tab that exists but could not be
 * selected, or one that moved or closed once selected, leaves the window on a tab the removal
 * may take, and Firefox would then select an adjacent tab of any workspace. Otherwise the caller
 * keeps the old tabs.
 */
async function ensureReplacementTab(
  ctx: HandlerContext,
  workspaceId: string,
  windowId: number,
): Promise<boolean> {
  const stillCurrent = () => ctx.workspaces.getActiveIdByWindow()[windowId] === workspaceId;
  if (!stillCurrent()) return false;
  const panelTabIds = new Set(ctx.panels.getPanels(workspaceId));
  const hasTab = ctx.tabs
    .snapshot()
    .some(
      (tab) =>
        tab.windowId === windowId &&
        tab.workspaceId === workspaceId &&
        !panelTabIds.has(tab.id) &&
        !ctx.tabs.isClosing(tab.id),
    );
  let openedTabId: number | undefined;
  if (!hasTab) {
    try {
      const outcome = await openWorkspaceFirstTabOnce({
        workspaceId,
        windowId,
        tabs: ctx.tabs,
        stillCurrent,
      });
      if (outcome.status !== 'selected') return false;
      openedTabId = outcome.tab.id;
    } catch (err) {
      console.warn(
        '[bento-tools] workspace/delete: opening a tab for the replacement failed:',
        err,
      );
      return false;
    }
  }
  return replacementIsSelected(ctx, workspaceId, windowId, stillCurrent, openedTabId);
}

/**
 * The last check before a delete removes the window's old tabs: the window's selected tab, read
 * from Firefox, is live in the window, not closing and the workspace's (a panel of it counts),
 * and the window still shows the workspace once that read resolved. A tab the registry does not
 * hold yet counts only when it is the one just opened, which carries its eager assignment.
 */
async function replacementIsSelected(
  ctx: HandlerContext,
  workspaceId: string,
  windowId: number,
  stillCurrent: () => boolean,
  openedTabId: number | undefined,
): Promise<boolean> {
  let selected: browser.tabs.Tab | undefined;
  try {
    [selected] = await browser.tabs.query({ active: true, windowId });
  } catch (err) {
    console.warn('[bento-tools] workspace/delete: reading the selected tab failed:', err);
    return false;
  }
  if (!stillCurrent() || selected?.id === undefined || selected.windowId !== windowId) {
    return false;
  }
  if (ctx.tabs.isClosing(selected.id)) return false;
  // Read after the query: the registry may already hold the tab in another window (an attach
  // the query result predates), and then the window no longer shows it.
  const tracked = ctx.tabs.snapshot().find((tab) => tab.id === selected.id);
  if (tracked === undefined) return selected.id === openedTabId;
  return tracked.windowId === windowId && tracked.workspaceId === workspaceId;
}

/**
 * Delete a workspace, closing its tabs when asked. The tabs are marked closing
 * first so their removal events do not count them as members of the workspace
 * the window moves to. WorkspaceStore moves the window that showed the workspace
 * to one no other window shows. When every other workspace is taken it has
 * nowhere to go: it closes with its tabs (like closing its last tab), or, with no
 * tabs to close, gets a fresh workspace the way a new window does.
 *
 * The window owns its replacement as soon as the store moves it, but the
 * replacement's activation (a tab to show, panels) runs later. The doomed tabs
 * are only removed once it has finished and a tab of the replacement is confirmed
 * selected in the window; if one cannot be had, or the window moved on to another
 * workspace meanwhile, the window's old tabs stay and join the replacement, so the
 * window keeps working. The window is marked as handing off
 * until the removals have settled, so the last-tab handler never sees an empty
 * replacement and deletes it or closes the window.
 */
async function deleteWorkspace(
  ctx: HandlerContext,
  workspaceId: string,
  closeTabs: boolean,
): Promise<void> {
  if (!ctx.workspaces.has(workspaceId)) return;
  const doomed = closeTabs
    ? ctx.tabs.snapshot().filter((tab) => tab.workspaceId === workspaceId)
    : [];
  await Promise.all(doomed.map((tab) => ctx.tabs.markClosing(tab.id)));

  const ownerWindowId = ctx.workspaces.findOwningWindow(workspaceId);
  const endHandoff = ownerWindowId === null ? null : ctx.handoff.begin(ownerWindowId);
  try {
    // The store announces the window's replacement itself; the global fallback would
    // activate the same workspace a second time.
    ctx.workspaces.delete(workspaceId, { announceFallback: false });
    const replacementId =
      ownerWindowId === null ? undefined : ctx.workspaces.getActiveIdByWindow()[ownerWindowId];
    const stranded = ownerWindowId !== null && replacementId === undefined;
    let toRemove = doomed.filter((tab) => !(stranded && tab.windowId === ownerWindowId));
    if (ownerWindowId !== null && replacementId !== undefined) {
      // Deliver the replacement's activation now and wait for it.
      await ctx.workspaces.flush();
      if (!(await ensureReplacementTab(ctx, replacementId, ownerWindowId))) {
        // Kept tabs join the replacement, or, when a later delete removed it meanwhile, the
        // workspace the window shows now. With neither they are released (`clearWorkspace`),
        // since a tab naming a deleted workspace is hidden and blocks adoption, for the window's
        // next workspace to adopt (or to close with the window). Read again after each await,
        // since another delete can remove the destination during it.
        const keepIn = () =>
          ctx.workspaces.has(replacementId)
            ? replacementId
            : ctx.workspaces.getActiveIdByWindow()[ownerWindowId];
        const kept = toRemove.filter((tab) => tab.windowId === ownerWindowId);
        console.warn(
          '[bento-tools] workspace/delete: keeping the tabs of the deleted workspace in window',
          ownerWindowId,
          kept.map((tab) => tab.id),
        );
        toRemove = toRemove.filter((tab) => tab.windowId !== ownerWindowId);
        for (const tab of kept) {
          await ctx.tabs.unmarkClosing(tab.id);
          // Another pass only when a delete changed the destination during the assignment.
          let into = keepIn();
          for (;;) {
            if (into === undefined) await ctx.tabs.clearWorkspace(tab.id);
            else await ctx.tabs.assignWorkspace(tab.id, into);
            const now = keepIn();
            if (now === into) break;
            into = now;
          }
          // A panel of the deleted workspace is a normal tab now.
          void clearPanelMarker(tab.id);
        }
      }
    }

    if (toRemove.length > 0) {
      await browser.tabs
        .remove(toRemove.map((tab) => tab.id))
        .catch((err) => console.warn('[bento-tools] workspace/delete: tabs.remove failed:', err));
    }
    if (!stranded) return;
    if (closeTabs) {
      await browser.windows
        .remove(ownerWindowId)
        .catch((err) =>
          console.warn('[bento-tools] workspace/delete: windows.remove failed:', err),
        );
    } else {
      ctx.workspaces.create({ name: nextDefaultWorkspaceName(ctx) }, ownerWindowId);
    }
  } finally {
    endHandoff?.();
  }
}

export interface HandlerContext {
  tabs: TabRegistry;
  workspaces: WorkspaceStore;
  settings: SettingsStore;
  panels: PanelStore;
  pinnedPanels: PinnedPanelsStore;
  tabFolders: TabFolderStore;
  savedPanels: SavedPanelsStore;
  bookmarks: BookmarksStore;
  send: (event: Event) => void;
  /** Broadcast cross-document UI events to every connected shell document.
   * Falls back to `send` in tests and non-background callers. */
  broadcast?: (event: Event) => void;
  /** Shared settings, privacy and search mutations (validation, serialization, change notices). */
  settingsDomain: SettingsDomainService;
  /** Resolve the active workspace's panel tabIds to {tabId, url} and
   * broadcast a panels/sync event. Lives on background.ts (it needs
   * broadcast access + browser.tabs.get for URL resolution); the handler
   * only triggers it when panel state changes. */
  emitPanelsSync: (
    workspaceId: string,
    options?: {
      scrollToPanelTabId?: number;
      scrollToPanelReveal?: 'full' | 'right-edge';
      windowId?: number;
    },
  ) => void | Promise<void>;
  /** Rewrite session markers for every panel in the workspace with
   * their current indexes. Call after any mutation that changes panel
   * order so Cmd+Shift+T restores land in the right slot. */
  syncPanelMarkers: (workspaceId: string) => void;
  /** Windows whose workspace is being replaced; see `deleteWorkspace`. */
  handoff: WindowHandoffGuard;
  /** Prefer this tab when the workspace activation side effect chooses
   * the main-slot tab for a just-activated workspace. Used by cross-
   * workspace tab activation so the activation fallback does not restore
   * the workspace's previously-active tab over the explicit target. */
  preferWorkspaceActivationTab: (
    workspaceId: string,
    tabId: number,
    windowId?: number | null,
  ) => void;
  /** Sends an event to one audience of shell documents only (`send` reaches every
   * document). Falls back to `send` where a context has no audiences. */
  sendAudience?: (audience: AudienceEvent['audience'], event: Event) => void;
  /** Brings a private window's Private workspace up to date for its documents:
   * adopts the window's tabs into it and sends them their snapshots. */
  syncPrivateWindow?: (windowId: number) => void;
  /** Whether the window that sent the current action is a private window. */
  sourceWindowPrivate?: boolean;
  /** Await the existing native-restore panel classification and tab metadata hydration. */
  prepareRestoredTab?: (tabId: number) => Promise<void>;
  /** WebExtension windowId of the chrome window whose shell document
   * dispatched the current action. Plumbed via the WireAction `__windowId`
   * envelope. Null for actions that arrived before the shell document
   * resolved its windowId (the brief async gap between mount and
   * `browser.windows.getCurrent()` resolving), for tools-internal
   * dispatches that bypass the bus (none today), and for any future
   * caller that doesn't know its window. Phase A handlers that don't
   * need per-window routing simply ignore it; phases B+ that DO need it
   * fall back to legacy single-window behaviour when null so this stays
   * additive. */
  sourceWindowId: number | null;
}

function emitToShellDocuments(ctx: HandlerContext, event: Event): void {
  (ctx.broadcast ?? ctx.send)(event);
}

/** The audience of the window that sent the current action. */
function sourceAudience(ctx: HandlerContext): AudienceEvent['audience'] {
  const windowId = ctx.sourceWindowId;
  return ctx.sourceWindowPrivate === true && typeof windowId === 'number'
    ? { privateWindowId: windowId }
    : 'regular';
}

/** A reply that holds workspace-bound state goes only to the audience that asked:
 * a regular window must not receive a private window's tabs or Private workspace,
 * and a private window must not receive the regular workspaces. */
function replyToSource(ctx: HandlerContext, event: Event): void {
  const audience = sourceAudience(ctx);
  if (ctx.sendAudience) ctx.sendAudience(audience, event);
  else ctx.send(event);
}

/** Actions a private window never performs: they would create, switch, move or store
 * something that outlives the window (workspaces, folders, pins and merges). */
const PRIVATE_WINDOW_REFUSED_PREFIXES = [
  'workspace/',
  'externalMerge/',
  'tabFolder/',
  'pinnedPanel/',
  // The Bookmarks manager is stored and, like the saved panels, shared with the regular windows.
  'bookmarks/',
] as const;
const PRIVATE_WINDOW_REFUSED_TYPES = new Set<Action['type']>([
  'tab/assignWorkspace',
  'tabs/assignWorkspace',
  'tabs/moveToNewWorkspace',
  'tabs/setFolder',
  'pinnedPanels/reorder',
  // Bookmarks are shared with the regular windows and backups.
  'savedPanels/save',
]);

/** The tab ids an action that mutates panels, pins or folders names. A tab belongs to
 * one window's workspace, so each must belong to the window that sent the action. */
function namedTabIds(action: Action): number[] {
  switch (action.type) {
    case 'panel/add':
    case 'panel/focus':
    case 'panel/setWidth':
    case 'panel/setHeaderHidden':
      return [action.id];
    case 'panel/addDevtools':
      return action.forTabId === null
        ? [action.tabId, action.inspectedTabId]
        : [action.tabId, action.forTabId, action.inspectedTabId];
    case 'panel/openAt':
      return action.sourceTabId === null ? [] : [action.sourceTabId];
    case 'panel/focusedChanged':
      return action.tabId === null ? [] : [action.tabId];
    case 'panelLayout/movePanel':
    case 'panelLayout/subdivide':
    case 'panelLayout/splitTopPanel':
    case 'panelLayout/splitBottomPanel':
    case 'panelLayout/breakOut':
    case 'pinnedPanel/add':
    case 'pinnedPanel/remove':
    case 'pinnedPanel/open':
    case 'pinnedPanel/close':
      return [action.tabId];
    case 'tabs/setFolder':
      return action.ids;
    case 'tabFolder/create':
      return action.tabIds;
    default:
      return [];
  }
}

/**
 * Whether the action would cross the private boundary. A private window may not
 * switch to or create a workspace, nor store anything; a regular window may not move
 * tabs into a Private workspace, and a private tab never leaves its window's Private
 * workspace. A panel, pin or folder action names tabs by id, so the same rule is
 * applied to those tabs: a regular window never names a private tab, and a private
 * window names only tabs of its own. Refused actions are dropped without a reply.
 */
function crossesPrivateBoundary(action: Action, ctx: HandlerContext): boolean {
  const named = namedTabIds(action);
  if (ctx.sourceWindowPrivate === true) {
    return (
      PRIVATE_WINDOW_REFUSED_TYPES.has(action.type) ||
      PRIVATE_WINDOW_REFUSED_PREFIXES.some((prefix) => action.type.startsWith(prefix)) ||
      named.some((id) => ctx.tabs.privateWindowOfTab(id) !== ctx.sourceWindowId)
    );
  }
  if (named.some((id) => ctx.tabs.isPrivate(id))) return true;
  switch (action.type) {
    case 'tab/assignWorkspace':
      return isEphemeralWorkspaceId(action.workspaceId) || ctx.tabs.isPrivate(action.id);
    case 'tabs/assignWorkspace':
      return (
        isEphemeralWorkspaceId(action.workspaceId) ||
        action.ids.some((id) => ctx.tabs.isPrivate(id))
      );
    case 'tabs/moveToNewWorkspace':
      return action.ids.some((id) => ctx.tabs.isPrivate(id));
    default:
      return false;
  }
}

export function handle(wireAction: WireAction, ctx: HandlerContext): void {
  // Strip the routing envelope so the rest of the handler sees a clean
  // Action (existing exhaustive switch keeps working unchanged). The
  // windowId is exposed via ctx.sourceWindowId — set by the caller
  // (background.ts) before invoking handle(), so this function doesn't
  // need to extract it; it just narrows the type back to Action.
  const action: Action = wireAction;
  if (crossesPrivateBoundary(action, ctx)) {
    console.warn('[bento-tools] refused across the private boundary:', action.type);
    return;
  }
  if (isBookmarksAction(action)) {
    handleBookmarksAction(action, {
      bookmarks: ctx.bookmarks,
      reply: (event) => replyToSource(ctx, event),
      run: (next) => handle(next, ctx),
    });
    return;
  }
  switch (action.type) {
    case 'shell/hello': {
      // Auto-assign this window an active workspace if it doesn't already
      // own one. The "one workspace per window" invariant means we can't
      // have window B silently inherit window A's workspace — the panel
      // reconciler can't render the same tabs in two windows (Phase C
      // territory) and trying to do so produces missing panels and
      // workspace-switcher confusion. Picking the first available
      // workspace ensures each window has its own isolated state from
      // the moment it connects. When every workspace is taken (more
      // windows than workspaces), create a fresh one automatically —
      // leaving the window in a "No workspace" empty state has been
      // user-reported as confusing and also breaks the chrome color-
      // mode plumbing (which rides on panels/sync, which only fires for
      // a window with an active workspace).
      const wid = action.windowId;
      if (typeof wid === 'number' && wid >= 0 && ctx.sourceWindowPrivate === true) {
        // A private window never claims or creates a regular workspace. It has
        // its own temporary Private workspace, made when the window appeared;
        // this makes sure of it and gives the window's documents their state.
        ctx.workspaces.ensurePrivate(wid);
        ctx.syncPrivateWindow?.(wid);
        return;
      }
      if (typeof wid === 'number' && wid >= 0) {
        let picked = ctx.workspaces.assignAvailable(wid);
        if (!picked) {
          // Pick "Workspace 2", "Workspace 3", … skipping names already
          // taken so a delete-and-recreate cycle doesn't collide.
          const name = nextDefaultWorkspaceName(ctx);
          const ws = ctx.workspaces.create({ name }, wid);
          picked = ws.id;
        }
      }
      return;
    }
    case 'tabs/requestSnapshot': {
      const audience = sourceAudience(ctx);
      replyToSource(ctx, {
        type: 'tabs/snapshot',
        tabs:
          audience === 'regular'
            ? ctx.tabs.snapshotRegular()
            : ctx.tabs.snapshotPrivate(audience.privateWindowId),
      });
      return;
    }
    case 'tabFolders/requestSnapshot':
      replyToSource(ctx, {
        type: 'tabFolders/snapshot',
        folders: sourceAudience(ctx) === 'regular' ? ctx.tabFolders.snapshot() : [],
      });
      return;
    case 'tab/activate': {
      // Clear stale `bento.isPanel` marker if this tab isn't currently a
      // panel. The marker exists to let Cmd+Shift+T restore a closed
      // panel back to its slot, but it can stick around on tabs that
      // were once panels and got demoted (a demotion path missed the
      // marker, or a session restore re-attached the
      // marker to a tab whose workspace assignment changed). When that
      // happens, the onActivated revert in background.ts treats the
      // user's click as a Cmd+Shift+T-style restore and snaps the
      // activation back to lastActiveNonPanelTabId — symptom: clicking
      // a sidebar tab flickers content briefly then reverts. A tab the
      // user is actively activating is by definition not a "to-be-
      // restored panel", so it's safe to clear the marker here.
      const isPanelTab = ctx.panels.findWorkspacesContainingPanelOrSubPanel(action.id).length > 0;
      if (!isPanelTab) {
        void clearPanelMarker(action.id);
      }
      const targetTab = ctx.tabs.snapshot().find((tab) => tab.id === action.id);
      const targetWorkspaceId = targetTab?.workspaceId;
      if (
        targetWorkspaceId &&
        ctx.workspaces.getActiveId(ctx.sourceWindowId) !== targetWorkspaceId
      ) {
        const result = ctx.workspaces.activate(targetWorkspaceId, ctx.sourceWindowId);
        if (result === 'conflict') {
          const owner = ctx.workspaces.findOwningWindow(targetWorkspaceId);
          if (owner !== null) {
            browser.windows
              .update(owner, { focused: true })
              .catch((err) => console.warn('[bento-tools] tab/activate: focus owner failed:', err));
          }
          return;
        }
        if (result === 'activated') {
          ctx.preferWorkspaceActivationTab(targetWorkspaceId, action.id, ctx.sourceWindowId);
        }
      }
      void activateNonPanelTab(ctx, action.id, 'tab/activate');
      return;
    }
    case 'tab/close':
      {
        void (async () => {
          await closeTabFromSidebar(ctx, action.id);
        })();
      }
      return;
    case 'tabs/close':
      void closeTabsFromSidebar(ctx, action.ids);
      return;
    case 'tab/closeMain':
      void closeMainTabWithPanelPromotion(ctx, action.id);
      return;
    case 'tab/rename':
      void ctx.tabs.rename(action.id, action.title);
      return;
    case 'tab/assignWorkspace':
      // Pins are anchored to (workspaceId, tabId). When the user moves a
      // tab into a different workspace, the pin's stored workspaceId
      // would become stale — and a panel can only live in one workspace
      // at a time, so the binding is effectively gone. Drop the pin
      // BEFORE the assignment fires so the resulting panels/sync carries
      // the post-cleanup pin set.
      void (async () => {
        const before = ctx.tabs.snapshot().find((t) => t.id === action.id);
        const fromWorkspaceId = before?.workspaceId;
        await ctx.tabs.assignWorkspace(action.id, action.workspaceId);
        if (fromWorkspaceId && fromWorkspaceId !== action.workspaceId) {
          await cleanupWorkspaceAfterTabMove(ctx, action.id, fromWorkspaceId, action.workspaceId);
        }
      })();
      return;
    case 'tabs/assignWorkspace':
      void assignTabsToWorkspace(ctx, action.ids, action.workspaceId);
      return;
    case 'tabFolder/create': {
      const workspaceId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!workspaceId) return;
      const folderId =
        action.id && action.id.trim().length > 0
          ? action.id
          : typeof crypto !== 'undefined' && 'randomUUID' in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      const folder = ctx.tabFolders.create({ id: folderId, workspaceId, name: action.name });
      const tabIds = uniqueTabIds(action.tabIds);
      const snapshot = ctx.tabs.snapshot();
      void (async () => {
        for (const id of tabIds) {
          const tab = snapshot.find((t) => t.id === id);
          if (!tab || tab.pinned || tab.workspaceId !== workspaceId) continue;
          await ctx.tabs.setFolder(id, folder.id);
        }
      })();
      return;
    }
    case 'tabFolder/rename':
      ctx.tabFolders.rename(action.id, action.name);
      return;
    case 'tabFolder/setCollapsed':
      ctx.tabFolders.setCollapsed(action.id, action.collapsed);
      return;
    case 'tabFolder/reorder':
      if (!ctx.workspaces.has(action.workspaceId)) return;
      ctx.tabFolders.reorder(action.workspaceId, action.orderedIds);
      return;
    case 'tabFolder/assignWorkspace': {
      if (!ctx.workspaces.has(action.workspaceId)) return;
      const folder = ctx.tabFolders.get(action.id);
      if (!folder || folder.workspaceId === action.workspaceId) return;
      const memberIds = ctx.tabs
        .snapshot()
        .filter((tab) => tab.folderId === folder.id && !tab.pinned)
        .map((tab) => tab.id);
      const fromWorkspaceId = folder.workspaceId;
      void (async () => {
        for (const id of memberIds) {
          const before = ctx.tabs.snapshot().find((tab) => tab.id === id);
          if (!before || before.workspaceId === action.workspaceId) continue;
          await ctx.tabs.assignWorkspace(id, action.workspaceId, { preserveFolderId: folder.id });
        }
        const moved = ctx.tabFolders.moveToWorkspace(folder.id, action.workspaceId);
        if (moved) {
          await cleanupWorkspaceAfterTabMove(ctx, -1, fromWorkspaceId, action.workspaceId);
        }
      })();
      return;
    }
    case 'tabFolder/delete': {
      const removed = ctx.tabFolders.delete(action.id);
      if (!removed) return;
      const matching = ctx.tabs.snapshot().filter((tab) => tab.folderId === action.id);
      void (async () => {
        for (const tab of matching) {
          await ctx.tabs.setFolder(tab.id, null);
        }
      })();
      return;
    }
    case 'tabs/setFolder': {
      const ids = uniqueTabIds(action.ids);
      if (ids.length === 0) return;
      const snapshot = ctx.tabs.snapshot();
      const folder =
        action.folderId === null ? null : (ctx.tabFolders.get(action.folderId) ?? undefined);
      if (folder === undefined) return;
      void (async () => {
        for (const id of ids) {
          const tab = snapshot.find((t) => t.id === id);
          if (!tab) continue;
          if (folder && tab.workspaceId !== folder.workspaceId) continue;
          if (folder && tab.pinned) {
            try {
              await browser.tabs.update(id, { pinned: false });
            } catch (err) {
              console.warn('[bento-tools] tabs/setFolder unpin failed:', id, err);
              continue;
            }
          }
          await ctx.tabs.setFolder(id, folder ? folder.id : null);
        }
      })();
      return;
    }
    case 'tabs/moveToNewWorkspace':
      void (async () => {
        const ids = uniqueTabIds(action.ids);
        if (ids.length === 0) return;
        const knownTabs = new Set(ctx.tabs.snapshot().map((tab) => tab.id));
        const movableIds = ids.filter((id) => knownTabs.has(id));
        if (movableIds.length === 0) return;
        const requestedName = action.name?.trim();
        const ws = ctx.workspaces.create(
          {
            name:
              requestedName && requestedName.length > 0
                ? requestedName
                : nextDefaultWorkspaceName(ctx),
          },
          ctx.sourceWindowId,
          { activate: false },
        );
        const sourceWorkspaceIds = await assignTabsToWorkspace(ctx, movableIds, ws.id, {
          cleanup: false,
        });
        ctx.workspaces.activate(ws.id, ctx.sourceWindowId);
        for (const fromWorkspaceId of sourceWorkspaceIds) {
          await cleanupWorkspaceAfterTabMove(ctx, -1, fromWorkspaceId, ws.id);
        }
      })();
      return;
    case 'tab/openUrl':
      // Background script always has browser.tabs available; the chrome-
      // mounted shell document doesn't, which is why this round-trip exists.
      //
      // Pass `windowId` so the tab lands in the source window even when
      // Firefox's "current window" tracking differs from the window the
      // user actually clicked in. Eagerly assign workspaceId via
      // TabRegistry so the 'updated' delta batches with the 'created'
      // delta in a single rAF — without this, the sidebar's
      // workspaceId filter excludes the new tab on first paint and only
      // catches it after a workspace round-trip forces re-filter.
      void (async () => {
        try {
          const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
          // focusExisting: if a tab with this URL already lives in the
          // source workspace, activate it instead of stacking a
          // duplicate. Used for singleton internal pages (Settings,
          // Privacy). Cross-reference workspace membership from the
          // registry with a live browser.tabs.query URL match. Panel
          // tabs are excluded because activating them as the main tab fires
          // the panel-revert path in onActivated (background.ts) —
          // briefly activates the panel then snaps back to the last
          // non-panel tab, which the user reads as the click being
          // ignored. Falling through to create-new gives them a real
          // main-area Settings tab alongside the panel.
          if (action.focusExisting && wsId) {
            const panelIds = new Set(ctx.panels.getPanels(wsId));
            const wsTabIds = new Set(
              ctx.tabs
                .snapshot()
                .filter((t) => t.workspaceId === wsId && !panelIds.has(t.id))
                .map((t) => t.id),
            );
            if (wsTabIds.size > 0) {
              const candidates = await browser.tabs.query({ url: action.url });
              const match = candidates.find((t) => typeof t.id === 'number' && wsTabIds.has(t.id));
              if (match && typeof match.id === 'number') {
                const activated = await activateNonPanelTab(
                  ctx,
                  match.id,
                  'tab/openUrl focus existing',
                );
                if (!activated) return;
                if (typeof match.windowId === 'number' && match.windowId >= 0) {
                  await browser.windows
                    .update(match.windowId, { focused: true })
                    .catch((err) =>
                      console.warn('[bento-tools] tab/openUrl: focus window failed:', err),
                    );
                }
                return;
              }
            }
          }
          const shouldActivate = action.active ?? true;
          const created = await browser.tabs.create({
            url: action.url,
            active: false,
            ...(typeof ctx.sourceWindowId === 'number' ? { windowId: ctx.sourceWindowId } : {}),
          });
          if (typeof created.id !== 'number') return;
          if (wsId) ctx.tabs.assignWorkspaceEagerly(created.id, wsId);
          if (shouldActivate) await browser.tabs.update(created.id, { active: true });
        } catch (err) {
          console.warn('[bento-tools] tab/openUrl failed:', err);
        }
      })();
      return;
    case 'tab/reopenClosed':
      browser.sessions
        .restore()
        .catch((err) => console.warn('[bento-tools] tab/reopenClosed failed:', err));
      return;
    case 'tabs/closeDuplicates':
      void closeDuplicateTabs(ctx, action.operationId, action.ids).catch((err) =>
        console.warn('[bento-tools] tabs/closeDuplicates failed:', err),
      );
      return;
    case 'tabs/undoCloseDuplicates':
      void undoCloseDuplicateTabs(ctx, action.operationId).catch((err) =>
        console.warn('[bento-tools] tabs/undoCloseDuplicates failed:', err),
      );
      return;
    case 'tab/create':
      // Same windowId + eager-assign rationale as tab/openUrl above.
      void (async () => {
        try {
          const shouldActivate = action.active ?? true;
          const index =
            typeof action.index === 'number' &&
            Number.isFinite(action.index) &&
            Number.isInteger(action.index) &&
            action.index >= 0
              ? action.index
              : undefined;
          const created = await browser.tabs.create({
            active: false,
            ...(index !== undefined ? { index } : {}),
            ...(typeof ctx.sourceWindowId === 'number' ? { windowId: ctx.sourceWindowId } : {}),
          });
          if (typeof created.id !== 'number') return;
          if (index !== undefined) {
            await browser.tabs.move(created.id, { index }).catch((err) => {
              console.warn('[bento-tools] tab/create move-to-index failed:', err);
            });
          }
          const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
          if (wsId) ctx.tabs.assignWorkspaceEagerly(created.id, wsId);
          if (shouldActivate) await browser.tabs.update(created.id, { active: true });
        } catch (err) {
          console.warn('[bento-tools] tab/create failed:', err);
        }
      })();
      return;
    case 'tab/reload':
      browser.tabs
        .reload(action.id, { bypassCache: action.bypassCache ?? false })
        .catch((err) => console.warn('[bento-tools] tab/reload failed:', err));
      return;
    case 'tabs/reload':
      void (async () => {
        const liveIds = new Set(ctx.tabs.snapshot().map((tab) => tab.id));
        for (const id of uniqueTabIds(action.ids)) {
          if (!liveIds.has(id)) continue;
          try {
            await browser.tabs.reload(id, { bypassCache: action.bypassCache ?? false });
          } catch (err) {
            console.warn('[bento-tools] tabs/reload failed:', id, err);
          }
        }
      })();
      return;
    case 'tab/unload':
      void (async () => {
        try {
          const tab = await browser.tabs.get(action.id);
          if (tab.active || tab.discarded) return;
          await browser.tabs.discard(action.id);
        } catch (err) {
          console.warn('[bento-tools] tab/unload failed:', err);
        }
      })();
      return;
    case 'tab/setPinned':
      void setTabPinned(ctx, action.id, action.pinned);
      return;
    case 'tab/togglePin':
      void (async () => {
        try {
          const tab = await browser.tabs.get(action.id);
          await setTabPinned(ctx, action.id, !tab.pinned);
        } catch (err) {
          console.warn('[bento-tools] tab/togglePin failed:', err);
        }
      })();
      return;
    case 'tab/toggleMuted':
      browser.tabs
        .get(action.id)
        .then((tab) => browser.tabs.update(action.id, { muted: !(tab.mutedInfo?.muted ?? false) }))
        .catch((err) => console.warn('[bento-tools] tab/toggleMuted failed:', err));
      return;
    case 'workspaces/requestSnapshot': {
      const audience = sourceAudience(ctx);
      const snap =
        audience === 'regular'
          ? ctx.workspaces.snapshot()
          : ctx.workspaces.snapshotForPrivateWindow(audience.privateWindowId);
      replyToSource(ctx, {
        type: 'workspaces/snapshot',
        workspaces: snap.workspaces,
        activeId: snap.activeId,
        activeIdByWindow: snap.activeIdByWindow,
      });
      // The Private workspace's panels reach its window only when asked for.
      if (audience !== 'regular') {
        const privateWorkspace = ctx.workspaces.privateWorkspaceOf(audience.privateWindowId);
        if (privateWorkspace) ctx.emitPanelsSync(privateWorkspace.id);
      }
      return;
    }
    case 'workspace/create':
      // Per-window auto-activation: when the requesting shell knows its
      // windowId, the new workspace foregrounds only in that window.
      // Other windows keep whatever they were on. Falls back to global
      // activation when sourceWindowId is null (legacy / dev-loop).
      ctx.workspaces.create(
        { name: action.name, themeId: action.themeId, icon: action.icon },
        ctx.sourceWindowId,
      );
      return;
    case 'workspace/update':
      ctx.workspaces.update(action.id, action.changes);
      if ('themeId' in action.changes) {
        ctx.emitPanelsSync(action.id);
      }
      return;
    case 'workspace/delete':
      void deleteWorkspace(ctx, action.id, action.closeTabs === true);
      return;
    case 'workspace/activate':
      // Scoped to the requesting window; sourceWindowId null falls back to legacy
      // global activation so older shells / tools-internal callers keep working.
      activateWorkspaceInWindow(ctx.workspaces, action.id, ctx.sourceWindowId);
      return;
    case 'settings/requestSnapshot':
      ctx.send({
        type: 'settings/snapshot',
        settings: ctx.settings.snapshot(),
        colorStamp: ctx.settings.colorStamp(),
      });
      return;
    case 'settings/update': {
      // A private window keeps its own sidebar and colour mode in the shell
      // background and saves none of it. The relay already splits these off; this
      // is the same rule for an update that reaches tools another way.
      const changes =
        ctx.sourceWindowPrivate === true
          ? splitWindowLocalSettings(action.changes).rest
          : action.changes;
      if (Object.keys(changes).length === 0) return;
      // The full shell settings set (welcome, sidebar controls), unlike the overlay's editable one.
      void ctx.settingsDomain
        .updateSettings(changes)
        .catch((err) => console.warn('[bento-tools] settings/update persistence failed:', err));
      return;
    }
    case 'panel/add': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      if (ctx.panels.add(wsId, action.id)) {
        // Stamp the configured default width so the new panel renders
        // at the user's preferred size on first paint. Same logic in
        // background.ts maybeHandleAddPanelMarker for the chrome-side
        // "Add panel" button path.
        // syncPanelMarkers writes the new tab's marker (it's now in
        // panels.getPanels at the last index) plus refreshes any
        // existing markers — covers add, idempotent for the rest.
        finishAddedPanel(ctx, wsId, action.id);
      }
      return;
    }
    case 'panel/addDevtools': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      if (ctx.panels.addDevtoolsPanel(wsId, action.tabId, action.forTabId, action.inspectedTabId)) {
        ctx.tabs.assignWorkspaceEagerly(action.tabId, wsId);
        void setDevtoolsPanelMarker(action.tabId, wsId);
        finishAddedPanel(ctx, wsId, action.tabId);
      }
      return;
    }
    case 'panel/focus': {
      if (!ctx.workspaces.hasForWindow(action.workspaceId, ctx.sourceWindowId)) return;
      if (
        !ctx.panels.findWorkspacesContainingPanelOrSubPanel(action.id).includes(action.workspaceId)
      ) {
        return;
      }
      const owner = ctx.workspaces.findOwningWindow(action.workspaceId);
      if (owner !== null && owner !== ctx.sourceWindowId) {
        browser.windows
          .update(owner, { focused: true })
          .catch((err) => console.warn('[bento-tools] panel/focus: focus owner failed:', err));
        return;
      }
      const result = ctx.workspaces.activate(action.workspaceId, ctx.sourceWindowId);
      const sync = () => {
        ctx.emitPanelsSync(action.workspaceId, {
          scrollToPanelTabId: action.id,
          ...(typeof ctx.sourceWindowId === 'number' ? { windowId: ctx.sourceWindowId } : {}),
        });
      };
      if (result === 'activated') {
        setTimeout(sync, 32);
      } else {
        sync();
      }
      return;
    }
    case 'panel/openAt': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) {
        console.warn('[bento-tools] panel/openAt: no active workspace — bailing');
        return;
      }
      // Compute insert position from sourceTabId and the optional
      // position hint:
      //   position 'end' → currentPanels.length (append). Used by the
      //     Add-panel trailer ("+" button and saved-panel favicon
      //     buttons) where "after which panel" doesn't apply — the
      //     trailer always inserts at the rightmost slot.
      //   null sourceTabId, no position hint → 0 (immediately right
      //     of main panel). Used by link context-menu "Open in new
      //     panel" when the right-click happened in the main panel.
      //   id sourceTabId → that panel's index + 1 (immediately right
      //     of it).
      //   not-a-panel id → append (defensive: shouldn't normally happen
      //     because the menu item only shows when the right-click was
      //     inside a known panel)
      let position: number;
      if (action.position === 'end') {
        position = ctx.panels.getRootNodeIds(wsId).length;
      } else if (action.sourceTabId === null) {
        position = 0;
      } else {
        position = ctx.panels.getRootNodeIds(wsId).length;
      }
      void (async () => {
        try {
          // createInactiveTab treats `about:newtab` as the user's configured
          // new-tab page by omitting the URL, avoiding tabs.create's illegal
          // URL rejection for most about:* pages.
          const tabId = await createInactiveTab(ctx, action.url);
          if (tabId === null) {
            console.warn('[bento-tools] panel/openAt: tab.id not a number — bailing');
            return;
          }
          const inserted =
            action.position === 'after' || action.position === undefined
              ? insertPanelAfterSource(ctx, wsId, tabId, action.sourceTabId)
              : ctx.panels.insertAt(wsId, tabId, position);
          if (!inserted) {
            console.warn(
              '[bento-tools] panel/openAt: insertAt returned false (tab already in panel list?) — bailing without sync',
            );
            return;
          }
          ctx.tabs.assignWorkspaceEagerly(tabId, wsId);
          finishAddedPanel(ctx, wsId, tabId);
        } catch (err) {
          console.warn('[bento-tools] panel/openAt failed:', err);
        }
      })();
      return;
    }
    case 'panel/focusedChanged':
      // Names a tab and a window, so it goes to the asking window's audience only.
      replyToSource(ctx, {
        type: 'panel/focusedChanged',
        tabId: action.tabId,
        ...(typeof ctx.sourceWindowId === 'number' ? { windowId: ctx.sourceWindowId } : {}),
      });
      return;
    case 'panels/clear': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      const current = ctx.panels.getPanels(wsId);
      if (current.length === 0) return;
      const devtoolsTabsToClose = new Set<number>();
      for (const id of current) {
        if (ctx.panels.isDevtoolsPanel(wsId, id)) devtoolsTabsToClose.add(id);
        const subVictims = ctx.panels.removeWithSubPanels(wsId, id);
        for (const spId of subVictims) {
          void closeTabAsRemoved(ctx, spId, { label: 'panels/clear sub-panel' });
        }
        void clearPanelMarker(id);
      }
      for (const id of ctx.panels.takeOrphanedDevtoolsTabs(wsId)) devtoolsTabsToClose.add(id);
      closeDevtoolsTabs(ctx, devtoolsTabsToClose, 'panels/clear devtools');
      ctx.emitPanelsSync(wsId);
      return;
    }
    case 'panelLayout/reorderRoot': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      if (ctx.panels.reorderRootNodes(wsId, action.rootNodeIds)) {
        ctx.syncPanelMarkers(wsId);
        ctx.emitPanelsSync(wsId);
      }
      return;
    }
    case 'panelLayout/movePanel': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      if (ctx.panels.movePanel(wsId, action.tabId, action.target)) {
        ctx.syncPanelMarkers(wsId);
        ctx.emitPanelsSync(wsId);
      }
      return;
    }
    case 'panel/setWidth': {
      // Width is per-tabId — workspace ownership is informational. The
      // setter no-ops on no-change so a noisy chrome-side dispatch
      // (multiple endPanelDrag fires for the same width) doesn't
      // re-trigger persistence. We do NOT emit panels/sync here:
      // chrome already has the live width on the dragged panel
      // element, and a sync round-trip would clobber the in-flight
      // layout with stale values from the broadcast.
      ctx.panels.setWidth(action.id, action.widthPx);
      ctx.pinnedPanels.updateWidthForTab(action.id, action.widthPx);
      return;
    }
    case 'panel/setHeaderHidden': {
      // Same no-echo rule as panel/setWidth: chrome already applied the
      // live hidden state to the panel element.
      ctx.panels.setHeaderHidden(action.id, action.hidden);
      return;
    }
    case 'panel/setMainWidth': {
      // Main content slot width is workspace-scoped. Same no-emit-after-set
      // reasoning as panel/setWidth — chrome already has the live width on
      // the main slot's element, and a sync round-trip would clobber the
      // in-flight layout with stale values from the broadcast.
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      ctx.panels.setMainWidth(wsId, action.widthPx);
      return;
    }
    case 'panel/setStripScroll': {
      if (!ctx.workspaces.hasForWindow(action.workspaceId, ctx.sourceWindowId)) return;
      ctx.panels.setStripScroll(action.workspaceId, action.scrollLeft);
      return;
    }
    case 'panelLayout/subdivide': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      const subdivided = ctx.panels.subdivide(wsId, action.tabId);
      if (subdivided) {
        ctx.emitPanelsSync(wsId);
      }
      return;
    }
    case 'panelLayout/splitTopPanel': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      if (!ctx.panels.canSplitTopPanel(wsId, action.tabId)) return;
      void splitPanel(ctx, wsId, action.tabId, action.url, 'splitTopPanel');
      return;
    }
    case 'panelLayout/splitBottomPanel': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      if (!ctx.panels.canSplitBottomPanel(wsId, action.tabId)) return;
      void splitPanel(ctx, wsId, action.tabId, action.url, 'splitBottomPanel');
      return;
    }
    case 'panelLayout/removeVerticalGroup': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      const victims = ctx.panels.removeVerticalGroup(wsId, action.groupId);
      for (const spId of victims) {
        void closeTabAsRemoved(ctx, spId, {
          delayMs: action.closeDelayMs,
          label: 'panelLayout/removeVerticalGroup child',
        });
      }
      // The panels after the removed group shift up, and so do their layout keys.
      ctx.syncPanelMarkers(wsId);
      ctx.emitPanelsSync(wsId);
      return;
    }
    case 'panelLayout/breakOut': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      const result = ctx.panels.breakOut(wsId, action.tabId);
      if (!result) return;
      ctx.syncPanelMarkers(wsId);
      ctx.emitPanelsSync(wsId);
      return;
    }
    case 'panelLayout/fillChooser': {
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      const expected = action.mode === 'single' ? 1 : 2;
      const urls = action.urls.slice(0, expected);
      if (urls.length !== expected) return;
      void (async () => {
        try {
          const newTabIds: number[] = [];
          for (const url of urls) {
            const tabId = await createInactiveTab(ctx, url);
            if (tabId !== null) newTabIds.push(tabId);
          }
          if (newTabIds.length !== expected) return;
          for (const tabId of newTabIds) {
            ctx.tabs.assignWorkspaceEagerly(tabId, wsId);
          }
          if (ctx.panels.fillChooser(wsId, action.chooserId, action.mode, newTabIds)) {
            ctx.syncPanelMarkers(wsId);
            ctx.emitPanelsSync(wsId);
          }
        } catch (err) {
          console.warn('[bento-tools] panelLayout/fillChooser failed:', err);
        }
      })();
      return;
    }
    case 'panelLayout/setGroupRatio': {
      // The action names no tab, so the boundary guard cannot tell whose group it is:
      // only the source window's own workspace is searched.
      const wsId = ctx.workspaces.getActiveId(ctx.sourceWindowId);
      if (!wsId) return;
      ctx.panels.setGroupRatio(wsId, action.groupId, action.ratio);
      return;
    }
    case 'pinnedPanel/add': {
      // Validate that the workspace exists AND the tab is currently a
      // panel or nested sub-panel in that workspace. Full-slot survivor
      // panels are still represented as sub-panels under a hidden
      // top-closed parent, and ordinary subdivided panels are legitimate
      // visible panel surfaces too, so top-level-only validation rejects
      // valid header menu requests. Silent no-op on duplicate — the
      // store's add() returns false in that case and we don't emit.
      if (!ctx.workspaces.has(action.workspaceId)) return;
      if (
        !ctx.panels
          .findWorkspacesContainingPanelOrSubPanel(action.tabId)
          .includes(action.workspaceId)
      )
        return;
      if (ctx.panels.isDevtoolsPanel(action.workspaceId, action.tabId)) return;
      void (async () => {
        const metadata: { url?: string; title?: string; favIconUrl?: string; widthPx?: number } =
          {};
        const widthPx = ctx.panels.getWidth(action.tabId);
        if (typeof widthPx === 'number' && widthPx > 0) metadata.widthPx = widthPx;
        try {
          const tab = await browser.tabs.get(action.tabId);
          metadata.url = getTabLoadUrl(tab) ?? undefined;
          metadata.title = tab.title;
          metadata.favIconUrl = tab.favIconUrl;
        } catch {
          // Validation above already confirmed the panel binding exists.
          // If the tab disappears before metadata capture, add() still
          // no-ops or persists later from the URL it can resolve.
        }
        if (ctx.pinnedPanels.add(action.workspaceId, action.tabId, metadata)) {
          // Re-emit panels/sync for the affected workspace so chrome's
          // kebab menu (which reads pinnedTabIdsInWorkspace from the
          // payload) picks up the new state on its next open. Active-
          // workspace-only filtering happens in the shell mirror.
          ctx.emitPanelsSync(action.workspaceId);
        }
      })();
      return;
    }
    case 'pinnedPanel/remove': {
      if (ctx.pinnedPanels.remove(action.workspaceId, action.tabId)) {
        ctx.emitPanelsSync(action.workspaceId);
      }
      return;
    }
    case 'pinnedPanels/reorder': {
      ctx.pinnedPanels.reorder(action.orderedKeys);
      return;
    }
    case 'pinnedPanel/open': {
      if (!ctx.workspaces.has(action.workspaceId)) return;
      const entry = ctx.pinnedPanels.get(action.workspaceId, action.tabId);
      if (!entry) return;
      const openKey = pinnedPanelOpenKey(action.workspaceId, entry);
      if (pinnedPanelOpenInFlight.has(openKey)) return;
      pinnedPanelOpenInFlight.add(openKey);
      void (async () => {
        try {
          const focusExistingPanel = async (tabId: number): Promise<boolean> => {
            const panelExists = ctx.panels
              .findWorkspacesContainingPanelOrSubPanel(tabId)
              .includes(action.workspaceId);
            if (!panelExists) return false;
            try {
              await browser.tabs.get(tabId);
              const owner = ctx.workspaces.findOwningWindow(action.workspaceId);
              if (owner !== null && owner !== ctx.sourceWindowId) {
                await browser.windows.update(owner, { focused: true });
                return true;
              }
              const result = ctx.workspaces.activate(action.workspaceId, ctx.sourceWindowId);
              const sync = () => {
                ctx.emitPanelsSync(action.workspaceId, {
                  scrollToPanelTabId: tabId,
                  ...(typeof ctx.sourceWindowId === 'number'
                    ? { windowId: ctx.sourceWindowId }
                    : {}),
                });
              };
              if (result === 'activated') setTimeout(sync, 32);
              else sync();
              return true;
            } catch {
              return false;
            }
          };

          if (await focusExistingPanel(action.tabId)) {
            return;
          }

          const url = entry.url;
          if (!url) return;
          const owner = ctx.workspaces.findOwningWindow(action.workspaceId);
          if (owner !== null && owner !== ctx.sourceWindowId) {
            await browser.windows.update(owner, { focused: true });
            return;
          }
          const result = ctx.workspaces.activate(action.workspaceId, ctx.sourceWindowId);
          if (result === 'activated' && action.tabId < 0) {
            await delay(250);
            const rebound = ctx.pinnedPanels.findByStableIdentity(action.workspaceId, entry);
            if (rebound && rebound.tabId !== action.tabId) {
              if (await focusExistingPanel(rebound.tabId)) {
                return;
              }
            }
          }
          const tabId = await createInactiveTab(ctx, url);
          if (tabId === null) return;
          ctx.tabs.assignWorkspaceEagerly(tabId, action.workspaceId);
          if (
            !ctx.panels.insertAt(
              action.workspaceId,
              tabId,
              ctx.panels.getRootNodeIds(action.workspaceId).length,
            )
          ) {
            return;
          }
          ctx.pinnedPanels.rebindTabId(action.workspaceId, action.tabId, tabId, {
            url,
            title: entry.title,
            favIconUrl: entry.favIconUrl,
            widthPx: entry.widthPx,
          });
          const widthPx =
            typeof entry.widthPx === 'number' && entry.widthPx > 0
              ? entry.widthPx
              : ctx.settings.snapshot().defaultPanelWidthPx;
          if (widthPx > 0) ctx.panels.setWidth(tabId, widthPx);
          ctx.syncPanelMarkers(action.workspaceId);
          ctx.emitPanelsSync(action.workspaceId, { scrollToPanelTabId: tabId });
        } catch (err) {
          console.warn('[bento-tools] pinnedPanel/open failed:', err);
        } finally {
          pinnedPanelOpenInFlight.delete(openKey);
        }
      })();
      return;
    }
    case 'pinnedPanel/close': {
      if (!ctx.workspaces.has(action.workspaceId)) return;
      if (!ctx.pinnedPanels.has(action.workspaceId, action.tabId)) return;
      if (
        !ctx.panels
          .findWorkspacesContainingPanelOrSubPanel(action.tabId)
          .includes(action.workspaceId)
      ) {
        return;
      }
      void (async () => {
        const isDevtools = ctx.panels.isDevtoolsPanel(action.workspaceId, action.tabId);
        const undo = isDevtools ? null : captureCloseUndo(ctx, action.tabId);
        await ctx.tabs.markClosing(action.tabId, { preserveSessionMembership: !isDevtools });
        if (isDevtools) {
          ctx.pinnedPanels.removeForTab(action.tabId);
        }
        const subVictims = ctx.panels.removeWithSubPanels(action.workspaceId, action.tabId);
        for (const spId of subVictims) {
          void closeTabAsRemoved(ctx, spId, { label: 'pinnedPanel/close sub-panel' });
        }
        ctx.syncPanelMarkers(action.workspaceId);
        ctx.emitPanelsSync(action.workspaceId);
        removeMarkedTabAndRestoreIfKept(ctx, action.tabId, 'pinnedPanel/close', undo);
      })();
      return;
    }
    case 'pinnedPanels/requestSnapshot':
      replyToSource(ctx, {
        type: 'pinnedPanels/snapshot',
        entries: sourceAudience(ctx) === 'regular' ? ctx.pinnedPanels.entries() : [],
      });
      return;
    case 'savedPanels/save':
      // Fire-and-forget — SavedPanelsStore's onCreated listener picks
      // up the new bookmark, refreshes the list, and broadcasts via
      // savedPanels.onChange so chrome's trailer iframe re-renders.
      // De-dupe + folder lazy-recreate live inside `save()`.
      void ctx.savedPanels.save(action.url, action.title, action.favIconUrl);
      return;
    case 'savedPanels/requestSnapshot':
      ctx.send({ type: 'savedPanels/snapshot', items: ctx.savedPanels.list() });
      return;
    case 'privacy/requestSnapshot':
      void emitPrivacySnapshot(ctx);
      return;
    case 'searchEngines/requestSnapshot':
      void emitSearchEnginesSnapshot(ctx);
      return;
    case 'privacy/setProtectionLevel':
      void ctx.settingsDomain
        .setProtectionLevel(action.level)
        .catch((err) => console.warn('[bento-tools] privacy/setProtectionLevel failed:', err))
        .finally(() => void emitPrivacySnapshot(ctx));
      return;
    case 'privacy/setDefaultSearchEngine':
      void ctx.settingsDomain
        .setSearchEngine(action.id)
        .catch((err) => console.warn('[bento-tools] privacy/setDefaultSearchEngine failed:', err))
        .finally(() => void emitPrivacySnapshot(ctx));
      return;
    case 'addrbar/query':
      void (async () => {
        try {
          const results = await searchAddressResults(action.query, action.limit, {
            windowId: ctx.sourceWindowId,
            incognito: ctx.sourceWindowPrivate,
          });
          replyToSource(ctx, {
            type: 'addrbar/results',
            requestId: action.requestId,
            query: action.query,
            results,
          });
        } catch (err) {
          console.warn('[bento-tools] addrbar/query failed:', err);
          replyToSource(ctx, {
            type: 'addrbar/results',
            requestId: action.requestId,
            query: action.query,
            results: [],
          });
        }
      })();
      return;
    case 'addrbar/restoreClosed':
      void (async () => {
        const reply = (outcome: AddrbarRestoreOutcome) =>
          replyToSource(ctx, {
            type: 'addrbar/restoreClosedResult',
            requestId: action.requestId,
            sessionId: action.sessionId,
            outcome,
          });
        try {
          const eligible = await eligibleClosedTabs({
            windowId: ctx.sourceWindowId,
            incognito: ctx.sourceWindowPrivate,
          });
          if (!eligible.some((session) => session.tab?.sessionId === action.sessionId)) {
            reply({ status: 'unavailable' });
            return;
          }
          const restored = await browser.sessions.restore(action.sessionId);
          const tab = restored.tab;
          if (typeof tab?.id !== 'number' || typeof tab.windowId !== 'number') {
            reply({ status: 'failed' });
            return;
          }
          const windowId = await revealRestoredTab(ctx, tab.id);
          reply({ status: 'restored', tabId: tab.id, windowId });
        } catch (err) {
          console.warn('[bento-tools] addrbar/restoreClosed failed:', err);
          reply({ status: 'failed' });
        }
      })();
      return;
    case 'externalMerge/requestSources':
      void (async () => {
        try {
          const sources = await loadExternalMergeSources();
          ctx.send({
            type: 'externalMerge/sources',
            requestId: action.requestId,
            windowId: ctx.sourceWindowId,
            sources,
          });
        } catch (err) {
          console.warn('[bento-tools] externalMerge/requestSources failed:', err);
          ctx.send({
            type: 'externalMerge/error',
            requestId: action.requestId,
            windowId: ctx.sourceWindowId,
            code: externalMergeCode(err),
            message: externalMergeMessage(err),
          });
        }
      })();
      return;
    case 'externalMerge/merge':
      if (externalMergeInFlightOperationId !== null) {
        ctx.send({
          type: 'externalMerge/error',
          operationId: action.operationId,
          windowId: ctx.sourceWindowId,
          sourceId: action.sourceId,
          code: 'busy',
          message: 'Another browser session merge is already running.',
        });
        return;
      }
      externalMergeInFlightOperationId = action.operationId;
      externalMergeAbortController = new AbortController();
      externalMergeCancelSentOperationId = null;
      emitToShellDocuments(ctx, {
        type: 'externalMerge/started',
        operationId: action.operationId,
        windowId: ctx.sourceWindowId,
        sourceId: action.sourceId,
      });
      emitToShellDocuments(ctx, {
        type: 'externalMerge/progress',
        operationId: action.operationId,
        windowId: ctx.sourceWindowId,
        progress: {
          stage: 'preparing',
          totalWorkspaces: 0,
          completedWorkspaces: 0,
          totalTabs: 0,
          completedTabs: 0,
          importedTabs: 0,
        },
      });
      void (async () => {
        const abortController = externalMergeAbortController!;
        try {
          const snapshot = (await browser.bentoExternalSessions.readSnapshot(
            action.sourceId,
          )) as ExternalSessionSnapshot;
          throwIfExternalMergeCancelled(abortController.signal);
          const session = normalizeExternalSession(snapshot);
          throwIfExternalMergeCancelled(abortController.signal);
          const sourceName = session.browserName;
          const emitProgress = (progress: ExternalMergeProgress) => {
            emitToShellDocuments(ctx, {
              type: 'externalMerge/progress',
              operationId: action.operationId,
              windowId: ctx.sourceWindowId,
              progress: { ...progress, sourceName },
            });
          };
          // The first event had no source yet; this one names it while the plan is built.
          emitProgress({
            stage: 'preparing',
            totalWorkspaces: 0,
            completedWorkspaces: 0,
            totalTabs: 0,
            completedTabs: 0,
            importedTabs: 0,
          });
          const summary = await executeExternalMerge(session, ctx, {
            signal: abortController.signal,
            targetIds: action.targetIds,
            onProgress: emitProgress,
          });
          throwIfExternalMergeCancelled(abortController.signal);
          emitToShellDocuments(ctx, {
            type: 'externalMerge/complete',
            operationId: action.operationId,
            windowId: ctx.sourceWindowId,
            summary,
          });
        } catch (err) {
          const code = externalMergeCode(err);
          const alreadySentCancel =
            code === 'cancelled' && externalMergeCancelSentOperationId === action.operationId;
          if (!alreadySentCancel) {
            if (code !== 'cancelled') {
              console.warn('[bento-tools] externalMerge/merge failed:', err);
            }
            emitToShellDocuments(ctx, {
              type: 'externalMerge/error',
              operationId: action.operationId,
              windowId: ctx.sourceWindowId,
              sourceId: action.sourceId,
              code,
              message: externalMergeMessage(err),
            });
          }
        } finally {
          if (externalMergeInFlightOperationId === action.operationId) {
            externalMergeInFlightOperationId = null;
            externalMergeAbortController = null;
            externalMergeCancelSentOperationId = null;
          }
        }
      })();
      return;
    case 'externalMerge/cancel':
      if (externalMergeInFlightOperationId !== action.operationId) return;
      externalMergeAbortController?.abort();
      if (externalMergeCancelSentOperationId === action.operationId) return;
      externalMergeCancelSentOperationId = action.operationId;
      emitToShellDocuments(ctx, {
        type: 'externalMerge/error',
        operationId: action.operationId,
        windowId: ctx.sourceWindowId,
        code: 'cancelled',
        message: EXTERNAL_MERGE_CANCELLED_MESSAGE,
      });
      return;
    default: {
      const _exhaustive: never = action;
      console.warn('[bento-tools] unhandled action:', _exhaustive);
    }
  }
}
