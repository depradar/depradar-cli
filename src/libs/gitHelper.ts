import { execFileSync } from 'child_process';
import { Print, LogLevel } from '@/utils/print';

export interface GitHelperOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Takes the last path segment of a remote URL, minus any `.git` suffix. Handles https, ssh
 * (`git@host:owner/repo.git`), `ssh://` and `file://` URLs, local paths, and proxied URLs.
 */
export function parseRepositoryName(remoteUrl: string): string | null {
  const trimmed = remoteUrl
    .trim()
    .replace(/[/\\]+$/, '')
    .replace(/\.git$/i, '');
  const name = trimmed.split(/[/\\:]/).pop();
  return name || null;
}

function lastSegment(value: string | undefined): string | null {
  return value ? parseRepositoryName(value) : null;
}

function stripHeadsRef(ref: string | undefined): string | null {
  return ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null;
}

/** Repository name from CI variables, for checkouts with no usable remote. */
function repositoryFromCi(env: NodeJS.ProcessEnv): string | null {
  return (
    lastSegment(env.GITHUB_REPOSITORY) ??
    lastSegment(env.CI_PROJECT_PATH) ??
    lastSegment(env.BITBUCKET_REPO_SLUG) ??
    lastSegment(env.BUILD_REPOSITORY_NAME)
  );
}

/**
 * Branch name from CI variables. CI checkouts are usually a detached HEAD, so git can't tell us.
 * Tag builds are ignored: GITHUB_REF_NAME and BUILD_SOURCEBRANCH are only used when they name a branch.
 */
function branchFromCi(env: NodeJS.ProcessEnv): string | null {
  return (
    env.GITHUB_HEAD_REF ||
    (env.GITHUB_REF_TYPE === 'branch' ? env.GITHUB_REF_NAME : undefined) ||
    env.CI_MERGE_REQUEST_SOURCE_BRANCH_NAME ||
    env.CI_COMMIT_BRANCH ||
    env.BITBUCKET_BRANCH ||
    stripHeadsRef(env.SYSTEM_PULLREQUEST_SOURCEBRANCH) ||
    stripHeadsRef(env.BUILD_SOURCEBRANCH) ||
    null
  );
}

function git(args: string[], cwd: string): string | null {
  try {
    const output = execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return output || null;
  } catch (error) {
    Print.log(`git ${args.join(' ')} failed: ${error instanceof Error ? error.message : error}`, LogLevel.verbose);
    return null;
  }
}

class GitHelper {
  /**
   * The repository name, from the `origin` remote (or the only remote, if there is no `origin`),
   * falling back to CI variables.
   */
  static getRepositoryName({ cwd = process.cwd(), env = process.env }: GitHelperOptions = {}): string | null {
    let remoteUrl = git(['config', '--get', 'remote.origin.url'], cwd);
    if (!remoteUrl) {
      const remotes = git(['remote'], cwd)?.split('\n') ?? [];
      if (remotes.length === 1) {
        remoteUrl = git(['config', '--get', `remote.${remotes[0]}.url`], cwd);
      }
    }

    return (remoteUrl && parseRepositoryName(remoteUrl)) || repositoryFromCi(env);
  }

  /** The checked-out branch, falling back to CI variables when HEAD is detached or there is no repository. */
  static getBranchName({ cwd = process.cwd(), env = process.env }: GitHelperOptions = {}): string | null {
    // Unlike `rev-parse --abbrev-ref`, this works on a branch with no commits and fails, rather than printing "HEAD", when detached.
    return git(['symbolic-ref', '--short', '-q', 'HEAD'], cwd) ?? branchFromCi(env);
  }
}

export default GitHelper;
