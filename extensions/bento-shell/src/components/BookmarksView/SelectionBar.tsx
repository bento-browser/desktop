// The bar of actions for a selection of several nodes, at the foot of the content. It is the
// inspector's selection summary for a narrow window, where the inspector overlays the content and
// is closed: the stylesheet shows it only then. Every action is one the menus and the inspector
// already offer. It enters on the reveal role and leaves on the dismiss role (usePresence).

import type { RefObject } from 'react';
import { Button, IconButton, Text } from '@muxui/react';
import X from 'lucide-react/dist/esm/icons/x';
import type { PlacesNode } from '@shared/protocol';

import { BentoIcon } from '../primitives';
import { canOpen, isPlaceQuery } from './model';

export interface SelectionBarProps {
  barRef: RefObject<HTMLDivElement | null>;
  nodes: readonly PlacesNode[];
  exiting: boolean;
  /** Opens the folder picker against the Move… button. */
  onMove: (guids: readonly string[], anchor: Element) => void;
  onOpen: (guids: readonly string[]) => void;
  onTag: (guids: readonly string[]) => void;
  onDelete: (guids: readonly string[]) => void;
  onClear: () => void;
}

export function SelectionBar({ barRef, nodes, exiting, ...on }: SelectionBarProps) {
  const bookmarks = nodes
    .filter((node) => node.type === 'bookmark' && !isPlaceQuery(node))
    .map((node) => node.guid);
  const openable = nodes.filter(canOpen).map((node) => node.guid);
  return (
    <div
      ref={barRef}
      className="bento-bookmarks__selection-bar"
      role="group"
      aria-label="Selection"
      data-exiting={exiting ? 'true' : undefined}
    >
      <Text variant="label" size="sm" className="bento-bookmarks__summary">
        {`${nodes.length} selected`}
      </Text>
      <Button variant="ghost" size="sm" disabled={openable.length === 0} onActivate={() => on.onOpen(openable)}>
        Open
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-haspopup="dialog"
        onActivate={(event) => on.onMove(nodes.map((node) => node.guid), event.target)}
      >
        Move{'…'}
      </Button>
      <Button variant="ghost" size="sm" disabled={bookmarks.length === 0} onActivate={() => on.onTag(bookmarks)}>
        Tag
      </Button>
      <Button variant="danger-ghost" size="sm" onActivate={() => on.onDelete(nodes.map((node) => node.guid))}>
        Delete
      </Button>
      <IconButton variant="ghost" size="sm" aria-label="Clear selection" onActivate={on.onClear}>
        <BentoIcon icon={X} size="sm" />
      </IconButton>
    </div>
  );
}
