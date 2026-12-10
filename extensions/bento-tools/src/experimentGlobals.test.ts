import { describe, expect, it } from 'vitest';
import { Linter } from 'eslint';
import externalSessions from '../experiments/bento-external-sessions/api.js?raw';
import places from '../experiments/bento-places/api.js?raw';
import privacy from '../experiments/bento-privacy/api.js?raw';
import tabState from '../experiments/bento-tab-state/api.js?raw';
import { importedGlobals, SANDBOX_GLOBALS } from './experimentSandbox';

// Every name an experiment's api.js reads must exist in the sandbox Firefox runs it in: the
// ECMAScript built-ins, the sandbox's own globals, and what the file imports itself. A file's
// `/* globals */` comment is ignored, so it cannot vouch for a name the sandbox lacks. This covers
// the code no test runs, which experimentSandbox's runtime check cannot.

/** The names `source` reads that the sandbox would not have. */
function undefinedNames(source: string): string[] {
  const sandbox = Object.fromEntries(
    [...SANDBOX_GLOBALS, ...importedGlobals(source)].map((name) => [name, 'readonly' as const]),
  );
  const messages = new Linter().verify(source, {
    languageOptions: { ecmaVersion: 'latest', sourceType: 'script', globals: sandbox },
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'off' },
    rules: { 'no-undef': 'error' },
  });
  // A parse error has no rule; a `/* globals */` comment that noInlineConfig ignores is a warning.
  return messages
    .filter((message) => message.ruleId === 'no-undef' || message.fatal)
    .map((message) => `line ${message.line}: ${message.message}`);
}

describe('experiment globals', () => {
  it.each([
    ['bento-external-sessions', externalSessions],
    ['bento-places', places],
    ['bento-privacy', privacy],
    ['bento-tab-state', tabState],
  ])('%s reads only what its sandbox has', (_name, source) => {
    expect(undefinedNames(source)).toEqual([]);
  });

  it('finds a web global the sandbox lacks, and accepts one the file imports', () => {
    expect(undefinedNames("(function () { return new URL('https://a.test/'); })();")).toEqual([
      "line 1: 'URL' is not defined.",
    ]);
    expect(
      undefinedNames("Cu.importGlobalProperties(['URL']);\nnew URL('https://a.test/');"),
    ).toEqual([]);
  });
});
