import { z } from 'zod';
import { ComponentType, Ecosystem, PackageManager, RelationshipType } from './enums';

/**
 * `from` value marking an edge from the scanned project itself. Edges from the
 * root identify the project's direct dependencies.
 */
export const ROOT_COMPONENT_ID = '';

export const dependencyNodeSchema = z.object({
  /**
   * Identifies the node within one upload; relationships reference it. Any
   * string unique within the upload works. The server stores one node per
   * package version, so ids that resolve to the same name and version are
   * merged.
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
    /**
     * The repository's path on its Git host, such as `acme/api` or `group/subgroup/project`.
     * Identifies the repository within the team, so it must be the same on every scan.
     */
    repository: z.string().min(1),
    branch: z.string().min(1),
    ecosystem: z.enum(Ecosystem),
    /**
     * The package manager the repository uses, from its lockfile. Lets the app show overrides in the form that
     * package manager reads (`overrides`, `pnpm.overrides` or `resolutions`). Optional because CLI versions released
     * before this field was added don't send it.
     */
    packageManager: z.enum(PackageManager).optional(),
    cliVersion: z.string().min(1).max(64),
    graph: dependencyGraphSchema,
  })
  .strict();

/**
 * A successful response from `POST /v1/snapshots`: 201 when a new snapshot was
 * stored, 200 when the graph was unchanged or the ingest was rate limited.
 * `rateLimited` is set when the snapshot was received but not processed
 * because an anti-abuse ingest ceiling was hit. `url` links to the reported
 * branch's results in the DepRadar app. `id` is the snapshot that holds the
 * uploaded graph, for `GET /v1/snapshots/{id}/issues`: it is left out when the
 * upload wasn't processed, and by servers without that endpoint. `unchanged` is
 * set when the branch's latest snapshot already had the graph.
 */
export const snapshotCreateResponseSchema = z.object({
  message: z.string(),
  id: z.string().optional(),
  unchanged: z.boolean().optional(),
  rateLimited: z.boolean().optional(),
  url: z.url().optional(),
});

/**
 * Every non-2xx response from the public API (`/v1`). `message` is for people;
 * `code` is stable, so programs can branch on it. New codes may be added.
 */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
  }),
});

export type DependencyNode = z.infer<typeof dependencyNodeSchema>;
export type DependencyEdge = z.infer<typeof dependencyEdgeSchema>;
export type DependencyGraph = z.infer<typeof dependencyGraphSchema>;
export type SnapshotCreateRequest = z.infer<typeof snapshotCreateRequestSchema>;
export type SnapshotCreateResponse = z.infer<typeof snapshotCreateResponseSchema>;
export type ApiError = z.infer<typeof apiErrorSchema>;
