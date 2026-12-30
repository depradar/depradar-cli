import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ROOT_PROJECT_PATH } from '@depradar/schema';
import { findRepositoryRoot } from '@/libs/repositoryRoot';
import { UsageError } from '@/utils/failure';
import { LogLevel, Print } from '@/utils/print';
import { LANGUAGES } from './languages';
import { LanguageModule } from './languages/types';
import { UNSUPPORTED_PROJECT_FILES } from './missingProject';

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
  /** Whether part of the repository wasn't looked at, so a missing project may still exist. */
  partial: boolean;
}

const toPosix = (value: string) => value.split(path.sep).join('/');

/** Files Git tracks, and new ones it doesn't ignore, relative to `cwd`. Null outside a Git repository. */
function gitFiles(cwd: string): string[] | null {
  try {
    const output = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
      cwd,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
      maxBuffer: MAX_FILE_LIST_BYTES,
    });
    return output.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

/** Every file below `cwd`, without the folders that only hold installed packages or tool state. */
function walkFiles(cwd: string): string[] {
  const files: string[] = [];
  const queue = [''];
  for (let folder = queue.pop(); folder !== undefined; folder = queue.pop()) {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(cwd, folder), { withFileTypes: true });
    } catch (error) {
      Print.log(`Could not look in ${folder}: ${error instanceof Error ? error.message : error}`, LogLevel.verbose);
      continue;
    }
    for (const entry of entries) {
      const name = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isFile()) files.push(name);
      else if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) queue.push(name);
    }
  }
  return files;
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
  const toPath = (folder: string) => [prefix, folder].filter(Boolean).join('/') || ROOT_PROJECT_PATH;

  const found = new Map<string, Set<LanguageModule>>();
  const unsupported = new Map<string, Set<string>>();
  for (const file of gitFiles(cwd) ?? walkFiles(cwd)) {
    const slash = file.lastIndexOf('/');
    const name = file.slice(slash + 1);
    const folder = slash === -1 ? '' : file.slice(0, slash);
    const unread = Object.hasOwn(UNSUPPORTED_PROJECT_FILES, name) ? UNSUPPORTED_PROJECT_FILES[name] : undefined;
    if (unread && !isSkipped(folder) && !isExcluded(folder)) {
      unsupported.set(unread.language, (unsupported.get(unread.language) ?? new Set()).add(toPath(folder)));
    }
    const languages = LANGUAGES.filter((language) => language.isProjectFile(name));
    // Git still lists a tracked file that has been deleted
    if (languages.length === 0 || !fs.existsSync(path.join(cwd, file))) continue;
    const known = found.get(folder) ?? new Set();
    for (const language of languages) known.add(language);
    found.set(folder, known);
  }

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
    unsupported: [...unsupported].map(([language, paths]) => ({ language, paths: [...paths].sort() })),
    partial: prefix !== '' || excluded.length > 0,
  };
}
