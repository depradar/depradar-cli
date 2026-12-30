import fs from 'fs';
import path from 'path';
import { ScanErrorCode, UnsupportedPackageManager } from '@depradar/schema';
import { LockFileError } from '@/utils/failure';
import { BUN_BINARY_LOCK_FILE, LOCK_FILE_PRIORITY } from './languages/javascript/constants';

type UnsupportedProject = { language: string; packageManager: UnsupportedPackageManager };

const python = (packageManager: UnsupportedPackageManager): UnsupportedProject => ({
  language: 'Python',
  packageManager,
});

/**
 * Files that show a project uses something DepRadar doesn't read, most specific first: a Poetry project also has a
 * pyproject.toml, and any Python project can have a requirements.txt.
 */
export const UNSUPPORTED_PROJECT_FILES: Readonly<Record<string, UnsupportedProject>> = {
  'poetry.lock': python(UnsupportedPackageManager.PythonUnknown),
  'uv.lock': python(UnsupportedPackageManager.PythonUnknown),
  'pdm.lock': python(UnsupportedPackageManager.Pdm),
  'Pipfile.lock': python(UnsupportedPackageManager.Pipenv),
  Pipfile: python(UnsupportedPackageManager.Pipenv),
  'requirements.txt': python(UnsupportedPackageManager.PythonUnknown),
  'pyproject.toml': python(UnsupportedPackageManager.PythonUnknown),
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
  return findUnsupportedProject(projectDir)?.packageManager;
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
    const name = LOCK_FILE_PRIORITY.find((candidate) => fs.existsSync(path.join(directory, candidate)));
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

  return 'If your project is in a subdirectory, run the scan from there.';
}

/** Says which lock files are supported and, from what is in and above `projectDir`, what to do about it. */
function describeMissingLockFile(projectDir: string): string {
  return [
    'No lock file found. DepRadar scans JavaScript and TypeScript projects that have one of these:',
    `   ${LOCK_FILE_PRIORITY.join(', ')}`,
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
