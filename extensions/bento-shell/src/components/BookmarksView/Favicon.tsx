// A page's icon, or a globe when Firefox has none or the image does not load. `large` is the
// grid tile's size.

import { useState } from 'react';
import Globe from 'lucide-react/dist/esm/icons/globe';

import { BentoIcon } from '../primitives';

export function Favicon({ src, large = false }: { src?: string | null; large?: boolean }) {
  // The failure belongs to the address that failed, so a new address is tried again.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const size = large ? 'lg' : 'sm';
  if (!src || failedSrc === src) {
    return (
      <span
        className="bento-bookmarks__favicon bento-bookmarks__favicon--fallback"
        data-size={size}
      >
        <BentoIcon icon={Globe} size={large ? 'md' : 'sm'} />
      </span>
    );
  }
  return (
    <img
      className="bento-bookmarks__favicon"
      data-size={size}
      src={src}
      alt=""
      draggable={false}
      onError={() => setFailedSrc(src)}
    />
  );
}
