/** A package ecosystem, named exactly as OSV names it, because advisories are matched on it. */
export enum Ecosystem {
  NPM = 'npm',
  PyPI = 'PyPI',
}

/** The package manager a graph was read from. Bun's text lockfile (bun.lock) counts as `bun`. */
export enum PackageManager {
  Npm = 'npm',
  Pnpm = 'pnpm',
  Yarn = 'yarn',
  Bun = 'bun',
  Uv = 'uv',
  Poetry = 'poetry',
  /** Requirements files and pylock.toml. */
  Pip = 'pip',
}

export enum RuntimeName {
  Node = 'node',
  Python = 'python',
}

/** How a parent depends on a child. Dev/optional/peer classification lives here, not on the package. */
export enum RelationshipType {
  Dependency = 'dependency',
  DevDependency = 'devDependency',
  BundledDependency = 'bundledDependency',
  OptionalDependency = 'optionalDependency',
  PeerDependency = 'peerDependency',
}

/** Why a scan, or one language of a project, failed. */
export enum ScanErrorCode {
  NoLockFile = 'no_lock_file',
  /** A lockfile was found but could not be read as one. */
  LockFileUnreadable = 'lock_file_unreadable',
  RepositoryNotDetected = 'repository_not_detected',
  BranchNotDetected = 'branch_not_detected',
  /** The scan results did not match the upload schema. */
  InvalidResults = 'invalid_results',
  Unexpected = 'unexpected',
}

/** Package managers the CLI recognises but can't read. */
export enum UnsupportedPackageManager {
  /** bun's binary bun.lockb. The text bun.lock is supported. */
  BunBinary = 'bun_binary',
  Deno = 'deno',
  Pdm = 'pdm',
  Pipenv = 'pipenv',
  /** A Python project that has no lockfile or requirements file. */
  PythonUnknown = 'python_unknown',
  Go = 'go',
  Cargo = 'cargo',
  Maven = 'maven',
  Gradle = 'gradle',
  Bundler = 'bundler',
  Composer = 'composer',
  Nuget = 'nuget',
}

export enum CiProviderCode {
  GitHubActions = 'github_actions',
  GitLabCi = 'gitlab_ci',
  BitbucketPipelines = 'bitbucket_pipelines',
  AzurePipelines = 'azure_pipelines',
  CircleCi = 'circleci',
  Jenkins = 'jenkins',
  Buildkite = 'buildkite',
  TravisCi = 'travis_ci',
  AwsCodeBuild = 'aws_codebuild',
  Other = 'other',
}
