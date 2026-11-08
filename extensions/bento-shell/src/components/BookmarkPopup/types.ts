import type { Action } from '@shared/protocol';

/** The shell actions the bookmark popup and the toolbar send to bento-tools. */
export type BookmarksAction = Extract<Action, { type: `bookmarks/${string}` }>;

/** How a component hands an action to bento-tools (the tools port, or a fake in a story). */
export type SendBookmarks = (action: BookmarksAction) => void;
