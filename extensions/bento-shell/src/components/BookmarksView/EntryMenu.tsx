// A triggered menu whose items are a `MenuEntry` list: the header's Sort and New, the footer's
// "...", and the inspector's folder picker. The trigger is the public `Menu.Trigger` (a native
// button), styled by the caller's class.

import type { ReactNode } from 'react';
import { Menu } from '@muxui/react';

import { EntryList } from './EntryList';
import type { MenuEntry } from './menuEntries';

export interface EntryMenuProps {
  /** Names the trigger and the list for assistive technology. */
  label: string;
  entries: readonly MenuEntry[];
  /** The trigger's content. */
  children: ReactNode;
  className?: string;
  placement?: 'bottom-start' | 'bottom-end' | 'top-start';
  disabled?: boolean;
  title?: string;
}

export function EntryMenu({
  label,
  entries,
  children,
  className = 'bento-bookmarks__menu-button',
  placement = 'bottom-start',
  disabled,
  title,
}: EntryMenuProps) {
  return (
    <Menu.Root disabled={disabled}>
      <Menu.Trigger className={className} aria-label={label} title={title}>
        {children}
      </Menu.Trigger>
      <Menu.Popup placement={placement} offset={4}>
        <Menu.List aria-label={label}>
          <EntryList entries={entries} />
        </Menu.List>
      </Menu.Popup>
    </Menu.Root>
  );
}
