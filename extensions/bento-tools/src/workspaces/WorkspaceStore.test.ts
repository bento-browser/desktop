import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkspaceDelta } from '@shared/protocol';
import { WorkspaceStore } from './WorkspaceStore';

describe('WorkspaceStore active workspace persistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('browser', {
      storage: {
        local: {
          get: vi.fn(async () => ({})),
          set: vi.fn(async () => undefined),
        },
      },
      windows: {
        getAll: vi.fn(async () => []),
      },
      sessions: {
        getWindowValue: vi.fn(async () => undefined),
        setWindowValue: vi.fn(async () => undefined),
        removeWindowValue: vi.fn(async () => undefined),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('updates the persisted fallback when the only window changes workspace', async () => {
    const store = new WorkspaceStore();
    await store.init();

    const workspace = store.create({ name: 'Workspace 2' }, 1);

    expect(store.snapshot().activeId).toBe(workspace.id);
    expect(store.snapshot().activeIdByWindow).toEqual({ 1: workspace.id });
    expect(browser.sessions.setWindowValue).toHaveBeenCalledWith(
      1,
      'bento.activeWorkspaceId',
      workspace.id,
    );
  });

  it('keeps only emoji icons from storage, create and update', async () => {
    vi.mocked(browser.storage.local.get).mockResolvedValue({
      'bento.workspaces': {
        version: 1,
        workspaces: [
          { id: 'ws-emoji', name: 'Emoji', icon: '🚀', createdAt: 1 },
          { id: 'ws-path', name: 'Path', icon: 'chrome://zen/airplane.svg', createdAt: 2 },
        ],
        activeId: 'ws-emoji',
      },
    });
    const store = new WorkspaceStore();
    await store.init();
    expect(store.snapshot().workspaces.map((w) => w.icon)).toEqual(['🚀', undefined]);
    expect(store.snapshot().workspaces[1]).not.toHaveProperty('icon');

    const created = store.create({ name: 'Text', icon: 'Txt' }, 1);
    expect(created.icon).toBeUndefined();

    store.update('ws-emoji', { icon: 'not an emoji' });
    expect(store.snapshot().workspaces[0]?.icon).toBeUndefined();
    store.update('ws-emoji', { icon: ' 🌊 ' });
    expect(store.snapshot().workspaces[0]?.icon).toBe('🌊');
  });

  it('keeps multi-window per-window activations out of the global fallback', async () => {
    const store = new WorkspaceStore();
    await store.init();
    const workspace2 = store.create({ name: 'Workspace 2' }, 1);
    const workspace3 = store.create({ name: 'Workspace 3' }, null, { activate: false });

    expect(store.activate(workspace3.id, 2)).toBe('activated');

    expect(store.snapshot().activeId).toBe(workspace2.id);
    expect(store.snapshot().activeIdByWindow).toEqual({
      1: workspace2.id,
      2: workspace3.id,
    });
  });

  it('moves the window of a deleted workspace to one no other window shows', async () => {
    const store = new WorkspaceStore();
    await store.init();
    const [initial] = store.snapshot().workspaces;
    store.activate(initial!.id, 2);
    const doomed = store.create({ name: 'Doomed' }, 1);
    const free = store.create({ name: 'Free' }, null, { activate: false });

    store.delete(doomed.id);

    // The initial workspace comes first in creation order but window 2 shows it.
    expect(store.snapshot().activeIdByWindow).toEqual({ 1: free.id, 2: initial!.id });
  });

  describe('delete announcements', () => {
    async function twoWindows() {
      const store = new WorkspaceStore();
      await store.init();
      const [initial] = store.snapshot().workspaces;
      // The second workspace is both the window's replacement and the global fallback.
      const fallback = store.create({ name: 'Fallback' }, null, { activate: false });
      store.activate(initial!.id, 1);
      await store.flush();
      const events: WorkspaceDelta[] = [];
      store.onDeltas((batch) => void events.push(...batch));
      return { store, initial: initial!.id, fallback: fallback.id, events };
    }

    it('announces the global fallback and the window replacement by default', async () => {
      const { store, initial, fallback, events } = await twoWindows();

      store.delete(initial);
      await store.flush();

      expect(events).toEqual([
        { kind: 'removed', id: initial },
        { kind: 'activated', id: fallback },
        { kind: 'activated', id: fallback, windowId: 1 },
      ]);
    });

    it('leaves the global fallback out when the caller activates the replacement itself', async () => {
      const { store, initial, fallback, events } = await twoWindows();

      store.delete(initial, { announceFallback: false });
      await store.flush();

      expect(events).toEqual([
        { kind: 'removed', id: initial },
        { kind: 'activated', id: fallback, windowId: 1 },
      ]);
      // The fallback itself still moves, so a restart or a new window uses it.
      expect(store.getActiveId(null)).toBe(fallback);
    });

    it('flush delivers pending deltas now and waits for the work listeners return', async () => {
      const store = new WorkspaceStore();
      await store.init();
      await store.flush();
      let finished = false;
      store.onDeltas(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        finished = true;
      });

      store.create({ name: 'Another' }, null, { activate: false });
      const flushed = store.flush();
      await vi.advanceTimersByTimeAsync(10);
      expect(finished).toBe(false);
      await vi.advanceTimersByTimeAsync(20);
      await flushed;

      expect(finished).toBe(true);
    });
  });

  it('leaves the window without a workspace when every other one is shown elsewhere', async () => {
    const store = new WorkspaceStore();
    await store.init();
    const [initial] = store.snapshot().workspaces;
    store.activate(initial!.id, 2);
    const doomed = store.create({ name: 'Doomed' }, 1);

    store.delete(doomed.id);

    expect(store.snapshot().activeIdByWindow).toEqual({ 2: initial!.id });
    expect(browser.sessions.removeWindowValue).toHaveBeenCalledWith(1, 'bento.activeWorkspaceId');
  });

  it('bootstraps imported Zen workspaces from window session data on first run', async () => {
    vi.mocked(browser.windows.getAll).mockResolvedValue([{ id: 7 } as browser.windows.Window]);
    vi.mocked(browser.sessions.getWindowValue).mockResolvedValue([
      {
        id: '{zen-space-1}',
        name: 'Research',
        icon: '🔬',
        themeId: 'monochrome-teal',
        createdAt: 100,
      },
      {
        id: '{zen-space-2}',
        name: 'Personal',
        // A Zen icon that is not an emoji is dropped: the workspace shows its initial.
        icon: 'chrome://browser/skin/zen-icons/selectable/airplane.svg',
        createdAt: 101,
      },
    ]);

    const store = new WorkspaceStore();
    await store.init();

    expect(browser.sessions.getWindowValue).toHaveBeenCalledWith(7, 'bento.importedWorkspaces');
    expect(store.snapshot().workspaces).toEqual([
      {
        id: '{zen-space-1}',
        name: 'Research',
        icon: '🔬',
        themeId: 'monochrome-teal',
        createdAt: 100,
      },
      {
        id: '{zen-space-2}',
        name: 'Personal',
        createdAt: 101,
      },
    ]);
    expect(store.snapshot().activeId).toBe('{zen-space-1}');
    // An imported set is a migration, not the bootstrapped default (persistFirstLaunchWorkspace).
    expect(store.bootstrappedDefaultId).toBeNull();
  });

  it('names the default workspace only on the launch that bootstrapped it', async () => {
    const fresh = new WorkspaceStore();
    await fresh.init();
    expect(fresh.bootstrappedDefaultId).toBe(fresh.snapshot().workspaces[0]?.id);

    vi.mocked(browser.storage.local.get).mockResolvedValue({
      'bento.workspaces': {
        version: 1,
        workspaces: [{ id: 'ws-stored', name: 'Personal', createdAt: 1 }],
        activeId: 'ws-stored',
      },
    });
    const later = new WorkspaceStore();
    await later.init();
    expect(later.snapshot().workspaces.map((workspace) => workspace.id)).toEqual(['ws-stored']);
    expect(later.bootstrappedDefaultId).toBeNull();
  });

  // Each still creates the default workspace, but storage was written before, so it is a
  // recovery, not a never-stored profile.
  it.each<[string, Record<string, unknown> | 'throws', Record<string, unknown> | 'throws']>([
    ['an unreadable primary', 'throws', {}],
    ['a corrupt primary', { 'bento.workspaces': 'corrupt' }, {}],
    ['an unknown-version primary', { 'bento.workspaces': { version: 99, workspaces: [] } }, {}],
    ['an empty stored list', { 'bento.workspaces': { version: 1, workspaces: [] } }, {}],
    ['an absent primary and unreadable backup', {}, 'throws'],
    ['an absent primary and corrupt backup', {}, { 'bento.workspaces.backup': null }],
    [
      'a corrupt primary and corrupt backup',
      { 'bento.workspaces': 'corrupt' },
      { 'bento.workspaces.backup': 'corrupt' },
    ],
    ['an unreadable primary and unreadable backup', 'throws', 'throws'],
  ])('does not name the default workspace after %s', async (_case, primary, backup) => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(browser.storage.local.get).mockImplementation(async (key) => {
      const result = key === 'bento.workspaces' ? primary : backup;
      if (result === 'throws') throw new Error('storage unavailable');
      return result;
    });

    const store = new WorkspaceStore();
    await store.init();

    expect(store.snapshot().workspaces).toHaveLength(1);
    expect(store.bootstrappedDefaultId).toBeNull();
  });

  it('adopts imported Zen workspaces after the first-run default already exists', async () => {
    const store = new WorkspaceStore();
    await store.init();
    store.assignAvailable(7);

    vi.mocked(browser.windows.getAll).mockResolvedValue([{ id: 7 } as browser.windows.Window]);
    vi.mocked(browser.sessions.getWindowValue).mockImplementation(async (_windowId, key) => {
      if (key === 'bento.importedWorkspaces') {
        return [
          {
            id: '{zen-space-1}',
            name: 'Research',
            themeId: 'legacy-custom',
            createdAt: 100,
          },
          {
            id: '{zen-space-2}',
            name: 'Personal',
            themeId: 'standard-harbour',
            createdAt: 101,
          },
        ];
      }
      if (key === 'bento.activeWorkspaceId') return '{zen-space-2}';
      return undefined;
    });

    await store.adoptImportedWorkspacesFromSession(7);

    expect(store.snapshot().workspaces).toEqual([
      {
        id: '{zen-space-1}',
        name: 'Research',
        themeId: 'legacy-custom',
        createdAt: 100,
      },
      {
        id: '{zen-space-2}',
        name: 'Personal',
        themeId: 'standard-harbour',
        createdAt: 101,
      },
    ]);
    expect(store.snapshot().activeId).toBe('{zen-space-2}');
    expect(store.snapshot().activeIdByWindow).toEqual({ 7: '{zen-space-2}' });
    expect(browser.sessions.removeWindowValue).toHaveBeenCalledWith(7, 'bento.importedWorkspaces');
  });

  it('preserves an explicitly empty imported theme id for presentation-time fallback', async () => {
    vi.mocked(browser.windows.getAll).mockResolvedValue([{ id: 7 } as browser.windows.Window]);
    vi.mocked(browser.sessions.getWindowValue).mockResolvedValue([
      { id: '{zen-space-1}', name: 'Research', themeId: '' },
    ]);

    const store = new WorkspaceStore();
    await store.init();

    expect(store.snapshot().workspaces[0]).toMatchObject({
      id: '{zen-space-1}',
      themeId: '',
    });
  });
});
