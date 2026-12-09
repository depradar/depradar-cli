import {
  apiErrorSchema,
  Ecosystem,
  PackageManager,
  ROOT_COMPONENT_ID,
  snapshotCreateRequestSchema,
  snapshotCreateResponseSchema,
} from '@depradar/schema';
import { loadFixtures } from './lockFile/fixtures';

describe('ingest API contract', () => {
  // Every lockfile parser's output is sent the same way; check each against the server schema.
  it.each(loadFixtures().map((f) => [f.label, f] as const))(
    'accepts the request body built from %s',
    (_label, fixture) => {
      const result = snapshotCreateRequestSchema.safeParse({
        repository: 'example',
        branch: 'main',
        ecosystem: Ecosystem.NPM,
        cliVersion: '0.0.0-test',
        graph: fixture.parse(),
      });

      expect(result.success).toBe(true);
    },
  );

  const graph = loadFixtures('basic')
    .find((f) => f.label === 'basic/npm@10.9.4')!
    .parse();

  it('uses name@version ids, which the server resolves relationships by', () => {
    for (const component of graph.components) {
      expect(component.id).toBe(`${component.name}@${component.version}`);
    }
  });

  it('only references declared component ids, with root edges from the root id', () => {
    const ids = new Set(graph.components.map((c) => c.id));

    expect(graph.relationships.some((r) => r.from === ROOT_COMPONENT_ID)).toBe(true);
    for (const relationship of graph.relationships) {
      expect(relationship.from === ROOT_COMPONENT_ID || ids.has(relationship.from)).toBe(true);
      expect(ids.has(relationship.to)).toBe(true);
      expect(relationship.from).not.toBe(relationship.to);
    }
  });

  it('rejects unknown top-level fields', () => {
    const result = snapshotCreateRequestSchema.safeParse({
      repository: 'example',
      branch: 'main',
      ecosystem: Ecosystem.NPM,
      cliVersion: '0.0.0-test',
      graph,
      extra: true,
    });

    expect(result.success).toBe(false);
  });

  it('accepts a body without packageManager, as sent by older CLIs', () => {
    const result = snapshotCreateRequestSchema.safeParse({
      repository: 'example',
      branch: 'main',
      ecosystem: Ecosystem.NPM,
      cliVersion: '0.0.0-test',
      graph,
    });

    expect(result.success).toBe(true);
  });

  it.each(Object.values(PackageManager))('accepts packageManager %s', (packageManager) => {
    const result = snapshotCreateRequestSchema.safeParse({
      repository: 'example',
      branch: 'main',
      ecosystem: Ecosystem.NPM,
      packageManager,
      cliVersion: '0.0.0-test',
      graph,
    });

    expect(result.success).toBe(true);
    expect(result.data?.packageManager).toBe(packageManager);
  });

  it.each(['deno', 'NPM', ''])('rejects packageManager %p', (packageManager) => {
    const result = snapshotCreateRequestSchema.safeParse({
      repository: 'example',
      branch: 'main',
      ecosystem: Ecosystem.NPM,
      packageManager,
      cliVersion: '0.0.0-test',
      graph,
    });

    expect(result.success).toBe(false);
  });

  it('parses rate-limited responses', () => {
    const result = snapshotCreateResponseSchema.parse({ message: 'Rate limited', rateLimited: true });

    expect(result.rateLimited).toBe(true);
  });

  it('parses the results link', () => {
    const result = snapshotCreateResponseSchema.parse({
      message: 'Update successful',
      url: 'https://app.depradar.com/a/b/main',
    });

    expect(result.url).toBe('https://app.depradar.com/a/b/main');
  });

  it('parses error responses', () => {
    const result = apiErrorSchema.parse({ error: { code: 'unauthorized', message: 'Check your API key' } });

    expect(result.error.code).toBe('unauthorized');
  });
});
