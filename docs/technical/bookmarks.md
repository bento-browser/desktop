# Bookmarks manager

Part of the [technical notes index](../core-functionality-technical.md).

The Bookmarks manager is an opt-in view, save popover and toolbar over Firefox's own bookmarks
(Places). It keeps no store of its own. This note covers the data layer in `bento-tools`, the
shell mirror, the view document, the save popover and the toolbar. The chrome host, the open and
close paths, the Esc stack, the hidden chrome and the popup and toolbar hosts are in
[Bookmarks view](overlay-documents.md#bookmarks-view) and
[Bookmark popup and toolbar](overlay-documents.md#bookmark-popup-and-toolbar); the Firefox
surface the experiment depends on is logged in
[Places Bookmarks](../firefox-core-touchpoints.md#places-bookmarks-bento-places-experiment).

## Source of truth and data flow

- **Source of truth.** Places, Firefox's bookmark database. Bookmarks, folders, separators, tags,
  keywords, charsets, dates, visits, the undo history and the default save folder are Firefox's, so a change made in the Library, the
  native star panel, Sync, an HTML import or a JSON restore reaches Bento, and a change made in
  Bento reaches them. `bento-tools` holds a mirror (`PlacesBookmarksStore`, `PlacesMirror`);
  `useBookmarksStore` (`extensions/bento-shell/src/state/bookmarks.ts`) is a downstream mirror of
  that. The shell never writes either.
- **Chrome bridge.** Chrome reads no bookmark for the manager. It carries the setting
  (`bookmarksEnabled` on `BENTO_PANELS`), the open and close titles, the
  popup request and the bookmarked-tab ids ([Entry points](#entry-points),
  [Saving pages and the bookmarks toolbar](#saving-pages-and-the-bookmarks-toolbar)).
- **Renderer path.** Places, then the `bentoPlaces` experiment and `browser.bookmarks` in the
  `bento-tools` background, then `bookmarks/*` events on the shell bus, then the shell mirror, then
  four documents that read it: the view, the save popover and toolbar menus (`bookmarks-popup`),
  the toolbar (`bookmarks-toolbar`) and the sidebar (the star and the bookmarked-tab signal).
- **Persistence path.** None of its own for bookmarks. Places stores them. The only Bento state is
  the view mode, the view sort and the list's columns in `storage.local` (`bento.bookmarks.ui.v1`)
  and the `bookmarksEnabled` setting.
  The default save folder is the Firefox pref `browser.bookmarks.defaultLocation`.
- **Manual verification surface.** A built app with the manager on, a Library window beside the Bento
  window, and the Browser Toolbox for the experiment ([Manual verification](#manual-verification)).
- **Snapshot and deltas.** While the manager is on, tools sends `bookmarks/snapshot` to the
  documents of regular windows on shell connect, on `bookmarks/requestSnapshot`, when the manager is
  turned on and after a full reload, and `bookmarks/changed` deltas after every change in between;
  while it is off it sends none ([Turning the manager off](#turning-the-manager-off)). Every
  document that reads bookmarks sends `requestSnapshot` once when its port is ready and the manager
  is on, and again when the manager is turned on; the view also sends it on every
  `bento-bookmarks-show`, because it may have missed changes while hidden and because the request
  re-reads the default folder ([Deltas and bursts](#deltas-and-bursts)).
  `bridge/useToolsPort.ts` routes the five events (`bookmarks/snapshot`, `bookmarks/changed`,
  `bookmarks/favicons`, `bookmarks/openPrepared`, `bookmarks/fileResult`) to the store's five
  setters. All five are in the shell background's `WORKSPACE_BOUND_EVENTS`, so a private document
  never gets one.
- **Actions.** The UI dispatches `bookmarks/*` actions only. There is no optimistic state: a change
  shows when the mirror reports it, and a rejected action leaves the screen as it was. Every edit is
  one step of Firefox's shared undo stack, so the Library's Undo undoes it. Places chooses new
  GUIDs; a create or save carries a request id, and tools answers the GUIDs it got in
  `BookmarksChange.created`, so the UI can act on the new node once it shows
  ([Follow-ups](#follow-ups-for-created-items)).
- **Open tabs.** The drawer's tabs come from the shell's tabs store, not from tools:
  `useOpenTabs` (`src/bookmarks/useOpenTabs.ts`) lists the active workspace's tabs of the
  document's own window (panels included, in tab-strip order, `customTitle || title`), keeping
  http, https and file pages. `bookmarks/saveTabs` carries tab ids; tools resolves the URLs.
- **The opt-in.** The manager is off by default ([Turning the manager on](#turning-the-manager-on)).
  The mirror, its events and the `bookmarks/*` actions do not depend on the setting.

## Data layer

### Experiment

`browser.bentoPlaces` (`extensions/bento-tools/experiments/bento-places/api.js`, `schema.json`,
typed by `src/places/global.d.ts`) covers what `browser.bookmarks` lacks. Everything it returns is
plain JSON and a GUID is the id of a node. Errors are `ExtensionError`, because a plain `Error`
reaches the extension with its message hidden. The schema is cached by the add-on version, so the
`bento-tools` manifest version is bumped with it (0.1.21 for the transactions, visits, open options
and the `cookies` permission; 0.1.22 for the clipboard and file methods); bump it again when the
schema changes. The file keeps its names
inside a function because the experiments of one add-on share a scope.

Every write is a `PlacesTransactions` transaction, or one `batch` of several, so it is one step of
the undo stack the Library, the sidebar and the star panel share. A single transaction rejects when
it fails; a batch logs a failed member and goes on, so only a creation's missing GUID shows a batch
failure. No transaction takes a GUID: Places chooses it.

| Method | What it does |
| --- | --- |
| `getTree()` | `PlacesUtils.promiseBookmarksTree('root________')` flattened to `PlacesNode[]` in one call, plus the default folder GUID and `showMobileRoot` (`browser.bookmarks.showMobileBookmarks`). Tags arrive as one comma-separated string and are split, dates convert from microseconds to milliseconds, the four roots take Firefox's localized titles, and a bookmark keeps its `charset`. The tree carries a URL's first keyword only; for each URL with one, `keywords.fetch({ url })` (the in-memory cache) gives `keywords`, every keyword with its POST data. The tags root is not part of it. |
| `fetchTags()` | `[{ name, count }]`. |
| `getVisits(urls \| null)` | `{ url, visitCount, lastVisitDate }` for every bookmarked page with a visit (`null`), or for the listed URLs that have a page. One query on the read-only connection (`moz_places` joined to `moz_bookmarks`; a URL list through `url_hash`, `hash()` and `carray()`). |
| `create(info)` | `NewBookmark` (with its tags), `NewFolder` or `NewSeparator`; with a keyword, a batch with `EditKeyword`. Places keeps one keyword per URL and POST data, so a new keyword replaces the URL's keyword without POST data: that one is passed as `oldKeyword`, so the undo puts it back (the same keyword again needs no edit). A keyword another address has is refused (`requireKeywordFree`), and so is a create that would replace a keyword beyond Latin-1, which the undo could not put back. Tags take the spelling Places already has for them (`storedSpellings`), so the create's undo does not untag the URLs that had the tag. Resolves to the GUID Places chose. The tags root and a tag's folder reject as `parentGuid`, here and in `createBookmarks`, `move` and `setDefaultFolder`. |
| `createBookmarks(parentGuid, index, items)` | One `NewBookmark` per item in one batch, at `index + i` (`-1` appends). Resolves to a GUID or `null` per item. |
| `edit(guid, { title?, url? })` | `EditTitle` and `EditUrl`, a batch when both. `EditUrl` moves the old URL's tags to the new one, and its keywords, deleting the keywords the new URL had (`keywords.reassign`); its undo then moves every keyword the new URL holds back to the old one. So a change onto any URL that has keywords is refused (`requireNoKeywords`), as is a saved search a tag rename would point at one. |
| `remove(guids)` | `Remove`; a folder goes with everything in it. It first reads each subtree and remembers its charsets and keywords ([Charsets](#charsets)). Resolves to the removal's `undoId`, read straight after the transaction (`null` when the top step is the one before), so tools never takes another window's step for it. |
| `move(guids, parentGuid, index)` | `Move`. `index` is the drop slot counted in the target folder before the move, the way the Library drops; `-1` appends. |
| `sortByName(guid)` | `SortByName`: each run between separators sorted, folders first, then by title. |
| `setTags(url, tags)` | Diffs against `getTagsForURI`, then one batch: `Untag` for the lost tags, a change of case of a kept tag as `renameTag` makes it (the tag's folder retitled, and its saved searches), and `Tag` for the new ones in the spelling Places has for them. |
| `tag(urls, tags)`, `untag(urls, tags)` | `Tag` and `Untag` over several URLs, one step, each tag in the spelling Places has for it (`fetchTags`): `Tag` with another case would retitle the tag, and its undo, which compares case-sensitively, would untag a URL that had it. `Tag` makes a bookmark in Other Bookmarks for a URL without one, so tools passes only bookmarked URLs. |
| `renameTag(from, to)` | `RenameTag`: every URL with the tag; a name another tag has merges them under that tag's spelling. The saved searches (`place:` queries) naming the tag in any case are pointed at the new name with `EditUrl` first, in the same step: `RenameTag` rewrites only those naming the exact spelling, so a search saved before a change of case was stranded. A change of case only (`foo` to `Foo`) retitles the tag's folder under the tags root with `EditTitle` instead ([Pitfalls](#data-layer-1)), with the searches; Places reports a tags change for every bookmark with the tag, and the undo restores the old title. |
| `setKeyword(guid, url, keyword \| null, previous \| null)` | A new keyword must be Latin-1 (checked before anything is written; [Pitfalls](#data-layer-1)). `EditKeyword`: replaces `previous` (keeping its POST data), or adds `keyword` when `previous` is not one of the URL's keywords (`keywords.fetch(previous)` must name the same URL, because `EditKeyword` puts the new keyword on the URL the old one names). `null` removes `previous`. Tools always passes all four arguments. A keyword another URL holds is refused rather than moved (Firefox's `EditKeyword` moves it, and its undo then deletes it from both), and so is one this URL has already. A `previous` beyond Latin-1 (taken before Bento refused new ones) is removed with `keywords.remove` outside the step, whose removal event carries an empty keyword, and the new keyword is added keeping its POST data: `EditKeyword`'s undo would put the old one back, Places would throw reporting it, and `PlacesTransactions.undo` would clear the whole history. Resolves to that skipped keyword (tools says Undo will not bring it back) or null. |
| `undo(expectId \| null)`, `redo()` | Undo or redo the top step; resolve to whether one ran. With `expectId`, undo only while that step is on top. |
| `getUndoState()` | `{ canUndo, canRedo, undoId }`. History entries keep their identity while they move between the undo and redo sides, so a `WeakMap` numbers them and `undoId` names the top undo step. |
| `fetchUrlMeta(url)` | `{ tags, keywords, charset? }` the URL has now. Tools asks for it after a bookmark's URL changed. |
| `getOpenOptions()` | `{ warnOnOpen, maxOpenBeforeWarn }`: `browser.tabs.warnOnOpen` and `browser.tabs.maxOpenBeforeWarn`. |
| `getDefaultFolder()`, `setDefaultFolder(guid)` | Reads and writes `browser.bookmarks.defaultLocation` with the meaning of `PlacesUIUtils.defaultParentGuid`: empty is the toolbar, `toolbar`, `menu` and `unfiled` name those roots, any other value is a GUID that must exist, else the toolbar. Bento writes a GUID, never the mobile root, the root or the tags root, and only a folder. |
| `getFavicons(urls, width)` | `getFaviconForPage` per URL, as `{ url, dataUrl \| null }` in order. At most 64 URLs, width 16 or 32; a data URL over 128 KB is dropped. |
| `copy(guids, cut)` | The Library's Copy or Cut ([Clipboard](#clipboard)). Roots, tag folders and unknown nodes reject. |
| `paste(parentGuid, index)` | The Library's Paste into a folder at `index` (`-1` appends), one undo step. Resolves to `{ guids, invalid, cut, cleared, undoId }`: the GUIDs copied, moved or created, up to 20 clipboard addresses that are not URLs (each cut to 100 characters), whether a cut moved, whether that cut is off the clipboard now, and the paste's step read as in `remove`. The root, the tags root, tag folders and anything but a folder reject. |
| `canPaste()` | `Services.clipboard.hasDataMatchingFlavors` over the Places, URL and text flavours, the controller's own test. Reads no contents. |
| `exportHtml(windowId)`, `importHtml(windowId)`, `backup(windowId)` | The Library's Export, Import and Backup ([Files](#files)), the dialog over the window `windowId` names. Resolve to `done`, `cancelled`, `busy` (another dialog is open) or `failed`. A backup also keeps every keyword of a URL that has several. |
| `chooseRestoreFile(windowId)` | The restore dialog; the picked file is checked as a bookmarks backup. Resolves to `{ outcome: 'picked', file: { token, name } }`, or `cancelled`, `busy`, `unsupportedFile` (not .json or .jsonlz4), `invalidFile` (not a backup) or `failed`. The path stays in the experiment. |
| `restore(confirmed, backupName \| null, fileToken \| null, windowId \| null)` | Replaces every bookmark: an automatic backup by file name, or the file `fileToken` names, once, for the window that picked it. Rejects unless `confirmed` is `true`; one restore at a time (`busy`). It reads the file once, checks it and imports a staged copy of those bytes ([Files](#files)), after a safety backup of the bookmarks there; it resolves to `invalidFile` without touching anything when the file is not a backup, `unsupportedFile` for another extension, and `failed` (with the old bookmarks put back) when the import throws or brings back none from a backup that has some. Whenever the import ran it clears the shared undo stack (`clearTransactionsHistory`); a finished one puts back the extra keywords a Bento backup kept. Tools always passes all four arguments. |
| `listBackups()` | `[{ name, date, count \| null, size }]`, Firefox's automatic backups newest first. |
| `openMigrationWizard(windowId)` | `MigrationUtils.showMigrationWizard(window, { entrypoint: PLACES, tabModal: true })` with the asking window: a dialog over that window's selected tab (`getTabDialogBox`). Without `tabModal` Firefox opens about:preferences through `openPreferences`, which picks the most recent window, possibly a private one. The dialog is under the Bookmarks view, so the view closes after asking. |
| `onChanged` | What `browser.bookmarks` does not report, in the order Places reported it (a queue, because some payloads wait for a lookup): `tags`, `keyword` (every keyword of the URL, read again on `bookmark-keyword-changed`), `added`, `favicon`, `time`, `visit`, `visitsChanged`, `mobile`, `restore`, `resync` and `clipboard` (Bento's latest cut lost the clipboard). `added` follows `bookmark-added`: the item's `dateAdded` and `lastModified` (`Bookmarks.fetch`; an undo restores an old one), and for a bookmark its URL's keywords, the page charset and the event's `visitCount` and `lastVisitDate`; Sync's tags on that event also go out as a `tags` change. No `added` lookups are made between the restore topics, nor past 50 additions within 500 ms (`ADDED_BURST`, counted across notifications, since an undo of a large removal notifies one bookmark at a time): the 51st sends one `resync` and later ones send nothing until additions pause for 500 ms; what Bento's removals remembered for them is still put back. `visit` is sent for every `page-visited`; `page-removed` and `history-cleared` send `visitsChanged` (with and without a URL). `bookmark-guid-changed` (Sync deduplication) sends one `resync` per batch. Tag entries (`isTagging`) are skipped. The Places listeners, the restore observers and the Mobile pref observer exist only while a context listens. |

Tags are per URL. Places stores them as a bookmark per URL under a folder per tag below
`tags________`, so every bookmark of a URL shares its tags, `bookmark-tags-changed` arrives once per
bookmark of the URL, and a tag cannot contain a comma. Inputs are checked in the experiment too
(`isValidGuid`, title length, URL parse, tag rules); the caps repeat `BOOKMARK_LIMITS` because the
file cannot import `protocol.ts`.

Structure changes (create, remove, move, title, URL) are taken from `browser.bookmarks`, not
repeated here. The experiment's Places dependencies are registry entries in
`scripts/firefox-compat-registry.mjs`.

#### Clipboard

Cut, copy and paste reproduce the Library's controller
(`browser/components/places/content/controller.js`), so the Library, the toolbar, the sidebar and
Bento paste each other's nodes. Copy fetches each node, opens each parent folder once with
`PlacesUtils.getFolderContents(parent, false, false)` (closed afterwards) and puts the result nodes
on the clipboard with `PlacesUtils.wrapNode`, in the controller's order: `text/x-moz-place` (JSON
per node joined by commas, carrying `itemGuid`, `parentGuid` and the session's `instanceId`),
`text/x-moz-url`, `text/html`, `text/plain`, then `text/x-moz-place-action` as `copy,<profile>` or
`cut,<profile>` (the profile folder's leaf name). A cut passes an `nsIClipboardOwner`; when anything
else takes the clipboard, `LosingOwnership` sends `clipboard`, and only for the latest cut (a newer
copy or cut replaces the owner first).

Paste takes one clipboard snapshot (`Services.clipboard.getDataSnapshotSync` for the action, Places,
URL and text flavours) and reads every flavour from it with `getDataSync`, one flavour per
transferable: a plain `getData` fills only the first flavour it finds, so separate reads could mix
two clipboards. It reads the Places, URL and text flavours (best first), parses them with
`PlacesUtils.unwrapNodes`, and hands the items to `PlacesUIUtils.handleTransferItems` with
`{ isTag: false, guid, getIndex }` and no view: Places nodes from this session are copied by GUID
(`PT.Copy`), a cut of this profile is moved (`PT.Move`), and URL pairs and plain-text lines become
new bookmarks titled as the Library titles them, all in one batch. A cut is pasted once: afterwards
the clipboard holds only `text/x-moz-place-empty`, so a second paste finds nothing and `canPaste` is
false. The placeholder is set only when the paste moved something and the snapshot is still `valid`
(the clipboard's sequence number has not moved): anything set while a slow paste ran stays, the same
nodes cut again included, though their bytes are equal. `paste` reports that verdict as `cleared`,
and tools undims the cut only then. A cut from another profile pastes as a copy.

The clipboard is anyone's, so paste validates before acting: at most 16 M characters and 5,000
items; each item is rebuilt from the fields the Library reads (type among the Places and URL
flavours, a URL of at most 65,536 characters that parses, a string title cut to 4,096, GUID fields
only when valid, `instanceId`), and anything else is dropped and listed in `invalid` with the
addresses `unwrapNodes` could not parse. A folder is kept only from this session with a valid GUID,
because `handleTransferItems` throws for a foreign one, which would fail the whole paste. A cut
whose items lack a GUID pastes as a copy. Bookmarklets and `place:` items paste as Firefox pastes
them (stored, not opened by Bento).

#### Files

Export, Import, Backup and Restore are the Library's menu (`browser/components/places/content/places.js`):
an `nsIFilePicker` over the window that asked (tools passes the sending window's id, which
`extension.windowManager.get` maps to its browser window; a private window or an unknown id is
refused, never replaced by the front window) with the Library's titles (`PlacesUIUtils.promptLocalization`), filters and default names, then
`BookmarkHTMLUtils.exportToFile`, `BookmarkHTMLUtils.importFromURL` (added to the bookmarks),
`PlacesBackups.saveBookmarksToJSONFile` (on the Desktop by default, named by
`getFilenameForDate`) and `BookmarkJSONUtils.importFromFile(path, { replace: true })`. Firefox's
importers parse the file (DOMParser, JSON) and never run it. A path never leaves the experiment:
export, import and backup pick their file and act on it, a restore names an automatic backup only
by file name, looked up among `PlacesBackups.getBackupFiles()`, and a restore from a file names it
by the one-use token `chooseRestoreFile` gave the window that picked it, so the view's question can
name the file before anything happens. A restore file must end in `json` or `jsonlz4` (else
`unsupportedFile`, the Library's "Unsupported file type"), an import or restore file must be a
regular file of at most 256 MB, and only one dialog is open at a time (`busy`). A restore is
refused three times over unless confirmed: the wire guard takes only `confirmed: true`, the store
checks it, and the experiment rejects anything else. An importer failure resolves to `failed`
(logged), the Library's "Unable to process the backup file".

A restore never leaves the profile without bookmarks it can avoid losing. After the confirmation
the experiment reads the file once, checks it and counts its bookmarks, writes those exact bytes to
`bento-restore-<time>.json` in the profile folder and imports that copy, so a file swapped after
the check is not what gets restored. Before anything is erased it writes a safety backup of the
current bookmarks (`BookmarkJSONUtils.exportToFile`, plus Bento's extra keywords) to
`bento-restore-safety-<time>.json`; if that fails, nothing changes. `import` erases first and then
can skip every entry (a sole bookmark with a numeric title: `insertTree` with
`fixupOrSkipInvalidEntries` drops it and the count is 0) or throw half way (tags that are an
array). When it throws, or returns 0 for a file with bookmarks, the safety backup is imported with
`replace: true` and its keywords put back, and the restore answers `failed`. The safety file is
deleted afterwards, and kept (its path in the Browser Console) only if putting it back failed too;
the staged copy is always deleted. A second restore while one runs answers `busy`.

A backup's file name matches its format: a name ending in `jsonlz4` is written compressed (Firefox
and Bento decompress exactly those), any other stays plain JSON. A backup keeps at most 100,000
extra keywords: a profile with more fails the backup, and a file with more is not taken for a
backup, so none is dropped silently. The compressed copy Firefox adds to its automatic backups
folder is written before Bento adds the extra keywords and does not carry them.

A restore file is checked when it is picked and again just before the restore, because
`BookmarkJSONUtils.import` erases every bookmark first and skips what it does not recognise: any
other JSON file erased the collection, imported nothing and reported success. It is read as Firefox
reads it (decompressed only for the exact `jsonlz4` ending), and must hold at least one user root
resolved as `import` resolves them (a GUID, an older backup's `root` name, or the mobile
annotation; `tagsFolder` is dropped), with only folders, separators and bookmarks with a URL that
parses under them. An empty backup passes. Anything else is `invalidFile` ("The file is not a
bookmarks backup") and nothing changes, the undo history included.

Firefox's backup carries one keyword per bookmark (the tree reader takes the URL's first), so a
URL's other keywords (one per POST data) were lost. Bento's backup is Firefox's file with
`bento: { keywords: [{ url, keyword, postData? }] }` added on the root object for every URL with
more than one keyword. `import` reads only the root's children, so plain Firefox restores the file
as its own; a Bento restore puts each kept keyword back on a URL the restore bookmarked, unless a
URL holds the keyword or this URL has one for the same POST data. The entries are checked as
untrusted input (URL, length, Latin-1, POST data size, at most 10,000).

#### Charsets

A page's charset is a page annotation, not part of the bookmark. Removing a bookmark keeps its page
row until expiration drops the orphan, and `PlacesTransactions.Remove`'s undo ignores charsets, so
an undo after expiration lost it. Keywords are lost the same way: removing a URL's last bookmark
removes all its keywords, and the undo rebuilds from `promiseBookmarksTree`, whose item carries
only the URL's first keyword. `remove` remembers the charset and every keyword of what it removes,
and the `bookmark-added` handler puts them back: the charset with `PlacesUtils.history.update` when
the page has none, and each keyword with `keywords.insert` when no URL holds it now and the URL has
no keyword with the same POST data (Places would otherwise take it from the other URL, or drop the
URL's other keyword). This covers an undo from the Library as well, but only for removals Bento
made. The record lives as long as the removal's undo step: it is kept after an undo (a redo removes
the keywords again, and the next undo needs them), registered with a `FinalizationRegistry` on the
history entry so it goes once the step has left the history and been collected, and cleared by a
restore. It is used only while its step is the top undo or redo entry (the step being undone), and
a later removal of the same bookmark replaces it, so a removal made in the Library, or a second
removal after the keywords changed, never gets an older removal's keywords back.

### Tools store and mirror

`PlacesBookmarksStore.ts` owns the status, the writes and the events; `PlacesMirror.ts` owns the
tree; `placesActions.ts` routes the `bookmarks/*` actions after the protocol handler's
private-window check; `FaviconCache.ts` and `urls.ts` are small helpers.

- **Load and status.** The store starts `off` and stays so while the manager is off.
  `background.ts` starts it (`init()`, through `places/followBookmarksSetting.ts`) only after
  `settings.init()` has resolved and only when `bookmarksEnabled` is on, and starts and stops it as
  the setting changes ([Turning the manager on](#turning-the-manager-on)). A start is `loading`
  until it settles; while it is, the connect snapshot is not sent (`snapshot()` would say
  `loadFailed`) and `requestSnapshot` waits for the read, also one a stop and a start began during
  its own refreshes. `init()` starts listening first, then reads
  `getTree()`, `fetchTags()`, `getVisits(null)` and `getUndoState()` together and the view mode and
  sort from storage, and settles as `ready` or `loadFailed`. It never rejects; a failed visits or
  undo read is logged and leaves them empty, only the tree and tags fail the load. Events that
  arrive during a read mark it stale; the read repeats up to three times, then waits for quiet.
- **`loadFailed`.** The snapshot has `status: 'loadFailed'` and no data, every action is refused
  (logged, nothing written), and `bookmarks/requestSnapshot` tries again and replies once it
  settles. A failed re-read after a successful load keeps the last tree and retries on the next
  request.
- **Mirror.** `PlacesMirror` holds the nodes by GUID, each folder's ordered child list and the
  bookmarks at each URL. It keeps sibling indexes dense (0 to n-1) itself, because Places reports
  no sibling reindex, and drops a removed folder's descendants itself, because Places reports only
  the folder. It sets `openable` on every bookmark whose URL is a web, file or about: page
  (`urls.ts`). A bookmark created at a URL others already have inherits their tags, keywords and
  charset. A bookmark whose URL changes keeps its tags and keywords until
  `bentoPlaces.fetchUrlMeta(newUrl)` answers, then takes the answer (and its charset), except for a
  field a tags or keyword event changed in the meantime (newer) or when a full read happened since.
  The mirror tells by revision, not by value: every `setTags` and `setKeywords` stamps the node's
  tags or keyword revision from one counter (kept beside the nodes, never sent), the request
  records them, and the answer applies each field only while its revision is unchanged. Tag
  counts are recomputed from the mirror as distinct URLs per tag, ignoring case, first spelling
  winning.
- **Snapshot.** `status`, `nodes` (`root________`, the four roots and everything below, never the
  tags root), `roots`, `tags`, `defaultFolderGuid`, `savedPanelsFolderGuid` (the "Saved panels"
  folder `SavedPanelsStore` keeps under Other Bookmarks, which shows in the view as an ordinary
  folder; read at each snapshot and not part of deltas), `viewMode`, `sort`, `visits` (of the
  bookmarked URLs that have any), `showMobileRoot` and `undo` (`{ canUndo, canRedo }`).
- **Undo state.** Places reports no change of its undo stack. The store reads `getUndoState()`
  after each of its writes (undo and redo included), after each delta that carried node changes (a
  Library edit, undo or redo causes one) and with each full read, and sends `undo` in the next
  delta when `canUndo` or `canRedo` changed. `remove` and `paste` with a `requestId` remember the
  `undoId` the experiment returned (the last 200 requests), so `bookmarks/undo { requestId }`
  undoes only while that step is on top. The id is read straight after the transaction, never from
  the later `getUndoState`, which could name a step another window added meanwhile.
- **Created GUIDs.** `create`, `saveTabs` and `paste` with a `requestId` put `{ requestId, guids }`
  in the next delta's `created` (one GUID per tab id for a save, `null` for a skipped one). One that
  was refused, failed or found the store not loaded answers too, with `[null]` (a null per tab for
  a save), so the view's follow-up ends. A full read does not drop them: they go out in the delta
  after the snapshot.
- **Writes.** They run one at a time in arrival order. Opening and `favicons/request` wait for the
  load but not for earlier writes. A failed write is logged and nothing is sent back. The store
  never special-cases its own writes: the events they cause are how the mirror learns of them.

| Action | Behaviour |
| --- | --- |
| `create` | A bookmark (with tags and keyword), folder or separator at `index` or appended; `root________` and the tags root hold nothing. |
| `update` | Title and URL in one `edit` step. Roots and separators are refused, and a folder has no URL. |
| `move` | Prunes nodes that sit inside another listed folder (Places moves each listed GUID in turn, so it would pull them out of their folder), then `bentoPlaces.move`, `index: null` mapped to `-1`. Roots are refused. The prune sees only one action's GUIDs, and the shell splits a selection over `BOOKMARK_LIMITS.guids` (5,000) into several actions, so in such a selection a folder and its descendant can land in different actions and the descendant is still moved out of its folder. |
| `remove` | Prunes nodes that sit inside another listed folder, then one `bentoPlaces.remove`. Roots are refused. |
| `setTags` | One step; refused for a URL without a bookmark. |
| `tag`, `untag` | Several URLs in one step; `tag` is refused when any URL has no bookmark. |
| `renameTag` | One step. |
| `setKeyword` | Through the experiment with a bookmark of the URL (refused without one). A new keyword must be Latin-1 (`isLatin1Keyword`, also a wire rule). `previous` defaults to the keyword the mirror shows for the URL; with neither a keyword nor a `previous` nothing is sent. |
| `sortByName` | Firefox's own `SortByName` on a folder (refused for anything else and the root). |
| `undo`, `redo` | The top step of the shared stack. `undo` with a `requestId` the store does not know is refused. |
| `setDefaultFolder` | Writes the pref, re-reads it, sends it in the next delta. |
| `setViewMode`, `setSort` | Updates the value, sends it in the next delta and writes both to `storage.local`. |
| `saveTabs` | Resolves tab ids with `browser.tabs.get`; closed tabs, private tabs and URLs that are not http, https, file or about are skipped, and a repeated tab id counts once. A title is cut to `BOOKMARK_LIMITS.title` (Firefox does not cap a page title, and one over the limit would fail the batch). One `createBookmarks` places the saved tabs from `index` on. |
| `open`, `openAll` | Only `openable` bookmarks open. An `openAll` Firefox would ask about (`asksBeforeOpening` in `protocol.ts`: at `warnAt` or above, the one rule every sender uses) is refused unless it carries `confirmed: true`. `openAll` takes either a `parentGuid` (its direct bookmark children) or a `guids` list (exactly one of the two, checked by `parseWireAction`), at most 500, in that order. `where` is `panel` (one after another, so the panels keep their order), `tab` (the first active), `window` or `privateWindow` (all in one new window through `browser.windows.create`; the window gets its workspace when its shell says hello). Bento has no container UI, so there is no container target. |
| `prepareOpen` | Answers the window that asked with `bookmarks/openPrepared`: how many `openAll` would open, whether the 500 cap cut them (`capped`), and `warnAt` (`browser.tabs.maxOpenBeforeWarn` while `browser.tabs.warnOnOpen` is on, else `null`). The view and the toolbar's folder menu send it before every multiple open and ask at `warnAt` or above, as Firefox's `confirmOpenInTabs` does ([State](#state)). |
| `favicons/request` | [Favicons](#favicons). |

### Deltas and bursts

- **Events.** `browser.bookmarks.onCreated`, `onRemoved`, `onMoved` and `onChanged` (title and URL
  arrive one at a time) update the mirror, with local sibling shifting. `bentoPlaces.onChanged`
  updates tags, keywords, times, charsets (`added`), visits and the Mobile flag. Separator nodes arrive from `browser.bookmarks`
  with the URL `data:`, so the node type comes from `type` first.
- **Unknown nodes.** A structure event whose node the mirror does not have (`onRemoved`, `onMoved`,
  `onChanged`, or an `onMoved` or `onCreated` naming an unknown folder) and a `resync` take the
  burst path below: the pending delta is dropped and the tree is read once Places has been quiet.
  Events that arrive during a read only mark it stale, so this never loops. A tags, keyword, time
  or `added` change for an unknown node is held instead (up to 1 s, `HOLD_MS`, counted per event) and
  applied when its `onCreated` arrives; it never causes a read, and a read or a burst drops what
  is held. `onCreated` applies the node's held events that are still fresh, in arrival order; a
  flush drops the expired ones.
- **Coalescing.** Changes made in one macrotask leave as one `bookmarks/changed`:
  `{ upserts, removed, tags?, defaultFolderGuid?, viewMode?, sort?, visits?, showMobileRoot?,
  undo?, created?, clipboard? }`. A paste's `created` entry also carries `invalid` when the
  clipboard held addresses that are not URLs. `upserts` holds the current state of
  every node that was added, moved, reindexed or edited and still exists; `removed` lists every node
  the mirror removed, a removed folder's descendants included, and the shell removes exactly those
  (no subtree walk), so a child that moved out of the folder earlier in the same delta keeps its own
  subtree. A node removed and put back is in both, so the shell applies `removed` before `upserts`.
  `tags` is sent only when the counts changed.
- **Bursts.** More than 50 structure events in 500 ms, or a `restore` `begin`, is not applied event by
  event. The store drops the pending delta, ignores events (each structure, tag, keyword or time event
  pushes the quiet timer back) and, after 500 ms of quiet or a restore `success` or `failed`, reads the whole
  tree again and broadcasts a fresh `bookmarks/snapshot`. An HTML import and a JSON restore bracket
  themselves with the `bookmarks-restore-*` topics. A Library "Sort by name" arrives as one `onMoved`
  per child, so it is a burst only for a folder of more than 50 children. The undo or redo of a
  large step (a folder of more than 50 nodes) is a burst too.
- **Visits.** Visits Places reports during a pass of a full read are kept (the latest per URL) and
  applied after that pass's visits query, which they are newer than; a `visitsChanged` during the
  read makes it go another pass, with a new query.
  Kept per URL in the store (`visits` in snapshots and deltas, replacing an entry; one
  with no count and no date is dropped). A `visit` change is applied when the URL has a bookmark;
  `visitsChanged` reads the visits of that URL, or of all of them, again; an `added` bookmark
  brings its page's visits; a bookmark whose URL changed has the new URL's read.
- **Clipboard.** `clipboard: { canPaste, cut }` is in the snapshot and in a delta when it changed.
  `canPaste` is read at load, on every `requestSnapshot`, after each copy, cut and paste, on
  `bookmarks/clipboard/refresh` (the view sends it on window focus and before a menu with Paste
  opens), and on a `clipboard` change. Nothing polls it: another app's copy is seen at the next of
  those. `cut` lists the top nodes of Bento's latest cut, emptied by a paste that moved it, by a
  later copy, and by a `clipboard` change (the Library pasting it, or anything else copying).
  Copy and cut wait only for the load; paste is a write in the queue. A node inside another listed
  folder goes with the folder, as in `remove`.
- **Files.** The file actions run beside the write queue, since a dialog left open must not hold up
  edits, and always answer `bookmarks/fileResult` (`{ requestId, operation, outcome, backups? }`),
  sent like `openPrepared` to the regular windows; the asking one matches `requestId`. An import or restore that finished reads the tree
  again unless a read is already running (the restore topics normally started one), then the undo
  state.
- **Default folder.** Firefox's native star panel changes `browser.bookmarks.defaultLocation` without
  an event, so `requestSnapshot` re-reads it and sends a delta when it changed. Apart from a full
  read and Bento's own `setDefaultFolder`, nothing else refreshes it ([Pitfalls](#pitfalls)).

### Favicons

The shell cannot load `page-icon:` (it loads only in the parent or a privileged about process, and
the shell documents are `remote="true"` extension frames), so the parent hands over data URLs.
`FaviconCache` is an in-memory LRU of 2,000 entries (`url` to data URL, or `null` for a page with no
icon, which is an answer too). `bookmarks/favicons/request` answers cached URLs at once and asks the
experiment for the rest in batches of at most 64 at 32 px, replying after each batch. `favicon-changed`
fires for every page; the store evicts a cached URL, and for one the mirror has a bookmark at it
fetches the icon again and broadcasts it. The shell keeps `favicons` (URL to data URL or `null`) in
its store, and the view asks only for what is not there ([Favicon requests](#favicon-requests)).

### Limits

`BOOKMARK_LIMITS` (`_shared/protocol.ts`), enforced by `_shared/wire-action.ts` before any action
runs, and repeated in the experiment: title 4,096, URL 65,536, tag 100 characters, 64 tags per
bookmark, keyword 100 (a `previous` keyword up to 1,000, since Firefox can hold longer), 5,000
GUIDs in `move` and `remove` and URLs in `tag` and `untag` (one action is one undo step, so the cap
is high), 64 URLs in `favicons/request`, 500 tabs in `saveTabs`, 500 GUIDs in `openAll` and
`prepareOpen`, 5,000 GUIDs in `copy` and `cut`. A backup name for `restoreBackup` is a file name
(`[A-Za-z0-9_.=+-]`, at most 255, no leading dot), never a path. A tag is trimmed, 1 to 100 characters, with no
comma; a keyword is trimmed and lowercased. `create` and `update` accept any address Places takes
(any string that parses as a URL: bookmarklets, `place:`, `data:`, `ftp:`); `setTags`, `tag`,
`untag`, `setKeyword` and `favicons/request` accept any URL text up to the cap. Opening is limited
separately, to `openable` bookmarks.

### Persistence

Bookmarks persist in Places. `storage.local` `bento.bookmarks.ui.v1` holds
`{ viewMode, sort, listColumns }` (`grid` or `list`; the sort key and direction, one for every
folder as the Library persists its column sort; the list's shown optional columns in
`BOOKMARKS_LIST_COLUMNS` order, Address, Tags and Added when unset). `bookmarks/setListColumns`
writes the columns and sends `listColumns` in a delta; a stored list drops unknown ids. The prototype's `bento.bookmarks.v1` key (spaces, groups, links, notes and to-dos) is
removed at every startup, with no migration; that data is gone. The selected folder and the drawer
are view state and last as long as the document does.

### Private windows

Firefox's bookmarks are shared with the regular windows, so the manager is regular-only. Tools sends
its events to the regular audience, and the shell background withholds them from private
documents (`WORKSPACE_BOUND_EVENTS`). The protocol handler refuses every `bookmarks/` action from a
private window (`PRIVATE_WINDOW_REFUSED_PREFIXES`). `bookmarks/saveTabs` is also in `namedTabIds`, so
a regular window cannot name a private tab. A private window's mirror stays `null`; chrome refuses
to open the view there, the command palette entry is not rendered, and `Cmd/Ctrl+Shift+O` keeps
opening Firefox's Library.

## Document

`bookmarks.html` is the `bookmarks` entry in `vite.config.ts` and `OVERLAY_ENTRIES`
(`entries.test.ts`); `main.tsx` calls `useOverlayReadySignal('bookmarks')` after its visibility
subscription is in place. It listens for `bento-bookmarks-show` and `bento-bookmarks-hide`
(`src/bookmarks/visibility.ts`) and closes the view by sending `BENTO_CLOSE_BOOKMARKS_<ts>` through
`sendChromeTitle` (`src/bookmarks/titles.ts`; a test keeps the open and close prefixes equal to the
mount script's). The document background is opaque, `var(--bento-brand-bg)` (neutral-5), set by a
rule keyed on `html[data-bento-document='bookmarks']` so it wins over the shared document rule: the
view is one surface with the toolbar strip that stays visible above it. Every other neutral fill is
a translucent `color-mix` tint (the rule and the tokens are under "Bookmarks view" in
[../mux-ui-component-customisations.md](../mux-ui-component-customisations.md#bookmarks-view)).
In a private window the document, if ever shown, says "Bookmarks are not available in private
windows". The size ceiling for the three documents is the overlay target (200 KB gzip cold start):
`bookmarks`, `bookmarks-popup` and `bookmarks-toolbar` are in that list in
`scripts/check-size-budgets.mjs`.

The component is `components/BookmarksView/`. `BookmarksView.tsx` is the controller and is
presentational: it takes the mirror, the open tabs, `send` and `onClose`, so stories
bind `send` to the fake in `state/__fixtures__/bookmarks.ts` (`useFakeBookmarks`) and never import
`bridge/useToolsPort`.

| File | Role |
| --- | --- |
| `Header.tsx` | Back to browser, breadcrumb and count (or the tag filter), search, Grid and List toggle, Sort and New menus, the Info toggle (narrow window only). |
| `FolderTree.tsx`, `treeNav.ts` | The folder tree and the tag list as one outline with a single tab stop; `treeNav.ts` is the pure key model. |
| `Content.tsx`, `NodeItem.tsx`, `Favicon.tsx` | The listbox of tiles or rows. A node is a `div role="option"`; the listbox holds the focus and names the cursor with `aria-activedescendant`. |
| `Inspector.tsx`, `Fields.tsx`, `CreateBookmark.tsx` | The details pane: one bookmark, one folder, a selection, a tag, or the new-bookmark form. `CommitField` and `TagsField` are its two field kinds. |
| `TabsDrawer.tsx`, `SelectionBar.tsx`, `usePresence.ts` | The open tabs drawer, the selection bar (narrow window), and the mounting that lets each play its exit. |
| `Tags.tsx`, `tagHue.ts` | A tag's dot, the inline tags of a tile or row, the header's tag filter; the hue a tag name hashes to. |
| `folderIcon.ts` | The glyph of each of the four roots, and of every other folder. |
| `FailedView.tsx`, `LoadFailed.tsx` | The notice for a failed load. |
| `model.ts` | Pure: tree rows, folder choices, folder tile previews, location fallback, content order, search, breadcrumb, tags, `parseBookmarkUrl`, favicon fallback, dates. |
| `selection.ts` | Pure: click, Shift range, Cmd toggle, arrows (Up and Down by tile position). |
| `drop.ts` | Pure: drop slot from measured boxes (`contentDrop`), `indexForSlot`, `isMoveNoop`, `dropMoves` (a drop above the wire's GUID cap as several moves). |
| `undo.ts`, `actionNotice.ts` | Pure: the subtree a delete takes (`captureForRestore`), the nodes an undo puts back on top (`restoredTops`), the delete toast's words; a tools notice's toast. |
| `followups.ts` | Pure: what to do once the mirror holds a GUID the view sent. |
| `menuEntries.ts`, `EntryList.tsx`, `EntryMenu.tsx` | What every menu offers, as data; the Mux `Menu` parts that draw it; the trigger. |
| `contextMenuModel.ts`, `ContextMenu.tsx` | Which element a click or key press is about, and the Mux menu opened at a point. `contextMenuModel.ts` is pure. |
| `useBookmarkActions.ts` | Turns menu, key, inspector and drop intents into `bookmarks/*` actions and follow-ups. |
| `sortModel.ts`, `listColumns.ts` | Pure: what a Sort menu pick or a column heading click means; the list's columns and grid template. |
| `openMany.ts`, `ConfirmBar.tsx` | Pure: whether a multiple open asks first (Firefox's warning count), and the question naming its folder, tag or the selection; the one question surface (an open, a tag merge, a restore). |
| `FolderPicker.tsx` | Move to...: the folder tree in a popover, New folder inside the chosen one (offered again when Places refused it), Move. A focus the closing picker leaves on the body goes back where the view says ([Inline editors and focus](#inline-editors-and-focus)). |
| `shortcuts.ts` | Pure: the undo keys (`undoShortcut`) and the clipboard keys (`clipboardShortcut`), both silent in a text field (`isTextEntry`, which `contextMenuModel.ts` shares), and where a clipboard key acts (`clipboardScope`). |
| `paste.ts`, `fileNotice.ts` | Pure: where Paste goes (`contentPasteTarget`); the toast a file action ends with. |
| `useNodeDrag.ts`, `clickSuppressor.ts`, `flip.ts` | Pointer drag, the guard that keeps a drag from activating its source, and the reorder settle. |
| `useVisibleFavicons.ts` | Requests icons for the nodes that scroll into view. |
| `InlineEditor.tsx`, `focusWhenReady.ts`, `Toasts.tsx`, `dismissTimer.ts`, `focus.ts` | The inline rename, the focus helpers for editors a menu opens and for the focus a question or the picker gives back (`focusReturnTarget`, `refocusIfLost`), the toasts (a delete, a file action's outcome, a paste's unreadable addresses, a tools notice) and their countdown, element selectors. |

### Regions

- **Header.** "Back to browser" at the left (below the narrow breakpoint only the chevron shows; its
  `aria-label` and `title` stay "Back to browser"), the breadcrumb of the shown place (each crumb
  navigates) with its count ("N items", separators not counted, or "N results"), or in a tag the
  tag filter (the tag as a removable Mux `TagGroup` tag and its count; removing it goes back to the
  last folder), the search field
  (Cmd/Ctrl+F focuses and selects it), the Grid and List toggle (sends `bookmarks/setViewMode`), the
  Sort menu and the New menu (Bookmark, Folder, Separator).
- **Left column.** The four roots in Firefox's order, each with its own glyph (Mobile Bookmarks
  only while it holds an item or `snapshot.showMobileRoot` is set, `showsMobileRoot`), folders
  expandable in place with a count each, then the tag list with counts, each tag with its hue dot.
  Selecting a tag shows every bookmark with it, and the header shows the tag filter. A folder row and a tag row are
  one outline. The footer "..." menu has Undo, Redo, Sort folder by name, Show open tabs, then the
  Library's Import and Backup entries in its order ([Clipboard and files](#clipboard-and-files)).
  A folder cut to the clipboard is dimmed in the tree as in the content.
- **Content.** The shown folder's children in `snapshot.sort` order (Places order when Manual),
  folders and separators included: tiles (icon, title, host or "N items", at most two tags then
  "+N") or rows (Name, then the shown columns of `snapshot.listColumns`, then Folder for a search).
  Nodes in `snapshot.clipboard.cut` are dimmed (`data-cut`, `--bento-bookmarks-cut-opacity`).
  A tile has no fixed height: each grid row is as tall as its tallest tile, the other tiles stretch
  to it, and every tile's content stays at the top, so a row's icons and titles line up. A rename
  in a tile does not change its height: the editor takes the title line's block size.
  A folder tile's icon is a 2 by 2 mosaic of its first four bookmarks' favicons (`folderPreview`;
  queries left out), or the folder glyph when it holds none. Tags show as a hue dot and a name
  (`tagHue`). A separator is a hairline. A `place:` bookmark is dimmed and read-only. An empty
  folder says "Empty folder" with New bookmark and Show open tabs; an empty tag says "No bookmarks
  with this tag".
- **Inspector.** One bookmark: Name, Address, Tags, Keyword, Folder with Move..., Added and Modified,
  Open in panel, Open in tab, Copy URL and Delete. A line says "Tags apply to every bookmark of
  this URL" when the URL has several. A folder: Name (not for a root), counts, Sort by name, Open all
  in panels, Delete (not for a root). A selection: count, Move..., an "Add tag to all" field, Open
  all in panels, Delete. A tag: its count, Open all in panels and Remove tag from all. Nothing
  selected: the shown folder's details. `CommitField` changes nothing until Enter or blur, Esc puts
  the text back, and a value the caller refuses goes back marked invalid with the reason: an
  address Bento cannot save, an empty folder name, a new address that has keywords (Places would
  move or drop them; `keywordsWouldBeLost`), a keyword another bookmarked address has
  (`keywordTaken`; tools also refuses one an unbookmarked address has, as a notice), or a keyword
  with a character outside Latin-1 (Places' keyword event cannot carry one). The fields show what the mirror holds, so a refused change leaves the
  old text. `TagsField` shows the tags as a removable Mux `TagGroup` and sends `bookmarks/setTags`
  on every change. A root has no Name field.
- **New bookmark form.** New > Bookmark replaces the inspector with Name, Address and Tags and the
  folder it goes in. Save sends one `bookmarks/create` with the tags and is enabled once
  `parseBookmarkUrl` accepts the address: a scheme Firefox knows is kept whatever follows
  (`tel:123`, `sms:12345`, `mailto:`, `javascript:`, `data:`, `about:`, `file:`, `ftp:`, `place:`,
  `moz-extension:`; `KNOWN_SCHEMES`), then a name and a port with an optional path
  (`intranet:8080`, `localhost:3000/app`, `example.com:8080/x`) gets https, then any other scheme is
  kept as typed; text with no scheme gets https. An empty name becomes the host. New folder creates
  "New folder" at the end and starts its rename; New separator creates one at the end. New is disabled
  in a tag or a search.
- **Open tabs drawer.** Off by default, opened from the tree footer menu or an empty folder. It lists
  the tabs and panels of this window's active workspace with a Save here button each and "Save all
  here" for the shown folder; both are disabled when the content cannot take a bookmark (a tag or a
  search).
- **Selection bar.** In a narrow window, where the inspector is closed over the content, a
  selection of several nodes shows a bar at the foot of the content: the count, Open, Move..., Tag
  (focuses the inspector's tag field), Delete and Clear selection.

### State

Local to the view: the shown location (a folder or a tag), the selection, the search text, the
expanded tree folders, one rename (of a node or a tag), the new-bookmark form, the drawer, the
inspector, the folder picker, one question, the toasts, the right-click menu, the listed backups,
the file actions waiting for an answer and the waiting follow-ups. Persistent state is not local:
the view mode, the sort, the list's columns and the clipboard come from the snapshot and everything
else lives in Places. The view sort is `snapshot.sort`, set with `bookmarks/setSort`
(sortModel.ts). Separators are hidden while sorted, and only a sort by visits reads the visits, so
a visit does not re-sort any other list. Opening several bookmarks sends `prepareOpen`, then
`openAll` or, at Firefox's warning count or above, asks first (openMany.ts): "Open 24 tabs from
“Design”?", naming the folder, the tag or the selection, and saying when only the first 500 open.
The yes sends `openAll` with `confirmed`. The restore question names the backup's date or the
picked file and opens with Cancel focused (`focusCancel`), since a restore cannot be undone. Moving elsewhere (`navigate`, the tag filter going off) drops an open still waiting
for its count and that question (`dropOnNavigate`); the tag merge and restore questions stay. Undo
keys are gated by `undoShortcut`. A location that no longer exists
(a folder deleted elsewhere, a tag nothing carries any more) falls back to the Bookmarks Toolbar
(`resolveLocation`, which hands back the fallback object itself, even when the mirror lacks the
toolbar, so the view does not store a new one each render); the shown folder is expanded in the
tree. A hide clears the search, rename,
form, menu, follow-ups, toasts and any drag, so a reopen paints the reset view on its first frame
(chrome shows the view at once, with no fade to cover a late reset). A show repeats those resets
but the toasts, for a show while the view is already open (an open inline editor is dropped before
the search field takes the focus, whose blur would commit it), and puts the focus in the search
field when chrome allows. Both keep the location, selection, sort, drawer and inspector. The
document stays loaded while hidden, so the location survives until the extension reloads.

### Show and hide events

Chrome dispatches `bento-bookmarks-show` with `detail: { focus: boolean }`: `focus: false` when
something above the view (a prompt, another overlay) holds the focus. `showMayFocus` reads it (an
event with no usable detail, as a story or a test sends, may focus), `useVisibilityTokens` returns
it as `focusOnOpen` together with the show and hide counters, and `BookmarksView` takes it as
`focusSearchOnOpen`: the show still resets the view, but the search field takes the focus only when
it is true. The field's `focus()` runs when the show arrives, usually before chrome has focused the
frame, so it works only because chrome lays the closed host out before it sends the show (the
document's elements are not focusable while its embedder is `display: none`; see the pitfalls in
[overlay-documents.md](overlay-documents.md#bookmarks-view)).

### Esc order

The document handles Esc itself (the chrome listener returns for this frame). One press does one
thing, in this order: an open question goes (its own buttons take Esc first when they have the
focus; this catches a question that did not get it), else an open rename editor cancels, else the
new-bookmark form closes, else a
non-empty search clears, else an inspector that overlays the content (narrow window) closes, else a
drawer that overlays the content closes, else the view closes. A Mux menu (the right-click menu, a
Sort, New or Move menu), a field's own Esc (`CommitField` puts the old text back, `TagsField` clears
its input, the new-bookmark form closes itself, the search field clears itself) and an active drag
take their Esc first. A panel docked beside the content is left alone.

### Narrow layout

The root is an inline-size container (`bento-bookmarks`). Below `68.75rem` (1,100 px at the 16 px
root; a container query cannot read a token) the inspector and the drawer lift out of the grid and
overlay the content's right edge, the Info toggle appears and opens the inspector, and the Back,
Grid, List and Sort labels hide.

### Search

A non-empty query replaces the content with results from all four roots, as rows with a Folder
column: folders by title, bookmarks by title, address or tag, case-insensitive substring match,
ranked title prefix, title, address, tag, and in tree order within a rank. The search text is
deferred (`useDeferredValue`), a search cannot reorder or take a drop into its list, and a move onto
a tree row still works. Enter or the Down key in the search field moves into the results. With the
tag filter on, only bookmarks with that tag are searched; no results there offers Search all folders
(drops the filter, keeps the query) and Clear search.

### Favicon requests

`useVisibleFavicons` watches the `[data-bm-url]` nodes with an `IntersectionObserver` (240 px of
look-ahead) and sends `bookmarks/favicons/request` in batches of at most 50, 60 ms after the first
unknown URL, once per URL per document. A URL the mirror already answered for (an icon or `null`) is
not asked again. A bookmark Firefox has no icon for shows the icon of an open tab of the same page
when there is one, else a globe. A folder tile's mosaic cells are watched like bookmarks. `place:` bookmarks request nothing.

### Undo

Delete removes at once and shows a toast naming what was deleted and saying "Press ⌘Z to undo" for
10 s (`TOAST_MS`), at most three toasts, an older one leaving when a fourth arrives. Before sending
`bookmarks/remove` the view copies the subtree from the mirror (`captureForRestore`) for the toast's
words. The toast has no Undo button: by the time it is pressed, another window or the Library may
have put a different step on Firefox's shared undo stack, which a button would then undo. A removal
over `BOOKMARK_LIMITS.guids` nodes goes as several steps. The toasts (`Toasts.tsx`) are a Bento
composite on Mux `IconButton` and `Text`, not Mux `Toast`, which added about 7 KB gzip to every
overlay document's cold start; `createDismissTimer` holds for the pointer over a toast and the
focus inside it as two separate holds. Undo and Redo of any step are Cmd/Ctrl+Z and
Shift+Cmd/Ctrl+Z (Ctrl+Y elsewhere) outside a text field (`undoShortcut`) and the footer menu's
Undo and Redo, each enabled from `snapshot.undo`. Whatever an undo takes away the view lets go of:
the location falls back and stays there, the rename and the form close, and the selection keeps
what is still shown. The same toast surface carries a file action's outcome, a paste's unreadable
addresses and tools' notices; there is no second notice surface.

### Notices

Every `bookmarks/` action tools serves (not the snapshot, favicon, count or clipboard refresh
requests, and not the file actions, which have `fileResult`) resolves in the store to an
`ActionNotice`: why it failed or was refused, or (`failed: false`) what it did not do. A refusal is
the store's own reason (`#refuse` throws a `Refusal` that `#whenReady` turns into the notice); a
failure is the experiment's `ExtensionError` message without its `bentoPlaces: ` prefix (anything
else arrives as "An unexpected error occurred"). `placesActions.ts` sends a non-null one as
`bookmarks/notice` to the window that sent the action, and the view shows it as a toast
(`actionNotice.ts`: a title per action, the reason as a sentence that wraps). The save popover does
not need it: a create answered with `created: [null]` makes it say "This page couldn't be saved"
(`onFailed` in `saveFlow.ts`) instead of waiting on "Saving to".

### Load failure

`snapshot.status === 'loadFailed'` renders `FailedView` instead of the frame: "Bookmarks couldn't
load", a Retry button and Back to browser. Tools refuses every change in that state, so an editable
view would look like it saves and not. Retry sends `bookmarks/requestSnapshot`; the button reads
"Retrying" until the next snapshot, which either replaces the notice or is a new failed one. Esc
still closes the view and the page's own right-click menu stays out. A `null` snapshot (tools has not
answered yet, at boot with the manager on or just after turning it on) renders `BusyView`: a busy
container with only Back to browser in the header. Esc closes the view there too; without them the
view was a blank window only the shortcut could close.

## Drag and drop and keyboard

### Drag

`useNodeDrag.begin` runs from `onPointerDownCapture` on a node and on a drawer row. Nothing happens
until the pointer has moved 4 px; only then does the hook take pointer capture, so a click, a
double-click and a press on a button inside a row behave as before. A press with Shift, Cmd or Ctrl
selects and never drags, and `data-bm-no-drag` marks parts that do not start one. The source is the
selected nodes (a press inside a selection keeps it for the drag) or one open tab.

While a drag is active a `requestAnimationFrame` loop draws everything imperatively: a clone of the
pressed element follows the pointer (with a count for several nodes), a one-pixel insertion line is
placed from the measured boxes (`drop.ts`), a folder under the pointer is marked
`data-bm-drop-target`, and the list under the pointer autoscrolls near its top and bottom (48 px,
14 px per frame). React renders nothing per move and rows never reflow. The move commits on release.
Esc, `pointercancel`, window blur and a hidden document cancel without a commit.

- **Targets.** A folder tile or row in the content, or a folder row in the tree, takes a drop
  into it (appended; the middle half of a tile). A slot between nodes takes a drop only in a real
  folder shown in Manual order; a tab dropped on a folder shown in another order is appended.
- **Slots.** A slot is Places' own: the position in the folder as it is before the move, counted
  from the first child, with the dragged nodes still in place. `bookmarks/move` takes it as `index`
  and Places allows for the removal, so a drop below the node's own place needs no correction.
  `indexForSlot` sends `null` (append) for a slot at or past the end.
- **Skipped.** A drop that leaves the order unchanged (`isMoveNoop`), a folder dropped into itself
  or a descendant, and nodes dropped into the folder they all sit in send nothing.
- **Tabs.** A tab dropped at a slot is one `bookmarks/saveTabs` with `index` and a request id; a
  tab dropped on a folder appends.

### Cancelled drags

A Mux `Button` does not activate on the pointer release. React Aria's `usePress` waits for the click
that follows and calls `onPress` from it; when that click never reaches its capture listener, it
clicks the button itself 80 ms later. So the click is never swallowed (stopping it made the late
click open a link after a drop onto the source's own place), and the controls ask the suppressor
instead: `isSuppressed()` is checked by the node's click and double-click handlers.
`clickSuppressor.ts` is armed when the drag starts, with the button still down, and stays armed
whatever ends the drag. Esc, a lost window focus and a drop all leave it on through the release of
that pointer (`pointerup` or `pointercancel` with its id) and `RELEASE_GRACE_MS` (120 ms) after it,
which covers the click and the fallback click. A new `pointerdown`, the window `blur`, `cancel()` (a
show or hide) and unmount end it at once. Each gesture has a generation, so the timer of a drop that
is still running when the next drag starts does nothing.

### Reorder settle

`recordFlip` stores the rects of the `[data-bm-flip]` nodes (the dragged node's start comes from the
ghost) before the action goes out, and `playFlip` runs in a layout effect when the mirror's nodes
change. It sets `data-bm-flipping`, whose transition is the `reveal` role on `transform`, and clears
it with `afterMotion({ properties: ['transform'] })`. It does nothing under reduced motion and ends
an unfinished settle before starting another; recorded positions expire after 1.5 s.

### Follow-ups for created items

The view never works out what it created from a mirror diff. Places chooses new GUIDs, so every
create and save carries a request id (`newPlacesGuid()`: 9 random bytes as base64url, 12
characters), tools answers `{ requestId, guids }` in `BookmarksChange.created`, and the shell
mirror keeps the last 100 answers (`created`). `createdGuids(data, requestId)` gives the GUIDs once
every one of them is in the mirror; `resolveGuid` turns a request id into its first GUID. A
follow-up is a `{ ready(data), run() }` pair that waits for that (`followups.ts`,
`settleFollowups` in an effect on the mirror):

- a new folder is selected, scrolled into view and renamed; a new separator or bookmark is selected
  and scrolled into view;
- saved tabs (one request per run of `bookmarks/saveTabs`) are selected and the first is scrolled
  into view, if any of them showed;
- an Undo selects and scrolls to the restored nodes (their GUIDs come back unchanged).

A change another window or an import makes never matches a request the view sent. A request
tools refused or that failed is answered with `[null]`: the follow-up runs, finds nothing made and
does nothing, so it does not wait for ever. Show and hide clear the list.

### Keyboard

- **Content.** The listbox takes one tab stop. Arrow keys move the cursor (a grid moves by row with
  Up and Down, a list ignores Left and Right), Home and End jump, Shift extends the range from the
  anchor, Cmd/Ctrl+A selects all. Enter on one folder navigates into it; on bookmarks it opens
  them as panels (Cmd/Ctrl+Enter as tabs) and closes the view. F2 renames one node that can be
  renamed. Delete or Backspace deletes the selection; Backspace with nothing selected goes up a
  folder. Menu and Shift+F10 open the right-click menu on the cursor's node. Cmd/Ctrl+X and
  Cmd/Ctrl+C cut and copy the selection, Cmd/Ctrl+V pastes ([Clipboard and files](#clipboard-and-files)).
  On a folder row of the tree the same keys cut or copy that folder and paste into it; the tree's
  keys move the focus without opening a folder, so a paste there opens that folder first
  (`treePasteTarget`). The window handler acts only when the key's target is the content, a tree
  folder row, or for cut and copy the view root or body while no text is selected on the page
  (`clipboardScope`; paste needs the focus in the tree or the list, so Cmd+V after a click on plain
  text creates nothing), never a text field (`clipboardShortcut`), a menu, a button or the inspector. It takes the key
  (`preventDefault`) only when it sent an action, so a key that does nothing here keeps its own
  meaning.
- **Tree.** One tab stop for folders and tags. Up, Down, Home and End move; Right opens a folder or
  moves into it; Left closes it or moves to its parent; Enter and Space choose the row.
- **No keyboard reorder.** Moving to another folder has a keyboard route (Move to... in the menus
  and the inspector); changing a node's place inside its folder is by drag only, apart from Sort by
  name.

### Context menus

Firefox's page menu (Bookmark Page, Save Page As, View Page Source) means nothing in this view, so
every `contextmenu` event in the document is handled by the root. `routeContextMenu`
(`contextMenuModel.ts`) walks up from the event target and decides:

| Target | What happens |
| --- | --- |
| A text field (`textarea`, or an `input` that takes text: the search field, the inline editor, every inspector field) | Nothing is intercepted: the native menu stays for cut, copy, paste and spelling. |
| An element with actions: a node (`data-bm-guid`), a tree folder row (`data-bm-tree-guid`), an open tab (`data-bm-tab-id`), the content's background (`data-bm-content`) | `preventDefault`, then the Bento menu opens at the pointer. The nearest mark wins. |
| Anything else | `preventDefault` and nothing opens. |

The menus are the `menuEntries.ts` lists the buttons use, so an action is defined once:

| Element | Items |
| --- | --- |
| Bookmark | Open in panel, Open in tab, Open in new window, Open in new private window, Copy URL, Edit tags, Move to..., Remove tag "x" (inside a tag), separator, Cut, Copy, Paste, separator, Delete. A `place:` bookmark: Move to..., the clipboard group and Delete. |
| Folder (content or tree) | Open all in panels, Open all in tabs, New bookmark, New folder, New separator, Sort by name, then for a non-root Rename, Move to..., separator, Cut, Copy, Paste, separator, Delete. A root: separator, Paste. |
| Separator | Cut, Copy, Paste, separator, Delete. |
| Several nodes | Open in panels, Open in tabs, Open in new window, Add tag..., Move to..., Remove tag "x" (inside a tag), separator, Cut, Copy, Paste, separator, Delete. |
| Background | Bookmark, Folder, Separator, separator, Paste (only in a real folder shown outside a search). |
| Open tab | Save here, Save to... (an outline of every folder). |

The menu is `ContextMenu.tsx`: a public Mux `Menu` with a controlled `open`, no trigger, and a
`Menu.Popup` whose `anchorRef` is an empty absolutely positioned `span` the view places at the
pointer (the recipe in the Mux README). The view fills the window, so the popup is an in-document
popover and the chrome `menu` overlay is not used. It is modal like the other menus; Esc, a click
outside and a choice close it. The open menu holds only the target's GUIDs: the items are rebuilt
from the current mirror, so a change shows at once and a target another window deleted closes the
menu. A show or hide closes it. Copy URL calls `navigator.clipboard.writeText` from the item's own
click or key press; the shell manifest holds only `storage`, and Firefox allows `writeText` during
user activation without `clipboardWrite`, which is unverified in a built Bento (manual step 18).

### Inline editors and focus

A rename uses `InlineEditor`: Enter commits, Esc cancels, blur commits, and `maxLength` is the title
cap. A folder keeps its name rather than losing it to an empty rename. An editor a menu opened (Rename
in a menu) mounts while the closing menu's popup still makes the rest of the page inert, and
`focus()` on an inert field does nothing, which is all `autoFocus` tries. The view uses
`focusWhenReady`, which focuses at once on an ordinary page and otherwise waits for the page to stop
being inert plus one frame, so the menu's own focus return to its trigger does not take it back.
After Enter or Esc on a rename, the focus returns to the content listbox.

A question (`ConfirmBar`) focuses its action button the same way: a restore is asked from the "..."
menu, which is still closing. The folder picker's trigger is an invisible anchor that unmounts with
it, and a tag merge is asked from an inline editor that is gone by the answer, so both would leave
the focus on the body. When a question or the picker opens, the view records where the focus goes
back (`focusReturnTarget`): the element that had it, while it is still on the page; else the
tree's current row when it was asked from the tree; else the content listbox. On closing,
`refocusIfLost` moves it there only if the focus is still on the body.

## Entry points

- **Open.** The command palette's "Open Bookmarks" command in the Commands group (`CommandPalette.tsx`, id
  `nav:bookmarks`) calls `openBookmarksView()`; it is hidden in a private window and while the
  manager is off. `Cmd/Ctrl+Shift+O` is Firefox's Show All Bookmarks key, retargeted by chrome to
  toggle the view ([overlay-documents.md](overlay-documents.md#bookmarks-view)). The toolbar's
  "Bookmarks" button and the popover's and menus' "Open in Bookmarks" send the same
  `BENTO_OPEN_BOOKMARKS_<ts>` title. They open the view where it was; the title carries no folder.
  There is no sidebar footer button: the footer keeps exactly five buttons
  ([sidebar-native-surfaces.md](sidebar-native-surfaces.md#footer-buttons)).
- **Close.** "Back to browser", Esc ([Esc order](#esc-order)), the key again, and opening a bookmark
  (the actions close the view after sending the open). The command palette's "Review duplicate
  tabs" closes it too: the duplicates view opens in the sidebar the Bookmarks view covers, so
  `closeForDuplicatesReview` (`src/bookmarks/`) hears the same `ui/reviewDuplicates` bus action as
  the sidebar and, while the view is shown, sends `BENTO_CLOSE_BOOKMARKS` (chrome hears that close
  only from the view's frame). Before this, the review opened unseen under the view, and a
  collapsed or hidden sidebar was expanded without the user seeing it.
- **No Library hand-off.** The view used to leave for Firefox's Library for import, export and
  backups (`BENTO_OPEN_LIBRARY`, `openLibraryFromBookmarksView`). Those run in the view now
  ([Clipboard and files](#clipboard-and-files)), so the title, its chrome handler and the
  `PlacesCommandHook.showPlacesOrganizer` dependency are gone. The Library stays reachable from the
  app menu and the Bookmarks menu.
- **Open tabs and panels.** `bookmarks/open` with `where: 'panel'` opens a new panel at the end of
  the asking window's active workspace (the `panel/openAt` path, which the address bar and the
  saved-panel favicons also use); `where: 'tab'` opens a new active tab, and with
  `background: true` (a middle-click) a tab that is not selected, so the view stays and keeps the
  focus.

## Clipboard and files

The view's side of the experiment's [Clipboard](#clipboard) and [Files](#files).

- **Clipboard state.** `snapshot.clipboard` (`{ canPaste, cut }`) is the only source: Paste is
  enabled from `canPasteInto(mirror, snapshot, parentGuid)` (the clipboard can paste, the target is a
  folder below the root, and not a cut folder or inside one), and `cut` dims nodes. The view sends
  `bookmarks/clipboard/refresh` on every show, on window `focus` and when a right-click menu opens;
  the menu is rebuilt when the answer arrives (`clipboard` is in its dependencies).
- **Cut and Copy.** `bookmarks/cut` and `bookmarks/copy` with the selection, or the tree folder
  the menu or key is on. They are never split into runs: a second clipboard write would replace the
  first, so more than `BOOKMARK_LIMITS.guids` nodes or a root disables both. Copy URL stays and
  writes only the address (`navigator.clipboard.writeText`).
- **Paste target** (`paste.ts`, the Library's `insertionPoint` for its flat content list): before
  the last selected item (in selection order) in its folder, or at the end of the shown folder with
  no selection; at the end when sorted (an index means nothing there); inside a folder chosen in the
  tree (append); at the end of the shown folder from the background menu. A tag, a search and the
  invisible root are no target. The paste carries a request id; the follow-up selects and reveals
  `createdGuids` once they show, and a `pasteInvalid` with the same id becomes a toast listing the
  addresses (the Library's paste error).
- **Files.** The footer "..." menu, in the Library's order: Back up..., Restore (the automatic
  backups by date and bookmark count, newest first, then Choose file...), Import bookmarks from
  HTML..., Export bookmarks to HTML..., Import from another browser.... Opening the menu sends
  `bookmarks/listBackups`, so Restore lists what is there; until the answer only Choose file... is
  shown. Each file action is `useBookmarkActions` `file` or `restore`: a fresh request id, recorded
  through `ActionUi.fileSent` before sending. `state.fileResult` holds only the latest answer of any
  window, so the view consumes a result only when its id is in its own pending set: a
  `listBackups` answer fills the submenu, a picked restore file becomes the restore question, and
  anything else becomes a toast (`fileNotice`: done, cancelled, unsupported file, not a bookmarks
  backup, or failed with the Library's reason; `busy` says nothing). The dialogs open over the
  window that asked.
- **Restore.** An automatic backup asks at once; Choose file... first sends
  `bookmarks/chooseRestoreFile`, and only a file the experiment found to be a bookmarks backup
  comes back (`picked`, with its name and a token). The question on the question surface
  (`ConfirmBar`) is "Replace all bookmarks?", naming the backup's date or the file, with "Replace
  all", and opens with Cancel focused, so Enter does not replace the bookmarks. Only that button
  sends `bookmarks/restoreBackup` with `confirmed: true` and the backup name or the file's token;
  Cancel and Esc send nothing. The tree reloads by itself afterwards.
- **Import from another browser.** Sends `bookmarks/importFromBrowser` and closes the view, since
  Firefox opens its wizard as a dialog over this window's current tab, under the view.
- **List columns.** The column menu sends `bookmarks/setListColumns` with the toggled list; the view
  draws `snapshot.listColumns`, so the choice is the profile's, not the document's.

## Turning the manager on

`BentoSettings.bookmarksEnabled` is **off by default**. It is an ordinary persisted Bento setting, so
`bento-tools` owns it and every mirror is downstream. Turning it on does not copy, import or migrate
anything, because the bookmarks are Firefox's; turning it off hides Bento's surfaces and gives
Firefox's back. Two things flip with it: the **view** (the command palette entry and
`Cmd/Ctrl+Shift+O`) and the **save popover and bookmarks toolbar** (the star, `Cmd/Ctrl+D` and the
toolbar strip, [below](#saving-pages-and-the-bookmarks-toolbar)).

1. **Tools.** `SettingsStore` defaults it to `false` and keeps it in the sparse `bento.settings`
   overrides, so it is stored only while it is `true`. `_shared/settings-rules.ts` lets the Settings
   palette write it (`settings/update`, boolean only), and `_shared/export-schema.ts` accepts it in
   a stored patch and a backup file. A backup exports it with the other overrides only when it is
   on, an import applies it with the rest of the settings, and Reset Bento returns it to off. When
   it changes, `background.ts` re-sends `panels/sync` for every shown workspace, like the other
   chrome-bound settings. The store follows it (`places/followBookmarksSetting.ts`, registered once
   the settings have loaded): on at boot and turning it on at runtime both start it with
   `init({ announce: true })`, which reads Places and sends one `bookmarks/snapshot` to the regular
   documents, and the documents ask for one as well once their settings say on. Boot does not wait
   for that read. No restart is needed.
2. **Shell.** `useSettingsStore` mirrors it. `forwardPanelsToChrome` (`bridge/useToolsPort.ts`) adds
   `bookmarksEnabled` to the `BENTO_PANELS` payload. The command palette reads the store and
   leaves `nav:bookmarks` out unless it is `true`; a missing snapshot counts as off
   (`useBookmarkManagerOn` and the palette default to `false`). The Settings row is the "Bookmarks
   manager" switch in the Workspaces category (`settingsCatalog.ts`, `categories.ts`, `rows.ts`,
   description in `settingsCopy.ts`), shown in regular windows only, with a matching entry in the
   command palette's `settingsIndex.ts`.
3. **Chrome.** `handlePanelsTitle` hands the value to `applyChromeBookmarksEnabled`
   ([overlay-documents.md](overlay-documents.md#bookmarks-view)). `currentBookmarksEnabled` starts
   `false`, so a window that has not heard from tools yet behaves as with the manager off. While it is
   off, `showBookmarksView` refuses every path (title routes, the key, the toggle), an open view
   closes, the popup is hidden, `Cmd/Ctrl+Shift+O` opens Firefox's Library again, the toolbar is
   Firefox's, the address row and panel header stars toggle Places directly, and `Cmd/Ctrl+D` adds
   the page to Places directly ([below](#manager-off-and-private-windows)).
   `isBentoBookmarksActive` (on and not a private window) is the gate every other chrome path asks.

The three fallbacks (`useBookmarkManager.ts`, `CommandPalette.tsx`, the mount script's
`currentBookmarksEnabled`) and `DEFAULT_SETTINGS` must agree.

### Turning the manager off

Off means Bento does no bookmark-manager work. The follower in `background.ts` calls the store's
`stop()` synchronously inside the same settings broadcast that sends `settings/changed`, so nothing
from the store follows the Off. The follower acts only when `bookmarksEnabled` changes value; other
settings changes leave the store alone. `stop()`:

- removes the four `browser.bookmarks` listeners and `bentoPlaces.onChanged`; the last listener
  gone runs the experiment's `stopWatching`, so the Places observers (page visits included), the
  restore observers and the Mobile pref observer go away;
- clears the quiet and flush timers and the held events, and empties the mirror, tags, visits,
  favicons, remembered undo steps, `created`, the undo state and the clipboard state;
- sets the status `off` and counts a new epoch and load, so a read, favicon, visit or URL lookup
  that was under way finishes without touching the store or sending anything. An action with
  several steps that began before the stop (`saveTabs` after reading the tabs, `openAll` and
  `prepareOpen` after reading Firefox's warning count, `setDefaultFolder` before keeping the new
  folder) checks the epoch after its await and is refused with the Off notice.

While off, `placesActions.ts` refuses every `bookmarks/*` action before it reaches the store (the
store's `active` is the gate): a file action answers `bookmarks/fileResult` with `failed`;
`requestSnapshot`, `clipboard/refresh` and `favicons/request` get no answer (an empty snapshot would
show the view as failed); every other action answers a `bookmarks/notice` "the Bookmarks manager is
off". A write that was queued at the switch is refused by the store with the same notice; one
already inside Places completes but sends nothing. The connect snapshot is not sent. Tools makes no
`bentoPlaces` call while off; the experiment declares no `startup` event, so in a session where the
manager stays off its parent script is expected not to load at all (Firefox loads an experiment's
parent script on first use; not yet checked in the Browser Toolbox). The only bookmark work left at startup is the removal of the prototype's
`bento.bookmarks.v1` key.

The shell drops its copy too: `bridge/useToolsPort.ts` resets `state/bookmarks.ts` when a settings
event says off and drops any `bookmarks` family event while its settings say off, so the view and
popover documents that stay loaded after Off hold nothing. `useRequestBookmarksSnapshot` and the
view ask for a snapshot only while `useBookmarkManagerOn`.

Not the manager, and unchanged while off: the address row star (chrome's `PlacesUtils` lookup and
toggle), the panel header star, `Cmd/Ctrl+D` and the page menus (chrome's `PlacesUtils` add, the
star's path), the Library,
Firefox's bookmarks toolbar, the saved panels (`SavedPanelsStore`) and the address bar's bookmark
results (`AddressSearch`). None of them reads the manager's store. Nothing is deleted in either
direction, and History and Downloads are unaffected.

## Saving pages and the bookmarks toolbar

With the manager on, in a regular window, the bookmark star, `Cmd/Ctrl+D` and the bookmarks toolbar
work on Places through the same mirror. Private windows and the opt-out use chrome's direct Places
paths (the address row and panel header stars' toggles, `Cmd/Ctrl+D`'s add,
[below](#manager-off-and-private-windows)) and Firefox's native toolbar items.

- **Source of truth.** Places. No new action or stored field: a save is `bookmarks/create` with a
  request id, and edits are `update`, `move`, `setTags`, `setDefaultFolder` and `remove`.
- **Which pages.** The ones the shell's `isSavableUrl` accepts: http, https and file. Chrome opens
  nothing for any other page, from any entry point (`isBentoSavableUrlSpec`, kept in step by hand).
- **The star.** The sidebar star is filled when the mirror has a bookmark at the page's `urlKey`
  (`new URL(u).href`) in any folder. The sidebar reports the tab ids with a saved URL to chrome
  (`BENTO_BOOKMARKED_TABS:`, `useBookmarkedTabsSignal`) so the chrome-drawn panel header stars fill;
  it sends nothing while the manager is off, the window is private or the snapshot is not ready.
- **Documents.** Two shell entries, both reading the mirror themselves (`initToolsPort` with the
  `bookmarks` family), so chrome passes only GUIDs and anchors, never favicons. Neither mirrors tabs
  or panels: the edit popover's tab id, URL and title come in the chrome open request, and the
  sidebar-only `BENTO_BOOKMARKED_TABS` hook, which reads the tabs mirror, lives in its own module
  (`src/bookmarks/useBookmarkedTabsSignal.ts`) so these entries do not import it:
  - `bookmarks-popup` (overlay created on first open, full-window transparent host): the save popover (Mux
    `Popover`) and the toolbar's folder and overflow menus (Mux `Menu`). Components in
    `components/BookmarkPopup/`.
  - `bookmarks-toolbar` (persistent frame in `#PersonalToolbar`, the panel trailer pattern):
    the toolbar row. Components in `components/BookmarksToolbar/`.

### Manager off and private windows

`patchBookmarkPageCommand` replaces `PlacesCommandHook.bookmarkPage`, the function behind
`Cmd/Ctrl+D`, the Bookmarks menu and app menu items and the page context menu (Firefox's callers pass
no arguments). Where `isBentoBookmarksActive` is false it returns `addPlacesBookmarkForSelectedPage()`
and never calls Firefox's original ([pitfall](#popover-and-toolbar)).

- **Path.** The add half of the address row star's toggle (`handleSidebarAddressBookmarkToggleTitle`,
  which the row's `signalSidebarAddressBookmarkToggle` reaches through the
  `BENTO_SIDEBAR_ADDRESS_BOOKMARK_TOGGLE:` title): the selected tab's
  `normalizeBookmarkUrlSpec(currentURI.spec)`, eligible when `isBookmarkableUrlSpec` (not empty,
  `about:blank`, `about:newtab` or the panel new tab page; the row's `canBookmark` is the same
  test); `getBookmarksForUrl` with `classifyRegularBookmarks`, so a bookmark in the Saved panels
  folder does not count; `PlacesUtils.bookmarks.insert` into `unfiledGuid` (Other Bookmarks) with
  `contentTitle`, or the spec when there is none.
- **Bookmarked page.** Nothing happens: no removal (the star removes, `Cmd/Ctrl+D` only adds), no
  panel, no error.
- **Known limitation: "Edit" labels.** On a bookmarked page Firefox's
  `BookmarkingUI.updateBookmarkPageMenuItem` relabels the Bookmarks menu item to "Edit This
  Bookmark" and the app menu and page context menu items to "Edit Bookmark". With the manager off
  those items do nothing, by decision: `Cmd/Ctrl+D` never changes an existing bookmark. Firefox
  counts a bookmark in Saved panels too, so on a page saved only as a panel it shows "Edit" while
  `Cmd/Ctrl+D` adds a bookmark. Neither is a regression.
- **Setting not known yet.** `currentBookmarksEnabled` starts false until the window's first
  `BENTO_PANELS` with `bookmarksEnabled` (`applyChromeBookmarksEnabled` sets
  `bookmarksSettingKnown`). Until then the patch returns a resolved promise and does nothing in a
  regular window, so a `Cmd/Ctrl+D` at window start never adds to Other Bookmarks in a window whose
  manager is on. A private window does not wait: it never uses the Bento store, so the setting does
  not change what it does.
- **Races.** The add shares `sidebarAddressBookmarkTogglesInFlight` (key `tabId:spec`) with the
  star, so a second `Cmd/Ctrl+D`, or a star click, while one is in flight is dropped; a tab or page
  change while Places answers drops the add.
- **Redraw.** The row star follows Places (`bookmark-added` schedules a snapshot); the add also
  schedules one and redraws the panel header stars (`refreshPanelHeaderBookmarkButtons`), which only
  read Places when drawn.
- **Return value.** The add's promise, which never rejects: `nsContextMenu.bookmarkThisPage` chains
  `.catch` on it.

### The save popover

Opening it saves the page unless it is already bookmarked: the popover is the confirmation, not a
question. It is `EditPopover`, with the save logic in `saveFlow.ts` and the field state in
`useEditFields.ts`.

- **Save.** On an unsaved URL, the first ready snapshot makes one `bookmarks/create` in the default
  folder (`snapshot.defaultFolderGuid`, else the Bookmarks Toolbar when that folder is gone) with a
  request id, titled with the page title or its address. Until tools answers the GUID and the node
  reaches the mirror the popover shows "Saving to <folder>" (`saveFlow` then switches from the
  request id to the GUID with `resolveGuid`); if it does not arrive within 3 s (`SAVE_ACK_MS`) the
  popover closes and a later ask saves again. A module-level ledger, keyed by page, makes a second
  ask while the first save is in flight (`Cmd/Ctrl+D` twice, the star during a save) reuse its
  request.
- **Existing bookmark.** On a URL that is already bookmarked, it edits the copy in the default folder,
  else the first by tree order. It never creates a second one. A bookmark that was shown and later
  disappears (removed in the Library) closes the popover.
- **Name.** A `TextField` that commits on Enter or blur (`nameCommit.ts` keeps one change in flight).
- **Folder.** A Mux `SelectNative` of every folder in tree order, indented (the Bookmarks Toolbar,
  Bookmarks Menu and Other Bookmarks, and Mobile Bookmarks only when `showsMobileRoot`). Choosing one
  sends `bookmarks/move` (appended) and `bookmarks/setDefaultFolder`, so the next save, and Firefox's
  own star panel, use that folder; Mobile Bookmarks is not a default. The field shows the choice until
  the mirror catches up.
- **Tags.** A `TextField` with removable tokens and suggestions. Enter or a comma adds the typed text,
  pasted text with commas adds several, Backspace in the empty input removes the last token. The
  suggestions are the five most used known tags the bookmark lacks, filtered by what is typed.
  Tags belong to the URL, so the popover says "Tags apply to every bookmark of this URL" when it has
  several.
- **Leaving.** Done, a click outside, and chrome hiding the host (a resize, a tab change) all commit
  what is half typed and keep the save. Esc drops an uncommitted name and the text in the tag input,
  then closes. Remove sends `bookmarks/remove` for that bookmark and closes without committing.
  "Open in Bookmarks" in its header hides the popup and opens the view.
- **Failure.** With `status: 'loadFailed'` the popover says "Bookmarks couldn't load, so this page
  was not saved." with Retry and Done. With no snapshot at all it closes after 3 s.

### The toolbar

- **Contents.** The Bookmarks Toolbar folder in Places order. A bookmark is a button with its icon and
  title that sends `bookmarks/open` (a panel). A folder is a button that asks for a `folder` popup. A
  separator is a vertical hairline. A `place:` bookmark is disabled. A trailing "Bookmarks" button
  opens the view. An empty folder shows "Bookmarks Toolbar is empty".
- **Folder menu.** A Mux `Menu` of the folder's children: a subfolder opens as a submenu, a subfolder
  in that as a second submenu, and a subfolder below that is an item that opens the view
  (`MENU_SUBMENU_DEPTH`, `menuModel.ts`). Only the top-level menu ends with "Open all in panels"
  (`bookmarks/openAll`, disabled with no openable bookmarks) and "Open in Bookmarks". An empty
  folder lists a disabled "Empty".
- **Overflow.** Every entry stays in the row; one that does not fit gets `data-bm-out` (out of the
  layout and the tab order, still measurable). `visibleEntryCount` turns the measured widths into
  how many fit, a `ResizeObserver` re-measures, and `splitToolbar` moves a separator that would end
  the row out with the rest. The overflow button asks for an `overflow` popup listing the hidden
  GUIDs, with no separator at either end.
- **Favicons.** Requested once per URL per document (`useRequestFavicons`, a module-level set, at most
  64 per request); a popup menu level asks when it mounts.
- **Visibility.** The root attribute `bento-bookmarks-toolbar` swaps Firefox's toolbar contents for
  the Bento frame; `Cmd/Ctrl+Shift+B` and the visibility pref (Bento default `never`) are Firefox's
  and unchanged. The frame is created the first time the toolbar shows.
- **Look and motion.** The toolbar is a rounded strip over the panel column, not a row under the top
  bar: its top lines up with the sidebar's workspace switcher, its left and right edges with the
  panels (the panel strip's gutters, in every sidebar mode), its corners use the panels' radius and it is one panel gap above them. Showing it grows
  the strip and shrinks the panels' height in one motion (the reveal spring pair) while the sidebar
  stays still; its buttons slide and fade in, and out faster on the dismiss pair on a hide. Reduced
  motion shows and hides at once. The geometry, alignment source, motion and pitfalls are in
  [address-entry.md](address-entry.md#bookmarks-toolbar-strip).

### Bridges

Contract in `bridge/bookmarkPopup.ts`; the chrome side is in
[overlay-documents.md](overlay-documents.md#bookmark-popup-and-toolbar).

- **Shell to chrome titles.** `BENTO_BOOKMARK_POPUP_OPEN:` (the sidebar or the toolbar frame, with a
  frame-local anchor and a request of kind `edit { tabId, url, title }`, `folder { guid }` or
  `overflow { guids }`; chrome validates the kind, the GUID shape and the anchor),
  `BENTO_BOOKMARK_POPUP_CLOSE:` (popup frame), `BENTO_OPEN_BOOKMARKS_<ts>` (popup and toolbar,
  Open in Bookmarks), `BENTO_OPEN_CONFIRM` (popup frame, the open-many question of a folder
  menu, through `requestConfirm`) and `BENTO_BOOKMARKED_TABS:` (sidebar).
- **Chrome to documents.** `ui/bookmarkPopup/open` on `bento-shell-bus` (document-local, window
  stamped, anchor in host coordinates), and the sidebar-address bus message
  `bookmark-popup-request` for `Cmd/Ctrl+D` and the other `PlacesCommandHook.bookmarkPage` entries.
  The row answers with an `edit` open when its star is laid out; otherwise chrome anchors the
  popover at the active panel after the timeout.
- **Popup to toolbar and sidebar.** `opened` and `closed` notices on `bento-bookmark-popup-bus` drive
  the pressed state of the button that asked.

**Not built.** Dropping links or tabs on the toolbar; address-bar results from the mirror
(`AddressSearch.ts` still searches Places through `browser.bookmarks.search`); import, export and
backups in the view (they stay in the Library).

## Manual verification

Unit tests cover the mirror, the burst logic, the validators, the view's pure modules and the popup's
save flow. They cannot reach Places or the chrome host, so verify these in a built app. Steps 1 to
11 are the Library interop, the part only a real Places can prove.

1. **terminal**: build and launch with a profile that survives a relaunch. After a change to
   `bento-tools` or `bento-shell` source:
   ```sh
   pnpm --filter @bento/tools build && pnpm --filter @bento/shell build && pnpm run import
   mkdir -p "$HOME/bento-test-profiles/bookmarks"
   engine/obj-bento/dist/Bento.app/Contents/MacOS/bento --new-instance --jsdebugger --profile "$HOME/bento-test-profiles/bookmarks"
   ```
   After a change under `src/browser/`, `patches/` or `prefs/`, run `pnpm run build` instead of the
   first line. A change to the experiment takes the first line, plus a `bento-tools` manifest
   version bump when the schema changed. Quit and relaunch after either: the tools background and
   the experiment evaluate once.
2. **Bento window**, first launch of the profile (manager off): press `Cmd+Shift+O`. Firefox's Library
   opens as its own window; close it. Open the command palette and search "Bookmarks": there is no
   "Open Bookmarks". Press the sidebar star on `https://example.com`: Firefox's native star panel
   opens. Press `Cmd+Shift+B`: Firefox's own bookmarks toolbar shows; press it again to hide it.
3. **Bento window**: open Settings from the command palette (Open Settings), go to Workspaces and
   turn "Bookmarks manager" On. Close Settings.
4. **Bento window**: press `Cmd+Shift+O`. The view opens over the window at once, with no fade; the
   toolbar strip stays and its controls are gone from it. The tree lists Bookmarks Toolbar (selected), Bookmarks Menu
   and Other Bookmarks, and no Mobile Bookmarks. The command palette now has "Open Bookmarks".
5. **Bento window**: press Esc to close the view, then open Firefox's Library from the app menu
   (Bookmarks, Manage Bookmarks). Leave the Library open.
6. **Library window**: select Bookmarks Toolbar and create a folder named "Lib folder" (Organize,
   New Folder). Open it and add a bookmark (Organize, New Bookmark) named "Lib one" at
   `https://example.com/one`, with tags `alpha, beta` and keyword `lib1`.
7. **Bento window**: press `Cmd+Shift+O` again. Without a reload the toolbar folder shows "Lib
   folder"; open it: "Lib one" is there. The tag list at the bottom of the tree lists alpha and beta
   with a count of 1. Select "Lib one": the inspector shows both tags and the keyword `lib1`.
8. **Bento window**: in the inspector, remove the beta token, type `gamma` in the tag input and
   press Enter, then change Keyword to `lib2` and press Enter.
9. **Library window**: select Tags in the left pane: alpha and gamma are listed, beta is not. Open
   "Lib one"'s properties: keyword `lib2`. **Bento window**: type `lib2` in the address bar and
   press Enter: `https://example.com/one` opens. Then edit tags in the Library and see them in the
   view without reloading.
10. **Library window**: right-click Bookmarks Toolbar in the left pane and choose Sort By Name (this
    reorders the stored bookmarks; the Views menu's Sort only changes the Library's own display).
    **Bento window** (view open behind it): the order of the toolbar folder changes to match,
    arriving as moves with no reload and no flash of an empty folder.
11. **Library window**: Import and Backup, Import Bookmarks from HTML..., choose a file with more
    than 100 bookmarks (Export Bookmarks to HTML from a profile that has them). **Bento window**,
    view open: within about half a second of the import finishing the tree, counts and tags update
    once, and no row is missing. Then Import and Backup, Restore, Choose File..., pick a text file
    renamed `.json`: Firefox reports the error and the view keeps showing the tree Places holds.
    (The Library has no check of its own: a valid JSON file that is not a backup, such as a
    `package.json`, erases every bookmark there. Bento's Restore refuses it, step 28.)
12. **Bento window**: default folder agreement. Press the star on `https://example.org`: the star
    fills, the popover shows "Saving to Bookmarks Toolbar", then the form ("Saved to Bookmarks
    Toolbar"). Set Folder to "Lib folder" and press Done. Open Settings and turn the manager Off, then
    press the star on `https://example.net`: Firefox's native panel opens with the folder "Lib
    folder". Choose Other Bookmarks there and press Done. Turn the manager On, press `Cmd+Shift+O`
    and then Esc (opening the view re-reads the default folder), and press the star on
    `https://example.com/three`: the popover says "Saved to Other Bookmarks".
13. **Bento window**, view open: drag "Lib one" above another item in its folder, then onto a folder
    tile, then onto a folder row in the tree. After each, **Library window** shows the same folder
    and order. Press Esc mid-drag: nothing moves. Drop an item on its own place and drag a folder
    onto itself: nothing is sent and nothing flickers. Drag with several items selected (Shift-click
    a range).
14. **Bento window**: delete a folder that holds tagged bookmarks (select it, Delete), then press
    Cmd+Z (the toast names the folder and says Cmd+Z undoes it; it has no Undo button). The folder returns at the same position with its bookmarks; the inspector's
    Added dates are unchanged; **Library window** shows the same tags and keywords. Delete it again,
    then in the **Library window** press Cmd+Z: the folder returns; Cmd+Shift+Z removes it again.
    In the **Bento window** rename a bookmark, then press Cmd+Z in the **Library window**: the old
    name comes back in the view. Delete a bookmark in the view, rename another in the Library, then
    press Cmd+Z: the rename is undone first (it is on top). Delete the last bookmark of a
    tag and see the tag leave the tree.
    Keywords and URL changes: in the **Browser Toolbox Console** paste
    `await PlacesUtils.keywords.insert({ keyword: 'pd', url: 'https://example.com/one', postData: 'q=%s' })`.
    **Bento window**: the bookmark's `keywords` (Browser Toolbox, `browser.bentoPlaces.getTree()` in
    the bento-tools context) lists `lib2` and `pd`. Delete "Lib one" and press Cmd+Z. **Browser
    Toolbox Console**: paste `(await PlacesUtils.keywords.fetch('pd')).postData`; it prints
    `"q=%s"`. **Bento window**: change "Lib one"'s address in the inspector to
    `https://example.com/pd`; the inspector still shows a keyword, the one the Library's properties
    for "Lib one" show.
15. **Bento window**: tree footer "..." menu, Show open tabs. Drag a tab onto a folder tile and onto a
    gap between tiles (it lands there), press "Save here" on another, then "Save all here".
    Internal pages (`about:`) are not listed. With a tag selected, both buttons are disabled.
16. **Bento window**: type text in the search field. Results come from every folder with their folder
    path, title prefixes first. Esc clears the search; Esc again closes the view. Open a bookmark
    from a result (Enter, then Enter). Select a tag, then search: only that tag's bookmarks match;
    with no match, Search all folders drops the tag and keeps the text.
17. **Bento window**: resize the window below 1,100 px. The inspector is gone and an Info toggle
    shows; the drawer, when open, overlays the content. Esc closes the inspector or drawer first,
    then the view. Back to browser shows only its chevron. Shift-click a range: the selection bar
    slides up with Open, Move..., Tag and Delete; Clear selection slides it out.
18. **Bento window**: keyboard only. Tab into the tree and use the arrow keys, Left and Right to
    close and open folders. Tab into the content: arrows (grid and list), Home, End, Shift+arrows,
    Cmd+A, Enter, Cmd+Enter, F2, Delete, Backspace on nothing selected. Shift+F10 opens the menu
    under the cursor's node and Esc returns the focus. Choose Copy URL and paste into the search
    field (the clipboard path is unverified without `clipboardWrite`).
19. **Bento window**: right-click a bookmark, a folder, a separator, several selected items, a tree
    folder, an open tab and the empty background: each opens the menu listed under "Context
    menus" at the pointer, with no Firefox page menu. Right-click the search field: the native menu.
    Right-click the header: nothing shows.
20. **Bento window**: open a folder with 200 or more bookmarks (step 11's import) and scroll:
    icons appear as rows enter view. Bookmark a page you have visited (an icon) and a `data:` page
    (a globe).
21. **Bento window**: switch to List, quit and relaunch the same profile (step 1's launch command):
    the view reopens in List. Switch back to Grid.
22. **Bento window**, toolbar and popover: press `Cmd+Shift+B`. The strip grows under the top bar
    while the panels shrink in one motion; the sidebar does not move. It shows the Bookmarks
    Toolbar folder: bookmarks as buttons, folders as menus (Open all in panels, Open in Bookmarks;
    with `browser.tabs.maxOpenBeforeWarn` set to 3 in about:config, Open all in panels on a folder
    of exactly three bookmarks shows the window's confirmation first, and Open opens them),
    a separator (Library: right-click, New Separator) as a hairline, and a "Bookmarks" button that
    opens the view. Narrow the window until the overflow button appears. A bookmark added to the
    folder in the Library appears at once. Create a saved search in the Library (a `place:` item):
    its button is disabled. Empty the folder: "Bookmarks Toolbar is empty".
23. **Bento window**: press `Cmd+D` on a saved page with the page focused, then with the sidebar
    collapsed: the popover opens at the sidebar star, then at the top right of the active panel. Type
    a new name and press Esc: it closes and keeps the old name. Remove deletes the bookmark and
    the star empties. In a split layout the panel header star of each saved page is filled.
24. **Bento window**: open a private window. `Cmd+Shift+O` opens Firefox's Library, the command
    palette has no "Open Bookmarks", the toolbar is Firefox's, and Settings has no Bookmarks
    manager switch. On an unsaved page press `Cmd+D`: no panel opens, the sidebar star fills, and
    the bookmark is in Other Bookmarks with the page title. Press `Cmd+D` again: nothing changes
    (the bookmark stays, no error in the Browser Console). On `about:blank`, `Cmd+D` does nothing.
25. **Bento window**: with the view open, open Settings over it (command palette, Open Settings) and
    turn Bookmarks manager Off: the view closes and Settings stays. `Cmd+Shift+O` opens the Library,
    the toolbar is Firefox's, and `Cmd+D`, the Bookmarks menu's Bookmark Current Tab and the page
    context menu's Bookmark Page add the page with no panel, as in step 24.
    Turn it On: the Bento ones return without a restart. Quit and relaunch with it Off: the
    setting and the Library key hold. **Browser Toolbox Console**, with it Off: no `bentoPlaces`
    call runs (a breakpoint in the experiment's `canPaste` and `getTree` is never hit while pages
    load and the star is used), and turning it On and Off again needs no restart.
26. **Bento window**: check the macOS window buttons stay visible and the window still drags from the
    top strip while the view, the popover and the toolbar menus are open and after they close.
27. **Bento window**, clipboard, with a Library window open beside it: select two bookmarks and
    press Cmd+C, then in the Library select a folder and Edit > Paste: both appear there. Copy a
    bookmark in the Library and press Cmd+V in the view with one bookmark selected: the copy lands
    before it and is selected. Cut a folder with Cmd+X: it dims in the content and the tree; paste
    it in another folder: it moves and is no longer dimmed; Cmd+V again pastes nothing. Cut, then
    copy text in another app and come back: the dimming is gone. Cut a bookmark, start pasting it
    and copy text in another app before it lands: that text is still on the clipboard. Copy two
    lines of addresses in a
    text editor and paste in the view: two bookmarks. Copy "not a url" and paste: a toast lists it.
    Press Cmd+C in the search field and an inspector field: the text is copied, not the bookmarks.
    Right-click a tag: no Paste. Sort by Name, select a bookmark and paste: it appends.
28. **Bento window**, files, from the "..." menu: Export bookmarks to HTML... (the dialog's title is
    the Library's, over this window; Save, then Cancel on a second try: "Bookmarks exported", then
    "Export cancelled"), Import bookmarks from HTML... with that file (the tree reloads, a toast
    says imported), Back up..., then Restore: the submenu lists the automatic backups by date;
    choose one: the question "Replace all bookmarks?" names its date, opens with Cancel focused, and
    Enter or Cancel changes nothing; choose it again and Replace all: the tree is replaced. Restore
    > Choose file... with a `.txt` file: "Restore failed", "Unsupported file type"; with a
    `package.json`: "Restore failed", "The file is not a bookmarks backup", and every bookmark and
    Undo are still there; with the file Back up... wrote: the question names the file. With a
    second window in front, start Back up... from the view in the back window: the dialog opens
    over the back window. Give an address two keywords with different POST data, back up, remove
    the second keyword, restore the backup: both keywords are back. Import from another browser...: the view closes and
    Firefox's import wizard shows in a tab; check it lays out in Bento's preferences page.
29. **Bento window**: middle-click a bookmark: a tab opens behind the view, which stays open with the
    focus where it was. Switch the list's columns, quit and relaunch: the columns hold.
30. **Bento window**, keys and focus: select a bookmark, drag over its Added date in the inspector and
    press Cmd+C: the date text is copied (paste it in the search field), not the bookmark. Click
    plain text in the inspector so nothing is selected and press Cmd+V, with an empty clipboard and
    with a bookmark copied: nothing happens (paste needs the focus in the tree or the list). In the tree, arrow down to a folder that is not shown and press Cmd+V with a
    bookmark copied: that folder opens and the copy is in it.
31. **Bento window**, questions: open "...", Restore, an automatic backup: the question's Cancel
    button has the focus (a screen reader announces the question); press Esc: the question goes
    and the view stays. Rename a tag to another tag's name with Enter, then Cancel: the focus is on
    the tag's row in the tree. Open a folder with exactly the warning count of bookmarks and choose
    Open all in tabs: the question names the folder; click another folder: the question goes.
32. **Bento window**, folder picker: Move to... from a right-click menu, then Esc: the focus is back
    in the content. Move to... from the inspector, then Cancel: the focus is back on its Move...
    button. Select several items in a narrow window and press Delete in the selection bar twice
    quickly: the second click does nothing.
33. **Bento window**, Places edges (each also one Cmd+Z in the Library): give `https://example.com/w`
    keyword `w` in the Library, then (no view control sends a keyword at creation) in the
    **Browser Toolbox Console**, bento-tools background context, run
    `await browser.bentoPlaces.create({ parentGuid: 'unfiled_____', type: 'bookmark', url: 'https://example.com/w', keyword: 'wiki' })`
    and press Cmd+Z in the view: `w` is back. Give an address two keywords with different POST data,
    delete its only bookmark and press Cmd+Z: both are back. Rename tag `alpha` to
    `Alpha`: every bookmark keeps it; undo: `alpha` again. Delete a folder of 200 bookmarks and press
    Undo: the view reloads once and the folder is back. Restore a backup: Undo is disabled here and
    in the Library. Delete the two-keyword bookmark again, Undo, Redo, Undo: both keywords are back.
    Give "Lib one" a keyword and type another keyworded bookmark's address in its Address field:
    refused, with the reason. Type `書` as a keyword: refused, with the reason. Type `tel:123` as an
    address: it is kept as `tel:123`. Select two bookmarks, one tagged `work`, and add tag `WORK`
    to both, then Cmd+Z: the first still has `work`. In the inspector change only the case of a tag
    and press Cmd+Z: the bookmark keeps the tag. Save a search on tag `alpha` in the Library, rename
    `alpha` to `Alpha`, then to `Beta`: the search lists the `Beta` bookmarks.

## Pitfalls

### Data layer

- Places reports no sibling reindex and no event for the descendants of a removed folder, and a Library
  "Sort by name" arrives as one move per child. `PlacesMirror` keeps indexes dense and drops subtrees
  itself, and `removed` in a delta lists every node it dropped. A new write path must go through
  a PlacesTransactions transaction and let Places' events update the mirror; never edit the mirror
  from an action, and never write through `PlacesUtils.bookmarks` directly, or the Library's Undo
  skips the edit.
- A consumer must remove exactly the GUIDs in `removed`. A delta can hold "B moved out of A" and "A
  removed": with a subtree walk the shell deleted B's unchanged children, which no upsert brings
  back.
- Two index meanings. The index in `onMoved` and in a `PlacesNode` is the node's final position. The
  `index` of `PT.Move` and `moveToFolder` (and so of `bookmarks/move`) is the drop slot counted before
  the move, with `-1` appending. Places allows for the removal, so do not pre-correct a slot for a
  node moving down inside its own folder; a correction there shifts every drop by one.
- A burst drops events until Places is quiet (500 ms, each event of any kind pushes it back) or a
  restore ends, then replaces everything with a snapshot. Nothing that only a delta carries survives
  a burst, so state a document needs must also be in the snapshot. A restore `failed` also reloads, so
  a corrupt file leaves the real tree on screen.
- The shell applies `removed` before `upserts`. A node removed and put back in one delta must end up
  present.
- Tags belong to a URL, not a bookmark, and `promiseBookmarksTree` returns them as a comma-separated
  string, so a tag cannot contain a comma. The popover splits pasted text at commas; the inspector's
  tag field silently rejects a tag with a comma.
- Changing a bookmark's URL: `Bookmarks.update` awaits `keywords.reassign()` before it notifies
  `bookmark-url-changed`, so the keyword events (`''` for the new URL, then the moved keyword) come
  first. Clearing the keyword on the URL change erased the moved keyword; the mirror keeps it and
  takes `fetchUrlMeta(newUrl)` instead. `reassign` also deletes the keywords the new URL had, and
  `EditUrl`'s undo moves the moved ones back without restoring those: never send a URL change
  between two URLs that both have keywords (the experiment and the inspector refuse it).
- A URL can hold several keywords, one per POST data. A node carries all of them (`keywords`,
  in Places' cache order) and `keyword` is the first. `EditKeyword` puts the new keyword on the
  URL its `oldKeyword` names, so the experiment checks `previous` belongs to the bookmark's URL;
  a keyword another URL has would otherwise be moved, with the new one, to that URL.
- `keywords.fetch({ url })` lists a URL's keywords in the order the cache got them, and a renamed
  keyword is new, so it goes last. `setKeyword` takes the shown keyword (or the UI's `previous`)
  and replaces that one, never "the first".
- `setKeyword`'s `keyword` and `previous` are both optional in the schema, and Firefox's argument
  matching skips an earlier optional parameter first. Always pass all four arguments (`null` for
  none).
- A `fetchUrlMeta` answer can be older than an event that changed a field and another that changed
  it back. Comparing values with the node at request time let that stale answer overwrite both;
  the mirror compares per-field revisions instead.
- Sync's merge (`SyncedBookmarksMirror`) reports a new bookmark's tags only in `bookmark-added`'s
  `tags` field, sends no tags or keyword event, and its keyword only invalidates the cache.
  `browser.bookmarks.onCreated` strips both, hence the experiment's `bookmark-added` listener. Its
  changes can arrive before `onCreated`, so the store holds them; they must not trigger a read.
- Held changes expire per event. With one timestamp per node (its first event), a fresh change that
  joined an old one was dropped with it when `onCreated` came, restore-time corrections included.
- Sync can report a removal before a move out of the removed folder, and deduplication renames a
  GUID (`bookmark-guid-changed`, not forwarded by `browser.bookmarks`). Either leaves an event for a
  node the mirror lacks; that event must lead to a quiet full read, never be ignored.
- `onCreated` has no `lastModified`, so the mirror sets it to `dateAdded`. An undo restores the old
  modified time in Places; the `added` change (`Bookmarks.fetch` on `bookmark-added`) brings it,
  held when it arrives before `onCreated`.
- No PlacesTransactions transaction takes a GUID, so a client cannot choose the GUID of a node it
  creates. Request ids and `BookmarksChange.created` stand in; a follow-up must wait for both the
  answer and the node (`createdGuids`).
- Places has no event for its undo stack. The store reads it after its writes and after each delta
  with node changes; a Library action that changes the stack and no bookmark (Clear History of the
  undo stack, an undo that fails and clears it) is not noticed until the next delta.
- The delete toast has no Undo button. A named undo (`bookmarks/undo { requestId }`) is checked just
  before `PT.undo()` is queued, not inside PlacesTransactions' queue, so a Library undo, redo or
  batch already waiting there could run first and the button would then undo a different edit; the
  exported API cannot undo only a given entry inside the queue. The toast says Cmd+Z undoes the
  delete instead. History entries are numbered by identity; if Firefox ever copies them, every named
  undo is refused.
- Replay visits that arrive during a full read. The read's visits query runs first, so a visit
  reported before the tree finished was overwritten by the older count. The first load reads the
  view preferences and the clipboard before its passes, not after: a visit (or a structure event)
  that arrived while those waited fell between the last pass and the end of the read and was lost.
- `PT.Tag` creates a bookmark in Other Bookmarks for a URL that has none; tools refuses
  `tag` and `setTags` for such URLs.
- `PT.batch` logs a failed member and goes on, so a batch rejects only when it cannot start; a
  creation reports failure only by its missing GUID.
- `browser.bookmarks.getTree()` hides the tags root and `getChildren` and `getSubTree` walk the whole
  subtree on each call. Read the tree once (`bentoPlaces.getTree`) and never per folder.
- An experiment method must throw `ExtensionError`; a plain `Error` reaches the extension with a hidden
  message. A schema change needs a `bento-tools` manifest version bump, because the schema is cached by
  version. The Places listeners must exist only while a context listens.
- `page-icon:` cannot load in the extension process, so icons travel as data URLs. `favicon-changed`
  fires for every page, not only bookmarked ones; the store acts only on a cached URL that has a
  bookmark. A `null` icon is cached and shown as a globe until Firefox reports a change.
- `PT.Remove`'s undo re-creates each removed subtree with `Bookmarks.insert` one node at a time and
  is not atomic; a subtree whose parent is gone is skipped (logged by Places). It ignores charsets,
  hence [Charsets](#charsets).
- `getVisits` and `getUndoState` are part of the full read but must not fail it: a failed read is
  logged and leaves them empty.
- The default folder is refreshed only by a full read, by `bookmarks/setDefaultFolder` and by
  `bookmarks/requestSnapshot`. Firefox's own star panel (a private window) changes the pref without an
  event, so a popup document that was not asked since then can save into the older folder. A change
  made while the manager is off is read when it is turned on, because that start reads the whole tree. The view asks on every show, so opening it refreshes the folder for everyone.
- Every `requestSnapshot` reply is a full snapshot to the regular audience, so each view show rebuilds
  the indexes in every shell document that reads bookmarks. Deltas keep the rest of the time cheap.
- `bookmarks/open` does not wait for earlier opens, and `panel/openAt` reads the insert position
  before it creates the tab, so several concurrent opens can land out of order. Only `openAll`,
  which opens one panel after another, keeps an order. The view therefore sends every open through
  `bookmarks/openAll { guids, where }` (`useBookmarkActions.ts`), so a multi-selection or a tag opens
  in selection order, and keeps the first 500 of a longer list because the wire refuses more. A folder
  uses `{ parentGuid, where }`. The toolbar and popup still send one `bookmarks/open` for one click.
- `savedPanelsFolderGuid` is in the snapshot and not in deltas; nothing in the view reads it yet.
- Never read `bento.bookmarks.v1` again. The prototype's data is deliberately discarded.
- Keep the schemes in step by hand: tools opens and saves http, https, file and about
  (`urls.ts`, which also sets `openable`), the drawer lists http, https and file
  (`isSavableUrl`), and chrome opens the popover for http, https and file
  (`isBentoSavableUrlSpec`). `create` and `update` accept any URL Places takes, bookmarklets
  included, but `open` never follows one that is not `openable`.
- A private window must not receive `bookmarks/*` events. They are in `WORKSPACE_BOUND_EVENTS` and sent
  to the regular audience; a new event type needs both.
- Keep the clipboard in the Library's format. The flavour order, `wrapNode`'s JSON with `instanceId`
  and the `action,profile` flavour are what let the Library move a Bento cut and Bento move a
  Library cut; a hand-built serialization or a missing `instanceId` makes every cross paste a copy
  and refuses folders. Clear a pasted cut with `text/x-moz-place-empty` (an empty transferable can
  crash), and set the new cut's owner before `setData`, or the old owner's `LosingOwnership` reports
  the new cut as lost.
- Never let one clipboard item fail a paste: `handleTransferItems` throws for an unsupported type or
  a foreign folder, which would drop every other item. Items are checked and rebuilt first.
- Never run a file dialog inside the write queue: an open dialog would hold every bookmark edit.
  Never pass a path between tools and the experiment; a restore names a backup by file name, or a
  picked file by its one-use token.
- Never open a file dialog or the migration wizard over the front window. A dialog belongs to the
  window that sent the action (`windowOf`); with the front window, a regular window's dialog could
  appear over a private one.
- A restore without `confirmed: true` must do nothing: the wire guard, the store and the experiment
  each refuse it. A finished restore clears the shared undo stack, or an Undo afterwards replayed a
  step into the replaced tree.
- Never hand `BookmarkJSONUtils.importFromFile` a file the experiment has not checked, and check it
  again just before. `import` erases everything first and skips roots it does not know, so a JSON
  file that was not a backup left no bookmarks, no undo history and a `done`.
- Never let a keyword outside Latin-1 reach Places. `PlacesBookmarkKeyword.keyword` is a
  `ByteString`; the event is built after the keyword was written, so the write happened, the
  transaction threw and no undo step was recorded. Check after lower-casing (İ gains a combining
  dot). A `previous` keyword is not checked, so one that is already there can still be replaced.
- Places keeps one keyword per URL and POST data, and `keywords.insert` deletes the URL's other
  keyword with the same POST data. A keyword at creation must name that one as `oldKeyword`, or
  the URL's keyword was deleted with no way back; re-inserting a remembered keyword must skip one
  another URL holds (it would move) and POST data the URL already has a keyword for.
- Never use `RenameTag` for a change of case. `Tag` and `Untag` find a tag case-blind
  (`TaggingService._getItemIdForTag`) while `PT.Tag` counts new tags case-sensitively, so its undo
  untags the first URL with the tag and keeps the new case. Retitle the tag's folder instead, also
  when `setTags` recases a tag on one URL (it used `Tag`, whose undo untagged that URL). For the
  same reason, tag in the spelling Places has (`fetchTags`): `WORK` on a selection where a URL had
  `work` made its undo remove `work` from that URL.
- Move the saved searches with a tag rename yourself, case-blind, in the same step. `RenameTag`
  rewrites only `place:` queries naming the exact old spelling and a retitle rewrites none, so after
  `work` to `Work` to `Reading` a search for `work` named a tag that no longer existed.
- Keep what a removal remembered for as long as its undo step lives, not until the first undo. A
  redo removes the keywords again, and the second undo found nothing to put back.
- Clear the clipboard after a cut's paste only when the paste moved something and the clipboard
  still holds the snapshot the paste read: a slow paste otherwise wiped what the user copied
  meanwhile. Comparing the action and Places text before and after cleared an identical second cut;
  only the snapshot's `valid` (the sequence number) tells them apart. Undim the cut from that same
  verdict (`cleared`), or a cut made during the paste lost its dimming.
- A named undo needs the step the removal itself added. Reading the stack after the
  write could name a Library step that landed between, and a batch whose first member fails joins
  the step below; `newStep` returns `null` then rather than a wrong id.
- Answer every create, save and paste that carries a `requestId`, also a refused or failed one
  (`[null]`), or the view's follow-up (and the folder picker's New folder) waits for ever.
- Count `bookmark-added` across notifications, not per notification. `PT.Remove`'s undo
  (`createItemsFromBookmarksTree`) inserts one item per `Bookmarks.insert`, and a paste one per
  transaction, so each arrives alone; only `insertTree` (a migration) notifies many at once. A
  per-notification count never tripped for the undo of a large delete.
- An experiment API script runs in ExtensionCommon's `_createExtGlobal` sandbox, which has no web
  globals: no `URL`, `URLSearchParams`, `TextEncoder`, `TextDecoder`, `fetch`, `structuredClone`,
  `atob` or timers. A bare `new URL(...)` threw a `ReferenceError` that `requireUrl` caught as "not a
  valid URL", so every create, address edit, tag, paste and restore was refused in the browser while
  the Node tests passed. Take a web global with `XPCOMUtils.defineLazyGlobalGetters(lazy, [...])`
  (as Firefox's ext-toolkit.js does) or `Cu.importGlobalProperties`, never from another experiment
  (bento-privacy imports some into the shared scope, but only once it has loaded).
  `experimentGlobals.test.ts` lints every api.js against the sandbox's list (`experimentSandbox.ts`,
  a copy of `_createExtGlobal`'s), and `loadExperiment` gives the runtime tests a recording stand-in
  for every Node global the sandbox lacks, so a touched one fails the test even when the code
  catches the error.
- `BookmarkJSONUtils.import` erases before it inserts and reports only a count: it skips a sole
  bookmark with a numeric title (0 back) and throws half way on tags that are an array. Restore from
  a staged copy of the checked bytes, after a safety backup, and put that back when the import
  throws or brings back nothing from a file that has bookmarks. Clear the undo history whenever the
  import ran, not only on success.
- An address change onto a URL with keywords: `keywords.reassign` moves the old URL's keywords there
  and drops the new URL's, and `EditUrl`'s undo moves whatever the new URL then holds back, its own
  keywords included. Refuse any keyworded destination. A keyword another URL holds is refused, not
  moved: `EditKeyword`'s undo removed it from both. A replaced keyword beyond Latin-1 is removed
  outside the step: its reinsertion on undo throws in Places' notification and
  `PlacesTransactions.undo` clears the whole history. Firefox's own `Remove` undo still reinserts a
  URL's first keyword through `insertTree`; a legacy non-Latin-1 first keyword can break that undo
  (Firefox's behaviour, not changed here).
- Tag a new bookmark in the spelling Places has for each tag: `NewBookmark`'s undo untags
  case-sensitively, so creating with `WORK` and undoing stripped `work` from the URLs that had it.

### View

- Start a drag from `onPointerDownCapture` and take pointer capture only after the 4 px threshold, so a
  click or double-click on a node still reaches its handlers. React Aria's `usePress` stops
  `pointerdown` from bubbling for a Mux button, so a bubble-phase handler on a row or drawer entry
  never sees a press that starts on one; parts that must not start a drag carry `data-bm-no-drag`.
- Never `stopPropagation` the click that follows a drag. React Aria fires `onPress` from that click,
  and when it does not see one it clicks the target itself 80 ms later, after the suppression has
  ended (see "Cancelled drags").
- Find what a create made by its request id (`createdGuids`), never by diffing the mirror (an
  earlier pending create took any new item, so a concurrent create or an import was mistaken for
  the follow-up's own item).
- A drop slot is a Places index only in a real folder shown in Manual order, with separators counted.
  In a sorted view, a search or a tag the shown order is not Places' order, so those views take drops
  into a folder only (`reorderable`).
- A Mux `Menu` is modal: while its popup is open or exiting, the rest of the page is `inert`. An
  editor opened by a menu item (Rename) could not take the focus then (`autoFocus` tries once and fails
  silently), and the menu's focus return to its trigger would take it a frame later; see
  `focusWhenReady`. `Menu.Popup modal={false}` is not a way out: that menu no longer closes on a click
  outside it.
- Never `preventDefault` a `contextmenu` event whose target is a text field: the native menu is the only
  route to paste and spelling there. `routeContextMenu` checks the target itself, not its ancestors,
  because an inline editor is a text field inside an element that has actions.
- The context menu's anchor is positioned relative to the view root (`position: absolute`, from the
  event's client coordinates minus the root's rect), never `fixed`: the root is a size container, which
  makes it the containing block of fixed descendants, and in a story the view is not at the window's
  origin.
- Two module files whose names differ only in case (`ContextMenu.tsx` and `contextMenu.ts`,
  `MenuEntries.tsx` and `menuEntries.ts`) collide for TypeScript on a case-insensitive disk; the pure
  modules are `menuEntries.ts` and `contextMenuModel.ts`, the components `EntryList.tsx` and
  `ContextMenu.tsx`.
- Mux paints several neutral fills as solids that no Bento rule asked for: every field
  (`--muxui-field-bg`, neutral-5; the `SearchField` also has a dark-scheme rest fill of its own that
  ignores that variable) and a selected `ToggleButton` (neutral-80, and neutral-90 under the pointer).
  The view overrides each (`--muxui-field-bg` on `.bento-bookmarks` and on the save popover, scoped
  rules for the toggle and the search input) with the `--bento-bookmarks-*-fill` tokens. A new Mux
  control needs the same check: read its `background-color` at rest, hovered and pressed, in light and
  dark, and tint any solid neutral.
- A selected Mux `ToggleButton` under the pointer tints with a gradient over an unregistered custom
  property, so it does not cross-fade with the theme; it is recorded in `MUX_GRADIENT_RESIDUAL` in
  `scripts/mount-fade-css.test.mjs`. So is a selected `TagGroup` tag's, which never paints because
  no tag in the view is selectable; making one selectable needs a carrier.
- A transition a view rule writes on its own (the tree chevron, a drawer row's save button, the reorder
  settle) replaces the document-wide colour fade, so it needs a `[data-bento-mode-fade]` twin in
  `theme/document-base.css` that appends `var(--bento-mode-fade-colours)`.
- The listbox is one tab stop with `aria-activedescendant`; a node takes no tab stop of its own, and
  the DOM focus stays on the listbox when the order changes, so a reorder needs no focus repair.
- Opening a bookmark closes the view. A selection or a tag opens each bookmark with its own action
  and closes at once; a failed open is not reported.
- A selection has no size limit, but the wire refuses a `move` or `remove` with more than 5,000
  GUIDs and a `saveTabs` with more than 500 tabs, with no reply, so one oversized action did nothing
  while the toast still said "Deleted 501" (when the cap was 500). `useBookmarkActions.ts` sends
  runs of at most `BOOKMARK_LIMITS.guids` and `BOOKMARK_LIMITS.saveTabs`; tools runs its writes in
  arrival order, so appended runs keep their order. Each run is one undo step, so a removal of
  several runs has no Undo in its toast. A save at a slot sends the later runs first, all at that
  slot, because a skipped tab takes no index.
  A drop of more than `BOOKMARK_LIMITS.guids` nodes goes out through `dropMoves` (`drop.ts`): the
  last run first, each run at the index of its anchor (the node at the slot, then the first node of
  the run sent before it) in the folder as it stands right before that move, so the runs land in
  dropped order within one folder and from another.
- The inspector's tag field answers its typed text when focus leaves the whole field, not on the
  input's blur. A blur toward a suggestion committed the typed prefix, so choosing `design` after
  typing `de` added both. The suggestions also `preventDefault` their `mousedown`: macOS does not
  focus a clicked button, so the blur named no target and could not be told apart from leaving.
- Up and Down in the grid go by the tiles' positions (`offsetLeft`, `offsetTop`), read in the key
  handler, to the nearest row and the nearest tile across. A column count from the first row and a
  fixed index stride broke on separators, which span the whole grid: a leading one made every row
  look one tile wide, and one in the middle shifted the stride for every row after it.
- The drag clone pins the pressed element's height as well as its width. A grid tile is stretched
  to its row's tallest tile, and an absolute clone sized to its own content came out shorter than
  the tile, with a press low on the tile left below the clone.
- In a grid tile the rename editor is exactly one title line tall and its taller field is centred on
  it (`BookmarksView.css`); an editor sized by its field grew an untagged row from 61.66 to 71.38 px
  while it was open, since tiles have no minimum height.
- The effect that resets a gone location must be declared after the follow-ups effect, or a tag
  rename falls back to the toolbar: the renamed tag's follow-up moves the view to the new name, and
  an earlier reset effect sees the old name gone first and sends the view to the toolbar.
- `state.fileResult` and `state.openPrepared` are single slots shared by every window. Match the
  request id against what this view sent (`pendingFiles`, `pendingOpen`); a toast for another
  window's export, or a `listBackups` answer taken for an export's, was the failure.
- Never split Cut or Copy into runs as move and remove are: each clipboard write replaces the last,
  so only the final run would be on the clipboard. Disable them past the cap instead.
- The Library's flat content list pastes before the last selected item, not after it
  (`places-tree.js`, `DROP_BEFORE`), and appends in a sorted view; a single selected folder takes
  the paste inside it only in a tree.
- The toast stack sits beside the folder tree, not over it: at the window's left edge it covered the
  "..." button that every file action starts from.
- The clipboard keys must not treat the body as the content while text is selected: a date or
  folder path highlighted in the inspector leaves the focus on the body, and Cmd+C copied the
  selected bookmark instead of the text. Take a key only when an action went out, or Cmd+V on the
  body pasted clipboard lines as bookmarks.
- A question must not rely on a bare `focus()`: asked from a closing menu it did nothing, and Esc
  then closed the whole view. Focus with `focusWhenReady`, and keep the window's Esc dropping an
  open question first.
- `resolveLocation` must return the same object for the same answer. A new fallback object each
  render made the location effect store it again and again (a render loop when the mirror lacks
  the toolbar).
- Keep folder tiles' cell arrays when their icons are unchanged (`Content.tsx`), and give
  `contentItems` the visits only for a sort by visits: depending on `mirror.favicons` and
  `mirror.visits` directly re-rendered every tile on each icon batch and re-sorted the list on each
  visit.
- The selection bar plays its exit with the nodes it showed; `[data-exiting]` takes no pointer
  events, or a click during the exit acted on a selection that was already gone.
- Ask at Firefox's warning count, not only above it (`confirmOpenInTabs` compares with `<`), and
  in one rule (`asksBeforeOpening`): the view, the toolbar's folder menu (through the window's
  confirm layer) and tools, which refuses an unconfirmed `openAll` at the count. The menu's "Open
  all in panels" opened up to 500 panels without asking.
- Paste from the keyboard only with the focus in the tree or the list. With no text selected,
  Cmd+V on the body created bookmarks in the shown folder.
- Keep an explicit scheme in a typed address. Treating any `word:digits` as host and port turned
  `tel:123` into `https://tel:123/`.
- Refuse every `bookmarks/*` action while the manager is off. An Undo, Redo or tag rename sent just
  before the switch still changed Places.
- Open: the focus is lost after some dialogs close the view. Only a page prompt of the shown tab
  (`DOMWillOpenModalDialog`) closes the view before `SubDialogManager.open` records the focused
  element, so the prompt gives the focus back where it was. A dialog without that event (print
  preview, share, screenshots) and a background tab's "Leave page" prompt (the view closes on the
  `TabSelect` path) record the hidden `bento-bookmarks-frame`, and when the dialog closes nothing has
  the focus until the user clicks. Fixing it means changing Firefox's record or refocusing on
  `dialogclose`; see [overlay-documents.md](overlay-documents.md#bookmarks-view).

### Popover and toolbar

- `Cmd/Ctrl+D` with the manager off, or in a private window, must not call Firefox's
  `PlacesCommandHook.bookmarkPage`. Its edit panel and confirmation hint anchor to the address-bar
  star, which Bento hides, so it throws `PageActions: No anchor node for bookmark` and the shortcut
  added nothing and showed nothing (found 2026-12-11). The patch adds the page through the address
  row star's Places path instead ([Manager off and private windows](#manager-off-and-private-windows)).
- A second ask for the same page can reach the popup document between the create and the mirror
  showing it (`Cmd/Ctrl+D` twice, the star while a save is in flight). The save ledger is at module
  scope, keyed by page, so the repeat reuses the first request; an entry lives until the mirror
  shows its bookmark or 3 s pass. Without it the page is saved twice.
- A folder chosen in the popover is a move and a `setDefaultFolder` (not for Mobile Bookmarks, which
  Firefox never stores as a default). Moving without the second action leaves the native star panel
  and the next save on the old folder.
- The shell-action frame script runs in the sidebar frame and calls `content.focus()` for `ui/*`
  actions; it skips `ui/bookmarkPopup/`, or opening the popup would pull the focus back to the
  sidebar. Chrome focuses the popup frame itself, like the menu overlay.
- Every popup close sends `BENTO_BOOKMARK_POPUP_CLOSE`, including after Open in Bookmarks, where chrome
  has already hidden it: chrome drops a close whose `popupId` is not the active one, so it never moves
  the focus twice.
- A chrome hide can land before the popup document accepts the open or mounts (chrome presents the host
  first, and the open message and React's subscription come later), so the popup document follows
  `bento-host-presentation` from startup (`observeHostPresentation`) and `useHostHidden` closes at once
  when the host was hidden after the latest open's show; subscribing only after the mount left the
  star pressed with the popup invisible.
- The popover's invisible anchor is a Mux `Button`, which keeps the md control's minimum height (36px)
  even when sized to the 24px star rect, so the popover opened 12px low; the anchor overrides
  `min-block-size`.
- A menu with no data has nothing to dismiss it: the popup closes a folder or overflow request when the
  load failed, the folder is gone or nothing is left to list, or the transparent overlay would stay up.
- A subfolder past the menu depth opens the view, not that folder; the open title carries no folder.
- The toolbar measures again when `measureSignature` changes, and its `ResizeObserver` sees only the
  row, whose width a longer label does not change. The signature uses the label a button shows
  (`entryLabel`): an untitled bookmark shows its URL, so a signature of the title alone left a new
  address unmeasured and the overflow stale. Keep the measurement in a layout effect, so no button
  paints in the row before it moves to the overflow.

### Settings

- `bookmarksEnabled` defaults to off in `DEFAULT_SETTINGS`, `useBookmarkManager.ts`, `CommandPalette.tsx`
  and the mount script's `currentBookmarksEnabled`. These were `true` in the prototype; a fixture or a
  fallback that still says `true` shows the manager before the first `BENTO_PANELS` arrives.
- The setting is stored only while on (sparse overrides) and a backup exports it only while on, so an
  absent key means off.
- Off must do no manager work ([Turning the manager off](#turning-the-manager-off)). Until this was
  fixed, tools read the whole tree, added the Places observers (forwarding every page visit) and
  probed the clipboard at every start, and the sidebar of every window asked for a snapshot, even
  with the manager off. Never start `PlacesBookmarksStore` before `settings.init()` has resolved or
  while the setting is off (start it only through `followBookmarksSetting`), never send
  `bookmarks/snapshot` while `bookmarks.active` is false or `bookmarks.loading` is true, and never
  request one from a shell document without `useBookmarkManagerOn`
  (`shouldRequestBookmarksSnapshot`). Whether Firefox loads the `bento-places` experiment's parent
  script while the setting is off has not been confirmed in a running build; the code makes no
  `browser.bentoPlaces` access while off.
- With the manager on, the boot Places read starts after the settings read resolves, and
  `storesReady` must not await it. It reads the whole tree, the tags and the visit counts, so
  awaiting it held `bootReady` and every first shell snapshot (tabs, workspaces, panels) until
  Places had been read. The boot start announces its snapshot instead: the connect-time send skips
  a store that is still `loading`, and the announce reaches every regular document. Until the
  snapshot arrives the Bookmarks view shows its busy state, which still closes on Esc and has the
  Back to browser control.
- A stop can land while a read is under way, and a start right after it. `stop()` drops `#reading`
  and bumps the epoch; `#readTree` checks the epoch after every await before it writes anything, the
  `finally` clears `#reading` only when it is still its own, and waiters loop on `#reading`
  (`#settled`), so a stale read never sets `ready`, emits or re-adds listeners. Timers and callbacks
  check `#active` or the epoch for the same reason.
- `followBookmarksSetting` runs inside `SettingsStore`'s broadcast: it catches its own errors, since a
  throw would keep the later listeners from the change. It acts only when `bookmarksEnabled` changes
  value: acting on every settings change made each unrelated change re-read Places while the store
  was `loadFailed`. A failed load is retried only by `bookmarks/requestSnapshot`.
- The shell's `requestedFavicons` (pages a document has asked favicons for) lives beside the
  mirror in `state/bookmarks.ts` and `reset()` empties it. As a module-level set in
  `BookmarkPopup/favicons.ts` it outlived the reset at Off, so after Off and On the toolbar menus in
  the still-loaded popup document never asked again for icons they had asked for before.
- A document that mirrors the `bookmarks` family must also mirror `settings`: `useToolsPort` drops
  bookmarks events while its settings say off.
