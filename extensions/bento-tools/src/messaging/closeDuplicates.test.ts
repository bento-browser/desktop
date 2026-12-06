import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabSnapshot } from '@shared/protocol';
import { handle, type HandlerContext } from './protocol-handler';
import { createWindowHandoffGuard } from '../workspaces/EmptiedWorkspace';

const OP = '0f8fad5b-d9cb-469f-a165-70867728950e';
const OTHER_OP = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

const tab = (id: number, url: string, extra: Partial<TabSnapshot> = {}): TabSnapshot => ({
  id,
  windowId: 1,
  index: id,
  title: `Tab ${id}`,
  url,
  active: false,
  pinned: false,
  audible: false,
  muted: false,
  workspaceId: 'ws-1',
  ...extra,
});

function createContext(tabs: TabSnapshot[], panelIds: number[] = []): HandlerContext {
  return {
    tabs: {
      snapshot: vi.fn(() => tabs),
      isPrivate: vi.fn(() => false),
      isClosing: vi.fn(() => false),
      markClosing: vi.fn().mockResolvedValue(undefined),
      beginBatchRemoval: vi.fn(() => () => undefined),
    },
    workspaces: {
      getActiveId: vi.fn(() => 'ws-1'),
      hasForWindow: vi.fn(() => true),
    },
    panels: {
      findWorkspacesContainingTab: vi.fn((id: number) => (panelIds.includes(id) ? ['ws-1'] : [])),
      findWorkspacesContainingPanelOrSubPanel: vi.fn((id: number) =>
        panelIds.includes(id) ? ['ws-1'] : [],
      ),
      isDevtoolsPanel: vi.fn(() => false),
      getPanels: vi.fn(() => panelIds),
      getWidth: vi.fn(),
      getHeaderHidden: vi.fn(() => false),
      getPanelRestoreLocation: vi.fn(),
    },
    send: vi.fn(),
    emitPanelsSync: vi.fn(),
    syncPanelMarkers: vi.fn(),
    handoff: createWindowHandoffGuard(),
    preferWorkspaceActivationTab: vi.fn(),
    sourceWindowId: 1,
  } as unknown as HandlerContext;
}

type ClosedEntry = { sessionId: string; url: string; windowId: number };

function stubBrowser(closedBefore: ClosedEntry[] = []) {
  const closed: ClosedEntry[] = [...closedBefore];
  const removed = new Set<number>();
  const order: string[] = [];
  let nextRestoredId = 100;
  vi.stubGlobal('browser', {
    sessions: {
      getTabValue: vi.fn().mockResolvedValue(undefined),
      removeTabValue: vi.fn().mockResolvedValue(undefined),
      // Newest first, as Firefox lists them.
      getRecentlyClosed: vi.fn(async () =>
        [...closed].reverse().map((entry) => ({ lastModified: 0, tab: { ...entry } })),
      ),
      restore: vi.fn(async (sessionId: string) => {
        order.push(`restore:${sessionId}`);
        return { lastModified: 0, tab: { id: nextRestoredId++, windowId: 1 } };
      }),
    },
    tabs: {
      get: vi.fn(async (id: number) => {
        if (removed.has(id)) throw new Error(`Invalid tab ID: ${id}`);
        return { id, windowId: 1 };
      }),
      update: vi.fn(async (id: number) => {
        order.push(`activate:${id}`);
        return { id };
      }),
      remove: vi.fn(async (ids: number | number[]) => {
        order.push(`remove:${String(ids)}`);
        for (const id of Array.isArray(ids) ? ids : [ids]) removed.add(id);
      }),
    },
  });
  /** What Firefox records when the close commits. */
  const recordClose = (...entries: ClosedEntry[]) => closed.push(...entries);
  return { order, recordClose };
}

describe('tabs/closeDuplicates', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('closes only named tabs that leave a copy of their address open in their workspace and window', async () => {
    const tabs = [
      tab(1, 'https://a.test/'),
      tab(2, 'https://a.test/'),
      tab(3, 'https://lone.test/'),
      tab(4, 'https://a.test/', { windowId: 2 }),
      tab(5, 'https://a.test/'),
      tab(6, 'https://b.test/', { workspaceId: 'ws-2' }),
      tab(7, 'https://b.test/'),
    ];
    // 5 is a panel: not a sidebar row, so neither closed nor counted as a kept copy.
    const ctx = createContext(tabs, [5]);
    const { order } = stubBrowser();

    handle({ type: 'tabs/closeDuplicates', operationId: OP, ids: [2, 3, 4, 5, 7] }, ctx);

    await vi.waitFor(() => expect(order).toContain('remove:2'));
    expect(order.filter((step) => step.startsWith('remove'))).toEqual(['remove:2']);
  });

  it('never closes every copy, even when all of them are named', async () => {
    const ctx = createContext([tab(1, 'https://a.test/'), tab(2, 'https://a.test/')]);
    const { order } = stubBrowser();

    handle({ type: 'tabs/closeDuplicates', operationId: OP, ids: [1, 2] }, ctx);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(order).toEqual([]);
  });

  it('never closes a pinned copy, and counts it as the copy that stays', async () => {
    const ctx = createContext([
      tab(1, 'https://a.test/', { pinned: true }),
      tab(2, 'https://a.test/'),
      tab(3, 'https://b.test/', { pinned: true }),
      tab(4, 'https://b.test/', { pinned: true }),
    ]);
    const { order } = stubBrowser();

    handle({ type: 'tabs/closeDuplicates', operationId: OP, ids: [1, 2, 3] }, ctx);

    await vi.waitFor(() => expect(order).toContain('remove:2'));
    expect(order.filter((step) => step.startsWith('remove'))).toEqual(['remove:2']);
  });

  it('selects the pinned copy before closing the active one', async () => {
    const ctx = createContext([
      tab(1, 'https://a.test/'),
      tab(2, 'https://a.test/', { pinned: true }),
      tab(3, 'https://a.test/', { active: true }),
    ]);
    const { order } = stubBrowser();

    handle({ type: 'tabs/closeDuplicates', operationId: OP, ids: [1, 3] }, ctx);

    await vi.waitFor(() => expect(order).toContain('remove:1,3'));
    expect(order.indexOf('activate:2')).toBeLessThan(order.indexOf('remove:1,3'));
  });
});

describe('tabs/undoCloseDuplicates', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  async function closeThree() {
    const ctx = createContext([
      tab(1, 'https://a.test/', { active: true }),
      tab(2, 'https://a.test/'),
      tab(3, 'https://a.test/'),
      tab(4, 'https://b.test/', { pinned: true }),
      tab(5, 'https://b.test/'),
    ]);
    const browserStub = stubBrowser([{ sessionId: 'old', url: 'https://a.test/', windowId: 1 }]);
    handle({ type: 'tabs/closeDuplicates', operationId: OP, ids: [2, 3, 5] }, ctx);
    await vi.waitFor(() => expect(browserStub.order).toContain('remove:2,3,5'));
    browserStub.recordClose(
      { sessionId: 's2', url: 'https://a.test/', windowId: 1 },
      { sessionId: 's3', url: 'https://a.test/', windowId: 1 },
      { sessionId: 's5', url: 'https://b.test/', windowId: 1 },
      // Closed afterwards in another window.
      { sessionId: 'w2', url: 'https://b.test/', windowId: 2 },
    );
    browserStub.order.length = 0;
    return { ctx, ...browserStub };
  }

  it('restores the closed tabs newest first and selects the tab that was selected', async () => {
    const { ctx, order } = await closeThree();

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, ctx);

    await vi.waitFor(() => expect(order).toContain('activate:1'));
    expect(order).toEqual(['restore:s5', 'restore:s3', 'restore:s2', 'activate:1']);
  });

  it('undoes once, and only the operation it names from the window that closed it', async () => {
    const { ctx, order } = await closeThree();

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OTHER_OP }, ctx);
    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, { ...ctx, sourceWindowId: 2 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual([]);

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, ctx);
    await vi.waitFor(() => expect(order).toContain('activate:1'));
    order.length = 0;
    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, ctx);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(order).toEqual([]);
  });

  it('selects the restored copy of the active tab the close took away', async () => {
    const ctx = createContext([
      tab(1, 'https://a.test/', { pinned: true }),
      tab(2, 'https://a.test/', { active: true }),
    ]);
    const { order, recordClose } = stubBrowser();
    handle({ type: 'tabs/closeDuplicates', operationId: OP, ids: [2] }, ctx);
    await vi.waitFor(() => expect(order).toContain('remove:2'));
    recordClose({ sessionId: 's2', url: 'https://a.test/', windowId: 1 });
    order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, ctx);

    await vi.waitFor(() => expect(order).toContain('activate:100'));
    expect(order).toEqual(['restore:s2', 'activate:100']);
  });

  it('selects the restored tab of the closed active tab, not another copy of its address', async () => {
    const ctx = createContext([
      tab(1, 'https://a.test/'),
      tab(2, 'https://a.test/'),
      tab(3, 'https://a.test/', { active: true }),
    ]);
    const { order, recordClose } = stubBrowser();
    handle({ type: 'tabs/closeDuplicates', operationId: OP, ids: [2, 3] }, ctx);
    await vi.waitFor(() => expect(order).toContain('remove:2,3'));
    recordClose(
      { sessionId: 's2', url: 'https://a.test/', windowId: 1 },
      { sessionId: 's3', url: 'https://a.test/', windowId: 1 },
    );
    order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, ctx);

    // s3 (tab 3) is restored first, as 100.
    await vi.waitFor(() => expect(order).toContain('activate:100'));
    expect(order).toEqual(['restore:s3', 'restore:s2', 'activate:100']);
  });

  it('keeps each window its own undo', async () => {
    const tabs = [
      tab(1, 'https://a.test/'),
      tab(2, 'https://a.test/'),
      tab(3, 'https://a.test/', { windowId: 2 }),
      tab(4, 'https://a.test/', { windowId: 2 }),
    ];
    const ctx = createContext(tabs);
    const { order, recordClose } = stubBrowser();
    handle({ type: 'tabs/closeDuplicates', operationId: OP, ids: [2] }, ctx);
    await vi.waitFor(() => expect(order).toContain('remove:2'));
    recordClose({ sessionId: 's2', url: 'https://a.test/', windowId: 1 });
    handle(
      { type: 'tabs/closeDuplicates', operationId: OTHER_OP, ids: [4] },
      { ...ctx, sourceWindowId: 2 },
    );
    await vi.waitFor(() => expect(order).toContain('remove:4'));
    recordClose({ sessionId: 's4', url: 'https://a.test/', windowId: 2 });
    order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, ctx);

    await vi.waitFor(() => expect(order).toContain('restore:s2'));
    expect(order).not.toContain('restore:s4');
  });

  it('leaves the user on their tab when the window shows another space since the close', async () => {
    const tabs = [
      tab(1, 'https://a.test/', { pinned: true }),
      tab(2, 'https://a.test/', { active: true }),
      tab(3, 'https://c.test/', { workspaceId: 'ws-2' }),
    ];
    const ctx = createContext(tabs);
    const { order, recordClose } = stubBrowser();
    handle({ type: 'tabs/closeDuplicates', operationId: OP, ids: [2] }, ctx);
    await vi.waitFor(() => expect(order).toContain('remove:2'));
    recordClose({ sessionId: 's2', url: 'https://a.test/', windowId: 1 });
    order.length = 0;
    // The user switched to ws-2, where tab 3 is selected.
    tabs[1] = { ...tabs[1]!, active: false };
    tabs[2] = { ...tabs[2]!, active: true };
    vi.mocked(ctx.workspaces.getActiveId).mockReturnValue('ws-2');

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, ctx);

    await vi.waitFor(() => expect(order).toContain('activate:3'));
    expect(order).toEqual(['restore:s2', 'activate:3']);
  });
});
