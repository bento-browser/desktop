// Keeps a panel mounted while it plays its exit animation (a dismiss-role fade and slide), so
// closing it is not an abrupt unmount: the open tabs drawer and the selection bar.

import { useLayoutEffect, useRef, useState } from 'react';

import { afterMotion } from '../../motion/afterMotion';

/** `exitAnimation` names the keyframes the element plays while `exiting`. */
export function usePresence<T extends HTMLElement = HTMLElement>(open: boolean, exitAnimation: string) {
  const ref = useRef<T>(null);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  const exiting = !open && mounted;
  useLayoutEffect(() => {
    if (!exiting) return;
    const element = ref.current;
    if (!element) {
      setMounted(false);
      return;
    }
    return afterMotion(element, { animations: [exitAnimation] }, () => setMounted(false));
  }, [exiting, exitAnimation]);
  return { mounted, exiting, ref };
}
