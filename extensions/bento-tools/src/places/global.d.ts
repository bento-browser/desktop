import type {
  BookmarkFavicon,
  BookmarksBackup,
  BookmarkVisit,
  PlacesKeyword,
  PlacesNode,
  PlacesNodeType,
  PlacesTag,
} from '@shared/protocol';

/**
 * What `browser.bentoPlaces.onChanged` reports, in the order Places reported it: the changes
 * `browser.bookmarks` does not (tags, keywords, favicons, explicit time changes, visits), what a
 * new or restored node carries (`added`), the start and end of an import or restore, `resync`
 * when Sync gave an item a new GUID, and `mobile` when Sync sets whether Mobile Bookmarks shows.
 * A tags change without `lastModified` comes from a bookmark's creation (Sync puts the tags there).
 * `visit` is sent for every page, bookmarked or not; `visitsChanged` without a URL means the whole
 * history changed.
 */
export type PlacesChangeEvent =
  | { kind: 'tags'; guid: string; url: string; tags: string[]; lastModified?: number }
  | { kind: 'keyword'; guid: string; url: string; keywords: PlacesKeyword[] }
  | {
      kind: 'added';
      guid: string;
      dateAdded: number;
      lastModified?: number;
      /** The rest is for bookmarks only. */
      url?: string;
      keywords?: PlacesKeyword[];
      charset?: string;
      visitCount?: number;
      lastVisitDate?: number | null;
    }
  | { kind: 'favicon'; url: string }
  | { kind: 'time'; guid: string; dateAdded: number; lastModified: number }
  | { kind: 'restore'; phase: 'begin' | 'success' | 'failed' }
  | { kind: 'resync' }
  | { kind: 'visit'; url: string; visitCount: number; lastVisitDate: number }
  | { kind: 'visitsChanged'; url?: string }
  | { kind: 'mobile'; show: boolean }
  /** Something else took the clipboard from Bento's latest cut. */
  | { kind: 'clipboard' };

/** The tags, keywords and charset of a URL as Places holds them (`fetchUrlMeta`). */
export interface PlacesUrlMeta {
  tags: string[];
  keywords: PlacesKeyword[];
  charset?: string;
}

/** What `bentoPlaces.paste` did: the GUIDs it copied, moved or created, the clipboard addresses
 * it could not read (at most 20, each at most 100 characters), whether it moved a cut, whether
 * that cut is off the clipboard now (`cleared`: decided from the same clipboard snapshot the
 * paste read, so a cut made during the paste stays), and the undo step it added (null without
 * one). */
export interface PlacesPasteResult {
  guids: string[];
  invalid: string[];
  cut: boolean;
  cleared: boolean;
  undoId: number | null;
}

/** How a file operation of `bentoPlaces` ended. */
export type PlacesFileOutcome =
  'done' | 'cancelled' | 'busy' | 'failed' | 'unsupportedFile' | 'invalidFile';

/** A file picked for a restore: `picked` with its name and one-use token, or why not. */
export type PlacesRestoreChoice =
  | { outcome: 'picked'; file: { token: string; name: string } }
  | { outcome: Exclude<PlacesFileOutcome, 'done'> };

/** What exporting, importing or backing up resolves to; the file kinds are a restore's. */
type FileOutcome = Exclude<PlacesFileOutcome, 'unsupportedFile' | 'invalidFile'>;

/** Where Firefox's shared undo stack stands. `undoId` names the top undo step. */
export interface PlacesUndoState {
  canUndo: boolean;
  canRedo: boolean;
  undoId: number | null;
}

declare global {
  namespace browser {
    /**
     * Firefox's bookmarks (Places) for what the WebExtension `bookmarks` API lacks
     * (experiments/bento-places). GUIDs are the ids; every call rejects with a message on bad
     * input or a Places failure. Every write is one step of Firefox's shared undo stack.
     */
    const bentoPlaces: {
      /** Every node under `root________` (never the tags root), flat, with every keyword, plus the
       * default save folder and whether Mobile Bookmarks shows. */
      getTree(): Promise<{
        nodes: PlacesNode[];
        defaultFolderGuid: string;
        showMobileRoot: boolean;
      }>;
      fetchTags(): Promise<PlacesTag[]>;
      /** Every bookmarked page with a visit (null), or the listed URLs that have a page. */
      getVisits(urls: string[] | null): Promise<BookmarkVisit[]>;
      /** Creates a bookmark, folder or separator, with a bookmark's tags and keyword. Resolves to
       * the GUID Places gave it. */
      create(info: {
        parentGuid: string;
        index?: number;
        type: PlacesNodeType;
        title?: string;
        url?: string;
        tags?: string[];
        keyword?: string;
      }): Promise<string>;
      /** Bookmarks in one folder from `index` on (-1 appends); one GUID or null per item. */
      createBookmarks(
        parentGuid: string,
        index: number,
        items: { title: string; url: string }[],
      ): Promise<(string | null)[]>;
      edit(guid: string, changes: { title?: string; url?: string }): Promise<void>;
      /** Folders go with their subtree. Resolves to the removal's undo step, read straight after
       * it (null without one). */
      remove(guids: string[]): Promise<number | null>;
      /** `index` is the drop slot in the folder before the move; -1 appends. */
      move(guids: string[], parentGuid: string, index: number): Promise<void>;
      sortByName(guid: string): Promise<void>;
      /** Replaces the tags of every bookmark of `url`. */
      setTags(url: string, tags: string[]): Promise<void>;
      /** Every URL must be bookmarked: Places creates a bookmark for one that is not. */
      tag(urls: string[], tags: string[]): Promise<void>;
      untag(urls: string[], tags: string[]): Promise<void>;
      /** A name another tag has merges the two; a change of case only retitles the tag. */
      renameTag(from: string, to: string): Promise<void>;
      /** Replaces `previous` (when it is a keyword of `url`) with `keyword`; null removes it.
       * Refused for a keyword another address has. Resolves to a removed keyword Undo will not
       * put back (one beyond Latin-1), or null. Always pass all four: with fewer, the schema's
       * optional matching shifts them. */
      setKeyword(
        guid: string,
        url: string,
        keyword: string | null,
        previous: string | null,
      ): Promise<string | null>;
      /** Undoes the top step, only while it is `expectId` when that is given. */
      undo(expectId: number | null): Promise<boolean>;
      redo(): Promise<boolean>;
      getUndoState(): Promise<PlacesUndoState>;
      /** The tags, keywords and charset `url` has now; a bookmark whose URL changed takes them. */
      fetchUrlMeta(url: string): Promise<PlacesUrlMeta>;
      getOpenOptions(): Promise<{
        warnOnOpen: boolean;
        maxOpenBeforeWarn: number;
      }>;
      /** The folder new saves go to: `browser.bookmarks.defaultLocation` as Firefox reads it. */
      getDefaultFolder(): Promise<string>;
      setDefaultFolder(guid: string): Promise<void>;
      /** One entry per URL, in order. `width` is 16 or 32; at most 64 URLs. */
      getFavicons(urls: string[], width: 16 | 32): Promise<BookmarkFavicon[]>;
      /** The Library's Copy (or Cut) of these nodes to the system clipboard; roots are refused. */
      copy(guids: string[], cut: boolean): Promise<void>;
      /** The Library's Paste into a folder at `index` (-1 appends), as one undo step. */
      paste(parentGuid: string, index: number): Promise<PlacesPasteResult>;
      /** Whether the clipboard holds a flavour Paste takes; reads no contents. */
      canPaste(): Promise<boolean>;
      /** The Library's Import and Backup menu, each with its native file dialog. */
      exportHtml(windowId: number): Promise<FileOutcome>;
      importHtml(windowId: number): Promise<FileOutcome>;
      backup(windowId: number): Promise<FileOutcome>;
      /** Shows the restore dialog over `windowId` and checks the file is a bookmarks backup. */
      chooseRestoreFile(windowId: number): Promise<PlacesRestoreChoice>;
      /** Replaces every bookmark; rejects unless `confirmed` is true. `backupName` names an
       * automatic backup, `fileToken` a file `windowId` picked. `busy` while another restore
       * runs; `failed` puts back the bookmarks there were. Always pass all four. */
      restore(
        confirmed: boolean,
        backupName: string | null,
        fileToken: string | null,
        windowId: number | null,
      ): Promise<PlacesFileOutcome>;
      /** Firefox's automatic backups, newest first. */
      listBackups(): Promise<BookmarksBackup[]>;
      /** Firefox's "Import Data from Another Browser" wizard, as a dialog over the window's tab. */
      openMigrationWizard(windowId: number): Promise<void>;
      onChanged: WebExtEvent<(event: PlacesChangeEvent) => void>;
    };
  }
}
