import GitHelper, { parseRepositoryPath, redactUrl } from '@/libs/gitHelper';
import { detectCiProvider } from '@/libs/ciProviders';

export interface DetectionOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

/** A detected value, or why it couldn't be detected. */
export type Detection = { value: string; source: string } | { value: null; reason: string };

/**
 * Whether two repository paths name the same repository. A remote URL can carry extra leading segments that CI
 * variables don't, such as a self-hosted GitLab under `/gitlab` or a proxy prefix, so a suffix match counts.
 */
function isSameRepository(fromRemote: string, fromCi: string): boolean {
  const remote = fromRemote.toLowerCase();
  const ci = fromCi.toLowerCase();
  return remote === ci || remote.endsWith(`/${ci}`);
}

function remotePath(cwd: string): { path: string } | { path: null; reason: string } {
  if (!GitHelper.isRepository(cwd)) {
    return { path: null, reason: 'this is not a Git repository' };
  }
  const remote = GitHelper.getRemoteUrl(cwd);
  if (remote.url === null) {
    return { path: null, reason: remote.reason };
  }
  const path = parseRepositoryPath(remote.url);
  return path ? { path } : { path: null, reason: `the remote URL ${redactUrl(remote.url)} has no repository path` };
}

/**
 * The repository's path on its host, such as `acme/api`, from DEPRADAR_REPOSITORY, the Git remote, or CI variables.
 * The remote describes the code actually checked out, so it wins over CI variables, which describe the repository
 * the pipeline was started for. When both name the same repository the CI value is used, as it has no URL prefix.
 */
export function detectRepository({ cwd = process.cwd(), env = process.env }: DetectionOptions = {}): Detection {
  const override = env.DEPRADAR_REPOSITORY?.trim();
  if (override) {
    return { value: override, source: 'DEPRADAR_REPOSITORY' };
  }

  const remote = remotePath(cwd);
  const ci = detectCiProvider(env);
  const fromCi = ci?.repository(env) ?? null;

  if (remote.path !== null) {
    return fromCi && isSameRepository(remote.path, fromCi)
      ? { value: fromCi, source: ci!.name }
      : { value: remote.path, source: 'the Git remote' };
  }
  if (fromCi) {
    return { value: fromCi, source: ci!.name };
  }

  const ciReason = ci ? `${ci.name} did not provide one` : 'no supported CI provider was detected';
  return { value: null, reason: `${remote.reason}, and ${ciReason}` };
}

/**
 * The branch name, from DEPRADAR_BRANCH, the checked-out branch, or CI variables when HEAD is detached.
 * CI variables are only used when they describe the repository that is checked out, and tag builds have no branch.
 */
export function detectBranch({ cwd = process.cwd(), env = process.env }: DetectionOptions = {}): Detection {
  const override = env.DEPRADAR_BRANCH?.trim();
  if (override) {
    return { value: override, source: 'DEPRADAR_BRANCH' };
  }

  const isRepository = GitHelper.isRepository(cwd);
  const checkedOut = isRepository ? GitHelper.getBranchName(cwd) : null;
  if (checkedOut) {
    return { value: checkedOut, source: 'Git' };
  }

  const gitReason = isRepository ? 'HEAD is detached' : 'this is not a Git repository';
  const ci = detectCiProvider(env);
  if (!ci) {
    return { value: null, reason: `${gitReason}, and no supported CI provider was detected` };
  }

  const tag = ci.tag(env);
  if (tag) {
    return { value: null, reason: `this is a ${ci.name} build of the tag ${tag}, which has no branch` };
  }

  const fromCi = ci.repository(env);
  const remote = isRepository ? remotePath(cwd) : null;
  if (fromCi && remote?.path && !isSameRepository(remote.path, fromCi)) {
    return {
      value: null,
      reason: `${gitReason}, and the ${ci.name} variables describe ${fromCi} but the checkout is ${remote.path}`,
    };
  }

  const branch = ci.branch(env);
  return branch
    ? { value: branch, source: ci.name }
    : { value: null, reason: `${gitReason}, and ${ci.name} did not provide a branch name` };
}
