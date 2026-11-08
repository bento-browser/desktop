import type { BookmarkFavicon, PlacesNode, PlacesNodeType, PlacesTag } from '@shared/protocol';

/**
 * What `browser.bentoPlaces.onChanged` reports: the changes `browser.bookmarks` does not (tags,
 * keywords, favicons, explicit time changes) and the start and end of an import or restore.
 * `keyword` is '' when a keyword was removed.
 */
export type PlacesChangeEvent =
  | { kind: 'tags'; guid: string; url: string; tags: string[]; lastModified: number }
  | { kind: 'keyword'; guid: string; url: string; keyword: string }
  | { kind: 'favicon'; url: string }
  | { kind: 'time'; guid: string; dateAdded: number; lastModified: number }
  | { kind: 'restore'; phase: 'begin' | 'success' | 'failed' };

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
       * Puts a removed subtree back with its GUIDs, indexes, dates, tags and keywords. The parents
       * of the nodes whose own parent is not in the list must exist.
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
      /** `null` removes the keyword of `url`. */
      setKeyword(url: string, keyword: string | null): Promise<void>;
      /** The folder new saves go to: `browser.bookmarks.defaultLocation` as Firefox reads it. */
      getDefaultFolder(): Promise<string>;
      setDefaultFolder(guid: string): Promise<void>;
      /** One entry per URL, in order. `width` is 16 or 32; at most 64 URLs. */
      getFavicons(urls: string[], width: 16 | 32): Promise<BookmarkFavicon[]>;
      onChanged: WebExtEvent<(event: PlacesChangeEvent) => void>;
    };
  }
}
