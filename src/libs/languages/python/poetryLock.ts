import path from 'path';
import { RelationshipType } from '@depradar/schema';
import { DependencyGraph } from '../graphBuilder';
import { requireHeader } from '../lockFileHeader';
import { LockedDependency, LockedPackage, linkPackages, RootDependency } from './lockedPackages';
import { normalizeName } from './names';
import { Pyproject } from './pyproject';
import { parseRequirement } from './requirement';
import { asList, asString, asTable, isTable, readToml, strings } from './toml';

export const POETRY_LOCK_FILE = 'poetry.lock';

/** Splits a package's dependencies into those it always has and those only an optional feature brings in. */
function readDependencies(value: unknown): { always: LockedDependency[]; optional: Map<string, string[]> } {
  const always: LockedDependency[] = [];
  const optional = new Map<string, string[]>();
  for (const [rawName, spec] of Object.entries(asTable(value))) {
    const name = normalizeName(rawName);
    for (const option of Array.isArray(spec) ? spec : [spec]) {
      const table = isTable(option) ? option : {};
      const extras = strings(table.extras).map(normalizeName);
      if (table.optional === true) optional.set(name, [...(optional.get(name) ?? []), ...extras]);
      else always.push({ name, extras });
    }
  }
  return { always, optional };
}

type LocalPackage = Pick<LockedPackage, 'dependencies' | 'extras'>;

/**
 * What the project asks for, with code from the repository replaced by what that code asks for. Such code is part of
 * the project, not a package it installs.
 */
function expandLocal(declared: RootDependency[], local: Map<string, LocalPackage>): RootDependency[] {
  const asked = [...declared];
  const names = new Set(declared.map(({ name }) => name));
  for (const name of local.keys()) {
    if (!names.has(name)) asked.push({ name, extras: [], type: RelationshipType.Dependency });
  }
  const roots: RootDependency[] = [];
  const seen = new Set<string>();
  for (let next = asked.pop(); next; next = asked.pop()) {
    const found = local.get(next.name);
    if (!found) {
      roots.push(next);
      continue;
    }
    const { name, extras, type } = next;
    const key = JSON.stringify([name, extras, type]);
    if (seen.has(key)) continue;
    seen.add(key);
    const dependencies = [...found.dependencies, ...extras.flatMap((extra) => found.extras.get(extra) ?? [])];
    asked.push(...dependencies.map((dependency) => ({ ...dependency, type })));
  }
  return roots;
}

/** Reads poetry.lock. It doesn't say what the project asks for itself, so that comes from its pyproject.toml. */
export function readPoetryLock(
  dir: string,
  pyproject: Pyproject | undefined,
): { graph: DependencyGraph; folders: string[] } {
  const lock = readToml(path.join(dir, POETRY_LOCK_FILE), POETRY_LOCK_FILE);
  requireHeader(lock.metadata, 'metadata', POETRY_LOCK_FILE);
  const packages: LockedPackage[] = [];
  const local = new Map<string, LocalPackage>();
  const folders: string[] = [];
  for (const item of asList(lock.package)) {
    const entry = asTable(item);
    const name = asString(entry.name);
    const version = asString(entry.version);
    if (!name || !version) throw new Error(`${POETRY_LOCK_FILE} has a package without a name or version`);
    const { always, optional } = readDependencies(entry.dependencies);
    const locked: LockedPackage = {
      name: normalizeName(name),
      version,
      dependencies: always,
      extras: new Map(
        Object.entries(asTable(entry.extras)).map(([extra, values]) => [
          normalizeName(extra),
          strings(values).flatMap((value) => {
            const requirement = parseRequirement(value);
            if (!requirement) return [];
            const extras = [...requirement.extras, ...(optional.get(requirement.name) ?? [])];
            return [{ name: requirement.name, extras: [...new Set(extras)] }];
          }),
        ]),
      ),
    };
    const source = asTable(entry.source);
    if (source.type === 'directory') {
      local.set(locked.name, locked);
      folders.push(asString(source.url) ?? '.');
    } else {
      packages.push(locked);
    }
  }
  return { graph: linkPackages(packages, expandLocal(pyproject?.dependencies ?? [], local)), folders };
}
