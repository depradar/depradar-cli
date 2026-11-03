import { DependencyGraph, DependencyNode, DependencyEdge, ComponentType, RelationshipType } from '@depradar/schema';
import { LockFileParser } from '../types';
import { LogLevel, Print } from '@/utils/print';

type PackageLockJson = {
  name: string;
  version: string;
  lockfileVersion: number;
  requires?: boolean;
  packages?: Record<string, PackageLockPackage>;
};

type DependencyBase = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

type PackageLockPackage = DependencyBase & {
  version?: string;
  peerDependenciesMeta?: Record<string, { optional: boolean }>;
};

const RELATIONSHIP_TYPE_FIELD_MAPPING: Record<keyof DependencyBase, RelationshipType> = {
  dependencies: RelationshipType.Dependency,
  devDependencies: RelationshipType.DevDependency,
  optionalDependencies: RelationshipType.OptionalDependency,
  peerDependencies: RelationshipType.PeerDependency,
} as const;

export default class PackageLockParser implements LockFileParser {
  parse(content: string): DependencyGraph {
    const lockJson = JSON.parse(content) as PackageLockJson;
    const components: DependencyNode[] = [];
    const relationships: DependencyEdge[] = [];
    const visited = new Set<string>();

    if (!lockJson.packages || Object.keys(lockJson.packages).length === 0) {
      Print.log('No packages found in package-lock.json', LogLevel.info);
      return { components: [], relationships: [] };
    }

    // Get the root package entry (the one with an empty string key) to extract the main dependencies
    const rootPackage = lockJson.packages[''];

    function extractPackageName(path: string): string {
      if (path.startsWith('node_modules/')) {
        const parts = path.split('node_modules/').filter(Boolean);
        return parts[parts.length - 1]; // handles nested cases
      }
      return path;
    }

    /**
     * Generate all possible hoisted locations for a dependency
     * For a package at node_modules/a/node_modules/b/node_modules/c
     * looking for dependency x, returns:
     * - node_modules/a/node_modules/b/node_modules/c/node_modules/x
     * - node_modules/a/node_modules/b/node_modules/x
     * - node_modules/a/node_modules/x
     * - node_modules/x
     */
    function getPossibleDependencyPaths(parentPackage: string | undefined, depName: string): string[] {
      if (!parentPackage) {
        return [`node_modules/${depName}`];
      }

      const paths: string[] = [];

      // Start with the most nested location (directly under parent)
      paths.push(`${parentPackage}/node_modules/${depName}`);

      // Walk up the node_modules hierarchy
      const parts = parentPackage.split('/node_modules/').filter(Boolean);

      // For each level, build the path up to that point and add node_modules/depName
      for (let i = parts.length - 1; i >= 0; i--) {
        const ancestorPath = parts.slice(0, i).join('/node_modules/');
        if (ancestorPath) {
          paths.push(`node_modules/${ancestorPath}/node_modules/${depName}`);
        }
      }

      // Finally, check at the root level
      paths.push(`node_modules/${depName}`);

      return paths;
    }

    // Use iterative processing with a queue to avoid stack overflow
    type QueueItem = {
      packageData: PackageLockPackage;
      packagePath?: string;
      packageVersion?: string;
    };

    const queue: QueueItem[] = [];

    if (rootPackage) {
      queue.push({ packageData: rootPackage, packagePath: undefined, packageVersion: undefined });
    }

    while (queue.length > 0) {
      const { packageData, packagePath, packageVersion } = queue.shift()!;

      for (const dependencyField of Object.keys(RELATIONSHIP_TYPE_FIELD_MAPPING) as (keyof DependencyBase)[]) {
        const deps = packageData[dependencyField];
        if (!deps) continue;

        for (const [depName] of Object.entries(deps)) {
          // Check all possible hoisted locations
          const possiblePaths = getPossibleDependencyPaths(packagePath, depName);
          let depPackageEntry: PackageLockPackage | undefined;
          let resolvedPath: string | undefined;

          for (const path of possiblePaths) {
            if (lockJson.packages?.[path]) {
              depPackageEntry = lockJson.packages[path];
              resolvedPath = path;
              break;
            }
          }

          const depVersion = depPackageEntry?.version;

          if (!depPackageEntry || !depVersion) {
            // Check if it's optional - if so we can skip it, otherwise throw an error
            if (packageData.peerDependenciesMeta?.[depName]?.optional) {
              Print.log(
                `Optional peer dependency ${depName} not found in package-lock.json, skipping`,
                LogLevel.verbose,
              );
              continue;
            }
            throw new Error(`Could not find version for dependency ${depName} in package-lock.json`);
          }

          const depComponentId = `${depName}@${depVersion}`;

          // Always add the relationship, even if the component was already visited
          relationships.push({
            from: packagePath ? `${extractPackageName(packagePath)}@${packageVersion}` : '', // Empty string for root
            to: depComponentId,
            type: RELATIONSHIP_TYPE_FIELD_MAPPING[dependencyField],
          });

          // Only add component and queue if not already visited
          if (!visited.has(depComponentId)) {
            visited.add(depComponentId);
            components.push({ id: depComponentId, name: depName, version: depVersion, type: ComponentType.Package });

            // Add to queue for iterative processing instead of recursing
            queue.push({
              packageData: depPackageEntry,
              packagePath: resolvedPath,
              packageVersion: depVersion,
            });
          }
        }
      }
    }

    return {
      components,
      relationships,
    };
  }
}
