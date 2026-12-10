import { useState } from 'react';
import { Text } from '@muxui/react';

import { WorkspaceIconField } from './WorkspaceIconPicker';
import { Column, Row } from '../primitives';

function StoryFrame({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ width: 320, padding: 'var(--muxui-reference-dimension-space-m)', background: 'var(--muxui-semantic-color-neutral-5)' }}>
      {children}
    </div>
  );
}

function StatefulField({
  name,
  initialValue,
  fallback,
}: {
  name: string;
  initialValue?: string | undefined;
  fallback: string;
}) {
  const [value, setValue] = useState<string | undefined>(initialValue);
  return (
    <Row gap="s" align="center">
      <WorkspaceIconField
        workspaceName={name}
        value={value}
        fallback={fallback}
        onIconChange={setValue}
      />
      <Text variant="body" size="sm">
        {name}
      </Text>
    </Row>
  );
}

export const Fallback = () => (
  <StoryFrame>
    <StatefulField name="Research" fallback="R" />
  </StoryFrame>
);

export const Emoji = () => (
  <StoryFrame>
    <StatefulField name="Travel" initialValue="✈️" fallback="T" />
  </StoryFrame>
);

export const StateMatrix = () => (
  <StoryFrame>
    <Column gap="s">
      <StatefulField name="Fallback" fallback="F" />
      <StatefulField name="Emoji" initialValue="🚀" fallback="E" />
    </Column>
  </StoryFrame>
);

StateMatrix.storyName = 'Icon field states';
