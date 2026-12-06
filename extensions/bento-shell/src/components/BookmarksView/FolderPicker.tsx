// The folder picker behind every "Move…" of the view (the inspector, the selection bar and the
// right-click menu), as the folder tree of Firefox's bookmark panel: a public Mux `Popover` holding
// a Mux `Tree` of every folder the nodes may go into, nested under the four roots, with New folder
// (made inside the chosen folder, then chosen itself) and Move. The view opens it against the
// button that asked, or against the point a right-click menu was at: an invisible trigger placed
// there (the BookmarkPopup's `PopoverAnchor` recipe), since a Popover needs one. Nothing moves until
// Move. That trigger goes with the picker, so a focus the closing picker leaves on the body goes
// back where the view says. A New folder that Places refused lets the picker go on.

import { useEffect, useMemo, useState } from 'react';
import { Button, Popover, Text, TextField, Tree } from '@muxui/react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { BOOKMARK_LIMITS } from '@shared/protocol';

import { createdGuids } from '../../state/bookmarks';
import { BentoIcon, Row } from '../primitives';
import { folderIcon } from './folderIcon';
import { refocusIfLost } from './focusWhenReady';
import { ancestorsOf, folderTree, moveExclusions, type FolderTreeNode } from './model';
import type { BookmarksMirror, Roots } from './types';

/** Where the picker opens, from the top left of the view. */
export interface PickerRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FolderPickerRequest {
  /** Changes for every opening, so the picker starts fresh. */
  id: number;
  guids: readonly string[];
  rect: PickerRect;
  /** Where the focus goes when the closing picker leaves it on the body (`focusReturnTarget`). */
  returnFocus?: () => HTMLElement | null;
}

export interface FolderPickerProps {
  request: FolderPickerRequest | null;
  mirror: BookmarksMirror;
  roots: Roots;
  onMove: (guids: readonly string[], parentGuid: string) => void;
  /** Makes a folder and hands back the request id its GUID will come back under. */
  onCreateFolder: (parentGuid: string, title: string) => string;
  onClose: () => void;
}

// A type alias, not an interface, so it fits the item type's index signature.
type TreeItem = {
  id: string;
  textValue: string;
  label: ReactNode;
  children?: TreeItem[];
};

function toItems(nodes: readonly FolderTreeNode[], roots: Roots): TreeItem[] {
  return nodes.map((node) => ({
    id: node.guid,
    textValue: node.title,
    label: (
      <span className="bento-bookmarks__picker-label">
        <BentoIcon icon={folderIcon(roots, node.guid)} size="sm" />
        <span className="bento-bookmarks__picker-title">{node.title}</span>
      </span>
    ),
    ...(node.children.length > 0 ? { children: toItems(node.children, roots) } : {}),
  }));
}

function PickerBody({
  request,
  mirror,
  roots,
  onMove,
  onCreateFolder,
  onClose,
}: FolderPickerProps & { request: FolderPickerRequest }) {
  const { guids } = request;
  const parents = new Set(guids.map((guid) => mirror.nodes.get(guid)?.parentGuid ?? null));
  const here = parents.size === 1 ? [...parents][0]! : null;
  const [chosen, setChosen] = useState<string | null>(here);
  const [expanded, setExpanded] = useState<string[]>(() => [
    roots.toolbar,
    ...(here ? ancestorsOf(mirror, here) : []),
  ]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('New folder');
  const [pending, setPending] = useState<string | null>(null);

  const tree = useMemo(
    () =>
      folderTree(
        mirror,
        roots,
        mirror.snapshot?.showMobileRoot ?? false,
        moveExclusions(mirror, guids),
      ),
    [mirror, roots, guids],
  );
  const items = useMemo(() => toItems(tree, roots), [tree, roots]);

  // A folder made here is chosen once Places has answered and it shows in the tree. A refused or
  // failed one answers with nothing made, and New folder is offered again.
  useEffect(() => {
    if (pending === null) return;
    const answer = createdGuids(mirror, pending);
    if (answer === null) return;
    setPending(null);
    const [made] = answer;
    if (!made) return;
    setChosen(made);
    setExpanded((open) => [...new Set([...open, ...ancestorsOf(mirror, made)])]);
  }, [mirror, pending]);

  useEffect(() => {
    const { returnFocus } = request;
    return () => {
      const back = returnFocus?.();
      if (back) refocusIfLost(back);
    };
  }, [request]);

  const create = () => {
    const title = name.trim();
    if (!chosen || !title) return;
    setPending(onCreateFolder(chosen, title));
    setNaming(false);
    setName('New folder');
  };

  const onNameKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      create();
    } else if (event.key === 'Escape') {
      // The name goes, the picker stays.
      event.preventDefault();
      event.stopPropagation();
      setNaming(false);
    }
  };

  const unchanged = chosen === null || guids.every((guid) => mirror.nodes.get(guid)?.parentGuid === chosen);

  return (
    <div className="bento-bookmarks__picker">
      <Text variant="label" size="sm">
        {guids.length > 1 ? `Move ${guids.length} items to` : 'Move to'}
      </Text>
      <Tree
        aria-label="Folders"
        className="bento-bookmarks__picker-tree"
        items={items}
        selectionMode="single"
        selectedIds={chosen ? [chosen] : []}
        expandedIds={expanded}
        onSelectionChange={(ids) => {
          if (ids !== 'all' && ids[0]) setChosen(ids[0]);
        }}
        onExpandedChange={(ids) => {
          if (ids !== 'all') setExpanded(ids);
        }}
      />
      {naming ? (
        <TextField
          size="sm"
          label="Folder name"
          value={name}
          autoFocus
          maxLength={BOOKMARK_LIMITS.title}
          onChange={setName}
          inputProps={{ onKeyDown: onNameKeyDown }}
        />
      ) : null}
      <Row gap="s" className="bento-bookmarks__picker-actions">
        {naming ? (
          <Button variant="ghost" size="sm" disabled={!chosen || !name.trim()} onActivate={create}>
            Create
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            disabled={!chosen || pending !== null}
            onActivate={() => setNaming(true)}
          >
            New folder
          </Button>
        )}
        <span className="bento-bookmarks__picker-spacer" />
        <Button variant="ghost" size="sm" onActivate={onClose}>
          Cancel
        </Button>
        <Button
          variant="neutral"
          size="sm"
          disabled={unchanged}
          onActivate={() => {
            if (!chosen) return;
            onMove(guids, chosen);
            onClose();
          }}
        >
          Move
        </Button>
      </Row>
    </div>
  );
}

export function FolderPicker(props: FolderPickerProps) {
  const { request, onClose } = props;
  if (!request) return null;
  const { rect } = request;
  return (
    <Popover
      key={request.id}
      aria-label="Move to"
      className="bento-bookmarks__picker-popover"
      open
      placement="bottom-start"
      offset={4}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      trigger={
        <Button
          className="bento-bookmarks__picker-anchor"
          aria-hidden
          tabIndex={-1}
          style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }}
        />
      }
    >
      <PickerBody {...props} request={request} />
    </Popover>
  );
}
