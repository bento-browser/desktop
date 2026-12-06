// The quiet line after the last tab while this space has duplicates: "N duplicates" and Review,
// one row with the ordinary row hover. Activating it opens the duplicates view.

import type { CSSProperties } from 'react';
import { Button } from '@muxui/react';
import Copy from 'lucide-react/dist/esm/icons/copy';
import { BentoIcon } from '../primitives';
import { duplicatesLabel } from './reviewModel';
import './DuplicatesView.css';

export function DuplicatesLine({
  count,
  onOpen,
  style,
}: {
  /** How many tabs closing the duplicates would close by default. */
  count: number;
  onOpen: () => void;
  style?: CSSProperties;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      className="bento-duplicates__row bento-duplicates-line"
      style={style}
      onActivate={onOpen}
    >
      <BentoIcon icon={Copy} size="sm" className="bento-duplicates-line__icon" />
      <span className="bento-duplicates__text">{duplicatesLabel(count)}</span>
      <span className="bento-duplicates-line__review">Review</span>
    </Button>
  );
}
