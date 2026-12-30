import fs from 'fs';
import path from 'path';
import { Ecosystem, ScanErrorCode, UnsupportedPackageManager } from '@depradar/schema';
import { LockFileError } from '@/utils/failure';
import { BUN_BINARY_LOCK_FILE, LOCK_FILE_PRIORITY } from './languages/javascript/constants';
import { POETRY_LOCK_FILE } from './languages/python/poetryLock';
import { UV_LOCK_FILE } from './languages/python/uvLock';

const PYPROJECT = 'pyproject.toml';
const LOCK_FILES = [...LOCK_FILE_PRIORITY, UV_LOCK_FILE, POETRY_LOCK_FILE];

type UnsupportedProject = { language: string; packageManager: UnsupportedPackageManager; ecosystem?: Ecosystem };

const python = (tool: string, packageManager: UnsupportedPackageManager): UnsupportedProject => ({
  language: `Python (${tool})`,
  packageManager,
  ecosystem: Ecosystem.PyPI,
});

/** Files that show a project uses something DepRadar doesn't read. */
export const UNSUPPORTED_PROJECT_FILES: Readonly<Record<string, UnsupportedProject>> = {
  'pdm.lock': python('PDM', UnsupportedPackageManager.Pdm),
  'Pipfile.lock': python('Pipenv', UnsupportedPackageManager.Pipenv),
  Pipfile: python('Pipenv', UnsupportedPackageManager.Pipenv),
  'go.mod': { language: 'Go', packageManager: UnsupportedPackageManager.Go },
  'Cargo.toml': { language: 'Rust', packageManager: UnsupportedPackageManager.Cargo },
  'pom.xml': { language: 'Java', packageManager: UnsupportedPackageManager.Maven },
  'build.gradle': { language: 'Java', packageManager: UnsupportedPackageManager.Gradle },
  'build.gradle.kts': { language: 'Kotlin', packageManager: UnsupportedPackageManager.Gradle },
  Gemfile: { language: 'Ruby', packageManager: UnsupportedPackageManager.Bundler },
  'composer.json': { language: 'PHP', packageManager: UnsupportedPackageManager.Composer },
  'packages.lock.json': { language: '.NET', packageManager: UnsupportedPackageManager.Nuget },
  'deno.lock': { language: 'Deno', packageManager: UnsupportedPackageManager.Deno },
  'deno.json': { language: 'Deno', packageManager: UnsupportedPackageManager.Deno },
};

function findUnsupportedProject(projectDir: string): (UnsupportedProject & { file: string }) | undefined {
  const file = Object.keys(UNSUPPORTED_PROJECT_FILES).find((name) => fs.existsSync(path.join(projectDir, name)));
  return file === undefined ? undefined : { file, ...UNSUPPORTED_PROJECT_FILES[file] };
}

/** A project with a package.json is a JavaScript one that has no lock file yet, whatever else is next to it. */
function detectUnsupportedPackageManager(projectDir: string): UnsupportedPackageManager | undefined {
  if (fs.existsSync(path.join(projectDir, 'package.json'))) return undefined;
  return (
    findUnsupportedProject(projectDir)?.packageManager ??
    (fs.existsSync(path.join(projectDir, PYPROJECT)) ? UnsupportedPackageManager.PythonUnknown : undefined)
  );
}

/**
 * The nearest directory above `projectDir` with a lock file, as in a workspace package. Only looks inside the Git
 * repository, because a lock file above that belongs to something else.
 */
function findLockFileAbove(projectDir: string): { name: string; directory: string } | undefined {
  let found: { name: string; directory: string } | undefined;
  let directory = path.resolve(projectDir);
  while (!fs.existsSync(path.join(directory, '.git'))) {
    const parent = path.dirname(directory);
    if (parent === directory) return undefined;
    directory = parent;
    const name = LOCK_FILES.find((candidate) => fs.existsSync(path.join(directory, candidate)));
    if (name) found ??= { name, directory: path.relative(projectDir, directory) };
  }
  return found;
}

function nextStep(projectDir: string): string {
  const above = findLockFileAbove(projectDir);
  if (above) {
    return `Run the scan from ${above.directory}, which has a ${above.name}.`;
  }

  if (fs.existsSync(path.join(projectDir, 'package.json'))) {
    return 'Install the dependencies with your package manager to create one, and commit it.';
  }

  const unsupported = findUnsupportedProject(projectDir);
  if (unsupported) {
    return `This looks like a ${unsupported.language} project (${unsupported.file}), which DepRadar can't scan yet.`;
  }

  if (fs.existsSync(path.join(projectDir, PYPROJECT))) {
    return 'Run `uv lock` or `poetry lock` to create one, and commit it.';
  }

  return 'Run the scan from the root of your repository.';
}

/** Says which lock files are supported and, from what is in and above `projectDir`, what to do about it. */
function describeMissingLockFile(projectDir: string): string {
  return [
    'No lock file found. DepRadar scans projects that have one of these:',
    `   JavaScript and TypeScript: ${LOCK_FILE_PRIORITY.join(', ')}`,
    `   Python: ${UV_LOCK_FILE}, ${POETRY_LOCK_FILE}, pylock.toml, requirements.txt`,
    nextStep(projectDir),
  ].join('\n');
}

/** The error for a folder with nothing to scan in it. */
export function missingProjectError(projectDir: string): LockFileError {
  if (fs.existsSync(path.join(projectDir, BUN_BINARY_LOCK_FILE))) {
    return new LockFileError(
      `${BUN_BINARY_LOCK_FILE} is a binary lockfile and cannot be read. Upgrade to bun 1.2 or later, or run \`bun install --save-text-lockfile\`, to create a text bun.lock.`,
      { error: ScanErrorCode.NoLockFile, unsupportedPackageManager: UnsupportedPackageManager.BunBinary },
    );
  }
  return new LockFileError(describeMissingLockFile(projectDir), {
    error: ScanErrorCode.NoLockFile,
    unsupportedPackageManager: detectUnsupportedPackageManager(projectDir),
  });
}
