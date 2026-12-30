import path from 'path';
import { findProjects } from '@/libs/projects';
import { missingProjectError } from '@/libs/missingProject';
import { LogLevel, Print } from '@/utils/print';
import { buildTreeFromGraph } from '@/utils/treeBuilder';
import { errorMessage } from '@/utils/errorMessage';

/**
 * Prints the dependency tree of the project in the working directory, once for each language it uses.
 * @returns false if it could not be read.
 */
export function tree(): boolean {
  try {
    const cwd = process.cwd();
    const project = findProjects({ cwd }).projects.find(({ dir }) => path.resolve(dir) === path.resolve(cwd));
    if (!project) throw missingProjectError(cwd);

    for (const language of project.languages) {
      const { graph, label } = language.read(project.dir);
      if (project.languages.length > 1) Print.log(label, LogLevel.info);
      Print.log(buildTreeFromGraph(graph), LogLevel.info);
    }
    return true;
  } catch (error) {
    Print.log(`Tree command failed: ${errorMessage(error)}`, LogLevel.error);
    return false;
  }
}
