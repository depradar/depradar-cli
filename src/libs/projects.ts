import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { Ecosystem, ROOT_PROJECT_PATH } from '@depradar/schema';
import { findRepositoryRoot } from '@/libs/repositoryRoot';
import { UsageError } from '@/utils/failure';
import { splitPath, toPosix } from '@/utils/path';
import { LogLevel, Print } from '@/utils/print';
import { LANGUAGES } from './languages';
import { LanguageModule } from './languages/types';
import { UNSUPPORTED_PROJECT_FILES } from './missingProject';
import { errorMessage } from '@/utils/errorMessage';

/** Folders whose projects are for testing or copied from elsewhere, so they don't describe what the team ships. */
const SKIPPED_FOLDERS = new Set([
  'test',
  'tests',
  '__tests__',
  'fixtures',
  '__fixtures__',
  'testdata',
  'example',
  'examples',
  'vendor',
  'third_party',
  'node_modules',
]);

/**
 * Folders that hold installed packages or build output. Git's ignore rules usually cover them, so this only matters
 * where the folders have to be looked through without it.
 */
const GENERATED_FOLDERS = new Set([
  'node_modules',
  'bower_components',
  'site-packages',
  '__pycache__',
  'venv',
  'virtualenv',
  'build',
  'dist',
  'target',
]);
/** Marks a Python virtual environment, whatever its name. */
const VIRTUAL_ENVIRONMENT_FILE = 'pyvenv.cfg';

const MAX_FILE_LIST_BYTES = 512 * 1024 * 1024;

export interface FoundProject {
  /** Relative to the root of the Git repository, with forward slashes, or `.` for the root. */
  path: string;
  dir: string;
  languages: LanguageModule[];
}

export interface FoundProjects {
  projects: FoundProject[];
  /** Paths of the folders left out because of their name. */
  skipped: string[];
  /** Languages the CLI recognises but can't read, with the folders that use them. */
  unsupported: { language: string; paths: string[] }[];
  /** Folders that declare dependencies but have no lockfile, in them or in a workspace they belong to. */
  unlocked: string[];
  /** Folders with a lockfile that Git ignores. */
  ignored: string[];
  /** Folders with a lockfile that is in Git but not on disk, as in a sparse checkout. */
  notCheckedOut: string[];
  /** Whether part of the repository wasn't looked at, so a missing project may still exist. */
  partial: boolean;
}

interface FileList {
  /** Relative to the folder being scanned, with forward slashes. */
  files: string[];
  /** Files Git ignores, without the ones in ignored folders. */
  ignored: string[];
  /** Files that belong here but aren't on disk. */
  missing: string[];
  /** Whether some folders couldn't be looked in. */
  partial: boolean;
}

function lsFiles(cwd: string, ...options: string[]): string[] {
  const output = execFileSync('git', ['ls-files', '--exclude-standard', '-z', ...options], {
    cwd,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: MAX_FILE_LIST_BYTES,
  });
  return output.split('\0').filter(Boolean);
}

/** Whether a file Git lists is on disk. A deleted one is still listed until that is committed. */
function presence(file: string, isLeftOut: boolean): 'here' | 'deleted' | 'missing' {
  try {
    if (fs.statSync(file, { throwIfNoEntry: false })) return 'here';
    // A sparse checkout leaves files out, and a link can lead to somewhere that isn't there
    return isLeftOut || fs.lstatSync(file, { throwIfNoEntry: false }) ? 'missing' : 'deleted';
  } catch {
    return 'missing';
  }
}

/**
 * Files Git tracks, and new ones it doesn't ignore.
 * @throws when Git isn't installed or refuses to read the repository.
 */
function gitFiles(cwd: string): FileList {
  const list: FileList = { files: [], ignored: [], missing: [], partial: false };
  // Each file comes after a letter for its state and a space. S is for one that a sparse checkout leaves out.
  for (const entry of lsFiles(cwd, '--cached', '--others', '-t')) {
    const file = entry.slice(2);
    // Only lockfiles are worth a look at the disk
    const isLockFile = LANGUAGES.some((language) => projectFolderOf(language, file) !== undefined);
    const state = isLockFile ? presence(path.join(cwd, file), entry[0] === 'S') : 'here';
    if (state === 'here') list.files.push(file);
    else if (state === 'missing') list.missing.push(file);
  }
  list.ignored = lsFiles(cwd, '--others', '--ignored', '--directory').filter((file) => !file.endsWith('/'));
  return list;
}

function isLinkToFile(link: string): boolean {
  try {
    return fs.statSync(link).isFile();
  } catch {
    return false;
  }
}

/** Every file below `cwd`, without the folders that hold installed packages, build output or tool state. */
function walkFiles(cwd: string): FileList {
  const list: FileList = { files: [], ignored: [], missing: [], partial: false };
  const queue = [''];
  for (let folder = queue.pop(); folder !== undefined; folder = queue.pop()) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(cwd, folder), { withFileTypes: true });
    } catch (error) {
      Print.log(`Could not look in ${folder || '.'}: ${errorMessage(error)}`, LogLevel.warn);
      list.partial = true;
      continue;
    }
    if (folder !== '' && entries.some(({ name }) => name === VIRTUAL_ENVIRONMENT_FILE)) continue;
    for (const entry of entries) {
      const name = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!GENERATED_FOLDERS.has(entry.name) && !entry.name.startsWith('.')) queue.push(name);
      } else if (entry.isFile() || (entry.isSymbolicLink() && isLinkToFile(path.join(cwd, name)))) {
        list.files.push(name);
      }
    }
  }
  return list;
}

/** Why a Git command failed, in its own words when it had any. */
function describeGitError(error: unknown): string {
  const { code, stderr } = error as { code?: unknown; stderr?: unknown };
  if (code === 'ENOENT') return 'git is not installed';
  const [firstLine] = String(stderr ?? '')
    .trim()
    .split('\n');
  return firstLine || errorMessage(error);
}

/** The files to look for projects in, from Git when `cwd` is in a repository. */
function listFiles(cwd: string, isRepository: boolean): FileList {
  if (!isRepository) return walkFiles(cwd);
  let list: FileList;
  try {
    list = gitFiles(cwd);
  } catch (error) {
    Print.log(
      `Could not list the files in Git (${describeGitError(error)}), so every folder was looked through instead, ` +
        'including ones Git ignores',
      LogLevel.warn,
    );
    // Not the list Git would give, so a project that isn't in it may still exist
    return { ...walkFiles(cwd), partial: true };
  }
  // Someone who scans a folder means what is in it, even if Git ignores that
  const here = fs.readdirSync(cwd, { withFileTypes: true }).filter((entry) => !entry.isDirectory());
  return { ...list, files: [...new Set([...list.files, ...here.map(({ name }) => name)])] };
}

/** The folder of the project that a file is the lockfile of, or undefined if it isn't one. */
function projectFolderOf(language: LanguageModule, file: string): string | undefined {
  const { folder, name } = splitPath(file);
  return language.projectFolder(folder, name);
}

/** An `--exclude` value as a path relative to `cwd`. */
function normalizeExclude(value: string, cwd: string): string {
  const relative = toPosix(path.relative(cwd, path.resolve(cwd, value)));
  if (!value.trim() || relative === '' || relative === '..' || relative.startsWith('../')) {
    throw new UsageError(`Invalid --exclude "${value}". Use a folder below the one being scanned, such as docs.`);
  }
  return relative;
}

const isWithin = (folder: string, parent: string) => folder === parent || folder.startsWith(`${parent}/`);

/** The languages with a lockfile in each folder. */
type ProjectsByFolder = Map<string, Set<LanguageModule>>;

interface Manifest {
  folder: string;
  language: LanguageModule;
}

/** What `check` returns, or `fallback` when it can't read a file. Scanning the project itself is what reports that. */
function orElse<T>(fallback: T, check: () => T): T {
  try {
    return check();
  } catch {
    return fallback;
  }
}

/** Folders whose manifest asks for packages that no lockfile covers, in them or above. */
function findUnlocked(cwd: string, found: ProjectsByFolder, manifests: Manifest[]): string[] {
  const coverage = new Map<string, ReadonlySet<string> | undefined>();
  // A workspace member has no lockfile of its own, because the one above covers it
  const isCovered = (language: LanguageModule, above: string, folder: string) => {
    const key = `${language.ecosystem}\0${above}`;
    if (!coverage.has(key)) {
      coverage.set(
        key,
        orElse(undefined, () => language.covers(path.join(cwd, above))),
      );
    }
    // Without an answer it gets the benefit of the doubt
    return coverage.get(key)?.has(above ? folder.slice(above.length + 1) : folder) ?? true;
  };
  const isLocked = ({ folder, language }: Manifest): boolean => {
    if (found.get(folder)?.has(language)) return true;
    for (let above = folder; above !== '';) {
      above = splitPath(above).folder;
      if (found.get(above)?.has(language) && isCovered(language, above, folder)) return true;
    }
    return false;
  };
  const unlocked = manifests.filter(
    (manifest) =>
      !isLocked(manifest) &&
      orElse(false, () => manifest.language.declaresDependencies(path.join(cwd, manifest.folder))),
  );
  return [...new Set(unlocked.map(({ folder }) => folder))];
}

/**
 * Finds every project at or below `cwd`. A project is a folder that holds a lockfile the CLI can read, whatever
 * languages it uses.
 */
export function findProjects({
  cwd = process.cwd(),
  exclude = [],
}: { cwd?: string; exclude?: string[] } = {}): FoundProjects {
  const excluded = exclude.map((value) => normalizeExclude(value, cwd));
  const repositoryRoot = findRepositoryRoot(cwd);
  const prefix = repositoryRoot ? toPosix(path.relative(repositoryRoot, path.resolve(cwd))) : '';

  const isSkipped = (folder: string) => folder.split('/').some((segment) => SKIPPED_FOLDERS.has(segment));
  const isExcluded = (folder: string) => excluded.some((parent) => isWithin(folder, parent));
  const isLeftOut = (folder: string) => isSkipped(folder) || isExcluded(folder);
  const toPath = (folder: string) => [prefix, folder].filter(Boolean).join('/') || ROOT_PROJECT_PATH;

  const found: ProjectsByFolder = new Map();
  const manifests: Manifest[] = [];
  const unsupported: { language: string; ecosystem?: Ecosystem; folder: string }[] = [];
  const { files, ...list } = listFiles(cwd, repositoryRoot !== undefined);
  for (const file of files) {
    const { folder, name } = splitPath(file);
    for (const language of LANGUAGES) {
      const projectFolder = language.projectFolder(folder, name);
      if (projectFolder === undefined) continue;
      found.set(projectFolder, (found.get(projectFolder) ?? new Set()).add(language));
    }
    if (isLeftOut(folder)) continue;
    if (Object.hasOwn(UNSUPPORTED_PROJECT_FILES, name)) {
      unsupported.push({ ...UNSUPPORTED_PROJECT_FILES[name], folder });
    }
    for (const language of LANGUAGES) if (name === language.manifestFile) manifests.push({ folder, language });
  }

  // A Pipfile beside a requirements.txt that was read, say, isn't worth mentioning
  const unread = new Map<string, Set<string>>();
  for (const { language, ecosystem, folder } of unsupported) {
    if ([...(found.get(folder) ?? [])].some((other) => other.ecosystem === ecosystem)) continue;
    unread.set(language, (unread.get(language) ?? new Set()).add(toPath(folder)));
  }

  /** Folders that aren't scanned although these files say they are projects. */
  const foldersOf = (lockFiles: string[]) => {
    const folders = lockFiles.flatMap((file) => LANGUAGES.map((language) => projectFolderOf(language, file)));
    return [...new Set(folders)].filter(
      (folder) => folder !== undefined && !found.has(folder) && !isLeftOut(folder),
    ) as string[];
  };
  const ignored = foldersOf(list.ignored);
  const notCheckedOut = foldersOf(list.missing);

  const mentioned = new Set([...ignored, ...notCheckedOut]);
  const unlocked = findUnlocked(
    cwd,
    found,
    manifests.filter(({ folder }) => !mentioned.has(folder)),
  );

  const projects: FoundProject[] = [];
  const skipped: string[] = [];
  for (const folder of [...found.keys()].sort()) {
    if (isExcluded(folder)) continue;
    if (isSkipped(folder)) {
      skipped.push(toPath(folder));
      continue;
    }
    projects.push({
      path: toPath(folder),
      dir: path.join(cwd, folder),
      languages: LANGUAGES.filter((language) => found.get(folder)!.has(language)),
    });
  }
  return {
    projects,
    skipped,
    unsupported: [...unread].map(([language, paths]) => ({ language, paths: [...paths].sort() })),
    unlocked: unlocked.map(toPath).sort(),
    ignored: ignored.map(toPath).sort(),
    notCheckedOut: notCheckedOut.map(toPath).sort(),
    partial: prefix !== '' || excluded.length > 0 || list.partial || list.missing.length > 0,
  };
}
