// The state behind the save popover's fields: Name, Folder and Tags. Each shows what the user
// just did until the mirror catches up with it (tools answers a moment after an action), so a
// field never jumps back to the old value in between. The popover's own state, not the form's,
// because Done, an outside click and a close from chrome must all commit what is half typed.

import { useCallback, useEffect, useRef, useState } from 'react';
import type { BookmarksSnapshot, PlacesNode } from '@shared/protocol';

import { createNameCommitter } from './nameCommit';
import { SAVE_ACK_MS } from './saveFlow';
import { addTags, removeLastTag, removeTag, sameTags } from './tagTokens';
import type { SendBookmarks } from './types';

/** Holds `pending` (what the user chose) until the mirror shows it; null once it does, or after
 * the time tools gets to answer, so a refused change does not stay on screen. */
function usePending<T>(pending: T | null, setPending: (value: T | null) => void, landed: boolean) {
  useEffect(() => {
    if (pending === null) return;
    if (landed) {
      setPending(null);
      return;
    }
    const timer = setTimeout(() => setPending(null), SAVE_ACK_MS);
    return () => clearTimeout(timer);
  }, [pending, landed, setPending]);
}

export interface EditFields {
  name: {
    value: string;
    onChange: (value: string) => void;
    commit: () => void;
  };
  folder: {
    /** The folder the bookmark is in, or is on its way to. */
    guid: string;
    move: (parentGuid: string) => void;
  };
  tags: {
    list: readonly string[];
    typed: string;
    onTyped: (text: string) => void;
    /** Adds the tags in `text` (a typed run, or a suggestion) and clears the input. */
    add: (text: string) => void;
    remove: (tag: string) => void;
    removeLast: () => void;
  };
  /** Commits everything half done: the name, and text typed in the tag input. */
  commitAll: () => void;
  /** Esc: drops the name being typed and the text in the tag input. */
  revert: () => void;
}

export function useEditFields(
  node: PlacesNode | undefined,
  snapshot: BookmarksSnapshot | null,
  send: SendBookmarks,
): EditFields {
  const guid = node?.guid;
  const title = node?.title ?? '';
  const url = node?.url;

  // --- Name: commit on Enter or blur; Esc reverts an uncommitted name.
  // The text being typed; null shows the saved title.
  const [draft, setDraft] = useState<string | null>(null);
  const [names] = useState(createNameCommitter);
  useEffect(() => {
    if (draft !== null && draft.trim() === title) setDraft(null);
  }, [draft, title]);
  // A name that reached the mirror is no longer on its way, so it can be committed again later.
  useEffect(() => names.acknowledge(title), [names, title]);

  const commitName = useCallback(() => {
    if (guid === undefined) return;
    const commit = names.commit(draft, title);
    if (commit.kind === 'restore') setDraft(null);
    else if (commit.kind === 'send') send({ type: 'bookmarks/update', guid, title: commit.title });
  }, [names, draft, guid, title, send]);

  // --- Folder: a choice is a move, and the folder it names becomes the default for new saves.
  const [chosenFolder, setChosenFolder] = useState<string | null>(null);
  usePending(chosenFolder, setChosenFolder, node?.parentGuid === chosenFolder);
  const folderGuid = chosenFolder ?? node?.parentGuid ?? snapshot?.defaultFolderGuid ?? '';
  const moveTo = useCallback(
    (parentGuid: string) => {
      if (guid === undefined || parentGuid === node?.parentGuid) return;
      setChosenFolder(parentGuid);
      send({ type: 'bookmarks/move', guids: [guid], parentGuid, index: null });
      // Firefox's own star panel remembers the last folder; so does this one. Mobile Bookmarks is
      // not a place new saves can default to.
      if (parentGuid !== snapshot?.roots.mobile) {
        send({ type: 'bookmarks/setDefaultFolder', guid: parentGuid });
      }
    },
    [guid, node?.parentGuid, snapshot?.roots.mobile, send],
  );

  // --- Tags: tokens plus an input; they belong to the URL, so every bookmark of it changes.
  const [pendingTags, setPendingTags] = useState<readonly string[] | null>(null);
  const savedTags = node?.tags ?? [];
  usePending(pendingTags, setPendingTags, pendingTags !== null && sameTags(pendingTags, savedTags));
  const shown = pendingTags ?? savedTags;
  const [typed, setTyped] = useState('');
  // The latest of both for handlers that run before a render (blur, then a close from outside).
  const live = useRef({ shown, typed });
  useEffect(() => {
    live.current = { shown, typed };
  });

  const applyTags = useCallback(
    (next: readonly string[]) => {
      if (url === undefined) return;
      live.current.shown = next;
      setPendingTags(next);
      send({ type: 'bookmarks/setTags', url, tags: [...next] });
    },
    [url, send],
  );
  const onTyped = useCallback((text: string) => {
    live.current.typed = text;
    setTyped(text);
  }, []);
  const add = useCallback(
    (text: string) => {
      onTyped('');
      const next = addTags(live.current.shown, text);
      if (next !== live.current.shown) applyTags(next);
    },
    [applyTags, onTyped],
  );
  const remove = useCallback(
    (tag: string) => {
      const next = removeTag(live.current.shown, tag);
      if (next !== live.current.shown) applyTags(next);
    },
    [applyTags],
  );
  const removeLast = useCallback(() => {
    const next = removeLastTag(live.current.shown);
    if (next !== live.current.shown) applyTags(next);
  }, [applyTags]);

  const commitAll = useCallback(() => {
    commitName();
    if (live.current.typed.trim()) add(live.current.typed);
  }, [commitName, add]);

  const revert = useCallback(() => {
    names.revert();
    setDraft(null);
    onTyped('');
  }, [names, onTyped]);

  return {
    name: {
      value: draft ?? title,
      onChange: (value) => {
        names.edited();
        setDraft(value);
      },
      commit: commitName,
    },
    folder: { guid: folderGuid, move: moveTo },
    tags: { list: shown, typed, onTyped, add, remove, removeLast },
    commitAll,
    revert,
  };
}
