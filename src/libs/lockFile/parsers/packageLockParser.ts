import { DependencyGraph, DependencyNode, DependencyEdge, ComponentType, RelationshipType } from '@/libs/types';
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

    if (!lockJson.packages || Object.keys(lockJson.packages).length === 0) {
      Print.log('No packages found in package-lock.json', LogLevel.info);
      return { components: [], relationships: [] };
    }

    // Get the root package entry (the one with an empty string key) to extract the main dependencies
    // For each dependency, check its child dependency and get the version from the packages section - do this recursively infinite levels deep
    const rootPackage = lockJson.packages[''];

    function extractPackageName(path: string): string {
      if (path.startsWith('node_modules/')) {
        const parts = path.split('node_modules/').filter(Boolean);
        return parts[parts.length - 1]; // handles nested cases
      }
      return path;
    }

    function processPackage(packageData: PackageLockPackage, parentPackage?: string, parentPackageVersion?: string) {
      // console.log('Processing package:', packageData.version, 'with parent:', parentPackage);
      for (const dependencyField of Object.keys(RELATIONSHIP_TYPE_FIELD_MAPPING) as (keyof DependencyBase)[]) {
        const deps = packageData[dependencyField];
        if (!deps) continue;

        for (const [depName] of Object.entries(deps)) {
          // console.log('Processing dependency:', depName);
          const depPackageEntry =
            lockJson.packages?.[`${parentPackage}/node_modules/${depName}`] ||
            lockJson.packages?.[`node_modules/${depName}`]; // TODO: figure out why some dependencies are nested and some are not
          const depVersion = depPackageEntry?.version;

          if (!depVersion) {
            throw new Error(`Could not find version for dependency ${depName} in package-lock.json`);
          }

          const packagePath = parentPackage ? `${parentPackage}/node_modules/${depName}` : `node_modules/${depName}`;
          processPackage(depPackageEntry, packagePath, depVersion);

          const depComponentId = `${depName}@${depVersion}`;
          components.push({ id: depComponentId, name: depName, version: depVersion, type: ComponentType.Package });
          relationships.push({
            from: parentPackage ? `${extractPackageName(parentPackage)}@${parentPackageVersion}` : 'root',
            to: depComponentId,
            type: RELATIONSHIP_TYPE_FIELD_MAPPING[dependencyField],
          });
        }
      }
    }

    if (rootPackage) {
      processPackage(rootPackage);
    }

    return {
      components,
      relationships,
    };
  }
}
