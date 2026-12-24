export enum Ecosystem {
  NPM = 'npm',
}

/** The package manager whose lockfile was scanned. Bun's text lockfile (bun.lock) counts as `bun`. */
export enum PackageManager {
  Npm = 'npm',
  Pnpm = 'pnpm',
  Yarn = 'yarn',
  Bun = 'bun',
}

/** What a graph node is. Says nothing about how it is depended on — see {@link RelationshipType}. */
export enum ComponentType {
  Package = 'package',
  Runtime = 'runtime',
  Toolchain = 'toolchain',
  Engine = 'engine',
}

/** How a parent depends on a child. Dev/optional/peer classification lives here, not on the node. */
export enum RelationshipType {
  Dependency = 'dependency',
  DevDependency = 'devDependency',
  BundledDependency = 'bundledDependency',
  OptionalDependency = 'optionalDependency',
  PeerDependency = 'peerDependency',
  Runtime = 'runtime',
}

/** Why a scan failed before it could be uploaded. */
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
  Poetry = 'poetry',
  Uv = 'uv',
  Pdm = 'pdm',
  Pipenv = 'pipenv',
  Pip = 'pip',
  /** A Python project that doesn't say which package manager it uses. */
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
