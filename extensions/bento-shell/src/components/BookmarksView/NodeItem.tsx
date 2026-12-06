// One node of the content area: a bookmark, a folder or a separator, as a grid tile or a list
// row. It is an option of the content's listbox (the list holds the focus, and names the cursor
// with aria-activedescendant), so it takes no tab stop of its own. A press selects it and may start
// a drag; the click and double-click are the view's, and a press that became a drag must not also
// select or open (the view asks `isSuppressed` first).

import { memo } from 'react';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Text } from '@muxui/react';
import Folder from 'lucide-react/dist/esm/icons/folder';
import { BOOKMARK_LIMITS, type PlacesNode } from '@shared/protocol';

import { BentoIcon } from '../primitives';
import { Favicon } from './Favicon';
import { nodeElementId } from './focus';
import { InlineEditor } from './InlineEditor';
import { displayTitle, formatDate, hostOf, isPlaceQuery, plural } from './model';
import { InlineTags } from './Tags';
import type { MosaicCell, ViewLayout } from './types';

export interface NodeItemProps {
  node: PlacesNode;
  /** Its place in the order shown (a drop slot is counted from it). */
  index: number;
  layout: ViewLayout;
  /** The folders above it, for a search result. */
  path: string | null;
  /** Items in a folder. */
  count: number;
  favicon: string | null;
  /** A folder tile's preview: the icons of its first bookmarks (at most four). */
  mosaic: readonly MosaicCell[];
  selected: boolean;
  /** The keyboard is on it. */
  cursor: boolean;
  renaming: boolean;
  dragging: boolean;
  onPress: (event: ReactPointerEvent<HTMLElement>, guid: string) => void;
  onClick: (event: ReactMouseEvent<HTMLElement>, guid: string) => void;
  onActivate: (guid: string) => void;
  /** The rename ended: `title` is what was typed, `reason` how it was answered. */
  onRenamed: (guid: string, title: string, reason: 'enter' | 'blur') => void;
  onRenameCancel: () => void;
}

/** A folder in the grid: its first bookmarks' icons, two by two on a tint, or the folder glyph
 * when it holds no bookmark. Each cell is watched for its icon like a bookmark is. */
function Mosaic({ cells }: { cells: readonly MosaicCell[] }) {
  if (cells.length === 0) {
    return (
      <span className="bento-bookmarks__mosaic" data-empty="true">
        <BentoIcon icon={Folder} size="md" />
      </span>
    );
  }
  return (
    <span className="bento-bookmarks__mosaic">
      {cells.map((cell, index) => (
        <span key={`${index}:${cell.url}`} className="bento-bookmarks__mosaic-cell" data-bm-url={cell.url}>
          <Favicon src={cell.src} />
        </span>
      ))}
    </span>
  );
}

/** A list row's icon. */
function Icon({ node, favicon }: { node: PlacesNode; favicon: string | null }) {
  if (node.type === 'folder') {
    return (
      <span className="bento-bookmarks__favicon bento-bookmarks__favicon--fallback" data-size="sm">
        <BentoIcon icon={Folder} size="sm" />
      </span>
    );
  }
  return <Favicon src={favicon} />;
}

function Title({
  node,
  renaming,
  onRenamed,
  onRenameCancel,
}: Pick<NodeItemProps, 'node' | 'renaming' | 'onRenamed' | 'onRenameCancel'>) {
  if (renaming) {
    return (
      <InlineEditor
        label="Name"
        initial={node.title}
        selectAll
        maxLength={BOOKMARK_LIMITS.title}
        onCommit={(text, reason) => onRenamed(node.guid, text, reason)}
        onCancel={onRenameCancel}
      />
    );
  }
  return (
    <Text variant="label" size="sm" truncate className="bento-bookmarks__node-title">
      {displayTitle(node)}
    </Text>
  );
}

export const NodeItem = memo(function NodeItem(props: NodeItemProps) {
  const { node, index, layout, path, count, favicon, mosaic } = props;
  const { selected, cursor, renaming, dragging } = props;
  const { onPress, onClick, onActivate } = props;
  const isSeparator = node.type === 'separator';
  const readOnly = isPlaceQuery(node);
  const host = hostOf(node.url);
  const tags = node.tags ?? [];
  const detail = node.type === 'folder' ? plural(count, 'item') : host;

  return (
    <div
      id={nodeElementId(node.guid)}
      className="bento-bookmarks__node"
      role="option"
      aria-selected={selected}
      aria-label={isSeparator ? 'Separator' : undefined}
      data-layout={layout}
      data-kind={node.type}
      data-bm-guid={node.guid}
      data-bm-index={index}
      data-bm-url={node.type === 'bookmark' && !readOnly ? node.url : undefined}
      data-bm-flip={node.guid}
      data-selected={selected ? 'true' : undefined}
      data-cursor={cursor ? 'true' : undefined}
      data-dragging={dragging ? 'true' : undefined}
      data-readonly={readOnly ? 'true' : undefined}
      title={renaming || isSeparator ? undefined : [displayTitle(node), node.url].filter(Boolean).join('\n')}
      onPointerDownCapture={(event) => onPress(event, node.guid)}
      onClick={(event) => onClick(event, node.guid)}
      onDoubleClick={() => onActivate(node.guid)}
    >
      {isSeparator ? (
        <span className="bento-bookmarks__separator" aria-hidden="true" />
      ) : layout === 'grid' ? (
        <>
          {/* Folder and bookmark tiles share one icon slot, so their text lines up. */}
          <span className="bento-bookmarks__tile-icon">
            {node.type === 'folder' ? <Mosaic cells={mosaic} /> : <Favicon src={favicon} large />}
          </span>
          <span className="bento-bookmarks__node-text">
            <Title {...props} />
            <Text variant="body" size="sm" color="muted" truncate>
              {path ?? detail}
            </Text>
            <InlineTags tags={tags} />
          </span>
        </>
      ) : (
        <>
          <span className="bento-bookmarks__cell bento-bookmarks__cell--name">
            <Icon node={node} favicon={favicon} />
            <Title {...props} />
          </span>
          <Text variant="body" size="sm" color="muted" truncate className="bento-bookmarks__cell">
            {node.type === 'folder' ? plural(count, 'item') : readOnly ? 'Query' : (node.url ?? '')}
          </Text>
          <span className="bento-bookmarks__cell bento-bookmarks__cell--tags">
            <InlineTags tags={tags} />
          </span>
          <Text
            variant="body"
            size="sm"
            color="muted"
            truncate
            className="bento-bookmarks__cell"
            title={path ?? undefined}
          >
            {path ?? formatDate(node.dateAdded)}
          </Text>
        </>
      )}
    </div>
  );
});
