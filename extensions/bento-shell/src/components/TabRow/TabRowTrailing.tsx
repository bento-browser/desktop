import { IconButton, Text } from '@muxui/react';
import type { Workspace } from '@shared/protocol';
import { dispatch } from '../../bridge/useToolsPort';
import { usePanelsStore } from '../../state/panels';
import {
  copiesInOtherSpaces,
  useShowTabsInOtherSpaces,
  useTabDuplicateCopies,
  useTabOtherWorkspaces,
} from '../../state/tabDuplicates';
import { useTabsStore } from '../../state/tabs';
import { WorkspaceMark } from '../WorkspaceMark/WorkspaceMark';
import { splitSpaceMarks } from './tabRowMarks';

const NO_SPACES: readonly Workspace[] = [];

/**
 * The row's right edge: a mark per other space with this address (when the
 * `showTabsInOtherSpaces` setting is on), then the number of copies in this space. Renders
 * nothing when there is neither. On a hovered row all of it gives way to the actions, so nothing
 * moves under the pointer; the active row, whose Close always shows, keeps it left of Close, and
 * the rail hides it (TabRow.css).
 */
export function TabRowTrailing({ id }: { id: number }) {
  const copies = useTabDuplicateCopies(id);
  const showSpaces = useShowTabsInOtherSpaces();
  return showSpaces ? (
    <TrailingWithSpaces id={id} copies={copies} />
  ) : (
    <Trailing id={id} copies={copies} spaces={NO_SPACES} />
  );
}

// Subscribes to other spaces only while the setting is on.
function TrailingWithSpaces({ id, copies }: { id: number; copies: number }) {
  return <Trailing id={id} copies={copies} spaces={useTabOtherWorkspaces(id)} />;
}

// Goes to the copy of this tab's address in another space, as "Also open in" does: tools checks
// that the copy still has the address.
function goToCopy(tabId: number, workspaceId: string) {
  const { byId } = useTabsStore.getState();
  const tab = byId[tabId];
  if (!tab?.url) return;
  const target = copiesInOtherSpaces(
    byId,
    usePanelsStore.getState().byWorkspace,
    tab.workspaceId ?? null,
    tab.windowId,
  )
    .get(tab.url)
    ?.get(workspaceId);
  if (target) dispatch({ type: 'tab/goToCopy', sourceId: tabId, copyId: target.id });
}

function Trailing({
  id,
  copies,
  spaces,
}: {
  id: number;
  copies: number;
  spaces: readonly Workspace[];
}) {
  if (copies === 0 && spaces.length === 0) return null;
  const { shown, more } = splitSpaceMarks(spaces);
  const moreNames = spaces
    .slice(shown.length)
    .map((space) => space.name)
    .join(', ');
  return (
    // Only the marks keep clicks from the row; the count, the gaps and "+N" act as the row does.
    <span className="bento-tab-row__trailing">
      {spaces.length > 0 && (
        <span
          className="bento-tab-row__spaces"
          title={`Also open in ${spaces.map((space) => space.name).join(', ')}`}
        >
          {shown.map((space) => (
            <SpaceMark key={space.id} tabId={id} space={space} />
          ))}
          {more > 0 && (
            <span className="bento-tab-row__space-more">
              <Text
                className="bento-tab-row__trailing-text"
                variant="body"
                size="xs"
                aria-hidden="true"
              >
                +{more}
              </Text>
              <span className="bento-tab-row__sr-only">Also open in {moreNames}</span>
            </span>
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

function SpaceMark({ tabId, space }: { tabId: number; space: Workspace }) {
  return (
    // A click on a mark goes to the other copy and must not reach the row (activate, select,
    // rename, close, drag), like the audio control.
    <span
      className="bento-tab-row__space"
      draggable={false}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onAuxClick={(e) => e.stopPropagation()}
      onDragStart={(e) => e.stopPropagation()}
    >
      <IconButton
        variant="ghost"
        size="sm"
        className="bento-tab-row__space-button"
        aria-label={`Also open in ${space.name}`}
        onActivate={() => goToCopy(tabId, space.id)}
      >
        <WorkspaceMark workspace={space} />
      </IconButton>
    </span>
  );
}
