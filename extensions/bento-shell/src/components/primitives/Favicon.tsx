// A site's favicon, or a globe when it has none or it does not load. The owner passes its own
// block class: the image gets `className`, the globe `className` and `className--fallback`.

import { useState } from 'react';
import Globe from 'lucide-react/dist/esm/icons/globe';

import { BentoIcon } from './BentoIcon';

export function Favicon({ src, className }: { src?: string; className: string }) {
  // Keyed by address, so a tab whose favicon changes tries the new one.
  const [failedSrc, setFailedSrc] = useState<string>();
  if (!src || failedSrc === src) {
    return (
      <span className={`${className} ${className}--fallback`}>
        <BentoIcon icon={Globe} size="sm" />
      </span>
    );
  }
  return (
    <img
      className={className}
      src={src}
      alt=""
      draggable={false}
      onError={() => setFailedSrc(src)}
    />
  );
}
