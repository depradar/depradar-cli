import path from 'path';
import { RelationshipType, UnresolvedPackage } from '@depradar/schema';
import { DependencyGraph } from '../graphBuilder';
import { requireHeader } from '../lockFileHeader';
import { LockedPackage, linkPackages } from './lockedPackages';
import { normalizeName } from './names';
import { asList, asString, asTable, readToml } from './toml';

/** Python's standard lockfile (PEP 751): `pylock.toml`, or `pylock.<name>.toml` when a project has several. */
export const isPylockFile = (name: string) => /^pylock(?:\.[^.]+)?\.toml$/.test(name);

export interface PylockRead {
  graph: DependencyGraph;
  /** Whether it says which package brought in which. The format allows it, but uv and pip leave it out. */
  links: boolean;
  /** Packages it gives no version for, such as ones installed from a Git repository. */
  unresolved: UnresolvedPackage[];
  /** Folders of code from the repository that it installs. */
  folders: string[];
}

/** Reads every pylock file of a project as one graph. They don't say which packages the project asks for itself. */
export function readPylocks(dir: string, files: string[]): PylockRead {
  const packages: LockedPackage[] = [];
  const unresolved = new Set<string>();
  const folders: string[] = [];
  for (const file of files) {
    const lock = readToml(path.join(dir, file), file);
    requireHeader(lock['lock-version'], 'lock-version', file);
    for (const item of asList(lock.packages)) {
      const entry = asTable(item);
      const name = asString(entry.name);
      if (!name) throw new Error(`${file} has a package without a name`);
      // Code from the repository is part of the project, not a package it installs
      if (entry.directory !== undefined) {
        folders.push(asString(asTable(entry.directory).path) ?? '.');
        continue;
      }
      const version = asString(entry.version);
      if (!version) {
        unresolved.add(normalizeName(name));
        continue;
      }
      packages.push({
        name: normalizeName(name),
        version,
        dependencies: asList(entry.dependencies).flatMap((value) => {
          const dependency = asTable(value);
          const dependencyName = asString(dependency.name);
          return dependencyName
            ? [{ name: normalizeName(dependencyName), version: asString(dependency.version), extras: [] }]
            : [];
        }),
        extras: new Map(),
      });
    }
  }
  const roots = packages.map(({ name, version }) => ({
    name,
    version,
    extras: [],
    type: RelationshipType.Dependency,
  }));
  return {
    graph: linkPackages(packages, roots),
    links: packages.some(({ dependencies }) => dependencies.length > 0),
    unresolved: [...unresolved].sort().map((name) => ({ name, type: RelationshipType.Dependency })),
    folders,
  };
}
