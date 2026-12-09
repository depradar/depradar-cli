import fs from 'fs';
import path from 'path';
import { ComponentType, DependencyGraph, RelationshipType, ROOT_COMPONENT_ID } from '@depradar/schema';
import { LogLevel, Print } from '@/utils/print';
import { componentId, sortGraph } from './graphBuilder';
import { readManifest } from './manifest';

export type NodeRuntime = {
  /** The major version only, such as `18`. */
  version: string;
  /** Where the version came from, relative to the project directory, for messages. */
  source: string;
};

const NODE_LTS_CODENAMES: Record<string, number> = {
  argon: 4,
  boron: 6,
  carbon: 8,
  dubnium: 10,
  erbium: 12,
  fermium: 14,
  gallium: 16,
  hydrogen: 18,
  iron: 20,
  jod: 22,
  krypton: 24,
};

const PART = String.raw`(\d+|[xX*])`;
const COMPARATOR = new RegExp(
  String.raw`^(>=|<=|>|<|=|\^|~>?)?v?${PART}(?:\.${PART})?(?:\.${PART})?(?:[-+][0-9A-Za-z.+-]*)?$`,
);

type Bounds = { min?: number; max?: number };

/**
 * The lowest and highest major a single comparator allows. Only majors matter, so `>18` (meaning `>=19.0.0`) and
 * `>18.2` (meaning `>=18.3.0`) differ, as do `<18` (below 18.0.0) and `<18.1`. Returns undefined when it isn't valid.
 */
function comparatorBounds(comparator: string): Bounds | undefined {
  const match = COMPARATOR.exec(comparator);
  if (!match) return undefined;

  const [, operator = '', majorPart, minorPart, patchPart] = match;
  const isNumber = (part: string | undefined) => part !== undefined && /^\d+$/.test(part);
  if (!isNumber(majorPart)) return {};

  const major = Number(majorPart);
  const isExactMajor =
    !isNumber(minorPart) || (Number(minorPart) === 0 && (!isNumber(patchPart) || Number(patchPart) === 0));

  switch (operator) {
    case '>':
      return { min: isNumber(minorPart) ? major : major + 1 };
    case '<':
      return { max: isExactMajor ? major - 1 : major };
    case '<=':
      return { max: major };
    case '>=':
      return { min: major };
    case '^':
      return major === 0 ? { min: 0, max: 0 } : { min: major, max: major };
    default:
      // `=18`, `18`, `18.x`, `~18.2`: all within one major.
      return { min: major, max: major };
  }
}

/**
 * The lowest major one `||`-separated part of a range allows. Returns null when it has no lower bound or allows
 * nothing, and undefined when it isn't valid.
 */
function lowestMajorOfSet(set: string): number | null | undefined {
  const trimmed = set.trim();
  const hyphen = /^(\S+)\s+-\s+(\S+)$/.exec(trimmed);
  const comparators = hyphen
    ? [`>=${hyphen[1]}`, `<=${hyphen[2]}`]
    : trimmed
        .replace(/(>=|<=|>|<|=|\^|~>?)\s+/g, '$1')
        .split(/\s+/)
        .filter(Boolean);
  if (comparators.length === 0) return null;

  let min: number | undefined;
  let max: number | undefined;
  for (const comparator of comparators) {
    const bounds = comparatorBounds(comparator);
    if (!bounds) return undefined;
    if (bounds.min !== undefined) min = Math.max(min ?? bounds.min, bounds.min);
    if (bounds.max !== undefined) max = Math.min(max ?? bounds.max, bounds.max);
  }
  // A range with no lower bound, such as `<20` or `*`, says nothing about which Node.js the project targets.
  if (min === undefined || (max !== undefined && min > max)) return null;
  return min;
}

/**
 * The Node.js major version a `.nvmrc`, `.node-version` or `engines.node` value targets, such as `18` for `18.17.0`,
 * `v18`, `lts/hydrogen`, `18.x` or `^18.12 || >=20`. Returns undefined for values that name no version, such as
 * `node`, `lts/*` or `system`.
 */
export function normalizeNodeVersion(value: string): string | undefined {
  const trimmed = value.trim();
  const codename = /^lts\/([a-z]+)$/i.exec(trimmed)?.[1].toLowerCase();
  if (codename !== undefined) {
    return Object.hasOwn(NODE_LTS_CODENAMES, codename) ? String(NODE_LTS_CODENAMES[codename]) : undefined;
  }

  let lowest: number | undefined;
  for (const set of trimmed.split('||')) {
    const major = lowestMajorOfSet(set);
    if (major === undefined) return undefined;
    if (major !== null) lowest = Math.min(lowest ?? major, major);
  }
  return lowest === undefined ? undefined : String(lowest);
}

/** The first line of a version file that isn't blank or a `#` comment. */
function versionFileValue(content: string): string {
  for (const line of content.split(/\r?\n/)) {
    const value = line.replace(/#.*/, '').trim();
    if (value) return value;
  }
  return '';
}

type Source = { file: string; read: (dir: string) => string | undefined };

const readVersionFile = (file: string) => (dir: string) =>
  versionFileValue(fs.readFileSync(path.join(dir, file), 'utf8'));

const SOURCES: Source[] = [
  { file: '.nvmrc', read: readVersionFile('.nvmrc') },
  { file: '.node-version', read: readVersionFile('.node-version') },
  {
    file: 'package.json',
    read: (dir) => {
      const node: unknown = readManifest(dir)?.engines?.node;
      return typeof node === 'string' ? node : undefined;
    },
  },
];

function runtimeIn(dir: string, projectDir: string): NodeRuntime | undefined {
  for (const { file, read } of SOURCES) {
    const filePath = path.join(dir, file);
    const label = path.relative(projectDir, filePath) + (file === 'package.json' ? ' engines.node' : '');
    let value: string | undefined;
    try {
      if (!fs.existsSync(filePath)) continue;
      value = read(dir);
    } catch (error) {
      Print.log(`Could not read ${label}: ${error instanceof Error ? error.message : error}`, LogLevel.verbose);
      continue;
    }
    if (value === undefined) continue;

    const version = normalizeNodeVersion(value);
    if (version !== undefined) return { version, source: label };
    Print.log(`Ignoring ${label}: no Node.js version in "${value}"`, LogLevel.verbose);
  }
  return undefined;
}

/** The nearest directory at or above `dir` that holds `.git` (a directory, or a file in worktrees and submodules). */
export function findRepositoryRoot(dir: string): string | undefined {
  let current = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/**
 * The Node.js version the project targets, from `.nvmrc`, `.node-version` or `engines.node` in its package.json, in
 * that order. A project below the root of its Git repository, as in a monorepo, falls back to the same files at the
 * root.
 */
export function detectNodeRuntime(projectDir: string): NodeRuntime | undefined {
  const runtime = runtimeIn(projectDir, projectDir);
  if (runtime) return runtime;

  const root = findRepositoryRoot(projectDir);
  return root && root !== path.resolve(projectDir) ? runtimeIn(root, projectDir) : undefined;
}

/** The graph with the runtime added as an engine the project root depends on. */
export function withNodeRuntime(graph: DependencyGraph, runtime: NodeRuntime): DependencyGraph {
  const id = componentId('node', runtime.version);
  if (graph.components.some((component) => component.id === id)) return graph;
  return sortGraph({
    components: [...graph.components, { id, name: 'node', version: runtime.version, type: ComponentType.Engine }],
    relationships: [...graph.relationships, { from: ROOT_COMPONENT_ID, to: id, type: RelationshipType.Runtime }],
  });
}
