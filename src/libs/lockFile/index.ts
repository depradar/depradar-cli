import fs from 'fs';
import path from 'path';
import { LogLevel, Print } from '../../utils/print';
import { BUN_BINARY_LOCK_FILE, LOCK_FILE_PRIORITY, PACKAGE_MANAGER_BY_LOCK_FILE } from './constants';
import { parserByLockFileName } from './parserRegistry';
import { LockFileType } from './enums';
import { detectNodeRuntime, NodeRuntime, withNodeRuntime } from './runtime';
import { DependencyGraph, PackageManager } from '@depradar/schema';

export default class LockFile {
  public readonly lockFileType: LockFileType;
  public readonly packageManager: PackageManager;
  public readonly dependencyGraph: DependencyGraph;

  /**
   * Finds and parses the lockfile in `projectDir` (the working directory by default). The graph also holds the
   * project's Node.js version, when one is declared, as an engine the root depends on.
   */
  constructor(private readonly projectDir: string = process.cwd()) {
    const lockFileType = this.findLockFile();
    const content = fs.readFileSync(path.join(projectDir, lockFileType), 'utf8');
    this.lockFileType = lockFileType;
    this.packageManager = PACKAGE_MANAGER_BY_LOCK_FILE[lockFileType];
    const graph = this.parseLockFile(lockFileType, content);
    const runtime = this.detectRuntime();
    this.dependencyGraph = runtime ? withNodeRuntime(graph, runtime) : graph;
  }

  private findLockFile(): LockFileType {
    const found = LOCK_FILE_PRIORITY.filter((name) => fs.existsSync(path.join(this.projectDir, name)));

    if (found.length === 0) {
      if (fs.existsSync(path.join(this.projectDir, BUN_BINARY_LOCK_FILE))) {
        throw new Error(
          `${BUN_BINARY_LOCK_FILE} is a binary lockfile and cannot be read. Upgrade to bun 1.2 or later, or run \`bun install --save-text-lockfile\`, to create a text bun.lock.`,
        );
      }
      throw new Error(
        `No lock file found. Please ensure you have one of the following lock files in your project:\n   ${LOCK_FILE_PRIORITY.join(',\n   ')}`,
      );
    }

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

  private parseLockFile(lockFileType: LockFileType, lockFileContent: string): DependencyGraph {
    const parser = parserByLockFileName[lockFileType];
    const parserOutput = parser.parse(lockFileContent, { projectDir: this.projectDir });
    Print.log(
      `Parsed ${parserOutput.components.length} components and ${parserOutput.relationships.length} relationships from ${lockFileType}`,
      LogLevel.verbose,
    );
    return parserOutput;
  }
}
