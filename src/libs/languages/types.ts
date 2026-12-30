import { Ecosystem, LanguageGraph } from '@depradar/schema';

/** Everything the CLI needs to know about one language. Add new ones to the list in `index.ts`. */
export interface LanguageModule {
  ecosystem: Ecosystem;
  /** The files that make a folder a project of this language. Matched against every file name in the repository. */
  isProjectFile(name: string): boolean;
  /**
   * Reads the packages of the project in `dir`.
   * @throws LockFileError when it can't be read.
   */
  read(dir: string): LanguageRead;
}

export interface LanguageRead {
  graph: LanguageGraph;
  /** What was read, for people, such as `pnpm`. */
  label: string;
}
