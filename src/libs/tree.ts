import { LogLevel, Print } from '@/utils/print';
import LockFile from '@/libs/lockFile';
import { buildTreeFromGraph } from '@/utils/treeBuilder';

/**
 * Prints the dependency tree of the project in the working directory.
 * @returns false if the lock file could not be read.
 */
export function tree(): boolean {
  try {
    Print.log('Parsing lock file...', LogLevel.verbose);
    const lockFile = new LockFile();

    if (!lockFile.dependencyGraph) {
      throw new Error('No dependency graph could be constructed from the lock file');
    }

    Print.log('Building dependency tree...', LogLevel.verbose);
    Print.log(buildTreeFromGraph(lockFile.dependencyGraph), LogLevel.info);
    return true;
  } catch (error) {
    Print.log(`Tree command failed: ${error instanceof Error ? error.message : error}`, LogLevel.error);
    return false;
  }
}
