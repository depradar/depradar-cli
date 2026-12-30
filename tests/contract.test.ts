import {
  apiErrorSchema,
  Ecosystem,
  graphKnowledgeSchema,
  LanguageGraph,
  PackageManager,
  ROOT_PACKAGE_ID,
  scanCreateRequestSchema,
  scanCreateResponseSchema,
  scanProjectRequestSchema,
} from '@depradar/schema';
import { hashGraph } from '@/libs/graphHash';
import { loadFixtures } from './lockFile/fixtures';

const knows = graphKnowledgeSchema.parse({ direct: true, links: true, devDependencies: true, complete: true });

const graphOf = (parsed: Pick<LanguageGraph, 'packages' | 'relationships'>): LanguageGraph => ({
  ecosystem: Ecosystem.NPM,
  packageManager: PackageManager.Npm,
  runtimes: [],
  knows,
  ...parsed,
  unresolved: [],
});

const scan = {
  repository: 'acme/api',
  branch: 'feature/login',
  cliVersion: '0.0.0-test',
  ecosystems: [Ecosystem.NPM],
  partial: false,
  projects: [{ path: '.', packageCount: 1, graphs: [{ ecosystem: Ecosystem.NPM, hash: 'a'.repeat(64) }] }],
  skippedPaths: [],
};

const accepts = (changes: object) => scanCreateRequestSchema.safeParse({ ...scan, ...changes }).success;

describe('scan API contract', () => {
  // Every lockfile parser's output is sent the same way; check each against the server schema.
  it.each(loadFixtures().map((f) => [f.label, f] as const))('accepts the packages read from %s', (_label, fixture) => {
    const result = scanProjectRequestSchema.safeParse({ path: '.', graphs: [graphOf(fixture.parse())] });
    expect(result.error).toBeUndefined();
  });

  const graph = graphOf(
    loadFixtures('basic')
      .find((f) => f.label === 'basic/npm@10.9.4')!
      .parse(),
  );

  it('only references declared package ids, with root edges from the root id', () => {
    const ids = new Set(graph.packages.map((c) => c.id));

    expect(graph.relationships.some((r) => r.from === ROOT_PACKAGE_ID)).toBe(true);
    for (const relationship of graph.relationships) {
      expect(relationship.from === ROOT_PACKAGE_ID || ids.has(relationship.from)).toBe(true);
      expect(ids.has(relationship.to)).toBe(true);
      expect(relationship.from).not.toBe(relationship.to);
    }
  });

  it('rejects unknown fields', () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ extra: true })).toBe(false);
    expect(scanProjectRequestSchema.safeParse({ path: '.', graphs: [{ ...graph, extra: true }] }).success).toBe(false);
  });

  it.each(['acme/api', 'group/sub/project', '~sam/tools', 'My label', 'a'])(
    'accepts the repository %p',
    (repository) => {
      expect(accepts({ repository })).toBe(true);
    },
  );

  // `/` is shown as `:` in URLs, and `~` marks DepRadar's own pages.
  it.each(['', 'acme/api:web', '~', '.', '..'])('rejects the repository and branch %p', (name) => {
    expect(accepts({ repository: name })).toBe(false);
    expect(accepts({ branch: name })).toBe(false);
  });

  it.each(['.', 'apps/web', 'caf\u00e9 one', '.github'])('accepts the project path %p', (path) => {
    expect(accepts({ projects: [{ ...scan.projects[0], path }] })).toBe(true);
  });

  it.each(['', '/apps', 'apps/', 'apps//web', './apps', 'apps/../web', 'apps\\web'])('rejects the path %p', (path) => {
    expect(accepts({ projects: [{ ...scan.projects[0], path }] })).toBe(false);
  });

  it('rejects a scan with no projects, or the same one twice', () => {
    expect(accepts({ projects: [] })).toBe(false);
    expect(accepts({ projects: [scan.projects[0], scan.projects[0]] })).toBe(false);
  });

  it('parses the answer to a scan and API errors', () => {
    const answer = { id: '1', url: 'https://app.depradar.com/a/b/main', projects: [{ path: '.', action: 'upload' }] };
    expect(scanCreateResponseSchema.parse(answer)).toEqual(answer);
    expect(apiErrorSchema.parse({ error: { code: 'unauthorized', message: 'x' } }).error.code).toBe('unauthorized');
  });
});

describe('hashGraph', () => {
  const graph = graphOf({ packages: [{ id: 'a@1', name: 'a', version: '1' }], relationships: [] });

  it('is the same whatever order the fields are in', () => {
    const { ecosystem, ...rest } = graph;
    expect(hashGraph({ ...rest, ecosystem })).toBe(hashGraph(graph));
    expect(hashGraph(graph)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('changes with anything the server stores', () => {
    const changed: LanguageGraph[] = [
      { ...graph, packageManager: PackageManager.Pnpm },
      { ...graph, packages: [{ id: 'a@2', name: 'a', version: '2' }] },
      { ...graph, knows: { ...knows, links: false } },
    ];
    expect(new Set([graph, ...changed].map(hashGraph)).size).toBe(4);
  });
});
