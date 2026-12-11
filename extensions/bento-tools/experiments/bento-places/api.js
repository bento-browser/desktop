'use strict';

/* globals Cc, ChromeUtils, Ci, ExtensionAPI, ExtensionCommon, IOUtils, PathUtils, Services, XPCOMUtils */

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
    PrivateBrowsingUtils: 'resource://gre/modules/PrivateBrowsingUtils.sys.mjs',
  });
  // The ext-*.js sandbox an experiment runs in has none of the web globals (ExtensionCommon's
  // _createExtGlobal), so URL comes the way Firefox's own ext-toolkit.js gets it.
  XPCOMUtils.defineLazyGlobalGetters(lazy, ['URL']);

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
  // POST data Places stores with a keyword; a backup's longer value is not put back.
  const MAX_POST_DATA_LENGTH = 65_536;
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
  // Saved searches (place: queries) that name a tag, as PlacesTransactions' RenameTag finds them.
  const TAG_QUERIES_SQL = `
    SELECT h.url, b.guid, b.title
    FROM moz_places h
    JOIN moz_bookmarks b ON b.fk = h.id
    WHERE url_hash BETWEEN hash("place", "prefix_lo") AND hash("place", "prefix_hi")
      AND url LIKE :tagQuery`;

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
      return new lazy.URL(url).href;
    } catch {
      return fail('the address is not a valid URL');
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

  // Places reports a keyword change with the keyword as a ByteString (PlacesEvent.webidl), which
  // throws for a character above U+00FF after the keyword is written and before the undo step is
  // recorded. A new keyword is checked after lower-casing, which can add a character (İ).
  const isLatin1 = (text) => !/[\u0100-\uffff]/.test(text);

  function normalizeNewKeyword(value) {
    const keyword = normalizeKeyword(value);
    if (!isLatin1(keyword)) fail('a keyword can use only Latin-1 characters');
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
    const typed = raw.tags == null ? undefined : normalizeTags(raw.tags);
    const keyword = raw.keyword == null ? undefined : normalizeNewKeyword(raw.keyword);
    if (raw.type !== 'bookmark' && (typed?.length || keyword))
      fail('only a bookmark has tags or a keyword');
    await requireTarget(raw.parentGuid);
    // A tag other URLs carry keeps its spelling: the undo of a new bookmark tagged `WORK` would
    // otherwise untag the URLs that had `work`.
    const tags = typed?.length ? await storedSpellings(typed) : typed;
    const created = creation({ ...raw, tags });
    if (!keyword) return created.transact();
    const href = requireUrl(raw.url);
    // The address already has the keyword: the new bookmark shares it.
    if (await requireKeywordFree(keyword, href)) return created.transact();
    // Places keeps one keyword per URL and POST data, so a new keyword replaces the URL's keyword
    // without POST data. Naming that one as oldKeyword makes the undo put it back, which Places
    // cannot do for a keyword beyond Latin-1, so that one must go first, from the inspector.
    const replaced = (await keywordsOf(href)).find((entry) => !entry.postData);
    if (replaced && !isLatin1(replaced.keyword)) {
      fail(
        `the address has the keyword “${replaced.keyword}”, which Undo could not put back; remove it first`,
      );
    }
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

  // A new address moves the old one's keywords to it, and Places then deletes the keywords the new
  // address had (PlacesUtils.keywords.reassign); EditUrl's undo moves the keywords the new address
  // then holds back to the old one, its own included. So no address change may land on an address
  // that has keywords.
  async function requireNoKeywords(url) {
    if ((await keywordsOf(url)).length) {
      fail('that address has keywords of its own, which the change would move or delete');
    }
  }

  async function requireKeywordsKept(guid, url) {
    const item = await lazy.PlacesUtils.bookmarks.fetch(guid);
    const from = hrefOf(item?.url);
    if (!from || from === url) return;
    await requireNoKeywords(url);
  }

  // A keyword names one address. Giving it to `href` while another address has it would move it
  // there, and an undo would then delete it from both, so that is refused. Resolves to whether
  // `href` already has it.
  async function requireKeywordFree(keyword, href) {
    const holder = await lazy.PlacesUtils.keywords.fetch(keyword);
    if (!holder) return false;
    if (hrefOf(holder.url) !== href) {
      fail(`the keyword “${keyword}” belongs to another address; remove it there first`);
    }
    return true;
  }

  async function editNode(guid, changes) {
    requireGuid(guid);
    const transactions = [];
    if (changes?.title != null) {
      transactions.push(PT().EditTitle({ guid, title: requireTitle(changes.title) }));
    }
    if (changes?.url != null) {
      const url = requireUrl(changes.url);
      await requireKeywordsKept(guid, url);
      transactions.push(PT().EditUrl({ guid, url }));
    }
    await transact(transactions, 'bento-edit');
  }

  // What removed bookmarks had that Places' undo of the removal does not put back, by GUID: the
  // page's charset (expiration drops an orphaned page, and Places' undo ignores charsets) and
  // every keyword of the URL (removing a URL's last bookmark removes them all, and the tree the
  // undo rebuilds from carries only the first). Each record lives as long as the removal's undo
  // step: every undo of it (after any number of redos) puts the same things back, and the record
  // goes once the step has left the history and been collected. It is used only while its step is
  // the one being undone (the top undo or redo entry), so a later removal of the same bookmark,
  // Bento's or the Library's, never gets an older removal's keywords.
  const removedExtras = new Map();
  const stepGone = new FinalizationRegistry(({ guids, step }) => {
    for (const guid of guids) {
      if (removedExtras.get(guid)?.step === step) removedExtras.delete(guid);
    }
  });

  // The extras of every bookmark in a removed subtree by GUID, null for one with none.
  async function extrasOf(item, into) {
    const pending = [item];
    for (let next = pending.pop(); next; next = pending.pop()) {
      if (next.uri) {
        let extras = null;
        if (next.charset || next.keyword) {
          extras = { url: next.uri };
          if (next.charset) extras.charset = next.charset;
          if (next.keyword) extras.keywords = await keywordsOf(next.uri);
        }
        into.set(next.guid, extras);
      }
      pending.push(...(next.children ?? []));
    }
  }

  // Keeps the extras for the undo step `entry` (an undo history entry), and drops what an
  // earlier removal kept for the same bookmarks.
  function rememberRemoved(entry, extras) {
    const step = { entry: new WeakRef(entry) };
    const kept = [];
    for (const [guid, value] of extras) {
      if (!value) {
        removedExtras.delete(guid);
        continue;
      }
      removedExtras.set(guid, { ...value, step });
      kept.push(guid);
    }
    if (kept.length) stepGone.register(entry, { guids: kept, step });
  }

  // Runs one write and names the undo step it added, read straight after the transaction: null
  // when the top step is still the one before (nothing was added, or a batch whose first member
  // failed joined the step below).
  async function newStep(write) {
    const before = PT().topUndoEntry;
    const result = await write();
    const top = PT().topUndoEntry;
    const entry = top && top !== before ? top : null;
    return { result, entry, undoId: entryId(entry) };
  }

  // Resolves to the id of the removal's undo step, or null.
  async function removeNodes(guids) {
    requireGuids(guids, MAX_GUIDS);
    if (!guids.length) return null;
    const extras = new Map();
    for (const guid of guids) {
      try {
        await extrasOf(await lazy.PlacesUtils.promiseBookmarksTree(guid), extras);
      } catch {
        // Nothing to remember; Remove reports a missing node itself.
      }
    }
    const { entry, undoId } = await newStep(() => PT().Remove({ guids }).transact());
    if (entry) rememberRemoved(entry, extras);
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

  const lower = (tag) => tag.toLowerCase();

  // Each tag in the spelling Places already has for it. A tag is one name whatever its case:
  // tagging with another spelling retitles the tag for every URL, and Tag's undo, which compares
  // case-sensitively, would then untag a URL that had the tag before.
  async function storedSpellings(tags) {
    const known = await lazy.PlacesUtils.bookmarks.fetchTags();
    const byKey = new Map(known.map(({ name }) => [lower(name), name]));
    return tags.map((tag) => byKey.get(lower(tag)) ?? tag);
  }

  // A query parameter's value as Places' query parser reads it (NS_UnescapeURL: %XX only).
  function decodedParam(value) {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }

  // A place: query with every `tag` parameter that names `oldTag` in any case set to `tag`, or
  // null when it names none. The other parameters keep their text. Parsed by hand: the
  // experiment's global has no URLSearchParams.
  function retaggedQuery(href, oldTag, tag) {
    if (typeof href !== 'string' || !href.startsWith('place:')) return null;
    const key = lower(oldTag);
    let changed = false;
    const params = href.slice('place:'.length).split('&').map((param) => {
      const at = param.indexOf('=');
      if (param.slice(0, at) !== 'tag' || lower(decodedParam(param.slice(at + 1))) !== key) {
        return param;
      }
      changed = true;
      return `tag=${encodeURIComponent(tag)}`;
    });
    return changed ? `place:${params.join('&')}` : null;
  }

  // The edits that point every saved search naming `oldTag` (in any case) at `tag`, retitling one
  // titled with the tag as RenameTag does. RenameTag matches the exact spelling only, so a search
  // saved under an earlier case of the tag would keep naming a tag that no longer exists.
  async function queryRetags(oldTag, tag) {
    const db = await lazy.PlacesUtils.promiseDBConnection();
    const rows = await db.executeCached(TAG_QUERIES_SQL, { tagQuery: '%tag=%' });
    const transactions = [];
    for (const row of rows) {
      const url = retaggedQuery(row.getResultByName('url'), oldTag, tag);
      if (!url) continue;
      await requireNoKeywords(url);
      const guid = row.getResultByName('guid');
      transactions.push(PT().EditUrl({ guid, url }));
      if (lower(row.getResultByName('title') ?? '') === lower(oldTag)) {
        transactions.push(PT().EditTitle({ guid, title: tag }));
      }
    }
    return transactions;
  }

  // A tag that changes only its case. RenameTag would tag every URL with the new name, which the
  // tagging service finds case-blind as the same tag (and retitles), then untag the old name;
  // Tag's undo untags what it counted as new, case-sensitively, so undoing it would untag the
  // first URL and keep the new case. Retitling the tag's folder is undone by putting the old title
  // back; Places reports a tags change for every bookmark under it. The saved searches naming the
  // tag follow in the same step.
  async function recaseTransactions(oldTag, tag) {
    const { PlacesUtils } = lazy;
    const root = await PlacesUtils.promiseBookmarksTree(PlacesUtils.bookmarks.tagsGuid);
    const folder = (root?.children ?? []).find((child) => lower(child.title ?? '') === lower(oldTag));
    if (!folder) return [];
    return [PT().EditTitle({ guid: folder.guid, title: tag }), ...(await queryRetags(oldTag, tag))];
  }

  // Replaces the tags of a URL as one step: the ones it loses, a change of case of one it keeps,
  // then the ones it gains, in the spelling Places has for a tag other URLs carry.
  async function setTags(url, rawTags) {
    const href = requireUrl(url);
    const wanted = normalizeTags(rawTags);
    const current = lazy.PlacesUtils.tagging.getTagsForURI(Services.io.newURI(href));
    const currentByKey = new Map(current.map((tag) => [lower(tag), tag]));
    const wantedKeys = new Set(wanted.map(lower));
    const remove = current.filter((tag) => !wantedKeys.has(lower(tag)));
    const transactions = [];
    if (remove.length) transactions.push(PT().Untag({ urls: [href], tags: remove }));
    for (const tag of wanted) {
      const had = currentByKey.get(lower(tag));
      if (had && had !== tag) transactions.push(...(await recaseTransactions(had, tag)));
    }
    const add = await storedSpellings(wanted.filter((tag) => !currentByKey.has(lower(tag))));
    if (add.length) transactions.push(PT().Tag({ urls: [href], tags: add }));
    await transact(transactions, 'bento-set-tags');
  }

  // A name another tag has merges the two, under that tag's spelling.
  async function renameTag(from, to) {
    const oldTag = normalizeTag(from);
    const tag = normalizeTag(to);
    if (oldTag === tag) return;
    if (lower(oldTag) === lower(tag)) {
      await transact(await recaseTransactions(oldTag, tag), 'bento-rename-tag');
      return;
    }
    const [spelled] = await storedSpellings([tag]);
    // The searches first: RenameTag then finds none left to edit.
    const queries = await queryRetags(oldTag, spelled);
    await transact([...queries, PT().RenameTag({ oldTag, tag: spelled })], 'bento-rename-tag');
  }

  // Replaces one keyword of the bookmark's URL: `previous` when it is one of them, else adds one.
  // Places' EditKeyword keeps the replaced keyword's POST data; '' removes `previous`. `previous`
  // is not held to the rules for a new keyword, so one Places took before can still go.
  //
  // EditKeyword's undo puts `previous` back, and Places throws putting back a keyword beyond
  // Latin-1 (see isLatin1), which clears the whole undo history. Such a `previous` is removed
  // outside the step instead, so Undo skips it. Resolves to that keyword, for the view to say
  // Undo will not bring it back, or null.
  async function setKeyword(guid, url, rawKeyword, rawPrevious) {
    requireGuid(guid);
    const href = requireUrl(url);
    const keyword = rawKeyword == null ? '' : normalizeNewKeyword(rawKeyword);
    let previous =
      rawPrevious == null ? '' : normalizeKeyword(rawPrevious, MAX_EXISTING_KEYWORD_LENGTH);
    let entry = null;
    if (previous) {
      // EditKeyword moves the new keyword to whatever URL `previous` names, so it must be this one.
      entry = await lazy.PlacesUtils.keywords.fetch(previous);
      if (hrefOf(entry?.url) !== href) previous = '';
    }
    if (keyword === previous) return null;
    if (keyword && (await requireKeywordFree(keyword, href))) {
      fail(`the address already has the keyword “${keyword}”`);
    }
    if (previous && !isLatin1(previous)) {
      await lazy.PlacesUtils.keywords.remove(previous);
      if (keyword) {
        const params = { guid, keyword };
        if (entry.postData) params.postData = entry.postData;
        await PT().EditKeyword(params).transact();
      }
      return previous;
    }
    const params = { guid, keyword };
    if (previous) params.oldKeyword = previous;
    await PT().EditKeyword(params).transact();
    return null;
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

  // Puts a keyword back on a URL when no URL holds it now and the URL has no keyword for its POST
  // data (Places would otherwise take it from the other URL, or drop the URL's other one).
  // A keyword beyond Latin-1 is skipped: Places throws reporting it after writing it.
  async function putBackKeyword(url, { keyword, postData }) {
    const { keywords } = lazy.PlacesUtils;
    if (!isLatin1(keyword) || (await keywords.fetch(keyword))) return;
    const current = await keywordsOf(url);
    if (current.some((entry) => (entry.postData ?? '') === (postData ?? ''))) return;
    await keywords.insert(postData ? { keyword, url, postData } : { keyword, url });
  }

  // Puts back what a removal remembered when an undo brings the bookmark back: the charset when
  // the page lost it, and the keywords putBackKeyword allows. The record stays for the next undo
  // of the same step, after a redo.
  async function restoreRemoved(guid, url) {
    const { PlacesUtils } = lazy;
    const remembered = removedExtras.get(guid);
    if (remembered?.url !== url) return;
    const step = remembered.step.entry.deref();
    if (!step || (step !== PT().topUndoEntry && step !== PT().topRedoEntry)) return;
    if (remembered.charset && !(await charsetOf(url))) {
      await PlacesUtils.history.update({
        url,
        annotations: new Map([[PlacesUtils.CHARSET_ANNO, remembered.charset]]),
      });
    }
    for (const entry of remembered.keywords ?? []) await putBackKeyword(url, entry);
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

  // One read of the clipboard: every flavour of `types` it holds, read from the same snapshot, and
  // whether the clipboard still holds that snapshot (`valid`). Anything set since, by Bento, the
  // Library or another app, ends it, the same data again included. A plain getData fills only the
  // first flavour it finds, so separate reads could mix two clipboards. Null when it cannot be read.
  function clipboardSnapshot(types) {
    let snapshot;
    try {
      snapshot = Services.clipboard.getDataSnapshotSync(types, kGlobalClipboard());
    } catch {
      return null;
    }
    const held = new Set(snapshot.flavorList);
    return {
      // One flavour as text, null when the snapshot has none (or no longer holds).
      text(type) {
        if (!held.has(type)) return null;
        try {
          const xferable = newTransferable();
          xferable.addDataFlavor(type);
          snapshot.getDataSync(xferable);
          const value = {};
          xferable.getTransferData(type, value);
          return value.value.QueryInterface(Ci.nsISupportsString).data;
        } catch {
          return null;
        }
      },
      get valid() {
        return snapshot.valid;
      },
    };
  }

  // "cut" only for a cut made in this profile; anything else pastes as a copy (the Library's
  // clipboardAction, except that an unknown action is a copy too).
  function clipboardAction(snapshot) {
    const [action, owner] = (snapshot.text(ACTION_FLAVOR) ?? '').split(',');
    return action === 'cut' && owner === profileName() ? 'cut' : 'copy';
  }

  // After a cut is pasted: a placeholder flavour, since an empty transferable can crash.
  function clearClipboard() {
    const xferable = newTransferable();
    addFlavor(xferable, EMPTY_FLAVOR, '');
    Services.clipboard.setData(xferable, null, kGlobalClipboard());
  }

  const parses = (url) => {
    try {
      new lazy.URL(url);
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

  // The flavours a paste reads, best first.
  const readFlavors = () => {
    const PU = lazy.PlacesUtils;
    return [PU.TYPE_X_MOZ_PLACE, PU.TYPE_X_MOZ_URL, PU.TYPE_PLAINTEXT];
  };

  // The snapshot's best flavour as checked transfer items, and what could not be read.
  function readClipboard(snapshot) {
    const PU = lazy.PlacesUtils;
    let blob = null;
    let type;
    for (type of readFlavors()) {
      blob = snapshot.text(type);
      if (blob !== null) break;
    }
    // Nothing in a flavour paste reads.
    if (blob === null) return { items: [], invalid: [] };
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
  // created), the addresses that could not be read, whether it was a cut, whether that cut is now
  // off the clipboard (`cleared`), and the paste's undo step (null without one).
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
    const nothing = { guids: [], invalid: [], cut: false, cleared: false, undoId: null };
    const snapshot = clipboardSnapshot([ACTION_FLAVOR, ...readFlavors()]);
    if (!snapshot) return nothing;
    const action = clipboardAction(snapshot);
    const { items, invalid } = readClipboard(snapshot);
    if (!items.length) return { ...nothing, invalid };
    // A cut item without a GUID cannot move; the Library's Move would fail for every item.
    const cut = action === 'cut' && items.every((item) => item.itemGuid);
    const insertionPoint = { isTag: false, guid: parentGuid, getIndex: async () => index };
    const { result: pasted, undoId } = await newStep(() =>
      lazy.PlacesUIUtils.handleTransferItems(items, insertionPoint, !cut, null),
    );
    const guids = (pasted ?? []).filter(isGuid);
    // A cut pastes once: after it moved something, and only while the clipboard still holds the
    // snapshot it was read from (anything set during a slow paste stays, the same cut again too).
    const cleared = cut && guids.length > 0 && snapshot.valid;
    if (cleared) clearClipboard();
    return { guids, invalid, cut, cleared, undoId };
  }

  function canPaste() {
    return Services.clipboard.hasDataMatchingFlavors(pasteableFlavors(), kGlobalClipboard());
  }

  // --- Files -------------------------------------------------------------------------------
  //
  // The Library's Import and Backup menu (browser/components/places/content/places.js): the same
  // dialogs, titles, filters and default names, and the same Firefox code reads and writes the
  // files (BookmarkHTMLUtils, BookmarkJSONUtils, PlacesBackups). Those parse a file (DOMParser,
  // JSON) and never run it. A dialog belongs to the window that asked. A path never leaves this
  // file: a restore names an automatic backup by its file name, or a picked file by a one-use
  // token. An import or restore sends the restore topics, which make tools read the whole tree
  // again.

  const RESTORE_FILTER = '*.json;*.jsonlz4';
  // The largest file an import or restore reads.
  const MAX_IMPORT_BYTES = 256 * 1024 * 1024;
  // The most nodes a backup may hold, and the most extra keywords it may keep. A backup with more
  // keywords fails, and a file with more is not taken for a backup: none is dropped silently.
  const MAX_BACKUP_NODES = 1_000_000;
  const MAX_BACKUP_KEYWORDS = 100_000;
  // The roots a backup names by `root` when it has no GUID (BookmarkJSONUtils' fixupRootFolderGuid).
  const BACKUP_ROOT_NAMES = {
    bookmarksMenuFolder: 'menuGuid',
    unfiledBookmarksFolder: 'unfiledGuid',
    toolbarFolder: 'toolbarGuid',
    mobileFolder: 'mobileGuid',
  };
  let dialogOpen = false;
  // A restore replaces every bookmark; a second one waits for nothing and is refused.
  let replacing = false;

  // A string of the Library's prompts (browser/placesPrompts.ftl), '' when it cannot be read.
  function promptText(id) {
    try {
      return lazy.PlacesUIUtils.promptLocalization.formatValueSync(id) ?? '';
    } catch {
      return '';
    }
  }

  // The browser window of the WebExtension window id that asked. Never another one: a dialog or
  // wizard opened over the front window could land on a private window. A private window is
  // refused, as tools refuses its bookmarks actions.
  function windowOf(context, windowId) {
    if (!Number.isInteger(windowId)) fail('windowId must be a window id');
    let win;
    try {
      win = context.extension.windowManager.get(windowId, context).window;
    } catch {
      return fail('the window that asked is gone');
    }
    if (lazy.PrivateBrowsingUtils.isWindowPrivate(win)) fail('a private window cannot do this');
    return win;
  }

  // Shows a file dialog over `win`. Resolves to the chosen file's path, null when cancelled, or
  // 'busy' while another dialog is open.
  async function pickFile(win, { title, mode, filter, defaultString, defaultExtension, desktop }) {
    if (dialogOpen) return 'busy';
    const fp = Cc['@mozilla.org/filepicker;1'].createInstance(Ci.nsIFilePicker);
    fp.init(win.browsingContext, promptText(title), mode);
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

  async function exportHtml(win) {
    const path = await pickFile(win, {
      title: 'places-bookmarks-export',
      mode: Ci.nsIFilePicker.modeSave,
      filter: 'html',
      defaultString: 'bookmarks.html',
    });
    if (path === null) return 'cancelled';
    if (path === 'busy') return path;
    return runOnFile('export', () => lazy.BookmarkHTMLUtils.exportToFile(path));
  }

  async function importHtml(win) {
    const path = await pickFile(win, {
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

  // Every keyword of each URL in a backup's tree that has more than one. Firefox's JSON carries
  // one keyword per bookmark (PlacesUtils' tree reader takes the URL's first).
  async function extraKeywordsOf(root) {
    const urls = new Set();
    const pending = [root];
    for (let next = pending.pop(); next; next = pending.pop()) {
      if (typeof next.uri === 'string' && next.keyword) urls.add(next.uri);
      pending.push(...(next.children ?? []));
    }
    const found = [];
    for (const url of urls) {
      const keywords = await keywordsOf(url);
      if (keywords.length > 1) for (const entry of keywords) found.push({ url, ...entry });
    }
    return found;
  }

  // Turns Firefox's JSON backup at `path` (plain JSON, as Firefox writes it) into Bento's: every
  // keyword of a URL that has several kept under `bento.keywords` on the root object, which
  // BookmarkJSONUtils ignores (it reads only the root's children), so plain Firefox restores the
  // file as its own and a Bento restore puts the extra keywords back. A name ending in `jsonlz4` is
  // compressed, since Firefox and Bento decompress exactly those; anything else stays plain JSON.
  async function finishBackup(path) {
    const root = JSON.parse(await IOUtils.readUTF8(path));
    const keywords = await extraKeywordsOf(root);
    if (keywords.length > MAX_BACKUP_KEYWORDS) {
      fail(`a backup keeps at most ${MAX_BACKUP_KEYWORDS} extra keywords`);
    }
    const compress = path.endsWith('jsonlz4');
    if (!keywords.length && !compress) return;
    if (keywords.length) root.bento = { keywords };
    await IOUtils.writeUTF8(path, JSON.stringify(root), { compress, tmpPath: `${path}.tmp` });
  }

  // The Library's Backup: Firefox also keeps a compressed copy among its automatic backups.
  async function backup(win) {
    const path = await pickFile(win, {
      title: 'places-bookmarks-backup-title',
      mode: Ci.nsIFilePicker.modeSave,
      filter: 'json',
      defaultString: lazy.PlacesBackups.getFilenameForDate(),
      defaultExtension: 'json',
      desktop: true,
    });
    if (path === null) return 'cancelled';
    if (path === 'busy') return path;
    return runOnFile('backup', async () => {
      await lazy.PlacesBackups.saveBookmarksToJSONFile(path);
      await finishBackup(path);
    });
  }

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

  // The user root a top-level node of a backup restores into, as BookmarkJSONUtils resolves it.
  function backupRootGuid(node) {
    const { PlacesUtils } = lazy;
    const { bookmarks } = PlacesUtils;
    if (Array.isArray(node.annos) && node.annos.some((anno) => anno?.name === PlacesUtils.MOBILE_ROOT_ANNO)) {
      return bookmarks.mobileGuid;
    }
    if (node.guid) return node.guid;
    const name = BACKUP_ROOT_NAMES[node.root];
    return name ? bookmarks[name] : undefined;
  }

  // The bookmarks in parsed JSON that is a backup BookmarkJSONUtils restores, or -1 for anything
  // else: a backup is a root holding at least one of the four user roots, and under those only
  // folders, separators and bookmarks with an address. BookmarkJSONUtils removes every bookmark
  // first and skips what it does not recognise, so any other JSON file would erase the collection
  // and import nothing. An empty backup is one, with 0.
  function backupBookmarkCount(root) {
    const PU = lazy.PlacesUtils;
    if (!isObject(root) || !Array.isArray(root.children)) return -1;
    const extra = root.bento?.keywords;
    if (Array.isArray(extra) && extra.length > MAX_BACKUP_KEYWORDS) return -1;
    const roots = root.children.filter(
      (node) =>
        isObject(node) &&
        node.root !== 'tagsFolder' &&
        PU.bookmarks.userContentRoots.includes(backupRootGuid(node)),
    );
    if (!roots.length) return -1;
    const pending = [...roots];
    let seen = 0;
    let bookmarks = 0;
    while (pending.length) {
      const node = pending.pop();
      if (!isObject(node) || ++seen > MAX_BACKUP_NODES) return -1;
      if (node.type === PU.TYPE_X_MOZ_PLACE) {
        if (typeof node.uri !== 'string' || !parses(node.uri)) return -1;
        bookmarks++;
      } else if (
        node.type !== PU.TYPE_X_MOZ_PLACE_CONTAINER &&
        node.type !== PU.TYPE_X_MOZ_PLACE_SEPARATOR
      ) {
        return -1;
      }
      if (node.children === undefined) continue;
      if (!Array.isArray(node.children)) return -1;
      pending.push(...node.children);
    }
    return bookmarks;
  }

  const isBackupPath = (path) => /\.(json|jsonlz4)$/i.test(path);

  // A backup file as { text, root, bookmarks } (its JSON, parsed, and how many bookmarks it holds),
  // or null when it is not one. Read the way BookmarkJSONUtils reads it: decompressed only for the
  // exact `jsonlz4` ending. Rejects when the file cannot be read.
  async function readBackup(path) {
    await checkImportFile(path);
    const text = await IOUtils.readUTF8(path, { decompress: path.endsWith('jsonlz4') });
    let root;
    try {
      root = JSON.parse(text);
    } catch {
      return null;
    }
    const bookmarks = backupBookmarkCount(root);
    return bookmarks < 0 ? null : { text, root, bookmarks };
  }

  // One `bento.keywords` entry of a backup, checked as untrusted input, or null.
  function backupKeywordOf(entry) {
    if (!isObject(entry)) return null;
    let url;
    try {
      url = requireUrl(entry.url);
    } catch {
      return null;
    }
    const keyword = typeof entry.keyword === 'string' ? entry.keyword.trim().toLowerCase() : '';
    if (!keyword || keyword.length > MAX_EXISTING_KEYWORD_LENGTH || !isLatin1(keyword)) return null;
    const { postData } = entry;
    if (postData == null || postData === '') return { url, keyword };
    if (typeof postData !== 'string' || postData.length > MAX_POST_DATA_LENGTH) return null;
    return { url, keyword, postData };
  }

  // After a restore: the extra keywords a Bento backup kept, for URLs the restore bookmarked.
  async function putBackBackupKeywords(root) {
    const entries = root.bento?.keywords;
    if (!Array.isArray(entries)) return;
    for (const raw of entries) {
      const entry = backupKeywordOf(raw);
      if (!entry || !(await lazy.PlacesUtils.bookmarks.fetch({ url: entry.url }))) continue;
      await putBackKeyword(entry.url, entry);
    }
  }

  // The restore file the user picked, until the restore names it: one at a time, used once, and
  // only by the window that picked it.
  let picked = null;
  let nextPick = 1;

  // Shows the restore dialog and checks the file, so the question before the restore can name
  // it. Resolves to { outcome: 'picked', file: { token, name } } or another outcome.
  async function chooseRestoreFile(win, windowId) {
    const path = await pickFile(win, {
      title: 'places-bookmarks-restore-title',
      mode: Ci.nsIFilePicker.modeOpen,
      filter: 'json',
      desktop: true,
    });
    if (path === null) return { outcome: 'cancelled' };
    if (path === 'busy') return { outcome: path };
    if (!isBackupPath(path)) return { outcome: 'unsupportedFile' };
    try {
      if (!(await readBackup(path))) return { outcome: 'invalidFile' };
    } catch (err) {
      console.error('bentoPlaces: reading the restore file failed:', err);
      return { outcome: 'failed' };
    }
    picked = { token: `file-${nextPick++}`, path, windowId };
    return { outcome: 'picked', file: { token: picked.token, name: PathUtils.filename(path) } };
  }

  // Replaces every bookmark with a JSON backup: the automatic backup named `backupName`, or the
  // file `fileToken` names, picked by `windowId`. Refused unless `confirmed` is true: the view
  // asks first, as the Library's "Revert Bookmarks" prompt does. One restore at a time ('busy').
  async function restore(confirmed, backupName, fileToken, windowId) {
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
      if (typeof fileToken !== 'string' || picked?.token !== fileToken || picked.windowId !== windowId) {
        fail('that file was not picked for this restore');
      }
      path = picked.path;
      picked = null;
    }
    if (!isBackupPath(path)) return 'unsupportedFile';
    if (replacing) return 'busy';
    replacing = true;
    try {
      return await replaceWith(path);
    } finally {
      replacing = false;
    }
  }

  // Puts the extra keywords of a restored backup back; a failure there leaves the bookmarks.
  async function putBackKeywordsOf(root) {
    try {
      await putBackBackupKeywords(root);
    } catch (err) {
      console.error('bentoPlaces: putting back the keywords of a restore failed:', err);
    }
  }

  // The restore itself. The file is read once, checked, and imported from a copy of those bytes,
  // so what is restored is what was checked. Before anything is erased, the bookmarks there are
  // saved to a safety backup in the profile folder. BookmarkJSONUtils erases first and then can
  // skip every entry (a sole bookmark with a numeric title) or throw half way (tags that are an
  // array): when the import throws, or brings back no bookmark from a file that has some, the
  // safety backup goes back and the restore fails. The safety file is deleted once it is not
  // needed, and kept (and named in the Browser Console) if putting it back fails too.
  async function replaceWith(path) {
    let backup;
    try {
      backup = await readBackup(path);
    } catch (err) {
      console.error('bentoPlaces: reading the restore file failed:', err);
      return 'failed';
    }
    if (!backup) return 'invalidFile';
    const stamp = `${Date.now()}`;
    const staged = PathUtils.join(PathUtils.profileDir, `bento-restore-${stamp}.json`);
    const safety = PathUtils.join(PathUtils.profileDir, `bento-restore-safety-${stamp}.json`);
    const { BookmarkJSONUtils } = lazy;
    try {
      try {
        await IOUtils.writeUTF8(staged, backup.text);
        await BookmarkJSONUtils.exportToFile(safety);
        await finishBackup(safety);
      } catch (err) {
        console.error('bentoPlaces: preparing the restore failed, nothing was changed:', err);
        await IOUtils.remove(safety, { ignoreAbsent: true });
        return 'failed';
      }
      let restored = -1;
      try {
        restored = await BookmarkJSONUtils.importFromFile(staged, { replace: true });
      } catch (err) {
        console.error('bentoPlaces: the restore failed:', err);
      }
      // Erasing may have happened either way. Every step on the undo stack names nodes the
      // restore replaced; undoing one would edit the new tree. The Library's Undo loses it too.
      removedExtras.clear();
      await PT().clearTransactionsHistory();
      if (restored > 0 || (restored === 0 && backup.bookmarks === 0)) {
        await putBackKeywordsOf(backup.root);
        await IOUtils.remove(safety, { ignoreAbsent: true });
        return 'done';
      }
      try {
        await BookmarkJSONUtils.importFromFile(safety, { replace: true });
        await putBackKeywordsOf(JSON.parse(await IOUtils.readUTF8(safety)));
        await IOUtils.remove(safety, { ignoreAbsent: true });
        console.error('bentoPlaces: the restore brought back no bookmark; the bookmarks are as before');
      } catch (err) {
        console.error(`bentoPlaces: putting the bookmarks back failed; they are saved in ${safety}:`, err);
      }
      return 'failed';
    } finally {
      await IOUtils.remove(staged, { ignoreAbsent: true }).catch(() => {});
    }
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

  // As a dialog over the asking window's current tab (tabModal), never in about:preferences, which
  // Firefox opens in the most recent window: that could be a private one.
  function openMigrationWizard(win) {
    const { MigrationUtils } = lazy;
    MigrationUtils.showMigrationWizard(win, {
      entrypoint: MigrationUtils.MIGRATION_ENTRYPOINTS.PLACES,
      tabModal: true,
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

          // Every listed URL must be bookmarked: Places makes a bookmark for one that is not. A
          // tag takes the spelling Places has for it.
          async tag(urls, tags) {
            const named = await storedSpellings(normalizeTags(tags, { allowEmpty: false }));
            await PT().Tag({ urls: requireUrls(urls), tags: named }).transact();
          },

          async untag(urls, tags) {
            const named = await storedSpellings(normalizeTags(tags, { allowEmpty: false }));
            await PT().Untag({ urls: requireUrls(urls), tags: named }).transact();
          },

          // A name another tag has merges the two. Saved searches naming the tag follow.
          async renameTag(from, to) {
            await renameTag(from, to);
          },

          // `keyword` null removes `previous`. Callers pass all four arguments: with fewer, the
          // schema would match a later optional parameter instead. Resolves to a keyword the
          // change removed that Undo will not put back (one beyond Latin-1), or null. Refused for
          // a keyword another address has, or one this address has already.
          async setKeyword(guid, url, keyword, previous) {
            return setKeyword(guid, url, keyword, previous);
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

          // { guids, invalid, cut, cleared, undoId }: the Library's Paste into a folder, as one
          // undo step.
          async paste(parentGuid, index) {
            return paste(parentGuid, index);
          },

          // Whether the clipboard holds a flavour Paste takes. Reads no contents.
          async canPaste() {
            return canPaste();
          },

          // Each shows its dialog over the window `windowId` names and resolves to 'done',
          // 'cancelled', 'busy' (another dialog is open) or 'failed'; a restore also to
          // 'unsupportedFile' (not .json or .jsonlz4) or 'invalidFile' (not a bookmarks backup).
          async exportHtml(windowId) {
            return exportHtml(windowOf(context, windowId));
          },

          async importHtml(windowId) {
            return importHtml(windowOf(context, windowId));
          },

          async backup(windowId) {
            return backup(windowOf(context, windowId));
          },

          // { outcome, file?: { token, name } }: the file a restore will read, checked.
          async chooseRestoreFile(windowId) {
            return chooseRestoreFile(windowOf(context, windowId), windowId);
          },

          // Pass all four (null for one not used): with fewer, the schema would match them to
          // other parameters.
          async restore(confirmed, backupName, fileToken, windowId) {
            return restore(confirmed, backupName, fileToken, windowId);
          },

          // [{ name, date, count, size }] newest first.
          async listBackups() {
            return listBackups();
          },

          async openMigrationWizard(windowId) {
            openMigrationWizard(windowOf(context, windowId));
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
