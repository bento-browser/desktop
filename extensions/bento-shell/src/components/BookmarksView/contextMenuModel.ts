// The right-click menu of the Bookmarks view: which element a click or key press is about, and
// whether the browser's own menu stays. The page's native menu ("Bookmark Page", "Save Page As",
// "View Page Source") means nothing here, so the view replaces it.
//
//   - a text field (the search field, an inline editor, the inspector's fields): the native menu
//     stays, for cut, copy, paste and spelling;
//   - an element with actions (a node of the content, a folder of the tree, an open tab, the
//     content's background): the Bento menu;
//   - anything else: the native menu is suppressed and nothing opens.
//
// Pure: the DOM is read through the `Probe` shape, so it is tested on plain data.

/** What a menu is about. */
export type ContextTarget =
  | { kind: 'node'; guid: string }
  | { kind: 'tree'; guid: string }
  | { kind: 'tab'; id: number }
  | { kind: 'background' };

/** What the view does with a context-menu request. */
export type ContextRoute =
  { route: 'native' } | { route: 'suppress' } | { route: 'menu'; target: ContextTarget };

/** The part of a DOM element the routing reads, so a test can pass plain objects. */
export interface Probe {
  tagName: string;
  parentElement: Probe | null;
  getAttribute(name: string): string | null;
}

/** Inputs that take no typed text keep no native menu either. */
const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

function isTextField(element: Probe): boolean {
  const tag = element.tagName.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  return (
    tag === 'INPUT' && !NON_TEXT_INPUTS.has((element.getAttribute('type') ?? '').toLowerCase())
  );
}

/** The nearest element that says what it is. The content list itself is the background. */
function targetOf(element: Probe): ContextTarget | null {
  const guid = element.getAttribute('data-bm-guid');
  if (guid !== null) return { kind: 'node', guid };
  const treeGuid = element.getAttribute('data-bm-tree-guid');
  if (treeGuid !== null) return { kind: 'tree', guid: treeGuid };
  const tabId = element.getAttribute('data-bm-tab-id');
  if (tabId !== null && tabId !== '' && Number.isFinite(Number(tabId))) {
    return { kind: 'tab', id: Number(tabId) };
  }
  if (element.getAttribute('data-bm-content') !== null) return { kind: 'background' };
  return null;
}

/** Decides what a right-click (or the context-menu key) on `element` does. */
export function routeContextMenu(element: Probe | null): ContextRoute {
  if (element && isTextField(element)) return { route: 'native' };
  for (let node = element; node; node = node.parentElement) {
    const target = targetOf(node);
    if (target) return { route: 'menu', target };
  }
  return { route: 'suppress' };
}

/** What a key press does: the Menu key and Shift+F10 open the menu of the focused element, as a
 * right-click on it would. Null for any other key, which the view leaves alone. */
export function routeContextKey(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey'>,
  focused: Probe | null,
): ContextRoute | null {
  const opens = event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey);
  return opens ? routeContextMenu(focused) : null;
}
