// For the tests that run an experiment's api.js under Node: the globals the real ext-*.js sandbox
// has, and a loader that stops Node's own globals from standing in for missing ones.
//
// Firefox runs every experiment API script in one sandbox (ExtensionCommon's _createExtGlobal in
// toolkit/components/extensions/ExtensionCommon.sys.mjs): ECMAScript built-ins, the names below,
// and what a script imports itself (Cu.importGlobalProperties, XPCOMUtils.defineLazyGlobalGetters).
// No URL, TextDecoder, fetch, structuredClone, atob or timers. Under Node those all exist, so a
// script that uses one passes its tests and fails in the browser, often inside a catch that turns
// the ReferenceError into a polite refusal. `loadExperiment` passes a recording stand-in for every
// such name, and `takeMissingGlobals` lists the ones touched; experimentGlobals.test.ts also checks
// every api.js statically, which covers the paths no test runs.
import globals from 'globals';

/** The sandbox's own globals besides the ECMAScript built-ins. */
export const SANDBOX_GLOBALS = [
  // wantGlobalProperties, and what every system-principal sandbox has.
  'ChromeUtils',
  'Components',
  'dump',
  'debug',
  // Object.assign in _createExtGlobal.
  'global',
  'AppConstants',
  'Cc',
  'ChromeWorker',
  'Ci',
  'Cr',
  'Cu',
  'ExtensionAPI',
  'ExtensionAPIPersistent',
  'ExtensionCommon',
  'FileReader',
  'Glean',
  'GleanPings',
  'IOUtils',
  'L10nFileSource',
  'L10nRegistry',
  'MatchGlob',
  'MatchPattern',
  'MatchPatternSet',
  'OffscreenCanvas',
  'PathUtils',
  'Services',
  'StructuredCloneHolder',
  'WebExtensionPolicy',
  'XPCOMUtils',
  'extensions',
  // Lazy getters it defines.
  'console',
  'ExtensionUtils',
] as const;

const allowed = new Set<string>([...Object.keys(globals.builtin), ...SANDBOX_GLOBALS]);
const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const touched = new Set<string>();

/** The Node globals the sandbox lacks, each touched one recorded, then failing as it would there. */
function missingGlobal(name: string): unknown {
  const touch = (): never => {
    touched.add(name);
    throw new ReferenceError(`${name} is not defined (not in the experiment sandbox)`);
  };
  return new Proxy(function missing() {}, { get: touch, apply: touch, construct: touch });
}

/** Names `source` imports into the sandbox itself with Cu.importGlobalProperties([...]). */
export function importedGlobals(source: string): string[] {
  return [...source.matchAll(/Cu\.importGlobalProperties\(\[([^\]]*)\]\)/g)].flatMap((match) =>
    [...match[1]!.matchAll(/['"]([\w$]+)['"]/g)].map((name) => name[1]!),
  );
}

/**
 * Runs an experiment's source with `provided` as its globals (the fakes a test builds). Every other
 * Node global the sandbox lacks is a stand-in that records the touch: `takeMissingGlobals` then
 * names it even when the script caught the error.
 */
export function loadExperiment(source: string, provided: Record<string, unknown>): void {
  const imported = new Set(importedGlobals(source));
  const scope: Record<string, unknown> = { ...provided };
  for (const name of Object.getOwnPropertyNames(globalThis)) {
    if (!IDENTIFIER.test(name) || allowed.has(name) || name in scope) continue;
    // A name the script imports itself is real there; Node's stands in for it.
    scope[name] = imported.has(name)
      ? (globalThis as Record<string, unknown>)[name]
      : missingGlobal(name);
  }
  new Function(...Object.keys(scope), source)(...Object.values(scope));
}

/** The XPCOMUtils.defineLazyGlobalGetters stand-in: Node's global under each name. */
export const fakeXPCOMUtils = {
  defineLazyGlobalGetters(target: object, names: string[]) {
    for (const name of names) {
      Object.defineProperty(target, name, {
        configurable: true,
        get: () => (globalThis as Record<string, unknown>)[name],
      });
    }
  },
};

/** The missing globals experiment code touched since the last call, sorted. */
export function takeMissingGlobals(): string[] {
  const names = [...touched].sort();
  touched.clear();
  return names;
}
