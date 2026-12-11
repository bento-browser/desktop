import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import apiSource from '../../experiments/bento-external-sessions/api.js?raw';
import { fakeXPCOMUtils, loadExperiment, takeMissingGlobals } from '../experimentSandbox';

// Runs the experiment's real api.js against stand-ins for the Firefox objects it touches, to check
// how applyImportedFavicons picks an icon from a source browser's store and sets it on a tab.

const HOME = '/home';
const SUPPORT = `${HOME}/Library/Application Support`;
const CHROME_PROFILE = `${SUPPORT}/Google/Chrome/Default`;
const FIREFOX_PROFILE = `${SUPPORT}/Firefox/Profiles/abc.default`;
const TEMP = '/tmp';

const png = (marker: number) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, marker];
const bytesOf = (text: string) => [...new TextEncoder().encode(text)];
const base64 = (bytes: number[]) => btoa(String.fromCharCode(...bytes));
const pngUrl = (marker: number) => `data:image/png;base64,${base64(png(marker))}`;

type Row = Record<string, unknown>;
type FakeEntry = {
  type: 'directory' | 'regular';
  size?: number;
  json?: unknown;
  lastModified?: number;
};

interface FakeTab {
  linkedPanel: string;
  isConnected: boolean;
  documentGlobal: { gBrowser: { setIcon: ReturnType<typeof vi.fn> } };
  linkedBrowser: { permanentKey: object };
}

function setup() {
  const files = new Map<string, FakeEntry>();
  const dir = (path: string) => files.set(path, { type: 'directory' });
  const file = (path: string, entry: Omit<FakeEntry, 'type'> = {}) =>
    files.set(path, { type: 'regular', size: 1, ...entry });
  const parentOf = (path: string) => path.slice(0, path.lastIndexOf('/'));

  const copies: [string, string][] = [];
  const removed: string[] = [];
  const IOUtils = {
    stat: async (path: string) => {
      const entry = files.get(path);
      if (!entry) throw new Error('not found');
      return { type: entry.type, size: entry.size, lastModified: entry.lastModified ?? 1 };
    },
    getChildren: async (path: string) => [...files.keys()].filter((p) => parentOf(p) === path),
    read: async () => new Uint8Array([1, 2, 3]),
    readJSON: async (path: string) => {
      const json = files.get(path)?.json;
      if (json === undefined) throw new Error('not json');
      return json;
    },
    copy: async (from: string, to: string) => {
      if (!files.has(from)) throw new Error('not found');
      copies.push([from, to]);
    },
    createUniqueDirectory: async (parent: string, prefix: string) => `${parent}/${prefix}-1`,
    remove: async (path: string) => void removed.push(path),
  };

  const rows = { chrome: [] as Row[], firefoxPages: [] as Row[], firefoxIcons: [] as Row[] };
  /** Names sqlite_master lists as tables; a source whose table is missing here is a view. */
  const tables = new Set([
    'icon_mapping',
    'favicon_bitmaps',
    'moz_pages_w_icons',
    'moz_icons_to_pages',
    'moz_icons',
  ]);
  const opened: { path: string }[] = [];
  const db = {
    close: vi.fn(async () => undefined),
    interrupt: vi.fn(),
    /** Set to make the icon queries hang until interrupted. */
    hang: false,
    execute: async (sql: string, params: (string | number)[], onRow?: (row: unknown) => void) => {
      if (sql.includes('sqlite_master')) {
        return params.filter((name) => tables.has(name as string)).map((name) => ({ name }));
      }
      if (db.hang) {
        return new Promise((_, reject) => {
          db.interrupt.mockImplementation(() => reject(new Error('interrupted')));
        });
      }
      // `length(data) BETWEEN 1 AND ?` with the cap as the last parameter.
      const cap = params.at(-1) as number;
      const [table, key] = sql.includes('icon_mapping')
        ? [rows.chrome, 'page_url']
        : sql.includes('moz_pages_w_icons')
          ? [rows.firefoxPages, 'page_url']
          : [rows.firefoxIcons, 'icon_url'];
      for (const row of table) {
        const size = (row.data as number[]).length;
        if (!params.includes(row[key] as string) || size < 1 || size > cap) continue;
        onRow!({ getResultByName: (name: string) => row[name] });
      }
      return true;
    },
  };
  const Sqlite = {
    openConnection: vi.fn(async (options: { path: string }) => {
      opened.push(options);
      return db;
    }),
  };
  const TabStateCache = { update: vi.fn() };

  const scope: Record<string, unknown> = {};
  const globals = {
    globalThis: scope,
    ChromeUtils: {
      importESModule: (url: string) => {
        if (url === 'resource://gre/modules/AppConstants.sys.mjs') {
          return { AppConstants: { platform: 'macosx' } };
        }
        if (url === 'resource://gre/modules/ExtensionUtils.sys.mjs') {
          return { ExtensionError: class extends Error {} };
        }
        if (url === 'resource://gre/modules/NetUtil.sys.mjs') return { NetUtil: {} };
        if (url === 'resource://gre/modules/Sqlite.sys.mjs') return { Sqlite };
        if (url === 'resource://gre/modules/Timer.sys.mjs') {
          return {
            setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
            clearTimeout: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
          };
        }
        if (url === 'moz-src:///browser/components/sessionstore/TabStateCache.sys.mjs') {
          return { TabStateCache };
        }
        throw new Error(`unexpected module: ${url}`);
      },
    },
    Ci: { nsIFile: {} },
    Cr: { NS_ERROR_FILE_ACCESS_DENIED: 1, NS_ERROR_FILE_NOT_FOUND: 2 },
    Components: { Constructor: () => function FakeComponent() {} },
    ExtensionAPI: class {},
    XPCOMUtils: fakeXPCOMUtils,
    IOUtils,
    PathUtils: { join: (...parts: string[]) => parts.join('/'), tempDir: TEMP },
    Services: {
      env: { get: (name: string) => (name === 'HOME' ? HOME : '') },
      io: {
        newURI: (spec: string) => {
          const url = new URL(spec);
          return { scheme: url.protocol.slice(0, -1), hostPort: url.host };
        },
      },
    },
  };
  loadExperiment(apiSource, globals);

  const nativeTabs = new Map<number, FakeTab>();
  const Api = scope.bentoExternalSessions as new () => {
    getAPI(context: unknown): {
      bentoExternalSessions: {
        listCandidates(): Promise<{ sourceId: string; kind: string }[]>;
        readSnapshot(sourceId: string, options?: { forPreview?: boolean }): Promise<unknown>;
        applyImportedFavicons(
          sourceId: string,
          tabs: { tabId: number; url: string }[],
        ): Promise<number>;
      };
    };
  };
  const { bentoExternalSessions: api } = new Api().getAPI({
    extension: {
      tabManager: {
        get: (tabId: number) => {
          const nativeTab = nativeTabs.get(tabId);
          if (!nativeTab) throw new Error(`Invalid tab ID: ${tabId}`);
          return { nativeTab };
        },
      },
    },
  });

  const setIcon = vi.fn();
  /** A tab created discarded: no linkedPanel until its browser is inserted. */
  const addTab = (id: number, linkedPanel = '') => {
    const nativeTab: FakeTab = {
      linkedPanel,
      isConnected: true,
      documentGlobal: { gBrowser: { setIcon } },
      linkedBrowser: { permanentKey: { id } },
    };
    nativeTabs.set(id, nativeTab);
    return nativeTab;
  };
  const sourceId = async (kind: string) => {
    const candidate = (await api.listCandidates()).find((c) => c.kind === kind);
    if (!candidate) throw new Error(`no ${kind} candidate`);
    return candidate.sourceId;
  };

  return {
    api,
    files,
    dir,
    file,
    rows,
    copies,
    removed,
    opened,
    db,
    tables,
    Sqlite,
    TabStateCache,
    setIcon,
    addTab,
    sourceId,
  };
}

describe('bentoExternalSessions.applyImportedFavicons', () => {
  let env: ReturnType<typeof setup>;
  beforeEach(() => {
    env = setup();
    env.dir(TEMP);
  });
  afterEach(() => {
    vi.useRealTimers();
    // A web global the real sandbox lacks fails there, even where the experiment catches it.
    expect(takeMissingGlobals()).toEqual([]);
  });

  function firefoxProfile(sessionTabs: unknown[]) {
    env.dir(`${SUPPORT}/Firefox`);
    env.dir(`${SUPPORT}/Firefox/Profiles`);
    env.dir(FIREFOX_PROFILE);
    env.file(`${FIREFOX_PROFILE}/favicons.sqlite`);
    env.file(`${FIREFOX_PROFILE}/sessionstore.jsonlz4`, {
      json: { windows: [{ tabs: sessionTabs }] },
    });
  }
  const sessionTab = (url: string, image?: string) => ({ entries: [{ url }], index: 1, image });

  function chromeProfile() {
    env.dir(`${SUPPORT}/Google`);
    env.dir(`${SUPPORT}/Google/Chrome`);
    env.dir(CHROME_PROFILE);
    env.dir(`${CHROME_PROFILE}/Sessions`);
    env.file(`${CHROME_PROFILE}/Sessions/Session_1`);
    env.file(`${CHROME_PROFILE}/Favicons`);
  }

  it('Chrome: takes the 32 px bitmap, else the smallest larger one, from a read-only copy', async () => {
    chromeProfile();
    env.dir(`${TEMP}/bento-import-icons-old`); // left by an earlier run that crashed
    // Just made, perhaps by another Bento instance's lookup: kept.
    env.files.set(`${TEMP}/bento-import-icons-recent`, {
      type: 'directory',
      lastModified: Date.now(),
    });
    env.dir(`${TEMP}/unrelated`);
    env.rows.chrome.push(
      { page_url: 'https://a.example/', width: 16, data: png(16) },
      { page_url: 'https://a.example/', width: 180, data: png(180) },
      { page_url: 'https://a.example/', width: 32, data: png(32) },
      { page_url: 'https://b.example/', width: 128, data: png(128) },
      { page_url: 'https://b.example/', width: 64, data: png(64) },
      // Bytes that are not an image, or are over the size cap, are skipped.
      { page_url: 'https://c.example/', width: 32, data: bytesOf('<html><script>') },
      { page_url: 'https://c.example/', width: 16, data: png(16) },
      { page_url: 'https://d.example/', width: 32, data: [...png(1), ...new Array(40000).fill(0)] },
    );
    const a = env.addTab(1);
    const b = env.addTab(2);
    const c = env.addTab(3);
    env.addTab(4);
    env.addTab(5, 'panel5'); // already loaded: keeps the icon its page gives it

    const applied = await env.api.applyImportedFavicons(await env.sourceId('chrome'), [
      { tabId: 1, url: 'https://a.example/' },
      { tabId: 2, url: 'https://b.example/' },
      { tabId: 3, url: 'https://c.example/' },
      { tabId: 4, url: 'https://d.example/' },
      { tabId: 5, url: 'https://a.example/' },
      { tabId: 6, url: 'https://a.example/' }, // closed
    ]);

    expect(applied).toBe(3);
    expect(env.setIcon.mock.calls).toEqual([
      [a, pngUrl(32)],
      [b, pngUrl(64)],
      [c, pngUrl(16)],
    ]);
    expect(env.TabStateCache.update).toHaveBeenCalledWith(a.linkedBrowser.permanentKey, {
      image: null,
    });
    expect(env.Sqlite.openConnection).toHaveBeenCalledTimes(1);
    expect(env.copies).toEqual([[`${CHROME_PROFILE}/Favicons`, env.opened[0]!.path]]);
    // Read-write: the copy is private, and a copied hot -journal needs a rollback.
    expect(env.opened[0]).toEqual({ path: `${TEMP}/bento-import-icons-1/icons.sqlite` });
    expect(env.db.close).toHaveBeenCalledTimes(1);
    expect(env.removed).toEqual([`${TEMP}/bento-import-icons-old`, `${TEMP}/bento-import-icons-1`]);
  });

  it('Firefox: uses the session data: icon rebuilt from its bytes, else favicons.sqlite', async () => {
    firefoxProfile([
      sessionTab('https://x.example/', `data:image/x-icon;base64,${base64(png(7))}`),
      // Claims PNG but holds HTML: dropped, and the page is looked up instead.
      sessionTab('https://y.example/#top', `data:image/png;base64,${base64(bytesOf('<html>'))}`),
      sessionTab('https://z.example/page'),
      sessionTab('https://w.example/', 'https://cdn.example/w.ico'),
    ]);
    env.rows.firefoxPages.push({ page_url: 'https://y.example/', width: 16, data: png(16) });
    env.rows.firefoxIcons.push(
      { icon_url: 'https://z.example/favicon.ico', width: 32, data: png(32) },
      { icon_url: 'https://cdn.example/w.ico', width: 65535, data: bytesOf('<svg></svg>') },
    );
    const tabs = [1, 2, 3, 4].map((id) => env.addTab(id));

    const id = await env.sourceId('firefox');
    await env.api.readSnapshot(id);
    // The merge picker rescans and reads every source between the merge's read and its icons.
    await env.api.listCandidates();
    await env.api.readSnapshot(id, { forPreview: true });
    const applied = await env.api.applyImportedFavicons(id, [
      { tabId: 1, url: 'https://x.example/' },
      { tabId: 2, url: 'https://y.example/#top' },
      { tabId: 3, url: 'https://z.example/page' },
      { tabId: 4, url: 'https://w.example/' },
    ]);

    expect(applied).toBe(4);
    expect(env.setIcon.mock.calls).toEqual([
      // The declared type is replaced by the sniffed one.
      [tabs[0], pngUrl(7)],
      [tabs[1], pngUrl(16)],
      [tabs[2], pngUrl(32)],
      [tabs[3], `data:image/svg+xml;base64,${base64(bytesOf('<svg></svg>'))}`],
    ]);
    expect(env.Sqlite.openConnection).toHaveBeenCalledTimes(1);
  });

  it('leaves the default icons when the icon store cannot be read', async () => {
    chromeProfile();
    env.Sqlite.openConnection.mockRejectedValueOnce(new Error('database is locked'));
    env.addTab(1);

    const applied = await env.api.applyImportedFavicons(await env.sourceId('chrome'), [
      { tabId: 1, url: 'https://a.example/' },
    ]);

    expect(applied).toBe(0);
    expect(env.setIcon).not.toHaveBeenCalled();
    expect(env.removed).toEqual([`${TEMP}/bento-import-icons-1`]);
  });

  it('Firefox: keeps the session icons when favicons.sqlite cannot be read', async () => {
    firefoxProfile([
      sessionTab('https://x.example/', `data:image/png;base64,${base64(png(7))}`),
      sessionTab('https://y.example/'),
    ]);
    env.rows.firefoxPages.push({ page_url: 'https://y.example/', width: 16, data: png(16) });
    env.Sqlite.openConnection.mockRejectedValueOnce(new Error('database disk image is malformed'));
    const tabs = [1, 2].map((id) => env.addTab(id));

    const id = await env.sourceId('firefox');
    await env.api.readSnapshot(id);
    const applied = await env.api.applyImportedFavicons(id, [
      { tabId: 1, url: 'https://x.example/' },
      { tabId: 2, url: 'https://y.example/' },
    ]);

    expect(applied).toBe(1);
    expect(env.setIcon.mock.calls).toEqual([[tabs[0], pngUrl(7)]]);
  });

  it('skips a store whose table is a view', async () => {
    chromeProfile();
    env.tables.delete('favicon_bitmaps');
    env.rows.chrome.push({ page_url: 'https://a.example/', width: 16, data: png(16) });
    env.addTab(1);

    const applied = await env.api.applyImportedFavicons(await env.sourceId('chrome'), [
      { tabId: 1, url: 'https://a.example/' },
    ]);

    expect(applied).toBe(0);
    expect(env.db.close).toHaveBeenCalledTimes(1);
  });

  it('interrupts a query that runs past the deadline and removes the copy', async () => {
    chromeProfile();
    env.db.hang = true;
    env.addTab(1);
    const id = await env.sourceId('chrome');
    vi.useFakeTimers();

    const result = env.api.applyImportedFavicons(id, [{ tabId: 1, url: 'https://a.example/' }]);
    await vi.advanceTimersByTimeAsync(10000);

    expect(await result).toBe(0);
    expect(env.db.interrupt).toHaveBeenCalledTimes(1);
    expect(env.db.close).toHaveBeenCalledTimes(1);
    expect(env.removed).toEqual([`${TEMP}/bento-import-icons-1`]);
  });
});
