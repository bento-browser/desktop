// The open-tabs drawer: the tabs of the window's active workspace, each a drag source for the
// content or the folder tree, with a "Save here" button for the keyboard. "Save all here" saves
// every tab into the shown folder. Presentational: the view owns whether it is open (it plays its
// own enter and exit), the tabs and the drag.

import { forwardRef, memo } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { Button, IconButton, Text } from '@muxui/react';
import Plus from 'lucide-react/dist/esm/icons/plus';
import X from 'lucide-react/dist/esm/icons/x';

import { BentoIcon } from '../primitives';
import { Favicon } from './Favicon';
import { hostOf } from './model';
import type { OpenTab } from './types';
import type { DragSource } from './useNodeDrag';

export interface TabsDrawerProps {
  tabs: readonly OpenTab[];
  exiting: boolean;
  /** The tab being dragged, if any, so its row can dim. */
  draggingTabId: number | null;
  /** The shown folder takes new bookmarks (a tag or a search does not). */
  canSave: boolean;
  onClose: () => void;
  onSaveAll: () => void;
  onSaveTab: (tab: OpenTab) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLElement>, source: DragSource) => void;
}

const TabRow = memo(function TabRow({
  tab,
  dragging,
  canSave,
  onSaveTab,
  onPointerDown,
}: {
  tab: OpenTab;
  dragging: boolean;
  canSave: boolean;
  onSaveTab: TabsDrawerProps['onSaveTab'];
  onPointerDown: TabsDrawerProps['onPointerDown'];
}) {
  const name = tab.title || hostOf(tab.url);
  return (
    <li
      className="bento-bookmarks__tab"
      data-bm-tab-id={tab.id}
      data-dragging={dragging ? 'true' : undefined}
      title={tab.url}
      onPointerDownCapture={(event) => onPointerDown(event, { kind: 'tab', id: tab.id })}
    >
      <Favicon src={tab.favIconUrl} />
      <span className="bento-bookmarks__node-text">
        <Text variant="body" size="sm" truncate>
          {name}
        </Text>
        <Text variant="body" size="xs" color="muted" truncate>
          {hostOf(tab.url)}
        </Text>
      </span>
      <span className="bento-bookmarks__tab-action" data-bm-no-drag="">
        <IconButton
          variant="ghost"
          size="sm"
          aria-label={`Save ${name} here`}
          disabled={!canSave}
          onActivate={() => onSaveTab(tab)}
        >
          <BentoIcon icon={Plus} size="sm" />
        </IconButton>
      </span>
    </li>
  );
});

export const TabsDrawer = forwardRef<HTMLElement, TabsDrawerProps>(function TabsDrawer(
  { tabs, exiting, draggingTabId, canSave, onClose, onSaveAll, onSaveTab, onPointerDown },
  ref,
) {
  return (
    <aside
      ref={ref}
      className="bento-bookmarks__drawer"
      aria-label="Open tabs"
      data-exiting={exiting ? 'true' : undefined}
      inert={exiting}
    >
      <header className="bento-bookmarks__drawer-head">
        <Text variant="label" size="sm">
          Open tabs
        </Text>
        <Text variant="body" size="sm" color="muted" className="bento-bookmarks__count">
          {tabs.length}
        </Text>
        <IconButton
          variant="ghost"
          size="sm"
          className="bento-bookmarks__drawer-close"
          aria-label="Close open tabs"
          onActivate={onClose}
        >
          <BentoIcon icon={X} size="sm" />
        </IconButton>
      </header>
      {tabs.length > 0 ? (
        <ul className="bento-bookmarks__drawer-list" data-bm-scroll="">
          {tabs.map((tab) => (
            <TabRow
              key={tab.id}
              tab={tab}
              dragging={draggingTabId === tab.id}
              canSave={canSave}
              onSaveTab={onSaveTab}
              onPointerDown={onPointerDown}
            />
          ))}
        </ul>
      ) : (
        <Text variant="body" size="sm" color="muted" className="bento-bookmarks__drawer-empty">
          No tabs to save in this workspace.
        </Text>
      )}
      <footer className="bento-bookmarks__drawer-foot">
        <Button
          variant="ghost"
          size="sm"
          className="bento-bookmarks__add"
          disabled={tabs.length === 0 || !canSave}
          onActivate={onSaveAll}
        >
          Save all here
        </Button>
      </footer>
    </aside>
  );
});
