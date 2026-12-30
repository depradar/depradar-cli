import { z } from 'zod';

/** Severities a build can be failed on. Each includes everything above it, and malicious packages. */
export enum SeverityThreshold {
  /** Also includes unscored advisories. */
  Low = 'low',
  Medium = 'medium',
  High = 'high',
  Critical = 'critical',
}

/** Which issues `GET /v1/scans/{id}/issues` covers. */
export enum IssueScope {
  /**
   * What the scan brought in. For the default branch and other monitored branches, issues that weren't in the branch's
   * previous scan. For any other branch, issues in packages it adds or changes that aren't open anywhere in the
   * repository on the default branch.
   */
  New = 'new',
  All = 'all',
}

/** Why a project's packages aren't covered by the answer. */
export enum UncheckedReason {
  Failed = 'failed',
  OverLimit = 'over_limit',
  /** A graph was received but not stored, because of an anti-abuse ceiling, or never arrived. */
  NotReceived = 'not_received',
}

/** Query of `GET /v1/scans/{id}/issues`, which answers for a scan the API key's team started in the last hour. */
export const scanIssuesQuerySchema = z.object({
  /** Which issues to list. */
  severity: z.enum(SeverityThreshold),
  scope: z.enum(IssueScope).default(IssueScope.New),
});

export const scanIssueSchema = z.object({
  /** Path of the project it is in. */
  project: z.string(),
  ecosystem: z.string(),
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
 * Response of `GET /v1/scans/{id}/issues`. Packages are checked for vulnerabilities after each upload is answered, so
 * the status is `pending` until every project has arrived and been checked. An issue is a vulnerability in a project,
 * however many of its packages it affects.
 */
export const scanIssuesResponseSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('pending'),
    /** Packages still to be checked. */
    pendingPackages: z.number(),
  }),
  z.object({
    status: z.literal('complete'),
    /**
     * What `scope=new` compared with: `default_branch`, `previous_scan`, or `nothing` when there were no results to
     * compare with, in which case no issues are listed.
     */
    comparedWith: z.string().optional(),
    /** What the branch changes. Left out when there is nothing to compare with. */
    change: z
      .object({
        added: z.number(),
        updated: z.number(),
        removed: z.number(),
        introducedIssues: z.number(),
        fixedIssues: z.number(),
      })
      .optional(),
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
    issues: z.array(scanIssueSchema),
    /** Issues this branch still has that the default branch has already fixed. They never count as new. */
    fixedOnDefaultBranch: z.number(),
    /** Packages whose advisories are missing from the result. */
    uncheckedPackages: z.object({
      /** The check failed or was never made. */
      failed: z.number(),
      /** Marked private by the team, so never looked up. */
      private: z.number(),
      /** The project doesn't say which version it uses. */
      unresolved: z.number(),
    }),
    /** Projects the result leaves out, wholly or for one language. `reason` is a value of {@link UncheckedReason}. */
    uncheckedProjects: z.array(z.object({ path: z.string(), reason: z.string() })),
  }),
]);

export type ScanIssuesQuery = z.infer<typeof scanIssuesQuerySchema>;
export type ScanIssue = z.infer<typeof scanIssueSchema>;
export type ScanIssuesResponse = z.infer<typeof scanIssuesResponseSchema>;
