'use strict';

/* globals Cc, ChromeUtils, Ci, ExtensionAPI, ExtensionCommon, IOUtils, PathUtils, Services */

// The experiments of one add-on load into one shared scope, where top-level const and let names
// collide, so this file keeps its names inside a function (as bento-tab-state does).
(function (global) {
  // Firefox's bookmarks (Places) as the Bookmarks manager needs them, for what the WebExtension
  // `bookmarks` API lacks: tags, every keyword, charsets, favicons as data, visit counts, the
  // default save folder, and edits that go on Firefox's shared undo stack (PlacesTransactions),
  // so Undo in the Library undoes a Bento edit and the other way round. Structure events (create,
  // remove, move, title, url) are not repeated here; tools takes them from `browser.bookmarks`,
  // and `bookmark-added` is read for what a new or restored bookmark carries beyond them.
  // It also does the Library's cut, copy and paste and its Import and Backup menu, with Firefox's
  // own code, since the extension can reach neither the clipboard flavours nor a file dialog.
  // Everything returned is plain JSON, and a GUID is the id of a node.
  const { ExtensionError } = ChromeUtils.importESModule(
    'resource://gre/modules/ExtensionUtils.sys.mjs',
  );
  const lazy = {};
  ChromeUtils.defineESModuleGetters(lazy, {
    PlacesUtils: 'resource://gre/modules/PlacesUtils.sys.mjs',
    PlacesTransactions: 'resource://gre/modules/PlacesTransactions.sys.mjs',
    PlacesUIUtils: 'moz-src:///browser/components/places/PlacesUIUtils.sys.mjs',
    BookmarkHTMLUtils: 'resource://gre/modules/BookmarkHTMLUtils.sys.mjs',
    BookmarkJSONUtils: 'resource://gre/modules/BookmarkJSONUtils.sys.mjs',
    PlacesBackups: 'resource://gre/modules/PlacesBackups.sys.mjs',
    MigrationUtils: 'moz-src:///browser/components/migration/MigrationUtils.sys.mjs',
  });

  // These caps repeat BOOKMARK_LIMITS in extensions/_shared/protocol.ts (this file cannot import
  // it); the wire validator holds callers to the same numbers.
  const MAX_TITLE_LENGTH = 4_096;
  const MAX_URL_LENGTH = 65_536;
  const MAX_TAG_LENGTH = 100;
  const MAX_TAGS = 64;
  const MAX_KEYWORD_LENGTH = 100;
  const MAX_EXISTING_KEYWORD_LENGTH = 1_000;
  const MAX_GUIDS = 5_000;
  const MAX_NEW_BOOKMARKS = 500;
  const MAX_FAVICON_URLS = 64;
  // Places keeps an icon to 64 KB; a data URL is a third longer. Anything bigger is dropped.
  const MAX_FAVICON_DATA_URL_LENGTH = 128 * 1024;
  // Removed bookmarks whose charset and keywords are kept for an undo, oldest dropped first.
  const MAX_REMEMBERED = 10_000;
  // More bookmark additions than ADDED_BURST within ADDED_BURST_MS are read back with the whole
  // tree: tools gets one `resync` instead of a lookup per bookmark. An undo of a large removal
  // notifies one bookmark at a time (createItemsFromBookmarksTree), a paste one per transaction,
  // and insertTree (a migration) all at once, so additions are counted across notifications. The
  // lookups resume once additions pause for ADDED_QUIET_MS.
  const ADDED_BURST = 50;
  const ADDED_BURST_MS = 500;
  const ADDED_QUIET_MS = 500;

  const DEFAULT_LOCATION_PREF = 'browser.bookmarks.defaultLocation';
  const MOBILE_PREF = 'browser.bookmarks.showMobileBookmarks';
  const WARN_ON_OPEN_PREF = 'browser.tabs.warnOnOpen';
  const MAX_OPEN_PREF = 'browser.tabs.maxOpenBeforeWarn';
  const RESTORE_TOPICS = new Map([
    ['bookmarks-restore-begin', 'begin'],
    ['bookmarks-restore-success', 'success'],
    ['bookmarks-restore-failed', 'failed'],
  ]);
  const PLACES_EVENT_TYPES = [
    'bookmark-added',
    'bookmark-guid-changed',
    'bookmark-tags-changed',
    'bookmark-keyword-changed',
    'favicon-changed',
    'bookmark-time-changed',
    'page-visited',
    'page-removed',
    'history-cleared',
  ];

  // The visit count and last visit of bookmarked pages: one read of the pages the bookmarks
  // point at (tag entries point at the same pages). Dates are microseconds.
  const VISITS_SQL = `
    SELECT h.url, h.visit_count, h.last_visit_date
    FROM moz_places h
    WHERE h.id IN (SELECT fk FROM moz_bookmarks WHERE type = 1)
      AND (h.visit_count > 0 OR h.last_visit_date NOT NULL)`;
  const VISITS_OF_URLS_SQL = `
    SELECT h.url, h.visit_count, h.last_visit_date
    FROM moz_places h
    WHERE h.url_hash IN (SELECT hash(value) FROM carray(:urls))
      AND h.url IN carray(:urls)`;

  const fail = (message) => {
    throw new ExtensionError(`bentoPlaces: ${message}`);
  };

  // --- Input checks ------------------------------------------------------------------------

  const isGuid = (value) => typeof value === 'string' && lazy.PlacesUtils.isValidGuid(value);

  function requireGuid(value, what = 'guid') {
    if (!isGuid(value)) fail(`${what} is not a valid GUID`);
    return value;
  }

  function requireGuids(value, max, what = 'guids') {
    if (!Array.isArray(value) || value.length > max)
      fail(`${what} must be an array of at most ${max}`);
    for (const guid of value) requireGuid(guid, what);
    return value;
  }

  function requireTitle(value) {
    if (typeof value !== 'string' || value.length > MAX_TITLE_LENGTH) {
      fail(`title must be a string of at most ${MAX_TITLE_LENGTH} characters`);
    }
    return value;
  }

  // A URL as Places stores it: anything that parses, bookmarklets and place: queries included.
  function requireUrl(url) {
    if (typeof url !== 'string' || !url || url.length > MAX_URL_LENGTH) {
      fail(`url must be a string of 1 to ${MAX_URL_LENGTH} characters`);
    }
    try {
      return new URL(url).href;
    } catch {
      return fail('url is not a valid URL');
    }
  }

  function requireUrls(value) {
    if (!Array.isArray(value) || !value.length || value.length > MAX_GUIDS) {
      fail(`urls must be an array of 1 to ${MAX_GUIDS}`);
    }
    return value.map(requireUrl);
  }

  function requireIndex(value) {
    if (value == null) return -1;
    if (!Number.isInteger(value) || value < -1) fail('index must be -1 or a non-negative integer');
    return value;
  }

  // Tags as Firefox stores them: trimmed, 1 to 100 characters, no comma (its own UI splits a
  // tag list on commas). Repeats that differ only in case collapse to the first.
  function normalizeTags(value, { allowEmpty = true } = {}) {
    if (!Array.isArray(value) || value.length > MAX_TAGS || (!allowEmpty && !value.length)) {
      fail(`tags must be an array of ${allowEmpty ? 0 : 1} to ${MAX_TAGS}`);
    }
    const seen = new Set();
    const tags = [];
    for (const raw of value) {
      const tag = normalizeTag(raw);
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
    }
    return tags;
  }

  function normalizeTag(raw) {
    const tag = typeof raw === 'string' ? raw.trim() : '';
    if (!tag || tag.length > MAX_TAG_LENGTH || tag.includes(',')) {
      fail(`a tag must be 1 to ${MAX_TAG_LENGTH} characters with no comma`);
    }
    return tag;
  }

  function normalizeKeyword(value, max = MAX_KEYWORD_LENGTH) {
    const keyword = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!keyword || keyword.length > max) fail(`keyword must be 1 to ${max} characters`);
    return keyword;
  }

  // Places' comma-separated tag list as an array.
  const splitTags = (csv) =>
    (csv ?? '')
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);

  const hrefOf = (url) => (typeof url === 'string' ? url : url?.href);

  // Every keyword of a URL, in the order Places lists them (oldest first). Keywords are cached
  // by Places, so this reads no database.
  async function keywordsOf(url) {
    const found = [];
    await lazy.PlacesUtils.keywords.fetch({ url }, (entry) => {
      found.push(
        entry.postData
          ? { keyword: entry.keyword, postData: entry.postData }
          : { keyword: entry.keyword },
      );
    });
    return found;
  }

  // --- Tree --------------------------------------------------------------------------------

  const placesTypeOf = () => ({
    [lazy.PlacesUtils.TYPE_X_MOZ_PLACE]: 'bookmark',
    [lazy.PlacesUtils.TYPE_X_MOZ_PLACE_CONTAINER]: 'folder',
    [lazy.PlacesUtils.TYPE_X_MOZ_PLACE_SEPARATOR]: 'separator',
  });

  // Root titles in the database are not localized ("toolbar", "menu"); the UI string is.
  function titleOf(item) {
    const title = item.title ?? '';
    const { bookmarks } = lazy.PlacesUtils;
    if (!bookmarks.userContentRoots.includes(item.guid)) return title;
    try {
      return bookmarks.getLocalizedTitle({ guid: item.guid, title });
    } catch {
      return title;
    }
  }

  // One promiseBookmarksTree item as a PlacesNode. Dates there are microseconds. Tags arrive as
  // one comma-separated string, which is why a tag cannot contain a comma. The item carries only
  // the URL's first keyword; getTree adds the others.
  function nodeOf(item, parentGuid, types) {
    const type = types[item.type];
    if (!type) return null;
    const node = {
      guid: item.guid,
      parentGuid,
      index: item.index ?? 0,
      type,
      title: type === 'separator' ? '' : titleOf(item),
      dateAdded: Math.trunc((item.dateAdded ?? 0) / 1000),
      lastModified: Math.trunc((item.lastModified ?? 0) / 1000),
    };
    if (type === 'bookmark') {
      if (!item.uri) return null;
      node.url = item.uri;
      const tags = splitTags(item.tags);
      if (tags.length) node.tags = tags;
      if (item.keyword) node.keyword = item.keyword;
      if (item.charset) node.charset = item.charset;
    }
    return node;
  }

  // The whole tree under the root, flattened. The tags root is not part of it.
  function flattenTree(root) {
    const types = placesTypeOf();
    const nodes = [];
    const stack = [{ item: root, parentGuid: null }];
    while (stack.length) {
      const { item, parentGuid } = stack.pop();
      const node = nodeOf(item, parentGuid, types);
      if (!node) continue;
      nodes.push(node);
      const children = item.children ?? [];
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push({ item: children[i], parentGuid: item.guid });
      }
    }
    return nodes;
  }

  // Gives each bookmark with a keyword the URL's full list: one cache lookup per such URL.
  async function addKeywords(nodes) {
    const byUrl = new Map();
    for (const node of nodes) {
      if (!node.keyword) continue;
      if (!byUrl.has(node.url)) byUrl.set(node.url, keywordsOf(node.url));
      node.keywords = [...(await byUrl.get(node.url))];
      if (node.keywords.length) node.keyword = node.keywords[0].keyword;
      else {
        delete node.keyword;
        delete node.keywords;
      }
    }
  }

  const readBoolPref = (name, fallback) => {
    try {
      return Services.prefs.getBoolPref(name, fallback);
    } catch {
      return fallback;
    }
  };

  const readIntPref = (name, fallback) => {
    try {
      return Services.prefs.getIntPref(name, fallback);
    } catch {
      return fallback;
    }
  };

  // --- Default save folder -----------------------------------------------------------------

  // PlacesUIUtils.defaultParentGuid (browser/components/places/PlacesUIUtils.sys.mjs), which the
  // native star panel and the Library use: an empty pref is the toolbar, "toolbar", "menu" and
  // "unfiled" name those roots, anything else is a GUID that must exist, and a missing or
  // malformed one falls back to the toolbar.
  async function readDefaultFolder() {
    const { bookmarks } = lazy.PlacesUtils;
    let pref = '';
    try {
      pref = Services.prefs.getStringPref(DEFAULT_LOCATION_PREF, '');
    } catch {
      // A pref of another type reads as unset, as it does for Firefox's own getter.
    }
    if (!pref) return bookmarks.toolbarGuid;
    if (['toolbar', 'menu', 'unfiled'].includes(pref)) return bookmarks[`${pref}Guid`];
    try {
      const found = await bookmarks.fetch({ guid: pref });
      return found.guid;
    } catch {
      return bookmarks.toolbarGuid;
    }
  }

  async function setDefaultFolder(guid) {
    const { bookmarks } = lazy.PlacesUtils;
    requireGuid(guid);
    // Firefox never stores the mobile root as the default location (StarUI), and the other
    // roots above the user's folders are not places to save to.
    if (
      guid === bookmarks.mobileGuid ||
      guid === bookmarks.rootGuid ||
      guid === bookmarks.tagsGuid
    ) {
      fail('that folder cannot be the default folder');
    }
    const folder = await bookmarks.fetch({ guid });
    if (folder?.type !== bookmarks.TYPE_FOLDER)
      fail('the default folder must be an existing folder');
    if (folder.parentGuid === bookmarks.tagsGuid) fail('a tag cannot be the default folder');
    Services.prefs.setStringPref(DEFAULT_LOCATION_PREF, guid);
  }

  // --- Edits on the shared undo stack ------------------------------------------------------
  //
  // Every write is a PlacesTransactions transaction, or one batch of them, so it is one step of
  // the undo stack the Library's Undo and Redo use. A single transaction rejects when it fails; a
  // batch logs a failed member and goes on, so only a missing creation result shows a failure.

  const PT = () => lazy.PlacesTransactions;

  // One step: a single transaction, or a batch when there are several.
  async function transact(transactions, name) {
    if (!transactions.length) return [];
    if (transactions.length === 1) return [await transactions[0].transact()];
    return PT().batch(transactions, name);
  }

  // The tags root and the tag folders in it hold Places' tag entries: a node put there would be a
  // tag, not a bookmark. A parent Places does not know is left for the transaction to refuse.
  async function requireTarget(parentGuid) {
    const { bookmarks } = lazy.PlacesUtils;
    requireGuid(parentGuid, 'parentGuid');
    if (parentGuid === bookmarks.tagsGuid) fail('nothing can go into the tags folder');
    const folder = await bookmarks.fetch(parentGuid);
    if (folder?.parentGuid === bookmarks.tagsGuid) fail('nothing can go into a tag folder');
  }

  // The transaction that creates one node.
  function creation(info) {
    const parentGuid = requireGuid(info.parentGuid, 'parentGuid');
    const index = requireIndex(info.index);
    switch (info.type) {
      case 'bookmark': {
        const params = { parentGuid, index, url: requireUrl(info.url) };
        if (info.title != null) params.title = requireTitle(info.title);
        if (info.tags?.length) params.tags = info.tags;
        return PT().NewBookmark(params);
      }
      case 'folder':
        return PT().NewFolder({ parentGuid, index, title: requireTitle(info.title ?? '') });
      case 'separator':
        return PT().NewSeparator({ parentGuid, index });
      default:
        return fail('type is not a bookmark, folder or separator');
    }
  }

  async function createNode(raw) {
    if (!raw || typeof raw !== 'object') fail('info must be an object');
    const tags = raw.tags == null ? undefined : normalizeTags(raw.tags);
    const keyword = raw.keyword == null ? undefined : normalizeKeyword(raw.keyword);
    if (raw.type !== 'bookmark' && (tags?.length || keyword))
      fail('only a bookmark has tags or a keyword');
    await requireTarget(raw.parentGuid);
    const created = creation({ ...raw, tags });
    if (!keyword) return created.transact();
    // Places keeps one keyword per URL and POST data, so a new keyword replaces the URL's keyword
    // without POST data. Naming that one as oldKeyword makes the undo put it back.
    const replaced = (await keywordsOf(requireUrl(raw.url))).find((entry) => !entry.postData);
    if (replaced?.keyword === keyword) return created.transact();
    const edit = replaced ? { keyword, oldKeyword: replaced.keyword } : { keyword };
    const [guid] = await PT().batch(
      [created, (results) => PT().EditKeyword({ guid: results[0], ...edit })],
      'bento-create',
    );
    return guid ?? fail('the bookmark could not be created');
  }

  // Several bookmarks in one folder as one step, in order from `index` (-1 appends). Resolves to
  // one GUID per item, null for one that failed.
  async function createBookmarks(parentGuid, index, items) {
    if (!Array.isArray(items) || !items.length || items.length > MAX_NEW_BOOKMARKS) {
      fail(`items must be an array of 1 to ${MAX_NEW_BOOKMARKS}`);
    }
    const from = requireIndex(index);
    await requireTarget(parentGuid);
    const transactions = items.map((item, at) =>
      creation({
        type: 'bookmark',
        parentGuid,
        index: from === -1 ? -1 : from + at,
        title: item?.title,
        url: item?.url,
      }),
    );
    const results = await transact(transactions, 'bento-save-tabs');
    return results.map((guid) => (isGuid(guid) ? guid : null));
  }

  async function editNode(guid, changes) {
    requireGuid(guid);
    const transactions = [];
    if (changes?.title != null) {
      transactions.push(PT().EditTitle({ guid, title: requireTitle(changes.title) }));
    }
    if (changes?.url != null)
      transactions.push(PT().EditUrl({ guid, url: requireUrl(changes.url) }));
    await transact(transactions, 'bento-edit');
  }

  // What removed bookmarks had that Places' undo of the removal does not put back, by GUID: the
  // page's charset (expiration drops an orphaned page, and Places' undo ignores charsets) and
  // every keyword of the URL (removing a URL's last bookmark removes them all, and the tree the
  // undo rebuilds from carries only the first).
  const removedExtras = new Map();

  async function rememberRemoved(item) {
    const pending = [item];
    for (let next = pending.pop(); next; next = pending.pop()) {
      if (next.uri && (next.charset || next.keyword)) {
        const extras = { url: next.uri };
        if (next.charset) extras.charset = next.charset;
        if (next.keyword) extras.keywords = await keywordsOf(next.uri);
        removedExtras.delete(next.guid);
        removedExtras.set(next.guid, extras);
        if (removedExtras.size > MAX_REMEMBERED) {
          removedExtras.delete(removedExtras.keys().next().value);
        }
      }
      pending.push(...(next.children ?? []));
    }
  }

  // Runs one write and names the undo step it added, read straight after the transaction: null
  // when the top step is still the one before (nothing was added, or a batch whose first member
  // failed joined the step below).
  async function newStep(write) {
    const before = PT().topUndoEntry;
    const result = await write();
    const top = PT().topUndoEntry;
    return { result, undoId: top && top !== before ? entryId(top) : null };
  }

  // Resolves to the id of the removal's undo step, or null.
  async function removeNodes(guids) {
    requireGuids(guids, MAX_GUIDS);
    if (!guids.length) return null;
    for (const guid of guids) {
      try {
        await rememberRemoved(await lazy.PlacesUtils.promiseBookmarksTree(guid));
      } catch {
        // Nothing to remember; Remove reports a missing node itself.
      }
    }
    const { undoId } = await newStep(() => PT().Remove({ guids }).transact());
    return undoId;
  }

  // `index` is the drop slot in the target folder as it is before the move, the way the Library
  // drops; -1 appends.
  async function moveNodes(guids, parentGuid, index) {
    requireGuids(guids, MAX_GUIDS);
    await requireTarget(parentGuid);
    if (!guids.length) return;
    await PT()
      .Move({ guids, newParentGuid: parentGuid, newIndex: requireIndex(index) })
      .transact();
  }

  // Replaces the tags of a URL as one step: the ones it loses, then the ones it gains. A tag
  // that differs only in case is added again: tagging renames the tag to the new casing.
  async function setTags(url, rawTags) {
    const href = requireUrl(url);
    const wanted = normalizeTags(rawTags);
    const current = lazy.PlacesUtils.tagging.getTagsForURI(Services.io.newURI(href));
    const wantedKeys = new Set(wanted.map((tag) => tag.toLowerCase()));
    const remove = current.filter((tag) => !wantedKeys.has(tag.toLowerCase()));
    const add = wanted.filter((tag) => !current.includes(tag));
    const transactions = [];
    if (remove.length) transactions.push(PT().Untag({ urls: [href], tags: remove }));
    if (add.length) transactions.push(PT().Tag({ urls: [href], tags: add }));
    await transact(transactions, 'bento-set-tags');
  }

  // Replaces one keyword of the bookmark's URL: `previous` when it is one of them, else adds one.
  // Places' EditKeyword keeps the replaced keyword's POST data; '' removes `previous`.
  async function setKeyword(guid, url, rawKeyword, rawPrevious) {
    requireGuid(guid);
    const href = requireUrl(url);
    const keyword = rawKeyword == null ? '' : normalizeKeyword(rawKeyword);
    let previous =
      rawPrevious == null ? '' : normalizeKeyword(rawPrevious, MAX_EXISTING_KEYWORD_LENGTH);
    if (previous) {
      // EditKeyword moves the new keyword to whatever URL `previous` names, so it must be this one.
      const entry = await lazy.PlacesUtils.keywords.fetch(previous);
      if (hrefOf(entry?.url) !== href) previous = '';
    }
    if (keyword === previous) return;
    const params = { guid, keyword };
    if (previous) params.oldKeyword = previous;
    await PT().EditKeyword(params).transact();
  }

  // A tag that changes only its case. RenameTag would tag every URL with the new name, which the
  // tagging service finds case-blind as the same tag (and retitles), then untag the old name;
  // Tag's undo untags what it counted as new, case-sensitively, so undoing it would untag the
  // first URL and keep the new case. Retitling the tag's folder is one step whose undo puts the
  // old title back; Places reports a tags change for every bookmark under it.
  async function recaseTag(oldTag, tag) {
    const { PlacesUtils } = lazy;
    const root = await PlacesUtils.promiseBookmarksTree(PlacesUtils.bookmarks.tagsGuid);
    const lower = oldTag.toLowerCase();
    const folder = (root?.children ?? []).find((child) => child.title?.toLowerCase() === lower);
    if (!folder) return;
    await PT().EditTitle({ guid: folder.guid, title: tag }).transact();
  }

  // Undo history entries keep their identity while they move between the undo and redo sides,
  // so a number per entry names one step.
  const entryIds = new WeakMap();
  let nextEntryId = 1;

  function entryId(entry) {
    if (!entry) return null;
    if (!entryIds.has(entry)) entryIds.set(entry, nextEntryId++);
    return entryIds.get(entry);
  }

  function undoState() {
    return {
      canUndo: Boolean(PT().topUndoEntry),
      canRedo: Boolean(PT().topRedoEntry),
      undoId: entryId(PT().topUndoEntry),
    };
  }

  // --- History of bookmarked pages ---------------------------------------------------------

  function visitOf(row) {
    const last = row.getResultByName('last_visit_date');
    return {
      url: row.getResultByName('url'),
      visitCount: row.getResultByName('visit_count') ?? 0,
      lastVisitDate: last ? Math.trunc(last / 1000) : null,
    };
  }

  async function getVisits(urls) {
    const db = await lazy.PlacesUtils.promiseDBConnection();
    if (urls == null) return (await db.executeCached(VISITS_SQL)).map(visitOf);
    if (!Array.isArray(urls) || urls.length > MAX_GUIDS) {
      fail(`urls must be an array of at most ${MAX_GUIDS}`);
    }
    if (!urls.length) return [];
    const rows = await db.executeCached(VISITS_OF_URLS_SQL, { urls: urls.map(requireUrl) });
    return rows.map(visitOf);
  }

  // --- Favicons ----------------------------------------------------------------------------

  async function faviconFor(url, width) {
    try {
      const favicon = await lazy.PlacesUtils.favicons.getFaviconForPage(
        Services.io.newURI(url),
        width,
      );
      const dataUrl = favicon?.dataURI?.spec ?? null;
      return {
        url,
        dataUrl: dataUrl && dataUrl.length <= MAX_FAVICON_DATA_URL_LENGTH ? dataUrl : null,
      };
    } catch {
      // A URL the icon service refuses, or a failed read, simply has no icon.
      return { url, dataUrl: null };
    }
  }

  async function getFavicons(urls, width) {
    if (!Array.isArray(urls) || urls.length > MAX_FAVICON_URLS) {
      fail(`urls must be an array of at most ${MAX_FAVICON_URLS}`);
    }
    if (width !== 16 && width !== 32) fail('width must be 16 or 32');
    for (const url of urls) {
      if (typeof url !== 'string' || !url || url.length > MAX_URL_LENGTH)
        fail('a url is not valid');
    }
    return Promise.all(urls.map((url) => faviconFor(url, width)));
  }

  // --- Changes Places reports that browser.bookmarks does not ------------------------------

  // One watch for the whole add-on, shared by every context that listens. It starts with the
  // first listener and stops with the last.
  const listeners = new Set();
  let watching = false;
  // Between the restore topics an import rewrites many bookmarks; tools reads the tree again
  // afterwards, so no per-bookmark lookups are made meanwhile.
  let restoring = false;
  // Payloads leave in the order Places reported them, also when one waits for a lookup.
  let queue = Promise.resolve();

  const emit = (payload) => {
    for (const fire of listeners) fire.async(payload).catch(() => {});
  };

  // Queues a payload, null, or a promise of one; a failed lookup sends nothing.
  const send = (payload) => {
    queue = queue
      .then(() => payload)
      .then(
        (value) => value && emit(value),
        () => {},
      );
  };

  async function charsetOf(url) {
    const { PlacesUtils } = lazy;
    const page = await PlacesUtils.history.fetch(url, { includeAnnotations: true });
    return page?.annotations?.get(PlacesUtils.CHARSET_ANNO) ?? null;
  }

  // Puts back what a removal remembered when an undo brings the bookmark back: the charset when
  // the page lost it, and each keyword that no URL holds now and whose POST data the URL has no
  // keyword for (Places would otherwise take it from the other URL, or drop the URL's other one).
  async function restoreRemoved(guid, url) {
    const { PlacesUtils } = lazy;
    const remembered = removedExtras.get(guid);
    removedExtras.delete(guid);
    if (remembered?.url !== url) return;
    if (remembered.charset && !(await charsetOf(url))) {
      await PlacesUtils.history.update({
        url,
        annotations: new Map([[PlacesUtils.CHARSET_ANNO, remembered.charset]]),
      });
    }
    for (const { keyword, postData } of remembered.keywords ?? []) {
      if (await PlacesUtils.keywords.fetch(keyword)) continue;
      const current = await keywordsOf(url);
      if (current.some((entry) => (entry.postData ?? '') === (postData ?? ''))) continue;
      await PlacesUtils.keywords.insert(postData ? { keyword, url, postData } : { keyword, url });
    }
  }

  // What a new or restored node carries beyond what browser.bookmarks reports: its modified time
  // (an undo restores the old one), and for a bookmark every keyword, the charset and the visits.
  async function addedOf(event) {
    const payload = { kind: 'added', guid: event.guid, dateAdded: event.dateAdded };
    const item = await lazy.PlacesUtils.bookmarks.fetch(event.guid);
    if (item?.lastModified) payload.lastModified = item.lastModified.getTime();
    if (event.itemType !== lazy.PlacesUtils.bookmarks.TYPE_BOOKMARK) return payload;
    payload.url = event.url;
    await restoreRemoved(event.guid, event.url);
    payload.keywords = await keywordsOf(event.url);
    const charset = await charsetOf(event.url);
    if (charset) payload.charset = charset;
    payload.visitCount = event.visitCount ?? 0;
    payload.lastVisitDate = event.lastVisitDate ?? null;
    return payload;
  }

  // Every keyword of the URL after one of them changed.
  async function keywordPayload(event) {
    return {
      kind: 'keyword',
      guid: event.guid,
      url: event.url,
      keywords: await keywordsOf(event.url),
    };
  }

  // What to send for one Places event. Nothing for the tag bookmarks Places keeps under its tags
  // root.
  function payloadsOf(event) {
    if (event.isTagging) return [];
    switch (event.type) {
      case 'bookmark-added': {
        if (restoring) return [];
        // Sync puts a new bookmark's tags here and sends no tags event for it. No lastModified:
        // creating the bookmark set it.
        const tags =
          event.itemType === lazy.PlacesUtils.bookmarks.TYPE_BOOKMARK ? splitTags(event.tags) : [];
        return [
          tags.length ? { kind: 'tags', guid: event.guid, url: event.url, tags } : null,
          addedOf(event),
        ];
      }
      case 'bookmark-guid-changed':
        // Sync deduplication gave an item a new GUID; tools reads the tree again.
        return [{ kind: 'resync' }];
      case 'bookmark-tags-changed':
        return [
          {
            kind: 'tags',
            guid: event.guid,
            url: event.url,
            tags: Array.from(event.tags),
            lastModified: event.lastModified,
          },
        ];
      case 'bookmark-keyword-changed':
        return [keywordPayload(event)];
      case 'favicon-changed':
        return [{ kind: 'favicon', url: event.url }];
      case 'bookmark-time-changed':
        return [
          {
            kind: 'time',
            guid: event.guid,
            dateAdded: event.dateAdded,
            lastModified: event.lastModified,
          },
        ];
      case 'page-visited':
        // Every visit, bookmarked or not; tools keeps those of bookmarked URLs.
        return [
          {
            kind: 'visit',
            url: event.url,
            visitCount: event.visitCount,
            lastVisitDate: event.visitTime,
          },
        ];
      case 'page-removed':
        return [{ kind: 'visitsChanged', url: event.url }];
      case 'history-cleared':
        return [{ kind: 'visitsChanged' }];
      default:
        return [];
    }
  }

  // The times of the latest additions (at most ADDED_BURST + 1), and whether a burst is on.
  const addedTimes = [];
  let addingMany = false;

  // Counts one addition and says whether it belongs to a burst; the first past the count sends the
  // resync. A pause ends the burst.
  function inAddedBurst() {
    const now = Date.now();
    const last = addedTimes.at(-1);
    if (last !== undefined && now - last > ADDED_QUIET_MS) {
      addingMany = false;
      addedTimes.length = 0;
    }
    addedTimes.push(now);
    if (addedTimes.length > ADDED_BURST + 1) addedTimes.shift();
    if (addingMany) return true;
    if (addedTimes.length > ADDED_BURST && now - addedTimes[0] <= ADDED_BURST_MS) {
      addingMany = true;
      send({ kind: 'resync' });
      return true;
    }
    return false;
  }

  const onPlacesEvents = (events) => {
    let resync = false;
    let cleared = false;
    for (const event of events) {
      if (event.type === 'bookmark-added' && !event.isTagging && !restoring && inAddedBurst()) {
        // What a removal remembered still goes back; the keyword events that causes keep tools'
        // read of the tree waiting until it is done.
        if (removedExtras.has(event.guid)) {
          send(restoreRemoved(event.guid, event.url).then(() => null));
        }
        continue;
      }
      for (const payload of payloadsOf(event)) {
        // One resync, and one history-wide visits change, per batch is enough.
        if (payload?.kind === 'resync') {
          if (resync) continue;
          resync = true;
        }
        if (payload?.kind === 'visitsChanged' && !payload.url) {
          if (cleared) continue;
          cleared = true;
        }
        send(payload);
      }
    }
  };

  // Imports and restores (HTML, JSON, backups) rewrite many bookmarks and say only when they
  // start and finish.
  const restoreObserver = {
    observe(_subject, topic) {
      const phase = RESTORE_TOPICS.get(topic);
      if (!phase) return;
      restoring = phase === 'begin';
      send({ kind: 'restore', phase });
    },
  };

  // Sync sets the pref that shows Mobile Bookmarks.
  const mobileObserver = {
    observe() {
      send({ kind: 'mobile', show: readBoolPref(MOBILE_PREF, false) });
    },
  };

  function startWatching() {
    if (watching) return;
    watching = true;
    lazy.PlacesUtils.observers.addListener(PLACES_EVENT_TYPES, onPlacesEvents);
    for (const topic of RESTORE_TOPICS.keys()) Services.obs.addObserver(restoreObserver, topic);
    Services.prefs.addObserver(MOBILE_PREF, mobileObserver);
  }

  function stopWatching() {
    if (!watching) return;
    watching = false;
    restoring = false;
    addingMany = false;
    addedTimes.length = 0;
    lazy.PlacesUtils.observers.removeListener(PLACES_EVENT_TYPES, onPlacesEvents);
    for (const topic of RESTORE_TOPICS.keys()) Services.obs.removeObserver(restoreObserver, topic);
    Services.prefs.removeObserver(MOBILE_PREF, mobileObserver);
  }

  // --- Clipboard ---------------------------------------------------------------------------
  //
  // Cut, copy and paste as the Library's controller does them
  // (browser/components/places/content/controller.js), so each side pastes what the other copied:
  // the same flavours in the same order, Firefox's own serialization (PlacesUtils.wrapNode), and
  // the action flavour last, "copy,<profile>" or "cut,<profile>". The first paste of a cut in the
  // same profile moves the nodes and leaves only a placeholder flavour, so a second paste finds
  // nothing. Pasting goes through PlacesUIUtils.handleTransferItems, the Library's own path: one
  // batch, so one undo step.

  const ACTION_FLAVOR = 'text/x-moz-place-action';
  const EMPTY_FLAVOR = 'text/x-moz-place-empty';
  // What a paste reads at most (UTF-16 code units); the Library has no cap.
  const MAX_CLIPBOARD_LENGTH = 16 * 1024 * 1024;
  // The Library's paste error lists at most 20 addresses, each cut to 100 characters.
  const MAX_INVALID_SHOWN = 20;
  const MAX_INVALID_LENGTH = 100;

  const kGlobalClipboard = () => Ci.nsIClipboard.kGlobalClipboard;
  // The Library tells its own cuts from another Firefox's by the profile folder's name.
  const profileName = () => Services.dirsvc.get('ProfD', Ci.nsIFile).leafName;

  function newTransferable() {
    const xferable = Cc['@mozilla.org/widget/transferable;1'].createInstance(Ci.nsITransferable);
    xferable.init(null);
    return xferable;
  }

  function addFlavor(xferable, type, data) {
    const string = Cc['@mozilla.org/supports-string;1'].createInstance(Ci.nsISupportsString);
    string.data = data;
    xferable.addDataFlavor(type);
    xferable.setTransferData(type, string);
  }

  // Every flavour the Library offers Paste for, Places' own first.
  const pasteableFlavors = () => {
    const PU = lazy.PlacesUtils;
    return [
      PU.TYPE_X_MOZ_PLACE_CONTAINER,
      PU.TYPE_X_MOZ_PLACE_SEPARATOR,
      PU.TYPE_X_MOZ_PLACE,
      PU.TYPE_X_MOZ_URL,
      PU.TYPE_PLAINTEXT,
    ];
  };

  // The owner of Bento's latest cut. Firefox calls LosingOwnership when anything else takes the
  // clipboard (another copy, a paste that moved the cut); tools then forgets the cut nodes.
  let cutOwner = null;

  function newCutOwner() {
    const owner = {
      QueryInterface: ChromeUtils.generateQI(['nsIClipboardOwner']),
      LosingOwnership() {
        if (cutOwner !== owner) return;
        cutOwner = null;
        send({ kind: 'clipboard' });
      },
    };
    return owner;
  }

  // Calls `use` with the history result node of every GUID, in order, from one query per parent
  // folder, and closes the queries afterwards.
  async function withResultNodes(guids, use) {
    const { PlacesUtils } = lazy;
    const { bookmarks } = PlacesUtils;
    const items = await Promise.all(guids.map((guid) => bookmarks.fetch(guid)));
    const folders = new Map();
    try {
      const nodes = items.map((item, at) => {
        if (!item) return fail('a node to copy does not exist');
        if (!item.parentGuid || item.parentGuid === bookmarks.rootGuid) {
          return fail('a root cannot be copied');
        }
        if (item.parentGuid === bookmarks.tagsGuid) fail('a tag folder cannot be copied');
        let folder = folders.get(item.parentGuid);
        if (!folder) {
          const { root } = PlacesUtils.getFolderContents(item.parentGuid, false, false);
          folder = { root, byGuid: new Map() };
          folders.set(item.parentGuid, folder);
          for (let i = 0; i < root.childCount; i++) {
            const child = root.getChild(i);
            folder.byGuid.set(child.bookmarkGuid, child);
          }
        }
        return folder.byGuid.get(guids[at]) ?? fail('a node to copy was not found in its folder');
      });
      return use(nodes);
    } finally {
      for (const { root } of folders.values()) root.containerOpen = false;
    }
  }

  // Puts the nodes on the clipboard as the Library's Copy or Cut does.
  async function copyNodes(guids, cut) {
    requireGuids(guids, MAX_GUIDS);
    if (!guids.length) fail('guids must not be empty');
    const PU = lazy.PlacesUtils;
    const xferable = newTransferable();
    await withResultNodes(guids, (nodes) => {
      for (const type of [
        PU.TYPE_X_MOZ_PLACE,
        PU.TYPE_X_MOZ_URL,
        PU.TYPE_HTML,
        PU.TYPE_PLAINTEXT,
      ]) {
        const glue = type === PU.TYPE_X_MOZ_PLACE ? ',' : PU.endl;
        addFlavor(xferable, type, nodes.map((node) => PU.wrapNode(node, type)).join(glue));
      }
    });
    addFlavor(xferable, ACTION_FLAVOR, `${cut ? 'cut' : 'copy'},${profileName()}`);
    // Set before the clipboard changes: the previous owner hears of the change and must not
    // report the new cut as lost.
    cutOwner = cut ? newCutOwner() : null;
    try {
      Services.clipboard.setData(xferable, cutOwner, kGlobalClipboard());
    } catch (err) {
      cutOwner = null;
      throw err;
    }
  }

  // "cut" only for a cut made in this profile; anything else pastes as a copy (the Library's
  // clipboardAction, except that an unknown action is a copy too).
  function clipboardAction() {
    try {
      const xferable = newTransferable();
      xferable.addDataFlavor(ACTION_FLAVOR);
      Services.clipboard.getData(xferable, kGlobalClipboard());
      const value = {};
      xferable.getTransferData(ACTION_FLAVOR, value);
      const [action, owner] = value.value.QueryInterface(Ci.nsISupportsString).data.split(',');
      return action === 'cut' && owner === profileName() ? 'cut' : 'copy';
    } catch {
      return 'copy';
    }
  }

  // After a cut is pasted: a placeholder flavour, since an empty transferable can crash.
  function clearClipboard() {
    const xferable = newTransferable();
    addFlavor(xferable, EMPTY_FLAVOR, '');
    Services.clipboard.setData(xferable, null, kGlobalClipboard());
  }

  const parses = (url) => {
    try {
      new URL(url);
      return true;
    } catch {
      return false;
    }
  };

  // One unwrapped clipboard item checked and rebuilt from the fields the Library's paste reads, or
  // null. The clipboard is anyone's: a Places item from another app is copied from its URL, never
  // moved, and a folder can only come from this Firefox session, by its GUID.
  function transferItemOf(raw) {
    const PU = lazy.PlacesUtils;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const { type } = raw;
    const item = { type };
    if (type === PU.TYPE_X_MOZ_PLACE || type === PU.TYPE_X_MOZ_URL) {
      if (typeof raw.uri !== 'string' || raw.uri.length > MAX_URL_LENGTH || !parses(raw.uri)) {
        return null;
      }
      item.uri = raw.uri;
    } else if (type !== PU.TYPE_X_MOZ_PLACE_CONTAINER && type !== PU.TYPE_X_MOZ_PLACE_SEPARATOR) {
      return null;
    }
    if (raw.title != null) {
      if (typeof raw.title !== 'string') return null;
      item.title = raw.title.slice(0, MAX_TITLE_LENGTH);
    }
    for (const key of ['itemGuid', 'parentGuid', 'concreteGuid', 'guid']) {
      if (isGuid(raw[key])) item[key] = raw[key];
    }
    if (typeof raw.instanceId === 'string') item.instanceId = raw.instanceId;
    if (
      type === PU.TYPE_X_MOZ_PLACE_CONTAINER &&
      (!item.itemGuid || item.instanceId !== PU.instanceId)
    ) {
      return null;
    }
    return item;
  }

  const shownInvalid = (text) => String(text ?? '').slice(0, MAX_INVALID_LENGTH);

  // The clipboard as checked transfer items, best flavour first, and what could not be read.
  function readClipboard() {
    const PU = lazy.PlacesUtils;
    const xferable = newTransferable();
    for (const type of [PU.TYPE_X_MOZ_PLACE, PU.TYPE_X_MOZ_URL, PU.TYPE_PLAINTEXT]) {
      xferable.addDataFlavor(type);
    }
    let blob;
    let type;
    try {
      Services.clipboard.getData(xferable, kGlobalClipboard());
      const data = {};
      const flavor = {};
      xferable.getAnyTransferData(flavor, data);
      blob = data.value.QueryInterface(Ci.nsISupportsString).data;
      type = flavor.value;
    } catch {
      // Nothing in a flavour paste reads.
      return { items: [], invalid: [] };
    }
    if (typeof blob !== 'string' || blob.length > MAX_CLIPBOARD_LENGTH) {
      return fail('the clipboard holds too much to paste');
    }
    let unwrapped;
    try {
      unwrapped = PU.unwrapNodes(blob, type);
    } catch {
      return fail('the clipboard holds no bookmarks');
    }
    const raw = Array.isArray(unwrapped?.validNodes) ? unwrapped.validNodes : [];
    if (raw.length > MAX_GUIDS) fail(`the clipboard holds more than ${MAX_GUIDS} items`);
    const items = [];
    const invalid = (Array.isArray(unwrapped?.invalidNodes) ? unwrapped.invalidNodes : []).map(
      (node) => shownInvalid(node?.uri),
    );
    for (const entry of raw) {
      const item = transferItemOf(entry);
      if (item) items.push(item);
      else invalid.push(shownInvalid(entry?.uri ?? entry?.title));
    }
    return { items, invalid: invalid.slice(0, MAX_INVALID_SHOWN) };
  }

  // Pastes into the folder at `index` (-1 appends). Resolves to the GUIDs pasted (copied, moved or
  // created), the addresses that could not be read, whether it was a cut, and the paste's undo
  // step (null without one).
  async function paste(parentGuid, rawIndex) {
    const { bookmarks } = lazy.PlacesUtils;
    requireGuid(parentGuid, 'parentGuid');
    const index = requireIndex(rawIndex);
    if (parentGuid === bookmarks.rootGuid || parentGuid === bookmarks.tagsGuid) {
      fail('nothing can be pasted there');
    }
    const folder = await bookmarks.fetch(parentGuid);
    if (folder?.type !== bookmarks.TYPE_FOLDER || folder.parentGuid === bookmarks.tagsGuid) {
      fail('the paste target must be an existing folder');
    }
    const action = clipboardAction();
    const { items, invalid } = readClipboard();
    if (!items.length) return { guids: [], invalid, cut: false, undoId: null };
    // A cut item without a GUID cannot move; the Library's Move would fail for every item.
    const cut = action === 'cut' && items.every((item) => item.itemGuid);
    const insertionPoint = { isTag: false, guid: parentGuid, getIndex: async () => index };
    const { result: pasted, undoId } = await newStep(() =>
      lazy.PlacesUIUtils.handleTransferItems(items, insertionPoint, !cut, null),
    );
    // A cut pastes once.
    if (cut) clearClipboard();
    return { guids: (pasted ?? []).filter(isGuid), invalid, cut, undoId };
  }

  function canPaste() {
    return Services.clipboard.hasDataMatchingFlavors(pasteableFlavors(), kGlobalClipboard());
  }

  // --- Files -------------------------------------------------------------------------------
  //
  // The Library's Import and Backup menu (browser/components/places/content/places.js): the same
  // dialogs, titles, filters and default names, and the same Firefox code reads and writes the
  // files (BookmarkHTMLUtils, BookmarkJSONUtils, PlacesBackups). Those parse a file (DOMParser,
  // JSON) and never run it. A path never leaves this file: each call picks its file and acts on
  // it, and a restore names an automatic backup by its file name only. An import or restore sends
  // the restore topics, which make tools read the whole tree again.

  const RESTORE_FILTER = '*.json;*.jsonlz4';
  // The largest file an import or restore reads.
  const MAX_IMPORT_BYTES = 256 * 1024 * 1024;
  let dialogOpen = false;

  // A string of the Library's prompts (browser/placesPrompts.ftl), '' when it cannot be read.
  function promptText(id) {
    try {
      return lazy.PlacesUIUtils.promptLocalization.formatValueSync(id) ?? '';
    } catch {
      return '';
    }
  }

  function browserWindow() {
    return (
      Services.wm.getMostRecentWindow('navigator:browser') ?? fail('no browser window is open')
    );
  }

  // Shows a file dialog over the front browser window, the one whose manager asked. Resolves to the
  // chosen file's path, null when cancelled, or 'busy' while another dialog is open.
  async function pickFile({ title, mode, filter, defaultString, defaultExtension, desktop }) {
    if (dialogOpen) return 'busy';
    const fp = Cc['@mozilla.org/filepicker;1'].createInstance(Ci.nsIFilePicker);
    fp.init(browserWindow().browsingContext, promptText(title), mode);
    if (filter === 'html') fp.appendFilters(Ci.nsIFilePicker.filterHTML);
    else {
      fp.appendFilter(promptText('places-bookmarks-restore-filter-name'), RESTORE_FILTER);
      if (mode === Ci.nsIFilePicker.modeOpen) fp.appendFilters(Ci.nsIFilePicker.filterAll);
    }
    if (defaultString) fp.defaultString = defaultString;
    if (defaultExtension) fp.defaultExtension = defaultExtension;
    if (desktop) fp.displayDirectory = Services.dirsvc.get('Desk', Ci.nsIFile);
    dialogOpen = true;
    try {
      const result = await new Promise((resolve) => fp.open(resolve));
      return result === Ci.nsIFilePicker.returnCancel || !fp.file ? null : fp.file.path;
    } finally {
      dialogOpen = false;
    }
  }

  // A file to import must be an existing regular file of a sane size.
  async function checkImportFile(path) {
    const info = await IOUtils.stat(path);
    if (info.type !== 'regular' || info.size > MAX_IMPORT_BYTES) {
      fail(`a file to import must be a regular file of at most ${MAX_IMPORT_BYTES} bytes`);
    }
  }

  // Runs a file operation after its dialog: 'done', or 'failed' when Firefox could not read or
  // write the file (logged).
  async function runOnFile(label, task) {
    try {
      await task();
      return 'done';
    } catch (err) {
      console.error(`bentoPlaces: ${label} failed:`, err);
      return 'failed';
    }
  }

  async function exportHtml() {
    const path = await pickFile({
      title: 'places-bookmarks-export',
      mode: Ci.nsIFilePicker.modeSave,
      filter: 'html',
      defaultString: 'bookmarks.html',
    });
    if (path === null) return 'cancelled';
    if (path === 'busy') return path;
    return runOnFile('export', () => lazy.BookmarkHTMLUtils.exportToFile(path));
  }

  async function importHtml() {
    const path = await pickFile({
      title: 'places-bookmarks-import',
      mode: Ci.nsIFilePicker.modeOpen,
      filter: 'html',
    });
    if (path === null) return 'cancelled';
    if (path === 'busy') return path;
    return runOnFile('import', async () => {
      await checkImportFile(path);
      await lazy.BookmarkHTMLUtils.importFromURL(PathUtils.toFileURI(path));
    });
  }

  async function backup() {
    const path = await pickFile({
      title: 'places-bookmarks-backup-title',
      mode: Ci.nsIFilePicker.modeSave,
      filter: 'json',
      defaultString: lazy.PlacesBackups.getFilenameForDate(),
      defaultExtension: 'json',
      desktop: true,
    });
    if (path === null) return 'cancelled';
    if (path === 'busy') return path;
    return runOnFile('backup', () => lazy.PlacesBackups.saveBookmarksToJSONFile(path));
  }

  // Replaces every bookmark with a JSON backup: the automatic backup named `backupName`, or a
  // file the user picks. Refused unless `confirmed` is true: the view asks first, as the Library's
  // "Revert Bookmarks" prompt does.
  async function restore(confirmed, backupName) {
    if (confirmed !== true) fail('a restore replaces every bookmark and must be confirmed');
    let path;
    if (backupName != null) {
      if (typeof backupName !== 'string' || !backupName || backupName.includes('/')) {
        fail('backup must be the file name of an automatic backup');
      }
      const files = await lazy.PlacesBackups.getBackupFiles();
      path = files.find((file) => PathUtils.filename(file) === backupName);
      if (!path) fail('there is no automatic backup of that name');
    } else {
      path = await pickFile({
        title: 'places-bookmarks-restore-title',
        mode: Ci.nsIFilePicker.modeOpen,
        filter: 'json',
        desktop: true,
      });
      if (path === null) return 'cancelled';
      if (path === 'busy') return path;
    }
    const lower = path.toLowerCase();
    if (!lower.endsWith('json') && !lower.endsWith('jsonlz4')) return 'unsupportedFile';
    return runOnFile('restore', async () => {
      await checkImportFile(path);
      await lazy.BookmarkJSONUtils.importFromFile(path, { replace: true });
      // Every step on the stack names nodes the restore replaced; undoing one would edit the new
      // tree. The Library's Undo shares the stack and loses it too.
      await PT().clearTransactionsHistory();
    });
  }

  // Firefox's automatic backups, newest first, as the Library's Restore menu lists them.
  async function listBackups() {
    const { PlacesBackups } = lazy;
    const files = await PlacesBackups.getBackupFiles();
    return Promise.all(
      files.map(async (file) => {
        const count = Number.parseInt(PlacesBackups.getBookmarkCountForFile(file) ?? '', 10);
        return {
          name: PathUtils.filename(file),
          date: PlacesBackups.getDateForFile(file).getTime(),
          count: Number.isFinite(count) ? count : null,
          size: (await IOUtils.stat(file)).size ?? 0,
        };
      }),
    );
  }

  function openMigrationWizard() {
    const { MigrationUtils } = lazy;
    MigrationUtils.showMigrationWizard(browserWindow(), {
      entrypoint: MigrationUtils.MIGRATION_ENTRYPOINTS.PLACES,
    });
  }

  global.bentoPlaces = class extends ExtensionAPI {
    onShutdown() {
      listeners.clear();
      stopWatching();
    }

    getAPI(context) {
      return {
        bentoPlaces: {
          // Every node under the root (the four roots and what they hold, never the tags root) as
          // a flat PlacesNode list, with the default save folder and whether Mobile Bookmarks
          // shows. One database read, plus the keyword cache.
          async getTree() {
            const root = await lazy.PlacesUtils.promiseBookmarksTree(
              lazy.PlacesUtils.bookmarks.rootGuid,
            );
            const nodes = flattenTree(root);
            await addKeywords(nodes);
            return {
              nodes,
              defaultFolderGuid: await readDefaultFolder(),
              showMobileRoot: readBoolPref(MOBILE_PREF, false),
            };
          },

          async fetchTags() {
            const tags = await lazy.PlacesUtils.bookmarks.fetchTags();
            return tags.map(({ name, count }) => ({ name, count }));
          },

          // { url, visitCount, lastVisitDate } of every bookmarked page with a visit, or of the
          // listed URLs that have a page. One database read.
          async getVisits(urls) {
            return getVisits(urls);
          },

          // Creates one node, with a bookmark's tags and keyword, as one undo step. Resolves to
          // the GUID Places gave it.
          async create(info) {
            return createNode(info);
          },

          // Creates bookmarks as one undo step; one GUID (or null) per item.
          async createBookmarks(parentGuid, index, items) {
            return createBookmarks(parentGuid, index, items);
          },

          // Title and URL of one node as one undo step. A new URL takes the old one's tags.
          async edit(guid, changes) {
            await editNode(guid, changes);
          },

          // A folder goes with everything in it. Resolves to the id of the removal's undo step
          // (null without one), read straight after it, for an undo of this removal only.
          async remove(guids) {
            return removeNodes(guids);
          },

          async move(guids, parentGuid, index) {
            await moveNodes(guids, parentGuid, index);
          },

          // Firefox's Sort by Name of one folder.
          async sortByName(guid) {
            requireGuid(guid);
            await PT().SortByName({ guid }).transact();
          },

          async setTags(url, tags) {
            await setTags(url, tags);
          },

          // Every listed URL must be bookmarked: Places makes a bookmark for one that is not.
          async tag(urls, tags) {
            await PT()
              .Tag({ urls: requireUrls(urls), tags: normalizeTags(tags, { allowEmpty: false }) })
              .transact();
          },

          async untag(urls, tags) {
            await PT()
              .Untag({ urls: requireUrls(urls), tags: normalizeTags(tags, { allowEmpty: false }) })
              .transact();
          },

          // A name another tag has merges the two.
          async renameTag(from, to) {
            const oldTag = normalizeTag(from);
            const tag = normalizeTag(to);
            if (oldTag === tag) return;
            if (oldTag.toLowerCase() === tag.toLowerCase()) await recaseTag(oldTag, tag);
            else await PT().RenameTag({ oldTag, tag }).transact();
          },

          // `keyword` null removes `previous`. Callers pass all four arguments: with fewer, the
          // schema would match a later optional parameter instead.
          async setKeyword(guid, url, keyword, previous) {
            await setKeyword(guid, url, keyword, previous);
          },

          // Undoes the top step. With `expectId`, only while that step is the top one. Resolves to
          // whether a step was undone.
          async undo(expectId) {
            const top = PT().topUndoEntry;
            if (!top || (expectId != null && entryId(top) !== expectId)) return false;
            await PT().undo();
            return true;
          },

          async redo() {
            if (!PT().topRedoEntry) return false;
            await PT().redo();
            return true;
          },

          // { canUndo, canRedo, undoId }: undoId names the top undo step, null without one.
          async getUndoState() {
            return undoState();
          },

          // { tags, keywords, charset? } of a URL as Places holds them now.
          async fetchUrlMeta(url) {
            const href = requireUrl(url);
            const meta = {
              tags: lazy.PlacesUtils.tagging.getTagsForURI(Services.io.newURI(href)),
              keywords: await keywordsOf(href),
            };
            const page = await lazy.PlacesUtils.history.fetch(href, { includeAnnotations: true });
            const charset = page?.annotations?.get(lazy.PlacesUtils.CHARSET_ANNO);
            if (charset) meta.charset = charset;
            return meta;
          },

          // { warnOnOpen, maxOpenBeforeWarn }: Firefox's open-many prompt prefs.
          async getOpenOptions() {
            return {
              warnOnOpen: readBoolPref(WARN_ON_OPEN_PREF, true),
              maxOpenBeforeWarn: readIntPref(MAX_OPEN_PREF, 15),
            };
          },

          async getDefaultFolder() {
            return readDefaultFolder();
          },

          async setDefaultFolder(guid) {
            await setDefaultFolder(guid);
          },

          // One { url, dataUrl } per requested URL, in order; dataUrl is null without an icon.
          async getFavicons(urls, width) {
            return getFavicons(urls, width);
          },

          // The Library's Copy, or Cut when `cut` is true. Roots are refused.
          async copy(guids, cut) {
            await copyNodes(guids, cut === true);
          },

          // { guids, invalid, cut }: the Library's Paste into a folder, as one undo step.
          async paste(parentGuid, index) {
            return paste(parentGuid, index);
          },

          // Whether the clipboard holds a flavour Paste takes. Reads no contents.
          async canPaste() {
            return canPaste();
          },

          // Each resolves to 'done', 'cancelled', 'busy' (another dialog is open) or 'failed';
          // a restore also to 'unsupportedFile'.
          async exportHtml() {
            return exportHtml();
          },

          async importHtml() {
            return importHtml();
          },

          async backup() {
            return backup();
          },

          // Pass both: with one, the schema would match it to the other parameter.
          async restore(confirmed, backupName) {
            return restore(confirmed, backupName);
          },

          // [{ name, date, count, size }] newest first.
          async listBackups() {
            return listBackups();
          },

          async openMigrationWizard() {
            openMigrationWizard();
          },

          // Fires { kind, ... } for the changes browser.bookmarks does not report, in the order
          // Places reported them. Places listeners exist only while the extension listens.
          onChanged: new ExtensionCommon.EventManager({
            context,
            name: 'bentoPlaces.onChanged',
            register: (fire) => {
              listeners.add(fire);
              startWatching();
              return () => {
                listeners.delete(fire);
                if (!listeners.size) stopWatching();
              };
            },
          }).api(),
        },
      };
    }
  };
})(globalThis);
