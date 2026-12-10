import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DuplicateCloseGroup, Event, TabSnapshot } from '@shared/protocol';
import { forgetDuplicateCloses, handle, type HandlerContext } from './protocol-handler';
import { createWindowHandoffGuard } from '../workspaces/EmptiedWorkspace';

const OP = '0f8fad5b-d9cb-469f-a165-70867728950e';
const OTHER_OP = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const A = 'https://a.test/';
const B = 'https://b.test/';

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

interface FirefoxOptions {
  /** Tabs with a beforeunload prompt: Firefox closes them after the others. */
  prompted?: number[];
  /** Prompted tabs the user keeps ("Stay on page"). */
  stay?: number[];
  /** Closed tabs Firefox keeps per window (browser.sessionstore.max_tabs_undo). */
  maxClosed?: number;
  /** Holds `tabs.remove` open until called: a prompt still waiting for an answer. */
  holdRemove?: Promise<void>;
  /** The registry learns of a selection only after `tabs.update` resolves. */
  lateActivation?: boolean;
  /** Runs when a window is raised. */
  onFocus?: (windowId: number) => void;
  /** Every close lands in the same millisecond, so Firefox lists them oldest first. */
  sameMillisecond?: boolean;
}

type ClosedEntry = {
  sessionId: string;
  url: string;
  windowId: number;
  values: Record<string, string>;
};

/**
 * A small Firefox: the registry is `tabs`, kept in step as tabs close. `tabs.remove` checks every
 * id first, then closes the plain tabs, then the prompted ones, then the selected one
 * (Tabbrowser.removeTabs), and records a closed-tab entry carrying the tab's session values for
 * each, keeping the newest `maxClosed` per window. Restoring an entry gives its values to a new
 * tab, which Firefox selects. `close` closes a tab as anything else would.
 */
function createFirefox(tabs: TabSnapshot[], options: FirefoxOptions = {}) {
  const prompted = new Set(options.prompted ?? []);
  const stay = new Set(options.stay ?? []);
  const maxClosed = options.maxClosed ?? 25;
  const values = new Map<number, Record<string, string>>();
  const closed: ClosedEntry[] = [];
  const order: string[] = [];
  const live = new Set(tabs.map(({ id }) => id));
  const removedListeners = new Set<(id: number, info: { windowId: number }) => void>();
  let nextId = 1000;
  let nextSession = 1;

  const close = (id: number) => {
    const at = tabs.findIndex((candidate) => candidate.id === id);
    const gone = tabs[at];
    if (!gone) return;
    tabs.splice(at, 1);
    live.delete(id);
    order.push(`closed:${id}`);
    closed.push({
      sessionId: String(nextSession++),
      url: gone.url ?? '',
      windowId: gone.windowId,
      values: { ...values.get(id) },
    });
    const inWindow = closed.filter((entry) => entry.windowId === gone.windowId);
    if (inWindow.length > maxClosed) closed.splice(closed.indexOf(inWindow[0]!), 1);
    for (const listener of removedListeners) listener(id, { windowId: gone.windowId });
  };
  const valuesOf = (id: number) => {
    if (!live.has(id)) throw new Error(`Invalid tab ID: ${id}`);
    const entry = values.get(id) ?? {};
    values.set(id, entry);
    return entry;
  };

  vi.stubGlobal('browser', {
    sessions: {
      getTabValue: vi.fn(async (id: number, key: string) => valuesOf(id)[key]),
      setTabValue: vi.fn(async (id: number, key: string, value: string) => {
        valuesOf(id)[key] = value;
      }),
      removeTabValue: vi.fn(async (id: number, key: string) => {
        delete valuesOf(id)[key];
      }),
      // Newest first, as Firefox lists them (ties in close time oldest first).
      getRecentlyClosed: vi.fn(async () =>
        (options.sameMillisecond ? [...closed] : [...closed].reverse()).map(({ sessionId, url, windowId }) => ({
          lastModified: 0,
          tab: { sessionId, url, windowId },
        })),
      ),
      restore: vi.fn(async (sessionId: string) => {
        const at = closed.findIndex((entry) => entry.sessionId === sessionId);
        if (at < 0) throw new Error(`Could not restore ${sessionId}`);
        const [entry] = closed.splice(at, 1);
        const id = nextId++;
        live.add(id);
        values.set(id, { ...entry!.values });
        for (const candidate of tabs) {
          if (candidate.windowId === entry!.windowId) candidate.active = false;
        }
        order.push(`restore:${sessionId}->${id}`);
        return { lastModified: 0, tab: { id, windowId: entry!.windowId } };
      }),
    },
    tabs: {
      get: vi.fn(async (id: number) => {
        if (!live.has(id)) throw new Error(`Invalid tab ID: ${id}`);
        return { id, windowId: tabs.find((candidate) => candidate.id === id)?.windowId ?? 1 };
      }),
      update: vi.fn(async (id: number) => {
        order.push(`activate:${id}`);
        if (!options.lateActivation) {
          for (const candidate of tabs) candidate.active = candidate.id === id;
        }
        return { id };
      }),
      create: vi.fn(async (props: { url: string; index: number; discarded?: boolean }) => {
        // An extension may not open file: pages.
        if (props.url.startsWith('file:')) throw new Error(`Illegal URL: ${props.url}`);
        const id = nextId++;
        live.add(id);
        order.push(`create:${props.url}@${props.index}${props.discarded ? ':unloaded' : ''}`);
        return { id };
      }),
      query: vi.fn(async ({ active }: { windowId: number; active: boolean }) =>
        tabs.filter((candidate) => candidate.active === active).map(({ id }) => ({ id })),
      ),
      discard: vi.fn(async (id: number) => {
        order.push(`discard:${id}`);
      }),
      onRemoved: {
        addListener: vi.fn((listener: (id: number, info: { windowId: number }) => void) =>
          removedListeners.add(listener),
        ),
        removeListener: vi.fn((listener: (id: number, info: { windowId: number }) => void) =>
          removedListeners.delete(listener),
        ),
      },
      remove: vi.fn(async (ids: number | number[]) => {
        const list = Array.isArray(ids) ? ids : [ids];
        order.push(`remove:${list.join(',')}`);
        if (list.some((id) => !live.has(id))) throw new Error('Invalid tab ID');
        const selected = list.find((id) => tabs.find((candidate) => candidate.id === id)?.active);
        const plain = list.filter((id) => id !== selected && !prompted.has(id));
        const deferred = list.filter((id) => id !== selected && prompted.has(id));
        for (const id of plain) close(id);
        await options.holdRemove;
        for (const id of deferred) if (!stay.has(id)) close(id);
        if (selected !== undefined && !stay.has(selected)) close(selected);
      }),
    },
    windows: {
      update: vi.fn(async (id: number) => {
        order.push(`focus:${id}`);
        options.onFocus?.(id);
        return { id };
      }),
    },
  });
  return { order, closed, values, close };
}

function createContext(
  tabs: TabSnapshot[],
  {
    panelIds = [],
    privateIds = [],
    sourceWindowId = 1,
  }: {
    panelIds?: number[];
    privateIds?: number[];
    sourceWindowId?: HandlerContext['sourceWindowId'];
  } = {},
) {
  const closing = new Set<number>();
  return {
    tabs: {
      // The registry's own objects, as TabRegistry.snapshot() returns them.
      snapshot: vi.fn(() => [...tabs]),
      isPrivate: vi.fn((id: number) => privateIds.includes(id)),
      privateWindowOfTab: vi.fn(() => undefined),
      isClosing: vi.fn((id: number) => closing.has(id)),
      // Marking drops the tab's workspace and folder, as TabRegistry.markClosing does.
      markClosing: vi.fn(async (id: number) => {
        closing.add(id);
        const marked = tabs.find((candidate) => candidate.id === id);
        if (marked) {
          delete marked.workspaceId;
          delete marked.folderId;
        }
      }),
      unmarkClosing: vi.fn(async (id: number) => {
        closing.delete(id);
      }),
      assignWorkspace: vi.fn().mockResolvedValue(undefined),
      assignWorkspaceEagerly: vi.fn().mockResolvedValue(true),
      assignFolderEagerly: vi.fn().mockResolvedValue(true),
      beginBatchRemoval: vi.fn(() => () => undefined),
    },
    workspaces: {
      getActiveId: vi.fn(() => 'ws-1'),
      hasForWindow: vi.fn(() => true),
      activate: vi.fn(() => 'activated'),
      findOwningWindow: vi.fn(() => null),
    },
    tabFolders: {
      get: vi.fn((id: string) => ({ id, workspaceId: 'ws-1', name: id })),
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
    send: vi.fn<(event: Event) => void>(),
    emitPanelsSync: vi.fn(),
    syncPanelMarkers: vi.fn(),
    handoff: createWindowHandoffGuard(),
    preferWorkspaceActivationTab: vi.fn(),
    sourceWindowId,
  } satisfies Partial<Record<keyof HandlerContext, unknown>>;
}

type TestContext = ReturnType<typeof createContext>;
const asHandler = (ctx: TestContext) => ctx as unknown as HandlerContext;

const group = (url: string, close: number[], keep: number[]): DuplicateCloseGroup => ({
  url,
  close,
  keep,
});

function closeDuplicates(ctx: TestContext, groups: DuplicateCloseGroup[], operationId = OP) {
  handle(
    { type: 'tabs/closeDuplicates', operationId, workspaceId: 'ws-1', groups },
    asHandler(ctx),
  );
}

/** The `tabs/duplicatesClosed` count the window got, once it arrives. */
async function closedCount(ctx: TestContext, operationId = OP): Promise<number> {
  let count: number | undefined;
  await vi.waitFor(() => {
    const event = ctx.send.mock.calls
      .map(([sent]) => sent)
      .find((sent) => sent.type === 'tabs/duplicatesClosed' && sent.operationId === operationId);
    if (event?.type !== 'tabs/duplicatesClosed') throw new Error('no result yet');
    count = event.count;
  });
  return count!;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('tabs/closeDuplicates', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('closes the reviewed copies and reports how many closed', async () => {
    const tabs = [tab(1, A), tab(2, A), tab(3, A), tab(4, B), tab(5, B)];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);

    closeDuplicates(ctx, [group(A, [2, 3], [1]), group(B, [5], [4])]);

    expect(await closedCount(ctx)).toBe(3);
    expect(order.filter((step) => step.startsWith('remove'))).toEqual(['remove:2,3,5']);
    expect(ctx.send).toHaveBeenCalledWith({
      type: 'tabs/duplicatesClosed',
      operationId: OP,
      windowId: 1,
      count: 3,
    });
  });

  it('skips a reviewed copy that moved to another space, navigated or was pinned', async () => {
    const tabs = [
      tab(1, A),
      tab(2, A, { workspaceId: 'ws-2' }),
      tab(3, 'https://elsewhere.test/'),
      tab(4, A, { pinned: true }),
      tab(5, A),
    ];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);

    closeDuplicates(ctx, [group(A, [2, 3, 4, 5], [1])]);

    expect(await closedCount(ctx)).toBe(1);
    expect(order.filter((step) => step.startsWith('remove'))).toEqual(['remove:5']);
  });

  it('closes nothing when the kept copy is gone, so the address keeps a copy', async () => {
    // 1 was kept by the review and has since closed; 2 and 3 are the last copies.
    const tabs = [tab(2, A), tab(3, A)];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);

    closeDuplicates(ctx, [group(A, [2, 3], [1])]);

    expect(await closedCount(ctx)).toBe(0);
    expect(order).toEqual([]);
  });

  it('keeps the copies whose keeper closed while the close was marking them', async () => {
    const tabs = [tab(1, A), tab(2, A), tab(3, B), tab(4, B)];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);
    // The kept copy of A closes while the marks are written.
    ctx.tabs.markClosing.mockImplementationOnce(async () => {
      tabs.splice(
        tabs.findIndex((candidate) => candidate.id === 1),
        1,
      );
    });

    closeDuplicates(ctx, [group(A, [2], [1]), group(B, [4], [3])]);

    expect(await closedCount(ctx)).toBe(1);
    expect(order.filter((step) => step.startsWith('remove'))).toEqual(['remove:4']);
    expect(ctx.tabs.unmarkClosing).toHaveBeenCalledWith(2);
  });

  it('keeps a copy that navigated or was pinned while the close was marking it', async () => {
    const tabs = [tab(1, A), tab(2, A), tab(3, A), tab(4, A)];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);
    ctx.tabs.markClosing.mockImplementationOnce(async () => {
      tabs[1]!.url = B;
      tabs[2]!.pinned = true;
    });

    closeDuplicates(ctx, [group(A, [2, 3, 4], [1])]);

    expect(await closedCount(ctx)).toBe(1);
    expect(order.filter((step) => step.startsWith('remove'))).toEqual(['remove:4']);
  });

  it('never closes a copy the review also kept, nor every copy when all are named', async () => {
    const tabs = [tab(1, A), tab(2, A)];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);

    closeDuplicates(ctx, [group(A, [1, 2], [1, 2])]);

    expect(await closedCount(ctx)).toBe(0);
    expect(order).toEqual([]);
  });

  it('counts only the tabs that closed when a prompted tab stays', async () => {
    const tabs = [tab(1, A), tab(2, A), tab(3, A)];
    const ctx = createContext(tabs);
    const { order, values } = createFirefox(tabs, { prompted: [2], stay: [2] });

    closeDuplicates(ctx, [group(A, [2, 3], [1])]);

    expect(await closedCount(ctx)).toBe(1);
    expect(order).toContain('closed:3');
    expect(order).not.toContain('closed:2');
    // The kept tab is put back and loses its binding.
    expect(ctx.tabs.unmarkClosing).toHaveBeenCalledWith(2);
    await vi.waitFor(() => expect(values.get(2)?.['bento.duplicateClose']).toBeUndefined());
  });

  it('selects a kept copy, pinned first, before closing the selected one', async () => {
    const tabs = [tab(1, A), tab(2, A, { pinned: true }), tab(3, A, { active: true })];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs, { lateActivation: true });

    closeDuplicates(ctx, [group(A, [1, 3], [2])]);

    expect(await closedCount(ctx)).toBe(2);
    expect(order.indexOf('activate:2')).toBeLessThan(order.indexOf('remove:1,3'));
  });

  it('leaves the selected copy open when no kept copy could take the selection', async () => {
    const tabs = [tab(1, A), tab(2, A, { active: true }), tab(3, A)];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);
    // The kept copy is gone from Firefox, though the registry has not heard yet.
    vi.mocked(browser.tabs.get).mockRejectedValueOnce(new Error('Invalid tab ID: 1'));

    closeDuplicates(ctx, [group(A, [2, 3], [1])]);

    expect(await closedCount(ctx)).toBe(1);
    expect(order.filter((step) => step.startsWith('remove'))).toEqual(['remove:3']);
  });

  it('reads the registry a fixed number of times, however many copies close', async () => {
    const tabs = Array.from({ length: 501 }, (_, index) => tab(index + 1, A));
    const ctx = createContext(tabs);
    createFirefox(tabs);

    closeDuplicates(ctx, [
      group(
        A,
        tabs.slice(1).map(({ id }) => id),
        [1],
      ),
    ]);

    expect(await closedCount(ctx)).toBe(500);
    expect(ctx.tabs.snapshot.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it('closes the copies undo cannot recreate last, after a prompted one', async () => {
    const F = 'file:///pages/f.html';
    const tabs = [tab(1, A), tab(2, A), tab(3, A), tab(4, F), tab(5, F), tab(6, F)];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs, { prompted: [3] });

    closeDuplicates(ctx, [group(F, [5, 6], [4]), group(A, [2, 3], [1])]);

    expect(await closedCount(ctx)).toBe(4);
    expect(order.filter((step) => /^(remove|closed)/.test(step))).toEqual([
      'remove:2,3',
      'closed:2',
      'closed:3',
      'remove:5,6',
      'closed:5',
      'closed:6',
    ]);
  });

  it('leaves open, and does not count, the copies past what Firefox keeps for undo', async () => {
    const F = 'file:///pages/f.html';
    const tabs = [tab(1, F), tab(2, A), tab(3, A)];
    for (let id = 10; id < 40; id++) tabs.push(tab(id, F));
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);

    const fileCopies = tabs.filter(({ id, url }) => id !== 1 && url === F).map(({ id }) => id);
    closeDuplicates(ctx, [group(F, fileCopies, [1]), group(A, [3], [2])]);

    // 25 of the 30 file copies close, plus the web copy, which undo can always recreate.
    expect(await closedCount(ctx)).toBe(26);
    expect(order.filter((step) => step.startsWith('remove'))).toEqual([
      'remove:3',
      `remove:${fileCopies.slice(0, 25).join(',')}`,
    ]);
    expect(tabs.map(({ id }) => id)).toEqual([1, 2, 35, 36, 37, 38, 39]);
    expect(ctx.tabs.markClosing).not.toHaveBeenCalledWith(35, expect.anything());
  });

  it('keeps a copy pinned while its removal waited to be retried', async () => {
    const tabs = [tab(1, A), tab(2, A), tab(3, A)];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);
    vi.mocked(browser.tabs.remove).mockImplementationOnce(async () => {
      tabs[2]!.pinned = true;
      throw new Error('busy');
    });

    closeDuplicates(ctx, [group(A, [2, 3], [1])]);

    expect(await closedCount(ctx)).toBe(1);
    expect(order.filter((step) => step.startsWith('remove'))).toEqual(['remove:2']);
    expect(ctx.tabs.unmarkClosing).toHaveBeenCalledWith(3);
  });

  it('closes nothing when the kept copy closed while the removal waited to be retried', async () => {
    const tabs = [tab(1, A), tab(2, A), tab(3, A)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    vi.mocked(browser.tabs.remove).mockImplementationOnce(async () => {
      firefox.close(1);
      throw new Error('busy');
    });

    closeDuplicates(ctx, [group(A, [2, 3], [1])]);

    expect(await closedCount(ctx)).toBe(0);
    expect(firefox.order.filter((step) => step.startsWith('remove'))).toEqual([]);
    expect(ctx.tabs.unmarkClosing).toHaveBeenCalledWith(2);
    expect(ctx.tabs.unmarkClosing).toHaveBeenCalledWith(3);
  });

  it('puts every copy back, unmarked and in its space, when every retry fails', async () => {
    // Only the retry delays are faked; the fake Firefox and vi.waitFor run on real time.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const tabs = [tab(1, A), tab(2, A, { folderId: 'f-1' }), tab(3, A)];
      const ctx = createContext(tabs);
      const firefox = createFirefox(tabs);
      vi.mocked(browser.tabs.remove).mockRejectedValue(new Error('busy'));

      closeDuplicates(ctx, [group(A, [2, 3], [1])]);
      await vi.waitFor(() => expect(browser.tabs.remove).toHaveBeenCalled());
      // Past the three retry delays (150, 500 and 1200 ms).
      await vi.advanceTimersByTimeAsync(1850);

      expect(await closedCount(ctx)).toBe(0);
      // The first call and one retry after each delay.
      expect(browser.tabs.remove).toHaveBeenCalledTimes(4);
      expect(ctx.tabs.unmarkClosing).toHaveBeenCalledWith(2);
      expect(ctx.tabs.unmarkClosing).toHaveBeenCalledWith(3);
      expect(ctx.tabs.assignWorkspace).toHaveBeenCalledWith(2, 'ws-1', {
        preserveFolderId: 'f-1',
      });
      expect(ctx.tabs.assignWorkspace).toHaveBeenCalledWith(3, 'ws-1', {});
      expect(firefox.values.get(2)?.['bento.duplicateClose']).toBeUndefined();
      expect(firefox.values.get(3)?.['bento.duplicateClose']).toBeUndefined();

      // No undo record is left: an undo reopens nothing.
      handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));
      await vi.advanceTimersByTimeAsync(0);
      expect(browser.sessions.restore).not.toHaveBeenCalled();
      expect(browser.tabs.create).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not count a copy something else closed before the retry', async () => {
    const tabs = [tab(1, A), tab(2, A), tab(3, A)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    vi.mocked(browser.tabs.remove).mockImplementationOnce(async () => {
      firefox.close(3);
      throw new Error('Invalid tab ID: 3');
    });

    closeDuplicates(ctx, [group(A, [2, 3], [1])]);

    expect(await closedCount(ctx)).toBe(1);
    expect(firefox.order.filter((step) => step.startsWith('remove'))).toEqual(['remove:2']);
  });

  it('runs a second close in the window only once the first finished', async () => {
    let answer!: () => void;
    const holdRemove = new Promise<void>((resolve) => (answer = resolve));
    const tabs = [tab(1, A), tab(2, A), tab(3, A), tab(4, A)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs, { prompted: [3], holdRemove });

    closeDuplicates(ctx, [group(A, [2, 3], [1])]);
    await vi.waitFor(() => expect(firefox.order).toContain('closed:2'));
    closeDuplicates(ctx, [group(A, [4], [1])], OTHER_OP);
    await settle();
    expect(firefox.order.filter((step) => step.startsWith('remove'))).toEqual(['remove:2,3']);
    expect(firefox.values.get(4)?.['bento.duplicateClose']).toBeUndefined();

    answer();
    expect(await closedCount(ctx)).toBe(2);
    expect(await closedCount(ctx, OTHER_OP)).toBe(1);
    expect(firefox.order.filter((step) => step.startsWith('remove'))).toEqual([
      'remove:2,3',
      'remove:4',
    ]);
    expect(firefox.closed.map((entry) => entry.values['bento.duplicateClose'])).toEqual([
      `${OP}:2`,
      `${OP}:3`,
      `${OTHER_OP}:4`,
    ]);
  });

  it('sends nothing for a close the window removal superseded', async () => {
    let answer!: () => void;
    const holdRemove = new Promise<void>((resolve) => (answer = resolve));
    const tabs = [tab(1, A), tab(2, A), tab(3, A)];
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs, { prompted: [3], holdRemove });

    closeDuplicates(ctx, [group(A, [2, 3], [1])]);
    await vi.waitFor(() => expect(order).toContain('closed:2'));
    forgetDuplicateCloses(1);
    answer();
    await vi.waitFor(() => expect(order).toContain('closed:3'));
    await settle();

    expect(ctx.send).not.toHaveBeenCalled();
    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));
    await settle();
    expect(order.filter((step) => step.startsWith('restore'))).toEqual([]);
  });
});

describe('tabs/undoCloseDuplicates', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('restores every closed tab and selects the tab that was selected', async () => {
    const tabs = [tab(1, A, { active: true }), tab(2, A), tab(3, A), tab(4, B), tab(5, B)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    closeDuplicates(ctx, [group(A, [2, 3], [1]), group(B, [5], [4])]);
    expect(await closedCount(ctx)).toBe(3);
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    await vi.waitFor(() => expect(firefox.order).toContain('activate:1'));
    // Newest first: the reverse of the closes.
    expect(firefox.order).toEqual([
      'restore:3->1000',
      'restore:2->1001',
      'restore:1->1002',
      'activate:1',
    ]);
    expect(firefox.closed).toEqual([]);
  });

  it('brings back all 30 tabs of one close: restored while Firefox holds them, else recreated', async () => {
    const tabs = [tab(1, A, { folderId: 'f-1' })];
    for (let id = 2; id <= 31; id++) tabs.push(tab(id, A, { folderId: 'f-1' }));
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    closeDuplicates(ctx, [
      group(
        A,
        tabs.slice(1).map(({ id }) => id),
        [1],
      ),
    ]);
    expect(await closedCount(ctx)).toBe(30);
    expect(firefox.closed).toHaveLength(25);
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    await vi.waitFor(() =>
      expect(firefox.order.filter((step) => step.startsWith('create'))).toHaveLength(5),
    );
    expect(firefox.order.filter((step) => step.startsWith('restore'))).toHaveLength(25);
    // The five oldest closes (tabs 2 to 6) come back unloaded at their positions, in their
    // workspace and folder.
    expect(firefox.order.filter((step) => step.startsWith('create'))).toEqual(
      [2, 3, 4, 5, 6].map((index) => `create:${A}@${index}:unloaded`),
    );
    expect(ctx.tabs.assignWorkspaceEagerly).toHaveBeenCalledTimes(5);
    expect(ctx.tabs.assignFolderEagerly).toHaveBeenCalledTimes(5);
    expect(ctx.tabs.assignFolderEagerly).toHaveBeenCalledWith(expect.any(Number), 'f-1');
  });

  it('brings back all 35 tabs of a close that mixes web and file pages', async () => {
    const F = 'file:///pages/f.html';
    const tabs = [tab(1, A), tab(2, F)];
    for (let id = 10; id < 20; id++) tabs.push(tab(id, A));
    for (let id = 20; id < 45; id++) tabs.push(tab(id, F));
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    const warn = vi.spyOn(console, 'warn');
    const copies = (url: string, keep: number) =>
      tabs.filter((t) => t.url === url && t.id !== keep).map(({ id }) => id);
    closeDuplicates(ctx, [group(F, copies(F, 2), [2]), group(A, copies(A, 1), [1])]);
    expect(await closedCount(ctx)).toBe(35);
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    // Every file page comes back from Firefox's entries, the ten web pages are recreated.
    await vi.waitFor(() =>
      expect(firefox.order.filter((step) => step.startsWith('create'))).toHaveLength(10),
    );
    expect(firefox.order.filter((step) => step.startsWith('restore'))).toHaveLength(25);
    expect(firefox.order.filter((step) => step.startsWith('create'))).toEqual(
      Array.from({ length: 10 }, (_, at) => `create:${A}@${10 + at}:unloaded`),
    );
    expect(warn).not.toHaveBeenCalledWith(
      '[bento-tools] tabs/undoCloseDuplicates: a closed tab could not be reopened',
    );
  });

  it('unloads again a restored tab that was unloaded, but not the selected one', async () => {
    const tabs = [tab(1, A, { active: true }), tab(2, A), tab(3, A, { discarded: true })];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    closeDuplicates(ctx, [group(A, [2, 3], [1])]);
    expect(await closedCount(ctx)).toBe(2);
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    // Tab 3 closed last, so it is restored first, as 1000; tab 1 is selected again.
    await vi.waitFor(() => expect(firefox.order.at(-1)).toBe('discard:1000'));
    expect(firefox.order).toEqual([
      'restore:2->1000',
      'restore:1->1001',
      'activate:1',
      'discard:1000',
    ]);
  });

  it('keeps the selected tab loaded though it was unloaded at the close', async () => {
    const tabs = [tab(1, A, { active: true }), tab(2, A, { discarded: true })];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    closeDuplicates(ctx, [group(A, [2], [1])]);
    expect(await closedCount(ctx)).toBe(1);
    // Firefox ends with the restored tab selected (the user's tab could not be selected again).
    vi.mocked(browser.tabs.query).mockResolvedValue([{ id: 1000 } as browser.tabs.Tab]);
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    await vi.waitFor(() => expect(browser.tabs.query).toHaveBeenCalled());
    await settle();
    expect(browser.tabs.discard).not.toHaveBeenCalled();
  });

  it('restores in the reverse of the closes when they share a millisecond', async () => {
    const tabs = [tab(1, A), tab(2, A), tab(3, A), tab(4, B), tab(5, B)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs, { sameMillisecond: true });
    closeDuplicates(ctx, [group(A, [2, 3], [1]), group(B, [5], [4])]);
    expect(await closedCount(ctx)).toBe(3);
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    await vi.waitFor(() =>
      expect(firefox.order.filter((step) => step.startsWith('restore'))).toHaveLength(3),
    );
    expect(firefox.order.filter((step) => step.startsWith('restore'))).toEqual([
      'restore:3->1000',
      'restore:2->1001',
      'restore:1->1002',
    ]);
  });

  it('selects the reopened copy of the tab the user was on, though Firefox closed it last', async () => {
    // Tab 3 was selected and has a prompt, so Firefox closes 4 and 5 first and 3 once the
    // prompt is answered. Every copy shares the address: only the binding says which is which.
    const tabs = [tab(1, A, { pinned: true }), tab(3, A, { active: true }), tab(4, A), tab(5, A)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs, { prompted: [3] });
    closeDuplicates(ctx, [group(A, [3, 4, 5], [1])]);
    expect(await closedCount(ctx)).toBe(3);
    expect(firefox.order.filter((step) => step.startsWith('closed'))).toEqual([
      'closed:4',
      'closed:5',
      'closed:3',
    ]);
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    // s3 (tab 3) is restored first, as 1000.
    await vi.waitFor(() => expect(firefox.order.at(-1)).toBe('activate:1000'));
    expect(firefox.order).toEqual([
      'restore:3->1000',
      'restore:2->1001',
      'restore:1->1002',
      'activate:1000',
    ]);
  });

  it('leaves the user on their tab when the window shows another space', async () => {
    const tabs = [
      tab(1, A, { pinned: true }),
      tab(2, A, { active: true }),
      tab(3, 'https://c.test/', { workspaceId: 'ws-2' }),
    ];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    closeDuplicates(ctx, [group(A, [2], [1])]);
    expect(await closedCount(ctx)).toBe(1);
    firefox.order.length = 0;
    // The user switched to ws-2, where tab 3 is selected.
    for (const candidate of tabs) candidate.active = candidate.id === 3;
    ctx.workspaces.getActiveId.mockReturnValue('ws-2');

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    await vi.waitFor(() => expect(firefox.order).toContain('activate:3'));
    expect(firefox.order).toEqual(['restore:1->1000', 'activate:3']);
  });

  it('undoes once, and only the operation it names from the window that closed it', async () => {
    const tabs = [tab(1, A), tab(2, A)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    closeDuplicates(ctx, [group(A, [2], [1])]);
    expect(await closedCount(ctx)).toBe(1);
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OTHER_OP }, asHandler(ctx));
    handle(
      { type: 'tabs/undoCloseDuplicates', operationId: OP },
      asHandler({ ...ctx, sourceWindowId: 2 }),
    );
    await settle();
    expect(firefox.order).toEqual([]);

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));
    await vi.waitFor(() => expect(firefox.order).toContain('restore:1->1000'));
    firefox.order.length = 0;
    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));
    await settle();
    expect(firefox.order).toEqual([]);
  });

  it('restores none of an entry another close in the window could have made', async () => {
    let answer!: () => void;
    const holdRemove = new Promise<void>((resolve) => (answer = resolve));
    const tabs = [tab(1, A), tab(2, A), tab(3, A), tab(6, A)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs, { prompted: [3], holdRemove });
    closeDuplicates(ctx, [group(A, [2, 3], [1])]);
    await vi.waitFor(() => expect(firefox.order).toContain('closed:2'));
    // The user closes another copy while the prompt waits.
    firefox.close(6);
    answer();
    expect(await closedCount(ctx)).toBe(2);
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    await vi.waitFor(() =>
      expect(firefox.order.filter((step) => step.startsWith('create'))).toHaveLength(2),
    );
    expect(firefox.order.filter((step) => step.startsWith('restore'))).toEqual([]);
    expect(firefox.closed).toHaveLength(3);
  });

  it('opens nothing for a closed tab the user already reopened', async () => {
    const tabs = [tab(1, A), tab(2, A)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    closeDuplicates(ctx, [group(A, [2], [1])]);
    expect(await closedCount(ctx)).toBe(1);
    // Cmd+Shift+T.
    const reopened = (await browser.sessions.restore('1')).tab!.id!;
    tabs.push(tab(reopened, A));
    firefox.order.length = 0;

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    await vi.waitFor(() =>
      expect(firefox.values.get(reopened)?.['bento.duplicateClose']).toBeUndefined(),
    );
    await settle();
    expect(firefox.order.filter((step) => /^(restore|create)/.test(step))).toEqual([]);
  });

  it('leaves the user on their tab when they switch space while tabs are restored', async () => {
    const tabs = [
      tab(1, A, { pinned: true }),
      tab(2, A, { active: true }),
      tab(3, A),
      tab(9, 'https://c.test/', { workspaceId: 'ws-2' }),
    ];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    closeDuplicates(ctx, [group(A, [2, 3], [1])]);
    expect(await closedCount(ctx)).toBe(2);
    firefox.order.length = 0;
    const restore = vi.mocked(browser.sessions.restore);
    const restoreEntry = restore.getMockImplementation()!;
    restore.mockImplementationOnce(async (sessionId) => {
      const restored = await restoreEntry(sessionId);
      // The user switches to ws-2, where tab 9 is selected.
      ctx.workspaces.getActiveId.mockReturnValue('ws-2');
      for (const candidate of tabs) candidate.active = candidate.id === 9;
      return restored;
    });

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    await vi.waitFor(() => expect(firefox.order).toContain('activate:9'));
    expect(firefox.order).toEqual(['restore:2->1000', 'restore:1->1001', 'activate:9']);
  });

  it('stops when the window closes while tabs are restored', async () => {
    const tabs = [tab(1, A), tab(2, A), tab(3, A), tab(4, A)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs, { maxClosed: 2 });
    closeDuplicates(ctx, [group(A, [2, 3, 4], [1])]);
    expect(await closedCount(ctx)).toBe(3);
    firefox.order.length = 0;
    const restore = vi.mocked(browser.sessions.restore);
    const restoreEntry = restore.getMockImplementation()!;
    restore.mockImplementationOnce(async (sessionId) => {
      const restored = await restoreEntry(sessionId);
      forgetDuplicateCloses(1);
      return restored;
    });

    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));

    await vi.waitFor(() => expect(firefox.order).toContain('restore:3->1000'));
    await settle();
    await settle();
    expect(firefox.order).toEqual(['restore:3->1000']);
  });

  it('forgets the record when its window is removed', async () => {
    const tabs = [tab(1, A), tab(2, A)];
    const ctx = createContext(tabs);
    const firefox = createFirefox(tabs);
    closeDuplicates(ctx, [group(A, [2], [1])]);
    expect(await closedCount(ctx)).toBe(1);
    firefox.order.length = 0;

    forgetDuplicateCloses(1);
    handle({ type: 'tabs/undoCloseDuplicates', operationId: OP }, asHandler(ctx));
    await settle();

    expect(firefox.order).toEqual([]);
  });
});

describe('going to a copy in another space', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const spaces = () => [tab(1, A, { active: true }), tab(7, A, { workspaceId: 'ws-2', index: 7 })];

  it('switches to the copy when it still has the address', async () => {
    const tabs = spaces();
    const ctx = createContext(tabs);
    const { order } = createFirefox(tabs);

    handle({ type: 'tab/goToCopy', sourceId: 1, copyId: 7 }, asHandler(ctx));

    await vi.waitFor(() => expect(order).toContain('activate:7'));
    expect(ctx.workspaces.activate).toHaveBeenCalledWith('ws-2', 1);
  });

  it('goes nowhere when the copy navigated, is private, or the request is private', async () => {
    const navigated = [tab(1, A), tab(7, B, { workspaceId: 'ws-2' })];
    const navigatedCtx = createContext(navigated);
    const { order } = createFirefox(navigated);
    handle({ type: 'tab/goToCopy', sourceId: 1, copyId: 7 }, asHandler(navigatedCtx));

    const privateCtx = createContext(spaces(), { privateIds: [7] });
    handle({ type: 'tab/goToCopy', sourceId: 1, copyId: 7 }, asHandler(privateCtx));

    const fromPrivate = { ...createContext(spaces()), sourceWindowPrivate: true };
    handle({ type: 'tab/goToCopy', sourceId: 1, copyId: 7 }, asHandler(fromPrivate));

    const fromOtherWindow = createContext(spaces(), { sourceWindowId: 2 });
    handle({ type: 'tab/goToCopy', sourceId: 1, copyId: 7 }, asHandler(fromOtherWindow));
    await settle();

    expect(order).toEqual([]);
    for (const ctx of [navigatedCtx, privateCtx, fromPrivate, fromOtherWindow]) {
      expect(ctx.workspaces.activate).not.toHaveBeenCalled();
    }
  });

  it('raises the window that shows the copy and selects it there', async () => {
    const tabs = [tab(1, A, { active: true }), tab(7, A, { workspaceId: 'ws-2', windowId: 2 })];
    const ctx = createContext(tabs);
    ctx.workspaces.activate.mockReturnValue('conflict');
    ctx.workspaces.findOwningWindow.mockReturnValue(2 as never);
    const { order } = createFirefox(tabs);

    handle({ type: 'tab/goToCopy', sourceId: 1, copyId: 7 }, asHandler(ctx));

    await vi.waitFor(() => expect(order).toEqual(['focus:2', 'activate:7']));
  });

  it('goes nowhere when the sending window is not known', async () => {
    const tabs = spaces();
    const ctx = createContext(tabs, { sourceWindowId: null });
    const { order } = createFirefox(tabs);

    handle({ type: 'tab/goToCopy', sourceId: 1, copyId: 7 }, asHandler(ctx));
    await settle();

    expect(order).toEqual([]);
    expect(ctx.workspaces.activate).not.toHaveBeenCalled();
  });

  it('selects nothing when the copy navigated while its window was raised', async () => {
    const tabs = [tab(1, A, { active: true }), tab(7, A, { workspaceId: 'ws-2', windowId: 2 })];
    const ctx = createContext(tabs);
    ctx.workspaces.activate.mockReturnValue('conflict');
    ctx.workspaces.findOwningWindow.mockReturnValue(2 as never);
    const { order } = createFirefox(tabs, {
      onFocus: () => {
        tabs[1]!.url = B;
      },
    });

    handle({ type: 'tab/goToCopy', sourceId: 1, copyId: 7 }, asHandler(ctx));

    await vi.waitFor(() => expect(order).toContain('focus:2'));
    await settle();
    expect(order).toEqual(['focus:2']);
  });
});
