import fs from 'fs';
import path from 'path';
import { GraphKnowledge, RelationshipType, UnresolvedPackage } from '@depradar/schema';
import { listFirst } from '@/utils/format';
import { toPosix } from '@/utils/path';
import { collectUnresolved, DependencyGraph, GraphBuilder, ROOT_PACKAGE_ID } from '../graphBuilder';
import { assertNoMergeConflicts } from '../mergeConflicts';
import { normalizeName } from './names';
import { exactVersion, parseRequirement } from './requirement';
import { readSource } from './source';

export const REQUIREMENTS_FOLDER = 'requirements';
const FILE_NAME = /^(?:requirements(?:[-_.].+)?|.+[-_.]requirements)\.txt$/i;
const DEV_WORD = /(?:^|[-_.])(?:dev|develop|development|tests?|testing|lint|linting|docs?|ci|local)(?:[-_.]|$)/i;
/** Constraints say which version to use if something asks for a package, not that anything does. */
const CONSTRAINTS_WORD = /(?:^|[-_.])constraints?(?:[-_.]|$)/i;

/** The folder of the project a requirements file belongs to, or undefined if it isn't one. */
export function requirementsProjectFolder(folder: string, name: string): string | undefined {
  // First, because this is asked of every file in the repository
  if (!/\.txt$/i.test(name) || CONSTRAINTS_WORD.test(name)) return undefined;
  const segments = folder.split('/');
  if (segments.at(-1) === REQUIREMENTS_FOLDER) return segments.slice(0, -1).join('/');
  return FILE_NAME.test(name) ? folder : undefined;
}

interface Line {
  name: string;
  /** The versions it accepts, as written. Empty for any. */
  range: string;
  /** Set when the line gives an exact one. */
  version?: string;
  /** Names of the packages that brought it in, from the comments pip-compile and uv write. */
  via: string[];
  /** Whether those comments say the project asks for it itself. */
  viaProject: boolean;
}

interface RequirementsFile {
  lines: Line[];
  includes: string[];
  constraints: string[];
  /** Folders of code from the repository, as in `-e ./core`. They are part of the project, not packages it installs. */
  folders: string[];
  /** Numbers of the lines that ask for something, but don't say what in a way that can be read. */
  unread: number[];
}

/** What a line asks for. Undefined when it can't be told. */
function readLine(text: string): Omit<Line, 'via' | 'viaProject'> | { folder: string } | undefined {
  const requirement = parseRequirement(text);
  if (requirement && !requirement.url) {
    return { name: requirement.name, range: requirement.range, version: exactVersion(requirement.range) };
  }
  const source = readSource(requirement?.url ?? text);
  const name = requirement?.name ?? source.name;
  if (name) return { name, range: source.address ?? '', version: source.version };
  return source.folder === undefined ? undefined : { folder: source.folder };
}

/** Reads one entry of a `# via` comment: a package, or the file or project that asked for it. */
function readVia(entry: string, line: Line): void {
  const text = entry.trim();
  if (!text || text.startsWith('-c ')) return;
  if (text.startsWith('-r ') || /\((?:pyproject\.toml|setup\.(?:py|cfg))/.test(text)) line.viaProject = true;
  else if (/^[A-Za-z0-9][A-Za-z0-9._-]*(?:\[[^\]]*\])?$/.test(text)) line.via.push(normalizeName(text.split('[')[0]));
}

const OPTION = /^(-r|--requirement|-c|--constraint|-e|--editable)[\s=]+(.+)$/;

function parseFile(content: string): RequirementsFile {
  const file: RequirementsFile = { lines: [], includes: [], constraints: [], folders: [], unread: [] };
  let current: Line | undefined;
  let inVia = false;
  const rows = content.split(/\r?\n/);
  for (let index = 0; index < rows.length; index++) {
    const number = index + 1;
    let raw = rows[index];
    // A backslash joins a line to the next, which pip-compile uses for hashes
    while (raw.endsWith('\\') && index + 1 < rows.length) raw = `${raw.slice(0, -1)} ${rows[++index]}`;
    const comment = /(?:^|\s)#\s*(.*)$/.exec(raw);
    const text = raw.replace(/(?:^|\s)#.*$/, '').trim();

    if (text) {
      inVia = false;
      current = undefined;
      const [, option, value] = OPTION.exec(text) ?? [];
      if (option === '-r' || option === '--requirement') file.includes.push(value);
      else if (option === '-c' || option === '--constraint') file.constraints.push(value);
      else if (option || !text.startsWith('-')) {
        const line = readLine((value ?? text).replace(/\s+--[a-z].*$/, ''));
        if (!line) file.unread.push(number);
        else if ('folder' in line) file.folders.push(line.folder);
        else file.lines.push((current = { ...line, via: [], viaProject: false }));
      }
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

/** Reads a file as text by its byte order mark, as pip does. PowerShell 5 writes UTF-16. */
function readText(file: string): string {
  const bytes = fs.readFileSync(file);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.toString('utf16le', 2);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return Buffer.from(bytes.subarray(2, bytes.length - (bytes.length % 2)))
      .swap16()
      .toString('utf16le');
  }
  const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
  if (text.includes('\0')) throw new Error(`${path.basename(file)} is not a text file`);
  return text;
}

interface CollectedFiles {
  /** The files that ask for packages, by path. */
  included: Map<string, RequirementsFile>;
  /** Versions from constraints files, by package. */
  pins: Map<string, string>;
  /** Folders of the repository that the files install, relative to `dir`. */
  folders: string[];
  /** What couldn't be read, for people. */
  warnings: string[];
}

/** Reads the files, and any they include or take versions from. */
function collectFiles(dir: string, files: string[], boundary: string): CollectedFiles {
  const parsed = new Map<string, RequirementsFile>();
  const load = (file: string): RequirementsFile | undefined => {
    const known = parsed.get(file);
    if (known) return known;
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return undefined;
    // Where links lead, so that one in a pull request can't have a file from the rest of the machine read
    const inside = path.relative(fs.realpathSync(boundary), fs.realpathSync(file));
    if (inside.startsWith('..') || path.isAbsolute(inside)) return undefined;
    const content = readText(file);
    assertNoMergeConflicts(content, path.basename(file));
    const result = parseFile(content);
    parsed.set(file, result);
    return result;
  };

  const nameOf = (file: string) => toPosix(path.relative(dir, file));
  const collected: CollectedFiles = { included: new Map(), pins: new Map(), folders: [], warnings: [] };
  const { included, pins, folders, warnings } = collected;
  const queue = files.map((file) => ({ file: path.join(dir, file), label: file }));
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const { file, label } = next;
    if (included.has(file)) continue;
    const content = load(file);
    if (!content) {
      warnings.push(`${label} could not be read, so packages may be missing`);
      continue;
    }
    included.set(file, content);
    if (content.unread.length > 0) {
      const lines = `line${content.unread.length === 1 ? '' : 's'} ${listFirst(content.unread, 5)}`;
      warnings.push(`${label}: could not read ${lines}, so packages may be missing`);
    }
    for (const folder of content.folders) folders.push(nameOf(path.resolve(path.dirname(file), folder)) || '.');
    for (const other of content.includes) {
      const target = path.resolve(path.dirname(file), other);
      queue.push({
        file: target,
        label: /^[a-z][a-z+]*:\/\//i.test(other) ? `A file ${label} includes` : nameOf(target),
      });
    }
    for (const other of content.constraints) {
      for (const { name, version } of load(path.resolve(path.dirname(file), other))?.lines ?? []) {
        if (version) pins.set(name, version);
      }
    }
  }
  return collected;
}

export interface RequirementsRead extends Pick<CollectedFiles, 'folders' | 'warnings'> {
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
  const { included, pins, folders, warnings } = collectFiles(dir, files, boundary);
  if (included.size === 0) throw new Error(`Could not read ${files.join(', ') || 'any requirements file'}`);

  const lines = [...included.values()].flatMap((file) => file.lines);
  // Files that only install code from the repository don't say what that code needs
  const compiled =
    (folders.length === 0 || lines.length > 0) && lines.every(({ via, viaProject }) => via.length > 0 || viaProject);

  const builder = new GraphBuilder();
  const unresolved: UnresolvedPackage[] = [];
  const ids = new Map<string, Set<string>>();
  const placed: { id: string; line: Line; type: RelationshipType }[] = [];
  for (const [file, content] of [...included].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const type = DEV_WORD.test(path.basename(file, path.extname(file)))
      ? RelationshipType.DevDependency
      : RelationshipType.Dependency;
    for (const line of content.lines) {
      const { name, range } = line;
      const version = line.version ?? pins.get(name);
      if (!version) {
        unresolved.push({ name, ...(range && { range }), type });
        continue;
      }
      const id = builder.addPackage(name, version);
      ids.set(name, (ids.get(name) ?? new Set()).add(id));
      placed.push({ id, line, type });
    }
  }

  for (const { id, line, type } of placed) {
    const parents = compiled ? line.via.flatMap((name) => [...(ids.get(name) ?? [])]) : [];
    for (const parent of parents) builder.addRelationship(parent, id, RelationshipType.Dependency);
    // uv names the project itself like any package, but doesn't list it. The same goes for a package with no version.
    const viaUnlisted = line.via.some((name) => !ids.has(name));
    // Without the comments nothing says how a package got in, so the link to the project only carries whether it is
    // for development
    if (!compiled || line.viaProject || viaUnlisted) builder.addRelationship(ROOT_PACKAGE_ID, id, type);
  }
  return {
    graph: builder.build(),
    knows: {
      direct: compiled,
      links: compiled,
      devDependencies: true,
      complete: compiled && warnings.length === 0,
    },
    unresolved: collectUnresolved(unresolved),
    folders,
    warnings,
  };
}
