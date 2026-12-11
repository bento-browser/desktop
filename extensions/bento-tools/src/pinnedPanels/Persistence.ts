// storage.local-backed persistence for pinned panels. Stores per-entry URL
// (NOT tabId — tab IDs aren't stable across browser restarts) so the boot
// restorer can match a persisted pin back to its live panel tab after
// PanelStore has restored the workspace's panels.
//
// Mirrors workspaces/Persistence.ts: versioned StoredShape (any other version
// is ignored), two-slot backup so a corrupt primary write
// is recoverable on next load, debounced writes so a flurry of add/remove
// collapses into one IO, and a single-flight write queue (as in
// panels/Persistence.ts) so an older state cannot land after a newer one.

import { isEphemeralWorkspaceId } from '../workspaces/ephemeral';

const STORAGE_KEY = 'bento.pinnedPanels';
const BACKUP_STORAGE_KEY = 'bento.pinnedPanels.backup';
const VERSION = 4;
const DEBOUNCE_MS = 500;

interface StoredEntry {
  workspaceId: string;
  panelKey?: string;
  url: string;
  order: number;
  title?: string;
  favIconUrl?: string;
  widthPx?: number;
}

interface StoredShape {
  version: typeof VERSION;
  entries: StoredEntry[];
}

export interface PersistedPinnedEntry {
  workspaceId: string;
  panelKey?: string;
  url: string;
  order: number;
  title?: string;
  favIconUrl?: string;
  widthPx?: number;
}

export interface PersistedState {
  entries: PersistedPinnedEntry[];
}

export function isPersistablePinnedPanelUrl(url: string | undefined): url is string {
  if (!url || url === 'about:blank') return false;
  return !url.startsWith('about:devtools-toolbox');
}

function parseStored(stored: unknown): PersistedState | null {
  if (!stored || typeof stored !== 'object') return null;
  const obj = stored as Partial<StoredShape>;
  if (obj.version !== VERSION) {
    console.warn('[bento-tools] pinnedPanels: unknown version', obj.version, '— ignoring');
    return null;
  }
  if (!Array.isArray(obj.entries)) return null;
  const entries: PersistedPinnedEntry[] = [];
  for (const e of obj.entries) {
    if (!e || typeof e.workspaceId !== 'string' || typeof e.url !== 'string') continue;
    if (!isPersistablePinnedPanelUrl(e.url)) continue;
    if (typeof e.order !== 'number' || !Number.isFinite(e.order)) continue;
    entries.push({
      workspaceId: e.workspaceId,
      panelKey: typeof e.panelKey === 'string' ? e.panelKey : undefined,
      url: e.url,
      order: e.order,
      title: typeof e.title === 'string' ? e.title : undefined,
      favIconUrl: typeof e.favIconUrl === 'string' ? e.favIconUrl : undefined,
      widthPx:
        typeof e.widthPx === 'number' && Number.isFinite(e.widthPx) && e.widthPx > 0
          ? Math.round(e.widthPx)
          : undefined,
    });
  }
  return { entries };
}

export async function load(): Promise<PersistedState | null> {
  let primary: PersistedState | null = null;
  try {
    const raw = (await browser.storage.local.get(STORAGE_KEY)) as Record<string, unknown>;
    primary = parseStored(raw[STORAGE_KEY]);
  } catch (err) {
    console.error('[bento-tools] pinnedPanels: primary load failed', err);
  }
  if (primary) return primary;
  let backup: PersistedState | null = null;
  try {
    const raw = (await browser.storage.local.get(BACKUP_STORAGE_KEY)) as Record<string, unknown>;
    backup = parseStored(raw[BACKUP_STORAGE_KEY]);
  } catch (err) {
    console.error('[bento-tools] pinnedPanels: backup load failed', err);
    return null;
  }
  if (!backup) return null;
  const payload: StoredShape = {
    version: VERSION,
    entries: backup.entries,
  };
  void browser.storage.local
    .set({ [STORAGE_KEY]: payload })
    .catch((err) => console.error('[bento-tools] pinnedPanels: primary rewrite failed', err));
  return backup;
}

/**
 * Writes the pinned-panel list to `bento.pinnedPanels`. A write is a backup copy
 * followed by the primary set, so two writes must never overlap: only one is in
 * flight, and a newer request replaces any request still queued behind it. Writes
 * land in request order and an older state cannot overwrite a newer one.
 *
 * `schedule` is the debounced path for frequent triggers (title, width); `flushNow`
 * is for callers that await durability. Callers hand over complete states and must
 * hand them over newest last (PinnedPanelsStore drops superseded resolutions).
 */
export class Persistence {
  #timer: ReturnType<typeof setTimeout> | null = null;
  /** Latest state waiting on the debounce timer. */
  #scheduled: PersistedState | null = null;
  /** Newest state waiting for the in-flight write to finish. */
  #queued: PersistedState | null = null;
  /** Callers of `flushNow` covered by `#queued`; resolved once it is written. */
  #waiters: Array<() => void> = [];
  #draining = false;

  schedule(state: PersistedState): void {
    this.#scheduled = state;
    if (this.#timer) return;
    this.#timer = setTimeout(() => {
      this.#timer = null;
      const next = this.#scheduled;
      this.#scheduled = null;
      if (next) void this.#enqueue(next);
    }, DEBOUNCE_MS);
  }

  /** Resolves once a write at least as new as this state has landed. */
  flushNow(state: PersistedState): Promise<void> {
    if (this.#timer) {
      clearTimeout(this.#timer);
      this.#timer = null;
    }
    this.#scheduled = null;
    return this.#enqueue(state);
  }

  #enqueue(state: PersistedState): Promise<void> {
    this.#queued = state;
    const written = new Promise<void>((resolve) => this.#waiters.push(resolve));
    if (!this.#draining) void this.#drain();
    return written;
  }

  async #drain(): Promise<void> {
    this.#draining = true;
    try {
      while (this.#queued) {
        const state = this.#queued;
        const waiters = this.#waiters;
        this.#queued = null;
        this.#waiters = [];
        try {
          await this.#flush(state);
        } catch (err) {
          console.error('[bento-tools] pinnedPanels: flush failed', err);
        }
        for (const resolve of waiters) resolve();
      }
    } finally {
      this.#draining = false;
    }
  }

  async #flush(state: PersistedState): Promise<void> {
    // The Private workspace of a private window is never stored.
    const payload: StoredShape = {
      version: VERSION,
      entries: state.entries.filter((entry) => !isEphemeralWorkspaceId(entry.workspaceId)),
    };
    // Two-step write: copy the existing primary to the backup slot
    // before overwriting. Same trade-off as workspaces/Persistence —
    // losing the backup is far less bad than failing to persist.
    try {
      const raw = (await browser.storage.local.get(STORAGE_KEY)) as Record<string, unknown>;
      const prev = raw[STORAGE_KEY];
      if (prev !== undefined) {
        await browser.storage.local.set({ [BACKUP_STORAGE_KEY]: prev });
      }
    } catch (err) {
      console.warn('[bento-tools] pinnedPanels: backup write failed', err);
    }
    try {
      await browser.storage.local.set({ [STORAGE_KEY]: payload });
    } catch (err) {
      console.error('[bento-tools] pinnedPanels: save failed', err);
    }
  }
}
