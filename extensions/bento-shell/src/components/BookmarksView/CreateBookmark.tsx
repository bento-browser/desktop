// The new-bookmark form in the inspector: name, address and tags, and the folder it goes in.
// Save sends one `bookmarks/create` with the tags; Esc and Cancel close the form. Enter in a field
// saves when the address is one Bento can save.

import { useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Button, Text, TextField } from '@muxui/react';
import Folder from 'lucide-react/dist/esm/icons/folder';
import { BOOKMARK_LIMITS } from '@shared/protocol';

import { pathOf } from '../../state/bookmarks';
import { BentoIcon, Row } from '../primitives';
import { TagsField } from './Fields';
import { hostOf, parseBookmarkUrl, pathLabel } from './model';
import type { BookmarksMirror } from './types';

export interface CreateBookmarkProps {
  mirror: BookmarksMirror;
  parentGuid: string;
  onCreate: (draft: {
    parentGuid: string;
    title: string;
    url: string;
    tags: readonly string[];
  }) => void;
  onCancel: () => void;
}

export function CreateBookmark({ mirror, parentGuid, onCreate, onCancel }: CreateBookmarkProps) {
  const [title, setTitle] = useState('');
  const [address, setAddress] = useState('');
  const [tags, setTags] = useState<readonly string[]>([]);
  const url = parseBookmarkUrl(address);

  const save = () => {
    if (url === null) return;
    onCreate({ parentGuid, title: title.trim() || hostOf(url), url, tags });
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement) {
      // The tag field takes its own Enter.
      if (event.target.hasAttribute('data-bm-tags-input')) return;
      event.preventDefault();
      save();
    }
  };

  return (
    <div className="bento-bookmarks__create" onKeyDown={onKeyDown}>
      <Text variant="label" size="md">
        New bookmark
      </Text>
      <div data-bm-create-name="">
        <TextField
          className="bento-bookmarks__inspector-field"
          size="sm"
          label="Name"
          value={title}
          maxLength={BOOKMARK_LIMITS.title}
          onChange={setTitle}
        />
      </div>
      <TextField
        className="bento-bookmarks__inspector-field"
        size="sm"
        label="Address"
        placeholder="example.com"
        value={address}
        maxLength={BOOKMARK_LIMITS.url}
        onChange={setAddress}
      />
      <TagsField tags={tags} known={mirror.tags} onChange={setTags} />
      <div className="bento-bookmarks__folder-field">
        <Text variant="body" size="xs" color="muted">
          Folder
        </Text>
        <div className="bento-bookmarks__folder-box">
          <BentoIcon icon={Folder} size="sm" />
          <Text variant="body" size="sm" truncate className="bento-bookmarks__folder-path">
            {pathLabel(pathOf(mirror, parentGuid))}
          </Text>
        </div>
      </div>
      <Row gap="s" wrap className="bento-bookmarks__inspector-actions">
        <Button variant="primary" size="sm" disabled={url === null} onActivate={save}>
          Save
        </Button>
        <Button variant="ghost" size="sm" onActivate={onCancel}>
          Cancel
        </Button>
      </Row>
    </div>
  );
}
