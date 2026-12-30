import path from 'path';
import { RelationshipType } from '@depradar/schema';
import { DependencyGraph } from '../graphBuilder';
import { requireHeader } from '../lockFileHeader';
import { LockedDependency, LockedPackage, linkPackages, RootDependency } from './lockedPackages';
import { normalizeName } from './names';
import { asList, asString, asTable, readToml, strings } from './toml';

export const UV_LOCK_FILE = 'uv.lock';

const readDependencies = (value: unknown): LockedDependency[] =>
  asList(value).flatMap((item) => {
    const { name, version, extra } = asTable(item);
    return typeof name === 'string'
      ? [{ name: normalizeName(name), version: asString(version), extras: strings(extra).map(normalizeName) }]
      : [];
  });

/** Reads uv.lock, which holds the project itself, any workspace members and everything they install. */
export function readUvLock(dir: string): { graph: DependencyGraph; folders: string[]; requiresPython?: string } {
  const lock = readToml(path.join(dir, UV_LOCK_FILE), UV_LOCK_FILE);
  requireHeader(lock.version, 'version', UV_LOCK_FILE);
  const packages: LockedPackage[] = [];
  const roots: RootDependency[] = [];
  const folders: string[] = [];

  for (const item of asList(lock.package)) {
    const entry = asTable(item);
    const name = asString(entry.name);
    if (!name) throw new Error(`${UV_LOCK_FILE} has a package without a name`);
    const source = asTable(entry.source);
    const dependencies = readDependencies(entry.dependencies);
    const extras = Object.entries(asTable(entry['optional-dependencies']));

    // The project, workspace members and other code from the repository are not packages it installs
    const folder = source.virtual ?? source.editable ?? source.directory;
    if (folder !== undefined) {
      if (typeof folder === 'string') folders.push(folder);
      const add = (value: LockedDependency[], type: RelationshipType) =>
        roots.push(...value.map((dependency) => ({ ...dependency, type })));
      add(dependencies, RelationshipType.Dependency);
      for (const [, value] of extras) add(readDependencies(value), RelationshipType.OptionalDependency);
      for (const value of Object.values(asTable(entry['dev-dependencies']))) {
        add(readDependencies(value), RelationshipType.DevDependency);
      }
      continue;
    }

    const version = asString(entry.version);
    if (!version) throw new Error(`${UV_LOCK_FILE} has no version for ${name}`);
    packages.push({
      name: normalizeName(name),
      version,
      dependencies,
      extras: new Map(extras.map(([extra, value]) => [normalizeName(extra), readDependencies(value)])),
    });
  }
  return { graph: linkPackages(packages, roots), folders, requiresPython: asString(lock['requires-python']) };
}
