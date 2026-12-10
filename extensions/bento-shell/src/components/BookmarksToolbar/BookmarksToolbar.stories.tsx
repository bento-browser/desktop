// Bookmarks toolbar stories: the strip in the 30px row chrome gives it. The default Bookmarks
// Toolbar folder, an empty one, a narrow window whose entries overflow, long names that truncate,
// a pressed button, and the state that shows nothing (a failed load). The last story wires the
// buttons to the real popup component over a fake store, so every menu can be opened and a
// bookmark press is counted. Elsewhere a press that would open a popup is counted on <body>
// (`popupRequests`, with the last kind in `lastPopup`). Switch Ladle's theme toggle for dark and
// light. Nothing here reaches the tools port or chrome.

import { useState, type ReactNode } from 'react';
import type { BookmarksSnapshot, PlacesNode } from '@shared/protocol';

import {
  popupKey,
  type BookmarkPopupKey,
  type BookmarkPopupRequest,
} from '../../bridge/bookmarkPopup';
import {
  EMPTY_SNAPSHOT,
  LOAD_FAILED_SNAPSHOT,
  SAMPLE_SNAPSHOT,
  useFakeBookmarks,
} from '../../state/__fixtures__/bookmarks';
import { BookmarkPopup } from '../BookmarkPopup/BookmarkPopup';
import { BookmarksToolbar } from './BookmarksToolbar';

/**
 * The bookmarks toolbar row, 30px high, in a rounded strip `width` px wide (chrome draws the strip
 * with the same translucent tint).
 */
function Row({ width, children }: { width: number; children: ReactNode }) {
  return (
    <div
      style={{
        width,
        height: 30,
        display: 'flex',
        overflow: 'clip',
        borderRadius: 'var(--muxui-reference-dimension-radius-l)',
        background: 'var(--bento-bookmarks-toolbar-fill)',
        // The shell documents set the text colour on <body> (theme/document-base.css).
        color: 'var(--muxui-semantic-color-neutral-90)',
      }}
    >
      {children}
    </div>
  );
}

const count = (name: string) => {
  document.body.dataset[name] = String(Number(document.body.dataset[name] ?? 0) + 1);
};

const countPress = (request: BookmarkPopupRequest) => {
  count('popupRequests');
  document.body.dataset.lastPopup = request.kind;
};

/** The sample tree with `extra` more bookmarks on the toolbar after its own. */
function withToolbarBookmarks(
  extra: readonly (readonly [title: string, url: string])[],
): BookmarksSnapshot {
  const toolbar = SAMPLE_SNAPSHOT.nodes.filter(
    (node) => node.parentGuid === SAMPLE_SNAPSHOT.roots.toolbar,
  );
  const added = extra.map(([title, url], i): PlacesNode => ({
    guid: `extra-${i}`.padEnd(12, '_'),
    parentGuid: SAMPLE_SNAPSHOT.roots.toolbar,
    index: toolbar.length + i,
    type: 'bookmark',
    title,
    url,
    dateAdded: 1,
    lastModified: 1,
  }));
  return { ...SAMPLE_SNAPSHOT, nodes: [...SAMPLE_SNAPSHOT.nodes, ...added] };
}

const MORE_BOOKMARKS = [
  ['Lobsters', 'https://lobste.rs/'],
  ['Wikipedia', 'https://www.wikipedia.org/'],
  ['Linear', 'https://linear.app/'],
  ['Figma', 'https://www.figma.com/'],
  ['Weather', 'https://www.bom.gov.au/'],
] as const;

function Story({
  snapshot,
  width = 1000,
  openKey = null,
}: {
  snapshot: BookmarksSnapshot;
  width?: number;
  openKey?: BookmarkPopupKey | null;
}) {
  const fake = useFakeBookmarks(snapshot);
  return (
    <Row width={width}>
      <BookmarksToolbar
        openKey={openKey}
        send={fake.send}
        onOpenPopup={countPress}
        onOpenBookmarks={() => count('openBookmarksRequests')}
      />
    </Row>
  );
}

/** The sample toolbar: two folders, a separator, two bookmarks, and the Bookmarks button at the
 * right. */
export const Default = () => <Story snapshot={SAMPLE_SNAPSHOT} />;

/** A profile whose Bookmarks Toolbar folder has nothing in it. */
export const Empty = () => <Story snapshot={EMPTY_SNAPSHOT} />;

/** A narrow window: the entries that do not fit are behind the overflow button. */
export const NarrowWithOverflow = () => <Story snapshot={SAMPLE_SNAPSHOT} width={340} />;

/** Many bookmarks in 1000px: the ones that do not fit are behind the overflow button. */
export const ManyEntries = () => (
  <Story snapshot={withToolbarBookmarks(MORE_BOOKMARKS)} width={640} />
);

/** Names that are longer than a button truncate. */
export const LongNames = () => (
  <Story
    snapshot={withToolbarBookmarks([
      [
        'A deliberately long bookmark title that keeps going to check how a button truncates',
        'https://example.org/a/very/long/path',
      ],
    ])}
  />
);

/** The folder whose menu is open is pressed. */
export const FolderPressed = () => (
  <Story
    snapshot={SAMPLE_SNAPSHOT}
    openKey={`folder:${SAMPLE_SNAPSHOT.nodes.find((node) => node.title === 'Climbing')!.guid}`}
  />
);

export const OverflowPressed = () => (
  <Story snapshot={withToolbarBookmarks(MORE_BOOKMARKS)} width={420} openKey="overflow" />
);

/** A failed load shows nothing, and no button that could not work. */
export const LoadFailed = () => <Story snapshot={LOAD_FAILED_SNAPSHOT} />;

/** The toolbar and the popup together: press a folder or the overflow button for its menu, a
 * bookmark to count an open (`lastOpen` on <body>). */
export const WithPopups = () => {
  const fake = useFakeBookmarks(withToolbarBookmarks(MORE_BOOKMARKS));
  const [popup, setPopup] = useState<BookmarkPopupRequest | null>(null);
  return (
    <div style={{ minHeight: 480 }}>
      <Row width={560}>
        <BookmarksToolbar
          openKey={popup ? popupKey(popup) : null}
          send={fake.send}
          onOpenPopup={setPopup}
          onOpenBookmarks={() => count('openBookmarksRequests')}
        />
      </Row>
      {popup ? (
        <BookmarkPopup
          key={popupKey(popup)}
          request={popup}
          send={fake.send}
          onClose={() => setPopup(null)}
          onOpenBookmarks={() => count('openBookmarksRequests')}
        />
      ) : null}
    </div>
  );
};
