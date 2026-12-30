import { Ecosystem, PackageManager, RuntimeName } from '@depradar/schema';
import LockFile from '.';
import { LanguageModule } from '../types';
import { LOCK_FILE_PRIORITY } from './constants';
import { findCoveredFolders, readManifest } from './manifest';

const LABELS: Partial<Record<PackageManager, string>> = {
  [PackageManager.Npm]: 'npm',
  [PackageManager.Pnpm]: 'pnpm',
  [PackageManager.Yarn]: 'Yarn',
  [PackageManager.Bun]: 'Bun',
};

export const javascript: LanguageModule = {
  ecosystem: Ecosystem.NPM,
  projectFolder: (folder, name) => ((LOCK_FILE_PRIORITY as readonly string[]).includes(name) ? folder : undefined),
  read(dir) {
    const lockFile = new LockFile(dir);
    return {
      label: LABELS[lockFile.packageManager] ?? lockFile.packageManager,
      graph: {
        ecosystem: Ecosystem.NPM,
        packageManager: lockFile.packageManager,
        runtimes: lockFile.runtime ? [{ name: RuntimeName.Node, version: lockFile.runtime.version }] : [],
        knows: { direct: true, links: true, devDependencies: true, complete: true },
        ...lockFile.dependencyGraph,
        unresolved: [],
      },
    };
  },
  covers(dir) {
    try {
      return findCoveredFolders(dir);
    } catch {
      return undefined;
    }
  },
  declaresDependencies(dir) {
    try {
      const { dependencies, devDependencies, optionalDependencies } = readManifest(dir) ?? {};
      return [dependencies, devDependencies, optionalDependencies].some((group) => Object.keys(group ?? {}).length > 0);
    } catch {
      return false;
    }
  },
};
