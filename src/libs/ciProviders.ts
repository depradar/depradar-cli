import { CiProviderCode } from '@depradar/schema';
import { parseRepositoryPath } from '@/libs/gitHelper';

type Env = NodeJS.ProcessEnv;

export interface CiProvider {
  name: string;
  code: CiProviderCode;
  detect(env: Env): boolean;
  /** Path of the repository the pipeline runs for, such as `acme/api`. */
  repository(env: Env): string | null;
  /** Branch being built. For pull and merge requests, the source branch. */
  branch(env: Env): string | null;
  /** For pull and merge requests, the branch they will be merged into. */
  targetBranch?(env: Env): string | null;
  /** The tag being built, if this is a tag build. Tag builds have no branch. */
  tag(env: Env): string | null;
}

/** A variable's value, or null when it is unset or blank. CI systems often set unused variables to "". */
function get(env: Env, name: string): string | null {
  return env[name]?.trim() || null;
}

function path(env: Env, name: string): string | null {
  const value = get(env, name);
  return value ? parseRepositoryPath(value) : null;
}

/** `refs/heads/main` to `main`. Other refs (tags, pull request merge refs) give null; plain names pass through. */
function branchFromRef(ref: string | null): string | null {
  if (!ref) return null;
  if (ref.startsWith('refs/heads/')) return ref.slice('refs/heads/'.length) || null;
  return ref.startsWith('refs/') ? null : ref;
}

function tagFromRef(ref: string | null): string | null {
  return ref?.startsWith('refs/tags/') ? ref.slice('refs/tags/'.length) || null : null;
}

export function isGitHubActions(env: Env): boolean {
  return env.GITHUB_ACTIONS === 'true';
}

export const CI_PROVIDERS: CiProvider[] = [
  {
    name: 'GitHub Actions',
    code: CiProviderCode.GitHubActions,
    detect: isGitHubActions,
    repository: (env) => get(env, 'GITHUB_REPOSITORY'),
    // On pull requests GITHUB_REF_NAME is `<number>/merge`; GITHUB_HEAD_REF is the source branch.
    branch: (env) =>
      get(env, 'GITHUB_HEAD_REF') ?? (env.GITHUB_REF_TYPE === 'branch' ? get(env, 'GITHUB_REF_NAME') : null),
    targetBranch: (env) => get(env, 'GITHUB_BASE_REF'),
    tag: (env) => (env.GITHUB_REF_TYPE === 'tag' ? get(env, 'GITHUB_REF_NAME') : null),
  },
  {
    name: 'GitLab CI',
    code: CiProviderCode.GitLabCi,
    detect: (env) => env.GITLAB_CI === 'true',
    repository: (env) => get(env, 'CI_PROJECT_PATH'),
    // CI_COMMIT_BRANCH is unset in merge request pipelines.
    branch: (env) => get(env, 'CI_MERGE_REQUEST_SOURCE_BRANCH_NAME') ?? get(env, 'CI_COMMIT_BRANCH'),
    targetBranch: (env) => get(env, 'CI_MERGE_REQUEST_TARGET_BRANCH_NAME'),
    tag: (env) => get(env, 'CI_COMMIT_TAG'),
  },
  {
    name: 'Bitbucket Pipelines',
    code: CiProviderCode.BitbucketPipelines,
    detect: (env) => Boolean(get(env, 'BITBUCKET_BUILD_NUMBER')),
    repository: (env) => get(env, 'BITBUCKET_REPO_FULL_NAME'),
    branch: (env) => get(env, 'BITBUCKET_BRANCH'),
    targetBranch: (env) => get(env, 'BITBUCKET_PR_DESTINATION_BRANCH'),
    tag: (env) => get(env, 'BITBUCKET_TAG'),
  },
  {
    name: 'Azure Pipelines',
    code: CiProviderCode.AzurePipelines,
    detect: (env) => env.TF_BUILD?.toLowerCase() === 'true',
    // BUILD_REPOSITORY_NAME is only `repo` for Azure Repos, so use the URI, which has the organization and project.
    repository: (env) => path(env, 'BUILD_REPOSITORY_URI'),
    // SYSTEM_PULLREQUEST_SOURCEBRANCH is `refs/heads/x` for Azure Repos but just `x` for GitHub.
    branch: (env) =>
      branchFromRef(get(env, 'SYSTEM_PULLREQUEST_SOURCEBRANCH')) ?? branchFromRef(get(env, 'BUILD_SOURCEBRANCH')),
    targetBranch: (env) => branchFromRef(get(env, 'SYSTEM_PULLREQUEST_TARGETBRANCH')),
    tag: (env) => tagFromRef(get(env, 'BUILD_SOURCEBRANCH')),
  },
  {
    name: 'CircleCI',
    code: CiProviderCode.CircleCi,
    detect: (env) => env.CIRCLECI === 'true',
    repository: (env) => {
      const owner = get(env, 'CIRCLE_PROJECT_USERNAME');
      const name = get(env, 'CIRCLE_PROJECT_REPONAME');
      return owner && name ? `${owner}/${name}` : path(env, 'CIRCLE_REPOSITORY_URL');
    },
    branch: (env) => get(env, 'CIRCLE_BRANCH'),
    tag: (env) => get(env, 'CIRCLE_TAG'),
  },
  {
    name: 'Jenkins',
    code: CiProviderCode.Jenkins,
    detect: (env) => Boolean(get(env, 'JENKINS_URL')),
    repository: (env) => path(env, 'GIT_URL'),
    // Multibranch pipelines set BRANCH_NAME (`PR-12` for pull requests, where CHANGE_BRANCH is the source branch).
    // The Git plugin sets GIT_BRANCH as `origin/main`.
    branch: (env) =>
      get(env, 'CHANGE_BRANCH') ??
      get(env, 'BRANCH_NAME') ??
      get(env, 'GIT_LOCAL_BRANCH') ??
      get(env, 'GIT_BRANCH')?.replace(/^(refs\/remotes\/)?origin\//, '') ??
      null,
    targetBranch: (env) => get(env, 'CHANGE_TARGET'),
    tag: (env) => get(env, 'TAG_NAME'),
  },
  {
    name: 'Buildkite',
    code: CiProviderCode.Buildkite,
    detect: (env) => env.BUILDKITE === 'true',
    repository: (env) => path(env, 'BUILDKITE_REPO'),
    branch: (env) => get(env, 'BUILDKITE_BRANCH'),
    targetBranch: (env) => get(env, 'BUILDKITE_PULL_REQUEST_BASE_BRANCH'),
    tag: (env) => get(env, 'BUILDKITE_TAG'),
  },
  {
    name: 'Travis CI',
    code: CiProviderCode.TravisCi,
    detect: (env) => env.TRAVIS === 'true',
    repository: (env) => get(env, 'TRAVIS_REPO_SLUG'),
    branch: (env) => get(env, 'TRAVIS_PULL_REQUEST_BRANCH') ?? get(env, 'TRAVIS_BRANCH'),
    // On pull requests TRAVIS_BRANCH is the target.
    targetBranch: (env) => (get(env, 'TRAVIS_PULL_REQUEST_BRANCH') ? get(env, 'TRAVIS_BRANCH') : null),
    tag: (env) => get(env, 'TRAVIS_TAG'),
  },
  {
    name: 'AWS CodeBuild',
    code: CiProviderCode.AwsCodeBuild,
    detect: (env) => Boolean(get(env, 'CODEBUILD_BUILD_ID')),
    repository: (env) => path(env, 'CODEBUILD_SOURCE_REPO_URL'),
    branch: (env) => branchFromRef(get(env, 'CODEBUILD_WEBHOOK_HEAD_REF')),
    targetBranch: (env) => branchFromRef(get(env, 'CODEBUILD_WEBHOOK_BASE_REF')),
    tag: (env) => tagFromRef(get(env, 'CODEBUILD_WEBHOOK_HEAD_REF')),
  },
];

export function detectCiProvider(env: Env): CiProvider | null {
  return CI_PROVIDERS.find((provider) => provider.detect(env)) ?? null;
}

/** Whether this is a CI run, including on systems not listed above, most of which set `CI`. */
export function isCi(env: Env): boolean {
  const ci = env.CI?.trim().toLowerCase();
  return (Boolean(ci) && ci !== 'false' && ci !== '0') || detectCiProvider(env) !== null;
}
