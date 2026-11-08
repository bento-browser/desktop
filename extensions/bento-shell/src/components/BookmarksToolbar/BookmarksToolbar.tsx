// The bookmarks toolbar: the strip under the top bar that replaces Firefox's own while the Bento
// bookmark manager is on. It shows the Bookmarks Toolbar folder from Firefox's bookmarks: a
// bookmark is a button that opens it in a panel, a folder is a button that opens its menu, a
// separator is a hairline. What does not fit moves behind an overflow button, and a button at the
// right opens the Bookmarks view. It holds no popup itself: a folder or the overflow button sends
// its own rect, and the popup overlay (components/BookmarkPopup) draws the menu over the window.
// The strip is a transparent document inside a chrome frame (see bookmarks-toolbar/main.tsx).

import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { Button, IconButton, Separator, Text, Toolbar } from '@muxui/react';
import ChevronDown from 'lucide-react/dist/esm/icons/chevron-down';
import Ellipsis from 'lucide-react/dist/esm/icons/ellipsis';
import Folder from 'lucide-react/dist/esm/icons/folder';

import type { BookmarkPopupKey, BookmarkPopupRequest, PopupRect } from '../../bridge/bookmarkPopup';
import { useBookmarksStore } from '../../state/bookmarks';
import { useRequestFavicons } from '../BookmarkPopup/favicons';
import { UNTITLED_FOLDER } from '../BookmarkPopup/folderOptions';
import { bookmarkLabel, isQuery } from '../BookmarkPopup/menuModel';
import { PageIcon } from '../BookmarkPopup/parts';
import type { SendBookmarks } from '../BookmarkPopup/types';
import { useBookmarksData } from '../BookmarkPopup/useBookmarksData';
import { BentoIcon } from '../primitives';
import { splitToolbar, toolbarModel, visibleEntryCount } from './model';
import './BookmarksToolbar.css';

export interface BookmarksToolbarProps {
  /** The popup this window has open, so its button reads as pressed. */
  openKey: BookmarkPopupKey | null;
  send: SendBookmarks;
  /** A folder or the overflow button was pressed: the popup to open, anchored to the button. */
  onOpenPopup: (request: BookmarkPopupRequest) => void;
  /** Shows the Bookmarks view. */
  onOpenBookmarks: () => void;
}

function rectOf(element: Element): PopupRect {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { left, top, width, height };
}

export function BookmarksToolbar({
  openKey,
  send,
  onOpenPopup,
  onOpenBookmarks,
}: BookmarksToolbarProps) {
  const snapshot = useBookmarksStore((state) => state.snapshot);
  const data = useBookmarksData();
  const model = toolbarModel(snapshot, data);
  const entries = model?.entries ?? [];
  const rowRef = useRef<HTMLDivElement>(null);
  // How many entries fit; null until measured, which shows all of them for that first layout.
  const [fitCount, setFitCount] = useState<number | null>(null);
  // Anything that changes an entry's width re-measures the row.
  const signature = entries.map((node) => `${node.guid}:${node.type}:${node.title}`).join('\n');
  const hasRow = entries.length > 0;

  useRequestFavicons(
    entries.flatMap((node) =>
      node.type === 'bookmark' && node.url && !isQuery(node) ? [node.url] : [],
    ),
    send,
  );

  const measure = useCallback(() => {
    const row = rowRef.current;
    if (!row) return;
    // Entries that are out of the row are still laid out (hidden, not removed), so they measure.
    const widths = Array.from(
      row.querySelectorAll<HTMLElement>('[data-bm-toolbar-entry]'),
      (el) => el.offsetWidth,
    );
    const overflow = row.querySelector<HTMLElement>('[data-bm-toolbar-overflow]');
    const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
    setFitCount(visibleEntryCount(widths, row.clientWidth, gap, overflow?.offsetWidth ?? 0));
  }, []);

  // Before paint, so a first layout never flashes buttons that then move to the overflow.
  useLayoutEffect(measure, [measure, signature, hasRow]);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [measure, hasRow]);

  if (!model) return null;
  const { shown, hiddenGuids } = splitToolbar(entries, fitCount);
  const hasOverflow = hiddenGuids.length > 0;

  return (
    <Toolbar className="bento-bookmarks-toolbar" aria-label="Bookmarks">
      {!hasRow ? (
        <Text
          variant="body"
          size="sm"
          color="muted"
          truncate
          className="bento-bookmarks-toolbar__hint"
        >
          Bookmarks Toolbar is empty
        </Text>
      ) : (
        <div ref={rowRef} className="bento-bookmarks-toolbar__entries">
          {entries.map((node, index) => {
            // An entry that does not fit stays in the row but leaves the layout and the tab order.
            const out = index >= shown;
            const common = {
              'data-bm-toolbar-entry': '',
              'data-bm-out': out ? '' : undefined,
              'aria-hidden': out || undefined,
              tabIndex: out ? -1 : undefined,
            };
            if (node.type === 'separator') {
              return (
                <Separator
                  key={node.guid}
                  orientation="vertical"
                  className="bento-bookmarks-toolbar__separator"
                  {...common}
                />
              );
            }
            if (node.type === 'folder') {
              const key: BookmarkPopupKey = `folder:${node.guid}`;
              return (
                <Button
                  key={node.guid}
                  variant="ghost"
                  size="sm"
                  className="bento-bookmarks-toolbar__button"
                  data-bm-pressed={openKey === key ? '' : undefined}
                  aria-haspopup="menu"
                  aria-expanded={openKey === key}
                  {...common}
                  onActivate={(event) =>
                    onOpenPopup({ kind: 'folder', guid: node.guid, anchor: rectOf(event.target) })
                  }
                >
                  <span className="bento-bookmarks-toolbar__folder-icon">
                    <BentoIcon icon={Folder} size="sm" />
                  </span>
                  <span className="bento-bookmarks-toolbar__name">
                    {node.title || UNTITLED_FOLDER}
                  </span>
                  <BentoIcon
                    icon={ChevronDown}
                    size="xs"
                    className="bento-bookmarks-toolbar__chevron"
                  />
                </Button>
              );
            }
            return (
              <Button
                key={node.guid}
                variant="ghost"
                size="sm"
                className="bento-bookmarks-toolbar__button"
                disabled={isQuery(node)}
                {...common}
                onActivate={() => send({ type: 'bookmarks/open', guid: node.guid, where: 'panel' })}
              >
                <PageIcon url={node.url} />
                <span className="bento-bookmarks-toolbar__name">{bookmarkLabel(node)}</span>
              </Button>
            );
          })}
          <IconButton
            variant="ghost"
            size="sm"
            className="bento-bookmarks-toolbar__overflow"
            aria-label="More bookmarks"
            aria-haspopup="menu"
            aria-expanded={openKey === 'overflow'}
            data-bm-toolbar-overflow=""
            data-bm-out={hasOverflow ? undefined : ''}
            data-bm-pressed={openKey === 'overflow' ? '' : undefined}
            aria-hidden={hasOverflow ? undefined : true}
            tabIndex={hasOverflow ? undefined : -1}
            onActivate={(event) =>
              onOpenPopup({ kind: 'overflow', guids: hiddenGuids, anchor: rectOf(event.target) })
            }
          >
            <BentoIcon icon={Ellipsis} size="sm" />
          </IconButton>
        </div>
      )}
      <div className="bento-bookmarks-toolbar__end">
        <Button
          variant="ghost"
          size="sm"
          className="bento-bookmarks-toolbar__button"
          onActivate={onOpenBookmarks}
        >
          <span className="bento-bookmarks-toolbar__name">Bookmarks</span>
        </Button>
      </div>
    </Toolbar>
  );
}
