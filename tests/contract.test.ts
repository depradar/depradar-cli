import fs from 'fs';
import path from 'path';
import {
  Ecosystem,
  ROOT_COMPONENT_ID,
  snapshotCreateRequestSchema,
  snapshotCreateResponseSchema,
} from '@depradar/schema';
import PackageLockParser from '@/libs/lockFile/parsers/packageLockParser';

const lockfile = fs.readFileSync(path.join(__dirname, 'mocks/lockfiles/package-lock.json'), 'utf8');

describe('ingest API contract', () => {
  const graph = new PackageLockParser().parse(lockfile);

  it('produces a request body the server schema accepts', () => {
    const result = snapshotCreateRequestSchema.safeParse({
      repository: 'example',
      branch: 'main',
      ecosystem: Ecosystem.NPM,
      cliVersion: '0.0.0-test',
      graph,
    });

    expect(result.success).toBe(true);
  });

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

  it('parses rate-limited responses', () => {
    const result = snapshotCreateResponseSchema.parse({ message: 'Rate limited', rateLimited: true });

    expect(result.rateLimited).toBe(true);
  });
});
