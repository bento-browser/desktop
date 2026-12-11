// The content area: the shown folder (or tag, or search) as a grid of tiles or a list of rows,
// folders and separators included, in the order the view was given. One listbox holds the
// focus; the nodes are its options (NodeItem), the keyboard model is the view's (selection.ts).
// The list has the Library's columns (listColumns.ts): a heading sorts by its column, and the
// columns button (or a right-click on the headings) shows and hides them. Presentational: it takes
// the items and what is selected, and calls back.

import { useMemo, useRef } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react';
import { Button, Text } from '@muxui/react';
import type { BookmarksSort, BookmarksSortKey } from '@shared/protocol';
import ArrowDown from 'lucide-react/dist/esm/icons/arrow-down';
import ArrowUp from 'lucide-react/dist/esm/icons/arrow-up';
import Columns from 'lucide-react/dist/esm/icons/columns-3-cog';

import { BentoIcon } from '../primitives';
import { EntryMenu } from './EntryMenu';
import { nodeElementId } from './focus';
import { listTemplate, type ColumnId, type ColumnSpec } from './listColumns';
import { columnEntries } from './menuEntries';
import { countOf, pathLabel, resolveFavicon } from './model';
import { NodeItem } from './NodeItem';
import type { Selection } from './selection';
import type { BookmarksMirror, ContentItem, MosaicCell, ViewLayout } from './types';

export interface ContentProps {
  mirror: BookmarksMirror;
  items: readonly ContentItem[];
  layout: ViewLayout;
  /** Search results replace the folder: rows with their folder path. */
  query: string;
  /** The tag filter, if one is on. */
  tag: string | null;
  /** The addresses each folder tile previews (`folderPreview`), by folder GUID; grid only. */
  previews: ReadonlyMap<string, readonly string[]>;
  selection: Selection;
  renaming: string | null;
  dragging: ReadonlySet<string>;
  /** Nodes cut to the clipboard and not pasted yet (`snapshot.clipboard.cut`). */
  cut: ReadonlySet<string>;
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
  onClearSearch: () => void;
  /** Turns the tag filter off and keeps the search. */
  onSearchAll: () => void;
  /** The list's columns, Name first (`listColumns`). */
  columns: readonly ColumnSpec[];
  /** The optional columns that are shown. */
  shownColumns: readonly ColumnId[];
  sort: BookmarksSort;
  /** A click on a column heading. */
  onSortColumn: (key: Exclude<BookmarksSortKey, 'manual'>) => void;
  onToggleColumn: (id: ColumnId) => void;
  /** A middle-click on a node. */
  onAuxActivate: (guid: string) => void;
}

/** The list's headings: each sorts by its column (search results keep their own order), with
 * the current sort's arrow, and the columns menu at the end. A right-click opens the same menu. */
function ListHead({
  columns,
  shownColumns,
  sort,
  searching,
  onSortColumn,
  onToggleColumn,
}: Pick<ContentProps, 'columns' | 'shownColumns' | 'sort' | 'onSortColumn' | 'onToggleColumn'> & {
  searching: boolean;
}) {
  return (
    <div
      className="bento-bookmarks__list-head"
      role="group"
      aria-label="Columns"
      data-bm-columns=""
      style={{ gridTemplateColumns: listTemplate(columns) }}
    >
      {columns.map((column) => {
        const sorted = !searching && column.sortKey !== null && sort.key === column.sortKey;
        return (
          <span key={column.id} className="bento-bookmarks__cell" data-column={column.id}>
            {column.sortKey === null ? (
              <Text variant="body" size="xs" color="muted" truncate>
                {column.label}
              </Text>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="bento-bookmarks__column-button"
                disabled={searching}
                aria-label={
                  sorted ? `${column.label}, sorted ${sort.direction}` : `Sort by ${column.label}`
                }
                data-sorted={sorted ? 'true' : undefined}
                onActivate={() => column.sortKey && onSortColumn(column.sortKey)}
              >
                <span className="bento-bookmarks__column-label">{column.label}</span>
                {sorted ? (
                  <BentoIcon icon={sort.direction === 'ascending' ? ArrowUp : ArrowDown} size="xs" />
                ) : null}
              </Button>
            )}
          </span>
        );
      })}
      <EntryMenu
        label="Show columns"
        title="Show columns"
        placement="bottom-end"
        className="bento-bookmarks__more bento-bookmarks__columns-menu"
        entries={columnEntries(shownColumns, onToggleColumn)}
      >
        <BentoIcon icon={Columns} size="sm" />
      </EntryMenu>
    </div>
  );
}

const NO_CELLS: readonly MosaicCell[] = [];

function EmptyState({
  query,
  tag,
  canCreate,
  tabsOpen,
  onNewBookmark,
  onShowTabs,
  onClearSearch,
  onSearchAll,
}: Pick<
  ContentProps,
  | 'query'
  | 'tag'
  | 'canCreate'
  | 'tabsOpen'
  | 'onNewBookmark'
  | 'onShowTabs'
  | 'onClearSearch'
  | 'onSearchAll'
>) {
  if (query.trim()) {
    return (
      <div className="bento-bookmarks__empty-note" role="status">
        <Text variant="body" size="md" color="muted">
          {tag ? `No results for “${query.trim()}” in ${tag}` : `No results for “${query.trim()}”`}
        </Text>
        <div className="bento-bookmarks__empty-actions">
          {tag ? (
            <Button variant="neutral" size="sm" onActivate={onSearchAll}>
              Search all folders
            </Button>
          ) : null}
          <Button variant="ghost" size="sm" onActivate={onClearSearch}>
            Clear search
          </Button>
        </div>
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

const sameCells = (a: readonly MosaicCell[], b: readonly MosaicCell[]) =>
  a.length === b.length && a.every((cell, at) => cell.url === b[at]?.url && cell.src === b[at]?.src);

export function Content(props: ContentProps) {
  const { mirror, items, layout, query, selection, renaming, dragging, cut, tabIcons, previews } =
    props;
  const searching = query.trim() !== '';
  const template = listTemplate(props.columns);
  // Results carry a folder path each, which a tile has no room for.
  const shown: ViewLayout = searching ? 'list' : layout;
  // Each folder tile's cells. A tile whose addresses and icons are unchanged keeps the same array,
  // so its memo holds when icons arrive for other tiles.
  const lastMosaics = useRef(new Map<string, MosaicCell[]>());
  const mosaics = useMemo(() => {
    const cells = new Map<string, MosaicCell[]>();
    for (const [guid, urls] of previews) {
      const next = urls.map((url) => ({ url, src: resolveFavicon(mirror.favicons, tabIcons, url) }));
      const kept = lastMosaics.current.get(guid);
      cells.set(guid, kept && sameCells(kept, next) ? kept : next);
    }
    lastMosaics.current = cells;
    return cells;
  }, [previews, mirror.favicons, tabIcons]);

  return (
    <div className="bento-bookmarks__content" data-layout={shown}>
      {shown === 'list' && items.length > 0 ? (
        <ListHead
          columns={props.columns}
          shownColumns={props.shownColumns}
          sort={props.sort}
          searching={searching}
          onSortColumn={props.onSortColumn}
          onToggleColumn={props.onToggleColumn}
        />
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
            mosaic={mosaics.get(node.guid) ?? NO_CELLS}
            columns={props.columns}
            template={template}
            visit={node.url ? mirror.visits.get(node.url) : undefined}
            selected={selection.selected.has(node.guid)}
            cursor={selection.cursor === node.guid}
            renaming={renaming === node.guid}
            dragging={dragging.has(node.guid)}
            cut={cut.has(node.guid)}
            onPress={props.onPress}
            onClick={props.onClick}
            onActivate={props.onActivate}
            onAuxActivate={props.onAuxActivate}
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
            onClearSearch={props.onClearSearch}
            onSearchAll={props.onSearchAll}
          />
        ) : null}
      </div>
    </div>
  );
}
