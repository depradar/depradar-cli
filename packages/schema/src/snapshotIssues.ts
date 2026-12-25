import { z } from 'zod';

/** Severities a build can be failed on. Each includes everything above it, and malicious packages. */
export enum SeverityThreshold {
  /** Also includes unscored advisories. */
  Low = 'low',
  Medium = 'medium',
  High = 'high',
  Critical = 'critical',
}

/** Which issues `GET /v1/snapshots/{id}/issues` covers. */
export enum IssueScope {
  /**
   * Leaves out issues already open on the repository's default branch. For the default branch itself, leaves out
   * those in its previous scan.
   */
  New = 'new',
  All = 'all',
}

/**
 * Query of `GET /v1/snapshots/{id}/issues`, which answers for a snapshot the API key's team uploaded in the last hour.
 * `id` comes from the upload's response.
 */
export const snapshotIssuesQuerySchema = z.object({
  /** Which issues to list. */
  severity: z.enum(SeverityThreshold),
  scope: z.enum(IssueScope).default(IssueScope.New),
  /** Whether the upload was answered with `unchanged`, in which case the previous scan had the same graph. */
  unchanged: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
});

export const snapshotIssueSchema = z.object({
  package: z.string(),
  version: z.string(),
  /** OSV id, such as `GHSA-xxxx-xxxx-xxxx`. */
  advisory: z.string(),
  /** A key of `counts`. Not an enum, so that released clients accept new ones. */
  severity: z.string(),
  /** The lowest version that fixes it, or null when none is known. */
  fixVersion: z.string().nullable(),
});

/**
 * Response of `GET /v1/snapshots/{id}/issues`. Packages are checked for vulnerabilities after the upload is answered,
 * so the status is `pending` until that finishes. An issue is an advisory, however many packages it affects.
 */
export const snapshotIssuesResponseSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('pending'),
    /** Packages still to be checked. */
    pendingPackages: z.number(),
  }),
  z.object({
    status: z.literal('complete'),
    /**
     * What `scope=new` compared with: `default_branch`, `previous_snapshot`, or `nothing` when there were no results
     * to compare with, in which case no issues are listed.
     */
    comparedWith: z.string().optional(),
    /** Issues in scope by severity, whatever the severity asked for. `unknown` is unscored advisories. */
    counts: z.object({
      malware: z.number(),
      critical: z.number(),
      high: z.number(),
      medium: z.number(),
      low: z.number(),
      unknown: z.number(),
    }),
    /** How many issues are in scope at or above the severity asked for. */
    matching: z.number(),
    /** An entry per affected package version of the matching issues, most severe first. Long lists are cut short. */
    issues: z.array(snapshotIssueSchema),
    /** Packages whose advisories are missing from the result. */
    uncheckedPackages: z.object({
      /** The check failed or was never made. */
      failed: z.number(),
      /** Marked private by the team, so never looked up. */
      private: z.number(),
    }),
  }),
]);

export type SnapshotIssuesQuery = z.infer<typeof snapshotIssuesQuerySchema>;
export type SnapshotIssue = z.infer<typeof snapshotIssueSchema>;
export type SnapshotIssuesResponse = z.infer<typeof snapshotIssuesResponseSchema>;
