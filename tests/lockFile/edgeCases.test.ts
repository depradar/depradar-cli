import fs from 'fs';
import os from 'os';
import path from 'path';
import { RelationshipType } from '@depradar/schema';
import PackageLockParser from '@/libs/languages/javascript/parsers/packageLockParser';
import PnpmLockParser from '@/libs/languages/javascript/parsers/pnpmLockParser';
import YarnLockParser, {
  parseClassicSyntax,
  parseResolutions,
} from '@/libs/languages/javascript/parsers/yarnLockParser';
import BunLockParser, { parseJsonWithTrailingCommas } from '@/libs/languages/javascript/parsers/bunLockParser';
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

function tempProject(files: Record<string, unknown>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-test-'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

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
    expect(parser.parse(npmLock({}))).toEqual({ packages: [], relationships: [] });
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
    expect(graph).toEqual({ packages: [], relationships: [] });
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
    expect(graph.packages.map((c) => c.id)).toEqual(['a@1.10']);
  });

  it('rejects malformed YAML and merge conflicts', () => {
    expect(() => parser.parse('importers:\n  .: [unclosed')).toThrow(/^Could not parse pnpm-lock.yaml/);
    expect(() => parser.parse("lockfileVersion: '9.0'\n<<<<<<< HEAD\n>>>>>>> main\n")).toThrow(/merge conflicts/);
  });
});

describe('YarnLockParser', () => {
  const parser = new YarnLockParser();

  it('parses the yarn v1 syntax: quoted keys, several descriptors per entry, comments and CRLF', () => {
    const parsed = parseClassicSyntax(
      [
        '# yarn lockfile v1',
        '',
        '"@scope/a@^1.0.0", "@scope/a@^1.1.0":',
        '  version "1.2.0"',
        '  dependencies:',
        '    b "~2.0.0"',
        '    "@scope/c" "npm:real@1.0.0"',
        '',
        'b@~2.0.0:',
        '  version "2.0.1"',
        '  resolved "https://example.com/b.tgz#sha"',
      ].join('\r\n'),
    );
    expect(parsed).toEqual({
      '"@scope/a@^1.0.0", "@scope/a@^1.1.0"': {
        version: '1.2.0',
        dependencies: { b: '~2.0.0', '@scope/c': 'npm:real@1.0.0' },
      },
      'b@~2.0.0': { version: '2.0.1', resolved: 'https://example.com/b.tgz#sha' },
    });
  });

  it('infers direct dependencies for a yarn v1 lockfile without package.json', () => {
    const content = fs.readFileSync(path.join(FIXTURES_DIR, 'workspaces/yarn@1.22.22/yarn.lock'), 'utf8');
    const rootEdges = edgeStrings(parser.parse(content)).filter((e) => e.startsWith('(root)'));
    expect(rootEdges).toEqual([
      '(root) -> @types/ms@2.1.0 [dependency]',
      '(root) -> debug@4.4.1 [dependency]',
      '(root) -> ms@2.0.0 [dependency]',
      // ms@2.1.3 is missing: debug depends on it too, so it cannot be told apart from a transitive one
      '(root) -> react@19.1.0 [dependency]',
      '(root) -> use-sync-external-store@1.5.0 [dependency]',
    ]);
    expect(warnings()).toHaveLength(1);
  });

  it('falls back to the lockfile alone for yarn berry without package.json', () => {
    const content = fs.readFileSync(path.join(FIXTURES_DIR, 'basic/yarn@4.18.1/yarn.lock'), 'utf8');
    const edges = edgeStrings(parser.parse(content));
    // Optional is recorded in dependenciesMeta; dev is not recorded at all.
    expect(edges).toContain('(root) -> fsevents@2.3.3 [optionalDependency]');
    expect(edges).toContain('(root) -> @types/ms@2.1.0 [dependency]');
  });

  it('resolves a yarn berry peer dependency from each parent that provides it', () => {
    const entry = (name: string, version: string, extra: string[] = []) => [
      `"${name}@npm:${version}":`,
      `  version: ${version}`,
      `  resolution: "${name}@npm:${version}"`,
      ...extra,
      '',
    ];
    const graph = parser.parse(
      [
        '__metadata:',
        '  version: 8',
        '',
        '"app@workspace:.":',
        '  version: 0.0.0-use.local',
        '  resolution: "app@workspace:."',
        '  dependencies:',
        '    old-host: "npm:1.0.0"',
        '    new-host: "npm:1.0.0"',
        '',
        ...entry('old-host', '1.0.0', ['  dependencies:', '    react: "npm:17.0.2"', '    plugin: "npm:1.0.0"']),
        ...entry('new-host', '1.0.0', ['  dependencies:', '    react: "npm:18.3.1"', '    plugin: "npm:1.0.0"']),
        ...entry('plugin', '1.0.0', ['  peerDependencies:', '    react: "*"']),
        ...entry('react', '17.0.2'),
        ...entry('react', '18.3.1'),
      ].join('\n'),
    );
    expect(edgeStrings(graph)).toEqual(
      expect.arrayContaining([
        'plugin@1.0.0 -> react@17.0.2 [peerDependency]',
        'plugin@1.0.0 -> react@18.3.1 [peerDependency]',
      ]),
    );
  });

  it('warns when a dependency in package.json is missing from yarn.lock', () => {
    const dir = tempProject({
      'package.json': { dependencies: { ms: '2.1.3', gone: '^1.0.0' }, optionalDependencies: { maybe: '^1.0.0' } },
    });
    const graph = parser.parse('# yarn lockfile v1\n\nms@2.1.3:\n  version "2.1.3"\n', { projectDir: dir });
    expect(edgeStrings(graph)).toEqual(['(root) -> ms@2.1.3 [dependency]']);
    expect(warnings()).toEqual([
      'gone@^1.0.0 is required by the project but missing from yarn.lock; the lockfile may be out of date',
    ]);
  });

  it('rejects malformed lockfiles', () => {
    expect(() => parser.parse('# yarn lockfile v1\n\na@1:\n  version\n')).toThrow(/unexpected line 4/);
  });

  // Berry lockfiles of large monorepos, trimmed to the entries that show each case.

  const berryLock = (entries: Record<string, string[]>) =>
    [
      '__metadata:',
      '  version: 8',
      '',
      ...Object.entries(entries).flatMap(([key, lines]) => [`"${key}":`, ...lines.map((line) => `  ${line}`), '']),
    ].join('\n');
  const dependencyLines = (dependencies: Record<string, string>) =>
    Object.keys(dependencies).length === 0
      ? []
      : ['dependencies:', ...Object.entries(dependencies).map(([dep, range]) => `  "${dep}": "${range}"`)];
  const registryEntry = (name: string, version: string, dependencies: Record<string, string> = {}) => [
    `version: ${version}`,
    `resolution: "${name}@npm:${version}"`,
    ...dependencyLines(dependencies),
  ];
  const workspaceEntry = (name: string, folder: string, dependencies: Record<string, string>) => [
    'version: 0.0.0-use.local',
    `resolution: "${name}@workspace:${folder}"`,
    ...dependencyLines(dependencies),
  ];

  // jestjs/jest, appsmith, cal.com, Rocket.Chat, strapi, joplin, outline, backstage, twenty
  it('applies the root package.json resolutions, which berry locks instead of the declared ranges', () => {
    const dir = tempProject({
      'package.json': {
        name: 'project',
        dependencies: { 'graceful-fs-types': '^1.0.0', 'ansi-escapes': '^4.0.0', 'other-escapes': '^1.0.0' },
        resolutions: {
          // every @types/node, whatever range asks for it
          '@types/node': '18.x',
          // type-fest only as a dependency of ansi-escapes
          'ansi-escapes/type-fest': '^2.0.0',
          // only minimatch@^3.0.4 (written without npm:), not other minimatch ranges
          'minimatch@^3.0.4': '^5.1.8',
          // postcss only as a dependency of css-loader 6.11.0
          'css-loader@npm:6.11.0/postcss': '8.5.26',
          // an npm alias replacing a git dependency
          GendocuPublicApis: 'npm:gendocu-public-apis@^1.0.0',
        },
      },
    });
    const graph = parser.parse(
      berryLock({
        'project@workspace:.': workspaceEntry('project', '.', {
          'graceful-fs-types': 'npm:^1.0.0',
          'ansi-escapes': 'npm:^4.0.0',
          'other-escapes': 'npm:^1.0.0',
        }),
        'graceful-fs-types@npm:^1.0.0': registryEntry('graceful-fs-types', '1.0.0', {
          '@types/node': 'npm:*',
          minimatch: 'npm:^3.0.4',
          'css-loader': 'npm:6.11.0',
          'grpc-docs': 'npm:1.1.4',
        }),
        '@types/node@npm:18.x': registryEntry('@types/node', '18.19.130'),
        'ansi-escapes@npm:^4.0.0': registryEntry('ansi-escapes', '4.3.2', { 'type-fest': 'npm:^0.21.3' }),
        'other-escapes@npm:^1.0.0': registryEntry('other-escapes', '1.0.0', {
          'type-fest': 'npm:^0.21.3',
          minimatch: 'npm:^3.1.2',
          postcss: 'npm:^8.4.0',
        }),
        'type-fest@npm:^2.0.0': registryEntry('type-fest', '2.19.0'),
        'type-fest@npm:^0.21.3': registryEntry('type-fest', '0.21.3'),
        'minimatch@npm:^5.1.8': registryEntry('minimatch', '5.1.9'),
        'minimatch@npm:^3.1.2': registryEntry('minimatch', '3.1.2'),
        'css-loader@npm:6.11.0': registryEntry('css-loader', '6.11.0', { postcss: 'npm:^8.4.33' }),
        'postcss@npm:8.5.26': registryEntry('postcss', '8.5.26'),
        'postcss@npm:^8.4.0': registryEntry('postcss', '8.4.49'),
        'grpc-docs@npm:1.1.4': registryEntry('grpc-docs', '1.1.4', {
          GendocuPublicApis: 'https://git.gendocu.com/gendocu/GendocuPublicApis.git#master',
        }),
        'GendocuPublicApis@npm:gendocu-public-apis@^1.0.0': [
          'version: 1.0.6',
          'resolution: "gendocu-public-apis@npm:1.0.6"',
        ],
      }),
      { projectDir: dir },
    );
    expect(warnings()).toEqual([]);
    expect(edgeStrings(graph)).toEqual(
      expect.arrayContaining([
        'graceful-fs-types@1.0.0 -> @types/node@18.19.130 [dependency]',
        'graceful-fs-types@1.0.0 -> minimatch@5.1.9 [dependency]',
        'grpc-docs@1.1.4 -> gendocu-public-apis@1.0.6 [dependency]',
        'ansi-escapes@4.3.2 -> type-fest@2.19.0 [dependency]',
        'css-loader@6.11.0 -> postcss@8.5.26 [dependency]',
        // the resolutions scoped to another parent or range leave these alone
        'other-escapes@1.0.0 -> type-fest@0.21.3 [dependency]',
        'other-escapes@1.0.0 -> minimatch@3.1.2 [dependency]',
        'other-escapes@1.0.0 -> postcss@8.4.49 [dependency]',
      ]),
    );
  });

  // jestjs/jest (from resolutions) and twentyhq/twenty (in a workspace)
  it('finds patch: dependencies that berry bound to the workspace declaring them', () => {
    const dir = tempProject({
      'package.json': {
        name: 'project',
        workspaces: ['packages/*'],
        resolutions: { 'lru-cache@^10.2.0': 'patch:lru-cache@npm:10.4.3#./.yarn/patches/lru-cache.patch' },
      },
      'packages/server/package.json': { name: 'server', dependencies: { typeorm: '0.3.31' } },
    });
    const patchedEntry = (name: string, version: string, patchFile: string, locator: string) => [
      `version: ${version}`,
      `resolution: "${name}@patch:${name}@npm%3A${version}#${patchFile}` +
        `::version=${version}&hash=e5e8aa&locator=${locator}"`,
    ];
    const serverLocator = 'server%40workspace%3Apackages%2Fserver';
    const graph = parser.parse(
      berryLock({
        'project@workspace:.': workspaceEntry('project', '.', { server: 'workspace:packages/server' }),
        'server@workspace:packages/server': workspaceEntry('server', 'packages/server', {
          typeorm: 'patch:typeorm@0.3.31#./patches/typeorm+0.3.31.patch',
        }),
        'typeorm@npm:0.3.31': registryEntry('typeorm', '0.3.31', { 'lru-cache': 'npm:^10.2.0' }),
        [`typeorm@patch:typeorm@0.3.31#./patches/typeorm+0.3.31.patch::locator=${serverLocator}`]: [
          ...patchedEntry('typeorm', '0.3.31', './patches/typeorm+0.3.31.patch', serverLocator),
          ...dependencyLines({ 'lru-cache': 'npm:^10.2.0' }),
        ],
        'lru-cache@npm:10.4.3': registryEntry('lru-cache', '10.4.3'),
        'lru-cache@patch:lru-cache@npm:10.4.3#./.yarn/patches/lru-cache.patch::locator=project%40workspace%3A.':
          patchedEntry('lru-cache', '10.4.3', './.yarn/patches/lru-cache.patch', 'project%40workspace%3A.'),
      }),
      { projectDir: dir },
    );
    expect(warnings()).toEqual([]);
    expect(edgeStrings(graph)).toEqual([
      '(root) -> typeorm@0.3.31 [dependency]',
      'typeorm@0.3.31 -> lru-cache@10.4.3 [dependency]',
    ]);
  });

  // strapi/strapi
  describe('catalog: dependencies', () => {
    const lockfile = berryLock({
      'project@workspace:.': workspaceEntry('project', '.', { vitest: 'catalog:', react: 'catalog:react18' }),
      'vitest@npm:^4.0.18': registryEntry('vitest', '4.1.5'),
      'react@npm:^18.3.0': registryEntry('react', '18.3.1'),
      'react@npm:^19.0.0': registryEntry('react', '19.1.0'),
    });

    it('resolves them with the catalogs in .yarnrc.yml', () => {
      const dir = tempProject({
        'package.json': { name: 'project', dependencies: { vitest: 'catalog:', react: 'catalog:react18' } },
        '.yarnrc.yml': [
          'catalog:',
          '  vitest: ^4.0.18',
          'catalogs:',
          '  react18:',
          '    react: ^18.3.0',
          '  react19:',
          '    react: ^19.0.0',
        ].join('\n'),
      });
      expect(edgeStrings(parser.parse(lockfile, { projectDir: dir }))).toEqual([
        '(root) -> react@18.3.1 [dependency]',
        '(root) -> vitest@4.1.5 [dependency]',
      ]);
      expect(warnings()).toEqual([]);
    });

    it('falls back to the only locked version without .yarnrc.yml, and warns when there are several', () => {
      expect(edgeStrings(parser.parse(lockfile))).toEqual(['(root) -> vitest@4.1.5 [dependency]']);
      expect(warnings()).toEqual([
        'react@catalog:react18 is required by the project but cannot be resolved: no catalog in .yarnrc.yml ' +
          'gives its range, and yarn.lock locks more than one version of it',
      ]);
    });

    it('falls back to a patched package, which is locked with and without the patch', () => {
      const graph = parser.parse(
        berryLock({
          'project@workspace:.': workspaceEntry('project', '.', { typeorm: 'catalog:' }),
          'typeorm@npm:0.3.31': registryEntry('typeorm', '0.3.31'),
          'typeorm@patch:typeorm@npm%3A0.3.31#~/.yarn/patches/typeorm.patch': [
            'version: 0.3.31',
            'resolution: "typeorm@patch:typeorm@npm%3A0.3.31#~/.yarn/patches/typeorm.patch::version=0.3.31&hash=1"',
          ],
        }),
      );
      expect(edgeStrings(graph)).toEqual(['(root) -> typeorm@0.3.31 [dependency]']);
      expect(warnings()).toEqual([]);
    });

    it('ignores catalog entries in .yarnrc.yml that are not ranges', () => {
      const dir = tempProject({
        'package.json': { name: 'project', dependencies: { vitest: 'catalog:', react: 'catalog:react18' } },
        '.yarnrc.yml': [
          'catalog:',
          '  vitest:',
          '    - ^4.0.18',
          'catalogs:',
          '  react18:',
          '    react:',
          '      range: ^18.3.0',
          '  broken: [a, b]',
        ].join('\n'),
      });
      expect(edgeStrings(parser.parse(lockfile, { projectDir: dir }))).toEqual(['(root) -> vitest@4.1.5 [dependency]']);
      expect(warnings()).toEqual([
        'react@catalog:react18 is required by the project but cannot be resolved: no catalog in .yarnrc.yml ' +
          'gives its range, and yarn.lock locks more than one version of it',
      ]);
    });
  });

  it('reads resolution patterns: scoped names, parents, references, ranges and yarn v1 globs', () => {
    expect(
      parseResolutions({
        '@types/node': '18.x',
        'minimatch@^3.0.4': '^5.1.8',
        '@vue/compiler-sfc/postcss': '8.5.26',
        'css-loader@npm:6.11.0/@scope/postcss@npm:^8.0.0': '8.5.26',
        '**/lodash': '^4.17.21',
      }),
    ).toEqual([
      { from: undefined, name: '@types/node', range: undefined, replacement: '18.x' },
      { from: undefined, name: 'minimatch', range: '^3.0.4', replacement: '^5.1.8' },
      {
        from: { name: '@vue/compiler-sfc', reference: undefined },
        name: 'postcss',
        range: undefined,
        replacement: '8.5.26',
      },
      {
        from: { name: 'css-loader', reference: 'npm:6.11.0' },
        name: '@scope/postcss',
        range: 'npm:^8.0.0',
        replacement: '8.5.26',
      },
      { from: undefined, name: 'lodash', range: undefined, replacement: '^4.17.21' },
    ]);
  });
});

describe('BunLockParser', () => {
  const parser = new BunLockParser();

  it('strips trailing commas without touching strings', () => {
    expect(parseJsonWithTrailingCommas('{ "a": [1, 2,], "b": "x,}", "c": "say \\"hi\\",]", }')).toEqual({
      a: [1, 2],
      b: 'x,}',
      c: 'say "hi",]',
    });
  });

  it("attributes a file: directory dependency's dependencies to the project", () => {
    const graph = parser.parse(
      JSON.stringify({
        lockfileVersion: 1,
        workspaces: { '': { dependencies: { 'local-lib': 'file:../local-lib' } } },
        packages: {
          'local-lib': ['local-lib@file:../local-lib', { dependencies: { ms: '^2.0.0' } }],
          ms: ['ms@2.1.3', '', {}, 'sha512-x'],
        },
      }),
    );
    expect(edgeStrings(graph)).toEqual(['(root) -> ms@2.1.3 [dependency]']);
  });

  it('keeps a non-registry version it cannot shorten', () => {
    const graph = parser.parse(
      JSON.stringify({
        lockfileVersion: 1,
        workspaces: { '': { dependencies: { lib: 'github:owner/lib#v1' } } },
        packages: { lib: ['lib@github:owner/lib#abc1234', {}, 'owner-lib-abc1234'] },
      }),
    );
    expect(graph.packages.map((c) => c.id)).toEqual(['lib@github:owner/lib#abc1234']);
  });

  it('warns when the lockfile format is newer than it knows', () => {
    parser.parse(JSON.stringify({ lockfileVersion: 3, workspaces: {}, packages: {} }));
    expect(warnings()[0]).toMatch(/lockfileVersion 3 is newer/);
  });

  it('rejects malformed lockfiles', () => {
    expect(() => parser.parse('{ "packages": ')).toThrow(/^Could not parse bun.lock/);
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

describe('credentials in dependency URLs', () => {
  const REMOTE = 'git+https://user:s3cret@git.example.com/acme/lib.git#abc1234';
  const TARBALL = 'https://user:s3cret@files.example.com/lib.tgz?token=s3cret';
  const CLEAN_REMOTE = 'lib@git+https://git.example.com/acme/lib.git#abc1234';
  const CLEAN_TARBALL = 'lib@https://files.example.com/lib.tgz';

  const lockfiles: [string, () => ReturnType<PackageLockParser['parse']>, string][] = [
    [
      'package-lock.json (lockfileVersion 1)',
      () =>
        new PackageLockParser().parse(
          JSON.stringify({ lockfileVersion: 1, dependencies: { lib: { version: REMOTE, from: REMOTE } } }),
        ),
      CLEAN_REMOTE,
    ],
    [
      'pnpm-lock.yaml',
      () =>
        new PnpmLockParser().parse(
          [
            "lockfileVersion: '9.0'",
            'importers:',
            '  .:',
            '    dependencies:',
            '      lib:',
            `        specifier: ${TARBALL}`,
            `        version: ${TARBALL}`,
            'packages:',
            `  lib@${TARBALL}:`,
            `    resolution: {tarball: ${TARBALL}}`,
            'snapshots:',
            `  lib@${TARBALL}: {}`,
            '',
          ].join('\n'),
        ),
      CLEAN_TARBALL,
    ],
    [
      'yarn.lock',
      () =>
        new YarnLockParser().parse(
          ['# yarn lockfile v1', '', `"lib@${TARBALL}":`, `  version "${TARBALL}"`, ''].join('\n'),
        ),
      CLEAN_TARBALL,
    ],
    [
      'bun.lock',
      () =>
        new BunLockParser().parse(
          JSON.stringify({
            lockfileVersion: 1,
            workspaces: { '': { dependencies: { lib: REMOTE } } },
            packages: { lib: [`lib@${REMOTE}`, {}, 'abc1234'] },
          }),
        ),
      CLEAN_REMOTE,
    ],
  ];

  it.each(lockfiles)('are not included in the graph from %s', (_name, parse, expected) => {
    const graph = parse();
    expect(graph.packages.map((pkg) => pkg.id)).toEqual([expected]);
    expect(JSON.stringify(graph)).not.toContain('s3cret');
  });

  it('are not included in warnings', () => {
    new PnpmLockParser().parse(
      [
        "lockfileVersion: '9.0'",
        'importers:',
        '  .:',
        '    dependencies:',
        '      lib:',
        `        specifier: ${TARBALL}`,
        `        version: ${TARBALL}`,
        '',
      ].join('\n'),
    );
    expect(warnings()).toHaveLength(1);
    expect(warnings()[0]).not.toContain('s3cret');
  });
});

describe('lockfiles that are empty or cut short', () => {
  it.each([
    ['package-lock.json', new PackageLockParser(), '{}'],
    ['pnpm-lock.yaml', new PnpmLockParser(), ''],
    ['pnpm-lock.yaml', new PnpmLockParser(), 'settings:\n  autoInstallPeers: true\n'],
    ['yarn.lock', new YarnLockParser(), ''],
    ['bun.lock', new BunLockParser(), '{}'],
  ])('are refused: %s', (name, parser, content) => {
    expect(() => parser.parse(content)).toThrow(`${name} is empty or incomplete`);
  });

  it.each([
    [new PackageLockParser(), '{ "lockfileVersion": 3 }'],
    [new PnpmLockParser(), "lockfileVersion: '9.0'\n"],
    [
      new YarnLockParser(),
      '# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.\n# yarn lockfile v1\n\n\n',
    ],
    [new BunLockParser(), '{ "lockfileVersion": 1, "workspaces": { "": { "name": "x", }, }, "packages": {}, }'],
  ])('are not confused with those of a project without packages', (parser, content) => {
    expect(parser.parse(content)).toEqual({ packages: [], relationships: [] });
  });
});

it('leaves out the folders of a package installed from a file', () => {
  const lock = {
    lockfileVersion: 1,
    workspaces: { '': { dependencies: { lib: 'file:/home/me/private/lib-1.0.0.tgz' } } },
    packages: { lib: ['lib@file:/home/me/private/lib-1.0.0.tgz', {}, ''] },
  };
  expect(new BunLockParser().parse(JSON.stringify(lock)).packages).toEqual([
    { id: 'lib@file:lib-1.0.0.tgz', name: 'lib', version: 'file:lib-1.0.0.tgz' },
  ]);
});
