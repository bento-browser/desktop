// Keep each Mux React Aria wrapper out of documents that never render it.
//
// Mux's generated substrate.js defines every `Aria*` wrapper (`AriaTree`, `AriaTag`, ...) in
// one module, and every Mux component imports it. Rollup cannot split a module, so once any
// entry uses a wrapper, the substrate keeps that wrapper's statement and, with it, a static
// dependency on the React Aria component behind it. The substrate sits in the chunk every
// entry loads, so the bookmarks manager's Tree and TagGroup (and their grid, tag and tree
// hooks) would load in the palette, menus and tooltip too.
//
// This plugin splits the module at build time, with no copy and no second instance:
//   - substrate.js?mux-substrate=helpers holds the original module minus the wrappers, with
//     its top-level helpers exported;
//   - substrate.js?mux-substrate=<AriaName> holds one wrapper each;
//   - substrate.js itself becomes a re-export barrel, so Mux's imports resolve unchanged.
// Each wrapper module then belongs to the entries that use that wrapper, and so does the
// React Aria code it reaches.
//
// The split applies only when the file has the expected shape: one-line
// `export const Aria* = ...;` statements and no other export. Otherwise (a Mux release that
// reshapes the file, or a local Mux checkout at another path) the plugin leaves it alone.

import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const SUBSTRATE_PATH = /\/@muxui\/react\/generated\/substrate\.js$/;
const QUERY = 'mux-substrate';
const HELPERS = 'helpers';

const WRAPPER = /^export const (Aria\w+) = [^\n]*;$/gm;
const IMPORT = /^import [^\n]*;$/gm;
const TOP_LEVEL_HELPER = /^(?:function|const|let) (\w+)/gm;

export interface SubstrateParts {
  barrel: string;
  helpers: string;
  wrappers: Map<string, string>;
}

/** Splits substrate.js source into its parts, or returns undefined when its shape is not the expected one. */
export function splitSubstrate(source: string): SubstrateParts | undefined {
  const fileName = 'substrate.js';
  const statements = [...source.matchAll(WRAPPER)];
  if (statements.length === 0) return undefined;

  const helpers = statements.reduce((rest, [line]) => rest.replace(line, ''), source);
  if (/^export\b/m.test(helpers)) return undefined;

  const helperNames = [...helpers.matchAll(TOP_LEVEL_HELPER)].map(([, name]) => name!);
  const imports = (source.match(IMPORT) ?? []).join('\n');
  const helperImport = `import { ${helperNames.join(', ')} } from './${fileName}?${QUERY}=${HELPERS}';`;

  const wrappers = new Map<string, string>();
  for (const [line, name] of statements) {
    wrappers.set(name!, `${imports}\n${helperImport}\n${line}\n`);
  }

  return {
    barrel: [...wrappers.keys()]
      .map((name) => `export { ${name} } from './${fileName}?${QUERY}=${name}';`)
      .join('\n'),
    helpers: `${helpers}\nexport { ${helperNames.join(', ')} };\n`,
    wrappers,
  };
}

export function muxSubstrateSplit(): Plugin {
  const parts = new Map<string, SubstrateParts | undefined>();
  const partsOf = (file: string) => {
    if (!parts.has(file)) parts.set(file, splitSubstrate(readFileSync(file, 'utf8')));
    return parts.get(file);
  };

  return {
    name: 'bento-mux-substrate-split',
    apply: 'build',
    load(id) {
      const [file = '', query = ''] = id.split('?');
      if (!SUBSTRATE_PATH.test(file)) return null;
      const split = partsOf(file);
      if (!split) return null;

      const part = new URLSearchParams(query).get(QUERY);
      const code =
        part === null ? split.barrel : part === HELPERS ? split.helpers : split.wrappers.get(part);
      if (code === undefined) this.error(`Unknown Mux substrate part: ${id}`);
      return { code, moduleSideEffects: false };
    },
  };
}
