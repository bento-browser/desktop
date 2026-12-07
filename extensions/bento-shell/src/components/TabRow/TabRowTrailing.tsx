import { Text } from '@muxui/react';
import { useTabDuplicateCopies } from '../../state/tabDuplicates';

/**
 * The row's right edge: the number of copies of this address in this space, or nothing when it
 * has none. It only informs: a click, middle-click or drag on it acts on the row. On a hovered row
 * it gives way to the actions; the active row, whose Close always shows, keeps it left of Close,
 * and the rail hides it (TabRow.css).
 */
export function TabRowTrailing({ id }: { id: number }) {
  const copies = useTabDuplicateCopies(id);
  if (copies === 0) return null;
  return (
    <span className="bento-tab-row__trailing">
      <Text className="bento-tab-row__trailing-text" variant="body" size="xs" aria-hidden="true">
        {copies}
      </Text>
      <span className="bento-tab-row__sr-only">{copies} copies open in this space</span>
    </span>
  );
}
