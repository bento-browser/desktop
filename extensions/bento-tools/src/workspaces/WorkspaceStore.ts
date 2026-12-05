// Source-of-truth workspace tracker for Bento. Mirrors the TabRegistry pattern:
// in-memory Map<id, Workspace>, batched delta listeners, persistence via
// storage.local. UI never mutates this directly — it dispatches Actions.
//
// First-boot bootstrap: if persistence is empty, creates a default "Personal"
// workspace and assigns no tabs to it (per-tab assignment lives in the
// browser.sessions layer, see step 3b).

import type { Workspace, WorkspaceDelta } from '@shared/protocol';
import { Persistence, load } from './Persistence';
import { PRIVATE_WORKSPACE_NAME, makePrivateWorkspaceId } from './ephemeral';
import { emojiIcon } from './icon';

/** A listener may return a promise for work it starts, which `flush()` waits for. */
type Listener = (deltas: WorkspaceDelta[]) => unknown;
/** Receives the deltas of one private window's temporary workspace. */
type PrivateListener = (windowId: number, deltas: WorkspaceDelta[]) => void;

/** The built-in name of the first workspace, and of an import's fallback workspace. */
export const DEFAULT_WORKSPACE_NAME = 'Personal';

// Per-window active workspace persistence. Rides Firefox SessionStore's
// extData via browser.sessions.setWindowValue, the same way per-tab
// workspace assignment uses setTabValue. Restored by background.ts's boot
// sequence (Phase G.1) before any backfill runs.
const ACTIVE_WORKSPACE_SESSION_KEY = 'bento.activeWorkspaceId';
const IMPORTED_WORKSPACES_SESSION_KEY = 'bento.importedWorkspaces';

interface ImportedWorkspace {
  id: string;
  name: string;
  icon?: string;
  /** Raw persisted id from the source workspace; resolve only at render time. */
  themeId?: string;
  createdAt?: number;
}

function makeId(): string {
  // crypto.randomUUID is available in Firefox 95+; Bento targets 150.
  return crypto.randomUUID();
}

export class WorkspaceStore {
  #workspaces = new Map<string, Workspace>();
  /** Last globally-activated workspace. Persisted across sessions. Used as
   * the fallback "current workspace" for callers that don't supply a
   * windowId (legacy single-window code paths, tools-internal dispatches,
   * and the brief window between a shell document mounting and resolving
   * its WebExtension windowId). Also seeds the active workspace for any
   * new window's first getActiveId(windowId) lookup. */
  #lastGlobalActiveId: string | null = null;
  /** Per-window active workspace. Populated by `activate(id, windowId)`
   * and updated on every workspace change scoped to a window. Persisted
   * to SessionStore via `browser.sessions.setWindowValue` (Phase G.1) —
   * the map is rehydrated by background.ts's boot sequence before
   * backfill runs. Windows without a saved value (first launch, brand-
   * new windows mid-session) fall back to `#lastGlobalActiveId` via
   * `getActiveId(windowId)`. */
  #activeIdByWindow = new Map<number, string>();
  #pending: WorkspaceDelta[] = [];
  #flushScheduled = false;
  #listeners = new Set<Listener>();
  #persistence = new Persistence();
  /** Each private window's temporary "Private" workspace. Kept apart from
   * #workspaces on purpose: every loop over #workspaces (snapshot, persistence,
   * fallback and replacement picks, ownership) is then regular-only by
   * construction. Never persisted, never listed to another window. */
  #privateByWindow = new Map<number, Workspace>();
  #privateListeners = new Set<PrivateListener>();
  #firstLaunch = false;
  #bootstrappedDefaultId: string | null = null;

  /** True when `init()` found no persisted workspaces: this is the profile's first launch. The
   * bootstrap persists a workspace, so no later launch reads true. */
  get firstLaunch(): boolean {
    return this.#firstLaunch;
  }

  /** The default workspace `init()` created because Bento never stored workspaces in this
   * profile (both storage keys absent, `neverStored`) and the session offered none to import.
   * Null on every other launch, including one that recreated the default because the stored
   * value was unreadable, corrupt or an empty list (see `persistFirstLaunchWorkspace`). */
  get bootstrappedDefaultId(): string | null {
    return this.#bootstrappedDefaultId;
  }

  async init(): Promise<void> {
    const { state: persisted, neverStored } = await load();
    if (persisted && persisted.workspaces.length > 0) {
      for (const w of persisted.workspaces) {
        const icon = emojiIcon(w.icon);
        if (icon) w.icon = icon;
        else delete w.icon;
        this.#workspaces.set(w.id, w);
      }
      this.#lastGlobalActiveId =
        persisted.activeId && this.#workspaces.has(persisted.activeId)
          ? persisted.activeId
          : (persisted.workspaces[0]?.id ?? null);
    } else if (await this.adoptImportedWorkspacesFromSession()) {
      // adoptImportedWorkspacesFromSession persists the imported set.
      this.#firstLaunch = true;
    } else {
      // First boot — bootstrap with one default workspace.
      this.#firstLaunch = true;
      const w: Workspace = {
        id: makeId(),
        name: DEFAULT_WORKSPACE_NAME,
        createdAt: Date.now(),
      };
      this.#workspaces.set(w.id, w);
      this.#lastGlobalActiveId = w.id;
      // A recovery (unreadable, corrupt or empty storage) also lands here; only a never-stored
      // profile names the default.
      if (neverStored) this.#bootstrappedDefaultId = w.id;
      this.#schedulePersist();
    }
  }

  async adoptImportedWorkspacesFromSession(windowId?: number | null): Promise<string | null> {
    let imported: unknown;
    let selectedWindowId: number | null = null;
    try {
      const windowIds: number[] = [];
      if (typeof windowId === 'number') windowIds.push(windowId);
      const wins = await browser.windows.getAll();
      for (const win of wins) {
        if (typeof win.id !== 'number') continue;
        if (windowIds.includes(win.id)) continue;
        windowIds.push(win.id);
      }
      for (const id of windowIds) {
        imported = await browser.sessions
          .getWindowValue(id, IMPORTED_WORKSPACES_SESSION_KEY)
          .catch(() => undefined);
        if (Array.isArray(imported)) {
          selectedWindowId = id;
          break;
        }
      }
    } catch (err) {
      console.warn('[bento-tools] imported workspace adoption failed:', err);
      return null;
    }
    if (!Array.isArray(imported)) return null;

    const parsed: Workspace[] = [];
    const createdAtBase = Date.now();
    for (const item of imported) {
      if (!item || typeof item !== 'object') continue;
      const candidate = item as ImportedWorkspace;
      const id = typeof candidate.id === 'string' && candidate.id ? candidate.id : makeId();
      const name =
        typeof candidate.name === 'string' && candidate.name.trim()
          ? candidate.name.trim()
          : DEFAULT_WORKSPACE_NAME;
      const workspace: Workspace = {
        id,
        name,
        createdAt:
          typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
            ? candidate.createdAt
            : createdAtBase + this.#workspaces.size,
      };
      const icon = emojiIcon(candidate.icon);
      if (icon) workspace.icon = icon;
      if (typeof candidate.themeId === 'string') {
        workspace.themeId = candidate.themeId;
      }
      parsed.push(workspace);
    }
    if (parsed.length === 0) return null;

    if (this.#shouldReplaceDefaultWorkspace()) {
      for (const id of this.#workspaces.keys()) {
        this.#enqueue({ kind: 'removed', id });
      }
      this.#workspaces.clear();
      this.#activeIdByWindow.clear();
      this.#lastGlobalActiveId = null;
    }

    for (const workspace of parsed) {
      if (this.#workspaces.has(workspace.id)) continue;
      this.#workspaces.set(workspace.id, workspace);
      this.#enqueue({ kind: 'created', workspace });
    }

    if (this.#workspaces.size === 0) return null;

    let savedActiveId: unknown;
    if (selectedWindowId !== null) {
      savedActiveId = await browser.sessions
        .getWindowValue(selectedWindowId, ACTIVE_WORKSPACE_SESSION_KEY)
        .catch(() => undefined);
    }
    const activeId =
      typeof savedActiveId === 'string' && this.#workspaces.has(savedActiveId)
        ? savedActiveId
        : parsed.find((w) => this.#workspaces.has(w.id))?.id;
    if (!activeId) return null;

    this.#lastGlobalActiveId = activeId;
    if (selectedWindowId !== null) {
      this.#activeIdByWindow.set(selectedWindowId, activeId);
      this.#persistActiveForWindow(selectedWindowId, activeId);
      this.#enqueue({ kind: 'activated', id: activeId, windowId: selectedWindowId });
      void browser.sessions
        .removeWindowValue(selectedWindowId, IMPORTED_WORKSPACES_SESSION_KEY)
        .catch((err) =>
          console.warn('[bento-tools] imported workspace marker cleanup failed:', err),
        );
    } else {
      this.#enqueue({ kind: 'activated', id: activeId });
    }
    this.#schedulePersist();
    return activeId;
  }

  #shouldReplaceDefaultWorkspace(): boolean {
    if (this.#workspaces.size !== 1) return false;
    const only = this.#workspaces.values().next().value as Workspace | undefined;
    if (!only) return false;
    if (Array.from(this.#activeIdByWindow.values()).some((id) => id !== only.id)) {
      return false;
    }
    return only.name === DEFAULT_WORKSPACE_NAME && !only.themeId && !only.icon;
  }

  snapshot(): {
    workspaces: Workspace[];
    activeId: string | null;
    activeIdByWindow: Record<number, string>;
  } {
    return {
      workspaces: Array.from(this.#workspaces.values()).sort((a, b) => a.createdAt - b.createdAt),
      activeId: this.#lastGlobalActiveId,
      activeIdByWindow: Object.fromEntries(this.#activeIdByWindow.entries()),
    };
  }

  persistCurrentState(): Promise<void> {
    const snapshot = this.snapshot();
    return this.#persistence.flushNow({
      workspaces: snapshot.workspaces,
      activeId: snapshot.activeId,
    });
  }

  /** Returns the active workspace for `windowId` if it has one; otherwise
   * the global fallback IF that fallback isn't already owned by another
   * window. When the fallback IS owned, returns null — the action that
   * called this should no-op rather than target another window's
   * workspace (Bento enforces "one workspace per window"). Pass
   * null/undefined for legacy single-window callers — same fallback
   * behaviour as today, no isolation check applies. */
  getActiveId(windowId?: number | null): string | null {
    if (typeof windowId === 'number') {
      const privateWorkspace = this.#privateByWindow.get(windowId);
      if (privateWorkspace) return privateWorkspace.id;
      const perWindow = this.#activeIdByWindow.get(windowId);
      if (perWindow !== undefined) return perWindow;
      // Per-window not assigned. Use the global fallback only if no
      // OTHER window already owns it.
      const fallback = this.#lastGlobalActiveId;
      if (!fallback) return null;
      for (const [otherWinId, wsId] of this.#activeIdByWindow.entries()) {
        if (otherWinId === windowId) continue;
        if (wsId === fallback) return null;
      }
      return fallback;
    }
    return this.#lastGlobalActiveId;
  }

  /** Returns the per-window active map as a plain record. Useful for the
   * orchestrator in background.ts when it needs to walk every window. */
  getActiveIdByWindow(): Record<number, string> {
    return Object.fromEntries(this.#activeIdByWindow.entries());
  }

  /** Every workspace some window is showing: the global fallback, each window's
   * active workspace and each private window's temporary one. A change that reaches
   * chrome through `panels/sync` (settings, saved panels) must re-fire it for all of
   * them, or a private window's chrome keeps the old value. */
  shownWorkspaceIds(): Set<string> {
    const ids = new Set<string>();
    if (this.#lastGlobalActiveId) ids.add(this.#lastGlobalActiveId);
    for (const id of this.#activeIdByWindow.values()) ids.add(id);
    for (const workspace of this.#privateByWindow.values()) ids.add(workspace.id);
    return ids;
  }

  /** A regular workspace. Workspace mutations (rename, delete, activate, assign) use this:
   * they are regular-only by rule, and a Private workspace is never one. */
  has(id: string): boolean {
    return this.#workspaces.has(id);
  }

  /** Whether `id` is a workspace the window may operate in. A private window has exactly
   * its own Private workspace; any other window the regular ones. Panel operations (focus,
   * scroll, restoring a panel) ask this, because a Private workspace is not in `has`. */
  hasForWindow(id: string, windowId: number | null | undefined): boolean {
    if (typeof windowId === 'number' && this.#privateByWindow.has(windowId)) {
      return this.#privateByWindow.get(windowId)?.id === id;
    }
    return this.#workspaces.has(id);
  }

  onDeltas(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  create(
    input: { name: string; themeId?: string; icon?: string },
    windowId?: number | null,
    options: { activate?: boolean; id?: string; createdAt?: number } = {},
  ): Workspace {
    if (options.id && this.#workspaces.has(options.id)) {
      throw new Error(`Workspace already exists: ${options.id}`);
    }
    if (typeof windowId === 'number' && this.#privateByWindow.has(windowId)) {
      throw new Error('A private window cannot create workspaces');
    }
    const w: Workspace = {
      id: options.id ?? makeId(),
      name: input.name,
      themeId: input.themeId,
      icon: emojiIcon(input.icon),
      createdAt: options.createdAt ?? Date.now(),
    };
    this.#workspaces.set(w.id, w);
    this.#enqueue({ kind: 'created', workspace: w });
    if (options.activate === false) {
      this.#schedulePersist();
      return w;
    }
    // Newly created workspaces auto-activate so the user immediately lands
    // in the workspace they just made (matches the user's "I created this
    // for a reason" intent). Per-window scoping: when the request carried
    // a windowId (new-shell builds), only that window switches — the new
    // workspace exists for everyone but only the requesting window
    // foregrounds it. When the request had no windowId (legacy / tools-
    // internal), the activation is global and updates the fallback.
    if (typeof windowId === 'number') {
      this.#activeIdByWindow.set(windowId, w.id);
      this.#persistActiveForWindow(windowId, w.id);
      this.#maybeUpdateSingleWindowFallback(w.id);
      this.#enqueue({ kind: 'activated', id: w.id, windowId });
    } else {
      this.#lastGlobalActiveId = w.id;
      this.#enqueue({ kind: 'activated', id: w.id });
    }
    this.#schedulePersist();
    return w;
  }

  /** Atomic multi-field update for the workspace edit dialog. Computes the
   * actual diff against the existing workspace and emits a single delta
   * containing only the fields that changed (so listeners can rely on
   * `changes` keys to know what to re-render). No-op if nothing changed. */
  update(id: string, changes: Partial<Pick<Workspace, 'name' | 'themeId' | 'icon'>>): void {
    const w = this.#workspaces.get(id);
    if (!w) return;
    const diff: Partial<Pick<Workspace, 'name' | 'themeId' | 'icon'>> = {};
    if ('name' in changes && changes.name !== undefined && changes.name !== w.name) {
      diff.name = changes.name;
    }
    if ('themeId' in changes && changes.themeId !== w.themeId) {
      diff.themeId = changes.themeId;
    }
    if ('icon' in changes) {
      const icon = emojiIcon(changes.icon);
      if (icon !== w.icon) diff.icon = icon;
    }
    if (Object.keys(diff).length === 0) return;
    Object.assign(w, diff);
    this.#enqueue({ kind: 'updated', id, changes: diff });
    this.#schedulePersist();
  }

  /** `announceFallback: false` keeps the global fallback activation out of the event
   * stream, for a caller that activates the window's replacement itself: both would
   * activate the same workspace, and an empty one then gets a tab from each. */
  delete(id: string, options: { announceFallback?: boolean } = {}): void {
    if (!this.#workspaces.delete(id)) return;
    this.#enqueue({ kind: 'removed', id });
    // Pick a fallback workspace for the global slot and for any per-
    // window slot that pointed at the just-deleted workspace. Each
    // affected window gets its own `activated` delta so listeners can
    // react per-window.
    const fallback = this.#workspaces.values().next().value as Workspace | undefined;
    const fallbackId = fallback ? fallback.id : null;
    if (this.#lastGlobalActiveId === id) {
      this.#lastGlobalActiveId = fallbackId;
      if (fallbackId && options.announceFallback !== false) {
        this.#enqueue({ kind: 'activated', id: fallbackId });
      }
    }
    // A window's replacement must be a workspace no window shows (one
    // workspace per window). When there is none the window is left without
    // an active workspace; the caller decides what that window does next.
    const shown = new Set(this.#activeIdByWindow.values());
    for (const [winId, wsId] of Array.from(this.#activeIdByWindow.entries())) {
      if (wsId !== id) continue;
      const replacement = Array.from(this.#workspaces.values()).find((w) => !shown.has(w.id));
      if (replacement) {
        shown.add(replacement.id);
        this.#activeIdByWindow.set(winId, replacement.id);
        this.#persistActiveForWindow(winId, replacement.id);
        this.#enqueue({ kind: 'activated', id: replacement.id, windowId: winId });
      } else {
        this.#activeIdByWindow.delete(winId);
        this.#persistActiveForWindow(winId, null);
      }
    }
    this.#schedulePersist();
  }

  /** Find the windowId currently displaying `workspaceId`, or null if no
   * window has it active. Used to detect cross-window conflicts so the
   * UX can focus the owning window instead of double-opening the same
   * workspace (which produces panel-rendering bugs in multi-window mode
   * pending Phase C). */
  findOwningWindow(workspaceId: string): number | null {
    for (const [winId, wsId] of this.#activeIdByWindow.entries()) {
      if (wsId === workspaceId) return winId;
    }
    return null;
  }

  /** Activate `id` either globally (no windowId) or for a specific window.
   *
   * Per-window activations are isolated: window A switching to X does NOT
   * change window B's active workspace. When there is only one tracked
   * window, the activation also refreshes `#lastGlobalActiveId` so a
   * restart can fall back to the last visible workspace if Firefox does
   * not restore the window's SessionStore value. With multiple tracked
   * windows, the global fallback is left alone. A brand-new window's
   * first read of getActiveId(windowId) returns `#lastGlobalActiveId`
   * since the new window has no per-window entry yet.
   *
   * Global activations (no windowId — legacy path, tools-internal, and
   * the first-boot bootstrap) update `#lastGlobalActiveId` AND propagate
   * to any windows already tracking the old global value. This matches
   * pre-A.2 single-window semantics: legacy callers see global behaviour
   * unchanged.
   *
   * Conflict policy: two windows can't display the same workspace at
   * once. If `id` is already active in some OTHER window, the activation
   * is refused and `findOwningWindow(id)` returns the owning windowId so
   * the caller can focus that window instead. Returns `'conflict'` in
   * that case; `'activated'` on a real activation; `'noop'` when the
   * requested workspace was already active for this window. */
  activate(id: string, windowId?: number | null): 'activated' | 'conflict' | 'noop' {
    // A private window keeps its Private workspace, and no regular window can
    // reach it: the private map is not consulted here, only #workspaces.
    if (!this.#workspaces.has(id)) return 'noop';
    if (typeof windowId === 'number' && this.#privateByWindow.has(windowId)) return 'noop';
    if (typeof windowId === 'number') {
      if (this.#activeIdByWindow.get(windowId) === id) return 'noop';
      // Cross-window conflict — another window already owns this
      // workspace. The handler is expected to react by focusing the
      // owning window rather than activating here.
      const owner = this.findOwningWindow(id);
      if (owner !== null && owner !== windowId) return 'conflict';
      this.#activeIdByWindow.set(windowId, id);
      this.#persistActiveForWindow(windowId, id);
      this.#maybeUpdateSingleWindowFallback(id);
      this.#enqueue({ kind: 'activated', id, windowId });
    } else {
      if (this.#lastGlobalActiveId === id) return 'noop';
      this.#lastGlobalActiveId = id;
      this.#enqueue({ kind: 'activated', id });
    }
    this.#schedulePersist();
    return 'activated';
  }

  /** Pick a workspace for a newly-opened window, choosing the first one
   * that is NOT already owned by another window. Returns null when every
   * workspace is currently taken (the caller is expected to leave the
   * window with no active workspace and let the user pick or create
   * one). Updates `#activeIdByWindow` and emits an activation delta.
   *
   * Preference order:
   *   1. The persisted #lastGlobalActiveId if it isn't already taken
   *      (preserves "default workspace" UX for the first window opened
   *      after a fresh start).
   *   2. Then the workspaces in createdAt order.
   */
  assignAvailable(windowId: number): string | null {
    if (this.#privateByWindow.has(windowId)) return null;
    if (this.#activeIdByWindow.has(windowId)) {
      return this.#activeIdByWindow.get(windowId) ?? null;
    }
    const taken = new Set(this.#activeIdByWindow.values());
    const tryAssign = (id: string | null): string | null => {
      if (!id) return null;
      if (taken.has(id)) return null;
      if (!this.#workspaces.has(id)) return null;
      this.#activeIdByWindow.set(windowId, id);
      this.#persistActiveForWindow(windowId, id);
      this.#enqueue({ kind: 'activated', id, windowId });
      return id;
    };
    const fromGlobal = tryAssign(this.#lastGlobalActiveId);
    if (fromGlobal) return fromGlobal;
    const ordered = Array.from(this.#workspaces.values()).sort((a, b) => a.createdAt - b.createdAt);
    for (const ws of ordered) {
      const picked = tryAssign(ws.id);
      if (picked) return picked;
    }
    return null;
  }

  /** The window's temporary Private workspace, created on first use. It holds
   * only that window's tabs, lives in memory, and is gone when the window
   * closes (`forgetPrivateWindow`). A private window never claims or creates a
   * regular workspace. */
  ensurePrivate(windowId: number): Workspace {
    const existing = this.#privateByWindow.get(windowId);
    if (existing) return existing;
    const workspace: Workspace = {
      id: makePrivateWorkspaceId(),
      name: PRIVATE_WORKSPACE_NAME,
      createdAt: Date.now(),
      private: true,
    };
    this.#privateByWindow.set(windowId, workspace);
    this.#emitPrivate(windowId, [
      { kind: 'created', workspace },
      { kind: 'activated', id: workspace.id, windowId },
    ]);
    return workspace;
  }

  privateWorkspaceOf(windowId: number): Workspace | undefined {
    return this.#privateByWindow.get(windowId);
  }

  isPrivateWindow(windowId: number | null | undefined): boolean {
    return typeof windowId === 'number' && this.#privateByWindow.has(windowId);
  }

  privateWindowIds(): number[] {
    return Array.from(this.#privateByWindow.keys());
  }

  /** The private window a Private workspace belongs to, or null. */
  privateWindowOf(workspaceId: string): number | null {
    for (const [windowId, workspace] of this.#privateByWindow) {
      if (workspace.id === workspaceId) return windowId;
    }
    return null;
  }

  /** Discards the window's Private workspace (the window closed). Returns it so
   * the caller can drop what it held. */
  forgetPrivateWindow(windowId: number): Workspace | undefined {
    const workspace = this.#privateByWindow.get(windowId);
    if (!workspace) return undefined;
    this.#privateByWindow.delete(windowId);
    this.#emitPrivate(windowId, [{ kind: 'removed', id: workspace.id }]);
    return workspace;
  }

  /** What a private window's documents see: its own Private workspace only. */
  snapshotForPrivateWindow(windowId: number): ReturnType<WorkspaceStore['snapshot']> {
    const workspace = this.#privateByWindow.get(windowId);
    return {
      workspaces: workspace ? [workspace] : [],
      activeId: null,
      activeIdByWindow: workspace ? { [windowId]: workspace.id } : {},
    };
  }

  onPrivateDeltas(listener: PrivateListener): () => void {
    this.#privateListeners.add(listener);
    return () => this.#privateListeners.delete(listener);
  }

  #emitPrivate(windowId: number, deltas: WorkspaceDelta[]): void {
    for (const listener of this.#privateListeners) listener(windowId, deltas);
  }

  /** Called by background.ts when a window's port disconnects (the chrome
   * window closed). Drops that window's per-window state so the map
   * doesn't grow unbounded across long sessions with many windows. */
  forgetWindow(windowId: number): void {
    this.#activeIdByWindow.delete(windowId);
  }

  /** Boot-time per-window restore (Phase G.1). Reads the active workspace
   * SessionStore value for `windowId` and, if present and still valid,
   * primes `#activeIdByWindow`. Skips silently when no value is saved
   * (first launch, brand-new windows), when the saved workspace was
   * deleted between sessions, or when another window has already claimed
   * the workspace during this boot (cross-window conflict — defensive,
   * shouldn't happen under 1-WS-per-window). Returns the workspace ID
   * that ended up active for the window, or null if no restore happened
   * (so the caller can log or fall through). */
  async restoreFromSession(windowId: number): Promise<string | null> {
    let savedId: string | undefined;
    try {
      const value = await browser.sessions.getWindowValue(windowId, ACTIVE_WORKSPACE_SESSION_KEY);
      savedId = typeof value === 'string' ? value : undefined;
    } catch (err) {
      console.warn('[bento-tools] getWindowValue failed:', windowId, err);
      return null;
    }
    if (!savedId) return null;
    if (!this.#workspaces.has(savedId)) {
      return null;
    }
    const result = this.activate(savedId, windowId);
    return result === 'activated' || result === 'noop' ? savedId : null;
  }

  #enqueue(delta: WorkspaceDelta): void {
    this.#pending.push(delta);
    if (this.#flushScheduled) return;
    this.#flushScheduled = true;
    const flush = () => {
      this.#flushScheduled = false;
      this.#deliver();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(flush);
    } else {
      setTimeout(flush, 16);
    }
  }

  #deliver(): unknown[] {
    const batch = this.#pending;
    this.#pending = [];
    if (batch.length === 0) return [];
    return Array.from(this.#listeners, (l) => l(batch));
  }

  /** Deliver the pending deltas now instead of at the next frame, and wait for the
   * work their listeners started (a window's workspace activation, for one). */
  async flush(): Promise<void> {
    await Promise.all(this.#deliver());
  }

  #schedulePersist(): void {
    // Persistence (storage.local) stores workspace metadata + the global
    // fallback active id. Per-window active workspace persistence rides
    // SessionStore via #persistActiveForWindow, written eagerly on every
    // per-window change rather than debounced — the write is cheap and
    // a debounce would risk losing the latest activation on crash.
    this.#persistence.schedule({
      workspaces: Array.from(this.#workspaces.values()),
      activeId: this.#lastGlobalActiveId,
    });
  }

  #maybeUpdateSingleWindowFallback(workspaceId: string): void {
    if (this.#activeIdByWindow.size !== 1) return;
    if (this.#lastGlobalActiveId === workspaceId) return;
    this.#lastGlobalActiveId = workspaceId;
  }

  /** Persist (or clear) a window's active workspace to SessionStore.
   * Fire-and-forget: failures are logged but never block the in-memory
   * update or the activation UX. Called from every code path that
   * mutates `#activeIdByWindow`. */
  #persistActiveForWindow(windowId: number, workspaceId: string | null): void {
    if (workspaceId === null) {
      browser.sessions
        .removeWindowValue(windowId, ACTIVE_WORKSPACE_SESSION_KEY)
        .catch((err) => console.warn('[bento-tools] removeWindowValue failed:', windowId, err));
    } else {
      browser.sessions
        .setWindowValue(windowId, ACTIVE_WORKSPACE_SESSION_KEY, workspaceId)
        .catch((err) => console.warn('[bento-tools] setWindowValue failed:', windowId, err));
    }
  }
}
