// The content area: the shown folder (or tag, or search) as a grid of tiles or a list of rows,
// folders and separators included, in the order the view was given. One listbox holds the
// focus; the nodes are its options (NodeItem), the keyboard model is the view's (selection.ts).
// Presentational: it takes the items and what is selected, and calls back.

import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react';
import { Button, Text } from '@muxui/react';

import { nodeElementId } from './focus';
import { countOf, pathLabel, resolveFavicon } from './model';
import { NodeItem } from './NodeItem';
import type { Selection } from './selection';
import type { BookmarksMirror, ContentItem, ViewLayout } from './types';

export interface ContentProps {
  mirror: BookmarksMirror;
  items: readonly ContentItem[];
  layout: ViewLayout;
  /** Search results replace the folder: rows with their folder path. */
  query: string;
  /** The tag whose virtual folder is shown, if any. */
  tag: string | null;
  selection: Selection;
  renaming: string | null;
  dragging: ReadonlySet<string>;
  /** Icons of the open tabs by address, for a bookmark Firefox has no icon for. */
  tabIcons: ReadonlyMap<string, string>;
  contentRef: RefObject<HTMLDivElement | null>;
  canCreate: boolean;
  tabsOpen: boolean;
  onPress: (event: ReactPointerEvent<HTMLElement>, guid: string) => void;
  onClick: (event: ReactMouseEvent<HTMLElement>, guid: string) => void;
  onActivate: (guid: string) => void;
  onRenamed: (guid: string, title: string, reason: 'enter' | 'blur') => void;
  onRenameCancel: () => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onNewBookmark: () => void;
  onShowTabs: () => void;
}

function EmptyState({
  query,
  tag,
  canCreate,
  tabsOpen,
  onNewBookmark,
  onShowTabs,
}: Pick<ContentProps, 'query' | 'tag' | 'canCreate' | 'tabsOpen' | 'onNewBookmark' | 'onShowTabs'>) {
  if (query.trim()) {
    return (
      <div className="bento-bookmarks__empty-note" role="status">
        <Text variant="body" size="md" color="muted">
          {`No results for “${query.trim()}”`}
        </Text>
      </div>
    );
  }
  if (tag) {
    return (
      <div className="bento-bookmarks__empty-note" role="status">
        <Text variant="body" size="md" color="muted">
          No bookmarks with this tag
        </Text>
      </div>
    );
  }
  return (
    <div className="bento-bookmarks__empty-note" role="status">
      <Text variant="label" size="md">
        Empty folder
      </Text>
      <div className="bento-bookmarks__empty-actions">
        <Button variant="neutral" size="sm" disabled={!canCreate} onActivate={onNewBookmark}>
          New bookmark
        </Button>
        {tabsOpen ? null : (
          <Button variant="ghost" size="sm" onActivate={onShowTabs}>
            Show open tabs
          </Button>
        )}
      </div>
    </div>
  );
}

export function Content(props: ContentProps) {
  const { mirror, items, layout, query, selection, renaming, dragging, tabIcons } = props;
  const searching = query.trim() !== '';
  // Results carry a folder path each, which a tile has no room for.
  const shown: ViewLayout = searching ? 'list' : layout;

  return (
    <div className="bento-bookmarks__content" data-layout={shown}>
      {shown === 'list' && items.length > 0 ? (
        <div className="bento-bookmarks__list-head" aria-hidden="true">
          <Text variant="body" size="xs" color="muted">
            Name
          </Text>
          <Text variant="body" size="xs" color="muted">
            Address
          </Text>
          <Text variant="body" size="xs" color="muted">
            Tags
          </Text>
          <Text variant="body" size="xs" color="muted">
            {searching ? 'Folder' : 'Added'}
          </Text>
        </div>
      ) : null}
      <div
        ref={props.contentRef}
        className="bento-bookmarks__nodes"
        role="listbox"
        aria-label={searching ? 'Search results' : 'Bookmarks'}
        aria-multiselectable="true"
        aria-activedescendant={selection.cursor ? nodeElementId(selection.cursor) : undefined}
        tabIndex={0}
        data-layout={shown}
        data-bm-content=""
        data-bm-scroll=""
        onKeyDown={props.onKeyDown}
      >
        {items.map(({ node, path }, index) => (
          <NodeItem
            key={node.guid}
            node={node}
            index={index}
            layout={shown}
            path={path ? pathLabel(path) : null}
            count={node.type === 'folder' ? countOf(mirror, node.guid) : 0}
            favicon={resolveFavicon(mirror.favicons, tabIcons, node.url)}
            selected={selection.selected.has(node.guid)}
            cursor={selection.cursor === node.guid}
            renaming={renaming === node.guid}
            dragging={dragging.has(node.guid)}
            onPress={props.onPress}
            onClick={props.onClick}
            onActivate={props.onActivate}
            onRenamed={props.onRenamed}
            onRenameCancel={props.onRenameCancel}
          />
        ))}
        {items.length === 0 ? (
          <EmptyState
            query={query}
            tag={props.tag}
            canCreate={props.canCreate}
            tabsOpen={props.tabsOpen}
            onNewBookmark={props.onNewBookmark}
            onShowTabs={props.onShowTabs}
          />
        ) : null}
      </div>
    </div>
  );
}
