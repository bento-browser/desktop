import type { BookmarkFavicon, PlacesNode, PlacesNodeType, PlacesTag } from '@shared/protocol';

/**
 * What `browser.bentoPlaces.onChanged` reports, in the order Places reported it: the changes
 * `browser.bookmarks` does not (tags, keywords, favicons, explicit time changes), the start and end
 * of an import or restore, and `resync` when Sync gave an item a new GUID. `keyword` is '' when a
 * keyword was removed, and `postData` is the keyword's POST data when it has any. A tags change
 * without `lastModified` comes from a bookmark's creation (Sync puts the tags there).
 */
export type PlacesChangeEvent =
  | { kind: 'tags'; guid: string; url: string; tags: string[]; lastModified?: number }
  | { kind: 'keyword'; guid: string; url: string; keyword: string; postData?: string }
  | { kind: 'favicon'; url: string }
  | { kind: 'time'; guid: string; dateAdded: number; lastModified: number }
  | { kind: 'restore'; phase: 'begin' | 'success' | 'failed' }
  | { kind: 'resync' };

/** The tags and keyword of a URL as Places holds them (`fetchUrlMeta`). */
export interface PlacesUrlMeta {
  tags: string[];
  /** null when the URL has none. */
  keyword: string | null;
  postData?: string;
}

declare global {
  namespace browser {
    /**
     * Firefox's bookmarks (Places) for what the WebExtension `bookmarks` API lacks
     * (experiments/bento-places). GUIDs are the ids; every call rejects with a message on bad
     * input or a Places failure.
     */
    const bentoPlaces: {
      /** Every node under `root________` (never the tags root), flat, plus the default save folder. */
      getTree(): Promise<{ nodes: PlacesNode[]; defaultFolderGuid: string }>;
      fetchTags(): Promise<PlacesTag[]>;
      /**
       * Creates a bookmark, folder or separator, then applies `tags` and `keyword` to a bookmark.
       * Resolves to the new GUID.
       */
      insert(info: {
        guid?: string;
        parentGuid: string;
        index?: number;
        type: PlacesNodeType;
        title?: string;
        url?: string;
        tags?: string[];
        keyword?: string;
      }): Promise<string>;
      /**
       * Puts a removed subtree back with its GUIDs, indexes, dates, tags and keywords (with their
       * POST data). The parents of the nodes whose own parent is not in the list must exist.
       */
      insertTree(nodes: PlacesNode[]): Promise<void>;
      /** Folders go with their subtree. Roots are refused. */
      remove(guids: string[]): Promise<void>;
      /** `index` is the drop slot in the folder before the move; -1 appends. */
      moveToFolder(guids: string[], parentGuid: string, index: number): Promise<void>;
      /** Listed children first, in that order; the others after, in their order. */
      reorder(parentGuid: string, guids: string[]): Promise<void>;
      /** Replaces the tags of every bookmark of `url`. */
      setTags(url: string, tags: string[]): Promise<void>;
      /** `null` removes the keyword of `url`. `previous` is the keyword the manager shows, the one
       * replaced (the URL's first when it names none); a new keyword keeps its POST data. Always
       * pass all three: with two, the schema's optional matching makes `keyword` the `previous`. */
      setKeyword(url: string, keyword: string | null, previous: string | null): Promise<void>;
      /** The tags and keyword `url` has now; a bookmark whose URL changed takes them. */
      fetchUrlMeta(url: string): Promise<PlacesUrlMeta>;
      /** The folder new saves go to: `browser.bookmarks.defaultLocation` as Firefox reads it. */
      getDefaultFolder(): Promise<string>;
      setDefaultFolder(guid: string): Promise<void>;
      /** One entry per URL, in order. `width` is 16 or 32; at most 64 URLs. */
      getFavicons(urls: string[], width: 16 | 32): Promise<BookmarkFavicon[]>;
      onChanged: WebExtEvent<(event: PlacesChangeEvent) => void>;
    };
  }
}
