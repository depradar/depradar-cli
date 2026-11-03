import fs from 'fs';
import path from 'path';
import { LogLevel, Print } from '../../utils/print';
import { LOCK_FILE_PRIORITY } from './constants';
import { parserByLockFileName } from './parserRegistry';
import { LockFileType } from './enums';
import { DependencyGraph } from '@depradar/schema';

export default class LockFile {
  public readonly dependencyGraph: DependencyGraph | undefined;

  constructor() {
    const loaded = this.loadLockFile();

    if (loaded) {
      this.dependencyGraph = this.parseLockFile(loaded.lockFileType, loaded.lockFileContent);
    }
  }

  private loadLockFile(): { lockFileType: LockFileType; lockFileContent: string } | undefined {
    for (const lockFileName of LOCK_FILE_PRIORITY) {
      if (fs.existsSync(lockFileName)) {
        Print.log(`Lock file found: ${lockFileName}`, LogLevel.verbose);
        return {
          lockFileType: lockFileName,
          lockFileContent: fs.readFileSync(path.resolve(lockFileName), 'utf8'),
        };
      }
    }

    throw new Error(
      `No lock file found. Please ensure you have one of the following lock files in your project:\n   ${LOCK_FILE_PRIORITY.join(',\n   ')}`,
    );
  }

  private parseLockFile(lockFileType: LockFileType, lockFileContent: string): DependencyGraph {
    const parser = parserByLockFileName[lockFileType];
    if (!parser) {
      throw new Error(`Lock file parser is not implemented for ${lockFileType}`);
    }

    const parserOutput = parser.parse(lockFileContent, { projectDir: process.cwd() });
    Print.log(
      `Parsed ${parserOutput.components.length} components and ${parserOutput.relationships.length} relationships from ${lockFileType}`,
      LogLevel.verbose,
    );
    return parserOutput;
  }
}
