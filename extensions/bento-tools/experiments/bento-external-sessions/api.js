'use strict';

/* globals ChromeUtils, Ci, Components, Cr, ExtensionAPI, IOUtils, PathUtils, Services, XPCOMUtils */

(function (global) {
  const { AppConstants } = ChromeUtils.importESModule(
    'resource://gre/modules/AppConstants.sys.mjs',
  );
  const { ExtensionError } = ChromeUtils.importESModule(
    'resource://gre/modules/ExtensionUtils.sys.mjs',
  );
  const { NetUtil } = ChromeUtils.importESModule('resource://gre/modules/NetUtil.sys.mjs');
  // The ext-*.js sandbox has no web globals of its own (ExtensionCommon's _createExtGlobal).
  const web = {};
  XPCOMUtils.defineLazyGlobalGetters(web, ['TextDecoder']);
  const NS_ERROR_FILE_ACCESS_DENIED = Cr.NS_ERROR_FILE_ACCESS_DENIED;
  const NS_ERROR_FILE_NOT_FOUND = Cr.NS_ERROR_FILE_NOT_FOUND;

  const FileInputStream = Components.Constructor(
    '@mozilla.org/network/file-input-stream;1',
    'nsIFileInputStream',
    'init',
  );
  const LocalFile = Components.Constructor('@mozilla.org/file/local;1', 'nsIFile', 'initWithPath');

  const MAX_CHROMIUM_FILE_BYTES = 64 * 1024 * 1024;
  const FIREFOX_SNAPSHOT_CANDIDATES = [
    ['sessionstore.jsonlz4'],
    ['sessionstore-backups', 'recovery.jsonlz4'],
    ['sessionstore-backups', 'recovery.baklz4'],
    ['sessionstore-backups', 'previous.jsonlz4'],
  ];
  // First bytes of a file IOUtils wrote with `encrypt` (IOUtils::Encryption::MAGIC_NUMBER,
  // whose version byte follows). Firefox 160+ writes session files this way when a profile
  // turns on session encryption; this reader has no key for them.
  const ENCRYPTED_SESSION_MAGIC = 'mozEnc';
  const ENCRYPTED_SESSION_MESSAGE = 'Browser session snapshot is encrypted and unsupported.';

  // Imported tab icons (applyImportedFavicons). Each is a data: URI built from bytes read out of
  // the source browser's icon store and sniffed here, so a merge never fetches an icon.
  const MAX_IMPORTED_ICON_BYTES = 32 * 1024;
  const MAX_SESSION_ICON_CHARS = Math.ceil((MAX_IMPORTED_ICON_BYTES * 4) / 3) + 128;
  const MAX_SESSION_ICON_URL_CHARS = 2048;
  const MAX_ICON_PAGE_URL_CHARS = 8192;
  const MAX_ICON_TABS = 5000;
  const MAX_SESSION_ICONS = 5000;
  // Bytes copied per icon store, its -wal and -journal included.
  const MAX_ICON_DB_BYTES = 256 * 1024 * 1024;
  const ICON_QUERY_CHUNK = 300;
  // How long the queries on one icon store may run before they are interrupted.
  const ICON_QUERY_DEADLINE_MS = 10000;
  const ICON_TEMP_PREFIX = 'bento-import-icons';
  // A temp folder older than this is left over; a younger one may belong to another Bento process.
  const STALE_ICON_TEMP_MS = 10 * 60 * 1000;
  // The tab icon is drawn at 16 px, so the largest bitmap at or under 32 px (2x) is best; a
  // source with only larger ones gives its smallest.
  const PREFERRED_ICON_PX = 32;
  const SQLITE_URL = 'resource://gre/modules/Sqlite.sys.mjs';
  const TIMER_URL = 'resource://gre/modules/Timer.sys.mjs';
  const TAB_STATE_CACHE_URL = 'moz-src:///browser/components/sessionstore/TabStateCache.sys.mjs';

  const CHROMIUM_BROWSER_ROOTS = [
    {
      kind: 'chrome',
      browserName: 'Chrome',
      mac: ['Library', 'Application Support', 'Google', 'Chrome'],
      winLocal: ['Google', 'Chrome', 'User Data'],
      linux: ['.config', 'google-chrome'],
    },
    {
      kind: 'chromium',
      browserName: 'Chromium',
      mac: ['Library', 'Application Support', 'Chromium'],
      winLocal: ['Chromium', 'User Data'],
      linux: ['.config', 'chromium'],
    },
    {
      kind: 'brave',
      browserName: 'Brave',
      mac: ['Library', 'Application Support', 'BraveSoftware', 'Brave-Browser'],
      winLocal: ['BraveSoftware', 'Brave-Browser', 'User Data'],
      linux: ['.config', 'BraveSoftware', 'Brave-Browser'],
    },
    {
      kind: 'edge',
      browserName: 'Microsoft Edge',
      mac: ['Library', 'Application Support', 'Microsoft Edge'],
      winLocal: ['Microsoft', 'Edge', 'User Data'],
      linux: ['.config', 'microsoft-edge'],
    },
    {
      kind: 'opera',
      browserName: 'Opera',
      mac: ['Library', 'Application Support', 'com.operasoftware.Opera'],
      winRoaming: ['Opera Software', 'Opera Stable'],
      linux: ['.config', 'opera'],
    },
    {
      kind: 'vivaldi',
      browserName: 'Vivaldi',
      mac: ['Library', 'Application Support', 'Vivaldi'],
      winLocal: ['Vivaldi', 'User Data'],
      linux: ['.config', 'vivaldi'],
    },
  ];

  let descriptorCache = new Map();

  function now() {
    return Date.now();
  }

  function env(name) {
    try {
      return Services.env.get(name) || '';
    } catch {
      return '';
    }
  }

  function homeDir() {
    const envHome = AppConstants.platform === 'win' ? env('USERPROFILE') : env('HOME');
    if (envHome) return envHome;
    try {
      return Services.dirsvc.get('Home', Ci.nsIFile).path;
    } catch {
      return null;
    }
  }

  function join(base, parts) {
    return PathUtils.join(base, ...parts);
  }

  function isAbsolutePath(path) {
    return /^([a-zA-Z]:[\\/]|[\\/])/.test(path);
  }

  function joinProfilePath(root, rawPath) {
    if (isAbsolutePath(rawPath)) return rawPath;
    return PathUtils.join(root, ...rawPath.split(/[\\/]+/).filter(Boolean));
  }

  function filename(path) {
    return path.split(/[\\/]/).pop() || path;
  }

  function hashPath(value) {
    let hash = 2166136261;
    for (let i = 0; i < value.length; i++) {
      hash ^= value.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36);
  }

  function sourceIdFor(kind, profilePath, snapshotKey) {
    return `${kind}:${hashPath(profilePath)}:${hashPath(snapshotKey)}`;
  }

  async function statPath(path) {
    try {
      return await IOUtils.stat(path);
    } catch {
      return null;
    }
  }

  function mtimeMs(stat) {
    if (!stat) return 0;
    if (stat.lastModified instanceof Date) return stat.lastModified.getTime();
    if (typeof stat.lastModified === 'number') return stat.lastModified;
    return 0;
  }

  async function fileExists(path) {
    const stat = await statPath(path);
    return !!stat && stat.type !== 'directory';
  }

  async function directoryExists(path) {
    const stat = await statPath(path);
    return !!stat && stat.type === 'directory';
  }

  async function readText(path) {
    const bytes = await readBytes(path);
    return new web.TextDecoder().decode(bytes);
  }

  async function readJson(path) {
    try {
      return await IOUtils.readJSON(path, { decompress: true });
    } catch {
      const text = await readText(path);
      return JSON.parse(text);
    }
  }

  async function isEncryptedSessionFile(path) {
    try {
      const head = await IOUtils.read(path, { maxBytes: ENCRYPTED_SESSION_MAGIC.length });
      return String.fromCharCode(...head) === ENCRYPTED_SESSION_MAGIC;
    } catch {
      return false;
    }
  }

  function asArray(value) {
    return Array.isArray(value) ? value : [];
  }

  function asCollection(value) {
    if (Array.isArray(value)) return value;
    if (!value || typeof value !== 'object') return [];
    return Object.entries(value).map(([key, raw]) => {
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const record = { ...raw };
        if (
          record.id === undefined &&
          record.uuid === undefined &&
          record.groupId === undefined &&
          record.tabGroupId === undefined &&
          record.folderId === undefined
        ) {
          record.id = key;
        }
        return record;
      }
      return { id: key, value: raw };
    });
  }

  function compactMemberRefs(value) {
    return asCollection(value)
      .map((member) => {
        if (member && typeof member === 'object' && !Array.isArray(member)) {
          const out = {};
          for (const key of [
            'id',
            'uuid',
            'tabId',
            'tabID',
            'tabUuid',
            'tabUUID',
            'zenTabId',
            'zenTabID',
          ]) {
            if (member[key] !== undefined) out[key] = member[key];
          }
          return Object.keys(out).length > 0 ? out : null;
        }
        return member;
      })
      .filter((member) => member !== null && member !== undefined);
  }

  function compactGroupLike(group, index) {
    return {
      id:
        group?.id ??
        group?.groupId ??
        group?.tabGroupId ??
        group?.folderId ??
        group?.folderUUID ??
        group?.folderUuid ??
        group?.uuid ??
        String(index + 1),
      groupId: group?.groupId,
      tabGroupId: group?.tabGroupId,
      folderId: group?.folderId,
      folderUUID: group?.folderUUID,
      folderUuid: group?.folderUuid,
      uuid: group?.uuid,
      name: group?.name,
      title: group?.title,
      label: group?.label,
      index: group?.index ?? group?.order ?? index,
      collapsed: group?.collapsed,
      tabs: compactMemberRefs(group?.tabs),
      tabIds: compactMemberRefs(group?.tabIds),
      tabIDs: compactMemberRefs(group?.tabIDs),
      tabUuids: compactMemberRefs(group?.tabUuids),
      tabUUIDs: compactMemberRefs(group?.tabUUIDs),
      children: compactMemberRefs(group?.children),
      childIds: compactMemberRefs(group?.childIds),
      items: compactMemberRefs(group?.items),
    };
  }

  function compactExtData(extData) {
    if (typeof extData === 'string' && extData.trim().startsWith('{')) return extData;
    if (!extData || typeof extData !== 'object' || Array.isArray(extData)) return undefined;
    const out = {};
    for (const key of [
      'private',
      'tabGroupId',
      'groupId',
      'folderId',
      'folder',
      'folderUUID',
      'folderUuid',
      'tabFolderId',
      'tabFolder',
      'zenFolderId',
      'zenFolder',
      'zenFolderUUID',
      'zenFolderUuid',
      'zenTabFolderId',
      'zenTabFolder',
      'zenWorkspace',
    ]) {
      if (extData[key] !== undefined) out[key] = extData[key];
    }
    return Object.keys(out).length > 0 ? out : undefined;
  }

  function selectedEntry(tab) {
    const entries = asArray(tab?.entries);
    if (entries.length === 0) return null;
    const index =
      typeof tab.index === 'number' && Number.isFinite(tab.index) ? tab.index : entries.length;
    const selected =
      index > 0 && index <= entries.length ? Math.floor(index) - 1 : entries.length - 1;
    const entry = entries[selected];
    return entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null;
  }

  function compactEntry(entry) {
    if (!entry) return null;
    const out = {};
    for (const key of ['url', 'title', 'private', 'isPrivate', 'incognito']) {
      if (entry[key] !== undefined) out[key] = entry[key];
    }
    return out;
  }

  function compactFirefoxSession(data) {
    return {
      selectedWindow: data?.selectedWindow,
      windows: asArray(data?.windows).map((window) => ({
        selected: window?.selected,
        isPrivate: window?.isPrivate,
        private: window?.private,
        incognito: window?.incognito,
        tabGroups: asArray(window?.tabGroups).map((group) => ({
          id: group?.id,
          groupId: group?.groupId,
          name: group?.name,
          title: group?.title,
          label: group?.label,
          index: group?.index,
          collapsed: group?.collapsed,
        })),
        groups: asArray(window?.groups).map((group) => ({
          id: group?.id,
          groupId: group?.groupId,
          name: group?.name,
          title: group?.title,
          label: group?.label,
          index: group?.index,
          collapsed: group?.collapsed,
        })),
        tabs: asArray(window?.tabs).map((tab) => ({
          entries: [compactEntry(selectedEntry(tab))].filter(Boolean),
          index: 1,
          hidden: tab?.hidden,
          pinned: tab?.pinned,
          groupId: tab?.groupId,
          group: tab?.group,
          isPrivate: tab?.isPrivate,
          private: tab?.private,
          incognito: tab?.incognito,
          attributes:
            tab?.attributes && typeof tab.attributes === 'object'
              ? { private: tab.attributes.private }
              : undefined,
          extData:
            tab?.extData && typeof tab.extData === 'object'
              ? {
                  private: tab.extData.private,
                  tabGroupId: tab.extData.tabGroupId,
                }
              : undefined,
        })),
      })),
    };
  }

  function compactZenSession(data) {
    const windows = asCollection(data?.windows).map((window) => ({
      groups: asCollection(window?.groups).map(compactGroupLike),
      tabGroups: asCollection(window?.tabGroups).map(compactGroupLike),
      folders: asCollection(window?.folders).map(compactGroupLike),
      tabFolders: asCollection(window?.tabFolders).map(compactGroupLike),
    }));
    return {
      lastCollected: data?.lastCollected,
      spaces: asCollection(data?.spaces).map((space) => ({
        uuid: space?.uuid,
        id: space?.id,
        name: space?.name,
        groups: asCollection(space?.groups).map(compactGroupLike),
        tabGroups: asCollection(space?.tabGroups).map(compactGroupLike),
        folders: asCollection(space?.folders).map(compactGroupLike),
        tabFolders: asCollection(space?.tabFolders).map(compactGroupLike),
      })),
      windows,
      groups: asCollection(data?.groups).map(compactGroupLike),
      tabGroups: asCollection(data?.tabGroups).map(compactGroupLike),
      folders: asCollection(data?.folders).map(compactGroupLike),
      tabFolders: asCollection(data?.tabFolders).map(compactGroupLike),
      zenFolders: asCollection(data?.zenFolders).map(compactGroupLike),
      zenTabFolders: asCollection(data?.zenTabFolders).map(compactGroupLike),
      tabs: asCollection(data?.tabs).map((tab) => ({
        id: tab?.id,
        uuid: tab?.uuid,
        tabId: tab?.tabId,
        tabID: tab?.tabID,
        tabUuid: tab?.tabUuid,
        tabUUID: tab?.tabUUID,
        zenTabId: tab?.zenTabId,
        zenTabID: tab?.zenTabID,
        entries: [compactEntry(selectedEntry(tab))].filter(Boolean),
        index: 1,
        hidden: tab?.hidden,
        pinned: tab?.pinned,
        groupId: tab?.groupId,
        tabGroupId: tab?.tabGroupId,
        group: tab?.group,
        folderId: tab?.folderId,
        folder: tab?.folder,
        folderUUID: tab?.folderUUID,
        folderUuid: tab?.folderUuid,
        tabFolderId: tab?.tabFolderId,
        tabFolder: tab?.tabFolder,
        zenFolderId: tab?.zenFolderId,
        zenFolder: tab?.zenFolder,
        zenFolderUUID: tab?.zenFolderUUID,
        zenFolderUuid: tab?.zenFolderUuid,
        zenTabFolderId: tab?.zenTabFolderId,
        zenTabFolder: tab?.zenTabFolder,
        zenWorkspace: tab?.zenWorkspace,
        zenEssential: tab?.zenEssential,
        _zenIsActiveTab: tab?._zenIsActiveTab,
        active: tab?.active,
        isPrivate: tab?.isPrivate,
        private: tab?.private,
        incognito: tab?.incognito,
        extData: compactExtData(tab?.extData),
      })),
    };
  }

  function compactSessionJson(format, json) {
    if (format === 'firefox-json') return compactFirefoxSession(json);
    if (format === 'zen-json') return compactZenSession(json);
    return json;
  }

  const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

  function bytesToBase64(bytes) {
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
      const first = bytes[i] ?? 0;
      const second = bytes[i + 1] ?? 0;
      const third = bytes[i + 2] ?? 0;
      const quartet = (first << 16) | (second << 8) | third;

      out += BASE64_ALPHABET[(quartet >> 18) & 63];
      out += BASE64_ALPHABET[(quartet >> 12) & 63];
      out += i + 1 < bytes.length ? BASE64_ALPHABET[(quartet >> 6) & 63] : '=';
      out += i + 2 < bytes.length ? BASE64_ALPHABET[quartet & 63] : '=';
    }
    return out;
  }

  function readFailureToken(error) {
    if (!error || typeof error !== 'object') return '';
    const name =
      typeof error.name === 'string' && /^[A-Za-z0-9_.-]+$/.test(error.name) ? error.name : '';
    const result = typeof error.result === 'number' ? `0x${(error.result >>> 0).toString(16)}` : '';
    const code =
      typeof error.code === 'number' && Number.isFinite(error.code) ? String(error.code) : '';
    const message =
      name === 'ReferenceError' &&
      typeof error.message === 'string' &&
      /^[A-Za-z0-9_.$ -]+$/.test(error.message)
        ? error.message.replace(/\s+/g, ' ').trim()
        : '';
    return [name, result || code, message].filter(Boolean).join(':');
  }

  async function readBytes(path) {
    try {
      return await IOUtils.read(path);
    } catch (ioError) {
      let inputStream;
      try {
        inputStream = new FileInputStream(new LocalFile(path), -1, -1, false);
        return NetUtil.readInputStream(inputStream, inputStream.available());
      } catch (streamError) {
        const error = new Error('all read strategies failed');
        error.bentoReadFailures = [ioError, streamError];
        throw error;
      } finally {
        try {
          inputStream?.close();
        } catch {
          // Best effort.
        }
      }
    }
  }

  function parseProfilesIni(text) {
    const profiles = [];
    let current = null;
    for (const rawLine of text.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith(';') || line.startsWith('#')) continue;
      const section = /^\[(.+)]$/.exec(line);
      if (section) {
        if (current) profiles.push(current);
        current = {};
        continue;
      }
      if (!current) continue;
      const eq = line.indexOf('=');
      if (eq < 0) continue;
      current[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
    if (current) profiles.push(current);
    return profiles;
  }

  function firefoxProfileRoot() {
    if (AppConstants.platform === 'win') {
      const appData = env('APPDATA');
      return appData ? PathUtils.join(appData, 'Mozilla', 'Firefox') : null;
    }
    if (AppConstants.platform === 'macosx') {
      const home = homeDir();
      return home ? PathUtils.join(home, 'Library', 'Application Support', 'Firefox') : null;
    }
    const home = homeDir();
    return home ? PathUtils.join(home, '.mozilla', 'firefox') : null;
  }

  function zenProfileRoots() {
    if (AppConstants.platform !== 'macosx') return [];
    const home = homeDir();
    if (!home) return [];
    return [
      PathUtils.join(home, 'Library', 'Application Support', 'zen'),
      PathUtils.join(home, 'Library', 'Application Support', 'Zen'),
    ];
  }

  function descriptorForProfile(kind, browserName, profileName, profilePath, snapshot) {
    const sourceId = sourceIdFor(kind, profilePath, snapshot.path);
    return {
      candidate: {
        sourceId,
        kind,
        browserName,
        profileName,
        lastModified: snapshot.lastModified,
      },
      descriptor: {
        sourceId,
        kind,
        browserName,
        profileName,
        profilePath,
        lastModified: snapshot.lastModified,
        format: snapshot.format,
        path: snapshot.path,
        snapshots: snapshot.snapshots || [
          {
            path: snapshot.path,
            lastModified: snapshot.lastModified,
            format: snapshot.format,
          },
        ],
      },
    };
  }

  async function discoverProfileRegistry(root, kind, browserName, snapshotResolver) {
    if (!root) return [];
    const iniPath = PathUtils.join(root, 'profiles.ini');
    if (!(await fileExists(iniPath))) return [];

    let text;
    try {
      text = await readText(iniPath);
    } catch {
      return [];
    }

    const out = [];
    for (const profile of parseProfilesIni(text)) {
      const rawPath = profile.Path;
      if (!rawPath) continue;
      const profilePath = profile.IsRelative === '1' ? joinProfilePath(root, rawPath) : rawPath;
      if (!(await directoryExists(profilePath))) continue;
      const snapshot = await snapshotResolver(profilePath);
      if (!snapshot) continue;
      const profileName = profile.Name || filename(profilePath);
      out.push(descriptorForProfile(kind, browserName, profileName, profilePath, snapshot));
    }
    return out;
  }

  async function discoverProfiles(root, kind, browserName, snapshotResolver) {
    const bySourceId = new Map();
    for (const item of await discoverProfileRegistry(root, kind, browserName, snapshotResolver)) {
      bySourceId.set(item.candidate.sourceId, item);
    }

    const scanRoots = root ? [root, PathUtils.join(root, 'Profiles')] : [];
    for (const scanRoot of scanRoots) {
      if (!(await directoryExists(scanRoot))) continue;
      let children = [];
      try {
        children = await IOUtils.getChildren(scanRoot);
      } catch {
        children = [];
      }
      for (const child of children) {
        if (!(await directoryExists(child))) continue;
        const snapshot = await snapshotResolver(child);
        if (!snapshot) continue;
        const item = descriptorForProfile(kind, browserName, filename(child), child, snapshot);
        bySourceId.set(item.candidate.sourceId, item);
      }
    }
    return Array.from(bySourceId.values());
  }

  async function newestFirefoxSnapshot(profilePath) {
    const found = [];
    for (const parts of FIREFOX_SNAPSHOT_CANDIDATES) {
      const path = join(profilePath, parts);
      const stat = await statPath(path);
      if (!stat || stat.type === 'directory') continue;
      found.push({ path, lastModified: mtimeMs(stat), format: 'firefox-json' });
    }
    found.sort((a, b) => b.lastModified - a.lastModified);
    const newest = found[0];
    return newest ? { ...newest, snapshots: found } : null;
  }

  async function zenSnapshot(profilePath) {
    const found = [];
    const primary = PathUtils.join(profilePath, 'zen-sessions.jsonlz4');
    const primaryStat = await statPath(primary);
    if (primaryStat && primaryStat.type !== 'directory') {
      found.push({ path: primary, lastModified: mtimeMs(primaryStat), format: 'zen-json' });
    }
    const backup = PathUtils.join(profilePath, 'zen-sessions-backup', 'clean.jsonlz4');
    const backupStat = await statPath(backup);
    if (backupStat && backupStat.type !== 'directory') {
      found.push({ path: backup, lastModified: mtimeMs(backupStat), format: 'zen-json' });
    }
    found.sort((a, b) => b.lastModified - a.lastModified);
    const newest = found[0];
    return newest ? { ...newest, snapshots: found } : null;
  }

  function chromiumRootFor(entry) {
    const home = homeDir();
    if (AppConstants.platform === 'macosx') return home ? join(home, entry.mac) : null;
    if (AppConstants.platform === 'win') {
      if (entry.winRoaming) {
        const roaming = env('APPDATA');
        if (roaming) return join(roaming, entry.winRoaming);
      }
      const local = env('LOCALAPPDATA');
      return local && entry.winLocal ? join(local, entry.winLocal) : null;
    }
    return home ? join(home, entry.linux) : null;
  }

  async function readProfileDisplayName(root, profileDir) {
    try {
      const localState = await IOUtils.readJSON(PathUtils.join(root, 'Local State'));
      const infoCache = localState?.profile?.info_cache;
      const entry = infoCache?.[filename(profileDir)];
      if (typeof entry?.name === 'string' && entry.name.trim()) return entry.name.trim();
    } catch {
      // Preferences fallback below.
    }
    try {
      const prefs = await IOUtils.readJSON(PathUtils.join(profileDir, 'Preferences'));
      if (typeof prefs?.profile?.name === 'string' && prefs.profile.name.trim()) {
        return prefs.profile.name.trim();
      }
    } catch {
      // Directory leaf fallback below.
    }
    return filename(profileDir);
  }

  async function chromiumSessionFiles(profileDir) {
    const files = [];
    const sessionsDir = PathUtils.join(profileDir, 'Sessions');
    if (await directoryExists(sessionsDir)) {
      try {
        for (const child of await IOUtils.getChildren(sessionsDir)) {
          const leaf = filename(child);
          if (!/^Session_|^Tabs_/i.test(leaf)) continue;
          const stat = await statPath(child);
          if (!stat || stat.type === 'directory') continue;
          if (typeof stat.size === 'number' && stat.size > MAX_CHROMIUM_FILE_BYTES) continue;
          files.push({ path: child, lastModified: mtimeMs(stat) });
        }
      } catch {
        // Legacy file fallback below.
      }
    }

    for (const leaf of ['Current Session', 'Last Session', 'Current Tabs', 'Last Tabs']) {
      const path = PathUtils.join(profileDir, leaf);
      const stat = await statPath(path);
      if (!stat || stat.type === 'directory') continue;
      if (typeof stat.size === 'number' && stat.size > MAX_CHROMIUM_FILE_BYTES) continue;
      files.push({ path, lastModified: mtimeMs(stat) });
    }

    files.sort((a, b) => b.lastModified - a.lastModified);
    return files.slice(0, 4);
  }

  async function discoverChromium(entry) {
    const root = chromiumRootFor(entry);
    if (!root || !(await directoryExists(root))) return [];

    const out = [];
    let children = [];
    try {
      children = await IOUtils.getChildren(root);
    } catch {
      return [];
    }

    for (const child of children) {
      if (!(await directoryExists(child))) continue;
      const files = await chromiumSessionFiles(child);
      if (files.length === 0) continue;
      const profileName = await readProfileDisplayName(root, child);
      const snapshotKey = files.map((file) => file.path).join('\n');
      const lastModified = Math.max(...files.map((file) => file.lastModified));
      const sourceId = sourceIdFor(entry.kind, child, snapshotKey);
      out.push({
        candidate: {
          sourceId,
          kind: entry.kind,
          browserName: entry.browserName,
          profileName,
          lastModified,
        },
        descriptor: {
          sourceId,
          kind: entry.kind,
          browserName: entry.browserName,
          profileName,
          profilePath: child,
          lastModified,
          format: 'chromium-session-files',
          files,
        },
      });
    }
    return out;
  }

  async function listDescriptors() {
    const descriptors = [
      ...(await discoverProfiles(
        firefoxProfileRoot(),
        'firefox',
        'Firefox',
        newestFirefoxSnapshot,
      )),
    ];
    const seenZenKeys = new Set();
    for (const root of zenProfileRoots()) {
      for (const item of await discoverProfiles(root, 'zen', 'Zen Browser', zenSnapshot)) {
        const key =
          AppConstants.platform === 'macosx'
            ? item.descriptor.path.toLowerCase()
            : item.candidate.sourceId;
        if (seenZenKeys.has(key)) continue;
        seenZenKeys.add(key);
        descriptors.push(item);
      }
    }
    for (const entry of CHROMIUM_BROWSER_ROOTS) {
      descriptors.push(...(await discoverChromium(entry)));
    }
    return descriptors;
  }

  function sanitizedError(message) {
    return new ExtensionError(message);
  }

  function sanitizedReadFailureReason(error) {
    const failures = Array.isArray(error?.bentoReadFailures) ? error.bentoReadFailures : [error];
    const result = failures.map((failure) => failure?.result).find((value) => value !== undefined);
    const name =
      failures
        .map((failure) => (typeof failure?.name === 'string' ? failure.name : ''))
        .find(Boolean) || '';
    const message = failures
      .map((failure) => (typeof failure?.message === 'string' ? failure.message : ''))
      .join(' ');
    const text = `${name} ${message} ${result || ''}`.toLowerCase();
    if (
      text.includes('denied') ||
      text.includes('not permitted') ||
      text.includes('permission') ||
      result === NS_ERROR_FILE_ACCESS_DENIED
    ) {
      return 'permission denied';
    }
    if (text.includes('busy') || text.includes('locked')) return 'file locked';
    if (text.includes('not found') || result === NS_ERROR_FILE_NOT_FOUND) return 'file missing';
    const tokens = failures.map(readFailureToken).filter(Boolean);
    return tokens.length > 0 ? `read failed: ${tokens.join(',')}` : 'read failed';
  }

  // ── Imported tab icons ──

  // Mirrors inferImageContentType in experiments/bento-privacy/api.js (experiments cannot share a
  // file), without its content-type fallback: only bytes that look like one of these images count.
  // The ext-*.js sandbox has no atob; bento-privacy imports some web globals into the shared
  // scope, but only once it has loaded, so this file decodes by hand.
  function sniffIconType(bytes) {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e) {
      return 'image/png';
    }
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'image/jpeg';
    }
    if (
      bytes.length >= 6 &&
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38
    ) {
      return 'image/gif';
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
    if (bytes.length >= 4 && bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01) {
      return 'image/x-icon';
    }
    // SVG markup starts in ASCII, so the first bytes read as Latin-1 are enough to find it, after
    // any XML declaration, comments or doctype.
    const head = String.fromCharCode(...bytes.subarray(0, Math.min(bytes.length, 2048)));
    return /<svg[\s>]/i.test(head) ? 'image/svg+xml' : '';
  }

  // mozStorage returns a BLOB column as an array of byte values (from another compartment, so
  // only its shape is checked).
  function blobBytes(value) {
    if (value instanceof Uint8Array) return value;
    return value && typeof value === 'object' && typeof value.length === 'number'
      ? Uint8Array.from(value)
      : null;
  }

  function iconDataUrlFromBytes(value) {
    const bytes = blobBytes(value);
    if (!bytes || bytes.length === 0 || bytes.length > MAX_IMPORTED_ICON_BYTES) return null;
    const type = sniffIconType(bytes);
    return type ? `data:${type};base64,${bytesToBase64(bytes)}` : null;
  }

  // A Firefox session keeps each tab's icon as `image`, normally a data: URI. Only the base64 form
  // is accepted, and it is decoded and rebuilt from its sniffed bytes rather than passed through.
  const SESSION_DATA_ICON =
    /^data:image\/[a-z0-9.+-]+(?:;[a-z0-9.+-]+=[a-z0-9.+-]+)*;base64,([a-z0-9+/]+={0,2})$/i;

  // The inverse of bytesToBase64, for the alphabet SESSION_DATA_ICON has already checked.
  function base64ToBytes(text) {
    const digits = text.replace(/=+$/, '');
    if (digits.length % 4 === 1) return null;
    const bytes = new Uint8Array(Math.floor((digits.length * 3) / 4));
    let bits = 0;
    let value = 0;
    let out = 0;
    for (const char of digits) {
      value = (value << 6) | BASE64_ALPHABET.indexOf(char);
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes[out++] = (value >> bits) & 0xff;
      }
    }
    return bytes;
  }

  function iconDataUrlFromSessionImage(image) {
    if (image.length > MAX_SESSION_ICON_CHARS) return null;
    const payload = SESSION_DATA_ICON.exec(image)?.[1];
    return payload ? iconDataUrlFromBytes(base64ToBytes(payload)) : null;
  }

  // Lower is better: 32 px first, then smaller rasters, then larger ones from the smallest up
  // (Places records an SVG as 65535 px), and a bitmap of unknown size last.
  function iconScore(width) {
    if (!Number.isFinite(width) || width <= 0) return Number.MAX_SAFE_INTEGER;
    return width <= PREFERRED_ICON_PX ? PREFERRED_ICON_PX - width : width;
  }

  // The best usable icon per key (a page or icon URL) from rows as they stream in: a row's blob is
  // read only when its size beats the icon kept so far, so at most one icon per key is held.
  function bestIconCollector() {
    const best = new Map();
    return {
      offer(row, keyColumn) {
        const key = row.getResultByName(keyColumn);
        if (typeof key !== 'string') return;
        const score = iconScore(Number(row.getResultByName('width')));
        const current = best.get(key);
        if (current && current.score <= score) return;
        const icon = iconDataUrlFromBytes(row.getResultByName('data'));
        if (icon) best.set(key, { score, icon });
      },
      get(key) {
        return key === undefined || key === null ? null : (best.get(key)?.icon ?? null);
      },
    };
  }

  // url -> the tab's `image` from a session JSON, for applyImportedFavicons. Only values it can
  // use are kept: a short data: URI, or an http(s) icon URL to look up.
  function collectSessionIcons(json) {
    const icons = new Map();
    const tabs = [
      ...asCollection(json?.windows).flatMap((window) => asArray(window?.tabs)),
      ...asCollection(json?.tabs),
    ];
    for (const tab of tabs) {
      if (icons.size >= MAX_SESSION_ICONS) break;
      const url = selectedEntry(tab)?.url;
      const image = tab?.image;
      if (typeof url !== 'string' || typeof image !== 'string' || icons.has(url)) continue;
      if (
        (image.startsWith('data:image/') && image.length <= MAX_SESSION_ICON_CHARS) ||
        (/^https?:\/\//i.test(image) && image.length <= MAX_SESSION_ICON_URL_CHARS)
      ) {
        icons.set(url, image);
      }
    }
    return icons;
  }

  // Temp folders of icon lookups this process is running. Another ICON_TEMP_PREFIX folder older
  // than STALE_ICON_TEMP_MS is left over from a run that did not finish (a crash or a quit
  // mid-copy); a younger one may be another Bento instance's lookup, so it is kept.
  const activeIconTempDirs = new Set();

  async function removeStaleIconTempDirs() {
    try {
      for (const child of await IOUtils.getChildren(PathUtils.tempDir)) {
        if (!filename(child).startsWith(ICON_TEMP_PREFIX) || activeIconTempDirs.has(child)) {
          continue;
        }
        const stat = await statPath(child);
        if (!stat || now() - mtimeMs(stat) < STALE_ICON_TEMP_MS) continue;
        await IOUtils.remove(child, { recursive: true, ignoreAbsent: true }).catch(() => {});
      }
    } catch {
      // Best effort.
    }
  }

  // The source file and whichever of its -wal and -journal exist, or null when one of them is not
  // a regular file or together they pass MAX_ICON_DB_BYTES.
  async function iconDatabaseFiles(path) {
    const files = [];
    let total = 0;
    for (const suffix of ['', '-wal', '-journal']) {
      const stat = await statPath(path + suffix);
      if (!stat) {
        if (suffix === '') return null;
        continue;
      }
      if (stat.type !== 'regular' || typeof stat.size !== 'number') return null;
      total += stat.size;
      if (total > MAX_ICON_DB_BYTES) return null;
      files.push(suffix);
    }
    return files;
  }

  // Runs `run(query)` on a private copy of an SQLite file (and its -wal or -journal), never on the
  // source: the other browser may hold it open with exclusive locks (Chrome does), and
  // opening Firefox's WAL database in place would write -shm and -wal files into its profile. The
  // source is skipped unless every table in `tables` is a real table (a view could run any query),
  // and its queries are interrupted after ICON_QUERY_DEADLINE_MS (`query` refuses to start another
  // after that). A failure is logged and leaves whatever `run` had already collected.
  async function withIconDatabase(path, tables, run) {
    let dir = null;
    try {
      const files = await iconDatabaseFiles(path);
      if (!files) return;
      const { Sqlite } = ChromeUtils.importESModule(SQLITE_URL);
      const { setTimeout, clearTimeout } = ChromeUtils.importESModule(TIMER_URL);
      dir = await IOUtils.createUniqueDirectory(PathUtils.tempDir, ICON_TEMP_PREFIX);
      activeIconTempDirs.add(dir);
      const copy = PathUtils.join(dir, 'icons.sqlite');
      for (const suffix of files) await IOUtils.copy(path + suffix, copy + suffix);
      // Read-write, since the copy is private: a copied hot -journal must be rolled back
      // (read-only fails with SQLITE_READONLY_ROLLBACK), and a WAL database gets its -wal and
      // -shm created or replayed in the temp folder. Only SELECTs run on it.
      const db = await Sqlite.openConnection({ path: copy });
      const state = { timedOut: false };
      const query = (sql, values, trailing, onRow) =>
        queryByText(db, state, sql, values, trailing, onRow);
      let timer = null;
      try {
        const work = (async () => {
          const found = await db.execute(
            `SELECT name FROM sqlite_master WHERE type = 'table' AND sql LIKE 'CREATE TABLE%' AND name IN (${tables
              .map(() => '?')
              .join(', ')})`,
            tables,
          );
          if (found.length !== tables.length) return;
          await run(query);
        })();
        work.catch(() => {});
        const deadline = new Promise((_, reject) => {
          timer = setTimeout(() => {
            state.timedOut = true;
            try {
              db.interrupt();
            } catch {
              // Already closed.
            }
            reject(new Error('icon store query timed out'));
          }, ICON_QUERY_DEADLINE_MS);
        });
        await Promise.race([work, deadline]);
      } finally {
        clearTimeout(timer);
        await db.close();
      }
    } catch (error) {
      console.warn('bentoExternalSessions: icon store unreadable', readFailureToken(error));
    } finally {
      if (dir) {
        await IOUtils.remove(dir, { recursive: true, ignoreAbsent: true }).catch(() => {});
        activeIconTempDirs.delete(dir);
      }
    }
  }

  // Runs `sql` once per chunk of `values`, with the chunk's placeholders in place of `?list`
  // followed by `trailing`, handing each row to `onRow` as it arrives instead of buffering them.
  // It stops before the next chunk once the deadline has passed: an interrupt that lands between
  // two statements would not stop the next one.
  async function queryByText(db, state, sql, values, trailing, onRow) {
    for (let i = 0; i < values.length; i += ICON_QUERY_CHUNK) {
      if (state.timedOut) throw new Error('icon store query timed out');
      const chunk = values.slice(i, i + ICON_QUERY_CHUNK);
      const list = chunk.map(() => '?').join(', ');
      await db.execute(sql.replace('?list', list), [...chunk, ...trailing], onRow);
    }
  }

  // Chromium's Favicons database: icon_mapping (page_url -> icon_id) and favicon_bitmaps (one row
  // per size of an icon, with width and image_data).
  async function chromiumIcons(descriptor, pageUrls) {
    const byPage = bestIconCollector();
    await withIconDatabase(
      PathUtils.join(descriptor.profilePath, 'Favicons'),
      ['icon_mapping', 'favicon_bitmaps'],
      (query) =>
        query(
          'SELECT m.page_url AS page_url, b.width AS width, b.image_data AS data ' +
            'FROM icon_mapping m JOIN favicon_bitmaps b ON b.icon_id = m.icon_id ' +
            'WHERE m.page_url IN (?list) AND length(b.image_data) BETWEEN 1 AND ?',
          pageUrls,
          [MAX_IMPORTED_ICON_BYTES],
          (row) => byPage.offer(row, 'page_url'),
        ),
    );
    const icons = new Map();
    for (const url of pageUrls) {
      const icon = byPage.get(url);
      if (icon) icons.set(url, icon);
    }
    return icons;
  }

  function withoutFragment(url) {
    const hash = url.indexOf('#');
    return hash < 0 ? url : url.slice(0, hash);
  }

  // Places stores a site's /favicon.ico as a root icon linked to no page.
  function rootIconUrl(url) {
    try {
      const uri = Services.io.newURI(url);
      return uri.scheme === 'http' || uri.scheme === 'https'
        ? `${uri.scheme}://${uri.hostPort}/favicon.ico`
        : null;
    } catch {
      return null;
    }
  }

  // Firefox and Zen: the session's own data: icon first, then the profile's favicons.sqlite by
  // page, by the session's icon URL, and by the site's root icon. A plain connection has none of
  // Places' SQL functions (hash, fixup_url), so the URLs are matched as text.
  async function firefoxIcons(descriptor, sessionIcons, pageUrls) {
    const icons = new Map();
    const sessionIconUrls = new Map();
    const remaining = [];
    for (const url of pageUrls) {
      const image = sessionIcons?.get(url);
      if (image?.startsWith('data:')) {
        const icon = iconDataUrlFromSessionImage(image);
        if (icon) {
          icons.set(url, icon);
          continue;
        }
      } else if (image) {
        sessionIconUrls.set(url, image);
      }
      remaining.push(url);
    }
    if (remaining.length === 0 || !descriptor.profilePath) return icons;

    const byPage = bestIconCollector();
    const byIcon = bestIconCollector();
    await withIconDatabase(
      PathUtils.join(descriptor.profilePath, 'favicons.sqlite'),
      ['moz_pages_w_icons', 'moz_icons_to_pages', 'moz_icons'],
      async (query) => {
        const pageKeys = [...new Set(remaining.flatMap((url) => [url, withoutFragment(url)]))];
        await query(
          'SELECT p.page_url AS page_url, i.width AS width, i.data AS data ' +
            'FROM moz_pages_w_icons p JOIN moz_icons_to_pages ip ON ip.page_id = p.id ' +
            'JOIN moz_icons i ON i.id = ip.icon_id ' +
            'WHERE p.page_url IN (?list) AND length(i.data) BETWEEN 1 AND ?',
          pageKeys,
          [MAX_IMPORTED_ICON_BYTES],
          (row) => byPage.offer(row, 'page_url'),
        );
        const iconKeys = [
          ...new Set(
            remaining
              .flatMap((url) => [sessionIconUrls.get(url), rootIconUrl(url)])
              .filter(Boolean),
          ),
        ];
        await query(
          'SELECT icon_url, width, data FROM moz_icons ' +
            'WHERE icon_url IN (?list) AND length(data) BETWEEN 1 AND ?',
          iconKeys,
          [MAX_IMPORTED_ICON_BYTES],
          (row) => byIcon.offer(row, 'icon_url'),
        );
      },
    );
    for (const url of remaining) {
      const icon =
        byPage.get(url) ??
        byPage.get(withoutFragment(url)) ??
        byIcon.get(sessionIconUrls.get(url)) ??
        byIcon.get(rootIconUrl(url));
      if (icon) icons.set(url, icon);
    }
    return icons;
  }

  async function lookupImportedIcons(descriptor, sessionIcons, pageUrls) {
    await removeStaleIconTempDirs();
    if (descriptor.format === 'firefox-json' || descriptor.format === 'zen-json') {
      return firefoxIcons(descriptor, sessionIcons, pageUrls);
    }
    if (descriptor.format === 'chromium-session-files') return chromiumIcons(descriptor, pageUrls);
    return new Map();
  }

  // Sets the icon of a tab that has not loaded, as SessionStore does for a pending tab. A lazy tab
  // has no linkedPanel; one that has loaded (or started to) keeps the icon its page gives it.
  // Setting the icon does not insert a lazy tab's browser, so the tab stays asleep.
  function setUnloadedTabIcon(nativeTab, icon) {
    if (!nativeTab || nativeTab.linkedPanel || !nativeTab.isConnected) return false;
    const gBrowser = nativeTab.documentGlobal?.gBrowser;
    if (typeof gBrowser?.setIcon !== 'function') return false;
    gBrowser.setIcon(nativeTab, icon);
    // tabs.create({ discarded }) seeds the tab's SessionStore cache with image "", which
    // TabState.collect would save in place of the icon; without it collect reads getIcon.
    const permanentKey = nativeTab.linkedBrowser?.permanentKey;
    if (permanentKey) {
      const { TabStateCache } = ChromeUtils.importESModule(TAB_STATE_CACHE_URL);
      TabStateCache.update(permanentKey, { image: null });
    }
    return true;
  }

  // sourceId -> the session icons of the last snapshot a merge read (readSnapshot without
  // forPreview; it holds only that one source), kept apart from the descriptor so a
  // listCandidates in between does not lose them. applyImportedFavicons takes and drops the entry.
  const mergeSessionIcons = new Map();

  global.bentoExternalSessions = class extends ExtensionAPI {
    getAPI(context) {
      const { tabManager } = context.extension;
      return {
        bentoExternalSessions: {
          async listCandidates() {
            const listed = await listDescriptors();
            for (const item of listed)
              descriptorCache.set(item.candidate.sourceId, item.descriptor);
            return listed
              .map((item) => item.candidate)
              .sort((a, b) => b.lastModified - a.lastModified);
          },

          // `options.forPreview` (the merge picker's listing) skips the icon map a merge needs.
          async readSnapshot(sourceId, options) {
            if (typeof sourceId !== 'string' || !sourceId) {
              throw sanitizedError('Unknown browser session source.');
            }
            const descriptor = descriptorCache.get(sourceId);
            if (!descriptor) throw sanitizedError('Unknown browser session source.');

            if (descriptor.format === 'firefox-json' || descriptor.format === 'zen-json') {
              const snapshots = descriptor.snapshots || [
                {
                  path: descriptor.path,
                  lastModified: descriptor.lastModified,
                  format: descriptor.format,
                },
              ];
              for (const snapshot of snapshots) {
                let json;
                let compactJson;
                try {
                  json = await readJson(snapshot.path);
                  compactJson = compactSessionJson(descriptor.format, json);
                } catch {
                  // An encrypted snapshot is newer than every candidate after it, so falling
                  // back would import an older session in its place.
                  if (await isEncryptedSessionFile(snapshot.path)) {
                    throw sanitizedError(ENCRYPTED_SESSION_MESSAGE);
                  }
                  // Recovery snapshots can be mid-write. Try the next candidate.
                  continue;
                }
                // Icons are extra: a failure here costs them, not this snapshot.
                if (!options?.forPreview) {
                  // Only the latest merge's map is kept, so one that never reached
                  // applyImportedFavicons (cancelled, failed, no tabs) leaves nothing behind.
                  mergeSessionIcons.clear();
                  try {
                    mergeSessionIcons.set(sourceId, collectSessionIcons(json));
                  } catch {
                    mergeSessionIcons.delete(sourceId);
                  }
                }
                return {
                  sourceId: descriptor.sourceId,
                  kind: descriptor.kind,
                  browserName: descriptor.browserName,
                  profileName: descriptor.profileName,
                  lastModified: snapshot.lastModified,
                  capturedAt: now(),
                  format: descriptor.format,
                  json: JSON.stringify(compactJson),
                };
              }
              throw sanitizedError('Browser session snapshot is unreadable.');
            }

            if (descriptor.format === 'chromium-session-files') {
              const files = [];
              let firstFailureReason = '';
              for (const file of descriptor.files) {
                try {
                  const bytes = await readBytes(file.path);
                  files.push({
                    name: filename(file.path),
                    payloadBase64: bytesToBase64(bytes),
                    lastModified: file.lastModified,
                  });
                } catch (error) {
                  firstFailureReason ||= sanitizedReadFailureReason(error);
                  // Chromium rotates session files while running. Keep readable siblings.
                }
              }
              if (files.length === 0) {
                const suffix = firstFailureReason ? ` (${firstFailureReason})` : '';
                throw sanitizedError(`Session files were found, but file reads failed${suffix}.`);
              }
              return {
                sourceId: descriptor.sourceId,
                kind: descriptor.kind,
                browserName: descriptor.browserName,
                profileName: descriptor.profileName,
                lastModified: descriptor.lastModified,
                capturedAt: now(),
                format: 'chromium-session-files',
                files,
              };
            }

            throw sanitizedError('Unsupported browser session source.');
          },

          // Gives merged tabs ({ tabId, url } with the source tab's URL) the icons the source
          // browser stored for their pages, read in one pass over its icon store. Returns how
          // many tabs got one; any failure means fewer icons, never an error.
          async applyImportedFavicons(sourceId, tabs) {
            const descriptor = descriptorCache.get(sourceId);
            const sessionIcons = mergeSessionIcons.get(sourceId);
            mergeSessionIcons.delete(sourceId);
            if (!descriptor || !Array.isArray(tabs)) return 0;
            const wanted = tabs
              .filter(
                (tab) =>
                  Number.isInteger(tab?.tabId) &&
                  typeof tab.url === 'string' &&
                  tab.url.length > 0 &&
                  tab.url.length <= MAX_ICON_PAGE_URL_CHARS,
              )
              .slice(0, MAX_ICON_TABS);
            if (wanted.length === 0) return 0;
            let icons;
            try {
              icons = await lookupImportedIcons(descriptor, sessionIcons, [
                ...new Set(wanted.map((tab) => tab.url)),
              ]);
            } catch (error) {
              console.warn(
                'bentoExternalSessions: imported tab icons unavailable',
                readFailureToken(error),
              );
              return 0;
            }
            let applied = 0;
            for (const { tabId, url } of wanted) {
              const icon = icons.get(url);
              if (!icon) continue;
              let nativeTab = null;
              try {
                nativeTab = tabManager.get(tabId).nativeTab;
              } catch {
                continue; // Closed, or a tab this extension may not see.
              }
              try {
                if (setUnloadedTabIcon(nativeTab, icon)) applied++;
              } catch {
                // Leave this tab with the default icon.
              }
            }
            return applied;
          },
        },
      };
    }
  };
})(globalThis);
