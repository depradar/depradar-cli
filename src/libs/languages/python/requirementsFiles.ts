import fs from 'fs';
import path from 'path';
import { GraphKnowledge, RelationshipType, UnresolvedPackage } from '@depradar/schema';
import { stripUrlCredentials } from '@/utils/url';
import { DependencyGraph, GraphBuilder, ROOT_PACKAGE_ID } from '../graphBuilder';
import { assertNoMergeConflicts } from '../mergeConflicts';
import { normalizeName } from './names';
import { exactVersion, parseRequirement, Requirement } from './requirement';

const REQUIREMENTS_FOLDER = 'requirements';
const FILE_NAME = /^(?:requirements(?:[-_.].+)?|.+[-_.]requirements)\.txt$/i;
const DEV_WORD = /(?:^|[-_.])(?:dev|develop|development|tests?|testing|lint|linting|docs?|ci|local)(?:[-_.]|$)/i;

/** The folder of the project a requirements file belongs to, or undefined if it isn't one. */
export function requirementsProjectFolder(folder: string, name: string): string | undefined {
  const segments = folder.split('/');
  if (segments.at(-1) === REQUIREMENTS_FOLDER && /\.txt$/i.test(name)) return segments.slice(0, -1).join('/');
  return FILE_NAME.test(name) ? folder : undefined;
}

interface Line extends Requirement {
  /** Names of the packages that brought it in, from the comments pip-compile and uv write. */
  via: string[];
  /** Whether those comments say the project asks for it itself. */
  viaProject: boolean;
}

interface RequirementsFile {
  lines: Line[];
  includes: string[];
  constraints: string[];
}

/** Reads one entry of a `# via` comment: a package, or the file or project that asked for it. */
function readVia(entry: string, line: Line): void {
  const text = entry.trim();
  if (!text || text.startsWith('-c ')) return;
  if (text.startsWith('-r ') || /\((?:pyproject\.toml|setup\.(?:py|cfg))/.test(text)) line.viaProject = true;
  else if (/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\[[^\]]*\])?$/.test(text)) line.via.push(normalizeName(text.split('[')[0]));
}

function parseFile(content: string): RequirementsFile {
  const file: RequirementsFile = { lines: [], includes: [], constraints: [] };
  let current: Line | undefined;
  let inVia = false;
  // A backslash joins a line to the next, which pip-compile uses for hashes
  for (const raw of content.replace(/\\\r?\n/g, ' ').split(/\r?\n/)) {
    const comment = /(?:^|\s)#\s*(.*)$/.exec(raw);
    const text = raw.replace(/(?:^|\s)#.*$/, '').trim();

    if (text) {
      inVia = false;
      const option = /^(-r|--requirement|-c|--constraint)[\s=]+(.+)$/.exec(text);
      if (option) {
        (option[1].startsWith('-r') || option[1].startsWith('--r') ? file.includes : file.constraints).push(option[2]);
        current = undefined;
        continue;
      }
      const requirement = text.startsWith('-') ? undefined : parseRequirement(text.replace(/\s+--[a-z].*$/, ''));
      current = requirement && { ...requirement, via: [], viaProject: false };
      if (current) file.lines.push(current);
    }
    if (!comment || !current) continue;
    const via = /^via\b\s*(.*)$/.exec(comment[1]);
    if (via) {
      inVia = true;
      for (const entry of via[1].split(',')) readVia(entry, current);
    } else if (inVia && !text) {
      readVia(comment[1], current);
    }
  }
  return file;
}

/** The version of `name @ <url>`: from the wheel's file name when it has one, or else the URL itself. */
function versionFromUrl(url: string): string {
  const clean = stripUrlCredentials(url).split('#')[0];
  return /\/[^/]+?-([^-/]+)(?:-[^-/]+)?-[^-/]+-[^-/]+-[^-/]+\.whl$/.exec(clean)?.[1] ?? clean;
}

export interface RequirementsRead {
  graph: DependencyGraph;
  knows: GraphKnowledge;
  unresolved: UnresolvedPackage[];
}

/**
 * Reads the requirements files of a project as one graph.
 * @param files relative to `dir`, with forward slashes.
 * @param boundary a folder that included files have to be in, such as the root of the repository.
 */
export function readRequirementsFiles(dir: string, files: string[], boundary: string): RequirementsRead {
  const parsed = new Map<string, RequirementsFile>();
  const load = (file: string): RequirementsFile | undefined => {
    const known = parsed.get(file);
    if (known) return known;
    const inside = path.relative(boundary, file);
    if (inside.startsWith('..') || path.isAbsolute(inside) || !fs.existsSync(file)) return undefined;
    const content = fs.readFileSync(file, 'utf8');
    assertNoMergeConflicts(content, path.basename(file));
    const result = parseFile(content);
    parsed.set(file, result);
    return result;
  };

  // Every file in the folder is read, and any they include from elsewhere
  const queue = files.map((file) => path.join(dir, file));
  const included = new Set<string>();
  const pins = new Map<string, string>();
  for (let file = queue.shift(); file !== undefined; file = queue.shift()) {
    if (included.has(file)) continue;
    const content = load(file);
    if (!content) continue;
    included.add(file);
    for (const other of content.includes) queue.push(path.resolve(path.dirname(file), other));
    for (const other of content.constraints) {
      for (const { name, range } of load(path.resolve(path.dirname(file), other))?.lines ?? []) {
        const version = exactVersion(range);
        if (version) pins.set(name, version);
      }
    }
  }

  const builder = new GraphBuilder();
  const unresolved = new Map<string, UnresolvedPackage>();
  const ids = new Map<string, Set<string>>();
  const placed: { id: string; line: Line; type: RelationshipType }[] = [];
  let compiled = true;
  for (const file of [...included].sort()) {
    const type = DEV_WORD.test(path.basename(file, path.extname(file)))
      ? RelationshipType.DevDependency
      : RelationshipType.Dependency;
    for (const line of parsed.get(file)!.lines) {
      const { name, range, url } = line;
      const version = url ? versionFromUrl(url) : (exactVersion(range) ?? pins.get(name));
      if (!version) {
        compiled = false;
        const key = `${name}\0${range}`;
        if (unresolved.get(key)?.type !== RelationshipType.Dependency) {
          unresolved.set(key, { name, ...(range && { range }), type });
        }
        continue;
      }
      if (line.via.length === 0 && !line.viaProject) compiled = false;
      const id = builder.addPackage(name, version);
      ids.set(name, (ids.get(name) ?? new Set()).add(id));
      placed.push({ id, line, type });
    }
  }

  for (const { id, line, type } of placed) {
    const parents = compiled ? line.via.flatMap((name) => [...(ids.get(name) ?? [])]) : [];
    for (const parent of parents) builder.addRelationship(parent, id, RelationshipType.Dependency);
    // Without the comments nothing says how a package got in, so the link to the project only carries whether it is
    // for development
    if (!compiled || line.viaProject || parents.length === 0) builder.addRelationship(ROOT_PACKAGE_ID, id, type);
  }
  return {
    graph: builder.build(),
    knows: { direct: compiled, links: compiled, devDependencies: true, complete: compiled },
    unresolved: [...unresolved.values()].sort((a, b) =>
      `${a.name}\0${a.range ?? ''}` < `${b.name}\0${b.range ?? ''}` ? -1 : 1,
    ),
  };
}
