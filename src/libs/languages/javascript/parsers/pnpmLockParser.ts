import { parseAllDocuments } from 'yaml';
import { RelationshipType } from '@depradar/schema';
import { LockFileParser } from '../types';
import { DependencyGraph, GraphBuilder, ROOT_PACKAGE_ID } from '../../graphBuilder';
import { splitNameAndSpecifier } from '../utils';
import { requireHeader } from '../../lockFileHeader';
import { assertNoMergeConflicts } from '../../mergeConflicts';
import { stripUrlCredentials } from '@/utils/url';
import { LogLevel, Print } from '@/utils/print';

const LOCK_FILE_NAME = 'pnpm-lock.yaml';
/** The newest lockfileVersion major this parser has been tested with. */
const LATEST_KNOWN_VERSION = 9;

/** lockfileVersion 5.x maps names to references; 6.0 and later to `{ specifier, version }`. */
type ImporterDependencies = Record<string, string | { specifier?: string; version?: string }>;

type Importer = {
  dependencies?: ImporterDependencies;
  devDependencies?: ImporterDependencies;
  optionalDependencies?: ImporterDependencies;
};

type PackageEntry = {
  /** Only recorded for packages whose key does not give it, such as tarball and git dependencies. */
  name?: string;
  version?: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
};

type PnpmLock = Importer & {
  lockfileVersion?: string;
  /** One per workspace project; absent in single-project lockfiles before 9.0 (see the top-level fields). */
  importers?: Record<string, Importer>;
  /** Up to 6.0, every resolved package. From 9.0, only package metadata: dependencies are in snapshots. */
  packages?: Record<string, PackageEntry>;
  /** From 9.0: each resolved package instance (a package plus the peers it was resolved with). */
  snapshots?: Record<string, PackageEntry>;
};

const IMPORTER_FIELDS = [
  ['dependencies', RelationshipType.Dependency],
  ['optionalDependencies', RelationshipType.OptionalDependency],
  ['devDependencies', RelationshipType.DevDependency],
] as const;

/**
 * Parses pnpm-lock.yaml, lockfileVersion 5.x (pnpm 5-7), 6.0 (pnpm 8) and 9.0 (pnpm 9+).
 *
 * Package keys changed format between versions:
 *   5.x  /name/1.0.0_peer@2.0.0
 *   6.0  /name@1.0.0(peer@2.0.0)
 *   9.0  name@1.0.0(peer@2.0.0)
 * and references to them may be a bare version (`1.0.0`), a version with peers, a full key (aliases),
 * or `link:` (workspace and directory dependencies, which are part of the project).
 */
export default class PnpmLockParser implements LockFileParser {
  parse(content: string): DependencyGraph {
    assertNoMergeConflicts(content, LOCK_FILE_NAME);
    const lock = readLockDocument(content);
    requireHeader(lock.lockfileVersion, 'lockfileVersion', LOCK_FILE_NAME);
    const version = Number.parseFloat(String(lock.lockfileVersion));
    if (version >= LATEST_KNOWN_VERSION + 1) {
      Print.log(
        `${LOCK_FILE_NAME} lockfileVersion ${lock.lockfileVersion} is newer than this version of depradar knows; the results may be incomplete`,
        LogLevel.warn,
      );
    }
    return new PnpmLockTraversal(lock).run();
  }
}

/**
 * pnpm 10+ can write its config dependencies (and its own version) as a separate YAML document at
 * the top of the lockfile, before the document that describes the project.
 */
function readLockDocument(content: string): PnpmLock {
  // The failsafe schema keeps every scalar a string, so versions like 1.10 are not read as numbers.
  const documents = parseAllDocuments(content, { schema: 'failsafe' });
  const docs = Array.isArray(documents) ? documents : [documents];
  const parsed: PnpmLock[] = [];
  for (const doc of docs) {
    if (doc.errors.length > 0) {
      throw new Error(`Could not parse ${LOCK_FILE_NAME}: ${doc.errors[0].message}`);
    }
    const value = doc.toJS() as PnpmLock | null;
    if (value && typeof value === 'object') parsed.push(value);
  }
  // The project's own document always comes last
  return parsed[parsed.length - 1] ?? {};
}

class PnpmLockTraversal {
  private readonly builder = new GraphBuilder();
  private readonly snapshots: Record<string, PackageEntry>;
  private readonly metadata: Record<string, PackageEntry>;
  private readonly legacyKeys: boolean;
  private readonly idByKey = new Map<string, string>();
  private readonly queue: string[] = [];

  constructor(private readonly lock: PnpmLock) {
    this.snapshots = lock.snapshots ?? lock.packages ?? {};
    this.metadata = lock.packages ?? {};
    this.legacyKeys = Number.parseFloat(String(lock.lockfileVersion ?? '9')) < 6;
  }

  run(): DependencyGraph {
    const importers = this.lock.importers ?? { '.': this.lock };

    for (const importer of Object.values(importers)) {
      for (const [field, type] of IMPORTER_FIELDS) {
        for (const [name, value] of Object.entries(importer?.[field] ?? {})) {
          const reference = typeof value === 'string' ? value : value?.version;
          this.link(ROOT_PACKAGE_ID, name, reference, type);
        }
      }
    }

    for (let i = 0; i < this.queue.length; i++) {
      const key = this.queue[i];
      const id = this.idByKey.get(key)!;
      const snapshot = this.snapshots[key] ?? {};
      const peers = new Set(Object.keys(this.metadataFor(key)?.peerDependencies ?? snapshot.peerDependencies ?? {}));

      // Resolved peers are listed with the dependencies; the package metadata tells them apart.
      for (const [name, reference] of Object.entries(snapshot.dependencies ?? {})) {
        this.link(id, name, reference, peers.has(name) ? RelationshipType.PeerDependency : RelationshipType.Dependency);
      }
      for (const [name, reference] of Object.entries(snapshot.optionalDependencies ?? {})) {
        this.link(id, name, reference, RelationshipType.OptionalDependency);
      }
    }

    return this.builder.build();
  }

  private link(fromId: string, name: string, reference: string | undefined, type: RelationshipType): void {
    const from = fromId === ROOT_PACKAGE_ID ? 'the project' : fromId;
    if (!reference) {
      this.builder.warn(`${name} (${type} of ${from}) has no resolved version in ${LOCK_FILE_NAME}, skipping it`);
      return;
    }
    if (reference.startsWith('link:')) {
      // A workspace project or a linked directory. Workspace projects are importers themselves.
      Print.log(`${name} is linked from ${reference.slice('link:'.length)}, skipping`, LogLevel.verbose);
      return;
    }

    const key = this.resolveKey(name, reference);
    if (!key) {
      if (type === RelationshipType.OptionalDependency) {
        Print.log(
          `${name}@${stripUrlCredentials(reference)} (optional) is not in ${LOCK_FILE_NAME}, skipping`,
          LogLevel.verbose,
        );
      } else {
        this.builder.warn(
          `${name}@${reference} is required by ${from} but missing from ${LOCK_FILE_NAME}; the lockfile may be out of date`,
        );
      }
      return;
    }

    const { name: packageName, version } = this.identity(key);
    const id = this.builder.addPackage(packageName, version);
    this.builder.addRelationship(fromId, id, type);
    if (!this.idByKey.has(key)) {
      this.idByKey.set(key, id);
      this.queue.push(key);
    }
  }

  /** The key a reference points to, across the key formats of every lockfile version. */
  private resolveKey(name: string, reference: string): string | undefined {
    const candidates = [
      reference,
      `/${reference}`,
      `${name}@${reference}`,
      `/${name}@${reference}`,
      `/${name}/${reference}`,
    ];
    return candidates.find((candidate) => Object.hasOwn(this.snapshots, candidate));
  }

  private metadataFor(key: string): PackageEntry | undefined {
    if (Object.hasOwn(this.metadata, key)) return this.metadata[key];
    const withoutPeers = stripPeerSuffix(key);
    return Object.hasOwn(this.metadata, withoutPeers) ? this.metadata[withoutPeers] : undefined;
  }

  private identity(key: string): { name: string; version: string } {
    const entry = { ...this.snapshots[key], ...this.metadataFor(key) };
    const parsed = this.parseKey(key);
    return { name: entry.name ?? parsed.name, version: entry.version ?? parsed.version };
  }

  private parseKey(key: string): { name: string; version: string } {
    const path = stripPeerSuffix(key.startsWith('/') ? key.slice(1) : key);
    if (this.legacyKeys) {
      // name/1.0.0 or @scope/name/1.0.0, with peers after an underscore
      const segments = path.split('/');
      const nameLength = path.startsWith('@') ? 2 : 1;
      const version = segments.slice(nameLength).join('/');
      return { name: segments.slice(0, nameLength).join('/'), version: version.split('_')[0] };
    }
    const { name, specifier } = splitNameAndSpecifier(path);
    return { name, version: specifier };
  }
}

/** Removes the `(peer@1.0.0)` suffixes of lockfileVersion 6.0+ keys. */
function stripPeerSuffix(key: string): string {
  const paren = key.indexOf('(');
  return paren > 0 ? key.slice(0, paren) : key;
}
