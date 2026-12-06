// A workspace as a favicon-sized square: its icon or initial on its theme colour. Sidebar search
// results, tab rows (other spaces with the same address) and the duplicates view show it.

import type { CSSProperties } from 'react';
import type { Workspace } from '@shared/protocol';
import { getThemeMeta } from '../../theme/presets';
import './WorkspaceMark.css';

type MarkedWorkspace = Pick<Workspace, 'name' | 'icon' | 'themeId'>;

/** The character a workspace mark shows: the workspace's icon, else its initial. */
export function workspaceMarkGlyph(workspace: Pick<Workspace, 'name' | 'icon'>): string {
  return workspace.icon || workspace.name.trim().slice(0, 1).toUpperCase() || '?';
}

/** The fill of a workspace mark: the brand colour of the workspace's theme. */
export function workspaceMarkColor(workspace: Pick<Workspace, 'themeId'>): string {
  return getThemeMeta(workspace.themeId).brand60;
}

/** Decorative: the control or text around it names the workspace. */
export function WorkspaceMark({ workspace }: { workspace: MarkedWorkspace }) {
  return (
    <span
      className="bento-workspace-mark"
      aria-hidden="true"
      style={{ '--bento-workspace-mark-color': workspaceMarkColor(workspace) } as CSSProperties}
    >
      {workspaceMarkGlyph(workspace)}
    </span>
  );
}
