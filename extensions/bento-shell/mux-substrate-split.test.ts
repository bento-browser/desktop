import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitSubstrate } from './mux-substrate-split';

const source = [
  "import { createElement } from 'react';",
  "import * as RAC from 'react-aria-components';",
  'function withMuxState(component, element) { return component; }',
  "const itemTag = (props) => (props.href ? 'a' : 'div');",
  '/** @internal */',
  "export const AriaTree = /*#__PURE__*/ withMuxState(RAC.Tree, 'div');",
  'export const AriaMenuItem = /*#__PURE__*/ withMuxState(RAC.MenuItem, itemTag);',
].join('\n');

describe('splitSubstrate', () => {
  it('gives each wrapper its own module and keeps the original id as a re-export barrel', () => {
    const parts = splitSubstrate(source)!;
    expect(parts.barrel).toBe(
      [
        "export { AriaTree } from './substrate.js?mux-substrate=AriaTree';",
        "export { AriaMenuItem } from './substrate.js?mux-substrate=AriaMenuItem';",
      ].join('\n'),
    );
    expect(parts.helpers).not.toContain('AriaTree');
    expect(parts.helpers).toContain('export { withMuxState, itemTag };');
    expect(parts.wrappers.get('AriaTree')).toBe(
      [
        "import { createElement } from 'react';",
        "import * as RAC from 'react-aria-components';",
        "import { withMuxState, itemTag } from './substrate.js?mux-substrate=helpers';",
        "export const AriaTree = /*#__PURE__*/ withMuxState(RAC.Tree, 'div');",
        '',
      ].join('\n'),
    );
  });

  it('leaves a file with another export or no wrappers alone', () => {
    expect(splitSubstrate(`${source}\nexport function other() {}`)).toBeUndefined();
    expect(splitSubstrate("import x from 'y';\nexport const value = 1;")).toBeUndefined();
  });

  it('splits the installed Mux substrate, so a reshaped release fails here, not in bundle size', () => {
    const index = createRequire(import.meta.url).resolve('@muxui/react');
    const installed = readFileSync(join(dirname(index), 'substrate.js'), 'utf8');
    const parts = splitSubstrate(installed);
    expect(parts?.wrappers.size).toBe(installed.match(/^export /gm)?.length);
  });
});
