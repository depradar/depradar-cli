import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  ComponentType,
  DependencyGraph,
  Ecosystem,
  RelationshipType,
  ROOT_COMPONENT_ID,
  snapshotCreateRequestSchema,
} from '@depradar/schema';
import LockFile from '@/libs/lockFile';
import { detectNodeRuntime, findRepositoryRoot, normalizeNodeVersion } from '@/libs/lockFile/runtime';
import { LogLevel, Print } from '@/utils/print';
import { FIXTURES_DIR, loadFixtures } from './fixtures';

let log: jest.SpyInstance;
beforeEach(() => {
  log = jest.spyOn(Print, 'log').mockImplementation(() => undefined);
});
afterEach(() => log.mockRestore());

const verbose = () =>
  log.mock.calls.filter(([, level]) => level === LogLevel.verbose).map(([message]) => String(message));

/**
 * A temporary Git repository (an empty `.git` folder is enough to mark the root), so a project directory never falls
 * back to files above it on the machine running the tests.
 */
function tempRepository(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-test-'));
  fs.mkdirSync(path.join(dir, '.git'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

/** A copy of a lockfile fixture, with extra files, inside its own temporary repository. */
function fixtureCopy(label: string, files: Record<string, string> = {}): string {
  const dir = tempRepository(files);
  fs.cpSync(path.join(FIXTURES_DIR, label), dir, { recursive: true });
  return dir;
}

const runtimeNodes = (graph: DependencyGraph) => graph.components.filter((c) => c.type === ComponentType.Engine);
const runtimeEdges = (graph: DependencyGraph) => graph.relationships.filter((r) => r.type === RelationshipType.Runtime);

describe('normalizeNodeVersion', () => {
  it.each([
    ['18.17.0', '18'],
    ['v20', '20'],
    ['v20.11.1', '20'],
    ['18', '18'],
    ['18.x', '18'],
    ['18.X.x', '18'],
    ['=18.2.0', '18'],
    ['~18.2', '18'],
    ['^18.12.0', '18'],
    ['>=18', '18'],
    ['>= 18.0.0', '18'],
    ['>=18.0.0 <23', '18'],
    ['^18.12 || >=20', '18'],
    ['>=20 || ^18.12', '18'],
    ['^20 || ^22 || ^24', '20'],
    ['18 - 22', '18'],
    ['>18', '19'],
    ['>18.2', '18'],
    ['>18.2.x', '18'],
    ['<16 || >=18', '18'],
    ['18.0.0-rc.1', '18'],
    ['  22.12.0  ', '22'],
  ])('reads %p as %p', (value, expected) => {
    expect(normalizeNodeVersion(value)).toBe(expected);
  });

  it.each([
    ['argon', '4'],
    ['boron', '6'],
    ['carbon', '8'],
    ['dubnium', '10'],
    ['erbium', '12'],
    ['fermium', '14'],
    ['gallium', '16'],
    ['hydrogen', '18'],
    ['iron', '20'],
    ['jod', '22'],
    ['krypton', '24'],
  ])('maps lts/%s to %p', (codename, expected) => {
    expect(normalizeNodeVersion(`lts/${codename}`)).toBe(expected);
    expect(normalizeNodeVersion(`LTS/${codename.toUpperCase()}`)).toBe(expected);
  });

  it.each([
    'node',
    'lts/*',
    'lts/-1',
    'lts/unknown',
    'lts/constructor',
    'system',
    'stable',
    'latest',
    'iojs',
    '',
    '*',
    'x',
    '<20',
    '<=18',
    '>=20 <18',
    '18 || node',
    '>=18 garbage',
    '18.17.0.1',
  ])('ignores %p', (value) => {
    expect(normalizeNodeVersion(value)).toBeUndefined();
  });
});

describe('detectNodeRuntime', () => {
  const engines = (node: unknown) => JSON.stringify({ name: 'app', engines: { node } });

  it('prefers .nvmrc over .node-version over engines.node', () => {
    const all = tempRepository({ '.nvmrc': '18\n', '.node-version': '20\n', 'package.json': engines('>=22') });
    expect(detectNodeRuntime(all)).toEqual({ version: '18', source: '.nvmrc' });

    const noNvmrc = tempRepository({ '.node-version': '20.11.1\n', 'package.json': engines('>=22') });
    expect(detectNodeRuntime(noNvmrc)).toEqual({ version: '20', source: '.node-version' });

    const enginesOnly = tempRepository({ 'package.json': engines('>=22') });
    expect(detectNodeRuntime(enginesOnly)).toEqual({ version: '22', source: 'package.json engines.node' });
  });

  it('skips sources it cannot read a version from and tries the next', () => {
    const dir = tempRepository({ '.nvmrc': 'lts/*\n', '.node-version': 'system\n', 'package.json': engines('^20') });
    expect(detectNodeRuntime(dir)).toEqual({ version: '20', source: 'package.json engines.node' });
    expect(verbose()).toEqual(
      expect.arrayContaining([
        'Ignoring .nvmrc: no Node.js version in "lts/*"',
        'Ignoring .node-version: no Node.js version in "system"',
      ]),
    );
  });

  it('skips comments and blank lines in version files', () => {
    const dir = tempRepository({ '.nvmrc': '# pinned for CI\n\nlts/iron # current LTS\n' });
    expect(detectNodeRuntime(dir)).toEqual({ version: '20', source: '.nvmrc' });
  });

  it('finds nothing without a source, or when engines.node is missing or not a string', () => {
    expect(detectNodeRuntime(tempRepository({}))).toBeUndefined();
    expect(detectNodeRuntime(tempRepository({ 'package.json': '{ "name": "app" }' }))).toBeUndefined();
    expect(detectNodeRuntime(tempRepository({ 'package.json': engines(18) }))).toBeUndefined();
  });

  it('does not throw on a package.json it cannot parse', () => {
    expect(detectNodeRuntime(tempRepository({ 'package.json': '{ not json' }))).toBeUndefined();
  });

  describe('in a monorepo', () => {
    it("uses the project's own sources first", () => {
      const repo = tempRepository({ '.nvmrc': '18\n', 'packages/api/package.json': engines('>=20') });
      expect(detectNodeRuntime(path.join(repo, 'packages/api'))).toEqual({
        version: '20',
        source: 'package.json engines.node',
      });
    });

    it('falls back to the repository root, in the same order', () => {
      const repo = tempRepository({
        '.node-version': '22\n',
        'package.json': engines('>=18'),
        'packages/api/package.json': '{ "name": "api" }',
      });
      expect(detectNodeRuntime(path.join(repo, 'packages/api'))).toEqual({
        version: '22',
        source: path.join('..', '..', '.node-version'),
      });
    });

    it('finds nothing when neither the project nor the root has a source', () => {
      const repo = tempRepository({ 'packages/api/package.json': '{ "name": "api" }' });
      expect(detectNodeRuntime(path.join(repo, 'packages/api'))).toBeUndefined();
    });

    it('treats a .git file, as in worktrees and submodules, as the root', () => {
      const repo = tempRepository({ '.nvmrc': '20\n', 'module/.git': 'gitdir: ../.git/modules/module\n' });
      expect(findRepositoryRoot(path.join(repo, 'module'))).toBe(path.join(repo, 'module'));
      expect(detectNodeRuntime(path.join(repo, 'module'))).toBeUndefined();
    });
  });
});

describe('LockFile runtime', () => {
  it.each(loadFixtures('basic').map((f) => [f.label] as const))(
    'adds the Node.js engine and one runtime edge from the root to the graph of %s',
    (label) => {
      const graph = new LockFile(fixtureCopy(label, { '.nvmrc': 'v20.11.1\n' })).dependencyGraph;

      expect(runtimeNodes(graph)).toEqual([{ id: 'node@20', name: 'node', version: '20', type: ComponentType.Engine }]);
      expect(runtimeEdges(graph)).toEqual([{ from: ROOT_COMPONENT_ID, to: 'node@20', type: RelationshipType.Runtime }]);
      expect(graph.components.filter((c) => c.id === 'node@20')).toHaveLength(1);
      expect(graph.relationships.filter((r) => r.to === 'node@20')).toHaveLength(1);
    },
  );

  it('keeps the rest of the graph as the parser built it', () => {
    const label = 'basic/npm@10.9.4';
    const fixture = loadFixtures('basic').find((f) => f.label === label)!;
    const graph = new LockFile(fixtureCopy(label, { '.nvmrc': '18\n' })).dependencyGraph;
    const parsed = fixture.parse();

    expect(graph.components.filter((c) => c.type !== ComponentType.Engine)).toEqual(parsed.components);
    expect(graph.relationships.filter((r) => r.type !== RelationshipType.Runtime)).toEqual(parsed.relationships);
  });

  it('builds a request body the API accepts', () => {
    const graph = new LockFile(fixtureCopy('basic/pnpm@9.15.9', { '.nvmrc': '18\n' })).dependencyGraph;
    const result = snapshotCreateRequestSchema.safeParse({
      repository: 'example',
      branch: 'main',
      ecosystem: Ecosystem.NPM,
      cliVersion: '0.0.0-test',
      graph,
    });

    expect(result.success).toBe(true);
  });

  it('adds nothing when the project declares no Node.js version', () => {
    const label = 'basic/yarn@4.18.1';
    const fixture = loadFixtures('basic').find((f) => f.label === label)!;
    const graph = new LockFile(fixtureCopy(label)).dependencyGraph;

    expect(runtimeNodes(graph)).toEqual([]);
    expect(runtimeEdges(graph)).toEqual([]);
    expect(graph).toEqual(fixture.parse());
    expect(verbose()).toContain('No Node.js version found');
  });

  it('uses the repository root for a project in a monorepo', () => {
    const repo = tempRepository({ '.nvmrc': 'lts/hydrogen\n' });
    const project = path.join(repo, 'packages', 'api');
    fs.cpSync(path.join(FIXTURES_DIR, 'basic/npm@10.9.4'), project, { recursive: true });

    const graph = new LockFile(project).dependencyGraph;

    expect(runtimeNodes(graph).map((c) => c.id)).toEqual(['node@18']);
    expect(verbose()).toContain(`Node.js 18 from ${path.join('..', '..', '.nvmrc')}`);
  });

  it('logs where the version came from', () => {
    new LockFile(fixtureCopy('basic/npm@10.9.4', { '.node-version': '22.12.0\n' }));
    expect(verbose()).toContain('Node.js 22 from .node-version');
  });
});
