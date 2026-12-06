// Visual states for the layer-2 TabRow component. Iterate styling here
// instead of the deploy+reload loop in real Bento.

import { useEffect } from 'react';
import type { TabSnapshot } from '@shared/protocol';
import { TabRow } from './TabRow';
import { DEFAULT_FIXTURE, seedDefault } from '../../state/__fixtures__/settings';
import { seedPanelsHydrated } from '../../state/__fixtures__/panels';
import { letterFavicon, makeTab, seedSingle } from '../../state/__fixtures__/tabs';
import {
  makeWorkspace,
  seedDefault as seedDefaultWorkspaces,
  seedWorkspaces,
} from '../../state/__fixtures__/workspaces';
import { useSettingsStore } from '../../state/settings';
import { useTabsStore } from '../../state/tabs';

const noop = () => {};
const COLLAPSED_SIDEBAR_WIDTH = 'var(--bento-tab-strip-width-collapsed)';

function SidebarFrame({
  children,
  collapsed = false,
}: {
  children: React.ReactNode;
  collapsed?: boolean;
}) {
  // Mimic the real shell sidebar's width + dark canvas so visual states
  // match what they look like inside Bento. collapsed=true uses the same
  // collapsed host-width token as chrome.
  return (
    <div
      style={{
        width: collapsed ? COLLAPSED_SIDEBAR_WIDTH : 300,
        boxSizing: 'border-box',
        backgroundColor: 'var(--bento-brand-bg)',
        padding: collapsed ? '0 var(--bento-sidebar-collapsed-inline-padding)' : 'var(--muxui-reference-dimension-space-xs)',
        display: collapsed ? 'flex' : undefined,
        justifyContent: collapsed ? 'center' : undefined,
      }}
    >
      {children}
    </div>
  );
}

// Toggle data-bento-collapsed on <html> for the duration of the story so
// TabRow's collapsed CSS rules (grid-template-columns: 0.625rem, hide title /
// audible / actions) take effect. Cleanup on unmount keeps the attribute
// from leaking into other stories.
function useCollapsedAttribute(collapsed: boolean) {
  useEffect(() => {
    const html = document.documentElement;
    if (collapsed) html.setAttribute('data-bento-collapsed', 'true');
    else html.removeAttribute('data-bento-collapsed');
    return () => {
      html.removeAttribute('data-bento-collapsed');
    };
  }, [collapsed]);
}

export const Inactive = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow id={1} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

export const Active = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: true }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow id={1} active={true} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

export const LongTitle = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 4, active: false }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow id={4} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

export const NoFavicon = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 3, favIconUrl: undefined }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow id={3} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

export const ActiveWithLongTitle = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 4, active: true }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow id={4} active={true} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

export const StateMatrix = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false }));
  }, []);
  return (
    <SidebarFrame>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <TabRow id={1} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
        <TabRow id={1} active={true} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
      </div>
    </SidebarFrame>
  );
};

StateMatrix.storyName = 'State matrix (inactive + active)';

export const Loading = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false, loading: true }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow id={1} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

export const Discarded = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false, discarded: true }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow id={1} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

export const Audible = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false, audible: true }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow id={1} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

export const Muted = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false, muted: true }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow id={1} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

export const PerformanceMatrix = () => {
  useEffect(() => {
    // Seed five rows with id-keyed combinations so each row reads from a
    // distinct store entry (otherwise useTab(id) would alias the same data
    // across rows). seedSingle replaces the snapshot, so use applySnapshot
    // via a local construction to keep all five tabs alive at once.
    const tabs = [
      makeTab({ id: 10, active: false }),
      makeTab({ id: 11, active: false, loading: true }),
      makeTab({ id: 12, active: false, discarded: true }),
      makeTab({ id: 13, active: false, audible: true }),
      makeTab({ id: 14, active: false, muted: true }),
      makeTab({ id: 15, active: false, audible: true, discarded: true }),
    ];
    // Lazy import to avoid a top-of-file dep just for stories.
    void import('../../state/tabs').then((m) => m.useTabsStore.getState().applySnapshot(tabs));
  }, []);
  return (
    <SidebarFrame>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <TabRow id={10} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
        <TabRow id={11} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
        <TabRow id={12} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
        <TabRow id={13} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
        <TabRow id={14} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
        <TabRow id={15} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
      </div>
    </SidebarFrame>
  );
};

PerformanceMatrix.storyName = 'Performance matrix (idle / loading / discarded / audible / muted)';

export const Collapsed = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false }));
  }, []);
  useCollapsedAttribute(true);
  return (
    <SidebarFrame collapsed>
      <TabRow id={1} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

Collapsed.storyName = 'Collapsed (narrow rail, favicon-only)';

export const CollapsedActive = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: true }));
  }, []);
  useCollapsedAttribute(true);
  return (
    <SidebarFrame collapsed>
      <TabRow id={1} active={true} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

CollapsedActive.storyName = 'Collapsed — active tab';

export const CollapsedAudible = () => {
  // Audible badge is hidden in collapsed mode (no room in the rail) — this
  // story verifies the favicon centering still works when the audible
  // class would otherwise add a third grid column.
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false, audible: true }));
  }, []);
  useCollapsedAttribute(true);
  return (
    <SidebarFrame collapsed>
      <TabRow id={1} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

CollapsedAudible.storyName = 'Collapsed — audible (badge hidden)';

export const CollapsedDiscarded = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false, discarded: true }));
  }, []);
  useCollapsedAttribute(true);
  return (
    <SidebarFrame collapsed>
      <TabRow id={1} active={false} onActivate={noop} onClose={noop} onOpenInSidePanel={noop} />
    </SidebarFrame>
  );
};

CollapsedDiscarded.storyName = 'Collapsed — discarded (dimmed favicon)';

export const Dragging = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: false }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow
        id={1}
        active={false}
        dragging
        onActivate={noop}
        onClose={noop}
        onOpenInSidePanel={noop}
        onDragStart={noop}
        onDragEnd={noop}
      />
    </SidebarFrame>
  );
};

Dragging.storyName = 'Dragging (source row dim)';

export const DraggingActive = () => {
  useEffect(() => {
    seedSingle(makeTab({ id: 1, active: true }));
  }, []);
  return (
    <SidebarFrame>
      <TabRow
        id={1}
        active
        dragging
        onActivate={noop}
        onClose={noop}
        onOpenInSidePanel={noop}
        onDragStart={noop}
        onDragEnd={noop}
      />
    </SidebarFrame>
  );
};

DraggingActive.storyName = 'Dragging — active tab';

// One tab per presented state, then the same states under the active and selected fills.
const STATE_TABS: TabSnapshot[] = [
  makeTab({
    id: 20,
    title: 'Website favicon',
    url: 'https://developer.mozilla.org/',
    favIconUrl: 'https://developer.mozilla.org/favicon.ico',
  }),
  makeTab({
    id: 21,
    title: 'Default (no favicon)',
    url: 'https://example.org/',
    favIconUrl: undefined,
  }),
  makeTab({
    id: 22,
    title: 'Loading (native indicator)',
    url: 'https://example.org/',
    loading: true,
  }),
  makeTab({
    id: 23,
    title: 'Sleeping (faded, grayscale favicon)',
    url: 'https://developer.mozilla.org/',
    favIconUrl: 'https://developer.mozilla.org/favicon.ico',
    discarded: true,
  }),
  makeTab({
    id: 29,
    title: 'Sleeping (no favicon)',
    url: 'https://example.org/',
    favIconUrl: undefined,
    discarded: true,
  }),
  makeTab({
    id: 24,
    title: 'Unavailable',
    url: 'https://example.invalid/',
    pageError: 'unavailable',
  }),
  makeTab({
    id: 25,
    title: 'Certificate warning',
    url: 'https://expired.example.org/',
    pageError: 'certificate-warning',
  }),
  makeTab({
    id: 26,
    title: 'Blocked',
    url: 'https://blocked.example.org/',
    pageError: 'blocked',
  }),
  makeTab({ id: 27, title: 'Crashed', url: 'https://example.org/', pageError: 'crashed' }),
  makeTab({
    id: 28,
    title: 'Internal settings',
    url: 'about:preferences#privacy',
    favIconUrl: undefined,
  }),
];
const STATE_ROWS: { id: number; active?: boolean; selected?: boolean }[] = [
  ...STATE_TABS.map(({ id }) => ({ id })),
  { id: 26, selected: true },
  { id: 27, active: true },
];

function TabStates({ tints = true, icons = true }: { tints?: boolean; icons?: boolean }) {
  useEffect(() => {
    useTabsStore.getState().applySnapshot(STATE_TABS);
    useSettingsStore.getState().apply({
      ...DEFAULT_FIXTURE,
      tabStateTintsEnabled: tints,
      customTabStateIconsEnabled: icons,
    });
    return seedDefault;
  }, [tints, icons]);
  return (
    <SidebarFrame>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {STATE_ROWS.map(({ id, active = false, selected = false }) => (
          <TabRow
            key={`${id}-${active}-${selected}`}
            id={id}
            active={active}
            selected={selected}
            onActivate={noop}
            onClose={noop}
            onOpenInSidePanel={noop}
          />
        ))}
      </div>
    </SidebarFrame>
  );
}

export const States = () => <TabStates />;
States.storyName = 'Tab states (tints and icons On)';

export const StatesTintsOff = () => <TabStates tints={false} />;
StatesTintsOff.storyName = 'Tab states (tints Off)';

export const StatesIconsOff = () => <TabStates icons={false} />;
StatesIconsOff.storyName = 'Tab states (custom icons Off)';

// Duplicate marks: copies of an address in this space (the count) and in other spaces (the marks,
// with the "Show tabs open in other spaces" setting On). Hover a row: marks and count give way to
// the actions. The active row keeps both left of Close. The marks are indicators only.
const DUP_SPACES = [
  makeWorkspace({ id: 'w-design', name: 'Design', themeId: 'standard-harbour', createdAt: 1 }),
  makeWorkspace({ id: 'w-work', name: 'Work', themeId: 'standard-amber-grove', createdAt: 2 }),
  makeWorkspace({ id: 'w-personal', name: 'Personal', themeId: 'standard-wildflower', createdAt: 3 }),
  makeWorkspace({ id: 'w-research', name: 'Research', themeId: 'standard-fern', createdAt: 4 }),
  makeWorkspace({ id: 'w-travel', name: 'Travel', themeId: 'standard-lagoon', createdAt: 5 }),
];

const FIGMA = 'https://www.figma.com/design/sidebar-tabs';
const PULL = 'https://github.com/acme/app/pull/482';
const MDN = 'https://developer.mozilla.org/en-US/docs/Web/CSS/mask-image';
const CALENDAR = 'https://calendar.google.com/calendar/week';
const NEWS = 'https://news.ycombinator.com/';

const dupTab = (
  id: number,
  url: string,
  workspaceId: string,
  title: string,
  fill: string,
  letter: string,
) => makeTab({ id, url, workspaceId, title, favIconUrl: letterFavicon(fill, letter) });

const DUP_TABS: TabSnapshot[] = [
  // This space (Design): Figma twice, the pull request twice, MDN three times.
  dupTab(40, FIGMA, 'w-design', 'Sidebar tabs – Figma', '#e4572e', 'F'),
  dupTab(41, FIGMA, 'w-design', 'Sidebar tabs – Figma', '#e4572e', 'F'),
  dupTab(42, PULL, 'w-design', 'Flush tab rows · Pull Request #482 · acme/app', '#57606a', 'G'),
  dupTab(43, PULL, 'w-design', 'Flush tab rows · Pull Request #482 · acme/app', '#57606a', 'G'),
  dupTab(44, MDN, 'w-design', 'mask-image - CSS: Cascading Style Sheets | MDN', '#1f6feb', 'M'),
  dupTab(45, MDN, 'w-design', 'mask-image - CSS: Cascading Style Sheets | MDN', '#1f6feb', 'M'),
  dupTab(46, MDN, 'w-design', 'mask-image - CSS: Cascading Style Sheets | MDN', '#1f6feb', 'M'),
  dupTab(47, CALENDAR, 'w-design', 'Google Calendar - Week of 7 December 2026', '#1a7f37', 'C'),
  dupTab(48, NEWS, 'w-design', 'Hacker News', '#ff6600', 'Y'),
  // Other spaces.
  dupTab(50, MDN, 'w-research', 'mask-image', '#1f6feb', 'M'),
  dupTab(51, CALENDAR, 'w-work', 'Calendar', '#1a7f37', 'C'),
  dupTab(52, CALENDAR, 'w-personal', 'Calendar', '#1a7f37', 'C'),
  dupTab(53, NEWS, 'w-work', 'Hacker News', '#ff6600', 'Y'),
  dupTab(54, NEWS, 'w-personal', 'Hacker News', '#ff6600', 'Y'),
  dupTab(55, NEWS, 'w-research', 'Hacker News', '#ff6600', 'Y'),
  dupTab(56, NEWS, 'w-travel', 'Hacker News', '#ff6600', 'Y'),
];

function DuplicateRows({
  rows,
  otherSpaces = true,
}: {
  rows: { id: number; active?: boolean }[];
  otherSpaces?: boolean;
}) {
  useEffect(() => {
    seedWorkspaces(DUP_SPACES, 'w-design', { 1: 'w-design' });
    seedPanelsHydrated(DUP_SPACES.map(({ id }) => id));
    useTabsStore.getState().applySnapshot(DUP_TABS);
    useSettingsStore.getState().apply({ ...DEFAULT_FIXTURE, showTabsInOtherSpaces: otherSpaces });
    return () => {
      seedDefault();
      seedDefaultWorkspaces();
    };
  }, [otherSpaces]);
  return (
    <SidebarFrame>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {rows.map(({ id, active = false }) => (
          <div key={id} style={{ height: 'var(--bento-tab-row-height)' }}>
            <TabRow
              id={id}
              active={active}
              onActivate={noop}
              onClose={noop}
              onOpenInSidePanel={noop}
            />
          </div>
        ))}
      </div>
    </SidebarFrame>
  );
}

export const DuplicateCount = () => (
  <DuplicateRows otherSpaces={false} rows={[{ id: 40 }, { id: 44 }, { id: 47 }]} />
);
DuplicateCount.storyName = 'Duplicates: copy count';

export const DuplicateCountActive = () => (
  <DuplicateRows otherSpaces={false} rows={[{ id: 42, active: true }, { id: 40 }]} />
);
DuplicateCountActive.storyName = 'Duplicates: count on the active row';

export const DuplicateSpaceMarks = () => <DuplicateRows rows={[{ id: 47 }, { id: 40 }]} />;
DuplicateSpaceMarks.storyName = 'Duplicates: other-space marks';

export const DuplicateMarksWithCount = () => (
  <DuplicateRows rows={[{ id: 44 }, { id: 45, active: true }, { id: 40 }, { id: 47 }]} />
);
DuplicateMarksWithCount.storyName = 'Duplicates: marks with count';

export const DuplicateMarksOverflow = () => (
  <DuplicateRows rows={[{ id: 48 }, { id: 47 }, { id: 44 }, { id: 40 }]} />
);
DuplicateMarksOverflow.storyName = 'Duplicates: more than two spaces (+N)';

export const DuplicateMarksActiveRow = () => (
  <DuplicateRows rows={[{ id: 48, active: true }, { id: 47 }, { id: 45 }]} />
);
DuplicateMarksActiveRow.storyName = 'Duplicates: marks on the active row';

export const DuplicateLongTitleMarks = () => (
  <DuplicateRows rows={[{ id: 44 }, { id: 46, active: true }, { id: 48 }, { id: 42 }]} />
);
DuplicateLongTitleMarks.storyName = 'Duplicates: long titles with marks';
