import fs from 'fs';
import path from 'path';
import { missingProjectError } from '@/libs/missingProject';
import { LogLevel, Print } from '@/utils/print';
import { LOCK_FILE_PRIORITY, PACKAGE_MANAGER_BY_LOCK_FILE } from './constants';
import { parserByLockFileName } from './parserRegistry';
import { LockFileType } from './enums';
import { detectNodeRuntime, NodeRuntime } from './runtime';
import { LockFileError } from '@/utils/failure';
import { DependencyGraph } from '../graphBuilder';
import { PackageManager, ScanErrorCode } from '@depradar/schema';

export default class LockFile {
  public readonly lockFileType: LockFileType;
  public readonly packageManager: PackageManager;
  public readonly dependencyGraph: DependencyGraph;
  /** The Node.js version the project declares, if it does. */
  public readonly runtime: NodeRuntime | undefined;

  /** Finds and parses the lockfile in `projectDir` (the working directory by default). */
  constructor(private readonly projectDir: string = process.cwd()) {
    const lockFileType = this.findLockFile();
    this.lockFileType = lockFileType;
    this.packageManager = PACKAGE_MANAGER_BY_LOCK_FILE[lockFileType];
    this.dependencyGraph = this.readGraph(lockFileType);
    this.runtime = this.detectRuntime();
  }

  private findLockFile(): LockFileType {
    const found = LOCK_FILE_PRIORITY.filter((name) => fs.existsSync(path.join(this.projectDir, name)));

    if (found.length === 0) throw missingProjectError(this.projectDir);

    const [lockFileType, ...others] = found;
    Print.log(`Lock file found: ${lockFileType}`, LogLevel.verbose);
    // npm always prefers npm-shrinkwrap.json over package-lock.json, so that pair is expected.
    const unexpected = others.filter(
      (other) => !(lockFileType === LockFileType.NpmShrinkwrap && other === LockFileType.PackageLock),
    );
    if (unexpected.length > 0) {
      Print.log(
        `Found more than one lock file; using ${lockFileType} and ignoring ${unexpected.join(', ')}`,
        LogLevel.warn,
      );
    }
    return lockFileType;
  }

  /** Never throws: the scan goes ahead without a runtime rather than failing over it. */
  private detectRuntime(): NodeRuntime | undefined {
    try {
      const runtime = detectNodeRuntime(this.projectDir);
      Print.log(
        runtime ? `Node.js ${runtime.version} from ${runtime.source}` : 'No Node.js version found',
        LogLevel.verbose,
      );
      return runtime;
    } catch (error) {
      const message = error instanceof Error ? error.message : error;
      Print.log(`Could not detect the Node.js version: ${message}`, LogLevel.verbose);
      return undefined;
    }
  }

  private readGraph(lockFileType: LockFileType): DependencyGraph {
    try {
      return this.parseLockFile(lockFileType, fs.readFileSync(path.join(this.projectDir, lockFileType), 'utf8'));
    } catch (error) {
      throw new LockFileError(
        error instanceof Error ? error.message : String(error),
        { error: ScanErrorCode.LockFileUnreadable },
        { cause: error },
      );
    }
  }

  private parseLockFile(lockFileType: LockFileType, lockFileContent: string): DependencyGraph {
    const parser = parserByLockFileName[lockFileType];
    const parserOutput = parser.parse(lockFileContent, { projectDir: this.projectDir });
    Print.log(
      `Parsed ${parserOutput.packages.length} packages and ${parserOutput.relationships.length} relationships from ${lockFileType}`,
      LogLevel.verbose,
    );
    return parserOutput;
  }
}
