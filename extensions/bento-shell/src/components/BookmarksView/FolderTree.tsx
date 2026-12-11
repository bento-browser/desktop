// The left column: the folder tree from the four Firefox roots (each with its own glyph), the tag
// rail below it (each tag with its dot, tagHue.ts), and a "..." menu in the footer (undo, the
// Library's Import and Backup entries). Folder rows are
// drop targets (a drag onto one moves into it). The tree and the tags are one outline with a single
// tab stop and arrow-key navigation (treeNav.ts); a chevron, or the Left and Right keys, opens and
// closes a folder. A tag is renamed in place, as a folder is in the content: a double-click, F2 or
// Rename tag in its menu opens the editor in its row, and the view decides what the name does
// (a rename, or a merge after a question).

import { useMemo, useRef } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import { Text } from '@muxui/react';
import ChevronRight from 'lucide-react/dist/esm/icons/chevron-right';
import Ellipsis from 'lucide-react/dist/esm/icons/ellipsis';
import { BOOKMARK_LIMITS, type PlacesTag } from '@shared/protocol';

import { BentoIcon } from '../primitives';
import { EntryMenu } from './EntryMenu';
import { InlineEditor } from './InlineEditor';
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
  /** The "..." menu opened. */
  onFooterOpen: () => void;
  /** Folders cut to the clipboard and not pasted yet: shown dimmed. */
  cut: ReadonlySet<string>;
  /** The tag whose name is being edited in its row, if any. */
  renamingTag: string | null;
  onNavigate: (location: Location) => void;
  onToggle: (guid: string, open: boolean) => void;
  onRenameTag: (name: string) => void;
  /** The tag editor was answered with this text. */
  onTagRenamed: (from: string, text: string) => void;
  onTagRenameCancel: () => void;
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
  onFooterOpen,
  cut,
  renamingTag,
  onNavigate,
  onToggle,
  onRenameTag,
  onTagRenamed,
  onTagRenameCancel,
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

  /** After a tag rename, the keyboard goes back to the tree, unless something took it meanwhile
   * (the merge question). */
  const refocus = () =>
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (now !== null && now !== document.body) return;
      itemsRef.current?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]')?.focus();
    });

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    // Keys typed into the tag editor are the editor's.
    if (!(event.target instanceof HTMLElement) || event.target.dataset.bmNavIndex === undefined) return;
    const at = Number(event.target.dataset.bmNavIndex);
    const focused = nav[at];
    if (event.key === 'F2' && focused?.kind === 'tag') {
      event.preventDefault();
      onRenameTag(focused.name);
      return;
    }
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
            data-cut={cut.has(row.guid) ? 'true' : undefined}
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
              const renaming = renamingTag === tag.name;
              return (
                <div
                  key={tag.name}
                  className="bento-bookmarks__tree-row"
                  role="treeitem"
                  aria-level={1}
                  aria-selected={isCurrent(location, nav[index]!)}
                  tabIndex={stop === index ? 0 : -1}
                  data-bm-nav-index={index}
                  data-bm-tag-name={tag.name}
                  data-selected={isCurrent(location, nav[index]!) ? 'true' : undefined}
                  onClick={() => {
                    if (!renaming) onNavigate({ kind: 'tag', name: tag.name });
                  }}
                  onDoubleClick={() => onRenameTag(tag.name)}
                >
                  <span className="bento-bookmarks__chevron" data-empty="true" aria-hidden="true" />
                  <span className="bento-bookmarks__tag-slot">
                    <TagDot name={tag.name} />
                  </span>
                  {renaming ? (
                    <InlineEditor
                      label={`Rename tag ${tag.name}`}
                      initial={tag.name}
                      selectAll
                      maxLength={BOOKMARK_LIMITS.tag}
                      onCommit={(text, reason) => {
                        onTagRenamed(tag.name, text);
                        if (reason === 'enter') refocus();
                      }}
                      onCancel={() => {
                        onTagRenameCancel();
                        refocus();
                      }}
                    />
                  ) : (
                    <>
                      <Text variant="body" size="sm" truncate className="bento-bookmarks__tree-title">
                        {tag.name}
                      </Text>
                      <Text variant="body" size="sm" color="muted" className="bento-bookmarks__count">
                        {tag.count}
                      </Text>
                    </>
                  )}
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
          onOpenChange={(open) => {
            if (open) onFooterOpen();
          }}
        >
          <BentoIcon icon={Ellipsis} size="sm" />
        </EntryMenu>
      </footer>
    </nav>
  );
}
