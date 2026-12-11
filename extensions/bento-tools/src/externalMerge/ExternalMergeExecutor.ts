import type { ExternalMergeProgress, ExternalMergeSummary, Workspace } from '@shared/protocol';
import type { HandlerContext } from '../messaging/protocol-handler';
import type {
  NormalizedExternalSession,
  NormalizedExternalTab,
  NormalizedExternalTabGroup,
  NormalizedExternalWindow,
  NormalizedExternalWorkspace,
} from './sourceTypes';
import {
  ExternalMergeError,
  externalWindowTargetId,
  externalWorkspaceTargetId,
} from './sourceTypes';
import { normalizeExternalUrl } from './urlNormalization';
import { deduplicateName } from '../workspaces/deduplicateName';

interface ImportableTab {
  source: NormalizedExternalTab;
  normalizedUrl: string;
}

interface ImportPlan {
  workspaceName: string;
  window: NormalizedExternalWindow;
  tabs: ImportableTab[];
  groups: NormalizedExternalTabGroup[];
}

interface CreatedTab {
  source: NormalizedExternalTab;
  tabId: number;
}

interface ExecuteExternalMergeOptions {
  signal?: AbortSignal;
  targetIds?: string[];
  onProgress?: (progress: ExternalMergeProgress) => void;
}

const TAB_CREATE_TIMEOUT_MS = 8000;
const CANCELLED_MESSAGE = 'Browser session merge was cancelled.';

function sourceWorkspaceName(
  session: NormalizedExternalSession,
  workspace: NormalizedExternalWorkspace,
): string {
  return `${session.browserName}: ${workspace.name}`;
}

function fallbackWindowName(
  session: NormalizedExternalSession,
  window: NormalizedExternalWindow,
  index: number,
): string {
  const title = window.title?.trim();
  if (title) return `${session.browserName}: ${title}`;
  return `${session.browserName}: ${session.profileName} Window ${index + 1}`;
}

async function existingNormalizedUrls(ctx: HandlerContext): Promise<Set<string>> {
  const ids = new Set<number>();
  for (const tab of ctx.tabs.snapshot()) ids.add(tab.id);
  for (const workspace of ctx.workspaces.snapshot().workspaces) {
    for (const panelId of ctx.panels.getPanels(workspace.id)) ids.add(panelId);
  }

  const urls = new Set<string>();
  const liveTabs = await browser.tabs.query({});
  for (const tab of liveTabs) {
    if (typeof tab.id !== 'number' || !ids.has(tab.id)) continue;
    const pendingUrl =
      typeof (tab as browser.tabs.Tab & { pendingUrl?: unknown }).pendingUrl === 'string'
        ? ((tab as browser.tabs.Tab & { pendingUrl?: string }).pendingUrl ?? '')
        : '';
    const rawUrl = tab.url && tab.url !== 'about:blank' ? tab.url : pendingUrl;
    if (!rawUrl) continue;
    const normalized = normalizeExternalUrl(rawUrl);
    if (normalized) urls.add(normalized);
  }
  return urls;
}

function makeFolderId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `external-merge-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function workspacesById(
  session: NormalizedExternalSession,
): Map<string, NormalizedExternalWorkspace> {
  return new Map((session.workspaces ?? []).map((workspace) => [workspace.id, workspace]));
}

function buildPlans(
  session: NormalizedExternalSession,
  takenNames: Set<string>,
  seenUrls: Set<string>,
  summary: ExternalMergeSummary,
  targetIds?: ReadonlySet<string>,
): ImportPlan[] {
  const plans: ImportPlan[] = [];
  const nativeWorkspaces = workspacesById(session);
  const nativeWorkspaceWindows = new Map<string, NormalizedExternalWindow[]>();

  if (nativeWorkspaces.size > 0) {
    for (const window of session.windows) {
      if (!window.workspaceId || !nativeWorkspaces.has(window.workspaceId)) continue;
      const list = nativeWorkspaceWindows.get(window.workspaceId) ?? [];
      list.push(window);
      nativeWorkspaceWindows.set(window.workspaceId, list);
    }
  }

  if (nativeWorkspaceWindows.size > 0) {
    for (const [workspaceId, windows] of nativeWorkspaceWindows) {
      const targetId = externalWorkspaceTargetId(workspaceId);
      if (targetIds && !targetIds.has(targetId)) continue;
      const workspace = nativeWorkspaces.get(workspaceId)!;
      const mergedWindow: NormalizedExternalWindow = {
        id: `workspace-${workspaceId}`,
        workspaceId,
        active: windows.some((window) => window.active),
        tabs: windows.flatMap((window) => window.tabs),
        groups: windows.flatMap((window) => window.groups),
      };
      const tabs = filterImportableTabs(mergedWindow.tabs, seenUrls, summary);
      if (tabs.length === 0) continue;
      const workspaceName = deduplicateName(sourceWorkspaceName(session, workspace), takenNames);
      takenNames.add(workspaceName);
      plans.push({
        workspaceName,
        window: mergedWindow,
        tabs,
        groups: groupsWithImportedMembers(mergedWindow.groups, tabs),
      });
    }
    return plans;
  }

  session.windows.forEach((window, index) => {
    const targetId = externalWindowTargetId(window.id);
    if (targetIds && !targetIds.has(targetId)) return;
    const tabs = filterImportableTabs(window.tabs, seenUrls, summary);
    if (tabs.length === 0) return;
    const workspaceName = deduplicateName(fallbackWindowName(session, window, index), takenNames);
    takenNames.add(workspaceName);
    plans.push({
      workspaceName,
      window,
      tabs,
      groups: groupsWithImportedMembers(window.groups, tabs),
    });
  });

  return plans;
}

function filterImportableTabs(
  tabs: NormalizedExternalTab[],
  seenUrls: Set<string>,
  summary: ExternalMergeSummary,
): ImportableTab[] {
  const out: ImportableTab[] = [];
  for (const tab of tabs) {
    const normalizedUrl = normalizeExternalUrl(tab.url);
    // Firefox rejects discarded creation for about:newtab/about:home. Empty
    // source new tabs carry no session content, so omit them instead of waking
    // a real new-tab page during a potentially large merge.
    if (!normalizedUrl || normalizedUrl === 'about:newtab') {
      summary.skippedUnsupportedUrls++;
      continue;
    }
    if (seenUrls.has(normalizedUrl)) {
      summary.skippedDuplicates++;
      continue;
    }
    seenUrls.add(normalizedUrl);
    out.push({ source: tab, normalizedUrl });
  }
  return out;
}

function groupsWithImportedMembers(
  groups: NormalizedExternalTabGroup[],
  tabs: ImportableTab[],
): NormalizedExternalTabGroup[] {
  const nonPinnedGroupIds = new Set(
    tabs
      .filter((tab) => !tab.source.pinned)
      .map((tab) => tab.source.groupId)
      .filter((id): id is string => !!id),
  );
  return groups.filter((group) => nonPinnedGroupIds.has(group.id));
}

function noImportableTabsMessage(
  session: NormalizedExternalSession,
  summary: ExternalMergeSummary,
): string {
  const label = session.browserName || 'Browser';
  if (summary.skippedDuplicates > 0 && summary.skippedUnsupportedUrls === 0) {
    return `All tabs from ${label} are already open in Bento.`;
  }
  if (summary.skippedDuplicates === 0 && summary.skippedUnsupportedUrls > 0) {
    return `${label} did not contain any supported tabs to import.`;
  }
  if (summary.skippedDuplicates > 0 || summary.skippedUnsupportedUrls > 0) {
    return `${label} did not contain any new supported tabs to import.`;
  }
  return `${label} did not contain any importable tabs.`;
}

function tabOpenFailureMessage(session: NormalizedExternalSession): string {
  const label = session.browserName || 'Browser';
  return `${label} tabs could not be opened in Bento.`;
}

function cancellationError(): ExternalMergeError {
  return new ExternalMergeError('cancelled', CANCELLED_MESSAGE);
}

function isCancelled(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function throwIfCancelled(signal: AbortSignal | undefined): void {
  if (isCancelled(signal)) throw cancellationError();
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise((resolve, reject) => {
    const handle = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(handle);
        resolve(value);
      },
      (error) => {
        clearTimeout(handle);
        reject(error);
      },
    );
  });
}

// Icons come from the source browser's own icon store, looked up in one batch once the tabs
// exist. The merge does not wait for it: completion, cancellation and the in-flight guard are
// independent of the lookup, and a missing reader or a failed lookup leaves the default icon.
function startImportedFaviconLookup(
  sourceId: string,
  tabs: Array<{ tabId: number; url: string }>,
): void {
  const api = browser.bentoExternalSessions;
  if (tabs.length === 0 || typeof api?.applyImportedFavicons !== 'function') return;
  // Through a promise, so a synchronous argument error from the WebExtension layer is caught too.
  Promise.resolve()
    .then(() => api.applyImportedFavicons(sourceId, tabs))
    .catch((err: unknown) => {
      console.warn('[bento-tools] externalMerge: imported tab icons failed:', err);
    });
}

async function createImportedTab(
  ctx: HandlerContext,
  workspace: Workspace,
  tab: ImportableTab,
): Promise<number | null> {
  const createOptions: browser.tabs._CreateCreateProperties = {
    active: false,
    discarded: true,
    ...(typeof ctx.sourceWindowId === 'number' ? { windowId: ctx.sourceWindowId } : {}),
    url: tab.normalizedUrl,
    ...(tab.source.title ? { title: tab.source.title } : {}),
  };
  const created = await withTimeout(
    browser.tabs.create(createOptions),
    TAB_CREATE_TIMEOUT_MS,
    'Tab creation timed out.',
  );
  if (typeof created.id !== 'number') return null;
  const persisted = await ctx.tabs.assignWorkspaceEagerly(created.id, workspace.id);
  if (persisted === false) {
    await browser.tabs.remove(created.id).catch((err) => {
      console.warn('[bento-tools] externalMerge: cleanup unassigned tab failed:', err);
    });
    return null;
  }
  if (tab.source.pinned) {
    await browser.tabs.update(created.id, { pinned: true }).catch((err) => {
      console.warn('[bento-tools] externalMerge: pin update failed:', err);
    });
  }
  return created.id;
}

export async function executeExternalMerge(
  session: NormalizedExternalSession,
  ctx: HandlerContext,
  options: ExecuteExternalMergeOptions = {},
): Promise<ExternalMergeSummary> {
  const summary: ExternalMergeSummary = {
    sourceId: session.sourceId,
    workspacesCreated: 0,
    foldersCreated: 0,
    tabsOpened: 0,
    pinnedTabsOpened: 0,
    skippedDuplicates: 0,
    skippedUnsupportedUrls: 0,
    failedTabs: 0,
  };

  const seenUrls = await existingNormalizedUrls(ctx);
  throwIfCancelled(options.signal);
  const existingNames = new Set(
    ctx.workspaces.snapshot().workspaces.map((workspace) => workspace.name),
  );
  const targetIds =
    options.targetIds && options.targetIds.length > 0 ? new Set(options.targetIds) : undefined;
  const plans = buildPlans(session, existingNames, seenUrls, summary, targetIds);
  throwIfCancelled(options.signal);
  if (plans.length === 0) {
    throw new ExternalMergeError('no-importable-tabs', noImportableTabsMessage(session, summary));
  }
  const totalTabs = plans.reduce((total, plan) => total + plan.tabs.length, 0);
  let completedTabs = 0;
  let completedWorkspaces = 0;
  options.onProgress?.({
    stage: 'importing',
    totalWorkspaces: plans.length,
    completedWorkspaces,
    totalTabs,
    completedTabs,
    importedTabs: summary.tabsOpened,
  });
  let cancelRequested = false;
  // Keyed by the source tab's URL, which is what the source browser's icon store records.
  const iconTargets: Array<{ tabId: number; url: string }> = [];

  for (let planIndex = 0; planIndex < plans.length; planIndex++) {
    const plan = plans[planIndex]!;
    if (isCancelled(options.signal)) {
      cancelRequested = true;
      break;
    }

    options.onProgress?.({
      stage: 'importing',
      totalWorkspaces: plans.length,
      completedWorkspaces,
      totalTabs,
      completedTabs,
      importedTabs: summary.tabsOpened,
      currentWorkspaceName: plan.workspaceName,
      activity: { kind: 'workspace', name: plan.workspaceName, status: 'started' },
    });

    const workspace = ctx.workspaces.create({ name: plan.workspaceName }, ctx.sourceWindowId, {
      activate: false,
    });

    const createdTabs: CreatedTab[] = [];
    for (let tabIndex = 0; tabIndex < plan.tabs.length; tabIndex++) {
      if (isCancelled(options.signal)) {
        cancelRequested = true;
        break;
      }

      const tab = plan.tabs[tabIndex]!;
      let siteStatus: 'opened' | 'failed' = 'failed';
      try {
        const tabId = await createImportedTab(ctx, workspace, tab);
        if (tabId === null) {
          summary.failedTabs++;
        } else {
          createdTabs.push({ source: tab.source, tabId });
          iconTargets.push({ tabId, url: tab.source.url });
          summary.tabsOpened++;
          siteStatus = 'opened';
          if (tab.source.pinned) summary.pinnedTabsOpened++;
        }
      } catch (err) {
        summary.failedTabs++;
        console.warn('[bento-tools] externalMerge: tabs.create failed:', err);
      }

      completedTabs++;
      options.onProgress?.({
        stage: 'importing',
        totalWorkspaces: plans.length,
        completedWorkspaces,
        totalTabs,
        completedTabs,
        importedTabs: summary.tabsOpened,
        currentWorkspaceName: plan.workspaceName,
        activity: {
          kind: 'site',
          title: tab.source.title,
          url: tab.normalizedUrl,
          status: siteStatus,
        },
      });

      if (tabIndex < plan.tabs.length - 1 && isCancelled(options.signal)) {
        cancelRequested = true;
        break;
      }
    }

    if (createdTabs.length === 0) {
      ctx.workspaces.delete(workspace.id);
      completedWorkspaces++;
      options.onProgress?.({
        stage: 'importing',
        totalWorkspaces: plans.length,
        completedWorkspaces,
        totalTabs,
        completedTabs,
        importedTabs: summary.tabsOpened,
        currentWorkspaceName: plan.workspaceName,
        activity: { kind: 'workspace', name: plan.workspaceName, status: 'failed' },
      });
      if (cancelRequested) break;
      continue;
    }

    summary.workspacesCreated++;

    for (const group of plan.groups) {
      const members = createdTabs.filter(
        (created) => created.source.groupId === group.id && !created.source.pinned,
      );
      if (members.length === 0) continue;
      const folder = ctx.tabFolders.create({
        id: makeFolderId(),
        workspaceId: workspace.id,
        name: group.name,
        collapsed: true,
      });
      let assignedMembers = 0;
      for (const member of members) {
        const assigned = await ctx.tabs.assignFolderEagerly(member.tabId, folder.id);
        if (assigned) assignedMembers++;
      }
      if (assignedMembers > 0) {
        summary.foldersCreated++;
      } else {
        ctx.tabFolders.delete(folder.id);
      }
    }

    completedWorkspaces++;
    options.onProgress?.({
      stage: 'importing',
      totalWorkspaces: plans.length,
      completedWorkspaces,
      totalTabs,
      completedTabs,
      importedTabs: summary.tabsOpened,
      currentWorkspaceName: plan.workspaceName,
      activity: { kind: 'workspace', name: plan.workspaceName, status: 'completed' },
    });

    if (cancelRequested) break;
    if (planIndex < plans.length - 1 && isCancelled(options.signal)) {
      cancelRequested = true;
      break;
    }
  }

  // Tabs a cancelled merge already added keep their place, so they get icons too.
  startImportedFaviconLookup(session.sourceId, iconTargets);

  if (cancelRequested) {
    throw cancellationError();
  }

  if (summary.tabsOpened === 0 && summary.failedTabs > 0) {
    throw new ExternalMergeError('no-importable-tabs', tabOpenFailureMessage(session));
  }

  options.onProgress?.({
    stage: 'finalizing',
    totalWorkspaces: plans.length,
    completedWorkspaces,
    totalTabs,
    completedTabs,
    importedTabs: summary.tabsOpened,
  });

  return summary;
}
