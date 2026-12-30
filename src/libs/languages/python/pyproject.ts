import fs from 'fs';
import path from 'path';
import { RelationshipType } from '@depradar/schema';
import { RootDependency } from './lockedPackages';
import { normalizeName } from './names';
import { parseRequirement } from './requirement';
import { asString, asTable, isTable, readToml, strings } from './toml';

export const PYPROJECT_FILE = 'pyproject.toml';
const MAIN_GROUP = 'main';

export interface Pyproject {
  /** What the project asks for itself. */
  dependencies: RootDependency[];
  requiresPython?: string;
}

function fromRequirements(values: string[], type: RelationshipType): RootDependency[] {
  return values.flatMap((value) => {
    const requirement = parseRequirement(value);
    return requirement ? [{ name: requirement.name, extras: requirement.extras, type }] : [];
  });
}

/** Poetry's own tables: `name = "^1.0"`, `name = { version = "^1.0", extras = [...] }`, or a list of those. */
function fromPoetryTable(value: unknown, type: RelationshipType): RootDependency[] {
  return Object.entries(asTable(value)).flatMap(([name, spec]) => {
    if (normalizeName(name) === 'python') return [];
    const specs = (Array.isArray(spec) ? spec : [spec]).filter(isTable);
    return {
      name: normalizeName(name),
      extras: specs.flatMap(({ extras }) => strings(extras).map(normalizeName)),
      type:
        specs.length > 0 && specs.every(({ optional }) => optional === true)
          ? RelationshipType.OptionalDependency
          : type,
    };
  });
}

/** Reads what a pyproject.toml declares, in the standard tables and Poetry's. Undefined when there is none. */
export function readPyproject(dir: string): Pyproject | undefined {
  const file = path.join(dir, PYPROJECT_FILE);
  if (!fs.existsSync(file)) return undefined;
  const document = readToml(file, PYPROJECT_FILE);
  const project = asTable(document.project);
  const poetry = asTable(asTable(document.tool).poetry);
  const poetryDependencies = asTable(poetry.dependencies);

  const groups = Object.entries(asTable(poetry.group)).flatMap(([name, group]) =>
    fromPoetryTable(
      asTable(group).dependencies,
      name === MAIN_GROUP ? RelationshipType.Dependency : RelationshipType.DevDependency,
    ),
  );
  return {
    dependencies: [
      ...fromRequirements(strings(project.dependencies), RelationshipType.Dependency),
      ...Object.values(asTable(project['optional-dependencies'])).flatMap((values) =>
        fromRequirements(strings(values), RelationshipType.OptionalDependency),
      ),
      ...fromPoetryTable(poetryDependencies, RelationshipType.Dependency),
      ...fromPoetryTable(poetry['dev-dependencies'], RelationshipType.DevDependency),
      ...groups,
      // Groups can include each other, and those entries are tables, but every group is read here anyway
      ...Object.values(asTable(document['dependency-groups'])).flatMap((values) =>
        fromRequirements(strings(values), RelationshipType.DevDependency),
      ),
    ],
    requiresPython: asString(project['requires-python']) ?? asString(poetryDependencies.python),
  };
}
