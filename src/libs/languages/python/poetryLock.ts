import path from 'path';
import { DependencyGraph } from '../graphBuilder';
import { LockedDependency, LockedPackage, linkPackages } from './lockedPackages';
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

/** Reads poetry.lock. It doesn't say what the project asks for itself, so that comes from its pyproject.toml. */
export function readPoetryLock(dir: string, pyproject: Pyproject | undefined): DependencyGraph {
  const lock = readToml(path.join(dir, POETRY_LOCK_FILE), POETRY_LOCK_FILE);
  const packages: LockedPackage[] = [];
  for (const item of asList(lock.package)) {
    const entry = asTable(item);
    const name = asString(entry.name);
    const version = asString(entry.version);
    if (!name || !version) throw new Error(`${POETRY_LOCK_FILE} has a package without a name or version`);
    const { always, optional } = readDependencies(entry.dependencies);
    packages.push({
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
    });
  }
  return linkPackages(packages, pyproject?.dependencies ?? []);
}
