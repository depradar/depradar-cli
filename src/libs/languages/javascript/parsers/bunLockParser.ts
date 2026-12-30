import { RelationshipType } from '@depradar/schema';
import { LockFileParser } from '../types';
import { DependencyGraph, GraphBuilder, ROOT_PACKAGE_ID } from '../../graphBuilder';
import { DeclaredDependency, DependencyFields, declaredDependencies } from '../manifest';
import { splitNameAndSpecifier, versionFromTarballUrl } from '../utils';
import { requireHeader } from '../../lockFileHeader';
import { assertNoMergeConflicts } from '../../mergeConflicts';
import { LogLevel, Print } from '@/utils/print';

const LOCK_FILE_NAME = 'bun.lock';
/** The newest bun.lock lockfileVersion this parser has been tested with. */
const LATEST_KNOWN_VERSION = 2;

type Workspace = DependencyFields & { name?: string; version?: string };

/**
 * `[ "name@version", registry, info, integrity ]` for registry packages, and shorter tuples for other
 * sources, such as `[ "name@workspace:packages/a", info ]` or `[ "name@https://...tgz", info, integrity ]`.
 * The info object holds the package's dependencies.
 */
type PackageTuple = unknown[];

type BunLock = {
  lockfileVersion?: number;
  workspaces?: Record<string, Workspace>;
  /**
   * Keyed by install path: `name` at the top level, `parent/name` when nested under a parent that
   * needs a different version, and `workspace-name/name` for a workspace's own copy.
   */
  packages?: Record<string, PackageTuple>;
};

type ResolvedPackage = {
  name: string;
  version: string;
  info: DependencyFields;
  /** A workspace, link or local directory: part of the project rather than a dependency. */
  local: boolean;
};

/**
 * Parses bun's text lockfile, bun.lock (bun 1.1.39+, the default from bun 1.2). The older binary
 * bun.lockb is not supported.
 *
 * Packages are keyed by install path, so a dependency resolves like a node_modules lookup: the
 * nearest `parent/.../name` key up the tree.
 */
export default class BunLockParser implements LockFileParser {
  parse(content: string): DependencyGraph {
    assertNoMergeConflicts(content, LOCK_FILE_NAME);
    let lock: BunLock;
    try {
      lock = parseJsonWithTrailingCommas(content) as BunLock;
    } catch (error) {
      throw new Error(`Could not parse ${LOCK_FILE_NAME}: ${error instanceof Error ? error.message : error}`, {
        cause: error,
      });
    }

    requireHeader(lock.lockfileVersion ?? lock.workspaces, 'lockfileVersion', LOCK_FILE_NAME);
    if ((lock.lockfileVersion ?? 0) > LATEST_KNOWN_VERSION) {
      Print.log(
        `${LOCK_FILE_NAME} lockfileVersion ${lock.lockfileVersion} is newer than this version of depradar knows; the results may be incomplete`,
        LogLevel.warn,
      );
    }
    return new BunTraversal(lock).run();
  }
}

class BunTraversal {
  private readonly builder = new GraphBuilder();
  private readonly packages: Record<string, PackageTuple>;
  private readonly idByKey = new Map<string, string>();
  private readonly queue: string[] = [];
  private readonly localVisited = new Set<string>();

  constructor(private readonly lock: BunLock) {
    this.packages = lock.packages ?? {};
  }

  run(): DependencyGraph {
    for (const [workspacePath, workspace] of Object.entries(this.lock.workspaces ?? {})) {
      const prefix = workspacePath === '' ? '' : this.workspaceKey(workspacePath, workspace);
      for (const dependency of declaredDependencies(workspace, { includeDev: true })) {
        this.link(ROOT_PACKAGE_ID, prefix, dependency);
      }
    }

    for (let i = 0; i < this.queue.length; i++) {
      const key = this.queue[i];
      const { info } = this.identity(this.packages[key]);
      for (const dependency of declaredDependencies(info)) {
        this.link(this.idByKey.get(key)!, key, dependency);
      }
    }
    return this.builder.build();
  }

  /** The key a workspace's own nested packages are stored under: its package key. */
  private workspaceKey(workspacePath: string, workspace: Workspace): string {
    const marker = `@workspace:${workspacePath}`;
    for (const [key, tuple] of Object.entries(this.packages)) {
      if (typeof tuple[0] === 'string' && tuple[0].endsWith(marker)) return key;
    }
    return workspace.name ?? workspacePath;
  }

  private link(fromId: string, fromKey: string, dependency: DeclaredDependency): void {
    const key = this.resolve(fromKey, dependency.name);
    if (key === undefined) {
      const from = fromId === ROOT_PACKAGE_ID ? 'the project' : fromId;
      if (dependency.optional || dependency.type === RelationshipType.PeerDependency) {
        Print.log(`${dependency.name} (${dependency.type} of ${from}) is not installed, skipping`, LogLevel.verbose);
      } else {
        this.builder.warn(
          `${dependency.name} is required by ${from} but missing from ${LOCK_FILE_NAME}; the lockfile may be out of date`,
        );
      }
      return;
    }

    const resolved = this.identity(this.packages[key]);
    if (resolved.local) {
      // Workspaces are added as importers. A local directory's own dependencies belong to the project.
      if (!this.localVisited.has(key) && !resolved.version.startsWith('workspace:')) {
        this.localVisited.add(key);
        for (const child of declaredDependencies(resolved.info)) this.link(ROOT_PACKAGE_ID, key, child);
      }
      return;
    }

    const id = this.builder.addPackage(resolved.name, resolved.version);
    this.builder.addRelationship(fromId, id, dependency.type);
    if (!this.idByKey.has(key)) {
      this.idByKey.set(key, id);
      this.queue.push(key);
    }
  }

  /** The nearest `parent/.../name` key, walking up from `fromKey`. */
  private resolve(fromKey: string, name: string): string | undefined {
    const segments = splitKey(fromKey);
    for (let i = segments.length; i >= 0; i--) {
      const candidate = [...segments.slice(0, i), name].join('/');
      if (Object.hasOwn(this.packages, candidate)) return candidate;
    }
    return undefined;
  }

  private identity(tuple: PackageTuple): ResolvedPackage {
    const { name, specifier } = splitNameAndSpecifier(String(tuple[0]));
    const info = (tuple.find((item, i) => i > 0 && item !== null && typeof item === 'object' && !Array.isArray(item)) ??
      {}) as DependencyFields;
    const isDirectory = specifier.startsWith('file:') && !/\.(tgz|tar\.gz|tar)$/.test(specifier);
    const local = specifier.startsWith('workspace:') || specifier.startsWith('link:') || isDirectory;
    const version = specifier.includes('://') ? (versionFromTarballUrl(name, specifier) ?? specifier) : specifier;
    return { name, version, info, local };
  }
}

/** Splits a package key into package names, keeping `@scope/name` together. */
function splitKey(key: string): string[] {
  if (key === '') return [];
  const parts = key.split('/');
  const names: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    names.push(parts[i].startsWith('@') && i + 1 < parts.length ? `${parts[i]}/${parts[++i]}` : parts[i]);
  }
  return names;
}

/** bun.lock is JSON with trailing commas. */
export function parseJsonWithTrailingCommas(content: string): unknown {
  let result = '';
  let start = 0;
  let inString = false;
  for (let i = 0; i < content.length; i++) {
    const char = content[i];
    if (inString) {
      if (char === '\\') i++;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === ',') {
      let next = i + 1;
      while (next < content.length && /\s/.test(content[next])) next++;
      if (content[next] === '}' || content[next] === ']') {
        result += content.slice(start, i);
        start = i + 1;
      }
    }
  }
  return JSON.parse(result + content.slice(start));
}
