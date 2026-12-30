import { RelationshipType } from '@depradar/schema';
import { LockFileParser, ParseOptions } from '../types';
import { DependencyGraph, GraphBuilder, ROOT_PACKAGE_ID } from '../../graphBuilder';
import { DeclaredDependency, DependencyFields, declaredDependencies, readManifest } from '../manifest';
import { parseJson, parseNpmAlias, versionFromTarballUrl } from '../utils';
import { requireHeader } from '../../lockFileHeader';
import { assertNoMergeConflicts } from '../../mergeConflicts';
import { LogLevel, Print } from '@/utils/print';

/** The newest lockfileVersion this parser has been tested with. */
const LATEST_KNOWN_VERSION = 3;

/** An entry of `packages` (lockfileVersion 2 and 3), keyed by its install location. */
type PackageEntry = DependencyFields & {
  /** Only set when it differs from the folder name: aliases and workspace packages. */
  name?: string;
  version?: string;
  resolved?: string;
  /** A symlink to `resolved`: a workspace or a `file:` directory dependency. */
  link?: boolean;
  dev?: boolean;
  optional?: boolean;
  inBundle?: boolean;
};

/** An entry of the nested `dependencies` tree of lockfileVersion 1 (npm 5 and 6). */
type LegacyEntry = {
  version: string;
  requires?: Record<string, string>;
  dependencies?: Record<string, LegacyEntry>;
  dev?: boolean;
  optional?: boolean;
  bundled?: boolean;
};

type PackageLockJson = {
  lockfileVersion?: number;
  packages?: Record<string, PackageEntry>;
  dependencies?: Record<string, LegacyEntry>;
};

/**
 * Parses package-lock.json and npm-shrinkwrap.json, lockfileVersion 1 (npm 5-6), 2 (npm 7-8) and
 * 3 (npm 9+).
 *
 * Packages are keyed by where npm installs them (`node_modules/a/node_modules/b`), so a dependency
 * is resolved the way Node resolves it: the nearest `node_modules` folder up the tree that has it.
 * Workspaces and `file:` directories are part of the project: their dependencies are attributed to
 * the project root and they are not reported as packages.
 */
export default class PackageLockParser implements LockFileParser {
  constructor(private readonly lockFileName = 'package-lock.json') {}

  parse(content: string, options: ParseOptions = {}): DependencyGraph {
    assertNoMergeConflicts(content, this.lockFileName);
    const lock = parseJson<PackageLockJson>(content, this.lockFileName);
    const builder = new GraphBuilder();

    requireHeader(lock.lockfileVersion ?? lock.packages ?? lock.dependencies, 'lockfileVersion', this.lockFileName);
    if ((lock.lockfileVersion ?? 0) > LATEST_KNOWN_VERSION) {
      Print.log(
        `${this.lockFileName} lockfileVersion ${lock.lockfileVersion} is newer than this version of depradar knows; the results may be incomplete`,
        LogLevel.warn,
      );
    }

    let packages: Record<string, PackageEntry>;
    let legacy = false;
    if (lock.packages && Object.keys(lock.packages).length > 0) {
      packages = lock.packages;
    } else if (lock.dependencies && Object.keys(lock.dependencies).length > 0) {
      packages = this.fromLegacyTree(lock.dependencies, options.projectDir);
      legacy = true;
    } else {
      Print.log(`No packages found in ${this.lockFileName}`, LogLevel.info);
      return builder.build();
    }

    new PackageLockTraversal(packages, builder, this.lockFileName, legacy).run();
    return builder.build();
  }

  /**
   * Converts the nested tree of lockfileVersion 1 to the flat, location-keyed `packages` of later
   * versions. Version 1 does not record the project's own dependencies, so they come from
   * package.json, or failing that, are inferred.
   */
  private fromLegacyTree(dependencies: Record<string, LegacyEntry>, projectDir?: string): Record<string, PackageEntry> {
    const packages: Record<string, PackageEntry> = {};

    const walk = (tree: Record<string, LegacyEntry>, parentLocation: string) => {
      for (const [folder, entry] of Object.entries(tree)) {
        const location = `${parentLocation ? `${parentLocation}/` : ''}node_modules/${folder}`;
        const { name, version } = legacyIdentity(folder, entry.version);
        packages[location] = {
          name: name === folder ? undefined : name,
          version,
          dependencies: entry.requires,
          dev: entry.dev,
          optional: entry.optional,
          inBundle: entry.bundled,
        };
        if (entry.dependencies) walk(entry.dependencies, location);
      }
    };
    walk(dependencies, '');

    const manifest = projectDir ? readManifest(projectDir) : undefined;
    if (manifest) {
      packages[''] = {
        dependencies: manifest.dependencies,
        devDependencies: manifest.devDependencies,
        optionalDependencies: manifest.optionalDependencies,
        peerDependencies: manifest.peerDependencies,
        peerDependenciesMeta: manifest.peerDependenciesMeta,
      };
    } else {
      Print.log(
        `${this.lockFileName} (lockfileVersion 1) does not list the project's direct dependencies and no package.json was found; treating top-level packages nothing else requires as direct dependencies`,
        LogLevel.warn,
      );
      packages[''] = inferLegacyRoot(dependencies);
    }
    return packages;
  }
}

class PackageLockTraversal {
  private readonly idByLocation = new Map<string, string>();
  private readonly queue: string[] = [];

  constructor(
    private readonly packages: Record<string, PackageEntry>,
    private readonly builder: GraphBuilder,
    private readonly lockFileName: string,
    /** lockfileVersion 1 merges optional dependencies into `requires`; the child's flag tells them apart. */
    private readonly legacy: boolean,
  ) {}

  run(): void {
    // The project root, plus every workspace and directory dependency (the targets of links).
    const importers = new Set<string>(['']);
    for (const entry of Object.values(this.packages)) {
      if (entry.link && entry.resolved !== undefined) importers.add(entry.resolved);
    }

    for (const importer of importers) {
      const entry = this.packages[importer];
      if (!entry) continue;
      for (const dependency of declaredDependencies(entry, { includeDev: true })) {
        this.link(ROOT_PACKAGE_ID, importer, entry, dependency);
      }
    }

    for (let i = 0; i < this.queue.length; i++) {
      const location = this.queue[i];
      const entry = this.packages[location];
      const id = this.idByLocation.get(location)!;
      // An installed package's devDependencies are never installed
      for (const dependency of declaredDependencies(entry)) {
        this.link(id, location, entry, dependency);
      }
    }
  }

  private link(fromId: string, fromLocation: string, fromEntry: PackageEntry, dependency: DeclaredDependency): void {
    const location = this.resolve(fromLocation, dependency.name);
    if (location === undefined) {
      this.reportMissing(fromId, dependency);
      return;
    }

    const entry = this.packages[location];
    // A workspace or directory dependency: its dependencies are added from the project root.
    if (entry.link) return;
    if (!entry.version) {
      this.builder.warn(`${location} has no version in ${this.lockFileName}, skipping it`);
      return;
    }

    const id = this.builder.addPackage(entry.name ?? dependency.name, entry.version);
    this.builder.addRelationship(
      fromId,
      id,
      this.relationshipType(fromLocation, fromEntry, location, entry, dependency),
    );

    if (!this.idByLocation.has(location)) {
      this.idByLocation.set(location, id);
      this.queue.push(location);
    }
  }

  private relationshipType(
    fromLocation: string,
    fromEntry: PackageEntry,
    location: string,
    entry: PackageEntry,
    dependency: DeclaredDependency,
  ): RelationshipType {
    if (entry.inBundle && fromLocation && location.startsWith(`${fromLocation}/node_modules/`)) {
      return RelationshipType.BundledDependency;
    }
    if (this.legacy && dependency.type === RelationshipType.Dependency && entry.optional && !fromEntry.optional) {
      return RelationshipType.OptionalDependency;
    }
    return dependency.type;
  }

  /** Finds the package `name` resolves to from `fromLocation`, the way Node walks up node_modules folders. */
  private resolve(fromLocation: string, name: string): string | undefined {
    let base = fromLocation;
    for (;;) {
      const candidate = base ? `${base}/node_modules/${name}` : `node_modules/${name}`;
      if (this.packages[candidate]) return candidate;
      if (base === '') return undefined;
      const parent = base.lastIndexOf('/node_modules/');
      base = parent === -1 ? '' : base.slice(0, parent);
    }
  }

  private reportMissing(fromId: string, dependency: DeclaredDependency): void {
    const from = fromId === ROOT_PACKAGE_ID ? 'the project' : fromId;
    if (dependency.optional || dependency.type === RelationshipType.PeerDependency) {
      // Optional dependencies for other platforms, optional peers, and peers npm was told not to
      // install (legacy-peer-deps) are legitimately absent.
      Print.log(`${dependency.name} (${dependency.type} of ${from}) is not installed, skipping`, LogLevel.verbose);
      return;
    }
    this.builder.warn(
      `${dependency.name} is required by ${from} but missing from ${this.lockFileName}; the lockfile may be out of date`,
    );
  }
}

/** The real name and version of a lockfileVersion 1 entry, whose version may be an alias or a URL. */
function legacyIdentity(folder: string, version: string): { name: string; version: string } {
  const alias = parseNpmAlias(version);
  if (alias) return { name: alias.name, version: alias.specifier };
  if (version.includes('://')) return { name: folder, version: versionFromTarballUrl(folder, version) ?? version };
  return { name: folder, version };
}

/** Without package.json, the direct dependencies of a lockfileVersion 1 project are the top-level packages nothing requires. */
function inferLegacyRoot(dependencies: Record<string, LegacyEntry>): PackageEntry {
  const required = new Set<string>();
  const collect = (tree: Record<string, LegacyEntry>) => {
    for (const entry of Object.values(tree)) {
      Object.keys(entry.requires ?? {}).forEach((name) => required.add(name));
      if (entry.dependencies) collect(entry.dependencies);
    }
  };
  collect(dependencies);

  const root = { dependencies: {}, devDependencies: {}, optionalDependencies: {} } as Required<
    Pick<PackageEntry, 'dependencies' | 'devDependencies' | 'optionalDependencies'>
  >;
  for (const [name, entry] of Object.entries(dependencies)) {
    if (required.has(name)) continue;
    const field = entry.dev ? 'devDependencies' : entry.optional ? 'optionalDependencies' : 'dependencies';
    root[field][name] = entry.version;
  }
  return root;
}
