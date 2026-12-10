// The header strip: Back to browser, the breadcrumb of the shown place with its item count (or,
// while a tag filter is on, the filter as one removable tag with its result count), the search
// field, the Grid and List toggle, the Sort menu (the Library's keys and directions, saved for every
// folder), the New menu and, in a narrow window, the Info toggle that opens the inspector.
// Presentational.

import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from 'react';
import { Button, SearchField, Text, ToggleButton, ToggleButtonGroup } from '@muxui/react';
import type { BookmarksSort } from '@shared/protocol';
import ArrowDown from 'lucide-react/dist/esm/icons/arrow-down';
import ArrowUp from 'lucide-react/dist/esm/icons/arrow-up';
import ArrowUpDown from 'lucide-react/dist/esm/icons/arrow-up-down';
import ChevronDown from 'lucide-react/dist/esm/icons/chevron-down';
import ChevronLeft from 'lucide-react/dist/esm/icons/chevron-left';
import Info from 'lucide-react/dist/esm/icons/info';
import LayoutGrid from 'lucide-react/dist/esm/icons/layout-grid';
import List from 'lucide-react/dist/esm/icons/list';
import Plus from 'lucide-react/dist/esm/icons/plus';

import { BentoIcon } from '../primitives';
import { EntryMenu } from './EntryMenu';
import { sortEntries, type MenuEntry } from './menuEntries';
import type { Crumb } from './model';
import { SORT_LABELS, sortLabel } from './sortModel';
import { TagFilter } from './Tags';
import type { Location, ViewLayout } from './types';

export interface HeaderProps {
  crumbs: readonly Crumb[];
  /** "7 items", "12 results". */
  summary: string;
  /** The tag filter, if one is on: shown in place of the breadcrumb. */
  tag: string | null;
  onClearTag: () => void;
  query: string;
  searchRef: RefObject<HTMLInputElement | null>;
  layout: ViewLayout;
  sort: BookmarksSort;
  newEntries: readonly MenuEntry[];
  canCreate: boolean;
  inspectorOpen: boolean;
  onBack: () => void;
  onNavigate: (location: Location) => void;
  onQuery: (query: string) => void;
  /** Down, or Enter, in the search field: continue in the results. */
  onSearchDown: () => void;
  onLayout: (layout: ViewLayout) => void;
  onSort: (sort: BookmarksSort) => void;
  onToggleInspector: () => void;
}

/** The Sort button's icon: the direction of a sort, or both arrows for the manual order. */
const sortIcon = (sort: BookmarksSort) =>
  sort.key === 'manual' ? ArrowUpDown : sort.direction === 'ascending' ? ArrowUp : ArrowDown;

/** Closes the view. Also the only control of the busy view before the first snapshot. */
export function BackButton({ onBack }: { onBack: () => void }) {
  return (
    <Button variant="ghost" size="sm" className="bento-bookmarks__back" title="Back to browser" aria-label="Back to browser" onActivate={onBack}>
      <BentoIcon icon={ChevronLeft} size="sm" />
      <span className="bento-bookmarks__back-label">Back to browser</span>
    </Button>
  );
}

export function Header(props: HeaderProps) {
  const { crumbs, query, layout, sort, inspectorOpen } = props;

  const onSearchKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && query !== '') {
      // The first Esc empties the search; closing the view is the next one.
      event.preventDefault();
      event.stopPropagation();
      props.onQuery('');
    } else if (event.key === 'ArrowDown' || (event.key === 'Enter' && query.trim() !== '')) {
      event.preventDefault();
      props.onSearchDown();
    }
  };

  return (
    <header className="bento-bookmarks__header">
      <BackButton onBack={props.onBack} />
      <nav className="bento-bookmarks__crumbs" aria-label="Location">
        {props.tag !== null ? (
          <TagFilter name={props.tag} count={props.summary} onRemove={props.onClearTag} />
        ) : (
          <>
            {crumbs.map((crumb, index) => (
              <span key={`${index}:${crumb.label}`} className="bento-bookmarks__crumb">
                {index > 0 ? (
                  <Text
                    variant="body"
                    size="sm"
                    color="muted"
                    aria-hidden="true"
                    className="bento-bookmarks__crumb-separator"
                  >
                    {'›'}
                  </Text>
                ) : null}
                {crumb.location ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onActivate={() => crumb.location && props.onNavigate(crumb.location)}
                  >
                    {crumb.label}
                  </Button>
                ) : (
                  <Text as="h1" variant="label" size="md" truncate>
                    {crumb.label}
                  </Text>
                )}
              </span>
            ))}
            <Text variant="body" size="sm" color="muted" className="bento-bookmarks__summary">
              {props.summary}
            </Text>
          </>
        )}
      </nav>
      <SearchField
        className="bento-bookmarks__search"
        aria-label="Search bookmarks"
        value={query}
        onChange={props.onQuery}
        inputRef={props.searchRef}
        placeholder="Search bookmarks"
        inputProps={{ onKeyDown: onSearchKeyDown }}
      />
      <ToggleButtonGroup
        size="sm"
        aria-label="View"
        selectionMode="single"
        disallowEmptySelection
        selectedIds={[layout]}
        onSelectionChange={(ids) => {
          const next = ids[0];
          if (next === 'grid' || next === 'list') props.onLayout(next);
        }}
      >
        <ToggleButton id="grid" aria-label="Grid">
          <BentoIcon icon={LayoutGrid} size="sm" />
          <span className="bento-bookmarks__narrow-hidden">Grid</span>
        </ToggleButton>
        <ToggleButton id="list" aria-label="List">
          <BentoIcon icon={List} size="sm" />
          <span className="bento-bookmarks__narrow-hidden">List</span>
        </ToggleButton>
      </ToggleButtonGroup>
      <EntryMenu label={sortLabel(sort)} entries={sortEntries(sort, props.onSort)}>
        <BentoIcon icon={sortIcon(sort)} size="sm" />
        <span className="bento-bookmarks__narrow-hidden">{`Sort: ${SORT_LABELS[sort.key]}`}</span>
        <BentoIcon icon={ChevronDown} size="xs" />
      </EntryMenu>
      <EntryMenu
        label="New"
        className="bento-bookmarks__menu-button bento-bookmarks__menu-button--primary"
        entries={props.newEntries}
        disabled={!props.canCreate}
      >
        <BentoIcon icon={Plus} size="sm" />
        New
        <BentoIcon icon={ChevronDown} size="xs" />
      </EntryMenu>
      <ToggleButton
        size="sm"
        className="bento-bookmarks__info-toggle"
        selected={inspectorOpen}
        onChange={props.onToggleInspector}
      >
        <BentoIcon icon={Info} size="sm" />
        Info
      </ToggleButton>
    </header>
  );
}
