import fs from 'fs';
import path from 'path';
import {
  Ecosystem,
  GraphKnowledge,
  PackageManager,
  RuntimeName,
  ScanErrorCode,
  UnresolvedPackage,
} from '@depradar/schema';
import { findRepositoryRoot } from '@/libs/repositoryRoot';
import { LockFileError } from '@/utils/failure';
import { LogLevel, Print } from '@/utils/print';
import { DependencyGraph } from '../graphBuilder';
import { LanguageModule } from '../types';
import { POETRY_LOCK_FILE, readPoetryLock } from './poetryLock';
import { isPylockFile, readPylocks } from './pylock';
import { readPyproject } from './pyproject';
import { readRequirementsFiles, requirementsProjectFolder } from './requirementsFiles';
import { detectPythonVersion } from './runtime';
import { readUvLock, UV_LOCK_FILE } from './uvLock';

interface PythonRead {
  graph: DependencyGraph;
  packageManager: PackageManager;
  label: string;
  /** The file or files that were read, for messages. */
  source: string;
  requiresPython?: string;
  knows?: GraphKnowledge;
  unresolved?: UnresolvedPackage[];
}

const EVERYTHING: GraphKnowledge = { direct: true, links: true, devDependencies: true, complete: true };

/** Files of the project that hold requirements, relative to `dir`. */
function listRequirementsFiles(dir: string): string[] {
  const list = (folder: string) =>
    fs.existsSync(path.join(dir, folder))
      ? fs
          .readdirSync(path.join(dir, folder), { withFileTypes: true })
          .filter((entry) => entry.isFile())
          .map((entry) => entry.name)
      : [];
  return [
    ...list('').filter((name) => requirementsProjectFolder('', name) !== undefined),
    ...list('requirements')
      .filter((name) => requirementsProjectFolder('requirements', name) !== undefined)
      .map((name) => `requirements/${name}`),
  ].sort();
}

/** Reads the most exact source the project has. Requirements files are often copies exported from a lockfile. */
function readPackages(dir: string): PythonRead {
  if (fs.existsSync(path.join(dir, UV_LOCK_FILE))) {
    return { ...readUvLock(dir), packageManager: PackageManager.Uv, label: 'uv', source: UV_LOCK_FILE };
  }
  if (fs.existsSync(path.join(dir, POETRY_LOCK_FILE))) {
    const pyproject = readPyproject(dir);
    return {
      requiresPython: pyproject?.requiresPython,
      graph: readPoetryLock(dir, pyproject),
      packageManager: PackageManager.Poetry,
      label: 'Poetry',
      source: POETRY_LOCK_FILE,
      knows: { ...EVERYTHING, direct: pyproject !== undefined, devDependencies: pyproject !== undefined },
    };
  }
  const pylocks = fs.readdirSync(dir).filter(isPylockFile).sort();
  if (pylocks.length > 0) {
    const { graph, links } = readPylocks(dir, pylocks);
    return {
      graph,
      packageManager: PackageManager.Pip,
      label: 'pip',
      source: pylocks.join(', '),
      knows: { direct: false, links, devDependencies: false, complete: true },
    };
  }
  const files = listRequirementsFiles(dir);
  return {
    ...readRequirementsFiles(dir, files, findRepositoryRoot(dir) ?? dir),
    packageManager: PackageManager.Pip,
    label: 'pip',
    source: files.join(', '),
  };
}

export const python: LanguageModule = {
  ecosystem: Ecosystem.PyPI,
  projectFolder(folder, name) {
    if (name === UV_LOCK_FILE || name === POETRY_LOCK_FILE || isPylockFile(name)) return folder;
    return requirementsProjectFolder(folder, name);
  },
  read(dir) {
    try {
      const read = readPackages(dir);
      const { graph, packageManager, label, source, knows = EVERYTHING, unresolved = [] } = read;
      Print.log(`Read ${graph.packages.length} Python packages from ${source}`, LogLevel.verbose);
      const version = detectPythonVersion(dir, read.requiresPython ?? readPyproject(dir)?.requiresPython);
      return {
        label,
        graph: {
          ecosystem: Ecosystem.PyPI,
          packageManager,
          runtimes: version ? [{ name: RuntimeName.Python, version }] : [],
          knows,
          ...graph,
          unresolved,
        },
      };
    } catch (error) {
      throw new LockFileError(
        error instanceof Error ? error.message : String(error),
        { error: ScanErrorCode.LockFileUnreadable },
        { cause: error },
      );
    }
  },
};
