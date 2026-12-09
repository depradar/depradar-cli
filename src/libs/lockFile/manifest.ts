import fs from 'fs';
import path from 'path';
import { RelationshipType } from '@depradar/schema';

/** The dependency fields of a package.json, as most lockfiles also record them for each package. */
export type DependencyFields = {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean | string }>;
  /** bun.lock lists optional peers here instead of in peerDependenciesMeta. */
  optionalPeers?: string[];
};

export type PackageManifest = DependencyFields & {
  name?: string;
  version?: string;
  engines?: { node?: string };
  workspaces?: string[] | { packages?: string[] };
  /** yarn: ranges to resolve dependencies with instead of the ones declared. */
  resolutions?: Record<string, string>;
};

export type DeclaredDependency = {
  name: string;
  range: string;
  type: RelationshipType;
  /** Whether a missing dependency is expected: optional dependencies and optional peers. */
  optional: boolean;
};

/**
 * Lists the dependencies a package declares. A name in optionalDependencies is only optional, even
 * when it is also in dependencies (npm and yarn copy optional dependencies into dependencies).
 */
export function declaredDependencies(
  fields: DependencyFields,
  { includeDev = false, includePeers = true }: { includeDev?: boolean; includePeers?: boolean } = {},
): DeclaredDependency[] {
  const result: DeclaredDependency[] = [];
  const optional = fields.optionalDependencies ?? {};

  for (const [name, range] of Object.entries(fields.dependencies ?? {})) {
    if (!(name in optional)) result.push({ name, range, type: RelationshipType.Dependency, optional: false });
  }
  for (const [name, range] of Object.entries(optional)) {
    result.push({ name, range, type: RelationshipType.OptionalDependency, optional: true });
  }
  if (includePeers) {
    for (const [name, range] of Object.entries(fields.peerDependencies ?? {})) {
      const meta = fields.peerDependenciesMeta?.[name]?.optional;
      const isOptional = meta === true || meta === 'true' || (fields.optionalPeers?.includes(name) ?? false);
      result.push({ name, range, type: RelationshipType.PeerDependency, optional: isOptional });
    }
  }
  if (includeDev) {
    for (const [name, range] of Object.entries(fields.devDependencies ?? {})) {
      result.push({ name, range, type: RelationshipType.DevDependency, optional: false });
    }
  }
  return result;
}

/** Reads `<dir>/package.json`, or returns undefined when there is none. */
export function readManifest(dir: string): PackageManifest | undefined {
  const file = path.join(dir, 'package.json');
  if (!fs.existsSync(file)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as PackageManifest;
  } catch (error) {
    throw new Error(`Could not parse ${file}: ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}

export type Workspace = {
  /** Relative to the project root, with forward slashes; '' for the root itself. */
  path: string;
  manifest: PackageManifest;
};

/** The root package and every workspace package declared by its `workspaces` field. */
export function readWorkspaces(projectDir: string, rootManifest: PackageManifest): Workspace[] {
  const patterns = Array.isArray(rootManifest.workspaces)
    ? rootManifest.workspaces
    : (rootManifest.workspaces?.packages ?? []);

  const workspaces: Workspace[] = [{ path: '', manifest: rootManifest }];
  for (const dir of findWorkspaceDirs(projectDir, patterns)) {
    const manifest = readManifest(path.join(projectDir, dir));
    if (manifest) workspaces.push({ path: dir, manifest });
  }
  return workspaces;
}

const IGNORED_DIRS = new Set(['node_modules', '.git']);

/**
 * Expands workspace globs (`packages/*`, `apps/**`, `!packages/legacy`) to the directories that hold
 * a package.json, relative to the project root and sorted.
 */
export function findWorkspaceDirs(projectDir: string, patterns: string[]): string[] {
  const normalize = (pattern: string) => pattern.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  const include = patterns.filter((p) => !p.startsWith('!')).map(normalize);
  const exclude = patterns.filter((p) => p.startsWith('!')).map((p) => globToRegExp(normalize(p.slice(1))));

  const found = new Set<string>();
  for (const pattern of include) {
    const regExp = globToRegExp(pattern);
    const segments = pattern.split('/');
    const firstGlob = segments.findIndex((s) => /[*?[{]/.test(s));
    const base = firstGlob === -1 ? pattern : segments.slice(0, firstGlob).join('/');
    const maxDepth = pattern.includes('**') ? Infinity : segments.length;

    for (const dir of walkDirs(projectDir, base, maxDepth)) {
      if (
        regExp.test(dir) &&
        !exclude.some((e) => e.test(dir)) &&
        fs.existsSync(path.join(projectDir, dir, 'package.json'))
      ) {
        found.add(dir);
      }
    }
  }
  return [...found].sort();
}

function walkDirs(projectDir: string, base: string, maxDepth: number): string[] {
  const result: string[] = [];
  const stack: string[] = [base];
  while (stack.length > 0) {
    const dir = stack.pop()!;
    const depth = dir === '' ? 0 : dir.split('/').length;
    if (dir !== '') result.push(dir);
    if (depth >= maxDepth) continue;

    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(projectDir, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !IGNORED_DIRS.has(entry.name) && !entry.name.startsWith('.')) {
        stack.push(dir === '' ? entry.name : `${dir}/${entry.name}`);
      }
    }
  }
  return result;
}

function globToRegExp(pattern: string): RegExp {
  let source = '';
  for (let i = 0; i < pattern.length; i++) {
    const char = pattern[i];
    if (char === '*' && pattern[i + 1] === '*') {
      // `**/` matches any number of directories, including none
      const slash = pattern[i + 2] === '/';
      source += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (char === '*') {
      source += '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`);
}
