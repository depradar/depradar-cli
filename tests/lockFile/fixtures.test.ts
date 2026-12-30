import { packageEdgeSchema, packageNodeSchema, ROOT_PACKAGE_ID } from '@depradar/schema';
import { z } from 'zod';
import { DependencyGraph } from '@/libs/languages/graphBuilder';
import { edgeStrings, Fixture, loadFixtures, reachableFrom } from './fixtures';
import { LogLevel, Print } from '@/utils/print';

const graphSchema = z.object({
  packages: z.array(packageNodeSchema).min(1),
  relationships: z.array(packageEdgeSchema),
});

/**
 * Every parser against real lockfiles of the same projects, written by each supported version of
 * each package manager (see scripts/generate-lockfile-fixtures.mjs for the projects). The same
 * project must produce the same graph whichever tool locked it, except where the tools really do
 * install something different; those differences are spelled out below.
 */

/** npm 6, pnpm 7 and yarn do not install a peer dependency the project does not list itself. */
const autoInstallsPeers = (f: Fixture) =>
  !(f.manager === 'yarn' || (f.manager === 'npm' && f.major < 7) || (f.manager === 'pnpm' && f.major < 8));

/** yarn v1 lockfiles do not record peer dependencies at all. */
const recordsPeers = (f: Fixture) => !(f.manager === 'yarn' && f.major === 1);

/** yarn berry adds node-gyp to packages with install scripts (fsevents here). */
const injectsNodeGyp = (f: Fixture) => f.manager === 'yarn' && f.major >= 2;

const BASIC_EDGES = [
  '(root) -> @edakzin/mapi@1.1.3 [dependency]',
  '(root) -> @types/ms@2.1.0 [devDependency]',
  '(root) -> debug@4.4.1 [dependency]',
  '(root) -> finalhandler@1.2.0 [dependency]',
  '(root) -> fsevents@2.3.3 [optionalDependency]',
  '(root) -> is-plain-obj@4.1.0 [dependency]',
  '(root) -> ms@2.0.0 [dependency]',
  '(root) -> ms@2.1.3 [dependency]',
  '(root) -> use-sync-external-store@1.5.0 [dependency]',
  '(root) -> ws@8.18.3 [dependency]',
  '@edakzin/mapi@1.1.3 -> @edakzin/mapi-darwin-arm64@1.1.3 [optionalDependency]',
  '@edakzin/mapi@1.1.3 -> @edakzin/mapi-darwin-x64@1.1.3 [optionalDependency]',
  '@edakzin/mapi@1.1.3 -> @edakzin/mapi-linux-arm64-gnu@1.1.3 [optionalDependency]',
  '@edakzin/mapi@1.1.3 -> @edakzin/mapi-linux-x64-gnu@1.1.3 [optionalDependency]',
  '@edakzin/mapi@1.1.3 -> @edakzin/mapi-win32-x64-msvc@1.1.3 [optionalDependency]',
  '@edakzin/mapi@1.1.3 -> undici-types@6.29.1 [dependency]',
  'debug@2.6.9 -> ms@2.0.0 [dependency]',
  'debug@4.4.1 -> ms@2.1.3 [dependency]',
  'finalhandler@1.2.0 -> debug@2.6.9 [dependency]',
  'finalhandler@1.2.0 -> encodeurl@1.0.2 [dependency]',
  'finalhandler@1.2.0 -> escape-html@1.0.3 [dependency]',
  'finalhandler@1.2.0 -> on-finished@2.4.1 [dependency]',
  'finalhandler@1.2.0 -> parseurl@1.3.3 [dependency]',
  'finalhandler@1.2.0 -> statuses@2.0.1 [dependency]',
  'finalhandler@1.2.0 -> unpipe@1.0.0 [dependency]',
  'on-finished@2.4.1 -> ee-first@1.1.1 [dependency]',
];
const BASIC_PEER_EDGE = 'use-sync-external-store@1.5.0 -> react@19.3.1 [peerDependency]';

const WORKSPACES_EDGES = [
  '(root) -> @types/ms@2.1.0 [devDependency]',
  '(root) -> debug@4.4.1 [devDependency]',
  '(root) -> ms@2.0.0 [dependency]',
  '(root) -> ms@2.1.3 [dependency]',
  '(root) -> react@19.1.0 [dependency]',
  '(root) -> use-sync-external-store@1.5.0 [dependency]',
  'debug@4.4.1 -> ms@2.1.3 [dependency]',
];
const WORKSPACES_PEER_EDGE = 'use-sync-external-store@1.5.0 -> react@19.1.0 [peerDependency]';

/** The graph without the edge to node-gyp and the edges inside node-gyp's own dependency tree. */
function withoutNodeGypTree(graph: DependencyGraph): DependencyGraph {
  const nodeGyp = graph.packages.find((c) => c.name === 'node-gyp');
  if (!nodeGyp) return graph;
  const tree = reachableFrom(graph, nodeGyp.id);
  return {
    ...graph,
    relationships: graph.relationships.filter((r) => r.to !== nodeGyp.id && !tree.has(r.from)),
  };
}

beforeAll(() => Print.setLogLevel(LogLevel.error));
afterAll(() => Print.setLogLevel(LogLevel.info));

const allFixtures = loadFixtures();

describe('lockfile fixtures', () => {
  it.each([
    ['npm', ['6.14.18', '8.19.4', '10.9.4', '12.2.1']],
    ['pnpm', ['7.33.5', '8.15.9', '9.15.9', '10.34.9', '12.16.1']],
    ['yarn', ['1.22.22', '2.4.3', '3.8.7', '4.18.1']],
    ['bun', ['1.1.45', '1.2.23', '1.3.14', '1.4.4']],
  ])('cover every supported %s version', (manager, versions) => {
    const covered = allFixtures.filter((f) => f.scenario === 'basic' && f.manager === manager).map((f) => f.version);
    expect(covered.sort()).toEqual([...versions].sort());
  });
});

describe.each(allFixtures.map((f) => [f.label, f] as const))('%s', (_label, fixture) => {
  const graph = fixture.parse();

  it('produces a graph the server schema accepts', () => {
    expect(graphSchema.safeParse(graph).success).toBe(true);
  });

  it('uses name@version ids and only references declared packages', () => {
    const ids = new Set(graph.packages.map((c) => c.id));
    expect(ids.size).toBe(graph.packages.length);
    for (const pkg of graph.packages) {
      expect(pkg.id).toBe(`${pkg.name}@${pkg.version}`);
    }
    for (const relationship of graph.relationships) {
      expect(relationship.from === ROOT_PACKAGE_ID || ids.has(relationship.from)).toBe(true);
      expect(ids.has(relationship.to)).toBe(true);
      expect(relationship.from).not.toBe(relationship.to);
    }
  });

  it('has one relationship per parent and child, and every pkg is reachable from the root', () => {
    const pairs = graph.relationships.map((r) => `${r.from} -> ${r.to}`);
    expect(new Set(pairs).size).toBe(pairs.length);

    const reachable = reachableFrom(graph, ROOT_PACKAGE_ID);
    expect(graph.packages.filter((c) => !reachable.has(c.id))).toEqual([]);
  });

  it('is deterministic', () => {
    expect(fixture.parse()).toEqual(graph);
  });
});

describe.each(loadFixtures('basic').map((f) => [f.label, f] as const))('basic project: %s', (_label, fixture) => {
  const graph = fixture.parse();
  const edges = edgeStrings(graph);

  it('resolves a nested package to its own copy of a dependency, not the hoisted one', () => {
    // finalhandler needs debug@2.6.9, which needs ms@2.0.0, while the project uses ms@2.1.3.
    expect(edges).toContain('finalhandler@1.2.0 -> debug@2.6.9 [dependency]');
    expect(edges).toContain('debug@2.6.9 -> ms@2.0.0 [dependency]');
    expect(edges).not.toContain('debug@2.6.9 -> ms@2.1.3 [dependency]');
  });

  it('reports an aliased package under its real name', () => {
    // "old-ms": "npm:ms@2.0.0"
    expect(edges).toContain('(root) -> ms@2.0.0 [dependency]');
    expect(graph.packages.map((c) => c.name)).not.toContain('old-ms');
  });

  it('classifies the project dependencies as prod, dev and optional', () => {
    expect(edges).toContain('(root) -> debug@4.4.1 [dependency]');
    expect(edges).toContain('(root) -> @types/ms@2.1.0 [devDependency]');
    expect(edges).toContain('(root) -> fsevents@2.3.3 [optionalDependency]');
  });

  it('keeps every platform-specific optional dependency, as optional', () => {
    const optional = edges.filter((e) => e.startsWith('@edakzin/mapi@1.1.3 -> @edakzin/mapi-'));
    expect(optional).toHaveLength(5);
    optional.forEach((edge) => expect(edge).toMatch(/\[optionalDependency\]$/));
  });

  it('reads the version of a tarball URL dependency', () => {
    expect(edges).toContain('(root) -> is-plain-obj@4.1.0 [dependency]');
  });

  it('skips optional peer dependencies that are not installed', () => {
    const names = graph.packages.map((c) => c.name);
    expect(names).not.toContain('bufferutil');
    expect(names).not.toContain('utf-8-validate');
    expect(names).not.toContain('supports-color');
  });

  it('links an auto-installed peer dependency when the package manager installs one', () => {
    if (autoInstallsPeers(fixture)) {
      expect(edges).toContain(BASIC_PEER_EDGE);
    } else {
      expect(graph.packages.map((c) => c.name)).not.toContain('react');
    }
  });

  it('matches the expected graph', () => {
    const expected = autoInstallsPeers(fixture) ? [...BASIC_EDGES, BASIC_PEER_EDGE] : BASIC_EDGES;
    if (injectsNodeGyp(fixture)) {
      expect(edges.some((e) => /^fsevents@2\.3\.3 -> node-gyp@\S+ \[dependency\]$/.test(e))).toBe(true);
      expect(edgeStrings(withoutNodeGypTree(graph))).toEqual([...expected].sort());
    } else {
      expect(edges).toEqual([...expected].sort());
    }
  });
});

describe.each(loadFixtures('workspaces').map((f) => [f.label, f] as const))(
  'workspaces project: %s',
  (_label, fixture) => {
    const graph = fixture.parse();
    const edges = edgeStrings(graph);

    it('does not report workspace packages as packages', () => {
      const names = graph.packages.map((c) => c.name);
      expect(names).not.toContain('@fixture/app');
      expect(names).not.toContain('@fixture/utils');
      expect(names).not.toContain('fixture-workspaces');
    });

    it("attributes every workspace's dependencies to the project, with both versions of ms", () => {
      expect(edges).toContain('(root) -> ms@2.1.3 [dependency]'); // from @fixture/app
      expect(edges).toContain('(root) -> ms@2.0.0 [dependency]'); // from @fixture/utils
      expect(edges).toContain('(root) -> debug@4.4.1 [devDependency]'); // a workspace's devDependency
      expect(edges).toContain('(root) -> @types/ms@2.1.0 [devDependency]'); // the root's devDependency
    });

    it('matches the expected graph', () => {
      const expected = recordsPeers(fixture) ? [...WORKSPACES_EDGES, WORKSPACES_PEER_EDGE] : WORKSPACES_EDGES;
      expect(edges).toEqual([...expected].sort());
    });
  },
);
