import { z } from 'zod';
import { Ecosystem, ScanErrorCode } from './enums';
import { languageGraphSchema } from './graph';
import { branchNameSchema, projectPathSchema, repositoryNameSchema } from './names';

/** The most projects, and the most skipped folders, that one scan can list. */
export const MAX_PROJECTS = 1_000;

/** One language of a project: a hash of the graph that was read, or why it couldn't be. */
const languageSummarySchema = z.union([
  z.object({ ecosystem: z.enum(Ecosystem), hash: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  z.object({ ecosystem: z.enum(Ecosystem), error: z.enum(ScanErrorCode) }).strict(),
]);

/**
 * Body of `POST /v1/scans`, which starts a scan of a repository's branch. It lists the projects found without their
 * packages, so that the server can say which ones it needs.
 */
export const scanCreateRequestSchema = z
  .object({
    repository: repositoryNameSchema,
    branch: branchNameSchema,
    /** The branch a pull request will be merged into, when the CI provider says. */
    targetBranch: branchNameSchema.optional(),
    cliVersion: z.string().min(1).max(64),
    /**
     * Every language this client can read, whether or not the repository uses it. When a later version reads another
     * one, its first results aren't mistaken for new issues.
     */
    ecosystems: z.array(z.enum(Ecosystem)).min(1),
    /** Whether part of the repository wasn't looked at. Projects missing from a partial scan aren't taken as deleted. */
    partial: z.boolean(),
    projects: z
      .array(
        z
          .object({
            path: projectPathSchema,
            /** How many packages it has, which helps to pick the main projects when a plan can't take them all. */
            packageCount: z.number().int().min(0),
            graphs: z.array(languageSummarySchema).min(1),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_PROJECTS)
      .refine((projects) => new Set(projects.map(({ path }) => path)).size === projects.length, 'Project paths repeat'),
    /**
     * Folders with dependencies that were left out because of their name, such as `examples/basic`. When there are too
     * many to list, `partial` has to be set, or the rest would count as deleted.
     */
    skippedPaths: z.array(projectPathSchema).max(MAX_PROJECTS),
  })
  .strict();

export enum ProjectAction {
  /** Send its graphs with `POST /v1/scans/{id}/projects`. */
  Upload = 'upload',
  /** The server already has these results. */
  Unchanged = 'unchanged',
  /** The team chose to ignore the project. */
  Ignored = 'ignored',
  /** The team's plan has no room for another project. */
  OverLimit = 'over_limit',
}

/** A successful response from `POST /v1/scans`. */
export const scanCreateResponseSchema = z.object({
  id: z.string(),
  /** The branch's results in the DepRadar app. */
  url: z.url(),
  projects: z.array(z.object({ path: z.string(), action: z.enum(ProjectAction) })),
});

/**
 * Body of `POST /v1/scans/{id}/projects`, which may be gzipped (`Content-Encoding: gzip`). Holds every language that
 * could be read. The server keeps the last results of the ones that were reported as failed.
 */
export const scanProjectRequestSchema = z
  .object({
    path: projectPathSchema,
    graphs: z.array(languageGraphSchema).min(1),
  })
  .strict();

/** A successful response from `POST /v1/scans/{id}/projects`. */
export const scanProjectResponseSchema = z.object({
  message: z.string(),
  /** Set when the graph was received but not stored, because an anti-abuse ceiling was hit. */
  rateLimited: z.boolean().optional(),
});

/**
 * Body of `PATCH /v1/scans/{id}`. Finishes a scan without the projects that haven't arrived, for a client that couldn't
 * upload them. The server otherwise waits for a few minutes.
 */
export const scanUpdateRequestSchema = z.object({ finished: z.literal(true) }).strict();

export type ScanUpdateRequest = z.infer<typeof scanUpdateRequestSchema>;
export type ScanCreateRequest = z.infer<typeof scanCreateRequestSchema>;
export type ScanCreateResponse = z.infer<typeof scanCreateResponseSchema>;
export type ScanProjectRequest = z.infer<typeof scanProjectRequestSchema>;
export type ScanProjectResponse = z.infer<typeof scanProjectResponseSchema>;
