import { Text } from '@muxui/react';
import type { Workspace } from '@shared/protocol';
import {
  useShowTabsInOtherSpaces,
  useTabDuplicateCopies,
  useTabOtherWorkspaces,
} from '../../state/tabDuplicates';
import { WorkspaceMark } from '../WorkspaceMark/WorkspaceMark';
import { splitSpaceMarks } from './tabRowMarks';

const NO_SPACES: readonly Workspace[] = [];

/**
 * The row's right edge: a mark per other space with this address (when the
 * `showTabsInOtherSpaces` setting is on), then the number of copies in this space. Renders
 * nothing when there is neither. Both only inform: a click, middle-click or drag on them acts on
 * the row, and going to a copy is the tab menu's Also open in or the duplicates view. On a hovered
 * row all of it gives way to the actions; the active row, whose Close always shows, keeps it left
 * of Close, and the rail hides it (TabRow.css).
 */
export function TabRowTrailing({ id }: { id: number }) {
  const copies = useTabDuplicateCopies(id);
  const showSpaces = useShowTabsInOtherSpaces();
  return showSpaces ? (
    <TrailingWithSpaces id={id} copies={copies} />
  ) : (
    <Trailing copies={copies} spaces={NO_SPACES} />
  );
}

// Subscribes to other spaces only while the setting is on.
function TrailingWithSpaces({ id, copies }: { id: number; copies: number }) {
  return <Trailing copies={copies} spaces={useTabOtherWorkspaces(id)} />;
}

function Trailing({ copies, spaces }: { copies: number; spaces: readonly Workspace[] }) {
  if (copies === 0 && spaces.length === 0) return null;
  const { shown, more } = splitSpaceMarks(spaces);
  const spacesLabel = `Also open in ${spaces.map((space) => space.name).join(', ')}`;
  return (
    <span className="bento-tab-row__trailing">
      {spaces.length > 0 && (
        // One labelled group names every space; the marks and "+N" are only its picture.
        <span
          className="bento-tab-row__spaces"
          role="group"
          aria-label={spacesLabel}
          title={spacesLabel}
        >
          {shown.map((space) => (
            <WorkspaceMark key={space.id} workspace={space} />
          ))}
          {more > 0 && (
            <Text
              className="bento-tab-row__trailing-text"
              variant="body"
              size="xs"
              aria-hidden="true"
            >
              +{more}
            </Text>
          )}
        </span>
      )}
      {/* An empty count keeps the marks in one column with the rows that have a count. */}
      <span className="bento-tab-row__count">
        {copies > 0 && (
          <>
            <Text
              className="bento-tab-row__trailing-text"
              variant="body"
              size="xs"
              aria-hidden="true"
            >
              {copies}
            </Text>
            <span className="bento-tab-row__sr-only">{copies} copies open in this space</span>
          </>
        )}
      </span>
    </span>
  );
}
