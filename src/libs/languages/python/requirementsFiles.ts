import fs from 'fs';
import path from 'path';
import { GraphKnowledge, RelationshipType, UnresolvedPackage } from '@depradar/schema';
import { DependencyGraph, GraphBuilder, ROOT_PACKAGE_ID } from '../graphBuilder';
import { assertNoMergeConflicts } from '../mergeConflicts';
import { normalizeName } from './names';
import { exactVersion, parseRequirement } from './requirement';
import { readSource } from './source';

const REQUIREMENTS_FOLDER = 'requirements';
const FILE_NAME = /^(?:requirements(?:[-_.].+)?|.+[-_.]requirements)\.txt$/i;
const DEV_WORD = /(?:^|[-_.])(?:dev|develop|development|tests?|testing|lint|linting|docs?|ci|local)(?:[-_.]|$)/i;
/** Constraints say which version to use if something asks for a package, not that anything does. */
const CONSTRAINTS_WORD = /(?:^|[-_.])constraints?(?:[-_.]|$)/i;

/** The folder of the project a requirements file belongs to, or undefined if it isn't one. */
export function requirementsProjectFolder(folder: string, name: string): string | undefined {
  if (CONSTRAINTS_WORD.test(name)) return undefined;
  const segments = folder.split('/');
  if (segments.at(-1) === REQUIREMENTS_FOLDER && /\.txt$/i.test(name)) return segments.slice(0, -1).join('/');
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

export interface RequirementsRead {
  graph: DependencyGraph;
  knows: GraphKnowledge;
  unresolved: UnresolvedPackage[];
  /** Folders of the repository that the files install, relative to `dir`. */
  folders: string[];
  /** What couldn't be read, for people. */
  warnings: string[];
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

  const nameOf = (file: string) => path.relative(dir, file).split(path.sep).join('/');
  const warnings: string[] = [];

  // Every file in the folder is read, and any they include from elsewhere
  const queue = files.map((file) => ({ file: path.join(dir, file), label: file }));
  const included = new Set<string>();
  const pins = new Map<string, string>();
  const folders: string[] = [];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const { file, label } = next;
    if (included.has(file)) continue;
    const content = load(file);
    if (!content) {
      warnings.push(`${label} could not be read, so packages may be missing`);
      continue;
    }
    included.add(file);
    if (content.unread.length > 0) {
      const lines = `line${content.unread.length === 1 ? '' : 's'} ${content.unread.slice(0, 5).join(', ')}`;
      const more = content.unread.length > 5 ? ` and ${content.unread.length - 5} more` : '';
      warnings.push(`${label}: could not read ${lines}${more}, so packages may be missing`);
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
  if (included.size === 0) throw new Error(`Could not read ${files.join(', ') || 'any requirements file'}`);

  const builder = new GraphBuilder();
  const unresolved = new Map<string, UnresolvedPackage>();
  const ids = new Map<string, Set<string>>();
  const placed: { id: string; line: Line; type: RelationshipType }[] = [];
  // Files that only install code from the repository don't say what that code needs
  let compiled = folders.length === 0 || [...included].some((file) => parsed.get(file)!.lines.length > 0);
  for (const file of [...included].sort()) {
    const type = DEV_WORD.test(path.basename(file, path.extname(file)))
      ? RelationshipType.DevDependency
      : RelationshipType.Dependency;
    for (const line of parsed.get(file)!.lines) {
      const { name, range } = line;
      if (line.via.length === 0 && !line.viaProject) compiled = false;
      const version = line.version ?? pins.get(name);
      if (!version) {
        const key = `${name}\0${range}`;
        if (unresolved.get(key)?.type !== RelationshipType.Dependency) {
          unresolved.set(key, { name, ...(range && { range }), type });
        }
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
    unresolved: [...unresolved.values()].sort((a, b) =>
      `${a.name}\0${a.range ?? ''}` < `${b.name}\0${b.range ?? ''}` ? -1 : 1,
    ),
    folders,
    warnings,
  };
}
