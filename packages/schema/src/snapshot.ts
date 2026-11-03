import { z } from 'zod';
import { ComponentType, Ecosystem, RelationshipType } from './enums';

/**
 * `from` value marking an edge from the scanned project itself. Edges from the
 * root identify the project's direct dependencies.
 */
export const ROOT_COMPONENT_ID = '';

export const dependencyNodeSchema = z.object({
  /**
   * Identifies the node within one snapshot; relationships reference it.
   * The server currently resolves relationships by `${name}@${version}`, so
   * ids must use that form.
   */
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
  type: z.enum(ComponentType),
});

export const dependencyEdgeSchema = z.object({
  /** Parent node id, or {@link ROOT_COMPONENT_ID} for the project root. */
  from: z.string(),
  to: z.string().min(1),
  type: z.enum(RelationshipType),
});

export const dependencyGraphSchema = z.object({
  components: z.array(dependencyNodeSchema).min(1),
  relationships: z.array(dependencyEdgeSchema),
});

/**
 * Body of `POST /api/snapshot/create`.
 *
 * Old CLI versions keep running in CI long after release, so changes here must
 * stay backwards compatible: add optional fields, never remove or tighten.
 */
export const snapshotCreateRequestSchema = z
  .object({
    repository: z.string(),
    branch: z.string(),
    ecosystem: z.enum(Ecosystem),
    cliVersion: z.string().min(1).max(64),
    graph: dependencyGraphSchema,
  })
  .strict();

/**
 * Every response from `POST /api/snapshot/create`, success or error.
 * `rateLimited` is set on a 200 when the snapshot was received but not
 * processed because an anti-abuse ingest ceiling was hit.
 */
export const snapshotCreateResponseSchema = z.object({
  message: z.string(),
  rateLimited: z.boolean().optional(),
});

export type DependencyNode = z.infer<typeof dependencyNodeSchema>;
export type DependencyEdge = z.infer<typeof dependencyEdgeSchema>;
export type DependencyGraph = z.infer<typeof dependencyGraphSchema>;
export type SnapshotCreateRequest = z.infer<typeof snapshotCreateRequestSchema>;
export type SnapshotCreateResponse = z.infer<typeof snapshotCreateResponseSchema>;
