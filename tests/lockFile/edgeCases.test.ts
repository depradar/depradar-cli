import fs from 'fs';
import path from 'path';
import { RelationshipType } from '@depradar/schema';
import PackageLockParser from '@/libs/lockFile/parsers/packageLockParser';
import PnpmLockParser from '@/libs/lockFile/parsers/pnpmLockParser';
import { LogLevel, Print } from '@/utils/print';
import { edgeStrings, FIXTURES_DIR } from './fixtures';

/**
 * Cases the generated fixtures cannot easily reach (out-of-date or damaged lockfiles, unusual
 * install modes, formats from future versions), using small lockfiles written for each case.
 */

let log: jest.SpyInstance;
beforeEach(() => {
  log = jest.spyOn(Print, 'log').mockImplementation(() => undefined);
});
afterEach(() => log.mockRestore());

const warnings = () =>
  log.mock.calls.filter(([, level]) => level === LogLevel.warn).map(([message]) => String(message));

const npmLock = (packages: Record<string, unknown>, lockfileVersion = 3) =>
  JSON.stringify({ name: 'project', lockfileVersion, packages });

describe('PackageLockParser', () => {
  const parser = new PackageLockParser();

  it('skips required peer dependencies that were not installed (legacy-peer-deps)', () => {
    const graph = parser.parse(
      npmLock({
        '': { dependencies: { plugin: '1.0.0' } },
        'node_modules/plugin': { version: '1.0.0', peerDependencies: { host: '^2.0.0' } },
      }),
    );
    expect(edgeStrings(graph)).toEqual(['(root) -> plugin@1.0.0 [dependency]']);
    expect(warnings()).toEqual([]);
  });

  it('warns about, rather than fails on, a dependency missing from an out-of-date lockfile', () => {
    const graph = parser.parse(
      npmLock({
        '': { dependencies: { a: '1.0.0', gone: '1.0.0' } },
        'node_modules/a': { version: '1.0.0', dependencies: { gone: '1.0.0' } },
      }),
    );
    expect(edgeStrings(graph)).toEqual(['(root) -> a@1.0.0 [dependency]']);
    expect(warnings()).toEqual([
      'gone is required by the project but missing from package-lock.json; the lockfile may be out of date',
      'gone is required by a@1.0.0 but missing from package-lock.json; the lockfile may be out of date',
    ]);
  });

  it('marks bundled dependencies', () => {
    const graph = parser.parse(
      npmLock({
        '': { dependencies: { a: '1.0.0' } },
        'node_modules/a': { version: '1.0.0', dependencies: { b: '^1.0.0' } },
        'node_modules/a/node_modules/b': { version: '1.2.0', inBundle: true },
      }),
    );
    expect(edgeStrings(graph)).toContain('a@1.0.0 -> b@1.2.0 [bundledDependency]');
  });

  it("attributes a file: directory dependency's dependencies to the project", () => {
    const graph = parser.parse(
      npmLock({
        '': { dependencies: { 'local-lib': 'file:../local-lib' } },
        '../local-lib': { name: 'local-lib', version: '0.1.0', dependencies: { ms: '^2.0.0' } },
        'node_modules/local-lib': { resolved: '../local-lib', link: true },
        'node_modules/ms': { version: '2.1.3' },
      }),
    );
    expect(edgeStrings(graph)).toEqual(['(root) -> ms@2.1.3 [dependency]']);
  });

  it('keeps the strongest relationship when a package is listed more than once', () => {
    const graph = parser.parse(
      npmLock({
        '': {
          dependencies: { react: '^19.0.0', fsevents: '2.3.3' },
          devDependencies: { react: '^19.0.0' },
          peerDependencies: { react: '^19.0.0' },
          optionalDependencies: { fsevents: '2.3.3' },
        },
        'node_modules/react': { version: '19.1.0' },
        'node_modules/fsevents': { version: '2.3.3', optional: true },
      }),
    );
    expect(edgeStrings(graph)).toEqual([
      '(root) -> fsevents@2.3.3 [optionalDependency]',
      '(root) -> react@19.1.0 [dependency]',
    ]);
  });

  it('infers the direct dependencies of a lockfileVersion 1 project without package.json', () => {
    const lock = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'basic/npm@6.14.18/package-lock.json'), 'utf8'));
    const graph = parser.parse(JSON.stringify(lock));
    const rootEdges = edgeStrings(graph).filter((e) => e.startsWith('(root)'));

    // finalhandler's ms@2.0.0 is nested, so the alias old-ms is the top-level ms@2.0.0 nothing requires
    expect(rootEdges).toEqual(
      expect.arrayContaining([
        '(root) -> @types/ms@2.1.0 [devDependency]',
        '(root) -> finalhandler@1.2.0 [dependency]',
        '(root) -> fsevents@2.3.3 [optionalDependency]',
        '(root) -> ms@2.0.0 [dependency]',
      ]),
    );
    // debug and ms are also required by other packages, so they cannot be told apart from transitive ones
    expect(rootEdges).not.toContain('(root) -> debug@4.4.1 [dependency]');
    expect(warnings()).toHaveLength(1);
  });

  it('returns an empty graph for a lockfile without packages', () => {
    expect(parser.parse(npmLock({}))).toEqual({ components: [], relationships: [] });
  });

  it('warns when the lockfile format is newer than it knows', () => {
    parser.parse(npmLock({ '': {} }, 4));
    expect(warnings()[0]).toMatch(/lockfileVersion 4 is newer/);
  });

  it('names the file in errors for invalid JSON and merge conflicts', () => {
    expect(() => new PackageLockParser('npm-shrinkwrap.json').parse('{ "packages": ')).toThrow(
      /^Could not parse npm-shrinkwrap.json/,
    );
    expect(() => parser.parse('{\n<<<<<<< HEAD\n  "a": 1\n=======\n  "a": 2\n>>>>>>> main\n}')).toThrow(
      'package-lock.json contains unresolved git merge conflicts',
    );
  });
});

describe('PnpmLockParser', () => {
  const parser = new PnpmLockParser();

  it('reads the project document when pnpm writes a separate config document first', () => {
    const graph = parser.parse(
      [
        '---',
        "lockfileVersion: '9.0'",
        'importers:',
        '  .:',
        '    configDependencies:',
        '      pnpm-plugin: { specifier: 1.0.0, version: 1.0.0 }',
        '---',
        "lockfileVersion: '9.0'",
        'importers:',
        '  .:',
        '    dependencies:',
        '      ms: { specifier: ^2.1.0, version: 2.1.3 }',
        'packages:',
        '  ms@2.1.3:',
        '    resolution: { integrity: sha512-x }',
        'snapshots:',
        '  ms@2.1.3: {}',
      ].join('\n'),
    );
    expect(edgeStrings(graph)).toEqual(['(root) -> ms@2.1.3 [dependency]']);
  });

  it('skips linked directories and warns about missing packages', () => {
    const graph = parser.parse(
      [
        "lockfileVersion: '9.0'",
        'importers:',
        '  .:',
        '    dependencies:',
        '      local: { specifier: link:../local, version: link:../local }',
        '      gone: { specifier: ^1.0.0, version: 1.0.0 }',
        '    optionalDependencies:',
        '      maybe: { specifier: ^1.0.0, version: 1.0.0 }',
        'packages: {}',
        'snapshots: {}',
      ].join('\n'),
    );
    expect(graph).toEqual({ components: [], relationships: [] });
    expect(warnings()).toEqual([
      'gone@1.0.0 is required by the project but missing from pnpm-lock.yaml; the lockfile may be out of date',
    ]);
  });

  it('reads versions like 1.10 as strings, not numbers', () => {
    const graph = parser.parse(
      [
        "lockfileVersion: '9.0'",
        'importers:',
        '  .:',
        '    dependencies:',
        '      a: { specifier: 1.10, version: 1.10 }',
        'snapshots:',
        '  a@1.10: {}',
      ].join('\n'),
    );
    expect(graph.components.map((c) => c.id)).toEqual(['a@1.10']);
  });

  it('rejects malformed YAML and merge conflicts', () => {
    expect(() => parser.parse('importers:\n  .: [unclosed')).toThrow(/^Could not parse pnpm-lock.yaml/);
    expect(() => parser.parse("lockfileVersion: '9.0'\n<<<<<<< HEAD\n>>>>>>> main\n")).toThrow(/merge conflicts/);
  });
});

it('relationship types used by the parsers are all known to the schema', () => {
  expect(Object.values(RelationshipType)).toEqual(
    expect.arrayContaining([
      'dependency',
      'devDependency',
      'optionalDependency',
      'peerDependency',
      'bundledDependency',
    ]),
  );
});
