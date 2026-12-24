import { detectCiProvider, isCi } from '../src/libs/ciProviders';

type Case = [string, NodeJS.ProcessEnv, { repository: string | null; branch: string | null; tag: string | null }];

const cases: Case[] = [
  [
    'GitHub Actions push',
    {
      GITHUB_ACTIONS: 'true',
      GITHUB_REPOSITORY: 'acme/api',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: 'main',
      GITHUB_HEAD_REF: '',
    },
    { repository: 'acme/api', branch: 'main', tag: null },
  ],
  [
    'GitHub Actions pull request',
    {
      GITHUB_ACTIONS: 'true',
      GITHUB_REPOSITORY: 'acme/api',
      GITHUB_REF_TYPE: 'branch',
      GITHUB_REF_NAME: '12/merge',
      GITHUB_HEAD_REF: 'feature/x',
    },
    { repository: 'acme/api', branch: 'feature/x', tag: null },
  ],
  [
    'GitHub Actions tag',
    { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'acme/api', GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.0.0' },
    { repository: 'acme/api', branch: null, tag: 'v1.0.0' },
  ],
  [
    'GitLab CI branch',
    { GITLAB_CI: 'true', CI_PROJECT_PATH: 'group/subgroup/api', CI_COMMIT_BRANCH: 'main' },
    { repository: 'group/subgroup/api', branch: 'main', tag: null },
  ],
  [
    'GitLab CI merge request',
    { GITLAB_CI: 'true', CI_PROJECT_PATH: 'group/api', CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: 'feature/x' },
    { repository: 'group/api', branch: 'feature/x', tag: null },
  ],
  [
    'GitLab CI tag',
    { GITLAB_CI: 'true', CI_PROJECT_PATH: 'group/api', CI_COMMIT_TAG: 'v1.0.0' },
    { repository: 'group/api', branch: null, tag: 'v1.0.0' },
  ],
  [
    'Bitbucket Pipelines',
    { BITBUCKET_BUILD_NUMBER: '7', BITBUCKET_REPO_FULL_NAME: 'workspace/api', BITBUCKET_BRANCH: 'main' },
    { repository: 'workspace/api', branch: 'main', tag: null },
  ],
  [
    'Bitbucket Pipelines tag',
    { BITBUCKET_BUILD_NUMBER: '7', BITBUCKET_REPO_FULL_NAME: 'workspace/api', BITBUCKET_TAG: 'v1.0.0' },
    { repository: 'workspace/api', branch: null, tag: 'v1.0.0' },
  ],
  [
    'Azure Pipelines with Azure Repos',
    {
      TF_BUILD: 'True',
      BUILD_REPOSITORY_URI: 'https://org@dev.azure.com/org/project/_git/api',
      BUILD_SOURCEBRANCH: 'refs/heads/feature/x',
    },
    { repository: 'org/project/api', branch: 'feature/x', tag: null },
  ],
  [
    'Azure Pipelines pull request from Azure Repos',
    {
      TF_BUILD: 'True',
      BUILD_REPOSITORY_URI: 'https://dev.azure.com/org/project/_git/api',
      BUILD_SOURCEBRANCH: 'refs/pull/4/merge',
      SYSTEM_PULLREQUEST_SOURCEBRANCH: 'refs/heads/feature/x',
    },
    { repository: 'org/project/api', branch: 'feature/x', tag: null },
  ],
  [
    'Azure Pipelines pull request from GitHub',
    {
      TF_BUILD: 'True',
      BUILD_REPOSITORY_URI: 'https://github.com/acme/api',
      BUILD_SOURCEBRANCH: 'refs/pull/4/merge',
      SYSTEM_PULLREQUEST_SOURCEBRANCH: 'feature/x',
    },
    { repository: 'acme/api', branch: 'feature/x', tag: null },
  ],
  [
    'Azure Pipelines tag',
    { TF_BUILD: 'True', BUILD_REPOSITORY_URI: 'https://github.com/acme/api', BUILD_SOURCEBRANCH: 'refs/tags/v1.0.0' },
    { repository: 'acme/api', branch: null, tag: 'v1.0.0' },
  ],
  [
    'CircleCI',
    { CIRCLECI: 'true', CIRCLE_PROJECT_USERNAME: 'acme', CIRCLE_PROJECT_REPONAME: 'api', CIRCLE_BRANCH: 'main' },
    { repository: 'acme/api', branch: 'main', tag: null },
  ],
  [
    'CircleCI tag, repository from URL',
    { CIRCLECI: 'true', CIRCLE_REPOSITORY_URL: 'git@github.com:acme/api.git', CIRCLE_TAG: 'v1.0.0' },
    { repository: 'acme/api', branch: null, tag: 'v1.0.0' },
  ],
  [
    'Jenkins multibranch pull request',
    {
      JENKINS_URL: 'https://ci.example.com/',
      GIT_URL: 'https://github.com/acme/api.git',
      BRANCH_NAME: 'PR-12',
      CHANGE_BRANCH: 'feature/x',
    },
    { repository: 'acme/api', branch: 'feature/x', tag: null },
  ],
  [
    'Jenkins multibranch',
    { JENKINS_URL: 'https://ci.example.com/', GIT_URL: 'https://github.com/acme/api.git', BRANCH_NAME: 'main' },
    { repository: 'acme/api', branch: 'main', tag: null },
  ],
  [
    'Jenkins Git plugin',
    { JENKINS_URL: 'https://ci.example.com/', GIT_URL: 'git@github.com:acme/api.git', GIT_BRANCH: 'origin/feature/x' },
    { repository: 'acme/api', branch: 'feature/x', tag: null },
  ],
  [
    'Jenkins tag',
    {
      JENKINS_URL: 'https://ci.example.com/',
      GIT_URL: 'https://github.com/acme/api.git',
      BRANCH_NAME: 'v1.0.0',
      TAG_NAME: 'v1.0.0',
    },
    { repository: 'acme/api', branch: 'v1.0.0', tag: 'v1.0.0' },
  ],
  [
    'Buildkite',
    { BUILDKITE: 'true', BUILDKITE_REPO: 'git@github.com:acme/api.git', BUILDKITE_BRANCH: 'main', BUILDKITE_TAG: '' },
    { repository: 'acme/api', branch: 'main', tag: null },
  ],
  [
    'Travis CI pull request',
    { TRAVIS: 'true', TRAVIS_REPO_SLUG: 'acme/api', TRAVIS_BRANCH: 'main', TRAVIS_PULL_REQUEST_BRANCH: 'feature/x' },
    { repository: 'acme/api', branch: 'feature/x', tag: null },
  ],
  [
    'Travis CI tag',
    { TRAVIS: 'true', TRAVIS_REPO_SLUG: 'acme/api', TRAVIS_BRANCH: 'v1.0.0', TRAVIS_TAG: 'v1.0.0' },
    { repository: 'acme/api', branch: 'v1.0.0', tag: 'v1.0.0' },
  ],
  [
    'AWS CodeBuild',
    {
      CODEBUILD_BUILD_ID: 'api:1',
      CODEBUILD_SOURCE_REPO_URL: 'https://github.com/acme/api.git',
      CODEBUILD_WEBHOOK_HEAD_REF: 'refs/heads/main',
    },
    { repository: 'acme/api', branch: 'main', tag: null },
  ],
  [
    'AWS CodeBuild tag',
    {
      CODEBUILD_BUILD_ID: 'api:1',
      CODEBUILD_SOURCE_REPO_URL: 'https://github.com/acme/api.git',
      CODEBUILD_WEBHOOK_HEAD_REF: 'refs/tags/v1.0.0',
    },
    { repository: 'acme/api', branch: null, tag: 'v1.0.0' },
  ],
];

describe('CI providers', () => {
  it.each(cases)('%s', (_name, env, expected) => {
    const provider = detectCiProvider(env);
    expect(provider).not.toBeNull();
    expect({ repository: provider!.repository(env), branch: provider!.branch(env), tag: provider!.tag(env) }).toEqual(
      expected,
    );
  });

  it.each([
    [{}, false],
    [{ CI: '' }, false],
    [{ CI: 'false' }, false],
    [{ CI: 'true' }, true],
    [{ CI: 'woodpecker' }, true],
    [{ TF_BUILD: 'True' }, true],
  ])('reports whether %j is a CI run', (env, expected) => {
    expect(isCi(env)).toBe(expected);
  });

  it('detects nothing outside CI', () => {
    expect(detectCiProvider({ PATH: '/usr/bin', CI: 'true' })).toBeNull();
  });

  it('ignores variables from other providers', () => {
    const env = { GITLAB_CI: 'true', CI_PROJECT_PATH: 'group/api', GITHUB_REPOSITORY: 'acme/other' };
    expect(detectCiProvider(env)!.repository(env)).toBe('group/api');
  });
});
