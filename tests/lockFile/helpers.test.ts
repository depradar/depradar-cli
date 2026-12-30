import fs from 'fs';
import os from 'os';
import path from 'path';
import { declaredDependencies, findWorkspaceDirs, readWorkspaces } from '@/libs/languages/javascript/manifest';
import { parseNpmAlias, splitNameAndSpecifier, versionFromTarballUrl } from '@/libs/languages/javascript/utils';
import { stripUrlCredentials } from '@/utils/url';

function tempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-test-'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

describe('workspace discovery', () => {
  const dir = tempProject({
    'packages/a/package.json': '{ "name": "a" }',
    'packages/b/package.json': '{ "name": "b" }',
    'packages/legacy/package.json': '{ "name": "legacy" }',
    'packages/no-manifest/README.md': '',
    'apps/web/package.json': '{ "name": "web" }',
    'apps/group/nested/package.json': '{ "name": "nested" }',
    'apps/node_modules/dep/package.json': '{ "name": "dep" }',
    'tools/cli/package.json': '{ "name": "cli" }',
  });

  it('expands *, ** and negated patterns to folders with a package.json', () => {
    expect(findWorkspaceDirs(dir, ['packages/*', '!packages/legacy', './apps/**', 'tools/cli/'])).toEqual([
      'apps/group/nested',
      'apps/web',
      'packages/a',
      'packages/b',
      'tools/cli',
    ]);
  });

  it('reads the object form of the workspaces field', () => {
    const workspaces = readWorkspaces(dir, { name: 'root', workspaces: { packages: ['packages/a'] } });
    expect(workspaces.map((ws) => [ws.path, ws.manifest.name])).toEqual([
      ['', 'root'],
      ['packages/a', 'a'],
    ]);
  });
});

describe('declaredDependencies', () => {
  it('treats a package in both dependencies and optionalDependencies as optional', () => {
    const declared = declaredDependencies(
      {
        dependencies: { a: '1', b: '1' },
        optionalDependencies: { b: '1' },
        peerDependencies: { c: '1', d: '1' },
        peerDependenciesMeta: { c: { optional: true } },
        devDependencies: { e: '1' },
      },
      { includeDev: true },
    );
    expect(declared.map((d) => [d.name, d.type, d.optional])).toEqual([
      ['a', 'dependency', false],
      ['b', 'optionalDependency', true],
      ['c', 'peerDependency', true],
      ['d', 'peerDependency', false],
      ['e', 'devDependency', false],
    ]);
  });
});

describe('utils', () => {
  it('splits names from specifiers, including scoped names', () => {
    expect(splitNameAndSpecifier('@scope/pkg@npm:1.0.0')).toEqual({ name: '@scope/pkg', specifier: 'npm:1.0.0' });
    expect(splitNameAndSpecifier('pkg@https://x.com/a@b.tgz')).toEqual({
      name: 'pkg',
      specifier: 'https://x.com/a@b.tgz',
    });
  });

  it('resolves npm aliases', () => {
    expect(parseNpmAlias('npm:@scope/real@^2.0.0')).toEqual({ name: '@scope/real', specifier: '^2.0.0' });
    expect(parseNpmAlias('^2.0.0')).toBeUndefined();
  });

  it('reads versions from registry-style tarball URLs only', () => {
    expect(versionFromTarballUrl('@scope/pkg', 'https://registry.npmjs.org/@scope/pkg/-/pkg-1.2.3-beta.1.tgz')).toBe(
      '1.2.3-beta.1',
    );
    expect(versionFromTarballUrl('pkg', 'https://example.com/downloads/pkg.tgz')).toBeUndefined();
    expect(versionFromTarballUrl('pkg', 'https://registry.npmjs.org/other/-/other-1.0.0.tgz')).toBeUndefined();
  });

  it.each([
    ['https://user:pass@example.com/lib.tgz', 'https://example.com/lib.tgz'],
    ['git+https://token@github.com/acme/lib.git#abc1234', 'git+https://github.com/acme/lib.git#abc1234'],
    ['https://user:p@ss@example.com/lib.tgz', 'https://example.com/lib.tgz'],
    ['https://example.com/lib.tgz?token=secret#sha', 'https://example.com/lib.tgz#sha'],
    ['lib@https://user:pass@example.com/lib.tgz', 'lib@https://example.com/lib.tgz'],
  ])('removes credentials from %s', (value, expected) => {
    expect(stripUrlCredentials(value)).toBe(expected);
  });

  it.each([
    '1.2.3',
    '@scope/lib@1.2.3',
    'github:acme/lib#abc1234',
    'git@github.com:acme/lib.git',
    'git+ssh://git@github.com/acme/lib.git#abc1234',
    'https://example.com/@scope/lib/-/lib-1.0.0.tgz',
  ])('leaves %s alone', (value) => {
    expect(stripUrlCredentials(value)).toBe(value);
  });
});
