// Asks tools for the icons of the bookmarks that scroll into view. Firefox hands icons over as data
// URIs (a shell document cannot load `page-icon:`), each up to 64 KB, so only the nodes on screen
// are requested, in batches of at most 50. An address Firefox answered for, with an icon or
// without (`null`), is in the mirror's map and is not asked for again.

import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

import type { BookmarksAction } from './types';

/** Addresses per `bookmarks/favicons/request`. */
export const FAVICON_BATCH = 50;
/** Scrolling quickly collects its nodes for this long before one request goes out. */
const FLUSH_MS = 60;
/** Nodes this close below the visible area are asked for early. */
const LOOKAHEAD = '240px';

/** Splits addresses into the batches one request may carry. */
export function batchesOf(urls: readonly string[], size = FAVICON_BATCH): string[][] {
  const batches: string[][] = [];
  for (let i = 0; i < urls.length; i += size) batches.push(urls.slice(i, i + size));
  return batches;
}

/**
 * Watches the `[data-bm-url]` nodes inside `content` (the scrolling list). `itemsKey` changes
 * whenever the shown nodes do, which re-watches them.
 */
export function useVisibleFavicons(
  content: RefObject<HTMLElement | null>,
  known: ReadonlyMap<string, string | null>,
  send: (action: BookmarksAction) => void,
  itemsKey: string,
): void {
  const knownRef = useRef(known);
  knownRef.current = known;
  // Addresses already requested, so a node that scrolls out and in is not asked for twice.
  const asked = useRef(new Set<string>());

  useEffect(() => {
    const root = content.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;
    const pending = new Set<string>();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      timer = undefined;
      const [batch] = batchesOf([...pending]);
      if (!batch) return;
      for (const url of batch) {
        pending.delete(url);
        asked.current.add(url);
      }
      send({ type: 'bookmarks/favicons/request', urls: batch });
      if (pending.size > 0) timer = setTimeout(flush, FLUSH_MS);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const url = entry.isIntersecting ? entry.target.getAttribute('data-bm-url') : null;
          if (url && !knownRef.current.has(url) && !asked.current.has(url)) pending.add(url);
        }
        if (pending.size > 0 && timer === undefined) timer = setTimeout(flush, FLUSH_MS);
      },
      { root, rootMargin: `0px 0px ${LOOKAHEAD} 0px` },
    );
    for (const element of root.querySelectorAll('[data-bm-url]')) observer.observe(element);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [content, send, itemsKey]);
}
