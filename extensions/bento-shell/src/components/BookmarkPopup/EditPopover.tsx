// The save popover: what the star and Cmd+D open on the page being saved.
//
// Opening it saves the page (the popover is the confirmation, not a question). A page that is
// already bookmarked is edited in place: the bookmark in the default folder, else the first by tree
// order. Otherwise one `bookmarks/create` puts it in the default folder. Then Name, Folder and Tags
// edit that bookmark in place, each as a Places action.
//
// The form renders once the bookmark is in the mirror, so it never shows controls for a save that
// did not happen; until then the popover says it is saving, and if the bookmark does not arrive, or
// is removed elsewhere, the popover closes. The save itself (and not saving twice when the popover
// is opened again before it lands) is in saveFlow.ts, the field state in useEditFields.ts.
//
// Every way out keeps the save: Esc and an outside click close it, and what is half typed is
// committed, except that Esc drops an uncommitted name.

import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Popover, SelectNative, Text, TextField } from '@muxui/react';
import { BOOKMARK_LIMITS, type BookmarksSnapshot, type PlacesNode } from '@shared/protocol';
import BookmarkIcon from 'lucide-react/dist/esm/icons/bookmark';

import type { BookmarkPopupRequest } from '../../bridge/bookmarkPopup';
import { bookmarksForUrl, type BookmarksData } from '../../state/bookmarks';
import { BentoIcon, Column, Row } from '../primitives';
import { UNTITLED_FOLDER, folderLabel, folderOptions } from './folderOptions';
import { PopoverAnchor, useEscape, useHostHidden } from './parts';
import { createSaveFlow, saveFolderGuid, type SaveFlow } from './saveFlow';
import { TagsField } from './TagsField';
import { tagSuggestions } from './tagTokens';
import type { SendBookmarks } from './types';
import { useBookmarksData } from './useBookmarksData';
import { useEditFields, type EditFields } from './useEditFields';

type EditRequest = Extract<BookmarkPopupRequest, { kind: 'edit' }>;

/** Gap below the anchor (the sidebar star): the 4px sidebar menus keep from their trigger, below
 * the address row (the star sits 4px inside the row's bottom edge), plus the 1px Mux's Popover
 * takes back from a bottom placement. */
const POPOVER_OFFSET = 4 + 4 + 1;

export interface EditPopoverProps {
  request: EditRequest;
  snapshot: BookmarksSnapshot | null;
  send: SendBookmarks;
  /** Closes the popup; safe to call more than once. */
  close: () => void;
  /** Shows the Bookmarks view. */
  onOpenBookmarks: () => void;
}

/**
 * The GUID of the bookmark this popover edits, saving the page first when it is not bookmarked
 * yet (see `createSaveFlow` for the one save per popover and its wait). Null until the first
 * ready snapshot; the bookmark itself may still be on its way to the mirror.
 */
function useEditedGuid(
  request: EditRequest,
  snapshot: BookmarksSnapshot | null,
  data: BookmarksData,
  send: SendBookmarks,
  close: () => void,
): { guid: string | null; failed: boolean } {
  const { url, title } = request;
  const [guid, setGuid] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const flow = useRef<SaveFlow | null>(null);

  useEffect(() => {
    const created = createSaveFlow({
      request: { url, title },
      send,
      close,
      onGuid: setGuid,
      onFailed: () => setFailed(true),
    });
    flow.current = created;
    return () => {
      created.dispose();
      flow.current = null;
    };
  }, [url, title, send, close]);

  // After the flow exists: it saves on the first ready snapshot and watches every later one.
  useEffect(() => {
    flow.current?.update(snapshot, data);
  }, [snapshot, data, url, title, send, close]);

  return { guid, failed };
}

export function EditPopover({ request, snapshot, send, close, onOpenBookmarks }: EditPopoverProps) {
  const data = useBookmarksData();
  const { guid, failed: saveFailed } = useEditedGuid(request, snapshot, data, send, close);
  const found = guid === null ? undefined : data.nodes.get(guid);
  const node = found?.type === 'bookmark' ? found : undefined;
  const fields = useEditFields(node, snapshot, send);
  // Set by Remove: nothing left to commit, and the close that follows must not send more.
  const removed = useRef(false);

  const dismiss = () => {
    if (!removed.current) fields.commitAll();
    close();
  };
  // Esc drops an unsaved name, then closes; every other way out keeps it. Mux closes the popover
  // on Esc too, and only after this has run: the capture handler on the form runs first for an
  // Esc inside the popover, and `useEscape` covers an Esc while the focus is elsewhere.
  const revertAndClose = () => {
    fields.revert();
    close();
  };
  useEscape(revertAndClose);
  // Chrome closed the popover itself (a resize, a tab change): the same as a click outside.
  useHostHidden(dismiss);

  if (snapshot === null) return null;
  const failed = snapshot.status === 'loadFailed';

  return (
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
      aria-label={failed ? "Bookmarks couldn't load" : 'Edit bookmark'}
      placement="bottom-end"
      offset={POPOVER_OFFSET}
      className="bento-bookmark-popup__edit"
      trigger={<PopoverAnchor anchor={request.anchor} />}
    >
      <Column
        gap="xs"
        onKeyDownCapture={(event) => {
          if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.stopPropagation();
          revertAndClose();
        }}
      >
        {failed ? (
          <LoadFailed send={send} close={close} />
        ) : saveFailed ? (
          <SaveFailed close={close} />
        ) : node ? (
          <EditForm
            key={node.guid}
            node={node}
            snapshot={snapshot}
            data={data}
            fields={fields}
            dismiss={dismiss}
            onRemove={() => {
              removed.current = true;
              send({ type: 'bookmarks/remove', guids: [node.guid] });
              close();
            }}
            onOpenBookmarks={() => {
              onOpenBookmarks();
              dismiss();
            }}
          />
        ) : (
          <Saving data={data} snapshot={snapshot} />
        )}
      </Column>
    </Popover>
  );
}

function LoadFailed({ send, close }: Pick<EditPopoverProps, 'send' | 'close'>) {
  return (
    <>
      <Text variant="body" size="xs" role="alert">
        Bookmarks couldn&apos;t load, so this page was not saved.
      </Text>
      <Row gap="xs" justify="between">
        <Button
          variant="neutral"
          size="sm"
          onActivate={() => send({ type: 'bookmarks/requestSnapshot' })}
        >
          Retry
        </Button>
        <Button variant="primary" size="sm" onActivate={close}>
          Done
        </Button>
      </Row>
    </>
  );
}

function SaveFailed({ close }: Pick<EditPopoverProps, 'close'>) {
  return (
    <>
      <Text variant="body" size="xs" role="alert">
        This page couldn&apos;t be saved.
      </Text>
      <Row gap="xs" justify="end">
        <Button variant="primary" size="sm" onActivate={close}>
          Done
        </Button>
      </Row>
    </>
  );
}

/** The create is sent and the mirror has not shown it yet. */
function Saving({ data, snapshot }: { data: BookmarksData; snapshot: BookmarksSnapshot }) {
  const folder = data.nodes.get(saveFolderGuid(data, snapshot));
  return (
    <Text variant="label" size="xs" role="status" className="bento-bookmark-popup__header">
      Saving to {folder?.title || UNTITLED_FOLDER}
    </Text>
  );
}

interface EditFormProps {
  node: PlacesNode;
  snapshot: BookmarksSnapshot;
  data: BookmarksData;
  fields: EditFields;
  dismiss: () => void;
  onRemove: () => void;
  onOpenBookmarks: () => void;
}

function EditForm({
  node,
  snapshot,
  data,
  fields,
  dismiss,
  onRemove,
  onOpenBookmarks,
}: EditFormProps) {
  const { roots, showMobileRoot } = snapshot;
  const folders = useMemo(
    () => folderOptions(data, { roots, showMobileRoot }),
    [data, roots, showMobileRoot],
  );
  const folderTitle = data.nodes.get(fields.folder.guid)?.title || UNTITLED_FOLDER;
  const sharedUrl = bookmarksForUrl(data, node.url).length > 1;
  const suggestions = tagSuggestions(snapshot.tags, fields.tags.list, fields.tags.typed);

  return (
    <>
      <div className="bento-bookmark-popup__header">
        <div className="bento-bookmark-popup__saved">
          <BentoIcon icon={BookmarkIcon} size="sm" />
          <Text variant="label" size="xs" truncate>
            Saved to {folderTitle}
          </Text>
        </div>
        <Button variant="ghost" size="sm" onActivate={onOpenBookmarks}>
          Open in Bookmarks
        </Button>
      </div>
      <TextField
        label="Name"
        size="sm"
        value={fields.name.value}
        onChange={fields.name.onChange}
        maxLength={BOOKMARK_LIMITS.title}
        autoFocus
        inputProps={{
          onFocus: (event) => event.currentTarget.select(),
          onBlur: fields.name.commit,
          onKeyDown: (event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            fields.name.commit();
          },
        }}
      />
      <SelectNative
        label="Folder"
        size="sm"
        value={fields.folder.guid}
        onChange={(event) => fields.folder.move(event.currentTarget.value)}
      >
        {folders.map((option) => (
          <option key={option.guid} value={option.guid}>
            {folderLabel(option)}
          </option>
        ))}
      </SelectNative>
      <TagsField
        tags={fields.tags.list}
        typed={fields.tags.typed}
        suggestions={suggestions}
        onTyped={fields.tags.onTyped}
        onAdd={fields.tags.add}
        onRemove={fields.tags.remove}
        onRemoveLast={fields.tags.removeLast}
      />
      {sharedUrl ? (
        <Text variant="body" size="xs" color="muted">
          Tags apply to every bookmark of this URL
        </Text>
      ) : null}
      <Row gap="xs" justify="between">
        <Button variant="danger-ghost" size="sm" onActivate={onRemove}>
          Remove
        </Button>
        <Button variant="primary" size="sm" onActivate={dismiss}>
          Done
        </Button>
      </Row>
    </>
  );
}
