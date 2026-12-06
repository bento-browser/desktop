// The right column: the details of what is selected. One bookmark: name, address, tags, keywords,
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
import { BOOKMARK_LIMITS, isLatin1Keyword, type PlacesNode } from '@shared/protocol';

import { bookmarksForUrl, pathOf } from '../../state/bookmarks';
import { BentoIcon, Column, Row } from '../primitives';
import { CreateBookmark } from './CreateBookmark';
import { Favicon } from './Favicon';
import { folderIcon } from './folderIcon';
import { CommitField, TagsField } from './Fields';
import { tagSource, type MenuHandlers } from './menuEntries';
import {
  bookmarksWithTag,
  canOpen,
  displayTitle,
  folderStats,
  formatDate,
  hostOf,
  isPlaceQuery,
  isRootGuid,
  KEYWORD_TAKEN,
  KEYWORDS_LOST,
  keywordTaken,
  keywordsWouldBeLost,
  openBlockedReason,
  parseBookmarkUrl,
  pathLabel,
  plural,
  resolveFavicon,
} from './model';
import type { BookmarksMirror, Location, Roots } from './types';

export interface InspectorHandlers extends Pick<
  MenuHandlers,
  | 'open'
  | 'openAll'
  | 'copyUrl'
  | 'chooseFolder'
  | 'remove'
  | 'sortFolder'
  | 'removeTag'
  | 'renameTag'
> {
  update: (guid: string, fields: { title?: string; url?: string }) => void;
  setTags: (url: string, tags: readonly string[]) => void;
  /** Replaces `previous` (the shown keyword when absent) with `keyword`; null removes it. */
  setKeyword: (url: string, keyword: string | null, previous?: string) => void;
  /** Adds one tag to every given bookmark, as one step. */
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

/** The folder a node is in, and Move… to open the folder picker beside it. */
function FolderField({
  path,
  onMove,
}: {
  path: string;
  onMove: (anchor: Element) => void;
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
        <MoveButton small onMove={onMove} />
      </div>
    </div>
  );
}

/** Move…: opens the folder picker against itself. */
function MoveButton({ onMove, small }: { onMove: (anchor: Element) => void; small?: boolean }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-haspopup="dialog"
      className={small ? 'bento-bookmarks__move-small' : undefined}
      onActivate={(event) => onMove(event.target)}
    >
      Move{'…'}
    </Button>
  );
}

/** A bookmark's other keywords (one per POST data), after the one the field edits. */
function OtherKeywords({ node }: { node: PlacesNode }) {
  const others = (node.keywords ?? []).slice(1).map((entry) => entry.keyword);
  if (others.length === 0) return null;
  return (
    <Text variant="body" size="xs" color="muted">
      {`Also: ${others.join(', ')}`}
    </Text>
  );
}

function BookmarkDetails({
  node,
  ...rest
}: { node: PlacesNode } & Pick<InspectorProps, 'mirror' | 'roots' | 'tabIcons' | 'handlers'>) {
  const { mirror, handlers } = rest;
  const url = node.url ?? '';
  const readOnly = isPlaceQuery(node);
  const opens = canOpen(node);
  const blocked = openBlockedReason(node);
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
        errorMessage="Not an address"
        onCommit={(text) => {
          const next = parseBookmarkUrl(text);
          if (next === null) return false;
          if (next === url) return true;
          if (keywordsWouldBeLost(mirror, url, next)) return KEYWORDS_LOST;
          handlers.update(node.guid, { url: next });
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
            label={(node.keywords?.length ?? 0) > 1 ? 'Keywords' : 'Keyword'}
            value={node.keyword ?? ''}
            maxLength={BOOKMARK_LIMITS.keyword}
            onCommit={(text) => {
              const keyword = text.trim().toLowerCase();
              if (!isLatin1Keyword(keyword)) return 'A keyword can use only Latin-1 characters';
              if (keyword && keywordTaken(mirror, url, keyword)) return KEYWORD_TAKEN;
              handlers.setKeyword(url, keyword || null);
              return true;
            }}
          />
          <OtherKeywords node={node} />
        </>
      )}
      <FolderField path={pathLabel(path)} onMove={(anchor) => handlers.chooseFolder([node.guid], anchor)} />
      <Dates node={node} />
      {blocked && !readOnly ? (
        <Text variant="body" size="xs" color="muted">
          {blocked}
        </Text>
      ) : null}
      <Row gap="s" wrap className="bento-bookmarks__inspector-actions">
        {readOnly ? null : (
          <>
            <Button
              variant="neutral"
              size="sm"
              disabled={!opens}
              onActivate={() => handlers.open([node.guid], 'panel')}
            >
              Open in panel
            </Button>
            <Button
              variant="neutral"
              size="sm"
              disabled={!opens}
              onActivate={() => handlers.open([node.guid], 'tab')}
            >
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
          <FolderField path={pathLabel(path)} onMove={(anchor) => handlers.chooseFolder([node.guid], anchor)} />
          <Dates node={node} />
        </>
      )}
      <Row gap="s" wrap className="bento-bookmarks__inspector-actions">
        <Button variant="neutral" size="sm" onActivate={() => handlers.sortFolder(node.guid)}>
          Sort by name
        </Button>
        <Button
          variant="neutral"
          size="sm"
          disabled={stats.bookmarks === 0}
          onActivate={() => handlers.openAll(node.guid, 'panel')}
        >
          Open all in panels
        </Button>
        <Button
          variant="neutral"
          size="sm"
          disabled={stats.bookmarks === 0}
          onActivate={() => handlers.openAll(node.guid, 'tab')}
        >
          Open all in tabs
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
  const openable = bookmarks.filter(canOpen).map((node) => node.guid);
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
        <MoveButton onMove={(anchor) => handlers.chooseFolder(guids, anchor)} />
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
        {openable.length > 0 ? (
          <>
            <Button variant="neutral" size="sm" onActivate={() => handlers.open(openable, 'panel')}>
              Open all in panels
            </Button>
            <Button variant="neutral" size="sm" onActivate={() => handlers.open(openable, 'tab')}>
              Open all in tabs
            </Button>
          </>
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
  const openable = bookmarks.filter(canOpen).map((node) => node.guid);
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
          disabled={openable.length === 0}
          onActivate={() => handlers.open(openable, 'panel', tagSource(name))}
        >
          Open all in panels
        </Button>
        <Button
          variant="neutral"
          size="sm"
          disabled={openable.length === 0}
          onActivate={() => handlers.open(openable, 'tab', tagSource(name))}
        >
          Open all in tabs
        </Button>
        <Button variant="ghost" size="sm" onActivate={() => handlers.renameTag(name)}>
          Rename tag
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
