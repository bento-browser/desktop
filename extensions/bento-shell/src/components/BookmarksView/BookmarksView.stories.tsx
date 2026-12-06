// Bookmarks view stories: the states of the tree, grid and inspector layout (default, list, search,
// an empty folder, a tag's virtual folder, a selection of several, the open tabs drawer, a failed
// load, a narrow window with the inspector behind the Info toggle, long titles and addresses, a
// folder being renamed, the new-bookmark form, a read-only query bookmark, 600 bookmarks) and the
// right-click menus (a bookmark, a folder, the background; each opened by a `contextmenu` event on
// the element, so the view's routing runs). Each story edits a local copy of its fixture through
// `useFakeBookmarks`, so reordering, moving, deleting (with the undo toast), renaming, tagging and
// dropping a tab from the drawer all work. The visual folder and tag states (folder previews with 0,
// 1, 2 and 6 icons, tags with dots, overflow and long names, the tag filter, the empty states, the
// roots and the narrow selection bar) use `VISUAL_SNAPSHOT` (storyData.ts), and the window widths
// show the collapse order. Switch Ladle's theme toggle for dark and light. Nothing here reaches
// the tools port.

import { useEffect } from 'react';
import type { ComponentProps, ReactNode } from 'react';
import type { BookmarksSnapshot } from '@shared/protocol';

import { useBookmarksStore } from '../../state/bookmarks';
import {
  EMPTY_SNAPSHOT,
  LOAD_FAILED_SNAPSHOT,
  MANY_SNAPSHOT,
  SAMPLE_SNAPSHOT,
  SAMPLE_TABS,
  useFakeBookmarks,
} from '../../state/__fixtures__/bookmarks';
import BookmarksView from './BookmarksView';
import { MANY_TAGGED_SNAPSHOT, PREVIEWS_GUID, VISUAL_SNAPSHOT } from './storyData';

/** A story has no host to hide it; a close request is counted on <body>. */
const onClose = () => {
  document.body.dataset.closeRequests = String(
    Number(document.body.dataset.closeRequests ?? 0) + 1,
  );
};

const onOpenLibrary = () => {
  document.body.dataset.libraryRequests = String(
    Number(document.body.dataset.libraryRequests ?? 0) + 1,
  );
};

/** The GUID of the first node of a snapshot with this title. */
function guidOf(snapshot: BookmarksSnapshot, title: string): string {
  const node = snapshot.nodes.find((entry) => entry.title === title);
  if (!node) throw new Error(`The story fixture has no node titled ${title}`);
  return node.guid;
}

const folderAt = (snapshot: BookmarksSnapshot, title: string) =>
  ({ kind: 'folder', guid: guidOf(snapshot, title) }) as const;

function Frame({ width, children }: { width: number; children: ReactNode }) {
  return <div style={{ width, height: 760, position: 'relative' }}>{children}</div>;
}

type StoryProps = {
  snapshot?: BookmarksSnapshot;
  width?: number;
} & Partial<ComponentProps<typeof BookmarksView>>;

function Story({ snapshot = SAMPLE_SNAPSHOT, width = 1440, ...rest }: StoryProps) {
  const fake = useFakeBookmarks(snapshot);
  const mirror = useBookmarksStore();
  const bento = snapshot.nodes.find((node) => node.title === 'Bento');
  return (
    <Frame width={width}>
      <BookmarksView
        mirror={mirror}
        openTabs={SAMPLE_TABS}
        send={fake.send}
        onClose={onClose}
        onOpenLibrary={onOpenLibrary}
        initialLocation={bento ? { kind: 'folder', guid: bento.guid } : undefined}
        {...rest}
      />
    </Frame>
  );
}

const bentoGuids = (snapshot: BookmarksSnapshot, count: number) =>
  snapshot.nodes
    .filter((node) => node.parentGuid === guidOf(snapshot, 'Bento') && node.type === 'bookmark')
    .slice(0, count)
    .map((node) => node.guid);

/** a. The default: Bookmarks Toolbar > Bento as a grid, a bookmark selected and in the inspector. */
export const Default = () => <Story initialSelection={bentoGuids(SAMPLE_SNAPSHOT, 1)} />;

/** The same folder as a list. */
export const ListMode = () => (
  <Story
    snapshot={{ ...SAMPLE_SNAPSHOT, viewMode: 'list' }}
    initialSelection={bentoGuids(SAMPLE_SNAPSHOT, 1)}
  />
);

/** Nothing selected: the inspector shows the folder. */
export const FolderInspector = () => <Story />;

/** Several bookmarks selected: the inspector offers Move, Add tag and Open all. */
export const MultiSelect = () => <Story initialSelection={bentoGuids(SAMPLE_SNAPSHOT, 3)} />;

/** Search across every bookmark: rows with their folder path, title prefixes first. */
export const SearchResults = () => <Story initialQuery="de" />;

export const NoResults = () => <Story initialQuery="zzzz" />;

/** A folder with nothing in it: the empty state with New bookmark and Show open tabs. */
export const EmptyFolder = () => <Story snapshot={EMPTY_SNAPSHOT} />;

/** A tag's virtual folder: every bookmark with the tag, by title. */
export const TagFolder = () => <Story initialLocation={{ kind: 'tag', name: 'design' }} />;

/** The open tabs drawer beside the inspector. Drag a tab into the content or onto a folder. */
export const DrawerOpen = () => <Story initialDrawerOpen />;

/** A folder being renamed in place (New folder starts the same editor). */
export const Renaming = () => (
  <Story initialRenaming={guidOf(SAMPLE_SNAPSHOT, 'Design')} />
);

/** The new-bookmark form in the inspector. */
export const NewBookmark = () => (
  <Story initialCreatingIn={guidOf(SAMPLE_SNAPSHOT, 'Bento')} initialInspectorOpen />
);

/** Tools could not read Firefox's bookmarks: a notice instead of an editable view. */
export const LoadFailed = () => <Story snapshot={LOAD_FAILED_SNAPSHOT} />;

/** Before tools has sent the first snapshot. */
export const Loading = () => {
  const mirror = useBookmarksStore();
  return (
    <Frame width={1440}>
      <BookmarksView
        mirror={{ ...mirror, snapshot: null }}
        openTabs={[]}
        send={() => {}}
        onClose={onClose}
        onOpenLibrary={onOpenLibrary}
      />
    </Frame>
  );
};

// ---- Folders and tags, drawn ------------------------------------------------------------------

const PREVIEWS = { kind: 'folder', guid: PREVIEWS_GUID } as const;

/** Folder tiles preview their first bookmarks' icons: none (the folder glyph), one, two and four of
 * six. Bookmark tiles below them carry one tag, four (two and "+2") and two long ones. */
export const FolderPreviews = () => <Story snapshot={VISUAL_SNAPSHOT} initialLocation={PREVIEWS} />;

/** The same folder as a list: the Tags column with dots, "+N" and truncated names. */
export const FolderPreviewsList = () => (
  <Story snapshot={{ ...VISUAL_SNAPSHOT, viewMode: 'list' }} initialLocation={PREVIEWS} />
);

/** A tag filter on: the header shows it as one removable tag with its result count. */
export const TagFilter = () => (
  <Story snapshot={VISUAL_SNAPSHOT} initialLocation={{ kind: 'tag', name: 'design' }} />
);

/** A search inside the tag filter. */
export const TagFilterSearch = () => (
  <Story
    snapshot={VISUAL_SNAPSHOT}
    initialLocation={{ kind: 'tag', name: 'design' }}
    initialQuery="mo"
  />
);

/** Nothing in the tag matches: clear the search, or search all folders. */
export const TagFilterNoResults = () => (
  <Story
    snapshot={VISUAL_SNAPSHOT}
    initialLocation={{ kind: 'tag', name: 'design' }}
    initialQuery="moon"
  />
);

/** A root: its own glyph in the tree and the inspector, and no Name field. */
export const RootFolder = () => (
  <Story snapshot={VISUAL_SNAPSHOT} initialLocation={folderAt(VISUAL_SNAPSHOT, 'Other Bookmarks')} />
);

/** Several selected in a narrow window: the selection bar stands in for the closed inspector. */
export const NarrowSelectionBar = () => (
  <Story
    snapshot={VISUAL_SNAPSHOT}
    width={1000}
    initialLocation={PREVIEWS}
    initialSelection={VISUAL_SNAPSHOT.nodes
      .filter((node) => node.parentGuid === PREVIEWS_GUID && node.type === 'bookmark')
      .map((node) => node.guid)}
  />
);

// ---- Window widths: the collapse order -------------------------------------------------------

export const Width1600Drawer = () => (
  <Story snapshot={VISUAL_SNAPSHOT} width={1600} initialLocation={PREVIEWS} initialDrawerOpen />
);

/** The drawer overlays below 1,280px. */
export const Width1280Drawer = () => (
  <Story snapshot={VISUAL_SNAPSHOT} width={1280} initialLocation={PREVIEWS} initialDrawerOpen />
);

export const Width1101 = () => <Story snapshot={VISUAL_SNAPSHOT} width={1101} initialLocation={PREVIEWS} />;

/** The inspector overlays; the list drops Added, then Address, then the tag names. */
export const Width900List = () => (
  <Story snapshot={{ ...VISUAL_SNAPSHOT, viewMode: 'list' }} width={900} initialLocation={PREVIEWS} />
);

export const Width780List = () => (
  <Story snapshot={{ ...VISUAL_SNAPSHOT, viewMode: 'list' }} width={780} initialLocation={PREVIEWS} />
);

// ---- Narrow windows -------------------------------------------------------------------------

/** Below 1,100px the inspector hides behind the Info toggle. */
export const Narrow = () => <Story width={1000} initialSelection={bentoGuids(SAMPLE_SNAPSHOT, 1)} />;

export const NarrowInspectorOpen = () => (
  <Story width={1000} initialSelection={bentoGuids(SAMPLE_SNAPSHOT, 1)} initialInspectorOpen />
);

export const NarrowDrawerOpen = () => <Story width={1000} initialDrawerOpen />;

// ---- Text that does not fit ------------------------------------------------------------------

const LONG_TITLE_GUID = SAMPLE_SNAPSHOT.nodes.find((node) =>
  node.title.startsWith('A deliberately long'),
)!.guid;

/** A very long title and address in the grid, the list and the inspector. */
export const LongTitles = () => (
  <Story
    initialLocation={folderAt(SAMPLE_SNAPSHOT, 'Other Bookmarks')}
    initialSelection={[LONG_TITLE_GUID]}
  />
);

export const LongTitlesList = () => (
  <Story
    snapshot={{ ...SAMPLE_SNAPSHOT, viewMode: 'list' }}
    initialLocation={folderAt(SAMPLE_SNAPSHOT, 'Other Bookmarks')}
  />
);

/** A query bookmark (`place:`) is dimmed and only moves or deletes. */
export const ReadOnlyQuery = () => (
  <Story
    initialLocation={folderAt(SAMPLE_SNAPSHOT, 'Other Bookmarks')}
    initialSelection={[guidOf(SAMPLE_SNAPSHOT, 'Recently bookmarked')]}
  />
);

/** Six hundred bookmarks in one folder: the content scrolls and icons are asked for as they show. */
export const ManyBookmarks = () => (
  <Story snapshot={MANY_SNAPSHOT} initialLocation={folderAt(MANY_SNAPSHOT, 'Archive')} />
);

/** The same, every bookmark tagged: one to three inline tags on each tile. */
export const ManyTagged = () => (
  <Story snapshot={MANY_TAGGED_SNAPSHOT} initialLocation={folderAt(MANY_TAGGED_SNAPSHOT, 'Archive')} />
);

export const ManyBookmarksList = () => (
  <Story
    snapshot={{ ...MANY_SNAPSHOT, viewMode: 'list' }}
    initialLocation={folderAt(MANY_SNAPSHOT, 'Archive')}
  />
);

// ---- Right-click menus ------------------------------------------------------------------------

/** Opens the menu by sending a `contextmenu` event to an element once the story has rendered. */
function useOpenContextMenu(selector: string) {
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const target = document.querySelector(selector);
      if (!target) return;
      const box = target.getBoundingClientRect();
      target.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: box.left + box.width / 2,
          clientY: box.top + box.height / 2,
        }),
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [selector]);
}

const nodeSelector = (guid: string) => `[data-bm-guid="${guid}"]`;

export const ContextMenuBookmark = () => {
  useOpenContextMenu(nodeSelector(bentoGuids(SAMPLE_SNAPSHOT, 1)[0]!));
  return <Story />;
};

export const ContextMenuFolder = () => {
  useOpenContextMenu(nodeSelector(guidOf(SAMPLE_SNAPSHOT, 'Design')));
  return <Story />;
};

export const ContextMenuSelection = () => {
  const guids = bentoGuids(SAMPLE_SNAPSHOT, 3);
  useOpenContextMenu(nodeSelector(guids[1]!));
  return <Story initialSelection={guids} />;
};

export const ContextMenuBackground = () => {
  useOpenContextMenu('[data-bm-content]');
  return <Story snapshot={EMPTY_SNAPSHOT} />;
};

export const ContextMenuTreeFolder = () => {
  useOpenContextMenu(`[data-bm-tree-guid="${guidOf(SAMPLE_SNAPSHOT, 'Climbing')}"]`);
  return <Story />;
};
