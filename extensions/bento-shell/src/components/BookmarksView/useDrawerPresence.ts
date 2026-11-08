// Keeps the open-tabs drawer mounted while it plays its exit (a dismiss-role fade and slide), so
// closing it is not an abrupt unmount.

import { useLayoutEffect, useRef, useState } from 'react';

import { afterMotion } from '../../motion/afterMotion';

export function useDrawerPresence(open: boolean) {
  const ref = useRef<HTMLElement>(null);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const exiting = !open && mounted;
  useLayoutEffect(() => {
    if (!exiting) return;
    const drawer = ref.current;
    if (!drawer) {
      setMounted(false);
      return;
    }
    return afterMotion(drawer, { animations: ['bento-bookmarks-drawer-out'] }, () =>
      setMounted(false),
    );
  }, [exiting]);
  return { mounted, exiting, ref };
}
