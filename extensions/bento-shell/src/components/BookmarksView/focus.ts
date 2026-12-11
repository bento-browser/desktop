// Selectors for the elements the view puts the focus on or scrolls to, and the id the content
// list names its active descendant by. Pure strings, tested without a DOM.

const quote = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`;

/** A tile or row of the content area. */
export const nodeSelector = (guid: string) => `[data-bm-guid=${quote(guid)}]`;
/** A row of the folder tree. */
export const treeRowSelector = (guid: string) => `[data-bm-tree-guid=${quote(guid)}]`;

/** The id of a content node, for `aria-activedescendant` (GUIDs are letters, digits, `_` and `-`). */
export const nodeElementId = (guid: string) => `bm-node-${guid}`;

export const CONTENT_SELECTOR = '[data-bm-content]';
export const TREE_SELECTOR = '[data-bm-tree]';
export const SEARCH_SELECTOR = '[data-bm-search] input';
export const TAGS_INPUT_SELECTOR = '[data-bm-tags-input]';
export const CREATE_NAME_SELECTOR = '[data-bm-create-name] input';
