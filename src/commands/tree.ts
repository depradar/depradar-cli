import { Command } from 'commander';
import { LogLevel, Print } from '@/utils/print';
import LockFile from '@/libs/lockFile';
import { buildTreeFromGraph } from '@/utils/treeBuilder';

export function treeCommand(): Command {
  return new Command('tree').description('Outputs the dependency tree of the repository').action(async (options) => {
    try {
      Print.log('Parsing lock file...', LogLevel.verbose);
      const lockFile = new LockFile();

      if (!lockFile.dependencyGraph) {
        throw new Error('No dependency graph could be constructed from the lock file');
      }

      Print.log('Building dependency tree...', LogLevel.verbose);
      const tree = buildTreeFromGraph(lockFile.dependencyGraph!);
      Print.log(tree, LogLevel.info);
    } catch (error: any) {
      Print.log(`Tree command failed: ${error.message}`, LogLevel.error);
    }
  });
}
