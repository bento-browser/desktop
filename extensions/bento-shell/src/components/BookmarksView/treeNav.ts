// Keyboard model of the left column (the folder tree and the tag list as one outline with a
// single tab stop). Pure: it works on the rows as shown and says what a key does.

export type NavRow =
  | { id: string; kind: 'folder'; guid: string; depth: number; expandable: boolean; expanded: boolean }
  | { id: string; kind: 'tag'; name: string; depth: number };

export type NavAction =
  | { type: 'focus'; index: number }
  | { type: 'toggle'; guid: string; open: boolean }
  | { type: 'activate'; index: number };

/** What `key` does with the row at `at`: move the focus, open or close a folder, or choose the
 * row. Null for a key the outline ignores. */
export function navKey(rows: readonly NavRow[], at: number, key: string): NavAction | null {
  const row = rows[at];
  if (!row) return null;
  const last = rows.length - 1;
  switch (key) {
    case 'ArrowDown':
      return at < last ? { type: 'focus', index: at + 1 } : null;
    case 'ArrowUp':
      return at > 0 ? { type: 'focus', index: at - 1 } : null;
    case 'Home':
      return { type: 'focus', index: 0 };
    case 'End':
      return { type: 'focus', index: last };
    case 'ArrowRight':
      if (row.kind !== 'folder' || !row.expandable) return null;
      return row.expanded
        ? { type: 'focus', index: at + 1 }
        : { type: 'toggle', guid: row.guid, open: true };
    case 'ArrowLeft': {
      if (row.kind !== 'folder') return null;
      if (row.expanded) return { type: 'toggle', guid: row.guid, open: false };
      for (let i = at - 1; i >= 0; i -= 1) {
        const above = rows[i]!;
        if (above.kind === 'folder' && above.depth < row.depth) return { type: 'focus', index: i };
      }
      return null;
    }
    case 'Enter':
    case ' ':
      return { type: 'activate', index: at };
    default:
      return null;
  }
}
