// The `bookmarks/` actions as the protocol handler routes them: which windows may send them,
// which tabs a save may name, and how opening a folder's bookmarks as panels keeps its order.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Action, Event } from '@shared/protocol';
import { handle, type HandlerContext } from '../messaging/protocol-handler';
import { PlacesBookmarksStore } from './PlacesBookmarksStore';
import { PLACES_ROOTS } from './PlacesMirror';
import { ALPHA, DESIGN, GAMMA, installFakePlaces, node, sampleTree } from './placesTestKit';

const REGULAR_WINDOW = 1;
const PRIVATE_WINDOW = 9;
const PRIVATE_TAB = 900;

async function setup(sourceWindowId: number, nodes = sampleTree(), bookmarksEnabled = true) {
  const fake = installFakePlaces({ nodes, tags: [] });
  const bookmarks = new PlacesBookmarksStore({ savedPanelsFolderGuid: () => null });
  // background.ts starts the store only while the manager is on.
  if (bookmarksEnabled) await bookmarks.init();

  // Panels as PanelStore keeps them: insertAt puts a tab at an index among the root nodes.
  const roots: number[] = [];
  const created = { next: 100, active: [] as boolean[] };
  const browserStub = (globalThis as unknown as { browser: Record<string, unknown> }).browser;
  browserStub.tabs = {
    ...(browserStub.tabs as object),
    create: vi.fn(async (props: { url?: string; active: boolean }) => {
      // The first tab takes longer to open than the rest, which would reorder concurrent opens.
      if (props.url?.includes('alpha')) await new Promise((resolve) => setTimeout(resolve, 20));
      created.active.push(props.active);
      return { id: created.next++ };
    }),
    update: vi.fn(async () => ({})),
  };
  const sendAudience = vi.fn<(audience: unknown, event: Event) => void>();
  const ctx = {
    bookmarks,
    tabs: {
      isPrivate: vi.fn((id: number) => id === PRIVATE_TAB),
      privateWindowOfTab: vi.fn((id: number) => (id === PRIVATE_TAB ? PRIVATE_WINDOW : undefined)),
      assignWorkspaceEagerly: vi.fn(),
    },
    workspaces: { getActiveId: vi.fn(() => 'ws-1') },
    panels: {
      getRootNodeIds: vi.fn(() => roots.map(String)),
      insertAt: vi.fn((_ws: string, tabId: number, position: number) => {
        roots.splice(position, 0, tabId);
        return true;
      }),
      setWidth: vi.fn(),
    },
    settings: { snapshot: vi.fn(() => ({ defaultPanelWidthPx: 0, bookmarksEnabled })) },
    syncPanelMarkers: vi.fn(),
    emitPanelsSync: vi.fn(),
    send: vi.fn(),
    sendAudience,
    sourceWindowId,
    sourceWindowPrivate: sourceWindowId === PRIVATE_WINDOW,
  } as unknown as HandlerContext;
  return { ...fake, bookmarks, ctx, sendAudience, roots, created };
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('private windows', () => {
  const sent: Action[] = [
    { type: 'bookmarks/requestSnapshot' },
    { type: 'bookmarks/remove', guids: [ALPHA] },
    { type: 'bookmarks/open', guid: GAMMA, where: 'tab' },
    { type: 'bookmarks/openAll', guids: [GAMMA], where: 'tab' },
    { type: 'bookmarks/undo' },
    { type: 'bookmarks/saveTabs', parentGuid: DESIGN, index: null, tabIds: [PRIVATE_TAB] },
    { type: 'bookmarks/favicons/request', urls: ['https://alpha.test/'] },
  ];

  it.each(sent)('refuse $type: nothing is read, written or sent', async (action) => {
    const { ctx, bookmarks, sendAudience, bentoPlaces } = await setup(PRIVATE_WINDOW);
    const spies = [
      vi.spyOn(bookmarks, 'requestSnapshot'),
      vi.spyOn(bookmarks, 'remove'),
      vi.spyOn(bookmarks, 'open'),
      vi.spyOn(bookmarks, 'openAll'),
      vi.spyOn(bookmarks, 'undo'),
      vi.spyOn(bookmarks, 'saveTabs'),
      vi.spyOn(bookmarks, 'requestFavicons'),
    ];
    bentoPlaces.remove.mockClear();

    handle(action as never, ctx);
    await new Promise((resolve) => setTimeout(resolve, 5));

    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    expect(bentoPlaces.remove).not.toHaveBeenCalled();
    expect(sendAudience).not.toHaveBeenCalled();
  });

  it('a regular window cannot save a private window tab', async () => {
    const { ctx, bookmarks } = await setup(REGULAR_WINDOW);
    const saveTabs = vi.spyOn(bookmarks, 'saveTabs');

    handle(
      { type: 'bookmarks/saveTabs', parentGuid: DESIGN, index: null, tabIds: [5, PRIVATE_TAB] },
      ctx,
    );
    handle({ type: 'bookmarks/saveTabs', parentGuid: DESIGN, index: null, tabIds: [5] }, ctx);

    expect(saveTabs).toHaveBeenCalledTimes(1);
    expect(saveTabs).toHaveBeenCalledWith(expect.objectContaining({ tabIds: [5] }));
  });
});

describe('a regular window', () => {
  it('gets the snapshot as the reply to requestSnapshot, in its own audience', async () => {
    const { ctx, sendAudience } = await setup(REGULAR_WINDOW);

    handle({ type: 'bookmarks/requestSnapshot' }, ctx);
    await vi.waitFor(() => expect(sendAudience).toHaveBeenCalledTimes(1));

    const [audience, event] = sendAudience.mock.calls[0]!;
    expect(audience).toBe('regular');
    expect(event).toMatchObject({
      type: 'bookmarks/snapshot',
      snapshot: { status: 'ready', nodes: expect.any(Array) },
    });
  });

  it('opens a background tab without selecting it', async () => {
    const { ctx } = await setup(REGULAR_WINDOW);

    handle({ type: 'bookmarks/open', guid: GAMMA, where: 'tab', background: true }, ctx);

    await vi.waitFor(() => expect(browser.tabs.create).toHaveBeenCalled());
    await Promise.resolve();
    expect(browser.tabs.update).not.toHaveBeenCalledWith(expect.anything(), { active: true });
  });

  it('opens a bookmark as a new tab through tab/openUrl', async () => {
    const { ctx } = await setup(REGULAR_WINDOW);

    handle({ type: 'bookmarks/open', guid: GAMMA, where: 'tab' }, ctx);

    await vi.waitFor(() =>
      expect(browser.tabs.create).toHaveBeenCalledWith({
        url: 'https://gamma.test/',
        active: false,
        windowId: REGULAR_WINDOW,
      }),
    );
  });

  it('opens a folder as panels in bookmark order, even when an earlier tab is slower to open', async () => {
    const kids = [
      node('open00000001', PLACES_ROOTS.menu, 0, { url: 'https://alpha.one.test/' }),
      node('open00000002', PLACES_ROOTS.menu, 1, { url: 'https://two.test/' }),
      node('open00000003', PLACES_ROOTS.menu, 2, { url: 'https://three.test/' }),
    ];
    const { ctx, roots, created } = await setup(REGULAR_WINDOW, [...sampleTree(), ...kids]);

    handle({ type: 'bookmarks/openAll', parentGuid: PLACES_ROOTS.menu, where: 'panel' }, ctx);
    await vi.waitFor(() => expect(roots).toHaveLength(3));

    // Tab ids are handed out in the order the opens were issued.
    expect(roots).toEqual([100, 101, 102]);
    expect(created.next).toBe(103);
  });

  it('opens listed bookmarks as panels in the listed order, even when the first is slower to open', async () => {
    const kids = [
      node('open00000001', PLACES_ROOTS.menu, 0, { url: 'https://alpha.one.test/' }),
      node('open00000002', PLACES_ROOTS.menu, 1, { url: 'https://two.test/' }),
      node('open00000003', PLACES_ROOTS.menu, 2, { url: 'https://three.test/' }),
    ];
    const { ctx, roots, created } = await setup(REGULAR_WINDOW, [...sampleTree(), ...kids]);

    handle(
      {
        type: 'bookmarks/openAll',
        guids: ['open00000003', 'open00000001', DESIGN, 'open00000002'],
        where: 'panel',
      },
      ctx,
    );
    await vi.waitFor(() => expect(roots).toHaveLength(3));

    expect(vi.mocked(browser.tabs.create).mock.calls.map(([props]) => props.url)).toEqual([
      'https://three.test/',
      'https://alpha.one.test/',
      'https://two.test/',
    ]);
    expect(roots).toEqual([100, 101, 102]);
    expect(created.next).toBe(103);
  });

  it('opens a folder as tabs with only the first one active', async () => {
    const { ctx, created } = await setup(REGULAR_WINDOW);

    handle({ type: 'bookmarks/openAll', parentGuid: DESIGN, where: 'tab' }, ctx);
    await vi.waitFor(() => expect(created.next).toBe(102));

    expect(browser.tabs.update).toHaveBeenCalledTimes(1);
  });

  it('opens bookmarks in one new window, private or not', async () => {
    const { ctx } = await setup(REGULAR_WINDOW);

    handle({ type: 'bookmarks/openAll', parentGuid: DESIGN, where: 'window' }, ctx);
    handle({ type: 'bookmarks/open', guid: GAMMA, where: 'privateWindow' }, ctx);

    await vi.waitFor(() => expect(browser.windows.create).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(browser.windows.create).mock.calls;
    expect(calls).toContainEqual([
      { url: ['https://alpha.test/', 'https://beta.test/'], incognito: false },
    ]);
    expect(calls).toContainEqual([{ url: ['https://gamma.test/'], incognito: true }]);
  });

  it('answers prepareOpen to the window that asked', async () => {
    const { ctx, sendAudience } = await setup(REGULAR_WINDOW);

    handle({ type: 'bookmarks/prepareOpen', requestId: 'request00001', parentGuid: DESIGN }, ctx);

    await vi.waitFor(() => expect(sendAudience).toHaveBeenCalledTimes(1));
    expect(sendAudience.mock.calls[0]).toEqual([
      'regular',
      {
        type: 'bookmarks/openPrepared',
        prepared: { requestId: 'request00001', count: 2, capped: false, warnAt: 15 },
      },
    ]);
  });

  it('answers file actions to the window that asked', async () => {
    const { ctx, sendAudience, bentoPlaces } = await setup(REGULAR_WINDOW);

    handle({ type: 'bookmarks/exportHtml', requestId: 'request00002' }, ctx);

    await vi.waitFor(() => expect(sendAudience).toHaveBeenCalledTimes(1));
    // The dialog belongs to that window, never the front one.
    expect(bentoPlaces.exportHtml).toHaveBeenCalledWith(REGULAR_WINDOW);
    expect(sendAudience.mock.calls[0]).toEqual([
      'regular',
      {
        type: 'bookmarks/fileResult',
        result: { requestId: 'request00002', operation: 'exportHtml', outcome: 'done' },
      },
    ]);
  });

  it('refuses every action while the manager is off, without touching Places', async () => {
    const { ctx, sendAudience, bentoPlaces } = await setup(REGULAR_WINDOW, sampleTree(), false);

    const unanswered: Action[] = [
      { type: 'bookmarks/requestSnapshot' },
      { type: 'bookmarks/clipboard/refresh' },
      { type: 'bookmarks/favicons/request', urls: ['https://alpha.test/'] },
    ];
    const noticed: Action[] = [
      {
        type: 'bookmarks/create',
        parentGuid: DESIGN,
        nodeType: 'bookmark',
        url: 'https://x.test/',
      },
      { type: 'bookmarks/update', guid: GAMMA, title: 'G' },
      { type: 'bookmarks/remove', guids: [GAMMA] },
      { type: 'bookmarks/setDefaultFolder', guid: DESIGN },
      { type: 'bookmarks/open', guid: GAMMA, where: 'tab' },
      { type: 'bookmarks/prepareOpen', requestId: 'request00005', parentGuid: DESIGN },
      { type: 'bookmarks/copy', guids: [GAMMA] },
      { type: 'bookmarks/paste', parentGuid: DESIGN, index: null },
      { type: 'bookmarks/undo' },
      { type: 'bookmarks/setViewMode', mode: 'list' },
      { type: 'bookmarks/importFromBrowser' },
    ];
    for (const action of [...unanswered, ...noticed]) handle(action as never, ctx);
    handle(
      {
        type: 'bookmarks/restoreBackup',
        requestId: 'request00003',
        confirmed: true,
        file: 'file-1',
      },
      ctx,
    );
    handle({ type: 'bookmarks/exportHtml', requestId: 'request00006' }, ctx);
    await new Promise((resolve) => setTimeout(resolve, 5));

    for (const method of Object.values(bentoPlaces)) {
      if (vi.isMockFunction(method)) expect(method).not.toHaveBeenCalled();
    }
    expect(browser.storage.local.set).not.toHaveBeenCalled();
    const failedFile = (requestId: string, operation: string) => [
      'regular',
      { type: 'bookmarks/fileResult', result: { requestId, operation, outcome: 'failed' } },
    ];
    expect(sendAudience.mock.calls).toEqual([
      ...noticed.map(({ type }) => [
        'regular',
        {
          type: 'bookmarks/notice',
          notice: { action: type, failed: true, message: 'the Bookmarks manager is off' },
        },
      ]),
      failedFile('request00003', 'restoreBackup'),
      failedFile('request00006', 'exportHtml'),
    ]);
  });

  it('tells the window that sent an action why it failed, or what it did not do', async () => {
    const { ctx, sendAudience, bentoPlaces } = await setup(REGULAR_WINDOW);
    bentoPlaces.create.mockRejectedValueOnce(
      new Error('bentoPlaces: the address is not a valid URL'),
    );
    bentoPlaces.setKeyword.mockResolvedValueOnce('書');
    handle(
      {
        type: 'bookmarks/create',
        requestId: 'request00004',
        parentGuid: DESIGN,
        nodeType: 'bookmark',
        url: 'nope:',
      },
      ctx,
    );
    handle({ type: 'bookmarks/setKeyword', url: 'https://gamma.test/', keyword: 'g2' }, ctx);
    await vi.waitFor(() => expect(sendAudience).toHaveBeenCalledTimes(2));
    expect(sendAudience.mock.calls.map(([, event]) => event)).toEqual([
      {
        type: 'bookmarks/notice',
        notice: {
          action: 'bookmarks/create',
          failed: true,
          message: 'the address is not a valid URL',
        },
      },
      {
        type: 'bookmarks/notice',
        notice: {
          action: 'bookmarks/setKeyword',
          failed: false,
          message: 'Undo will not bring back the keyword “書”',
        },
      },
    ]);
  });
});
