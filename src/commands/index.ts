import { program } from 'commander';
import { scanCommand } from './scan';
import { treeCommand } from './tree';

export function registerCommands(prog: typeof program) {
  prog.addCommand(scanCommand());
  prog.addCommand(treeCommand());
}
