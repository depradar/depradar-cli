import { Ecosystem, LanguageGraph } from '@depradar/schema';

/** Everything the CLI needs to know about one language. Add new ones to the list in `index.ts`. */
export interface LanguageModule {
  ecosystem: Ecosystem;
  /**
   * The folder of the project a file belongs to, or undefined if the file doesn't make a project. Called for every file
   * in the repository.
   * @param folder the file's folder, with forward slashes, or '' for the one being scanned.
   */
  projectFolder(folder: string, name: string): string | undefined;
  /**
   * Reads the packages of the project in `dir`.
   * @throws LockFileError when it can't be read.
   */
  read(dir: string): LanguageRead;
  /**
   * The folders whose dependencies are in the lockfile of `dir`, such as the members of a workspace, relative to it and
   * with forward slashes. Undefined when that can't be told.
   */
  covers(dir: string): ReadonlySet<string> | undefined;
  /** Whether the manifest in `dir` asks for any packages. */
  declaresDependencies(dir: string): boolean;
}

export interface LanguageRead {
  graph: LanguageGraph;
  /** What was read, for people, such as `pnpm`. */
  label: string;
}
