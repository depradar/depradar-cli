import { execFileSync } from 'child_process';
import { Print, LogLevel } from '@/utils/print';
import { errorMessage } from '@/utils/errorMessage';

const AZURE_HOST = /(^|\.)(dev\.azure\.com|visualstudio\.com)$/i;
const AZURE_SSH_HOST = /^(ssh\.dev\.azure\.com|vs-ssh\.visualstudio\.com)$/i;
const CODECOMMIT_HOST = /^git-codecommit\..*\.amazonaws\.com$/i;

function lastSegment(path: string): string | null {
  return path.split(/[/\\]/).filter(Boolean).pop() ?? null;
}

/** Splits a remote URL into host and path. Returns null for local paths, which have no host. */
function splitRemoteUrl(remoteUrl: string): { host: string; path: string } | null {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(remoteUrl)) {
    try {
      const url = new URL(remoteUrl);
      return url.protocol === 'file:' ? null : { host: url.hostname, path: decodeURIComponent(url.pathname) };
    } catch {
      return null;
    }
  }

  // scp-style `[user@]host:path`, but not a Windows drive such as `C:\repos\api`.
  const scp = remoteUrl.match(/^(?:[^@/]+@)?([^:/\\]{2,}):(.*)$/);
  return scp ? { host: scp[1], path: scp[2] } : null;
}

/**
 * The repository's path on its host, such as `acme/api` or `group/subgroup/project`, from a remote URL.
 * Handles https, ssh and scp-style URLs, with or without `.git`, and Azure DevOps and CodeCommit URLs.
 * A local path or `file://` URL has no owner, so only its last segment is returned.
 */
export function parseRepositoryPath(remoteUrl: string): string | null {
  const trimmed = remoteUrl
    .trim()
    .replace(/[/\\]+$/, '')
    .replace(/\.git$/i, '');
  if (!trimmed) {
    return null;
  }

  const remote = splitRemoteUrl(trimmed);
  if (!remote) {
    return lastSegment(trimmed);
  }

  let segments = remote.path.split('/').filter(Boolean);

  if (CODECOMMIT_HOST.test(remote.host)) {
    // https://git-codecommit.<region>.amazonaws.com/v1/repos/<name>
    segments = segments.slice(-1);
  } else if (AZURE_HOST.test(remote.host)) {
    // https://dev.azure.com/org/project/_git/repo, git@ssh.dev.azure.com:v3/org/project/repo,
    // https://org.visualstudio.com/[DefaultCollection/]project/_git/repo
    segments = segments.filter((segment) => segment !== '_git' && segment !== 'DefaultCollection');
    if (AZURE_SSH_HOST.test(remote.host) && segments[0] === 'v3') {
      segments = segments.slice(1);
    } else if (/\.visualstudio\.com$/i.test(remote.host)) {
      segments = [remote.host.split('.')[0], ...segments];
    }
  }

  return segments.join('/') || null;
}

/** The URL without any username or password, for messages. CI checkouts often embed a token. */
export function redactUrl(remoteUrl: string): string {
  return remoteUrl.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/@]*@/i, '$1');
}

function git(args: string[], cwd: string): string | null {
  try {
    const output = execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    return output || null;
  } catch (error) {
    Print.log(`git ${args.join(' ')} failed: ${errorMessage(error)}`, LogLevel.verbose);
    return null;
  }
}

export type RemoteResult = { url: string } | { url: null; reason: string };

class GitHelper {
  /** Whether `cwd` is inside a Git working tree. False if Git isn't installed. */
  static isRepository(cwd: string = process.cwd()): boolean {
    return git(['rev-parse', '--is-inside-work-tree'], cwd) === 'true';
  }

  /**
   * The URL of the `origin` remote, or of the only remote if there is no `origin`.
   * Read from config rather than `git remote get-url`, so `url.<base>.insteadOf` rewrites (often used to route
   * through a proxy or mirror) don't change the result.
   */
  static getRemoteUrl(cwd: string = process.cwd()): RemoteResult {
    const origin = git(['config', '--get', 'remote.origin.url'], cwd);
    if (origin) {
      return { url: origin };
    }

    const remotes = git(['remote'], cwd)?.split('\n') ?? [];
    if (remotes.length === 0) {
      return { url: null, reason: 'the Git repository has no remotes' };
    }
    if (remotes.length > 1) {
      return {
        url: null,
        reason: `the Git repository has several remotes and none is named origin (${remotes.join(', ')})`,
      };
    }

    const url = git(['config', '--get', `remote.${remotes[0]}.url`], cwd);
    return url ? { url } : { url: null, reason: `the ${remotes[0]} remote has no URL` };
  }

  /**
   * The checked-out branch, or null when HEAD is detached.
   * Unlike `rev-parse --abbrev-ref HEAD`, this works on a branch with no commits and never returns "HEAD".
   */
  static getBranchName(cwd: string = process.cwd()): string | null {
    return git(['symbolic-ref', '--short', '-q', 'HEAD'], cwd);
  }
}

export default GitHelper;
