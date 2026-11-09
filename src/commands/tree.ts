import { Command } from 'commander';
import { tree } from '@/libs/tree';

export function treeCommand(): Command {
  return new Command('tree').description('Outputs the dependency tree of the repository').action(() => {
    if (!tree()) {
      process.exitCode = 1;
    }
  });
}
