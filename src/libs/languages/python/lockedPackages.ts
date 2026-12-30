import { RelationshipType } from '@depradar/schema';
import { DependencyGraph, GraphBuilder, ROOT_PACKAGE_ID } from '../graphBuilder';
import { normalizeName } from './names';
import { asList, asString, asTable, strings } from './toml';

/** A dependency on a package in the same lockfile. Names are normalized. */
export interface LockedDependency {
  name: string;
  /** Only given when the lockfile holds several versions of the package. */
  version?: string;
  /** The optional features asked for, such as `redis` in `celery[redis]`. */
  extras: string[];
}

export interface LockedPackage {
  name: string;
  version: string;
  dependencies: LockedDependency[];
  /** What each optional feature adds. */
  extras: Map<string, LockedDependency[]>;
}

export interface RootDependency extends LockedDependency {
  type: RelationshipType;
}

/** Reads a list of `{ name, version, extra }`, as in uv.lock and pylock.toml. */
export const readLockedDependencies = (value: unknown): LockedDependency[] =>
  asList(value).flatMap((item) => {
    const { name, version, extra } = asTable(item);
    return typeof name === 'string'
      ? [{ name: normalizeName(name), version: asString(version), extras: strings(extra).map(normalizeName) }]
      : [];
  });

/**
 * Links the packages of a lockfile. A package's optional features only count where something asks for them: `celery`
 * depends on `redis` when the project uses `celery[redis]`, and not otherwise.
 */
export function linkPackages(packages: LockedPackage[], roots: RootDependency[]): DependencyGraph {
  const builder = new GraphBuilder();
  const byName = new Map<string, { id: string; locked: LockedPackage }[]>();
  for (const locked of packages) {
    const id = builder.addPackage(locked.name, locked.version);
    byName.set(locked.name, [...(byName.get(locked.name) ?? []), { id, locked }]);
  }

  // A dependency can be missing, when it is only for a platform or Python version the project doesn't support
  const find = ({ name, version }: LockedDependency) =>
    (byName.get(name) ?? []).filter(({ locked }) => version === undefined || locked.version === version);

  const requested = new Set<string>();
  const queue: { id: string; locked: LockedPackage; extra: string }[] = [];
  const link = (from: string, dependency: LockedDependency, type: RelationshipType) => {
    for (const { id, locked } of find(dependency)) {
      builder.addRelationship(from, id, type);
      for (const extra of dependency.extras) {
        const key = `${id}\0${extra}`;
        if (requested.has(key)) continue;
        requested.add(key);
        queue.push({ id, locked, extra });
      }
    }
  };

  for (const { type, ...dependency } of roots) link(ROOT_PACKAGE_ID, dependency, type);
  for (const { id, locked } of [...byName.values()].flat()) {
    for (const dependency of locked.dependencies) link(id, dependency, RelationshipType.Dependency);
  }
  for (let next = queue.pop(); next; next = queue.pop()) {
    for (const dependency of next.locked.extras.get(next.extra) ?? []) {
      link(next.id, dependency, RelationshipType.Dependency);
    }
  }
  return builder.build();
}
