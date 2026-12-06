// The duplicates view: takes over the tab list area, as sidebar search does, to review and close
// the tabs that repeat an address in this space. Each address is a group: one row per copy that
// says where it lives and whether it stays, and (All spaces) one row per other space with a copy.
// The button closes the copies marked Close; Escape and the back control return to the list.

import { useEffect, useId, useLayoutEffect, useMemo, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { useShallow } from 'zustand/shallow';
import { Button, Text } from '@muxui/react';
import ArrowUpRight from 'lucide-react/dist/esm/icons/arrow-up-right';
import Check from 'lucide-react/dist/esm/icons/check';
import ChevronLeft from 'lucide-react/dist/esm/icons/chevron-left';

import type { TabSnapshot } from '@shared/protocol';
import { dispatch } from '../../bridge/useToolsPort';
import { useDuplicatesViewStore, type DuplicatesScope } from '../../state/duplicatesView';
import { usePanelsStore } from '../../state/panels';
import { useSidebarCardsStore } from '../../state/sidebarCards';
import { useWorkspaceFolders } from '../../state/tabFolders';
import { copiesInOtherSpaces, useDuplicateGroups } from '../../state/tabDuplicates';
import { useTabsStore, useWorkspaceTabIds } from '../../state/tabs';
import { useWorkspacesStore } from '../../state/workspaces';
import { BentoIcon } from '../primitives';
import { Favicon } from '../primitives/Favicon';
import { sidebarTabOrder } from '../TabList/displayRows';
import { WorkspaceMark } from '../WorkspaceMark/WorkspaceMark';
import {
  buildReviewGroups,
  chooseCopy,
  closeButtonLabel,
  closeGroups,
  closeTally,
  keepIdsFor,
  staysOpenLabel,
  type ReviewGroup,
  type ReviewRow,
} from './reviewModel';
import './DuplicatesView.css';

export interface DuplicatesViewProps {
  /** The space under review: this window's active workspace. */
  workspaceId: string | null;
  windowId: number | null;
}

const SCOPES: readonly { id: DuplicatesScope; label: string }[] = [
  { id: 'here', label: 'This space' },
  { id: 'all', label: 'All spaces' },
];

function tabTitle(tab: TabSnapshot): string {
  return tab.customTitle || tab.title || tab.url || 'Untitled';
}

function Fate({ keep }: { keep: boolean }) {
  return (
    <span className="bento-duplicates__fate" data-keep={keep ? '' : undefined} aria-hidden="true">
      {keep && <BentoIcon icon={Check} size="xs" />}
      {keep ? 'Keep' : 'Close'}
    </span>
  );
}

/** Arrow keys move the choice between the copies of a single-choice group, as radios do. */
function moveChoice(event: KeyboardEvent<HTMLElement>, onChoose: (tabId: number) => void) {
  const step =
    event.key === 'ArrowDown' || event.key === 'ArrowRight'
      ? 1
      : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
        ? -1
        : 0;
  if (step === 0) return;
  const radios = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'));
  const at = radios.findIndex((radio) => radio === event.target);
  if (at < 0) return;
  event.preventDefault();
  const next = radios[(at + step + radios.length) % radios.length];
  const tabId = Number(next?.dataset.tabId);
  if (!next || !Number.isInteger(tabId)) return;
  next.focus();
  onChoose(tabId);
}

function ReviewRowView({
  group,
  row,
  onChoose,
  onGo,
}: {
  group: ReviewGroup;
  row: ReviewRow;
  onChoose: (tab: TabSnapshot) => void;
  onGo: (tabId: number) => void;
}) {
  if (row.kind === 'here') {
    return (
      <div className="bento-duplicates__row bento-duplicates__copy">
        <span />
        <span className="bento-duplicates__text">This space</span>
      </div>
    );
  }
  if (row.kind === 'elsewhere') {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="bento-duplicates__row bento-duplicates__copy"
        aria-label={`Go to the copy in ${row.workspace.name}`}
        onActivate={() => onGo(row.tabId)}
      >
        <WorkspaceMark workspace={row.workspace} />
        <span className="bento-duplicates__text">{row.workspace.name}</span>
        <span className="bento-duplicates__fate" aria-hidden="true">
          <BentoIcon icon={ArrowUpRight} size="xs" />
        </span>
      </Button>
    );
  }
  // Pinned copies always stay: nothing to choose.
  if (row.tab.pinned) {
    return (
      <div className="bento-duplicates__row bento-duplicates__copy" data-keep="">
        <span />
        <span className="bento-duplicates__text">{row.place}</span>
        <Fate keep />
      </div>
    );
  }
  const single = group.choice === 'single';
  return (
    <Button
      variant="ghost"
      size="sm"
      className="bento-duplicates__row bento-duplicates__copy"
      data-keep={row.keep ? '' : undefined}
      data-tab-id={row.tab.id}
      role={single ? 'radio' : undefined}
      aria-checked={single ? row.keep : undefined}
      aria-pressed={single ? undefined : row.keep}
      // One stop per single-choice group: the copy that stays.
      tabIndex={single && !row.keep ? -1 : undefined}
      aria-label={row.place}
      onActivate={() => onChoose(row.tab)}
    >
      <span />
      <span className="bento-duplicates__text">{row.place}</span>
      <Fate keep={row.keep} />
    </Button>
  );
}

function ReviewGroupView({
  group,
  groupRef,
  onChoose,
  onGo,
}: {
  group: ReviewGroup;
  groupRef: (element: HTMLElement | null) => void;
  onChoose: (group: ReviewGroup, tab: TabSnapshot) => void;
  /** Goes from this space's copy `sourceId` to the copy `copyId` in another space. */
  onGo: (sourceId: number, copyId: number) => void;
}) {
  const titleId = useId();
  const title = tabTitle(group.lead);
  const choose = (tab: TabSnapshot) => onChoose(group, tab);
  const go = (copyId: number) => onGo(group.lead.id, copyId);
  return (
    <section ref={groupRef} className="bento-duplicates__group" aria-labelledby={titleId}>
      <div className="bento-duplicates__row bento-duplicates__line">
        <Favicon src={group.lead.favIconUrl} className="bento-duplicates__favicon" />
        <span id={titleId} className="bento-duplicates__title">
          {title}
        </span>
        <span className="bento-duplicates__count">{group.rows.length}</span>
      </div>
      <div
        className="bento-duplicates__copies"
        role={group.choice === 'single' ? 'radiogroup' : 'group'}
        aria-label={group.choice === 'none' ? `Also open: ${title}` : `Copy to keep: ${title}`}
        onKeyDown={
          group.choice === 'single'
            ? (event) =>
                moveChoice(event, (tabId) => {
                  const tab = group.source?.tabs.find((copy) => copy.id === tabId);
                  if (tab) choose(tab);
                })
            : undefined
        }
      >
        {group.rows.map((row) => (
          <ReviewRowView
            key={
              row.kind === 'copy'
                ? `copy:${row.tab.id}`
                : row.kind === 'elsewhere'
                  ? `space:${row.workspace.id}`
                  : 'here'
            }
            group={group}
            row={row}
            onChoose={choose}
            onGo={go}
          />
        ))}
      </div>
    </section>
  );
}

export function DuplicatesView({ workspaceId, windowId }: DuplicatesViewProps) {
  const scope = useDuplicatesViewStore((s) => s.scope);
  const choices = useDuplicatesViewStore((s) => s.choices);
  const byId = useTabsStore((s) => s.byId);
  const options = useMemo(() => ({ keepIds: keepIdsFor(choices, byId) }), [choices, byId]);
  const groups = useDuplicateGroups(workspaceId, windowId, options);
  const tabIds = useWorkspaceTabIds(workspaceId, windowId);
  const folders = useWorkspaceFolders(workspaceId);
  const panels = usePanelsStore((s) => s.byWorkspace);
  const workspaces = useWorkspacesStore(
    useShallow((s) =>
      s.orderedIds.flatMap((id) => {
        const workspace = s.byId[id];
        return workspace && !workspace.private && id !== workspaceId ? [workspace] : [];
      }),
    ),
  );
  const cardsInset = useSidebarCardsStore((s) => s.inset);

  const reviewGroups = useMemo(() => {
    const folderNames = new Map(folders.map((folder) => [folder.id, folder.name]));
    return buildReviewGroups({
      groups,
      scope,
      sidebarTabs:
        scope === 'all'
          ? sidebarTabOrder(tabIds, byId, folders).flatMap((id) => byId[id] ?? [])
          : [],
      elsewhere:
        scope === 'all' ? copiesInOtherSpaces(byId, panels, workspaceId, windowId) : new Map(),
      workspaces,
      folderName: (id) => folderNames.get(id),
    });
  }, [byId, folders, groups, panels, scope, tabIds, windowId, workspaceId, workspaces]);
  const { closes, staysOpen } = closeTally(groups);

  const close = () => useDuplicatesViewStore.getState().closeView();
  const choose = (group: ReviewGroup, tab: TabSnapshot) => {
    if (!group.source) return;
    const { choices: current, setChoices } = useDuplicatesViewStore.getState();
    setChoices(chooseCopy(current, group.source, tab));
  };
  // Tools checks again that the copy still has the address before going there.
  const go = (sourceId: number, copyId: number) => {
    dispatch({ type: 'tab/goToCopy', sourceId, copyId });
    close();
  };
  const closeDuplicates = () => {
    const reviewed = closeGroups(groups);
    if (!workspaceId || reviewed.length === 0) return;
    const operationId = crypto.randomUUID();
    dispatch({ type: 'tabs/closeDuplicates', operationId, workspaceId, groups: reviewed });
    useDuplicatesViewStore.getState().closed(operationId);
  };

  // Opened at an address: that group at the top, its kept copy focused. Otherwise the back
  // control takes the focus, so Escape and the keyboard work at once.
  const backRef = useRef<HTMLButtonElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const groupElements = useRef(new Map<string, HTMLElement>());
  useLayoutEffect(() => {
    const focusUrl = useDuplicatesViewStore.getState().focusUrl;
    const target = focusUrl ? groupElements.current.get(focusUrl) : undefined;
    const scroller = scrollerRef.current;
    if (!target || !scroller) {
      backRef.current?.focus({ preventScroll: true });
      return;
    }
    // The groups' container is the offset parent; its top padding keeps the usual gap.
    scroller.scrollTop = target.offsetTop - parseFloat(getComputedStyle(scroller).paddingTop);
    const kept =
      target.querySelector<HTMLElement>('[role="radio"][aria-checked="true"]') ??
      target.querySelector<HTMLElement>('button');
    kept?.focus({ preventScroll: true });
  }, []);

  // Escape returns to the list wherever the focus is in the sidebar, except in a text field.
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable || target.closest('input, textarea, select'))
      ) {
        return;
      }
      event.preventDefault();
      useDuplicatesViewStore.getState().closeView();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <div className="bento-duplicates" style={{ paddingBlockEnd: cardsInset }}>
      <div className="bento-duplicates__head">
        <Button
          ref={backRef}
          variant="ghost"
          size="sm"
          className="bento-duplicates__back"
          aria-label="Back from duplicates"
          onActivate={close}
        >
          <BentoIcon icon={ChevronLeft} size="sm" />
          <span>Duplicates</span>
        </Button>
        <div className="bento-duplicates__scope" role="group" aria-label="Spaces to review">
          {SCOPES.map(({ id, label }) => (
            <Button
              key={id}
              variant="ghost"
              size="sm"
              className="bento-duplicates__scope-option"
              aria-pressed={scope === id}
              onActivate={() => useDuplicatesViewStore.getState().setScope(id)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      <div ref={scrollerRef} className="bento-duplicates__groups">
        {reviewGroups.length === 0 ? (
          <Text variant="body" size="xs" color="muted" className="bento-duplicates__empty">
            {scope === 'all'
              ? 'No tab here is open twice or in another space'
              : 'No tab is open twice in this space'}
          </Text>
        ) : (
          reviewGroups.map((group) => (
            <ReviewGroupView
              key={group.url}
              group={group}
              groupRef={(element) => {
                if (element) groupElements.current.set(group.url, element);
                else groupElements.current.delete(group.url);
              }}
              onChoose={choose}
              onGo={go}
            />
          ))
        )}
      </div>
      <div className="bento-duplicates__bar">
        {staysOpen > 0 && (
          <Text variant="body" size="xs" color="muted" className="bento-duplicates__limit">
            {staysOpenLabel(staysOpen)}
          </Text>
        )}
        <Button
          variant="primary"
          size="sm"
          className="bento-duplicates__close"
          disabled={closes === 0}
          onActivate={closeDuplicates}
        >
          {closeButtonLabel(closes)}
        </Button>
      </div>
    </div>
  );
}
