// Favicons for the buttons and menu rows a popup document or the toolbar shows. The mirror keeps
// them in `favicons` (page URL to a data URI, or null when Firefox has none); this asks tools for
// the ones a document is about to draw, once per URL and at most 64 to a request.

import { useEffect } from 'react';
import { BOOKMARK_LIMITS } from '@shared/protocol';

import { useBookmarksStore } from '../../state/bookmarks';
import type { SendBookmarks } from './types';

/** A page that has an icon to ask for: `place:` queries are not pages. */
export const wantsFavicon = (url: string): boolean => !url.startsWith('place:');

/**
 * The URLs to ask for, in requests of at most the wire limit: each page once, in order, leaving
 * out the ones `known` already covers.
 */
export function faviconBatches(
  urls: Iterable<string>,
  known: (url: string) => boolean,
  size: number = BOOKMARK_LIMITS.favicons,
): string[][] {
  const wanted = [...new Set(urls)].filter((url) => wantsFavicon(url) && !known(url));
  const batches: string[][] = [];
  for (let at = 0; at < wanted.length; at += size) batches.push(wanted.slice(at, at + size));
  return batches;
}

/** Pages already asked for by this document. A reply of null is an answer too: it is not asked
 * for again. */
const requested = new Set<string>();

/** Asks tools for the favicons of `urls` that this document has neither asked for nor received. */
export function useRequestFavicons(urls: readonly string[], send: SendBookmarks): void {
  const signature = urls.join('\n');
  useEffect(() => {
    const known = useBookmarksStore.getState().favicons;
    for (const batch of faviconBatches(
      signature ? signature.split('\n') : [],
      (url) => requested.has(url) || known.has(url),
    )) {
      for (const url of batch) requested.add(url);
      send({ type: 'bookmarks/favicons/request', urls: batch });
    }
  }, [signature, send]);
}
