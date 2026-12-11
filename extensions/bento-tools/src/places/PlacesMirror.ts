// The tree of Firefox's bookmarks (Places) as bento-tools holds it: nodes by GUID plus each
// folder's ordered child list. Places reports no sibling reindex and no event for the descendants
// of a removed folder, so every edit here keeps the indexes dense (0..n-1) itself and records what
// changed. `takeChanges` hands those records over once, for one coalesced delta.

import type { PlacesKeyword, PlacesNode, PlacesTag } from '@shared/protocol';
import type { PlacesUrlMeta } from './global';
import { isPageUrl } from './urls';

/** The well-known GUIDs of Places' roots. */
export const PLACES_ROOTS = {
  root: 'root________',
  toolbar: 'toolbar_____',
  menu: 'menu________',
  unfiled: 'unfiled_____',
  mobile: 'mobile______',
} as const;
/** The root of the tag folders. It is never part of the mirror. */
export const TAGS_ROOT = 'tags________';

const ROOT_GUIDS: ReadonlySet<string> = new Set([...Object.values(PLACES_ROOTS), TAGS_ROOT]);

/** Roots cannot be renamed, moved or removed. */
export const isRootGuid = (guid: string): boolean => ROOT_GUIDS.has(guid);

/** What changed since the last `takeChanges`. */
export interface MirrorChanges {
  /** The current state of every node that was added, moved, reindexed or edited and still exists. */
  upserts: PlacesNode[];
  /** Every removed node, a removed folder's descendants included, so a consumer removes exactly
   * these (a folder's child that moved out before the folder went is not among them). A node can
   * be in both lists when it was removed and put back; apply `removed` first. */
  removed: string[];
  /** A tag may have gained or lost a bookmark, so the counts need recomputing. */
  tagsDirty: boolean;
}

/** Where a node's tags and keyword stand: the number of the last change to each, 0 for none. */
export interface MetaRevision {
  tags: number;
  keyword: number;
}

const sameStrings = (a: readonly string[] | undefined, b: readonly string[] | undefined) =>
  (a?.length ?? 0) === (b?.length ?? 0) && (a ?? []).every((value, at) => value === b?.[at]);

const sameKeywords = (a: readonly PlacesKeyword[] | undefined, b: readonly PlacesKeyword[]) =>
  (a?.length ?? 0) === b.length &&
  b.every(
    (entry, at) => entry.keyword === a?.[at]?.keyword && entry.postData === a?.[at]?.postData,
  );

/** A node with `openable` set from its URL: only a web, file or about: bookmark opens. */
function withOpenable(node: PlacesNode): PlacesNode {
  const openable = node.type === 'bookmark' && isPageUrl(node.url);
  if (openable === (node.openable === true)) return node;
  const next = { ...node };
  if (openable) next.openable = true;
  else delete next.openable;
  return next;
}

export class PlacesMirror {
  readonly #nodes = new Map<string, PlacesNode>();
  /** Child GUIDs of each folder in index order. */
  readonly #children = new Map<string, string[]>();
  /** The bookmarks at each URL: tags and keywords belong to a URL, not to one bookmark. */
  readonly #byUrl = new Map<string, Set<string>>();
  readonly #upserts = new Set<string>();
  readonly #removed = new Set<string>();
  #tagsDirty = false;
  /** Each `setTags` and `setKeywords` call takes the next number from one counter, so a late
   * `fetchUrlMeta` answer can tell whether a field changed after it was asked for, also when the
   * change was reverted meanwhile. Never part of a node. */
  readonly #revisions = new Map<string, MetaRevision>();
  #revision = 0;

  /** Replaces everything. Nothing counts as changed. */
  load(list: readonly PlacesNode[]): void {
    this.#nodes.clear();
    this.#children.clear();
    this.#byUrl.clear();
    this.#revisions.clear();
    this.takeChanges();
    for (const raw of list) {
      const node = withOpenable(raw);
      this.#nodes.set(node.guid, node);
      this.#addUrl(node);
      if (node.parentGuid !== null) this.#listOf(node.parentGuid).push(node.guid);
    }
    const byIndex = (a: string, b: string) =>
      (this.#nodes.get(a)?.index ?? 0) - (this.#nodes.get(b)?.index ?? 0);
    for (const siblings of this.#children.values()) siblings.sort(byIndex);
  }

  get(guid: string): PlacesNode | undefined {
    return this.#nodes.get(guid);
  }

  has(guid: string): boolean {
    return this.#nodes.has(guid);
  }

  /** The child GUIDs of a folder, in index order. */
  childrenOf(guid: string): readonly string[] {
    return this.#children.get(guid) ?? [];
  }

  hasBookmarkUrl(url: string): boolean {
    return this.#byUrl.has(url);
  }

  /** The keyword the bookmarks at `url` show, if any. */
  keywordOf(url: string): string | undefined {
    for (const guid of this.#byUrl.get(url) ?? []) {
      const keyword = this.#nodes.get(guid)?.keyword;
      if (keyword) return keyword;
    }
    return undefined;
  }

  /** One bookmark of `url`, if any. */
  bookmarkOf(url: string): PlacesNode | undefined {
    for (const guid of this.#byUrl.get(url) ?? []) return this.#nodes.get(guid);
    return undefined;
  }

  /** Every bookmarked URL. */
  bookmarkUrls(): IterableIterator<string> {
    return this.#byUrl.keys();
  }

  revisionOf(guid: string): MetaRevision {
    return { tags: 0, keyword: 0, ...this.#revisions.get(guid) };
  }

  /** Whether any strict ancestor of `guid` is in `candidates`. */
  hasAncestorIn(guid: string, candidates: ReadonlySet<string>): boolean {
    for (let at = this.#nodes.get(guid)?.parentGuid; at; at = this.#nodes.get(at)?.parentGuid) {
      if (candidates.has(at)) return true;
    }
    return false;
  }

  /** Every node, each folder before its children and siblings in index order. */
  nodes(): PlacesNode[] {
    const out: PlacesNode[] = [];
    const root = [...this.#nodes.values()].find((node) => node.parentGuid === null);
    const pending = root ? [root.guid] : [];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const node = this.#nodes.get(next);
      if (!node) continue;
      out.push(node);
      const children = this.#children.get(next) ?? [];
      for (let at = children.length - 1; at >= 0; at--) pending.push(children[at]!);
    }
    return out;
  }

  /** Distinct tagged URLs per tag, by name (case-insensitive, the first spelling wins). */
  tagCounts(): PlacesTag[] {
    const byName = new Map<string, { name: string; urls: Set<string> }>();
    for (const node of this.#nodes.values()) {
      if (!node.tags?.length || !node.url) continue;
      for (const name of node.tags) {
        const key = name.toLowerCase();
        const entry = byName.get(key) ?? { name, urls: new Set<string>() };
        entry.urls.add(node.url);
        byName.set(key, entry);
      }
    }
    return [...byName.entries()]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([, { name, urls }]) => ({ name, count: urls.size }));
  }

  // ---- Edits ----------------------------------------------------------------------------

  /**
   * Adds a node at `node.index` (clamped) and shifts the siblings from there by one. A node that
   * already exists is replaced, which makes a repeated create harmless. False when the parent is
   * unknown, nothing changes then.
   */
  insert(node: PlacesNode): boolean {
    const { parentGuid } = node;
    if (parentGuid === null || !this.#nodes.has(parentGuid)) return false;
    if (this.#nodes.has(node.guid)) this.#unlink(node.guid);
    const siblings = this.#listOf(parentGuid);
    const index = Math.min(Math.max(node.index, 0), siblings.length);
    siblings.splice(index, 0, node.guid);
    this.#put(this.#withUrlMetadata({ ...node, index }));
    this.#reindex(parentGuid, index + 1);
    return true;
  }

  /** Removes a node with its whole subtree and shifts the siblings after it back by one. Each
   * removed node is recorded. */
  remove(guid: string): boolean {
    const node = this.#nodes.get(guid);
    if (!node || node.parentGuid === null) return false;
    this.#unlink(guid);
    const pending = [guid];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const gone = this.#nodes.get(next);
      if (!gone) continue;
      pending.push(...(this.#children.get(next) ?? []));
      this.#children.delete(next);
      this.#nodes.delete(next);
      this.#removeUrl(gone);
      this.#revisions.delete(next);
      this.#upserts.delete(next);
      this.#removed.add(next);
      if (gone.tags?.length) this.#tagsDirty = true;
    }
    return true;
  }

  /**
   * Moves a node to `index` of `parentGuid`, where `index` is the node's final position (what
   * Places' move event reports). False when the node or the parent is unknown or the move would
   * put a folder inside itself.
   */
  move(guid: string, parentGuid: string, index: number): boolean {
    const node = this.#nodes.get(guid);
    if (!node || node.parentGuid === null || !this.#nodes.has(parentGuid)) return false;
    if (this.hasAncestorIn(parentGuid, new Set([guid])) || parentGuid === guid) return false;
    const from = this.#children.get(node.parentGuid) ?? [];
    const was = from.indexOf(guid);
    const sameParent = parentGuid === node.parentGuid;
    const to = this.#listOf(parentGuid);
    const at = Math.min(Math.max(index, 0), sameParent ? to.length - 1 : to.length);
    if (sameParent && at === was) return true;
    if (was !== -1) from.splice(was, 1);
    to.splice(at, 0, guid);
    this.#put({ ...node, parentGuid, index: at });
    if (sameParent) {
      this.#reindex(parentGuid, Math.min(was, at));
    } else {
      this.#reindex(node.parentGuid, was);
      this.#reindex(parentGuid, at + 1);
    }
    return true;
  }

  rename(guid: string, title: string, lastModified: number): void {
    const node = this.#nodes.get(guid);
    if (
      node &&
      node.type !== 'separator' &&
      (node.title !== title || node.lastModified !== lastModified)
    ) {
      this.#put({ ...node, title, lastModified });
    }
  }

  /**
   * A bookmark's new URL. It keeps its tags and keyword until `applyUrlMeta` brings those of the
   * new URL: Firefox moves the keyword (and reports it) before it reports the URL. True when the
   * URL changed.
   */
  setUrl(guid: string, url: string, lastModified: number): boolean {
    const node = this.#nodes.get(guid);
    if (node?.type !== 'bookmark' || node.url === url) return false;
    this.#put({ ...node, url, lastModified });
    return true;
  }

  /**
   * The tags, keywords and charset Places holds for a bookmark's URL after the URL changed.
   * `asked` is `revisionOf(guid)` when they were asked for: a field changed since then is newer
   * and stays.
   */
  applyUrlMeta(guid: string, url: string, meta: PlacesUrlMeta, asked: MetaRevision): void {
    if (this.#nodes.get(guid)?.url !== url) return;
    const now = this.revisionOf(guid);
    if (now.tags === asked.tags) this.setTags(guid, meta.tags);
    if (now.keyword === asked.keyword) this.setKeywords(guid, meta.keywords);
    this.setCharset(guid, meta.charset);
  }

  /** Without `lastModified` the node keeps its own. */
  setTags(guid: string, tags: readonly string[], lastModified?: number): void {
    const node = this.#nodes.get(guid);
    if (node?.type !== 'bookmark') return;
    this.#bump(guid, 'tags');
    const modified = lastModified ?? node.lastModified;
    if (sameStrings(node.tags, tags) && node.lastModified === modified) return;
    const next: PlacesNode = { ...node, lastModified: modified };
    if (tags.length) next.tags = [...tags];
    else delete next.tags;
    this.#put(next);
  }

  /** Every keyword of the bookmark's URL, in Places' order; the first is the one shown. */
  setKeywords(guid: string, keywords: readonly PlacesKeyword[]): void {
    const node = this.#nodes.get(guid);
    if (node?.type !== 'bookmark') return;
    this.#bump(guid, 'keyword');
    if (sameKeywords(node.keywords, keywords)) return;
    const next: PlacesNode = { ...node };
    delete next.keyword;
    delete next.keywords;
    if (keywords.length) {
      next.keyword = keywords[0]!.keyword;
      next.keywords = keywords.map((entry) => ({ ...entry }));
    }
    this.#put(next);
  }

  /** undefined removes it. */
  setCharset(guid: string, charset: string | undefined): void {
    const node = this.#nodes.get(guid);
    if (node?.type !== 'bookmark' || node.charset === charset) return;
    const next: PlacesNode = { ...node };
    if (charset) next.charset = charset;
    else delete next.charset;
    this.#put(next);
  }

  setTimes(guid: string, dateAdded: number, lastModified: number): void {
    const node = this.#nodes.get(guid);
    if (node && (node.dateAdded !== dateAdded || node.lastModified !== lastModified)) {
      this.#put({ ...node, dateAdded, lastModified });
    }
  }

  /** The changes since the last call, and forgets them. */
  takeChanges(): MirrorChanges {
    const upserts: PlacesNode[] = [];
    for (const guid of this.#upserts) {
      const node = this.#nodes.get(guid);
      if (node) upserts.push(node);
    }
    const changes = {
      upserts,
      removed: [...this.#removed],
      tagsDirty: this.#tagsDirty,
    };
    this.#upserts.clear();
    this.#removed.clear();
    this.#tagsDirty = false;
    return changes;
  }

  // ---- Internals ------------------------------------------------------------------------

  #listOf(parentGuid: string): string[] {
    let siblings = this.#children.get(parentGuid);
    if (!siblings) {
      siblings = [];
      this.#children.set(parentGuid, siblings);
    }
    return siblings;
  }

  #bump(guid: string, field: keyof MetaRevision): void {
    this.#revisions.set(guid, { ...this.revisionOf(guid), [field]: ++this.#revision });
  }

  /** Stores a node and records it as changed. */
  #put(node: PlacesNode): void {
    const previous = this.#nodes.get(node.guid);
    if (previous) {
      this.#removeUrl(previous);
      if (previous.tags?.length) this.#tagsDirty = true;
    }
    const stored = withOpenable(node);
    this.#nodes.set(stored.guid, stored);
    this.#addUrl(stored);
    if (stored.tags?.length) this.#tagsDirty = true;
    this.#upserts.add(stored.guid);
  }

  /** Takes a node out of its parent's child list and shifts the siblings after it back. */
  #unlink(guid: string): void {
    const parentGuid = this.#nodes.get(guid)?.parentGuid;
    const siblings = parentGuid ? this.#children.get(parentGuid) : undefined;
    const at = siblings?.indexOf(guid) ?? -1;
    if (!parentGuid || !siblings || at === -1) return;
    siblings.splice(at, 1);
    this.#reindex(parentGuid, at);
  }

  /** Makes `index` match the position again from `from` on, recording the nodes that moved. */
  #reindex(parentGuid: string, from: number): void {
    const siblings = this.#children.get(parentGuid) ?? [];
    for (let at = from; at < siblings.length; at++) {
      const node = this.#nodes.get(siblings[at]!);
      if (!node || node.index === at) continue;
      this.#nodes.set(node.guid, { ...node, index: at });
      this.#upserts.add(node.guid);
    }
  }

  /** A new bookmark carries the tags, keywords and charset that other bookmarks at its URL
   * already have. */
  #withUrlMetadata(node: PlacesNode): PlacesNode {
    if (node.type !== 'bookmark' || !node.url) return node;
    for (const guid of this.#byUrl.get(node.url) ?? []) {
      const twin = guid === node.guid ? undefined : this.#nodes.get(guid);
      if (!twin) continue;
      const next = { ...node };
      if (twin.tags?.length) next.tags = [...twin.tags];
      if (twin.keyword) next.keyword = twin.keyword;
      if (twin.keywords) next.keywords = twin.keywords.map((entry) => ({ ...entry }));
      if (twin.charset) next.charset = twin.charset;
      return next;
    }
    return node;
  }

  #addUrl(node: PlacesNode): void {
    if (node.type !== 'bookmark' || !node.url) return;
    const guids = this.#byUrl.get(node.url) ?? new Set<string>();
    guids.add(node.guid);
    this.#byUrl.set(node.url, guids);
  }

  #removeUrl(node: PlacesNode): void {
    if (node.type !== 'bookmark' || !node.url) return;
    const guids = this.#byUrl.get(node.url);
    guids?.delete(node.guid);
    if (guids?.size === 0) this.#byUrl.delete(node.url);
  }
}
