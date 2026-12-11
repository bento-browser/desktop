// The workspace mark of sidebar search results and tab rows: an icon or initial on the
// workspace's theme colour.

import { makeWorkspace } from '../../state/__fixtures__/workspaces';
import { WorkspaceMark } from './WorkspaceMark';

const WORKSPACES = [
  makeWorkspace({ id: 'w-default', name: 'Default theme' }),
  makeWorkspace({ id: 'w-work', name: 'Work', themeId: 'standard-amber-grove' }),
  makeWorkspace({ id: 'w-personal', name: 'personal', themeId: 'standard-wildflower' }),
  makeWorkspace({ id: 'w-emoji', name: 'Travel', icon: '🌴', themeId: 'standard-lagoon' }),
  makeWorkspace({ id: 'w-blank', name: '   ', themeId: 'standard-fern' }),
];

export const Marks = () => (
  <div style={{ display: 'flex', gap: 8, padding: 16, backgroundColor: 'var(--bento-brand-bg)' }}>
    {WORKSPACES.map((workspace) => (
      <WorkspaceMark key={workspace.id} workspace={workspace} />
    ))}
  </div>
);
Marks.storyName = 'Initial, lower-case name, emoji icon, blank name';
