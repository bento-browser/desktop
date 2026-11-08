'use strict';

/* globals ChromeUtils, ExtensionAPI, ExtensionCommon, Services */

// The experiments of one add-on load into one shared scope, where top-level const and let names
// collide, so this file keeps its names inside a function (as bento-tab-state does).
(function (global) {
  // Firefox's bookmarks (Places) as the Bookmarks manager needs them, for what the WebExtension
  // `bookmarks` API lacks: tags, keywords, favicons as data, the default save folder, one-call
  // reads and moves, and restoring a deleted subtree with its GUIDs and dates. Structure events
  // (create, remove, move, title, url) are not repeated here; tools takes them from
  // `browser.bookmarks`. Everything returned is plain JSON, and a GUID is the id of a node.
  const { ExtensionError } = ChromeUtils.importESModule(
    'resource://gre/modules/ExtensionUtils.sys.mjs',
  );
  const lazy = {};
  ChromeUtils.defineESModuleGetters(lazy, {
    PlacesUtils: 'resource://gre/modules/PlacesUtils.sys.mjs',
  });

  // These caps repeat BOOKMARK_LIMITS in extensions/_shared/protocol.ts (this file cannot import
  // it); the wire validator holds callers to the same numbers.
  const MAX_TITLE_LENGTH = 4_096;
  const MAX_URL_LENGTH = 65_536;
  const MAX_TAG_LENGTH = 100;
  const MAX_TAGS = 64;
  const MAX_KEYWORD_LENGTH = 100;
  const MAX_GUIDS = 500;
  const MAX_RESTORE_NODES = 2_000;
  // A folder reordered in one call: the store sends every child.
  const MAX_REORDER_GUIDS = 20_000;
  const MAX_FAVICON_URLS = 64;
  // Places keeps an icon to 64 KB; a data URL is a third longer. Anything bigger is dropped.
  const MAX_FAVICON_DATA_URL_LENGTH = 128 * 1024;

  const DEFAULT_LOCATION_PREF = 'browser.bookmarks.defaultLocation';
  const RESTORE_TOPICS = new Map([
    ['bookmarks-restore-begin', 'begin'],
    ['bookmarks-restore-success', 'success'],
    ['bookmarks-restore-failed', 'failed'],
  ]);
  const PLACES_EVENT_TYPES = [
    'bookmark-tags-changed',
    'bookmark-keyword-changed',
    'favicon-changed',
    'bookmark-time-changed',
  ];
  const NODE_TYPES = ['bookmark', 'folder', 'separator'];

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

  // The nsIURI for a page URL: throws for anything Firefox cannot parse.
  function uriOf(url) {
    if (typeof url !== 'string' || !url || url.length > MAX_URL_LENGTH) {
      fail(`url must be a string of 1 to ${MAX_URL_LENGTH} characters`);
    }
    try {
      return Services.io.newURI(url);
    } catch {
      return fail('url is not a valid URL');
    }
  }

  // Tags as Firefox stores them: trimmed, 1 to 100 characters, no comma (its own UI splits a
  // tag list on commas). Repeats that differ only in case collapse to the first.
  function normalizeTags(value) {
    if (!Array.isArray(value) || value.length > MAX_TAGS)
      fail(`tags must be an array of at most ${MAX_TAGS}`);
    const seen = new Set();
    const tags = [];
    for (const raw of value) {
      const tag = typeof raw === 'string' ? raw.trim() : '';
      if (!tag || tag.length > MAX_TAG_LENGTH || tag.includes(',')) {
        fail(`a tag must be 1 to ${MAX_TAG_LENGTH} characters with no comma`);
      }
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      tags.push(tag);
    }
    return tags;
  }

  function normalizeKeyword(value) {
    const keyword = typeof value === 'string' ? value.trim().toLowerCase() : '';
    if (!keyword || keyword.length > MAX_KEYWORD_LENGTH) {
      fail(`keyword must be 1 to ${MAX_KEYWORD_LENGTH} characters`);
    }
    return keyword;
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
  // one comma-separated string, which is why a tag cannot contain a comma.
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
      const tags = (item.tags ?? '')
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean);
      if (tags.length) node.tags = tags;
      if (item.keyword) node.keyword = item.keyword;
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

  // --- Writes ------------------------------------------------------------------------------

  const placesInsertType = {
    bookmark: () => lazy.PlacesUtils.bookmarks.TYPE_BOOKMARK,
    folder: () => lazy.PlacesUtils.bookmarks.TYPE_FOLDER,
    separator: () => lazy.PlacesUtils.bookmarks.TYPE_SEPARATOR,
  };

  // What Bookmarks.insert takes for one node: a title only on bookmarks and folders, a URL only
  // on bookmarks. The schema hands an optional property that was left out over as null.
  function insertParams(info) {
    const type =
      placesInsertType[info.type]?.() ?? fail('type is not a bookmark, folder or separator');
    const params = { parentGuid: requireGuid(info.parentGuid, 'parentGuid'), type };
    if (info.guid != null) params.guid = requireGuid(info.guid);
    if (info.index != null) {
      if (!Number.isInteger(info.index) || info.index < 0)
        fail('index must be a non-negative integer');
      params.index = info.index;
    }
    if (info.type !== 'separator' && info.title != null) params.title = requireTitle(info.title);
    if (info.type === 'bookmark') params.url = uriOf(info.url).spec;
    return params;
  }

  // Tags and the keyword of one bookmark, applied after it exists.
  async function applyTagsAndKeyword(url, tags, keyword) {
    const { tagging, keywords } = lazy.PlacesUtils;
    if (tags?.length) tagging.tagURI(uriOf(url), tags);
    if (keyword) await keywords.insert({ keyword, url });
  }

  async function insertNode(raw) {
    if (!raw || typeof raw !== 'object') fail('info must be an object');
    const tags = raw.tags == null ? undefined : normalizeTags(raw.tags);
    const keyword = raw.keyword == null ? undefined : normalizeKeyword(raw.keyword);
    if (raw.type !== 'bookmark' && (tags?.length || keyword))
      fail('only a bookmark has tags or a keyword');
    const params = insertParams(raw);
    const created = await lazy.PlacesUtils.bookmarks.insert(params);
    await applyTagsAndKeyword(params.url, tags, keyword);
    return created.guid;
  }

  // The nodes to restore, checked and ordered so that every parent comes before its children and
  // siblings come in index order. A node whose parent is not in the list is a top-level node and
  // its parent must already exist.
  function planRestore(rawNodes) {
    if (!Array.isArray(rawNodes) || rawNodes.length > MAX_RESTORE_NODES) {
      fail(`nodes must be an array of at most ${MAX_RESTORE_NODES}`);
    }
    const byGuid = new Map();
    for (const raw of rawNodes) {
      if (!raw || typeof raw !== 'object') fail('a node must be an object');
      const node = {
        guid: requireGuid(raw.guid),
        parentGuid: requireGuid(raw.parentGuid, 'parentGuid'),
        index:
          Number.isInteger(raw.index) && raw.index >= 0
            ? raw.index
            : fail('index must be a non-negative integer'),
        type: NODE_TYPES.includes(raw.type)
          ? raw.type
          : fail('type is not a bookmark, folder or separator'),
        title: raw.type === 'separator' ? '' : requireTitle(raw.title ?? ''),
        dateAdded:
          Number.isFinite(raw.dateAdded) && raw.dateAdded >= 0
            ? raw.dateAdded
            : fail('dateAdded must be a time'),
        lastModified:
          Number.isFinite(raw.lastModified) && raw.lastModified >= 0
            ? raw.lastModified
            : fail('lastModified must be a time'),
      };
      if (node.type === 'bookmark') {
        node.url = uriOf(raw.url).spec;
        node.tags = raw.tags == null ? [] : normalizeTags(raw.tags);
        node.keyword = raw.keyword == null ? '' : normalizeKeyword(raw.keyword);
      } else if (raw.url != null || raw.tags?.length || raw.keyword) {
        fail('only a bookmark has a URL, tags or a keyword');
      }
      if (byGuid.has(node.guid)) fail('a GUID appears twice');
      byGuid.set(node.guid, node);
    }

    const childrenOf = new Map();
    const topLevel = [];
    for (const node of byGuid.values()) {
      const list = byGuid.has(node.parentGuid) ? (childrenOf.get(node.parentGuid) ?? []) : topLevel;
      list.push(node);
      if (list !== topLevel) childrenOf.set(node.parentGuid, list);
    }
    const byIndex = (a, b) => a.index - b.index;
    // Top-level nodes of one parent go back in ascending index order, so each lands where it was
    // once the ones before it are in place.
    topLevel.sort((a, b) =>
      a.parentGuid < b.parentGuid ? -1 : a.parentGuid > b.parentGuid ? 1 : a.index - b.index,
    );
    const ordered = [];
    const queue = [...topLevel];
    while (queue.length) {
      const node = queue.shift();
      ordered.push(node);
      queue.push(...(childrenOf.get(node.guid)?.sort(byIndex) ?? []));
    }
    // A cycle never reaches the top level, so some nodes stay unvisited.
    if (ordered.length !== byGuid.size) fail('nodes contain a cycle');
    return { ordered, childrenOf };
  }

  async function restoreNodes(rawNodes) {
    const { ordered, childrenOf } = planRestore(rawNodes);
    const { bookmarks, tagging } = lazy.PlacesUtils;
    for (const node of ordered) {
      const params = {
        guid: node.guid,
        parentGuid: node.parentGuid,
        index: node.index,
        type: placesInsertType[node.type](),
        dateAdded: new Date(node.dateAdded),
        lastModified: new Date(Math.max(node.lastModified, node.dateAdded)),
      };
      if (node.type !== 'separator') params.title = node.title;
      if (node.type === 'bookmark') params.url = node.url;
      await bookmarks.insert(params);
    }
    // Tags and keywords belong to a URL: once per URL, after every bookmark of it exists.
    const tagsByUrl = new Map();
    for (const node of ordered) {
      if (node.type !== 'bookmark') continue;
      if (node.tags.length) tagsByUrl.set(node.url, node.tags);
      if (node.keyword) await applyTagsAndKeyword(node.url, undefined, node.keyword);
    }
    for (const [url, tags] of tagsByUrl) tagging.tagURI(uriOf(url), tags);
    // Adding a child sets its folder's last modified time to the child's added time. Put the
    // folders that got children back.
    for (const node of ordered) {
      if (node.type !== 'folder' || !childrenOf.has(node.guid)) continue;
      await bookmarks.update({
        guid: node.guid,
        lastModified: new Date(Math.max(node.lastModified, node.dateAdded)),
      });
    }
  }

  async function setTags(url, rawTags) {
    const uri = uriOf(url);
    const wanted = normalizeTags(rawTags);
    const { tagging } = lazy.PlacesUtils;
    const current = tagging.getTagsForURI(uri);
    const wantedKeys = new Set(wanted.map((tag) => tag.toLowerCase()));
    const remove = current.filter((tag) => !wantedKeys.has(tag.toLowerCase()));
    // A tag that differs only in case is added again: tagURI renames the tag to the new casing.
    const add = wanted.filter((tag) => !current.includes(tag));
    if (remove.length) tagging.untagURI(uri, remove);
    if (add.length) tagging.tagURI(uri, add);
  }

  // A URL can carry several keywords when they differ by POST data. Only the plain ones (no POST
  // data) are managed here, and the URL ends up with exactly one.
  async function setKeyword(url, rawKeyword) {
    const { keywords } = lazy.PlacesUtils;
    uriOf(url);
    const keyword = rawKeyword == null ? null : normalizeKeyword(rawKeyword);
    const plain = [];
    await keywords.fetch({ url }, (entry) => {
      if (!entry.postData) plain.push(entry.keyword);
    });
    for (const old of plain) {
      if (old !== keyword) await keywords.remove(old);
    }
    if (keyword) await keywords.insert({ keyword, url });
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

  const emit = (payload) => {
    for (const fire of listeners) fire.async(payload).catch(() => {});
  };

  // A bookmark's event, or null for the tag bookmarks Places keeps under its tags root.
  function payloadOf(event) {
    switch (event.type) {
      case 'bookmark-tags-changed':
        if (event.isTagging) return null;
        return {
          kind: 'tags',
          guid: event.guid,
          url: event.url,
          tags: Array.from(event.tags),
          lastModified: event.lastModified,
        };
      case 'bookmark-keyword-changed':
        if (event.isTagging) return null;
        // '' when the keyword was removed.
        return { kind: 'keyword', guid: event.guid, url: event.url, keyword: event.keyword };
      case 'favicon-changed':
        return { kind: 'favicon', url: event.url };
      case 'bookmark-time-changed':
        if (event.isTagging) return null;
        return {
          kind: 'time',
          guid: event.guid,
          dateAdded: event.dateAdded,
          lastModified: event.lastModified,
        };
      default:
        return null;
    }
  }

  const onPlacesEvents = (events) => {
    for (const event of events) {
      const payload = payloadOf(event);
      if (payload) emit(payload);
    }
  };

  // Imports and restores (HTML, JSON, backups) rewrite many bookmarks and say only when they
  // start and finish.
  const restoreObserver = {
    observe(_subject, topic) {
      const phase = RESTORE_TOPICS.get(topic);
      if (phase) emit({ kind: 'restore', phase });
    },
  };

  function startWatching() {
    if (watching) return;
    watching = true;
    lazy.PlacesUtils.observers.addListener(PLACES_EVENT_TYPES, onPlacesEvents);
    for (const topic of RESTORE_TOPICS.keys()) Services.obs.addObserver(restoreObserver, topic);
  }

  function stopWatching() {
    if (!watching) return;
    watching = false;
    lazy.PlacesUtils.observers.removeListener(PLACES_EVENT_TYPES, onPlacesEvents);
    for (const topic of RESTORE_TOPICS.keys()) Services.obs.removeObserver(restoreObserver, topic);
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
          // a flat PlacesNode list, with the default save folder. One database read.
          async getTree() {
            const root = await lazy.PlacesUtils.promiseBookmarksTree(
              lazy.PlacesUtils.bookmarks.rootGuid,
            );
            return { nodes: flattenTree(root), defaultFolderGuid: await readDefaultFolder() };
          },

          async fetchTags() {
            const tags = await lazy.PlacesUtils.bookmarks.fetchTags();
            return tags.map(({ name, count }) => ({ name, count }));
          },

          // Creates one node, then its tags and keyword. Resolves to its GUID.
          async insert(info) {
            return insertNode(info);
          },

          // Puts a deleted subtree back: GUIDs, indexes, dates, tags and keywords as given. The
          // parents of the top-level nodes must exist.
          async insertTree(nodes) {
            await restoreNodes(nodes);
          },

          // A folder goes with everything in it.
          async remove(guids) {
            requireGuids(guids, MAX_GUIDS);
            if (!guids.length) return;
            await lazy.PlacesUtils.bookmarks.remove(guids.map((guid) => ({ guid })));
          },

          // `index` is the drop slot in the target folder as it is before the move, the way the
          // Library drops; -1 appends. Moving down inside one folder accounts for the removal.
          async moveToFolder(guids, parentGuid, index) {
            requireGuids(guids, MAX_GUIDS);
            requireGuid(parentGuid, 'parentGuid');
            if (!Number.isInteger(index) || index < -1)
              fail('index must be -1 or a non-negative integer');
            if (!guids.length) return;
            await lazy.PlacesUtils.bookmarks.moveToFolder(guids, parentGuid, index);
          },

          // Children listed come first, in that order; any not listed follow in their order.
          async reorder(parentGuid, guids) {
            requireGuid(parentGuid, 'parentGuid');
            requireGuids(guids, MAX_REORDER_GUIDS);
            if (!guids.length) return;
            await lazy.PlacesUtils.bookmarks.reorder(parentGuid, guids);
          },

          async setTags(url, tags) {
            await setTags(url, tags);
          },

          // null removes the URL's keyword. A keyword another URL had moves to this one.
          async setKeyword(url, keyword) {
            await setKeyword(url, keyword);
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

          // Fires { kind: 'tags' | 'keyword' | 'favicon' | 'time' | 'restore', ... } for the
          // changes browser.bookmarks does not report. Places listeners exist only while the
          // extension listens.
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
