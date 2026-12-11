// The glyph of a folder. Each of Firefox's four roots has its own, so they read apart from the
// folders inside them; every other folder is a folder.

import type { LucideIcon } from 'lucide-react/dist/lucide-react';
import Folder from 'lucide-react/dist/esm/icons/folder';
import Inbox from 'lucide-react/dist/esm/icons/inbox';
import Menu from 'lucide-react/dist/esm/icons/menu';
import PanelTop from 'lucide-react/dist/esm/icons/panel-top';
import Smartphone from 'lucide-react/dist/esm/icons/smartphone';

import type { Roots } from './types';

export function folderIcon(roots: Roots, guid: string): LucideIcon {
  switch (guid) {
    case roots.toolbar:
      return PanelTop;
    case roots.menu:
      return Menu;
    case roots.unfiled:
      return Inbox;
    case roots.mobile:
      return Smartphone;
    default:
      return Folder;
  }
}
