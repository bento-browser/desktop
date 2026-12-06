// The toolbar's menus: one folder's contents, and the items that did not fit in the row. Each is a
// Mux Menu anchored to the rect of the toolbar button that opened it, in the popup overlay (see
// bridge/bookmarkPopup.ts). A bookmark opens the way a click does in the Bookmarks view, as a new
// panel in the current workspace; a subfolder is a submenu.

import { useEffect, type ReactNode } from 'react';
import { Menu } from '@muxui/react';
import Folder from 'lucide-react/dist/esm/icons/folder';

import type { PopupRect } from '../../bridge/bookmarkPopup';
import { BentoIcon } from '../primitives';
import { useRequestFavicons } from './favicons';
import {
  bookmarkLabel,
  isQuery,
  menuEntries,
  openableCount,
  overflowEntries,
  type MenuEntry,
} from './menuModel';
import { MenuAnchor, PageIcon, useEscape } from './parts';
import type { SendBookmarks } from './types';
import { UNTITLED_FOLDER } from './folderOptions';
import { openAllInPanels } from './openAllInPanels';
import { useBookmarksData } from './useBookmarksData';

/** What the menus do besides reading the mirror. */
export interface MenuActions {
  send: SendBookmarks;
  /** Shows the Bookmarks view (the popup hides itself as chrome opens it). */
  openBookmarks: () => void;
  /** Closes the popup; safe to call more than once. */
  close: () => void;
}

function PopupMenu({
  anchor,
  label,
  close,
  children,
}: {
  anchor: PopupRect;
  label: string;
  close: () => void;
  children: ReactNode;
}) {
  useEscape(close);
  return (
    <Menu.Root
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <MenuAnchor anchor={anchor} />
      <Menu.Popup placement="bottom-start" offset={4}>
        <Menu.List className="bento-bookmark-popup__menu" aria-label={label}>
          {children}
        </Menu.List>
      </Menu.Popup>
    </Menu.Root>
  );
}

function ItemLabel({ children }: { children: ReactNode }) {
  return <span className="bento-bookmark-popup__item">{children}</span>;
}

function FolderTitle({ title }: { title: string }) {
  return (
    <ItemLabel>
      <span className="bento-bookmark-popup__folder-icon">
        <BentoIcon icon={Folder} size="sm" />
      </span>
      <span className="bento-bookmark-popup__item-text">{title || UNTITLED_FOLDER}</span>
    </ItemLabel>
  );
}

/** The entries of one menu level. A submenu mounts this when it opens, so its icons are asked
 * for then. */
function Entries({ entries, actions }: { entries: readonly MenuEntry[]; actions: MenuActions }) {
  useRequestFavicons(
    entries.flatMap((entry) =>
      entry.kind === 'bookmark' && entry.node.url && !isQuery(entry.node) ? [entry.node.url] : [],
    ),
    actions.send,
  );
  if (entries.length === 0) {
    return (
      <Menu.Item id="empty" textValue="Empty" disabled>
        Empty
      </Menu.Item>
    );
  }
  return entries.map((entry) => {
    switch (entry.kind) {
      case 'separator':
        return <Menu.Separator key={entry.guid} />;
      case 'bookmark': {
        const label = bookmarkLabel(entry.node);
        return (
          <Menu.Item
            key={entry.node.guid}
            id={entry.node.guid}
            textValue={label}
            disabled={isQuery(entry.node)}
            onAction={() =>
              actions.send({ type: 'bookmarks/open', guid: entry.node.guid, where: 'panel' })
            }
          >
            <ItemLabel>
              <PageIcon url={entry.node.url} />
              <span className="bento-bookmark-popup__item-text">{label}</span>
            </ItemLabel>
          </Menu.Item>
        );
      }
      case 'folder':
        return (
          <Menu.Submenu key={entry.node.guid}>
            <Menu.Item
              id={entry.node.guid}
              textValue={entry.node.title || UNTITLED_FOLDER}
              className="bento-bookmark-popup__submenu-item"
            >
              <FolderTitle title={entry.node.title} />
            </Menu.Item>
            <Menu.Popup placement="end-top">
              <Menu.List
                className="bento-bookmark-popup__menu"
                aria-label={entry.node.title || UNTITLED_FOLDER}
              >
                <Entries entries={entry.entries} actions={actions} />
              </Menu.List>
            </Menu.Popup>
          </Menu.Submenu>
        );
      case 'folderLink':
        return (
          <Menu.Item
            key={entry.node.guid}
            id={entry.node.guid}
            textValue={entry.node.title || UNTITLED_FOLDER}
            onAction={actions.openBookmarks}
          >
            <FolderTitle title={entry.node.title} />
          </Menu.Item>
        );
    }
  });
}

interface MenuProps {
  anchor: PopupRect;
  actions: MenuActions;
}

/** The contents of one toolbar folder, then "Open all in panels" (asking first at Firefox's
 * warning count) and "Open in Bookmarks". */
export function FolderMenu({ anchor, actions, guid }: MenuProps & { guid: string }) {
  const data = useBookmarksData();
  const folder = data.nodes.get(guid);
  const missing = folder?.type !== 'folder';
  useEffect(() => {
    if (missing) actions.close();
  }, [missing, actions]);
  if (missing) return null;
  return (
    <PopupMenu anchor={anchor} label={folder.title || UNTITLED_FOLDER} close={actions.close}>
      <Entries entries={menuEntries(data, guid)} actions={actions} />
      <Menu.Separator />
      <Menu.Item
        id="open-all"
        textValue="Open all in panels"
        disabled={openableCount(data, guid) === 0}
        onAction={() => openAllInPanels(actions.send, guid, `“${folder.title || UNTITLED_FOLDER}”`)}
      >
        Open all in panels
      </Menu.Item>
      <Menu.Item
        id="open-in-bookmarks"
        textValue="Open in Bookmarks"
        onAction={actions.openBookmarks}
      >
        Open in Bookmarks
      </Menu.Item>
    </PopupMenu>
  );
}

/** The toolbar items that did not fit, bookmarks and subfolders as in a folder's menu. */
export function OverflowMenu({ anchor, actions, guids }: MenuProps & { guids: readonly string[] }) {
  const data = useBookmarksData();
  const entries = overflowEntries(data, guids);
  const empty = entries.length === 0;
  useEffect(() => {
    if (empty) actions.close();
  }, [empty, actions]);
  if (empty) return null;
  return (
    <PopupMenu anchor={anchor} label="More bookmarks" close={actions.close}>
      <Entries entries={entries} actions={actions} />
    </PopupMenu>
  );
}
