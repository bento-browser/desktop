// The duplicates view in a sidebar-sized frame, seeded with a Design space whose Figma, MDN and
// pull request addresses are open more than once (state/__fixtures__/duplicates.ts). Also the
// quiet line after the last tab and the notice card after a close.

import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { DuplicatesView } from './DuplicatesView';
import { DuplicatesLine } from './DuplicatesLine';
import { DuplicatesNotice } from './DuplicatesNotice';
import { SidebarCards } from '../SidebarCards/SidebarCards';
import {
  CHANGED_CHOICE,
  DUPLICATED_PR_URL,
  DUPLICATES_WORKSPACE_ID,
  seedDuplicates,
  type DuplicatesFixture,
} from '../../state/__fixtures__/duplicates';
import { useDuplicatesViewStore, type DuplicatesScope } from '../../state/duplicatesView';
// The list region the notice card is laid over.
import '../../app.css';

const noop = () => {};

function Frame({ children, height = 600 }: { children: ReactNode; height?: number }) {
  return (
    <div
      style={{
        position: 'relative',
        width: 300,
        height,
        overflow: 'hidden',
        backgroundColor: 'var(--bento-brand-bg)',
      }}
    >
      {children}
    </div>
  );
}

/** Seeds before the first render, so the view mounts with its data (it reads the scroll target
 * and the focus on mount). */
function Seeded({
  variant = 'default',
  scope,
  choices,
  focusUrl,
  height,
}: {
  variant?: DuplicatesFixture;
  scope?: DuplicatesScope;
  choices?: ReadonlyMap<string, number>;
  focusUrl?: string;
  height?: number;
}) {
  useState(() => seedDuplicates(variant, { scope, choices, focusUrl }));
  return (
    <Frame height={height}>
      <DuplicatesView workspaceId={DUPLICATES_WORKSPACE_ID} windowId={null} />
    </Frame>
  );
}

export const Default = () => <Seeded />;
Default.storyName = 'This space';

export const ChangedChoice = () => <Seeded choices={CHANGED_CHOICE} />;
ChangedChoice.storyName = 'Changed choice';

export const PinnedEdge = () => <Seeded variant="edge" />;
PinnedEdge.storyName = 'This tab is a loose copy of a pinned tab';

export const AllSpaces = () => <Seeded scope="all" />;
AllSpaces.storyName = 'All spaces';

// From the tab menu of a duplicated tab: that address at the top, its kept copy focused.
export const OpenedAtAddress = () => (
  <Seeded scope="all" focusUrl={DUPLICATED_PR_URL} height={360} />
);
OpenedAtAddress.storyName = 'Opened at an address';

export const LongTitle = () => <Seeded variant="long-title" />;
LongTitle.storyName = 'Long title';

export const NonWebCap = () => <Seeded variant="non-web-cap" />;
NonWebCap.storyName = 'More local pages than one close takes';

export const Empty = () => <Seeded variant="empty" />;
Empty.storyName = 'No duplicates';

export const QuietLine = () => (
  <Frame>
    <div style={{ position: 'relative', padding: 'var(--muxui-reference-dimension-space-3xs)' }}>
      <div style={{ position: 'relative', height: 'var(--bento-tab-row-height)' }}>
        <DuplicatesLine count={4} onOpen={noop} />
      </div>
      <div style={{ position: 'relative', height: 'var(--bento-tab-row-height)' }}>
        <DuplicatesLine count={1} onOpen={noop} />
      </div>
    </div>
  </Frame>
);
QuietLine.storyName = 'Quiet line';

export const Notice = () => {
  useEffect(() => {
    useDuplicatesViewStore.setState({ notice: { operationId: 'story', count: 4 } });
    return () => useDuplicatesViewStore.setState({ notice: null });
  }, []);
  return (
    <Frame>
      <div className="bento-shell-app__list-region" style={{ height: '100%' }}>
        <SidebarCards>
          <DuplicatesNotice />
        </SidebarCards>
      </div>
    </Frame>
  );
};
Notice.storyName = 'Notice after a close';
