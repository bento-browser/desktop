// How many other-space marks a tab row shows before the rest collapse into "+N".

/** Space marks a row shows before the rest collapse into "+N". */
export const MAX_SPACE_MARKS = 2;

/** The marks a row shows and how many more spaces the "+N" stands for. */
export function splitSpaceMarks<T>(spaces: readonly T[]): { shown: T[]; more: number } {
  return {
    shown: spaces.slice(0, MAX_SPACE_MARKS),
    more: Math.max(0, spaces.length - MAX_SPACE_MARKS),
  };
}
