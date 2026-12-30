import { z } from 'zod';
import { Ecosystem, PackageManager, RelationshipType, RuntimeName } from './enums';

/**
 * `from` value marking an edge from the project itself. These edges identify its direct dependencies, unless the graph
 * doesn't know which those are (`knows.direct`). Then they only say which packages are for development.
 */
export const ROOT_PACKAGE_ID = '';

export const packageNodeSchema = z.object({
  /**
   * Identifies the package within one graph; relationships reference it. Any string unique within the graph works. The
   * server stores one node per package version, so ids that resolve to the same name and version are merged.
   */
  id: z.string().min(1),
  name: z.string().min(1),
  version: z.string().min(1),
});

export const packageEdgeSchema = z.object({
  /** Parent package id, or {@link ROOT_PACKAGE_ID} for the project. */
  from: z.string(),
  to: z.string().min(1),
  type: z.enum(RelationshipType),
});

/** A package the project asks for without saying which version it uses, such as `requests>=2.0`. */
export const unresolvedPackageSchema = z.object({
  name: z.string().min(1),
  /** The versions it accepts, as written in the project. Left out when it accepts any. */
  range: z.string().min(1).optional(),
  type: z.enum(RelationshipType),
});

/**
 * What the source of a graph can tell. A lockfile without links still lists every package, but the app can't show how
 * one got in, so it has to know the difference between "none" and "not known".
 */
export const graphKnowledgeSchema = z.object({
  /** Which packages the project asks for itself. */
  direct: z.boolean(),
  /** Which package brought in which. */
  links: z.boolean(),
  /** Which packages are only used in development. */
  devDependencies: z.boolean(),
  /** Whether every installed package is listed. */
  complete: z.boolean(),
});

/** The packages of one language in one project. */
export const languageGraphSchema = z
  .object({
    ecosystem: z.enum(Ecosystem),
    /** Lets the app show fixes in the form the package manager reads. */
    packageManager: z.enum(PackageManager).optional(),
    /** The runtime versions the project targets. */
    runtimes: z.array(z.object({ name: z.enum(RuntimeName), version: z.string().min(1).max(64) })).max(20),
    knows: graphKnowledgeSchema,
    packages: z.array(packageNodeSchema),
    relationships: z.array(packageEdgeSchema),
    unresolved: z.array(unresolvedPackageSchema),
  })
  .strict();

export type PackageNode = z.infer<typeof packageNodeSchema>;
export type PackageEdge = z.infer<typeof packageEdgeSchema>;
export type UnresolvedPackage = z.infer<typeof unresolvedPackageSchema>;
export type GraphKnowledge = z.infer<typeof graphKnowledgeSchema>;
export type LanguageGraph = z.infer<typeof languageGraphSchema>;
