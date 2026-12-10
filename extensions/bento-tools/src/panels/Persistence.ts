import {
  panelKeysForLayout,
  toPersistenceLayout,
  type PanelPersistenceWorkspaceLayout,
  type WorkspacePanelLayout,
} from './PanelLayout';
import { isEphemeralWorkspaceId } from '../workspaces/ephemeral';
import type { PersistedPanelEntry, PersistedWorkspacePanels } from './PanelStore';

const STORAGE_KEY = 'bento.panels';
const STRIP_SCROLL_STORAGE_KEY = 'bento.panelStripScroll';
const VERSION = 5;
const DEBOUNCE_MS = 500;
const MAIN_PANEL_MIN_WIDTH = 320;

interface StoredEntry {
  panelKey: string;
  url: string;
  widthPx?: number;
  headerHidden?: boolean;
}

interface StoredWorkspace {
  entries: StoredEntry[];
  panelLayout: PanelPersistenceWorkspaceLayout;
}

interface StoredShape {
  version: typeof VERSION;
  byWorkspace: Record<string, StoredWorkspace>;
  mainWidthByWorkspace: Record<string, number>;
}

export interface PersistedPanels {
  byWorkspace: Map<string, PersistedWorkspacePanels>;
  mainWidthByWorkspace: Map<string, number>;
  stripScrollByWorkspace: Map<string, number>;
}

export async function load(): Promise<PersistedPanels | null> {
  try {
    const raw = (await browser.storage.local.get([
      STORAGE_KEY,
      STRIP_SCROLL_STORAGE_KEY,
    ])) as Record<string, unknown>;
    const storedRaw = raw[STORAGE_KEY];
    const stripScrollByWorkspace = parseStripScroll(raw[STRIP_SCROLL_STORAGE_KEY]);
    const byWorkspace = new Map<string, PersistedWorkspacePanels>();
    const mainWidthByWorkspace = new Map<string, number>();

    if (!storedRaw || typeof storedRaw !== 'object') {
      return { byWorkspace, mainWidthByWorkspace, stripScrollByWorkspace };
    }
    const storedVersion = (storedRaw as { version?: unknown }).version;
    if (storedVersion !== VERSION) {
      console.warn('[bento-tools] panels: unknown version', storedVersion, '- ignoring');
      return { byWorkspace, mainWidthByWorkspace, stripScrollByWorkspace };
    }
    const stored = storedRaw as StoredShape;

    for (const [workspaceId, workspace] of Object.entries(stored.byWorkspace)) {
      byWorkspace.set(workspaceId, {
        entries: parseStoredEntries(workspace.entries),
        layout: sanitizePersistenceLayout(workspace.panelLayout),
      });
    }
    for (const [workspaceId, width] of Object.entries(stored.mainWidthByWorkspace ?? {})) {
      if (typeof width === 'number' && Number.isFinite(width) && width > 0) {
        mainWidthByWorkspace.set(workspaceId, Math.max(MAIN_PANEL_MIN_WIDTH, Math.round(width)));
      }
    }
    return { byWorkspace, mainWidthByWorkspace, stripScrollByWorkspace };
  } catch (err) {
    console.error('[bento-tools] panels: load failed', err);
    return null;
  }
}

/** Positional state a write needs; the maps are copies taken when the write was requested. */
type Snapshot = [
  layouts: Map<string, WorkspacePanelLayout>,
  persistedWorkspaces: Map<string, PersistedWorkspacePanels>,
  widths: Map<number, number>,
  headerHiddenByTabId: Map<number, true>,
  mainWidthByWorkspace: Map<string, number>,
  stripScrollByWorkspace: Map<string, number>,
];

/**
 * The single place a live tab becomes a storable URL. Return null to keep a tab
 * out of `bento.panels`. Private-window tabs are never stored; the caller drops
 * the panel slot from the entries and the persisted layout.
 */
function persistableUrl(tab: browser.tabs.Tab): string | null {
  if (tab.incognito === true) return null;
  const pendingUrl = (tab as { pendingUrl?: unknown }).pendingUrl;
  const url =
    tab.url && tab.url !== 'about:blank'
      ? tab.url
      : typeof pendingUrl === 'string'
        ? pendingUrl
        : '';
  return url && url !== 'about:blank' ? url : null;
}

/**
 * Writes the whole panel graph to `bento.panels`. Each write is a read-modify-write
 * of every panel's live URL, so writes must never overlap: only one is in flight,
 * and a newer request replaces any request still queued behind it. Writes therefore
 * land in request order and an older snapshot cannot overwrite a newer one.
 *
 * `schedule` is the throttled path for high-frequency triggers (URL changes, strip
 * scroll); `flushNow` is for discrete mutations and callers that await durability.
 */
export class Persistence {
  #timer: ReturnType<typeof setTimeout> | null = null;
  /** Latest snapshot waiting on the trailing timer. */
  #scheduled: Snapshot | null = null;
  /** Newest snapshot waiting for the in-flight write to finish. */
  #queued: Snapshot | null = null;
  /** Callers of `flushNow` covered by `#queued`; resolved once it is written. */
  #waiters: Array<() => void> = [];
  #draining = false;

  schedule(...snapshot: Snapshot): void {
    this.#scheduled = snapshot;
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      const next = this.#scheduled;
      this.#scheduled = null;
      if (next) void this.#enqueue(next);
    }, DEBOUNCE_MS);
  }

  /** Resolves once a write at least as new as this snapshot has landed. */
  flushNow(...snapshot: Snapshot): Promise<void> {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    this.#scheduled = null;
    return this.#enqueue(snapshot);
  }

  #enqueue(snapshot: Snapshot): Promise<void> {
    this.#queued = snapshot;
    const written = new Promise<void>((resolve) => this.#waiters.push(resolve));
    if (!this.#draining) void this.#drain();
    return written;
  }

  async #drain(): Promise<void> {
    this.#draining = true;
    try {
      while (this.#queued) {
        const snapshot = this.#queued;
        const waiters = this.#waiters;
        this.#queued = null;
        this.#waiters = [];
        try {
          await this.#flush(...snapshot);
        } catch (err) {
          console.error('[bento-tools] panels: flush failed', err);
        }
        for (const resolve of waiters) resolve();
      }
    } finally {
      this.#draining = false;
    }
  }

  async #flush(
    layouts: Map<string, WorkspacePanelLayout>,
    persistedWorkspaces: Map<string, PersistedWorkspacePanels>,
    widths: Map<number, number>,
    headerHiddenByTabId: Map<number, true>,
    mainWidthByWorkspace: Map<string, number>,
    stripScrollByWorkspace: Map<string, number>,
  ): Promise<void> {
    const byWorkspace: Record<string, StoredWorkspace> = {};
    for (const [workspaceId, persisted] of persistedWorkspaces) {
      if (persisted.entries.length === 0) continue;
      byWorkspace[workspaceId] = {
        entries: persisted.entries.map((entry) => ({ ...entry })),
        panelLayout: persisted.layout,
      };
    }
    for (const [workspaceId, layout] of layouts) {
      // A private window's Private workspace is never stored.
      if (isEphemeralWorkspaceId(workspaceId)) continue;
      // A workspace with persisted entries not applied yet (`restorePanelsForWorkspace`) has only
      // the panels that came back with their session markers, in marker order, numbered from the
      // start. Written out, that would replace the entries, their keys and their layout.
      if (persistedWorkspaces.has(workspaceId)) continue;
      const panelKeys = panelKeysForLayout(layout);
      const entries: StoredEntry[] = [];
      const keptKeysByTabId = new Map<number, string>();
      for (const [tabId, panelKey] of panelKeys) {
        try {
          const url = persistableUrl(await browser.tabs.get(tabId));
          if (!url) continue;
          const entry: StoredEntry = { panelKey, url };
          const widthPx = widths.get(tabId);
          if (typeof widthPx === 'number' && widthPx > 0) entry.widthPx = widthPx;
          if (headerHiddenByTabId.has(tabId)) entry.headerHidden = true;
          entries.push(entry);
          keptKeysByTabId.set(tabId, panelKey);
        } catch {
          // Tab gone between schedule and flush.
        }
      }
      if (entries.length > 0) {
        byWorkspace[workspaceId] = {
          entries,
          panelLayout: toPersistenceLayout(layout, keptKeysByTabId),
        };
      }
    }
    const mainWidthRecord: Record<string, number> = {};
    for (const [workspaceId, width] of mainWidthByWorkspace) {
      if (isEphemeralWorkspaceId(workspaceId)) continue;
      if (typeof width === 'number' && Number.isFinite(width) && width > 0) {
        mainWidthRecord[workspaceId] = Math.max(MAIN_PANEL_MIN_WIDTH, Math.round(width));
      }
    }
    const payload: StoredShape = {
      version: VERSION,
      byWorkspace,
      mainWidthByWorkspace: mainWidthRecord,
    };
    try {
      const writePayload: Record<string, unknown> = { [STORAGE_KEY]: payload };
      const stripScrollRecord: Record<string, number> = {};
      for (const [workspaceId, scrollLeft] of stripScrollByWorkspace) {
        if (isEphemeralWorkspaceId(workspaceId)) continue;
        if (Number.isFinite(scrollLeft) && scrollLeft >= 0) {
          stripScrollRecord[workspaceId] = Math.round(scrollLeft);
        }
      }
      if (Object.keys(stripScrollRecord).length > 0) {
        writePayload[STRIP_SCROLL_STORAGE_KEY] = stripScrollRecord;
      }
      await browser.storage.local.set(writePayload);
      if (Object.keys(stripScrollRecord).length === 0) {
        await browser.storage.local.remove([STRIP_SCROLL_STORAGE_KEY]);
      }
    } catch (err) {
      console.error('[bento-tools] panels: save failed', err);
    }
  }
}

function parseStripScroll(raw: unknown): Map<string, number> {
  const out = new Map<string, number>();
  if (!raw || typeof raw !== 'object') return out;
  for (const [workspaceId, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      out.set(workspaceId, value);
    }
  }
  return out;
}

function parseStoredEntries(raw: unknown): PersistedPanelEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: PersistedPanelEntry[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Partial<StoredEntry>;
    if (typeof obj.panelKey !== 'string' || typeof obj.url !== 'string') continue;
    const next: PersistedPanelEntry = { panelKey: obj.panelKey, url: obj.url };
    if (typeof obj.widthPx === 'number' && obj.widthPx > 0) next.widthPx = obj.widthPx;
    if (obj.headerHidden === true) next.headerHidden = true;
    entries.push(next);
  }
  return entries;
}

function sanitizePersistenceLayout(raw: unknown): PanelPersistenceWorkspaceLayout {
  if (!raw || typeof raw !== 'object') return { root: [] };
  const root = (raw as { root?: unknown }).root;
  return { root: Array.isArray(root) ? (root as PanelPersistenceWorkspaceLayout['root']) : [] };
}
