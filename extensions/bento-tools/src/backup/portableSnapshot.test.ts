import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_ID_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PANELS_PER_WORKSPACE,
  MAX_PINNED_PANELS_PER_WORKSPACE,
  MAX_SAVED_PANELS,
  MAX_STRIP_SCROLL_PX,
  MAX_TABS_PER_WORKSPACE,
  MAX_TABS_TOTAL,
  MAX_TITLE_LENGTH,
  MAX_WIDTH_PX,
  MAX_WORKSPACES,
} from '@shared/export-schema';
import type { BentoExportSchema } from '@shared/protocol';
import { DEFAULT_SETTINGS } from '../settings/SettingsStore';
import { BackupStore, type BackupContext } from './BackupStore';
import { executeImport, type ImportContext } from './ImportExecutor';
import { validateExportSchema } from './ExportSchema';
import { toPortableSnapshot } from './portableSnapshot';

const SHELL_NEW_TAB = 'moz-extension://0b1c2d3e-uuid/dist/panel-newtab.html';
const LOOKALIKE = 'https://a.test/dist/panel-newtab.html';
const LONG_TITLE = 'x'.repeat(MAX_TITLE_LENGTH + 10);

// Panels 11 to 15 are laid out as: empty, look-alike, then a vertical subdivision of a
// view-source panel over an https one, then an add-on page panel.
const layout: BentoExportSchema['workspaces'][number]['panelLayout'] = {
  root: [
    { kind: 'panel', panelKey: 'p-empty' },
    { kind: 'panel', panelKey: 'p-lookalike' },
    {
      kind: 'group',
      axis: 'vertical',
      id: 'v-1',
      ratio: 0.5,
      children: [
        { kind: 'panel', panelKey: 'p-source' },
        { kind: 'panel', panelKey: 'p-page' },
      ],
    },
    { kind: 'panel', panelKey: 'p-addon' },
  ],
};

const liveUrls = new Map<number, string>([
  [1, 'https://kept.test/'],
  [2, 'view-source:https://a.test/'],
  [3, 'moz-extension://ubo/dashboard.html'],
  [4, 'data:image/png;base64,AA'],
  [11, SHELL_NEW_TAB],
  [12, LOOKALIKE],
  [13, 'view-source:https://b.test/'],
  [14, 'https://page.test/'],
  [15, 'moz-extension://ubo/dashboard.html'],
]);

function backupStore(): BackupStore {
  return new BackupStore({
    workspaces: {
      snapshot: () => ({ workspaces: [{ id: 'w', name: 'W', createdAt: 1 }] }),
    },
    tabs: {
      snapshot: () =>
        [1, 2, 3, 4, 11, 12, 13, 14, 15].map((id) => ({
          id,
          workspaceId: 'w',
          title: id === 1 ? LONG_TITLE : `Tab ${id}`,
          customTitle: id === 1 ? LONG_TITLE : undefined,
          pinned: false,
        })),
    },
    panels: {
      getVisiblePanelIds: () => [11, 12, 13, 14, 15],
      getMainWidth: () => undefined,
      getStripScroll: () => undefined,
      buildPanelPersistenceSnapshot: async () => ({
        entries: [
          { panelKey: 'p-empty', tabId: 11, url: SHELL_NEW_TAB, widthPx: 300 },
          { panelKey: 'p-lookalike', tabId: 12, url: LOOKALIKE },
          { panelKey: 'p-source', tabId: 13, url: 'view-source:https://b.test/' },
          { panelKey: 'p-page', tabId: 14, url: 'https://page.test/' },
          { panelKey: 'p-addon', tabId: 15, url: 'moz-extension://ubo/dashboard.html' },
        ],
        layout,
      }),
    },
    pinnedPanels: {
      entriesForWorkspaceDetailed: () => [
        { tabId: 14, order: 900 },
        { tabId: 11, order: 600 },
        { tabId: 15, order: 700 },
        { tabId: 12, order: 513 },
      ],
    },
    settings: { snapshot: () => DEFAULT_SETTINGS },
    savedPanels: {
      list: () => [
        { title: LONG_TITLE, url: 'https://saved.test/' },
        { title: 'Source', url: 'view-source:https://saved.test/' },
      ],
    },
  } as unknown as BackupContext);
}

function stubBrowser(create = vi.fn()) {
  vi.stubGlobal('browser', {
    windows: { get: vi.fn(async () => ({ id: 42, type: 'normal', incognito: false })) },
    tabs: {
      create,
      get: vi.fn(async (tabId: number) => {
        const url = liveUrls.get(tabId);
        if (!url) throw new Error(`Missing tab ${tabId}`);
        return { id: tabId, url, incognito: false };
      }),
    },
  });
}

describe('portable backup snapshots', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('writes only what restore accepts', async () => {
    stubBrowser();
    const snapshot = await backupStore().collectSnapshot();

    expect(validateExportSchema(snapshot)).toBe(snapshot);
    const [workspace] = snapshot.workspaces;
    // Unsupported tabs are dropped, titles are clipped.
    expect(workspace!.tabs).toEqual([
      {
        url: 'https://kept.test/',
        title: LONG_TITLE.slice(0, MAX_TITLE_LENGTH),
        customTitle: LONG_TITLE.slice(0, MAX_TITLE_LENGTH),
        pinned: false,
      },
    ]);
    // The empty panel becomes the marker; the look-alike is a real page and keeps its URL.
    expect(workspace!.panels).toEqual([
      { panelKey: 'p-empty', empty: true, widthPx: 300 },
      { panelKey: 'p-lookalike', url: LOOKALIKE },
      { panelKey: 'p-page', url: 'https://page.test/' },
    ]);
    // The dropped panel's subdivision collapses into the panel left in it.
    expect(workspace!.panelLayout).toEqual({
      root: [
        { kind: 'panel', panelKey: 'p-empty' },
        { kind: 'panel', panelKey: 'p-lookalike' },
        { kind: 'panel', panelKey: 'p-page' },
      ],
    });
    // Pins keep their relative order from 0; the empty panel's pin loses its URL and the
    // add-on page's pin goes with its panel.
    expect(workspace!.pinnedPanels).toEqual([
      { panelKey: 'p-lookalike', url: LOOKALIKE, order: 0 },
      { panelKey: 'p-empty', order: 1 },
      { panelKey: 'p-page', url: 'https://page.test/', order: 2 },
    ]);
    expect(snapshot.savedPanels).toEqual([
      { title: LONG_TITLE.slice(0, MAX_TITLE_LENGTH), url: 'https://saved.test/' },
    ]);
  });

  it('restores an empty panel as an empty panel and a look-alike URL as a page', async () => {
    stubBrowser();
    const snapshot = await backupStore().collectSnapshot();

    let nextTabId = 100;
    const create = vi.fn(async (options: { url?: string }) => ({ id: nextTabId++, ...options }));
    stubBrowser(create);
    const restorePersistedLayout = vi.fn();
    const addPin = vi.fn();
    await executeImport(
      snapshot,
      { importSettings: false, importSavedPanels: false, replaceExisting: false },
      {
        workspaces: {
          snapshot: () => ({ workspaces: [] }),
          create: vi.fn(() => ({ id: 'restored', name: 'W', createdAt: 2 })),
          activate: vi.fn(() => 'activated'),
        },
        tabs: { assignWorkspaceEagerly: vi.fn(async () => true) },
        panels: {
          setWidth: vi.fn(),
          setMainWidth: vi.fn(),
          setStripScroll: vi.fn(),
          restorePersistedLayout,
        },
        pinnedPanels: { add: addPin },
        settings: { update: vi.fn(), snapshot: () => DEFAULT_SETTINGS },
        savedPanels: { save: vi.fn() },
        targetWindowId: 42,
      } as unknown as ImportContext,
    );

    // The ordinary tab comes first; the panels follow it.
    const panelCreates = create.mock.calls.slice(1, 4).map(([options]) => options);
    expect(panelCreates).toEqual([
      { active: false, windowId: 42 },
      { url: LOOKALIKE, active: false, windowId: 42 },
      { url: 'https://page.test/', active: false, windowId: 42 },
    ]);
    const [, , tabIdByKey] = restorePersistedLayout.mock.calls[0]!;
    expect(Array.from((tabIdByKey as Map<string, number>).entries())).toEqual([
      ['p-empty', 101],
      ['p-lookalike', 102],
      ['p-page', 103],
    ]);
    expect(addPin.mock.calls.map(([, tabId]) => tabId)).toEqual([102, 101, 103]);
  });

  it('makes an older stored snapshot restorable and leaves a portable one unchanged', () => {
    const stored: BentoExportSchema = {
      schemaVersion: 2,
      bentoVersion: '0.0.0',
      exportedAt: 1,
      workspaces: [
        {
          id: 'w',
          name: 'W',
          createdAt: 1,
          tabs: [{ url: 'view-source:https://a.test/', title: 'x', pinned: false }],
          panels: [{ panelKey: 'p0', url: SHELL_NEW_TAB }],
          panelLayout: { root: [{ kind: 'panel', panelKey: 'p0' }] },
          pinnedPanels: [{ panelKey: 'p0', url: SHELL_NEW_TAB, order: 600 }],
        },
      ],
      savedPanels: [],
    };
    expect(validateExportSchema(stored)).toBeNull();

    const portable = toPortableSnapshot(stored);
    expect(validateExportSchema(portable)).toBe(portable);
    expect(portable.workspaces[0]).toMatchObject({
      tabs: [],
      panels: [{ panelKey: 'p0', empty: true }],
      pinnedPanels: [{ panelKey: 'p0', order: 0 }],
    });
    expect(toPortableSnapshot(portable)).toEqual(portable);
  });

  it('accepts exactly one of a panel URL and the empty marker', () => {
    const withPanel = (panel: object) => ({
      schemaVersion: 2,
      bentoVersion: '0.0.0',
      exportedAt: 1,
      workspaces: [
        {
          id: 'w',
          name: 'W',
          createdAt: 1,
          tabs: [],
          panels: [panel],
          panelLayout: { root: [{ kind: 'panel', panelKey: 'p0' }] },
          pinnedPanels: [],
        },
      ],
      savedPanels: [],
    });
    expect(validateExportSchema(withPanel({ panelKey: 'p0', empty: true }))).not.toBeNull();
    expect(
      validateExportSchema(withPanel({ panelKey: 'p0', url: 'https://a.test/' })),
    ).not.toBeNull();
    expect(
      validateExportSchema(withPanel({ panelKey: 'p0', empty: true, url: 'https://a.test/' })),
    ).toBeNull();
    expect(
      validateExportSchema(withPanel({ panelKey: 'p0', empty: false, url: 'https://a.test/' })),
    ).toBeNull();
    expect(validateExportSchema(withPanel({ panelKey: 'p0' }))).toBeNull();
  });

  it('gives a chooser whose owner was dropped to the panel left in its top', () => {
    // Panel A was subdivided, then split: A and B side by side over A's unfilled chooser.
    const snapshot = snapshotOf([
      workspaceOf({
        panels: [
          { panelKey: 'a', url: 'view-source:https://a.test/' },
          { panelKey: 'b', url: 'https://b.test/' },
        ],
        panelLayout: {
          root: [
            {
              kind: 'group',
              axis: 'vertical',
              id: 'v',
              ratio: 0.5,
              children: [
                {
                  kind: 'group',
                  axis: 'horizontal',
                  id: 'h',
                  ratio: 0.5,
                  children: [
                    { kind: 'panel', panelKey: 'a' },
                    { kind: 'panel', panelKey: 'b' },
                  ],
                },
                { kind: 'chooser', id: 'c', ownerPanelKey: 'a' },
              ],
            },
          ],
        },
      }),
    ]);

    const portable = toPortableSnapshot(snapshot);
    expect(validateExportSchema(portable)).toBe(portable);
    expect(portable.workspaces[0]!.panelLayout).toEqual({
      root: [
        {
          kind: 'group',
          axis: 'vertical',
          id: 'v',
          ratio: 0.5,
          children: [
            { kind: 'panel', panelKey: 'b' },
            { kind: 'chooser', id: 'c', ownerPanelKey: 'b' },
          ],
        },
      ],
    });
    expect(toPortableSnapshot(portable)).toEqual(portable);
  });

  it('cuts every count to its limit, keeping the first entries, and clamps every value', () => {
    const range = (count: number) => Array.from({ length: count }, (_, i) => i);
    const tabs = (count: number) =>
      range(count).map((i) => ({ url: `https://t.test/${i}`, title: '', pinned: false }));
    const panelCount = MAX_PANELS_PER_WORKSPACE + 1;
    const first = workspaceOf({
      id: 'i'.repeat(MAX_ID_LENGTH + 1),
      name: 'n'.repeat(MAX_NAME_LENGTH + 1),
      themeId: 't'.repeat(MAX_ID_LENGTH + 1),
      icon: '\u{1F600}'.repeat(MAX_ID_LENGTH),
      createdAt: -1,
      mainWidthPx: 0.5,
      stripScrollLeft: MAX_STRIP_SCROLL_PX + 1,
      tabs: tabs(MAX_TABS_PER_WORKSPACE + 1),
      panels: range(panelCount).map((i) => ({
        panelKey: `p${i}`,
        url: `https://p.test/${i}`,
        widthPx: [0.5, MAX_WIDTH_PX + 1, Infinity][i % 3],
      })),
      panelLayout: { root: range(panelCount).map((i) => ({ kind: 'panel', panelKey: `p${i}` })) },
      pinnedPanels: range(MAX_PINNED_PANELS_PER_WORKSPACE + 1).map((i) => ({
        url: `https://pin.test/${i}`,
        order: i,
      })),
    });
    const snapshot: BentoExportSchema = {
      ...snapshotOf([
        first,
        ...range(MAX_WORKSPACES).map((i) =>
          workspaceOf({ id: `w${i}`, tabs: tabs(i < 4 ? MAX_TABS_PER_WORKSPACE : 1) }),
        ),
      ]),
      settings: {
        panelShadowsEnabled: false,
        tabSleepAfterMinutes: 99_999,
        removedSetting: true,
      } as BentoExportSchema['settings'],
      savedPanels: range(MAX_SAVED_PANELS + 1).map((i) => ({
        title: '',
        url: `https://saved.test/${i}`,
      })),
    };
    expect(validateExportSchema(snapshot)).toBeNull();

    const portable = toPortableSnapshot(snapshot);
    expect(validateExportSchema(portable)).toBe(portable);
    const { workspaces } = portable;
    expect(workspaces).toHaveLength(MAX_WORKSPACES);
    expect(workspaces.map((ws) => ws.tabs.length).slice(0, 6)).toEqual([
      MAX_TABS_PER_WORKSPACE,
      MAX_TABS_PER_WORKSPACE,
      MAX_TABS_PER_WORKSPACE,
      MAX_TABS_PER_WORKSPACE,
      MAX_TABS_TOTAL - 4 * MAX_TABS_PER_WORKSPACE,
      0,
    ]);
    const [ws] = workspaces;
    expect(ws).toMatchObject({
      id: 'i'.repeat(MAX_ID_LENGTH),
      name: 'n'.repeat(MAX_NAME_LENGTH),
      createdAt: 0,
      mainWidthPx: 1,
      stripScrollLeft: MAX_STRIP_SCROLL_PX,
    });
    expect(ws!.themeId).toBeUndefined();
    expect(ws!.icon).toBeUndefined();
    expect(ws!.tabs.at(-1)!.url).toBe(`https://t.test/${MAX_TABS_PER_WORKSPACE - 1}`);
    expect(ws!.panels).toHaveLength(MAX_PANELS_PER_WORKSPACE);
    expect(ws!.panels.slice(0, 3)).toEqual([
      { panelKey: 'p0', url: 'https://p.test/0', widthPx: 1 },
      { panelKey: 'p1', url: 'https://p.test/1', widthPx: MAX_WIDTH_PX },
      { panelKey: 'p2', url: 'https://p.test/2' },
    ]);
    expect(ws!.panelLayout.root).toHaveLength(MAX_PANELS_PER_WORKSPACE);
    expect(ws!.panelLayout.root.at(-1)).toEqual({
      kind: 'panel',
      panelKey: `p${MAX_PANELS_PER_WORKSPACE - 1}`,
    });
    expect(ws!.pinnedPanels).toHaveLength(MAX_PINNED_PANELS_PER_WORKSPACE);
    expect(portable.settings).toEqual({ panelShadowsEnabled: false });
    expect(portable.savedPanels).toHaveLength(MAX_SAVED_PANELS);
    expect(portable.savedPanels.at(-1)!.url).toBe(`https://saved.test/${MAX_SAVED_PANELS - 1}`);
  });
});

function workspaceOf(
  fields: Partial<BentoExportSchema['workspaces'][number]>,
): BentoExportSchema['workspaces'][number] {
  return {
    id: 'w',
    name: 'W',
    createdAt: 1,
    tabs: [],
    panels: [],
    panelLayout: { root: [] },
    pinnedPanels: [],
    ...fields,
  };
}

function snapshotOf(workspaces: BentoExportSchema['workspaces']): BentoExportSchema {
  return { schemaVersion: 2, bentoVersion: '0.0.0', exportedAt: 1, workspaces, savedPanels: [] };
}
