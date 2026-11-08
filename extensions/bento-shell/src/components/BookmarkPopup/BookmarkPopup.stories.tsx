// Bookmark popup stories: the save popover (a page that is already bookmarked, with tags and
// suggestions; one that is saved by opening the popover; the saving state before the mirror shows
// the bookmark; a URL bookmarked twice; a failed load) and the toolbar's menus (a folder with a
// submenu, an empty folder, a folder with many bookmarks, the overflow). Each story edits a local
// copy of its fixture through `useFakeBookmarks`, so Name, Folder, Tags and Remove work. The popup
// is drawn over a dashed box that stands for the button that opened it. Closing is counted on
// <body> (`closeRequests`), and "Open in Bookmarks" in `openBookmarksRequests`. Switch Ladle's
// theme toggle for dark and light. Nothing here reaches the tools port or chrome.

import { useState } from 'react';
import { Button } from '@muxui/react';
import type { BookmarksSnapshot, PlacesNode } from '@shared/protocol';

import type { BookmarkPopupRequest, PopupRect } from '../../bridge/bookmarkPopup';
import {
  LOAD_FAILED_SNAPSHOT,
  MANY_SNAPSHOT,
  SAMPLE_SNAPSHOT,
  SAMPLE_TABS,
  useFakeBookmarks,
} from '../../state/__fixtures__/bookmarks';
import { BookmarkPopup } from './BookmarkPopup';
import type { SendBookmarks } from './types';

const count = (name: string) => {
  document.body.dataset[name] = String(Number(document.body.dataset[name] ?? 0) + 1);
};

/** Where the sidebar star sits in a 1040px window, and a toolbar button near its left edge. */
const STAR: PopupRect = { left: 228, top: 52, width: 24, height: 24 };
const TOOLBAR_BUTTON: PopupRect = { left: 24, top: 52, width: 96, height: 24 };

/** The button the popup is anchored to. */
function AnchorMock({ anchor }: { anchor: PopupRect }) {
  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        ...anchor,
        boxSizing: 'border-box',
        border: '1px dashed var(--muxui-semantic-border-default)',
        borderRadius: 'var(--muxui-semantic-shape-radius-xs)',
      }}
    />
  );
}

function Story({
  request,
  snapshot = SAMPLE_SNAPSHOT,
  holdCreateMs = 0,
}: {
  request: BookmarkPopupRequest;
  snapshot?: BookmarksSnapshot;
  /** Tools answers a create this late: the popover says it is saving until then. */
  holdCreateMs?: number;
}) {
  const fake = useFakeBookmarks(snapshot, SAMPLE_TABS);
  const [send] = useState(() => {
    const held: SendBookmarks = (action) => {
      if (holdCreateMs > 0 && action.type === 'bookmarks/create') {
        setTimeout(() => fake.send(action), holdCreateMs);
        return;
      }
      fake.send(action);
    };
    return held;
  });
  const [open, setOpen] = useState(true);
  return (
    <div style={{ minHeight: 560 }}>
      <AnchorMock anchor={request.anchor} />
      {open ? (
        <BookmarkPopup
          request={request}
          send={send}
          onClose={() => {
            count('closeRequests');
            setOpen(false);
          }}
          onOpenBookmarks={() => count('openBookmarksRequests')}
        />
      ) : (
        <Button variant="neutral" size="sm" onActivate={() => setOpen(true)}>
          Open again
        </Button>
      )}
    </div>
  );
}

const guidOf = (title: string) => {
  const node = SAMPLE_SNAPSHOT.nodes.find((entry) => entry.title === title);
  if (!node) throw new Error(`no sample node "${title}"`);
  return node.guid;
};

const edit = (url: string, title: string, tabId = 101): BookmarkPopupRequest => ({
  kind: 'edit',
  tabId,
  url,
  title,
  anchor: STAR,
});

/** The sample tree plus a second bookmark of `url`, in the Bookmarks Menu. */
function withSecondBookmark(url: string): BookmarksSnapshot {
  const copy: PlacesNode = {
    guid: 'second-copy_',
    parentGuid: SAMPLE_SNAPSHOT.roots.menu,
    index: 9,
    type: 'bookmark',
    title: 'Bento Browser (menu copy)',
    url,
    tags: ['bento', 'browser'],
    dateAdded: 1,
    lastModified: 1,
  };
  return { ...SAMPLE_SNAPSHOT, nodes: [...SAMPLE_SNAPSHOT.nodes, copy] };
}

/** The page is already bookmarked, with two tags: the popover edits it, and offers the other
 * known tags as suggestions under the input. */
export const EditSavedWithTags = () => (
  <Story request={edit('https://github.com/muxui/muxui', 'Mux UI on GitHub', 150)} />
);

/** A page that is not bookmarked: opening the popover creates it in the default folder, then the
 * form shows. */
export const EditNewPage = () => (
  <Story request={edit('https://etch.app/signup#plans', 'Sign up | Etch', 101)} />
);

/** Tools is slow to answer: the popover says it is saving, then shows the form. */
export const EditSaving = () => (
  <Story
    request={edit('https://etch.app/signup#plans', 'Sign up | Etch', 101)}
    holdCreateMs={2000}
  />
);

/** The same URL is bookmarked twice: tags belong to the URL, and the popover says so. */
export const EditSharedUrl = () => (
  <Story
    request={edit('https://bentobrowser.app/', 'Bento Browser', 150)}
    snapshot={withSecondBookmark('https://bentobrowser.app/')}
  />
);

/** A bookmark with a very long title: the name field scrolls, the folder names truncate. */
export const EditLongTitle = () => (
  <Story
    request={edit(
      'https://example.org/a/very/long/path/that/keeps/going/to/check/url/truncation/in/the/inspector',
      'A deliberately long bookmark title that keeps going',
      150,
    )}
  />
);

/** The store could not read its data: nothing was saved, and Retry asks again. */
export const EditLoadFailed = () => (
  <Story
    request={edit('https://etch.app/signup', 'Sign up | Etch')}
    snapshot={LOAD_FAILED_SNAPSHOT}
  />
);

/** A toolbar folder: its bookmarks, a subfolder as a submenu (hover Design), then Open all in
 * panels and Open in Bookmarks. */
export const FolderMenuWithSubmenu = () => (
  <Story request={{ kind: 'folder', guid: guidOf('Bento'), anchor: TOOLBAR_BUTTON }} />
);

/** A folder with no bookmarks: "Empty", and Open all in panels is disabled. */
export const FolderMenuEmpty = () => (
  <Story
    request={{ kind: 'folder', guid: 'empty-folder', anchor: TOOLBAR_BUTTON }}
    snapshot={{
      ...SAMPLE_SNAPSHOT,
      nodes: [
        ...SAMPLE_SNAPSHOT.nodes,
        {
          guid: 'empty-folder',
          parentGuid: SAMPLE_SNAPSHOT.roots.toolbar,
          index: 9,
          type: 'folder',
          title: 'Inbox',
          dateAdded: 1,
          lastModified: 1,
        },
      ],
    }}
  />
);

/** A folder with 600 bookmarks: the menu scrolls inside the window. */
export const FolderMenuManyBookmarks = () => {
  const archive = MANY_SNAPSHOT.nodes.find((node) => node.title === 'Archive')!;
  return (
    <Story
      request={{ kind: 'folder', guid: archive.guid, anchor: TOOLBAR_BUTTON }}
      snapshot={MANY_SNAPSHOT}
    />
  );
};

/** The toolbar items that did not fit: a folder as a submenu, a separator, bookmarks. */
export const OverflowMenu = () => (
  <Story
    request={{
      kind: 'overflow',
      guids: [
        guidOf('Climbing'),
        SAMPLE_SNAPSHOT.nodes.find((node) => node.type === 'separator')!.guid,
        guidOf('Hacker News'),
        guidOf('MDN Web Docs'),
      ],
      anchor: { left: 640, top: 52, width: 24, height: 24 },
    }}
  />
);
