import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeExternalMerge } from './ExternalMergeExecutor';
import type { HandlerContext } from '../messaging/protocol-handler';
import type { NormalizedExternalSession } from './sourceTypes';

describe('executeExternalMerge', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('deduplicates URLs, creates inactive workspace, preserves folders, and leaves pinned tabs un-foldered', async () => {
    let nextTabId = 100;
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => [{ id: 1, url: 'https://existing.example/' }]),
        create: vi.fn(async () => ({ id: nextTabId++ })),
        update: vi.fn(async (id: number) => ({ id })),
      },
    });

    const createWorkspace = vi.fn((input: { name: string }) => ({
      id: 'imported-workspace',
      name: input.name,
      createdAt: Date.now(),
    }));
    const assignWorkspaceEagerly = vi.fn(async () => true);
    const assignFolderEagerly = vi.fn().mockResolvedValue(true);
    const folderCreate = vi.fn(() => ({
      id: 'folder-1',
      workspaceId: 'imported-workspace',
      name: 'Research',
      order: 0,
      collapsed: false,
      createdAt: Date.now(),
    }));
    const activate = vi.fn(() => 'activated');
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => [{ id: 1, workspaceId: 'ws-existing' }]),
        assignWorkspaceEagerly,
        assignFolderEagerly,
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({
          workspaces: [{ id: 'ws-existing', name: 'Chrome: Default Window 1', createdAt: 1 }],
        })),
        create: createWorkspace,
        activate,
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: folderCreate,
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    const session: NormalizedExternalSession = {
      sourceId: 'chrome-default',
      kind: 'chrome',
      browserName: 'Chrome',
      profileName: 'Default',
      capturedAt: 1,
      lastModified: 1,
      windows: [
        {
          id: 'window-1',
          active: true,
          groups: [{ id: 'group-1', name: 'Research', index: 0 }],
          tabs: [
            {
              id: 'duplicate',
              url: 'https://existing.example/',
              title: 'Duplicate',
              index: 0,
              active: false,
              pinned: false,
            },
            {
              id: 'unsupported',
              url: 'javascript:alert(1)',
              title: 'Unsupported',
              index: 1,
              active: false,
              pinned: false,
            },
            {
              id: 'new-tab',
              url: 'chrome://newtab/',
              title: 'New Tab',
              index: 2,
              active: false,
              pinned: false,
            },
            {
              id: 'pinned',
              url: 'https://pinned.example/',
              title: 'Pinned',
              index: 3,
              active: false,
              pinned: true,
              groupId: 'group-1',
            },
            {
              id: 'normal',
              url: 'https://normal.example/',
              title: 'Normal',
              index: 4,
              active: true,
              pinned: false,
              groupId: 'group-1',
            },
          ],
        },
      ],
    };

    const onProgress = vi.fn();
    const summary = await executeExternalMerge(session, ctx, { onProgress });

    expect(createWorkspace).toHaveBeenCalledWith(
      { name: 'Chrome: Default Window 1 (imported)' },
      7,
      { activate: false },
    );
    expect(browser.tabs.create).toHaveBeenCalledTimes(2);
    expect(assignWorkspaceEagerly).toHaveBeenCalledWith(100, 'imported-workspace');
    expect(assignWorkspaceEagerly).toHaveBeenCalledWith(101, 'imported-workspace');
    expect(ctx.tabs.rename).not.toHaveBeenCalled();
    expect(browser.tabs.update).toHaveBeenCalledWith(100, { pinned: true });
    expect(folderCreate).toHaveBeenCalledWith({
      id: expect.any(String),
      workspaceId: 'imported-workspace',
      name: 'Research',
      collapsed: true,
    });
    expect(assignFolderEagerly).toHaveBeenCalledTimes(1);
    expect(assignFolderEagerly).toHaveBeenCalledWith(101, 'folder-1');
    expect(activate).not.toHaveBeenCalled();
    expect(browser.tabs.create).toHaveBeenCalledWith({
      active: false,
      discarded: true,
      windowId: 7,
      url: 'https://pinned.example/',
      title: 'Pinned',
    });
    expect(browser.tabs.create).toHaveBeenCalledWith({
      active: false,
      discarded: true,
      windowId: 7,
      url: 'https://normal.example/',
      title: 'Normal',
    });
    expect(summary).toMatchObject({
      workspacesCreated: 1,
      foldersCreated: 1,
      tabsOpened: 2,
      pinnedTabsOpened: 1,
      skippedDuplicates: 1,
      skippedUnsupportedUrls: 2,
      failedTabs: 0,
    });
    expect(onProgress).toHaveBeenCalledWith({
      stage: 'importing',
      totalWorkspaces: 1,
      completedWorkspaces: 0,
      totalTabs: 2,
      completedTabs: 0,
      importedTabs: 0,
    });
    expect(onProgress).toHaveBeenCalledWith(
      expect.objectContaining({
        stage: 'importing',
        totalWorkspaces: 1,
        completedWorkspaces: 0,
        totalTabs: 2,
        completedTabs: 1,
        importedTabs: 1,
        currentWorkspaceName: 'Chrome: Default Window 1 (imported)',
        activity: {
          kind: 'site',
          title: 'Pinned',
          url: 'https://pinned.example/',
          status: 'opened',
        },
      }),
    );
    expect(onProgress).toHaveBeenCalledWith({
      stage: 'finalizing',
      totalWorkspaces: 1,
      completedWorkspaces: 1,
      totalTabs: 2,
      completedTabs: 2,
      importedTabs: 2,
    });
  });

  it('discards imported folders when no member can be assigned to the folder', async () => {
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => ({ id: 100 })),
        update: vi.fn(async (id: number) => ({ id })),
      },
    });

    const deleteFolder = vi.fn();
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly: vi.fn(async () => true),
        assignFolderEagerly: vi.fn(async () => false),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: vi.fn(() => ({
          id: 'imported-workspace',
          name: 'Zen Browser: Space A',
          createdAt: 1,
        })),
        activate: vi.fn(() => 'activated'),
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: vi.fn(() => ({
          id: 'folder-1',
          workspaceId: 'imported-workspace',
          name: 'Research',
          order: 0,
          collapsed: false,
          createdAt: 1,
        })),
        delete: deleteFolder,
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    const summary = await executeExternalMerge(
      {
        sourceId: 'zen-default',
        kind: 'zen',
        browserName: 'Zen Browser',
        profileName: 'Default',
        capturedAt: 1,
        lastModified: 1,
        workspaces: [{ id: 'space-a', name: 'Space A', windowIds: ['zen-window-space-a'] }],
        windows: [
          {
            id: 'zen-window-space-a',
            workspaceId: 'space-a',
            active: true,
            groups: [{ id: 'group-1', name: 'Research', index: 0 }],
            tabs: [
              {
                id: 'tab-1',
                url: 'https://research.example/',
                title: 'Research',
                index: 0,
                active: true,
                pinned: false,
                groupId: 'group-1',
              },
            ],
          },
        ],
      },
      ctx,
    );

    expect(ctx.tabFolders.create).toHaveBeenCalledWith({
      id: expect.any(String),
      workspaceId: 'imported-workspace',
      name: 'Research',
      collapsed: true,
    });
    expect(ctx.tabs.assignFolderEagerly).toHaveBeenCalledWith(100, 'folder-1');
    expect(deleteFolder).toHaveBeenCalledWith('folder-1');
    expect(summary).toMatchObject({
      tabsOpened: 1,
      foldersCreated: 0,
    });
  });

  it('waits for imported tab workspace session persistence before completing', async () => {
    let releaseAssignment!: () => void;
    const assignmentPersisted = new Promise<boolean>((resolve) => {
      releaseAssignment = () => resolve(true);
    });

    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => ({ id: 100 })),
        update: vi.fn(async (id: number) => ({ id })),
      },
    });

    const assignWorkspaceEagerly = vi.fn(() => assignmentPersisted);
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly,
        setFolder: vi.fn(),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: vi.fn(() => ({
          id: 'imported-workspace',
          name: 'Chrome: Default Window 1',
          createdAt: 1,
        })),
        activate: vi.fn(() => 'activated'),
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: vi.fn(),
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    const pending = executeExternalMerge(
      {
        sourceId: 'chrome-default',
        kind: 'chrome',
        browserName: 'Chrome',
        profileName: 'Default',
        capturedAt: 1,
        lastModified: 1,
        windows: [
          {
            id: 'window-1',
            active: true,
            groups: [],
            tabs: [
              {
                id: 'tab-1',
                url: 'https://chrome.example/',
                title: 'Chrome',
                index: 0,
                active: true,
                pinned: false,
              },
            ],
          },
        ],
      },
      ctx,
    );

    await vi.waitFor(() =>
      expect(assignWorkspaceEagerly).toHaveBeenCalledWith(100, 'imported-workspace'),
    );
    let settled = false;
    void pending.finally(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    releaseAssignment();

    await expect(pending).resolves.toMatchObject({
      workspacesCreated: 1,
      tabsOpened: 1,
      failedTabs: 0,
    });
  });

  it('imports only the selected browser window when target ids are provided', async () => {
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => ({ id: 100 })),
        update: vi.fn(async (id: number) => ({ id })),
      },
    });

    const createWorkspace = vi.fn((input: { name: string }) => ({
      id: 'imported-window',
      name: input.name,
      createdAt: 1,
    }));
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly: vi.fn(async () => true),
        assignFolderEagerly: vi.fn(),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: createWorkspace,
        activate: vi.fn(() => 'activated'),
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: vi.fn(),
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    const summary = await executeExternalMerge(
      {
        sourceId: 'chrome-default',
        kind: 'chrome',
        browserName: 'Chrome',
        profileName: 'Default',
        capturedAt: 1,
        lastModified: 1,
        windows: [
          {
            id: 'window-1',
            active: false,
            groups: [],
            tabs: [
              {
                id: 'tab-1',
                url: 'https://first.example/',
                title: 'First',
                index: 0,
                active: true,
                pinned: false,
              },
            ],
          },
          {
            id: 'window-2',
            active: true,
            groups: [],
            tabs: [
              {
                id: 'tab-2',
                url: 'https://second.example/',
                title: 'Second',
                index: 0,
                active: true,
                pinned: false,
              },
            ],
          },
        ],
      },
      ctx,
      { targetIds: ['window:window-2'] },
    );

    expect(createWorkspace).toHaveBeenCalledTimes(1);
    expect(createWorkspace).toHaveBeenCalledWith({ name: 'Chrome: Default Window 2' }, 7, {
      activate: false,
    });
    expect(browser.tabs.create).toHaveBeenCalledWith({
      active: false,
      discarded: true,
      windowId: 7,
      url: 'https://second.example/',
      title: 'Second',
    });
    expect(browser.tabs.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://first.example/' }),
    );
    expect(summary.workspacesCreated).toBe(1);
    expect(summary.tabsOpened).toBe(1);
  });

  it('imports only the selected native space when target ids are provided', async () => {
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => ({ id: 100 })),
        update: vi.fn(async (id: number) => ({ id })),
      },
    });

    const createWorkspace = vi.fn((input: { name: string }) => ({
      id: 'imported-space',
      name: input.name,
      createdAt: 1,
    }));
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly: vi.fn(async () => true),
        assignFolderEagerly: vi.fn(),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: createWorkspace,
        activate: vi.fn(() => 'activated'),
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: vi.fn(),
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    const summary = await executeExternalMerge(
      {
        sourceId: 'zen-default',
        kind: 'zen',
        browserName: 'Zen Browser',
        profileName: 'Default',
        capturedAt: 1,
        lastModified: 1,
        workspaces: [
          { id: 'space-a', name: 'Space A', windowIds: ['window-a'] },
          { id: 'space-b', name: 'Space B', windowIds: ['window-b'] },
        ],
        windows: [
          {
            id: 'window-a',
            workspaceId: 'space-a',
            active: false,
            groups: [],
            tabs: [
              {
                id: 'tab-a',
                url: 'https://space-a.example/',
                title: 'Space A',
                index: 0,
                active: true,
                pinned: false,
              },
            ],
          },
          {
            id: 'window-b',
            workspaceId: 'space-b',
            active: true,
            groups: [],
            tabs: [
              {
                id: 'tab-b',
                url: 'https://space-b.example/',
                title: 'Space B',
                index: 0,
                active: true,
                pinned: false,
              },
            ],
          },
        ],
      },
      ctx,
      { targetIds: ['workspace:space-b'] },
    );

    expect(createWorkspace).toHaveBeenCalledTimes(1);
    expect(createWorkspace).toHaveBeenCalledWith({ name: 'Zen Browser: Space B' }, 7, {
      activate: false,
    });
    expect(browser.tabs.create).toHaveBeenCalledWith({
      active: false,
      discarded: true,
      windowId: 7,
      url: 'https://space-b.example/',
      title: 'Space B',
    });
    expect(browser.tabs.create).not.toHaveBeenCalledWith(
      expect.objectContaining({ url: 'https://space-a.example/' }),
    );
    expect(summary.workspacesCreated).toBe(1);
    expect(summary.tabsOpened).toBe(1);
  });

  it('removes a created tab when its workspace marker cannot be persisted', async () => {
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => ({ id: 100 })),
        remove: vi.fn(async () => undefined),
        update: vi.fn(),
      },
    });

    const deleteWorkspace = vi.fn();
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly: vi.fn(async () => false),
        setFolder: vi.fn(),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: vi.fn(() => ({
          id: 'imported-workspace',
          name: 'Chrome: Default Window 1',
          createdAt: 1,
        })),
        delete: deleteWorkspace,
        activate: vi.fn(() => 'activated'),
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: vi.fn(),
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    await expect(
      executeExternalMerge(
        {
          sourceId: 'chrome-default',
          kind: 'chrome',
          browserName: 'Chrome',
          profileName: 'Default',
          capturedAt: 1,
          lastModified: 1,
          windows: [
            {
              id: 'window-1',
              active: true,
              groups: [],
              tabs: [
                {
                  id: 'tab-1',
                  url: 'https://chrome.example/',
                  title: 'Chrome',
                  index: 0,
                  active: true,
                  pinned: false,
                },
              ],
            },
          ],
        },
        ctx,
      ),
    ).rejects.toMatchObject({
      code: 'no-importable-tabs',
      message: 'Chrome tabs could not be opened in Bento.',
    });

    expect(browser.tabs.remove).toHaveBeenCalledWith(100);
    expect(deleteWorkspace).toHaveBeenCalledWith('imported-workspace');
    expect(ctx.workspaces.activate).not.toHaveBeenCalled();
  });

  it('starts one icon lookup by source URL for the tabs that opened, without waiting for it', async () => {
    let nextTabId = 100;
    // A lookup that never settles: the merge must still finish.
    const applyImportedFavicons = vi.fn(() => new Promise<number>(() => {}));
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => ({ id: nextTabId++ })),
        remove: vi.fn(async () => undefined),
        update: vi.fn(async (id: number) => ({ id })),
      },
      bentoExternalSessions: { applyImportedFavicons },
    });
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        // The second tab cannot take its workspace marker, so it is removed and gets no icon.
        assignWorkspaceEagerly: vi.fn(async (tabId: number) => tabId !== 101),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: vi.fn(() => ({ id: 'imported-workspace', name: 'Chrome', createdAt: 1 })),
        delete: vi.fn(),
        activate: vi.fn(() => 'activated'),
      },
      panels: { getPanels: vi.fn(() => []) },
      tabFolders: { create: vi.fn() },
      sourceWindowId: 7,
    } as unknown as HandlerContext;
    const tab = (n: number, url: string) => ({
      id: `tab-${n}`,
      url,
      title: `Site ${n}`,
      index: n,
      active: false,
      pinned: false,
    });

    const summary = await executeExternalMerge(
      {
        sourceId: 'chrome-default',
        kind: 'chrome',
        browserName: 'Chrome',
        profileName: 'Default',
        capturedAt: 1,
        lastModified: 1,
        windows: [
          {
            id: 'window-1',
            active: true,
            groups: [],
            tabs: [
              tab(1, 'HTTPS://Site1.example:443/a'),
              tab(2, 'https://site2.example/'),
              tab(3, 'https://site3.example/'),
            ],
          },
        ],
      },
      ctx,
    );

    expect(summary).toMatchObject({ tabsOpened: 2, failedTabs: 1 });
    expect(applyImportedFavicons).toHaveBeenCalledTimes(1);
    expect(applyImportedFavicons).toHaveBeenCalledWith('chrome-default', [
      { tabId: 100, url: 'HTTPS://Site1.example:443/a' },
      { tabId: 102, url: 'https://site3.example/' },
    ]);
  });

  it('logs an icon lookup that throws without failing the merge', async () => {
    // A WebExtension argument error throws synchronously; a failed lookup rejects. Both are logged.
    const applyImportedFavicons = vi.fn(() => {
      throw new Error('Incorrect argument types for bentoExternalSessions.applyImportedFavicons.');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => ({ id: 100 })),
        update: vi.fn(async (id: number) => ({ id })),
      },
      bentoExternalSessions: { applyImportedFavicons },
    });
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly: vi.fn(async () => true),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: vi.fn(() => ({ id: 'imported-workspace', name: 'Chrome', createdAt: 1 })),
        delete: vi.fn(),
        activate: vi.fn(() => 'activated'),
      },
      panels: { getPanels: vi.fn(() => []) },
      tabFolders: { create: vi.fn() },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    const summary = await executeExternalMerge(
      {
        sourceId: 'chrome-default',
        kind: 'chrome',
        browserName: 'Chrome',
        profileName: 'Default',
        capturedAt: 1,
        lastModified: 1,
        windows: [
          {
            id: 'window-1',
            active: true,
            groups: [],
            tabs: [
              {
                id: 'tab-1',
                url: 'https://site1.example/',
                title: 'Site 1',
                index: 0,
                active: false,
                pinned: false,
              },
            ],
          },
        ],
      },
      ctx,
    );

    expect(summary).toMatchObject({ tabsOpened: 1, failedTabs: 0 });
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        '[bento-tools] externalMerge: imported tab icons failed:',
        expect.any(Error),
      ),
    );
    warn.mockRestore();
  });

  it('stops importing after cancellation without rolling back already-created tabs', async () => {
    const controller = new AbortController();
    let nextTabId = 100;
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => {
          const id = nextTabId++;
          controller.abort();
          return { id };
        }),
        update: vi.fn(async (id: number) => ({ id })),
      },
    });

    const deleteWorkspace = vi.fn();
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly: vi.fn(async () => true),
        setFolder: vi.fn(),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: vi.fn(() => ({
          id: 'imported-workspace',
          name: 'Chrome: Default Window 1',
          createdAt: 1,
        })),
        delete: deleteWorkspace,
        activate: vi.fn(() => 'activated'),
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: vi.fn(),
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    await expect(
      executeExternalMerge(
        {
          sourceId: 'chrome-default',
          kind: 'chrome',
          browserName: 'Chrome',
          profileName: 'Default',
          capturedAt: 1,
          lastModified: 1,
          windows: [
            {
              id: 'window-1',
              active: true,
              groups: [],
              tabs: [
                {
                  id: 'tab-1',
                  url: 'https://first.example/',
                  title: 'First',
                  index: 0,
                  active: false,
                  pinned: false,
                },
                {
                  id: 'tab-2',
                  url: 'https://second.example/',
                  title: 'Second',
                  index: 1,
                  active: true,
                  pinned: false,
                },
              ],
            },
          ],
        },
        ctx,
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({
      code: 'cancelled',
      message: 'Browser session merge was cancelled.',
    });

    expect(browser.tabs.create).toHaveBeenCalledTimes(1);
    expect(ctx.tabs.assignWorkspaceEagerly).toHaveBeenCalledWith(100, 'imported-workspace');
    expect(deleteWorkspace).not.toHaveBeenCalled();
    expect(ctx.workspaces.activate).not.toHaveBeenCalled();
  });

  it('reports tabs that opened apart from tabs that were only processed', async () => {
    let nextTabId = 100;
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => ({ id: nextTabId++ })),
        remove: vi.fn(async () => undefined),
        update: vi.fn(async (id: number) => ({ id })),
      },
    });

    // The first tab cannot take its workspace marker, so it is removed and counts as failed.
    const assignWorkspaceEagerly = vi.fn(async (tabId: number) => tabId !== 100);
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly,
        setFolder: vi.fn(),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: vi.fn(() => ({ id: 'imported-workspace', name: 'Chrome', createdAt: 1 })),
        delete: vi.fn(),
        activate: vi.fn(() => 'activated'),
      },
      panels: { getPanels: vi.fn(() => []) },
      tabFolders: { create: vi.fn() },
      sourceWindowId: 7,
    } as unknown as HandlerContext;
    const tab = (n: number) => ({
      id: `tab-${n}`,
      url: `https://site${n}.example/`,
      title: `Site ${n}`,
      index: n,
      active: false,
      pinned: false,
    });
    const onProgress = vi.fn();

    const summary = await executeExternalMerge(
      {
        sourceId: 'chrome-default',
        kind: 'chrome',
        browserName: 'Chrome',
        profileName: 'Default',
        capturedAt: 1,
        lastModified: 1,
        windows: [{ id: 'window-1', active: true, groups: [], tabs: [tab(1), tab(2), tab(3)] }],
      },
      ctx,
      { onProgress },
    );

    expect(summary).toMatchObject({ tabsOpened: 2, failedTabs: 1 });
    const counts = onProgress.mock.calls
      .map(([progress]) => progress)
      .filter((progress) => progress.activity?.kind === 'site')
      .map((progress) => [progress.completedTabs, progress.importedTabs]);
    expect(counts).toEqual([
      [1, 0],
      [2, 1],
      [3, 2],
    ]);
  });

  it('reports duplicate-only sessions as no-op before creating workspaces', async () => {
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => [{ id: 1, url: 'https://existing.example/' }]),
        create: vi.fn(),
        update: vi.fn(),
      },
    });

    const createWorkspace = vi.fn();
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => [{ id: 1, workspaceId: 'ws-existing' }]),
        assignWorkspaceEagerly: vi.fn(async () => true),
        setFolder: vi.fn(),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({
          workspaces: [{ id: 'ws-existing', name: 'Existing', createdAt: 1 }],
        })),
        create: createWorkspace,
        activate: vi.fn(),
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: vi.fn(),
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    const session: NormalizedExternalSession = {
      sourceId: 'firefox-default',
      kind: 'firefox',
      browserName: 'Firefox',
      profileName: 'Default',
      capturedAt: 1,
      lastModified: 1,
      windows: [
        {
          id: 'window-1',
          active: true,
          groups: [],
          tabs: [
            {
              id: 'duplicate',
              url: 'https://existing.example/',
              title: 'Duplicate',
              index: 0,
              active: true,
              pinned: false,
            },
          ],
        },
      ],
    };

    await expect(executeExternalMerge(session, ctx)).rejects.toMatchObject({
      code: 'no-importable-tabs',
      message: 'All tabs from Firefox are already open in Bento.',
    });
    expect(createWorkspace).not.toHaveBeenCalled();
    expect(browser.tabs.create).not.toHaveBeenCalled();
  });

  it('leaves imported tabs discarded without activating their workspace or a tab', async () => {
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(async () => ({ id: 100 })),
        update: vi.fn(),
      },
      sessions: {
        setTabValue: vi.fn(async () => undefined),
      },
    });

    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly: vi.fn(async () => true),
        setFolder: vi.fn(),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: vi.fn(() => ({
          id: 'imported-workspace',
          name: 'Firefox: Default Window 1',
          createdAt: 1,
        })),
        activate: vi.fn(() => 'activated'),
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: vi.fn(),
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    const summary = await executeExternalMerge(
      {
        sourceId: 'firefox-default',
        kind: 'firefox',
        browserName: 'Firefox',
        profileName: 'Default',
        capturedAt: 1,
        lastModified: 1,
        windows: [
          {
            id: 'window-1',
            active: true,
            groups: [],
            tabs: [
              {
                id: 'tab-1',
                url: 'https://firefox.example/',
                title: 'Firefox',
                index: 0,
                active: true,
                pinned: false,
              },
            ],
          },
        ],
      },
      ctx,
    );

    expect(summary.tabsOpened).toBe(1);
    expect(browser.tabs.create).toHaveBeenCalledWith({
      active: false,
      discarded: true,
      windowId: 7,
      url: 'https://firefox.example/',
      title: 'Firefox',
    });
    expect(ctx.workspaces.activate).not.toHaveBeenCalled();
    expect(browser.tabs.update).not.toHaveBeenCalled();
  });

  it('times out hung tab creation and removes the empty workspace', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('browser', {
      tabs: {
        query: vi.fn(async () => []),
        create: vi.fn(() => new Promise(() => undefined)),
        update: vi.fn(),
      },
      sessions: {
        setTabValue: vi.fn(async () => undefined),
      },
    });

    const deleteWorkspace = vi.fn();
    const ctx = {
      tabs: {
        snapshot: vi.fn(() => []),
        assignWorkspaceEagerly: vi.fn(async () => true),
        setFolder: vi.fn(),
        rename: vi.fn(),
      },
      workspaces: {
        snapshot: vi.fn(() => ({ workspaces: [] })),
        create: vi.fn(() => ({
          id: 'imported-workspace',
          name: 'Firefox: Default Window 1',
          createdAt: 1,
        })),
        delete: deleteWorkspace,
        activate: vi.fn(() => 'activated'),
      },
      panels: {
        getPanels: vi.fn(() => []),
      },
      tabFolders: {
        create: vi.fn(),
      },
      sourceWindowId: 7,
    } as unknown as HandlerContext;

    const pending = executeExternalMerge(
      {
        sourceId: 'firefox-default',
        kind: 'firefox',
        browserName: 'Firefox',
        profileName: 'Default',
        capturedAt: 1,
        lastModified: 1,
        windows: [
          {
            id: 'window-1',
            active: true,
            groups: [],
            tabs: [
              {
                id: 'tab-1',
                url: 'https://firefox.example/',
                title: 'Firefox',
                index: 0,
                active: true,
                pinned: false,
              },
            ],
          },
        ],
      },
      ctx,
    );
    const expectedFailure = expect(pending).rejects.toMatchObject({
      code: 'no-importable-tabs',
      message: 'Firefox tabs could not be opened in Bento.',
    });
    await vi.advanceTimersByTimeAsync(8000);
    await expectedFailure;
    expect(deleteWorkspace).toHaveBeenCalledWith('imported-workspace');
    expect(ctx.workspaces.activate).not.toHaveBeenCalled();
  });
});
