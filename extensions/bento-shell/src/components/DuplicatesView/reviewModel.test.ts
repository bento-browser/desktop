import { describe, expect, it } from 'vitest';
import type { TabSnapshot } from '@shared/protocol';
import { groupDuplicates } from '@shared/tab-duplicates';
import { makeTab } from '../../state/__fixtures__/tabs';
import { makeWorkspace } from '../../state/__fixtures__/workspaces';
import { DUPLICATES_WORKSPACE_ID, seedDuplicates } from '../../state/__fixtures__/duplicates';
import { usePanelsStore } from '../../state/panels';
import { closeCount, duplicateCloseCount } from '../../state/tabDuplicates';
import { useTabsStore } from '../../state/tabs';
import {
  buildReviewGroups,
  chooseCopy,
  closeButtonLabel,
  closeGroups,
  closeTally,
  copyPlace,
  keepIdsFor,
  noticeLabel,
  staysOpenLabel,
} from './reviewModel';

const A = 'https://a.example/';
const B = 'https://b.example/';

function byIdOf(tabs: TabSnapshot[]): Record<number, TabSnapshot> {
  return Object.fromEntries(tabs.map((tab) => [tab.id, tab]));
}

/** Groups under `choices`, as the view computes them. */
function grouped(tabs: TabSnapshot[], choices: ReadonlyMap<string, number> = new Map()) {
  return groupDuplicates(tabs, { keepIds: keepIdsFor(choices, byIdOf(tabs)) });
}

describe('duplicates review choice', () => {
  const loose = [
    makeTab({ id: 1, url: A, lastAccessed: 5 }),
    makeTab({ id: 2, url: A, lastAccessed: 9 }),
    makeTab({ id: 3, url: A }),
  ];

  it('makes the chosen copy the only survivor of a group without a pinned copy', () => {
    const [group] = grouped(loose);
    expect(group!.keep.map((t) => t.id)).toEqual([2]);
    const choices = chooseCopy(new Map(), group!, loose[2]!);
    const [next] = grouped(loose, choices);
    expect(next!.keep.map((t) => t.id)).toEqual([3]);
    expect(closeGroups(grouped(loose, choices))).toEqual([{ url: A, close: [1, 2], keep: [3] }]);
  });

  it('keeps a chosen copy beside the pinned one, and toggles it back', () => {
    const tabs = [
      makeTab({ id: 1, url: A, pinned: true }),
      makeTab({ id: 2, url: A, active: true }),
      makeTab({ id: 3, url: A }),
    ];
    const [group] = grouped(tabs);
    // The pinned copy stays; the tab you are on closes.
    expect(group!.close.map((t) => t.id)).toEqual([2, 3]);
    const kept = chooseCopy(new Map(), group!, tabs[1]!);
    expect(grouped(tabs, kept)[0]!.keep.map((t) => t.id)).toEqual([1, 2]);
    const again = chooseCopy(kept, grouped(tabs, kept)[0]!, tabs[1]!);
    expect(again.size).toBe(0);
  });

  it('drops the choice when the pinned copy is activated', () => {
    const tabs = [makeTab({ id: 1, url: A, pinned: true }), makeTab({ id: 2, url: A })];
    const choices = chooseCopy(new Map(), grouped(tabs)[0]!, tabs[1]!);
    expect(chooseCopy(choices, grouped(tabs, choices)[0]!, tabs[0]!).size).toBe(0);
  });

  it('ignores a choice whose tab has moved to another address', () => {
    const tabs = [
      makeTab({ id: 1, url: B }),
      makeTab({ id: 2, url: B, lastAccessed: 3 }),
      makeTab({ id: 3, url: A }),
    ];
    // Tab 1 was chosen while it showed A.
    expect(keepIdsFor(new Map([[A, 1]]), byIdOf(tabs)).size).toBe(0);
    expect(grouped(tabs, new Map([[A, 1]]))[0]!.keep.map((t) => t.id)).toEqual([2]);
  });
});

describe('duplicates review counts', () => {
  it('counts the closes of every group, and labels them', () => {
    const tabs = [
      makeTab({ id: 1, url: A }),
      makeTab({ id: 2, url: A }),
      makeTab({ id: 3, url: B }),
      makeTab({ id: 4, url: B }),
      makeTab({ id: 5, url: B }),
    ];
    expect(closeCount(grouped(tabs))).toBe(3);
    expect(closeButtonLabel(1)).toBe('Close 1 duplicate');
    expect(closeButtonLabel(3)).toBe('Close 3 duplicates');
    expect(noticeLabel(1)).toBe('Closed 1 duplicate tab');
    expect(noticeLabel(4)).toBe('Closed 4 duplicate tabs');
  });

  it('counts on the button only the non-web copies one close takes, and the rest as staying open', () => {
    const file = 'file:///Users/me/notes.txt';
    const tabs = [
      ...Array.from({ length: 36 }, (_, i) => makeTab({ id: 100 + i, url: file })),
      ...Array.from({ length: 4 }, (_, i) => makeTab({ id: 200 + i, url: A })),
    ];
    const groups = grouped(tabs);
    expect(closeCount(groups)).toBe(38);
    expect(closeTally(groups)).toEqual({ closes: 28, staysOpen: 10 });
    expect(closeTally(grouped(tabs.slice(10)))).toEqual({ closes: 28, staysOpen: 0 });
    expect(staysOpenLabel(1)).toBe(
      '1 stays open: Undo can bring back only 25 pages that are not websites',
    );
    expect(staysOpenLabel(10)).toMatch(/^10 stay open: /);
  });

  it('closes by default as many tabs as the quiet line counts, pinned and folder copies included', () => {
    seedDuplicates('default');
    const { byId } = useTabsStore.getState();
    const panels = usePanelsStore.getState().byWorkspace;
    const sidebar = Object.values(byId).filter((t) => t.workspaceId === DUPLICATES_WORKSPACE_ID);
    expect(closeCount(grouped(sidebar))).toBe(4);
    expect(duplicateCloseCount(byId, panels, DUPLICATES_WORKSPACE_ID, 1)).toBe(4);
  });
});

describe('duplicates review groups', () => {
  const work = makeWorkspace({ id: 'w-work', name: 'Work' });
  const folderName = (id: string) => (id === 'f-read' ? 'Reading' : undefined);

  it('names where each copy lives', () => {
    expect(copyPlace(makeTab({ id: 1, active: true, pinned: true }), folderName)).toBe('This tab');
    expect(copyPlace(makeTab({ id: 1, pinned: true }), folderName)).toBe('Pinned');
    expect(copyPlace(makeTab({ id: 1, folderId: 'f-read' }), folderName)).toBe('In Reading');
    expect(copyPlace(makeTab({ id: 1, discarded: true }), folderName)).toBe('Loose, sleeping');
  });

  it('adds other spaces and addresses open once here only for All spaces', () => {
    const tabs = [
      makeTab({ id: 1, url: A }),
      makeTab({ id: 2, url: A }),
      makeTab({ id: 3, url: B }),
    ];
    const elsewhere = new Map([
      [A, new Map([['w-work', makeTab({ id: 10, url: A, workspaceId: 'w-work' })]])],
      [B, new Map([['w-work', makeTab({ id: 11, url: B, workspaceId: 'w-work' })]])],
    ]);
    const inputs = {
      groups: grouped(tabs),
      sidebarTabs: tabs,
      elsewhere,
      workspaces: [work],
      folderName,
    };
    const here = buildReviewGroups({ ...inputs, scope: 'here' });
    expect(here.map((g) => g.rows.length)).toEqual([2]);
    const all = buildReviewGroups({ ...inputs, scope: 'all' });
    expect(all.map((g) => [g.url, g.choice, g.rows.map((r) => r.kind)])).toEqual([
      [A, 'single', ['copy', 'copy', 'elsewhere']],
      [B, 'none', ['here', 'elsewhere']],
    ]);
    // Copies elsewhere never add to what the button closes.
    expect(closeCount(inputs.groups)).toBe(1);
  });
});

describe('the close the button sends', () => {
  it('names the copies to close and to keep per address, and leaves out an oversized one', () => {
    const huge = `https://huge.example/${'a'.repeat(1_048_576)}`;
    const tabs = [
      makeTab({ id: 1, url: A, pinned: true }),
      makeTab({ id: 2, url: A }),
      makeTab({ id: 3, url: huge }),
      makeTab({ id: 4, url: huge }),
    ];
    expect(closeGroups(groupDuplicates(tabs))).toEqual([{ url: A, close: [2], keep: [1] }]);
  });
});
