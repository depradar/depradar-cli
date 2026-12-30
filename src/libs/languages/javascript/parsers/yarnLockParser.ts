import fs from 'fs';
import path from 'path';
import { parse as parseYaml } from 'yaml';
import { RelationshipType } from '@depradar/schema';
import { LockFileParser, ParseOptions } from '../types';
import { DependencyGraph, GraphBuilder, ROOT_PACKAGE_ID } from '../../graphBuilder';
import { DeclaredDependency, declaredDependencies, PackageManifest, readManifest, readWorkspaces } from '../manifest';
import { parseNpmAlias, splitNameAndSpecifier, versionFromTarballUrl } from '../utils';
import { requireHeader } from '../../lockFileHeader';
import { assertNoMergeConflicts } from '../../mergeConflicts';
import { LogLevel, Print } from '@/utils/print';

const LOCK_FILE_NAME = 'yarn.lock';
/** The newest yarn berry lockfile format (`__metadata.version`) this parser has been tested with. */
const LATEST_KNOWN_BERRY_VERSION = 10;

/** One resolved package, whichever lockfile format it came from. */
type YarnPackage = {
  /** Unique within the lockfile. */
  key: string;
  name: string;
  version: string;
  dependencies: DeclaredDependency[];
  /** Berry only: classic lockfiles do not record peer dependencies. */
  peers: DeclaredDependency[];
  /** Berry only: the folder of a workspace, relative to the project root ('.' for the root). */
  workspace?: string;
};

type Lockfile = {
  /** Every descriptor (`name@range`) in the lockfile and the package it resolves to. */
  descriptors: Map<string, YarnPackage>;
  /**
   * Berry only: descriptors that yarn bound to the workspace that declared them, keyed without the
   * binding. Yarn appends `::locator=<workspace>` to a `patch:` (or other path-relative) descriptor
   * in the lockfile key, but not where the descriptor is used as a dependency.
   */
  boundDescriptors: Map<string, { locator: string; pkg: YarnPackage }[]>;
  packages: YarnPackage[];
  berry: boolean;
};

/** A berry `resolutions` entry of the root package.json: `[parent[@reference]/]name[@range]`. */
type Resolution = {
  from?: { name: string; reference?: string };
  name: string;
  range?: string;
  /** The range every matching dependency is resolved with instead. */
  replacement: string;
};

/** Berry catalogs from .yarnrc.yml: '' is the default `catalog`, others are from `catalogs`. */
type Catalogs = Map<string, Record<string, string>>;

type ParsedEntry = Record<string, unknown> & {
  version?: string;
  resolution?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  dependenciesMeta?: Record<string, { optional?: string } | null>;
  peerDependenciesMeta?: Record<string, { optional?: string } | null>;
};

/**
 * Parses yarn.lock from yarn classic (v1) and yarn berry (2+).
 *
 * Classic lockfiles do not record the project's own dependencies or any workspace, so they are read
 * from package.json and the workspace manifests. Berry lockfiles include each workspace, but merge
 * its dev and optional dependencies into `dependencies`, so the manifests are read (when present)
 * to tell them apart.
 */
export default class YarnLockParser implements LockFileParser {
  parse(content: string, options: ParseOptions = {}): DependencyGraph {
    assertNoMergeConflicts(content, LOCK_FILE_NAME);
    const lockfile = /^__metadata:/m.test(content) ? readBerryLockfile(content) : readClassicLockfile(content);
    if (!lockfile.berry && lockfile.packages.length === 0) {
      requireHeader(/^#\s*yarn lockfile v1\b/m.exec(content), '"yarn lockfile v1" comment', LOCK_FILE_NAME);
    }
    return new YarnTraversal(lockfile, options.projectDir).run();
  }
}

type QueueItem = {
  pkg: YarnPackage;
  id: string;
  /** What this package's parent provides, which is where its peer dependencies resolve from. */
  scope: Map<string, YarnPackage>;
};

class YarnTraversal {
  private readonly builder = new GraphBuilder();
  private readonly visited = new Set<string>();
  private readonly queue: QueueItem[] = [];
  private workspaceNames = new Set<string>();
  private resolutions: Resolution[] = [];
  private catalogs: Catalogs | undefined;
  /** Berry only: the root workspace, which yarn binds the descriptors from `resolutions` to. */
  private rootWorkspace: YarnPackage | undefined;
  private packagesByName: Map<string, YarnPackage[]> | undefined;

  constructor(
    private readonly lockfile: Lockfile,
    private readonly projectDir: string | undefined,
  ) {}

  run(): DependencyGraph {
    for (const { workspace, dependencies } of this.importerDependencies()) {
      const scope = new Map<string, YarnPackage>();
      for (const dependency of dependencies) {
        const pkg = this.resolve(ROOT_PACKAGE_ID, dependency, workspace);
        if (pkg) {
          scope.set(dependency.name, pkg);
          this.addEdge(ROOT_PACKAGE_ID, pkg, dependency.type);
        }
      }
      this.enqueueChildren(scope);
    }

    for (let i = 0; i < this.queue.length; i++) {
      const { pkg, id, scope } = this.queue[i];
      const childScope = new Map<string, YarnPackage>();

      for (const dependency of pkg.dependencies) {
        const child = this.resolve(id, dependency, pkg);
        if (!child) continue;
        childScope.set(dependency.name, child);
        this.addEdge(id, child, dependency.type);
      }
      for (const peer of pkg.peers) {
        const provided = scope.get(peer.name);
        if (!provided) {
          Print.log(`${peer.name} (peer of ${id}) is not provided, skipping`, LogLevel.verbose);
          continue;
        }
        // A package passes its own peers on to its children
        childScope.set(peer.name, provided);
        this.addEdge(id, provided, RelationshipType.PeerDependency);
      }
      this.enqueueChildren(childScope, pkg);
    }

    return this.builder.build();
  }

  /** The direct dependencies of the root and each workspace, classified. */
  private importerDependencies(): { workspace?: YarnPackage; dependencies: DeclaredDependency[] }[] {
    const rootManifest = this.projectDir ? readManifest(this.projectDir) : undefined;

    if (this.lockfile.berry) {
      const workspaces = this.lockfile.packages.filter((pkg) => pkg.workspace !== undefined);
      this.workspaceNames = new Set(workspaces.map((ws) => ws.name));
      this.rootWorkspace = workspaces.find((ws) => ws.workspace === '.');
      this.resolutions = parseResolutions(rootManifest?.resolutions);
      this.catalogs = this.projectDir ? readCatalogs(this.projectDir) : undefined;
      return workspaces.map((ws) => {
        const manifest =
          this.projectDir && rootManifest ? readManifest(path.join(this.projectDir, ws.workspace!)) : undefined;
        const dependencies = manifest ? classifyFromManifest(ws.dependencies, manifest) : ws.dependencies;
        return { workspace: ws, dependencies };
      });
    }

    if (!this.projectDir || !rootManifest) {
      this.builder.warn(
        `${LOCK_FILE_NAME} (yarn v1) does not list the project's direct dependencies and no package.json was found; treating packages nothing else depends on as direct dependencies`,
      );
      return [{ dependencies: this.inferRootDependencies() }];
    }

    const workspaces = readWorkspaces(this.projectDir, rootManifest);
    this.workspaceNames = new Set(workspaces.map((ws) => ws.manifest.name).filter((name) => name !== undefined));
    // yarn v1 does not install the project's own peer dependencies
    return workspaces.map((ws) => ({
      dependencies: declaredDependencies(ws.manifest, { includeDev: true, includePeers: false }),
    }));
  }

  private inferRootDependencies(): DeclaredDependency[] {
    const depended = new Set<YarnPackage>();
    for (const pkg of this.lockfile.packages) {
      for (const dependency of pkg.dependencies) {
        const target = this.lookup(dependency.name, dependency.range);
        if (target) depended.add(target);
      }
    }
    const result: DeclaredDependency[] = [];
    for (const [descriptor, pkg] of this.lockfile.descriptors) {
      if (depended.has(pkg)) continue;
      const { name, specifier } = splitNameAndSpecifier(descriptor);
      result.push({ name, range: specifier, type: RelationshipType.Dependency, optional: false });
    }
    return result;
  }

  private enqueueChildren(scope: Map<string, YarnPackage>, parent?: YarnPackage): void {
    for (const pkg of new Set(scope.values())) {
      if (pkg === parent || pkg.workspace !== undefined) continue;
      // A package with peers is a different instance for each set of peers it is given.
      const peerSignature = pkg.peers.map((peer) => scope.get(peer.name)?.key ?? '').join('\0');
      const visitKey = `${pkg.key}\0${peerSignature}`;
      if (this.visited.has(visitKey)) continue;
      this.visited.add(visitKey);
      this.queue.push({ pkg, id: this.builder.addPackage(pkg.name, pkg.version), scope });
    }
  }

  private addEdge(fromId: string, pkg: YarnPackage, type: RelationshipType): void {
    // Workspaces are part of the project; their own dependencies are added from the root.
    if (pkg.workspace !== undefined) return;
    this.builder.addRelationship(fromId, this.builder.addPackage(pkg.name, pkg.version), type);
  }

  private resolve(fromId: string, dependency: DeclaredDependency, parent?: YarnPackage): YarnPackage | undefined {
    const pkg = this.lookup(dependency.name, dependency.range, parent);
    if (pkg) return pkg;

    // yarn v1 does not lock workspace packages
    if (this.workspaceNames.has(dependency.name)) return undefined;
    const from = fromId === ROOT_PACKAGE_ID ? 'the project' : fromId;
    if (dependency.optional) {
      Print.log(
        `${dependency.name}@${dependency.range} (optional, of ${from}) is not locked, skipping`,
        LogLevel.verbose,
      );
    } else if (
      dependency.range.startsWith('catalog:') &&
      this.fromCatalog(dependency.name, dependency.range) === undefined &&
      lockedVersions(this.lockedPackages(dependency.name)).size > 1
    ) {
      this.builder.warn(
        `${dependency.name}@${dependency.range} is required by ${from} but cannot be resolved: no catalog in ` +
          `.yarnrc.yml gives its range, and ${LOCK_FILE_NAME} locks more than one version of it`,
      );
    } else {
      this.builder.warn(
        `${dependency.name}@${dependency.range} is required by ${from} but missing from ${LOCK_FILE_NAME}; the lockfile may be out of date`,
      );
    }
    return undefined;
  }

  /**
   * Finds the package a dependency of `parent` (a package or, for direct dependencies, a workspace)
   * resolves to.
   */
  private lookup(name: string, range: string, parent?: YarnPackage): YarnPackage | undefined {
    if (!this.lockfile.berry) return this.lockfile.descriptors.get(`${name}@${range}`);

    // Berry rewrites a dependency matched by `resolutions` before locking it, so the lockfile only
    // has the replacement. The packages keep the range they declared.
    const replacement = this.resolutionFor(name, range, parent);
    if (replacement !== undefined) {
      const pkg = this.find(name, this.fromCatalog(name, replacement) ?? replacement, this.rootWorkspace);
      if (pkg) return pkg;
    }

    if (range.startsWith('catalog:')) {
      const catalogRange = this.fromCatalog(name, range);
      if (catalogRange !== undefined) return this.find(name, catalogRange, parent);
      return this.onlyLockedVersion(name);
    }
    return this.find(name, range, parent);
  }

  private find(name: string, range: string, locator?: YarnPackage): YarnPackage | undefined {
    const { descriptors, boundDescriptors } = this.lockfile;
    const candidates = [`${name}@${range}`];
    // Berry normalizes registry ranges to `npm:<range>`, but not always in the same places
    if (!range.includes(':')) candidates.push(`${name}@npm:${range}`);
    if (range.startsWith('npm:')) candidates.push(`${name}@${range.slice('npm:'.length)}`);

    for (const candidate of candidates) {
      const pkg = descriptors.get(candidate);
      if (pkg) return pkg;
    }
    for (const candidate of candidates) {
      const bound = boundDescriptors.get(candidate);
      if (!bound) continue;
      const wanted = locator && encodeURIComponent(locator.key);
      return (bound.find((entry) => entry.locator === wanted) ?? bound[0]).pkg;
    }
    return undefined;
  }

  /** The replacement range from the first `resolutions` entry that matches, as berry applies them. */
  private resolutionFor(name: string, range: string, parent?: YarnPackage): string | undefined {
    for (const resolution of this.resolutions) {
      if (resolution.name !== name) continue;
      const { range: wantedRange } = resolution;
      if (wantedRange !== undefined && withoutNpmProtocol(wantedRange) !== withoutNpmProtocol(range)) continue;
      if (resolution.from) {
        if (!parent || parent.name !== resolution.from.name) continue;
        const reference = resolution.from.reference;
        if (reference !== undefined && !referencesPackage(reference, parent)) continue;
      }
      return resolution.replacement;
    }
    return undefined;
  }

  /** The range a `catalog:` or `catalog:<name>` specifier stands for, when .yarnrc.yml was read. */
  private fromCatalog(name: string, range: string): string | undefined {
    if (!range.startsWith('catalog:')) return undefined;
    return this.catalogs?.get(range.slice('catalog:'.length))?.[name];
  }

  /**
   * Without .yarnrc.yml a `catalog:` dependency cannot be resolved by its range, but a catalog has
   * one range per package: when only one version of the package is locked, it is that one. A
   * patched package is locked twice at the same version, with and without the patch.
   */
  private onlyLockedVersion(name: string): YarnPackage | undefined {
    const locked = this.lockedPackages(name);
    if (lockedVersions(locked).size !== 1) return undefined;
    // Prefer the patched entry, which is what yarn installs when a patch exists
    return locked.find((pkg) => pkg.key.includes('@patch:')) ?? locked[0];
  }

  /** Every locked entry of a package, workspaces excluded. */
  private lockedPackages(name: string): YarnPackage[] {
    if (!this.packagesByName) {
      this.packagesByName = new Map();
      for (const pkg of this.lockfile.packages) {
        if (pkg.workspace !== undefined) continue;
        const list = this.packagesByName.get(pkg.name) ?? [];
        list.push(pkg);
        this.packagesByName.set(pkg.name, list);
      }
    }
    return this.packagesByName.get(name) ?? [];
  }
}

function lockedVersions(packages: YarnPackage[]): Set<string> {
  return new Set(packages.map((pkg) => pkg.version));
}

function withoutNpmProtocol(range: string): string {
  return range.startsWith('npm:') ? range.slice('npm:'.length) : range;
}

/** Whether the reference in `parent@reference/name` names this package (berry compares it to its locator). */
function referencesPackage(reference: string, pkg: YarnPackage): boolean {
  const normalized = withoutNpmProtocol(reference);
  return normalized === withoutNpmProtocol(splitNameAndSpecifier(pkg.key).specifier) || normalized === pkg.version;
}

const PACKAGE_NAME = String.raw`(?:@[^/@]+/[^/@]+|[^/@]+)`;
const RESOLUTION_PATTERN = new RegExp(String.raw`^(?:(${PACKAGE_NAME})(?:@([^/]+))?/)?(${PACKAGE_NAME})(?:@(.+))?$`);

/** Parses the root manifest's `resolutions`, in order: the first entry that matches applies. */
export function parseResolutions(resolutions: Record<string, string> | undefined): Resolution[] {
  const result: Resolution[] = [];
  for (const [pattern, replacement] of Object.entries(resolutions ?? {})) {
    if (typeof replacement !== 'string') continue;
    // yarn v1 globs (`**/name`, `parent/**/name`) are not supported by berry; read them as best we can
    const match = RESOLUTION_PATTERN.exec(pattern.replace(/^(?:\*\*\/)+/, '').replace(/\/\*\*\//g, '/'));
    if (!match) {
      Print.log(`Ignoring the resolution ${pattern}, which depradar cannot read`, LogLevel.verbose);
      continue;
    }
    const [, fromName, fromReference, name, range] = match;
    result.push({
      from: fromName ? { name: fromName, reference: fromReference } : undefined,
      name,
      range,
      replacement,
    });
  }
  return result;
}

/** Reads the catalogs from `<projectDir>/.yarnrc.yml`, or returns undefined when there are none. */
function readCatalogs(projectDir: string): Catalogs | undefined {
  const file = path.join(projectDir, '.yarnrc.yml');
  if (!fs.existsSync(file)) return undefined;
  let config: { catalog?: unknown; catalogs?: unknown } | undefined;
  try {
    config = parseYaml(fs.readFileSync(file, 'utf8'), { schema: 'failsafe' }) as typeof config;
  } catch (error) {
    Print.log(
      `Could not read the catalogs in ${file}: ${error instanceof Error ? error.message : error}`,
      LogLevel.verbose,
    );
    return undefined;
  }
  const catalogs: Catalogs = new Map();
  const addCatalog = (name: string, catalog: unknown) => {
    if (!isPlainObject(catalog)) return;
    // Anything but a range (a list, a nested map) is not a valid catalog entry
    const ranges = Object.entries(catalog).filter((entry): entry is [string, string] => typeof entry[1] === 'string');
    if (ranges.length > 0) catalogs.set(name, Object.fromEntries(ranges));
  };
  if (isPlainObject(config)) {
    addCatalog('', config.catalog);
    if (isPlainObject(config.catalogs)) {
      for (const [name, catalog] of Object.entries(config.catalogs)) addCatalog(name, catalog);
    }
  }
  return catalogs.size > 0 ? catalogs : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Berry lists every dependency of a workspace under `dependencies`. The manifest says which were
 * dev or optional; the lockfile stays the source of truth for what is installed.
 */
function classifyFromManifest(dependencies: DeclaredDependency[], manifest: PackageManifest): DeclaredDependency[] {
  const declared = new Map(
    declaredDependencies(manifest, { includeDev: true, includePeers: false })
      .reverse() // so dependencies and optionalDependencies win over devDependencies
      .map((dependency) => [dependency.name, dependency]),
  );
  return dependencies.map((dependency) => {
    const type = declared.get(dependency.name)?.type ?? dependency.type;
    return { ...dependency, type, optional: type === RelationshipType.OptionalDependency };
  });
}

function readBerryLockfile(content: string): Lockfile {
  let parsed: Record<string, ParsedEntry>;
  try {
    // The failsafe schema keeps every scalar a string (yarn 2 and 3 leave versions like 1.10 unquoted)
    parsed = parseYaml(content, { schema: 'failsafe' }) as Record<string, ParsedEntry>;
  } catch (error) {
    throw new Error(`Could not parse ${LOCK_FILE_NAME}: ${error instanceof Error ? error.message : error}`, {
      cause: error,
    });
  }

  const metadataVersion = Number((parsed.__metadata as ParsedEntry | undefined)?.version);
  if (metadataVersion > LATEST_KNOWN_BERRY_VERSION) {
    Print.log(
      `${LOCK_FILE_NAME} uses lockfile format ${metadataVersion}, newer than this version of depradar knows; the results may be incomplete`,
      LogLevel.warn,
    );
  }

  const lockfile: Lockfile = { descriptors: new Map(), boundDescriptors: new Map(), packages: [], berry: true };
  for (const [key, entry] of Object.entries(parsed)) {
    if (key === '__metadata' || !entry || typeof entry !== 'object') continue;

    const resolution = entry.resolution ?? key.split(/,\s*/)[0];
    const { name, specifier } = splitNameAndSpecifier(resolution);
    const isOptional = (dep: string) => entry.dependenciesMeta?.[dep]?.optional === 'true';
    const isOptionalPeer = (dep: string) => entry.peerDependenciesMeta?.[dep]?.optional === 'true';

    const pkg: YarnPackage = {
      key: resolution,
      name,
      version: entry.version ?? specifier,
      dependencies: Object.entries(entry.dependencies ?? {}).map(([dep, range]) => ({
        name: dep,
        range,
        type: isOptional(dep) ? RelationshipType.OptionalDependency : RelationshipType.Dependency,
        optional: isOptional(dep),
      })),
      peers: Object.entries(entry.peerDependencies ?? {}).map(([dep, range]) => ({
        name: dep,
        range,
        type: RelationshipType.PeerDependency,
        optional: isOptionalPeer(dep),
      })),
      workspace: specifier.startsWith('workspace:') ? specifier.slice('workspace:'.length) : undefined,
    };
    lockfile.packages.push(pkg);
    for (const descriptor of key.split(/,\s*/)) {
      lockfile.descriptors.set(descriptor, pkg);
      const locator = /::(?:.*&)?locator=([^&]*)/.exec(descriptor)?.[1];
      if (locator === undefined) continue;
      const unbound = descriptor.slice(0, descriptor.indexOf('::'));
      const bound = lockfile.boundDescriptors.get(unbound) ?? [];
      bound.push({ locator, pkg });
      lockfile.boundDescriptors.set(unbound, bound);
    }
  }
  return lockfile;
}

function readClassicLockfile(content: string): Lockfile {
  const lockfile: Lockfile = { descriptors: new Map(), boundDescriptors: new Map(), packages: [], berry: false };

  for (const [key, entry] of Object.entries(parseClassicSyntax(content))) {
    const descriptors = key.split(/,\s*/).map(unquote);
    const { name: descriptorName, specifier } = splitNameAndSpecifier(descriptors[0]);
    const alias = parseNpmAlias(specifier);
    const name = alias?.name ?? descriptorName;
    const rawVersion = typeof entry.version === 'string' ? entry.version : specifier;
    const version = rawVersion.includes('://') ? (versionFromTarballUrl(name, rawVersion) ?? rawVersion) : rawVersion;

    const pkg: YarnPackage = {
      key: descriptors[0],
      name,
      version,
      dependencies: declaredDependencies({
        dependencies: entry.dependencies as Record<string, string> | undefined,
        optionalDependencies: entry.optionalDependencies as Record<string, string> | undefined,
      }),
      peers: [],
    };
    lockfile.packages.push(pkg);
    for (const descriptor of descriptors) lockfile.descriptors.set(descriptor, pkg);
  }
  return lockfile;
}

type ClassicObject = { [key: string]: string | ClassicObject };

/**
 * Parses the yarn v1 lockfile syntax: indentation-nested `key value` lines and `key:` blocks, with
 * keys and values optionally double-quoted.
 */
export function parseClassicSyntax(content: string): Record<string, ClassicObject> {
  const root: ClassicObject = {};
  const stack: { indent: number; object: ClassicObject }[] = [{ indent: -1, object: root }];

  content.split(/\r?\n/).forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === '' || trimmed.startsWith('#')) return;

    const indent = line.length - line.trimStart().length;
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1].object;

    if (trimmed.endsWith(':')) {
      const object: ClassicObject = {};
      parent[trimmed.slice(0, -1).trim()] = object;
      stack.push({ indent, object });
      return;
    }

    const [key, rest] = readToken(trimmed);
    if (rest === undefined) {
      throw new Error(`Could not parse ${LOCK_FILE_NAME}: unexpected line ${index + 1}: ${trimmed}`);
    }
    parent[unquote(key)] = unquote(rest.trim());
  });

  return root as Record<string, ClassicObject>;
}

/** Splits off the first (possibly quoted) token of a line. */
function readToken(line: string): [string, string | undefined] {
  if (line.startsWith('"')) {
    let end = 1;
    while (end < line.length && line[end] !== '"') end += line[end] === '\\' ? 2 : 1;
    return [line.slice(0, end + 1), line.slice(end + 1)];
  }
  const space = line.indexOf(' ');
  return space === -1 ? [line, undefined] : [line.slice(0, space), line.slice(space + 1)];
}

function unquote(value: string): string {
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try {
      return JSON.parse(value) as string;
    } catch {
      return value.slice(1, -1);
    }
  }
  return value;
}
