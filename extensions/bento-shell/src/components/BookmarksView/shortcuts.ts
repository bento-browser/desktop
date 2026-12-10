// The Bookmarks view's editing keys. Cmd+Z and Shift+Cmd+Z (Ctrl on other systems, and Ctrl+Y for
// Redo there) step Firefox's shared bookmark undo stack; Cmd+X, Cmd+C and Cmd+V cut, copy and
// paste bookmarks as the Library does. While a text field has the focus every one of them stays
// the field's own, so they are left alone. Pure: the DOM is read through `Focused`, so it is
// tested on plain data.

export interface Focused {
  tagName: string;
  isContentEditable?: boolean;
  getAttribute(name: string): string | null;
}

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

/** Whether typing goes into this element: a text input, a textarea or editable content. */
export function isTextEntry(element: Focused | null): boolean {
  if (!element) return false;
  if (element.isContentEditable) return true;
  const tag = element.tagName.toUpperCase();
  if (tag === 'TEXTAREA') return true;
  return (
    tag === 'INPUT' && !NON_TEXT_INPUTS.has((element.getAttribute('type') ?? '').toLowerCase())
  );
}

type KeyEvent = Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'> & {
  isComposing?: boolean;
};

/** What a key press asks of the undo stack, or null when it is not an undo key or a text field
 * has the focus. */
export function undoShortcut(event: KeyEvent, focused: Focused | null): 'undo' | 'redo' | null {
  if (event.altKey || event.isComposing || !(event.metaKey || event.ctrlKey)) return null;
  const key = event.key.toLowerCase();
  let wanted: 'undo' | 'redo' | null = null;
  if (key === 'z') wanted = event.shiftKey ? 'redo' : 'undo';
  else if (key === 'y' && event.ctrlKey && !event.metaKey && !event.shiftKey) wanted = 'redo';
  return wanted && !isTextEntry(focused) ? wanted : null;
}

/** What a key press asks of the bookmark clipboard, or null when it is not Cmd+X, Cmd+C or Cmd+V
 * (Ctrl elsewhere), is held down, or a text field has the focus. */
export function clipboardShortcut(
  event: KeyEvent & { repeat?: boolean },
  focused: Focused | null,
): 'cut' | 'copy' | 'paste' | null {
  if (event.altKey || event.shiftKey || event.isComposing || event.repeat) return null;
  if (!(event.metaKey || event.ctrlKey) || isTextEntry(focused)) return null;
  switch (event.key.toLowerCase()) {
    case 'x':
      return 'cut';
    case 'c':
      return 'copy';
    case 'v':
      return 'paste';
    default:
      return null;
  }
}

/** Where the key was pressed, as `clipboardScope` reads it. */
export interface ClipboardPlace {
  /** On a folder row of the tree. */
  treeRow: boolean;
  /** In the content list. */
  inContent: boolean;
  /** On the page's body or the view's root, where the focus lands after a click on plain text. */
  onPage: boolean;
  /** The page has a text selection (not collapsed). */
  textSelected: boolean;
}

/** Whether a clipboard key is the tree's (its folder row), the content's (its selection), or not
 * the view's at all. On the page itself Cut and Copy are the content's, unless text is selected
 * there: then Cmd+C copies that text, as on any page. Paste needs the focus in the tree or the
 * list: on the page it would create bookmarks nobody pointed at. */
export function clipboardScope(
  place: ClipboardPlace,
  edit: 'cut' | 'copy' | 'paste',
): 'tree' | 'content' | null {
  if (place.treeRow) return 'tree';
  if (place.inContent) return 'content';
  return edit !== 'paste' && place.onPage && !place.textSelected ? 'content' : null;
}
