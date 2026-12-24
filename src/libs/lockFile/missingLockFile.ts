import fs from 'fs';
import path from 'path';
import { LOCK_FILE_PRIORITY } from './constants';

/** Manifests of ecosystems DepRadar doesn't read, by the name to use for each in a message. */
const UNSUPPORTED_MANIFESTS: Record<string, string> = {
  'requirements.txt': 'Python',
  'pyproject.toml': 'Python',
  Pipfile: 'Python',
  'go.mod': 'Go',
  'Cargo.toml': 'Rust',
  'pom.xml': 'Java',
  'build.gradle': 'Java',
  'build.gradle.kts': 'Kotlin',
  Gemfile: 'Ruby',
  'composer.json': 'PHP',
};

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

  const manifest = Object.keys(UNSUPPORTED_MANIFESTS).find((name) => fs.existsSync(path.join(projectDir, name)));
  if (manifest) {
    return `This looks like a ${UNSUPPORTED_MANIFESTS[manifest]} project (${manifest}), which DepRadar can't scan yet.`;
  }

  return 'If your project is in a subdirectory, run the scan from there.';
}

/** Says which lock files are supported and, from what is in and above `projectDir`, what to do about it. */
export function describeMissingLockFile(projectDir: string): string {
  return [
    'No lock file found. DepRadar scans JavaScript and TypeScript projects that have one of these:',
    `   ${LOCK_FILE_PRIORITY.join(', ')}`,
    nextStep(projectDir),
  ].join('\n');
}
