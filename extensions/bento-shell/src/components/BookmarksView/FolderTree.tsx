// The left column: the folder tree from the four Firefox roots (each with its own glyph), the tag
// rail below it (each tag with its dot, tagHue.ts), and a "..." menu in the footer. Folder rows are drop targets (a drag onto one moves into it). The tree and
// the tags are one outline with a single tab stop and arrow-key navigation (treeNav.ts); a
// chevron, or the Left and Right keys, opens and closes a folder.

import { useMemo, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import { Text } from '@muxui/react';
import ChevronRight from 'lucide-react/dist/esm/icons/chevron-right';
import Ellipsis from 'lucide-react/dist/esm/icons/ellipsis';
import type { PlacesTag } from '@shared/protocol';

import { BentoIcon } from '../primitives';
import { EntryMenu } from './EntryMenu';
import { folderIcon } from './folderIcon';
import { footerEntries, type FooterHandlers } from './menuEntries';
import type { TreeRow } from './model';
import { TagDot } from './Tags';
import { navKey, type NavRow } from './treeNav';
import type { Location, Roots } from './types';

export interface FolderTreeProps {
  roots: Roots;
  rows: readonly TreeRow[];
  tags: readonly PlacesTag[];
  location: Location;
  treeRef: RefObject<HTMLElement | null>;
  footer: FooterHandlers;
  onNavigate: (location: Location) => void;
  onToggle: (guid: string, open: boolean) => void;
}

const isCurrent = (location: Location, row: NavRow): boolean =>
  row.kind === 'folder'
    ? location.kind === 'folder' && location.guid === row.guid
    : location.kind === 'tag' && location.name.toLowerCase() === row.name.toLowerCase();

export function FolderTree({
  roots,
  rows,
  tags,
  location,
  treeRef,
  footer,
  onNavigate,
  onToggle,
}: FolderTreeProps) {
  const itemsRef = useRef<HTMLDivElement>(null);
  const nav = useMemo<NavRow[]>(
    () => [
      ...rows.map(
        (row): NavRow => ({
          id: row.guid,
          kind: 'folder',
          guid: row.guid,
          depth: row.depth,
          expandable: row.expandable,
          expanded: row.expanded,
        }),
      ),
      ...tags.map((tag): NavRow => ({ id: `tag:${tag.name}`, kind: 'tag', name: tag.name, depth: 0 })),
    ],
    [rows, tags],
  );
  const current = nav.findIndex((row) => isCurrent(location, row));
  const stop = current === -1 ? 0 : current;

  const focusRow = (index: number) =>
    itemsRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]')[index]?.focus();

  const choose = (index: number) => {
    const row = nav[index];
    if (row?.kind === 'folder') onNavigate({ kind: 'folder', guid: row.guid });
    else if (row) onNavigate({ kind: 'tag', name: row.name });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const at = Number(event.target instanceof HTMLElement ? event.target.dataset.bmNavIndex : -1);
    const result = navKey(nav, at, event.key);
    if (!result) return;
    event.preventDefault();
    if (result.type === 'focus') focusRow(result.index);
    else if (result.type === 'toggle') onToggle(result.guid, result.open);
    else choose(result.index);
  };

  return (
    <nav className="bento-bookmarks__side" aria-label="Folders" ref={treeRef} data-bm-tree="">
      <div
        ref={itemsRef}
        className="bento-bookmarks__tree"
        role="tree"
        aria-label="Folders and tags"
        data-bm-scroll=""
        onKeyDown={onKeyDown}
      >
        {rows.map((row, index) => (
          <div
            key={row.guid}
            className="bento-bookmarks__tree-row"
            role="treeitem"
            aria-level={row.depth + 1}
            aria-expanded={row.expandable ? row.expanded : undefined}
            aria-selected={isCurrent(location, nav[index]!)}
            tabIndex={stop === index ? 0 : -1}
            data-bm-tree-guid={row.guid}
            data-bm-nav-index={index}
            data-selected={isCurrent(location, nav[index]!) ? 'true' : undefined}
            style={{ paddingInlineStart: `calc(${row.depth} * var(--muxui-semantic-layout-inset-medium))` }}
            onClick={() => onNavigate({ kind: 'folder', guid: row.guid })}
            onDoubleClick={() => row.expandable && onToggle(row.guid, !row.expanded)}
          >
            <span
              className="bento-bookmarks__chevron"
              data-open={row.expanded ? 'true' : undefined}
              data-empty={row.expandable ? undefined : 'true'}
              aria-hidden="true"
              onClick={(event) => {
                event.stopPropagation();
                if (row.expandable) onToggle(row.guid, !row.expanded);
              }}
            >
              <BentoIcon icon={ChevronRight} size="xs" />
            </span>
            <BentoIcon icon={folderIcon(roots, row.guid)} size="sm" />
            <Text variant="body" size="sm" truncate className="bento-bookmarks__tree-title">
              {row.title}
            </Text>
            <Text variant="body" size="sm" color="muted" className="bento-bookmarks__count">
              {row.count}
            </Text>
          </div>
        ))}
        {tags.length > 0 ? (
          <>
            <div className="bento-bookmarks__tree-heading">
              <Text variant="label" size="sm">
                Tags
              </Text>
              <Text variant="body" size="sm" color="muted" className="bento-bookmarks__count">
                {tags.length}
              </Text>
            </div>
            {tags.map((tag, i) => {
              const index = rows.length + i;
              return (
                <div
                  key={tag.name}
                  className="bento-bookmarks__tree-row"
                  role="treeitem"
                  aria-level={1}
                  aria-selected={isCurrent(location, nav[index]!)}
                  tabIndex={stop === index ? 0 : -1}
                  data-bm-nav-index={index}
                  data-selected={isCurrent(location, nav[index]!) ? 'true' : undefined}
                  onClick={() => onNavigate({ kind: 'tag', name: tag.name })}
                >
                  <span className="bento-bookmarks__chevron" data-empty="true" aria-hidden="true" />
                  <span className="bento-bookmarks__tag-slot">
                    <TagDot name={tag.name} />
                  </span>
                  <Text variant="body" size="sm" truncate className="bento-bookmarks__tree-title">
                    {tag.name}
                  </Text>
                  <Text variant="body" size="sm" color="muted" className="bento-bookmarks__count">
                    {tag.count}
                  </Text>
                </div>
              );
            })}
          </>
        ) : null}
      </div>
      <footer className="bento-bookmarks__side-foot">
        <EntryMenu
          label="More"
          className="bento-bookmarks__more bento-bookmarks__more--visible"
          placement="top-start"
          entries={footerEntries(footer)}
        >
          <BentoIcon icon={Ellipsis} size="sm" />
        </EntryMenu>
      </footer>
    </nav>
  );
}
