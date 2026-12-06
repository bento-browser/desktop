'use strict';

/* globals ChromeUtils, ExtensionAPI, ExtensionCommon, Services */

// The experiments of one add-on load into one shared scope, where top-level const and let names
// collide, so this file keeps its names inside a function (as bento-tab-state does).
(function (global) {
  // Firefox's bookmarks (Places) as the Bookmarks manager needs them, for what the WebExtension
  // `bookmarks` API lacks: tags, every keyword, charsets, favicons as data, visit counts, the
  // default save folder, and edits that go on Firefox's shared undo stack (PlacesTransactions),
  // so Undo in the Library undoes a Bento edit and the other way round. Structure events (create,
  // remove, move, title, url) are not repeated here; tools takes them from `browser.bookmarks`,
  // and `bookmark-added` is read for what a new or restored bookmark carries beyond them.
  // Everything returned is plain JSON, and a GUID is the id of a node.
  const { ExtensionError } = ChromeUtils.importESModule(
    'resource://gre/modules/ExtensionUtils.sys.mjs',
  );
  const lazy = {};
  ChromeUtils.defineESModuleGetters(lazy, {
    PlacesUtils: 'resource://gre/modules/PlacesUtils.sys.mjs',
    PlacesTransactions: 'resource://gre/modules/PlacesTransactions.sys.mjs',
    ContextualIdentityService: 'resource://gre/modules/ContextualIdentityService.sys.mjs',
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
  // The charsets of removed bookmarks kept for an undo, oldest dropped first.
  const MAX_REMEMBERED_CHARSETS = 10_000;

  const DEFAULT_LOCATION_PREF = 'browser.bookmarks.defaultLocation';
  const MOBILE_PREF = 'browser.bookmarks.showMobileBookmarks';
  const WARN_ON_OPEN_PREF = 'browser.tabs.warnOnOpen';
  const MAX_OPEN_PREF = 'browser.tabs.maxOpenBeforeWarn';
  const CONTAINERS_PREF = 'privacy.userContext.enabled';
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
    const created = creation({ ...raw, tags });
    if (!keyword) return created.transact();
    const [guid] = await PT().batch(
      [created, (results) => PT().EditKeyword({ guid: results[0], keyword })],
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

  // The charsets removed bookmarks had, by GUID, so an undo that finds the page's charset gone
  // (expiration drops an orphaned page) can put it back. Places' own undo ignores charsets.
  const removedCharsets = new Map();

  function rememberCharsets(item) {
    const pending = [item];
    for (let next = pending.pop(); next; next = pending.pop()) {
      if (next.charset && next.uri) {
        removedCharsets.delete(next.guid);
        removedCharsets.set(next.guid, { url: next.uri, charset: next.charset });
        if (removedCharsets.size > MAX_REMEMBERED_CHARSETS) {
          removedCharsets.delete(removedCharsets.keys().next().value);
        }
      }
      pending.push(...(next.children ?? []));
    }
  }

  async function removeNodes(guids) {
    requireGuids(guids, MAX_GUIDS);
    if (!guids.length) return;
    for (const guid of guids) {
      try {
        rememberCharsets(await lazy.PlacesUtils.promiseBookmarksTree(guid));
      } catch {
        // Nothing to remember; Remove reports a missing node itself.
      }
    }
    await PT().Remove({ guids }).transact();
  }

  // `index` is the drop slot in the target folder as it is before the move, the way the Library
  // drops; -1 appends.
  async function moveNodes(guids, parentGuid, index) {
    requireGuids(guids, MAX_GUIDS);
    requireGuid(parentGuid, 'parentGuid');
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

  // --- Opening -----------------------------------------------------------------------------

  // Firefox's public containers when containers are on, as WebExtension cookie store ids.
  function containers() {
    if (!readBoolPref(CONTAINERS_PREF, false)) return [];
    const service = lazy.ContextualIdentityService;
    return service.getPublicIdentities().map((identity) => ({
      cookieStoreId: `firefox-container-${identity.userContextId}`,
      name: service.getUserContextLabel(identity.userContextId),
      color: identity.color ?? '',
      icon: identity.icon ?? '',
    }));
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

  // The page's charset, put back from what a removal remembered when an undo finds it gone.
  async function charsetOnAdd(guid, url) {
    const { PlacesUtils } = lazy;
    const page = await PlacesUtils.history.fetch(url, { includeAnnotations: true });
    let charset = page?.annotations?.get(PlacesUtils.CHARSET_ANNO) ?? null;
    const remembered = removedCharsets.get(guid);
    removedCharsets.delete(guid);
    if (!charset && remembered?.url === url) {
      await PlacesUtils.history.update({
        url,
        annotations: new Map([[PlacesUtils.CHARSET_ANNO, remembered.charset]]),
      });
      charset = remembered.charset;
    }
    return charset;
  }

  // What a new or restored node carries beyond what browser.bookmarks reports: its modified time
  // (an undo restores the old one), and for a bookmark every keyword, the charset and the visits.
  async function addedOf(event) {
    const payload = { kind: 'added', guid: event.guid, dateAdded: event.dateAdded };
    const item = await lazy.PlacesUtils.bookmarks.fetch(event.guid);
    if (item?.lastModified) payload.lastModified = item.lastModified.getTime();
    if (event.itemType !== lazy.PlacesUtils.bookmarks.TYPE_BOOKMARK) return payload;
    payload.url = event.url;
    payload.keywords = await keywordsOf(event.url);
    const charset = await charsetOnAdd(event.guid, event.url);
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

  const onPlacesEvents = (events) => {
    let resync = false;
    let cleared = false;
    for (const event of events) {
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
    lazy.PlacesUtils.observers.removeListener(PLACES_EVENT_TYPES, onPlacesEvents);
    for (const topic of RESTORE_TOPICS.keys()) Services.obs.removeObserver(restoreObserver, topic);
    Services.prefs.removeObserver(MOBILE_PREF, mobileObserver);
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

          // A folder goes with everything in it.
          async remove(guids) {
            await removeNodes(guids);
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
            await PT().RenameTag({ oldTag, tag }).transact();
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

          // { warnOnOpen, maxOpenBeforeWarn, containers }: Firefox's open-many prompt prefs and
          // its containers (empty while containers are off).
          async getOpenOptions() {
            return {
              warnOnOpen: readBoolPref(WARN_ON_OPEN_PREF, true),
              maxOpenBeforeWarn: readIntPref(MAX_OPEN_PREF, 15),
              containers: containers(),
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
