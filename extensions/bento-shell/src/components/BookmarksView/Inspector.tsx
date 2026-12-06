// The right column: the details of what is selected. One bookmark: name, address, tags, keyword,
// folder and dates. One folder: name, counts and its actions. Several nodes: what they have in
// common and the actions for all of them. Nothing selected: the shown folder or tag. A "create"
// request replaces all of it with the new-bookmark form. Presentational: every change is a call
// to a handler, and the fields show what the mirror holds, so a refused change leaves the text as
// it was. Below the narrow breakpoint the stylesheet turns it into an overlay the Info toggle
// opens.

import type { ReactNode, RefObject } from 'react';
import { Button, Text } from '@muxui/react';
import Folder from 'lucide-react/dist/esm/icons/folder';
import Tag from 'lucide-react/dist/esm/icons/tag';
import { BOOKMARK_LIMITS, type PlacesNode } from '@shared/protocol';

import { bookmarksForUrl, pathOf } from '../../state/bookmarks';
import { BentoIcon, Column, Row } from '../primitives';
import { CreateBookmark } from './CreateBookmark';
import { EntryMenu } from './EntryMenu';
import { Favicon } from './Favicon';
import { folderIcon } from './folderIcon';
import { CommitField, TagsField } from './Fields';
import type { MenuEntry, MenuHandlers } from './menuEntries';
import {
  bookmarksWithTag,
  displayTitle,
  folderChoices,
  folderStats,
  formatDate,
  hostOf,
  isPlaceQuery,
  isRootGuid,
  moveExclusions,
  parseBookmarkUrl,
  pathLabel,
  plural,
  resolveFavicon,
} from './model';
import type { BookmarksMirror, Location, Roots } from './types';

export interface InspectorHandlers extends Pick<
  MenuHandlers,
  'open' | 'openAll' | 'copyUrl' | 'moveTo' | 'remove' | 'sortFolder' | 'removeTag'
> {
  update: (guid: string, fields: { title?: string; url?: string }) => void;
  setTags: (url: string, tags: readonly string[]) => void;
  setKeyword: (url: string, keyword: string | null) => void;
  /** Adds one tag to every given bookmark. */
  addTag: (nodes: readonly PlacesNode[], tag: string) => void;
  createBookmark: (draft: {
    parentGuid: string;
    title: string;
    url: string;
    tags: readonly string[];
  }) => void;
  cancelCreate: () => void;
}

export interface InspectorProps {
  mirror: BookmarksMirror;
  roots: Roots;
  location: Location;
  /** The selected nodes, in shown order. */
  nodes: readonly PlacesNode[];
  /** The folder a new bookmark is being made in, while the form is open. */
  creatingIn: string | null;
  tabIcons: ReadonlyMap<string, string>;
  inspectorRef: RefObject<HTMLElement | null>;
  open: boolean;
  handlers: InspectorHandlers;
}

/** "Move to" for these nodes as a menu of every folder they may go into. */
function moveEntries(
  nodes: readonly PlacesNode[],
  { mirror, roots, handlers }: Pick<InspectorProps, 'mirror' | 'roots' | 'handlers'>,
): MenuEntry[] {
  const guids = nodes.map((node) => node.guid);
  return folderChoices(
    mirror,
    roots,
    mirror.snapshot?.showMobileRoot ?? false,
    moveExclusions(mirror, guids),
  ).map(
    (choice): MenuEntry => ({
      type: 'action',
      id: `move:${choice.guid}`,
      label: choice.title,
      depth: choice.depth,
      ...(nodes.every((node) => node.parentGuid === choice.guid)
        ? { disabled: true }
        : { onAction: () => handlers.moveTo(guids, choice.guid) }),
    }),
  );
}

function Dates({ node }: { node: PlacesNode }) {
  return (
    <dl className="bento-bookmarks__meta">
      <dt>Added</dt>
      <dd>{formatDate(node.dateAdded, true)}</dd>
      <dt>Modified</dt>
      <dd>{formatDate(node.lastModified, true)}</dd>
    </dl>
  );
}

function Head({
  icon,
  title,
  detail,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
}) {
  return (
    <div className="bento-bookmarks__inspector-head">
      {icon}
      <div className="bento-bookmarks__inspector-title">
        <Text variant="label" size="md" truncate>
          {title}
        </Text>
        <Text variant="body" size="sm" color="muted" truncate>
          {detail}
        </Text>
      </div>
    </div>
  );
}

function FolderField({
  path,
  entries,
  disabled,
}: {
  path: string;
  entries: readonly MenuEntry[];
  disabled?: boolean;
}) {
  return (
    <div className="bento-bookmarks__folder-field">
      <Text variant="body" size="xs" color="muted">
        Folder
      </Text>
      <div className="bento-bookmarks__folder-box">
        <BentoIcon icon={Folder} size="sm" />
        <Text variant="body" size="sm" truncate className="bento-bookmarks__folder-path">
          {path}
        </Text>
        <EntryMenu
          label="Move to"
          entries={entries}
          disabled={disabled}
          placement="bottom-end"
          className="bento-bookmarks__menu-button bento-bookmarks__menu-button--small"
        >
          Move{'…'}
        </EntryMenu>
      </div>
    </div>
  );
}

function BookmarkDetails({
  node,
  ...rest
}: { node: PlacesNode } & Pick<InspectorProps, 'mirror' | 'roots' | 'tabIcons' | 'handlers'>) {
  const { mirror, handlers } = rest;
  const url = node.url ?? '';
  const readOnly = isPlaceQuery(node);
  const shared = bookmarksForUrl(mirror, url).length > 1;
  const path = pathOf(mirror, node.guid).slice(0, -1);
  return (
    <>
      <Head
        icon={<Favicon src={resolveFavicon(mirror.favicons, rest.tabIcons, url)} large />}
        title={displayTitle(node)}
        detail={hostOf(url)}
      />
      <CommitField
        label="Name"
        value={node.title}
        disabled={readOnly}
        maxLength={BOOKMARK_LIMITS.title}
        onCommit={(title) => {
          if (title.trim() !== node.title) handlers.update(node.guid, { title: title.trim() });
          return true;
        }}
      />
      <CommitField
        label="Address"
        value={url}
        disabled={readOnly}
        maxLength={BOOKMARK_LIMITS.url}
        errorMessage="Not an address Bento can save"
        onCommit={(text) => {
          const next = parseBookmarkUrl(text);
          if (next === null) return false;
          if (next !== url) handlers.update(node.guid, { url: next });
          return true;
        }}
      />
      {readOnly ? null : (
        <>
          <TagsField
            tags={node.tags ?? []}
            known={mirror.tags}
            onChange={(tags) => handlers.setTags(url, tags)}
          />
          {shared ? (
            <Text variant="body" size="xs" color="muted">
              Tags apply to every bookmark of this URL
            </Text>
          ) : null}
          <CommitField
            label="Keyword"
            value={node.keyword ?? ''}
            maxLength={BOOKMARK_LIMITS.keyword}
            onCommit={(text) => {
              handlers.setKeyword(url, text.trim().toLowerCase() || null);
              return true;
            }}
          />
        </>
      )}
      <FolderField path={pathLabel(path)} entries={moveEntries([node], rest)} />
      <Dates node={node} />
      <Row gap="s" wrap className="bento-bookmarks__inspector-actions">
        {readOnly ? null : (
          <>
            <Button variant="neutral" size="sm" onActivate={() => handlers.open([node.guid], 'panel')}>
              Open in panel
            </Button>
            <Button variant="neutral" size="sm" onActivate={() => handlers.open([node.guid], 'tab')}>
              Open in tab
            </Button>
            <Button variant="ghost" size="sm" onActivate={() => handlers.copyUrl(url)}>
              Copy URL
            </Button>
          </>
        )}
        <Button variant="danger-ghost" size="sm" onActivate={() => handlers.remove([node.guid])}>
          Delete
        </Button>
      </Row>
    </>
  );
}

function FolderDetails({
  node,
  ...rest
}: { node: PlacesNode } & Pick<InspectorProps, 'mirror' | 'roots' | 'handlers'>) {
  const { mirror, roots, handlers } = rest;
  const root = isRootGuid(roots, node.guid);
  const stats = folderStats(mirror, node.guid);
  const path = pathOf(mirror, node.guid).slice(0, -1);
  return (
    <>
      <Head
        icon={
          <span className="bento-bookmarks__favicon bento-bookmarks__favicon--fallback" data-size="lg">
            <BentoIcon icon={folderIcon(roots, node.guid)} size="md" />
          </span>
        }
        title={displayTitle(node)}
        detail={`${plural(stats.bookmarks, 'bookmark')}, ${plural(stats.folders, 'folder')}`}
      />
      {/* A root keeps Firefox's name: no field to rename it. */}
      {root ? null : (
        <>
          <CommitField
            label="Name"
            value={node.title}
            maxLength={BOOKMARK_LIMITS.title}
            onCommit={(title) => {
              if (title.trim() === '') return false;
              if (title.trim() !== node.title) handlers.update(node.guid, { title: title.trim() });
              return true;
            }}
          />
          <FolderField path={pathLabel(path)} entries={moveEntries([node], rest)} />
          <Dates node={node} />
        </>
      )}
      <Row gap="s" wrap className="bento-bookmarks__inspector-actions">
        <Button variant="neutral" size="sm" onActivate={() => handlers.sortFolder(node.guid)}>
          Sort by name
        </Button>
        <Button variant="neutral" size="sm" onActivate={() => handlers.openAll(node.guid)}>
          Open all in panels
        </Button>
        {root ? null : (
          <Button variant="danger-ghost" size="sm" onActivate={() => handlers.remove([node.guid])}>
            Delete
          </Button>
        )}
      </Row>
    </>
  );
}

function SelectionDetails({
  nodes,
  ...rest
}: { nodes: readonly PlacesNode[] } & Pick<InspectorProps, 'mirror' | 'roots' | 'handlers'>) {
  const { handlers } = rest;
  const bookmarks = nodes.filter((node) => node.type === 'bookmark' && !isPlaceQuery(node));
  const folders = nodes.filter((node) => node.type === 'folder').length;
  const guids = nodes.map((node) => node.guid);
  return (
    <>
      <Head
        icon={null}
        title={`${nodes.length} selected`}
        detail={`${plural(bookmarks.length, 'bookmark')}, ${plural(folders, 'folder')}`}
      />
      <div className="bento-bookmarks__folder-field">
        <EntryMenu
          label="Move to"
          entries={moveEntries(nodes, rest)}
          className="bento-bookmarks__menu-button"
        >
          Move{'…'}
        </EntryMenu>
      </div>
      {bookmarks.length > 0 ? (
        <TagsField
          tags={[]}
          known={rest.mirror.tags}
          label="Add tag to all"
          onChange={(tags) => {
            const tag = tags[0];
            if (tag) handlers.addTag(bookmarks, tag);
          }}
        />
      ) : null}
      <Row gap="s" wrap className="bento-bookmarks__inspector-actions">
        {bookmarks.length > 0 ? (
          <Button
            variant="neutral"
            size="sm"
            onActivate={() =>
              handlers.open(
                bookmarks.map((node) => node.guid),
                'panel',
              )
            }
          >
            Open all in panels
          </Button>
        ) : null}
        <Button variant="danger-ghost" size="sm" onActivate={() => handlers.remove(guids)}>
          Delete
        </Button>
      </Row>
    </>
  );
}

function TagDetails({
  name,
  mirror,
  handlers,
}: { name: string } & Pick<InspectorProps, 'mirror' | 'handlers'>) {
  const bookmarks = bookmarksWithTag(mirror, name);
  return (
    <>
      <Head
        icon={
          <span className="bento-bookmarks__favicon bento-bookmarks__favicon--fallback" data-size="lg">
            <BentoIcon icon={Tag} size="md" />
          </span>
        }
        title={`Tag: ${name}`}
        detail={plural(bookmarks.length, 'bookmark')}
      />
      <Row gap="s" wrap className="bento-bookmarks__inspector-actions">
        <Button
          variant="neutral"
          size="sm"
          disabled={bookmarks.length === 0}
          onActivate={() =>
            handlers.open(
              bookmarks.map((node) => node.guid),
              'panel',
            )
          }
        >
          Open all in panels
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={bookmarks.length === 0}
          onActivate={() =>
            handlers.removeTag(
              bookmarks.map((node) => node.guid),
              name,
            )
          }
        >
          Remove tag from all
        </Button>
      </Row>
    </>
  );
}

export function Inspector({
  mirror,
  roots,
  location,
  nodes,
  creatingIn,
  tabIcons,
  inspectorRef,
  open,
  handlers,
}: InspectorProps) {
  const shared = { mirror, roots, handlers };
  let body: ReactNode;
  if (creatingIn !== null) {
    body = (
      <CreateBookmark
        key={creatingIn}
        mirror={mirror}
        parentGuid={creatingIn}
        onCreate={handlers.createBookmark}
        onCancel={handlers.cancelCreate}
      />
    );
  } else if (nodes.length > 1) {
    body = <SelectionDetails nodes={nodes} {...shared} />;
  } else if (nodes.length === 1) {
    const node = nodes[0]!;
    body =
      node.type === 'bookmark' ? (
        <BookmarkDetails key={node.guid} node={node} tabIcons={tabIcons} {...shared} />
      ) : node.type === 'folder' ? (
        <FolderDetails key={node.guid} node={node} {...shared} />
      ) : (
        <>
          <Head icon={null} title="Separator" detail="" />
          <Row gap="s" className="bento-bookmarks__inspector-actions">
            <Button variant="danger-ghost" size="sm" onActivate={() => handlers.remove([node.guid])}>
              Delete
            </Button>
          </Row>
        </>
      );
  } else if (location.kind === 'tag') {
    body = <TagDetails name={location.name} mirror={mirror} handlers={handlers} />;
  } else {
    const folder = mirror.nodes.get(location.guid);
    body = folder ? <FolderDetails key={folder.guid} node={folder} {...shared} /> : null;
  }

  return (
    <aside
      ref={inspectorRef}
      className="bento-bookmarks__inspector"
      aria-label="Details"
      data-open={open ? 'true' : undefined}
    >
      <Column gap="m">{body}</Column>
    </aside>
  );
}
