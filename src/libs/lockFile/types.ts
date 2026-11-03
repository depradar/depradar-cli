import { DependencyGraph } from '@depradar/schema';

export interface ParseOptions {
  /**
   * The directory holding the lockfile and the project's package.json. Some lockfiles (yarn v1, npm
   * lockfile v1) do not record which dependencies are direct, so their parsers read the manifests here.
   */
  projectDir?: string;
}

export interface LockFileParser {
  parse(content: string, options?: ParseOptions): DependencyGraph;
}
