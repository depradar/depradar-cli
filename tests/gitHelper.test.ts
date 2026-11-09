import fs from 'fs';
import path from 'path';
import GitHelper, { parseRepositoryPath, redactUrl } from '../src/libs/gitHelper';
import { commit, git, makeRepo, remove, tempDir } from './gitRepo';

describe('parseRepositoryPath', () => {
  it.each([
    ['https://github.com/acme/api.git', 'acme/api'],
    ['https://github.com/acme/api', 'acme/api'],
    ['https://github.com/acme/api/', 'acme/api'],
    ['  https://github.com/acme/api.git\n', 'acme/api'],
    ['https://x-access-token:secret@github.com/acme/api.git', 'acme/api'],
    ['git@github.com:acme/api.git', 'acme/api'],
    ['github.com:acme/api', 'acme/api'],
    ['ssh://git@github.com/acme/api.git', 'acme/api'],
    ['ssh://git@bitbucket.example.com:7999/proj/api.git', 'proj/api'],
    ['https://gitlab.com/group/subgroup/api.git', 'group/subgroup/api'],
    ['https://gitlab-ci-token:secret@gitlab.example.com/group/api.git', 'group/api'],
    ['https://bitbucket.org/workspace/api.git', 'workspace/api'],
    ['https://dev.azure.com/org/project/_git/api', 'org/project/api'],
    ['https://org@dev.azure.com/org/project/_git/api', 'org/project/api'],
    ['git@ssh.dev.azure.com:v3/org/project/api', 'org/project/api'],
    ['https://org.visualstudio.com/project/_git/api', 'org/project/api'],
    ['https://org.visualstudio.com/DefaultCollection/project/_git/api', 'org/project/api'],
    ['org@vs-ssh.visualstudio.com:v3/org/project/api', 'org/project/api'],
    ['https://git-codecommit.eu-west-1.amazonaws.com/v1/repos/api', 'api'],
    ['https://example.com/my%20group/api.git', 'my group/api'],
    ['file:///srv/git/api.git', 'api'],
    ['/srv/git/api.git', 'api'],
    ['../api', 'api'],
    ['C:\\repos\\api', 'api'],
    ['C:/repos/api.git', 'api'],
  ])('%s', (url, expected) => {
    expect(parseRepositoryPath(url)).toBe(expected);
  });

  it.each([[''], ['   '], ['https://github.com/'], ['.git']])('returns null for %j', (url) => {
    expect(parseRepositoryPath(url)).toBeNull();
  });
});

describe('redactUrl', () => {
  it.each([
    ['https://x-access-token:secret@github.com/acme/api.git', 'https://github.com/acme/api.git'],
    ['https://token@github.com/', 'https://github.com/'],
    ['https://github.com/acme/api.git', 'https://github.com/acme/api.git'],
    ['git@github.com:acme/api.git', 'git@github.com:acme/api.git'],
  ])('%s', (url, expected) => {
    expect(redactUrl(url)).toBe(expected);
  });
});

describe('GitHelper', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeRepo();
  });

  afterEach(() => {
    remove(repo);
  });

  describe('isRepository', () => {
    it('is true in a repository and its subdirectories', () => {
      const sub = path.join(repo, 'packages', 'app');
      fs.mkdirSync(sub, { recursive: true });
      expect(GitHelper.isRepository(repo)).toBe(true);
      expect(GitHelper.isRepository(sub)).toBe(true);
    });

    it('is false outside a repository', () => {
      const dir = tempDir();
      try {
        expect(GitHelper.isRepository(dir)).toBe(false);
      } finally {
        remove(dir);
      }
    });
  });

  describe('getRemoteUrl', () => {
    it('reads origin', () => {
      git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/api');
      expect(GitHelper.getRemoteUrl(repo)).toEqual({ url: 'https://github.com/acme/api' });
    });

    it('reads origin from a subdirectory', () => {
      git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/api');
      const sub = path.join(repo, 'packages', 'app');
      fs.mkdirSync(sub, { recursive: true });
      expect(GitHelper.getRemoteUrl(sub)).toEqual({ url: 'https://github.com/acme/api' });
    });

    it('ignores insteadOf rewrites', () => {
      git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/api');
      git(repo, 'config', 'url.http://127.0.0.1:8080/git/.insteadOf', 'https://github.com/');
      expect(git(repo, 'remote', 'get-url', 'origin')).toBe('http://127.0.0.1:8080/git/acme/api');
      expect(GitHelper.getRemoteUrl(repo)).toEqual({ url: 'https://github.com/acme/api' });
    });

    it('uses the only remote when there is no origin', () => {
      git(repo, 'remote', 'add', 'upstream', 'https://github.com/acme/api.git');
      expect(GitHelper.getRemoteUrl(repo)).toEqual({ url: 'https://github.com/acme/api.git' });
    });

    it('does not guess between several remotes', () => {
      git(repo, 'remote', 'add', 'upstream', 'https://github.com/acme/api.git');
      git(repo, 'remote', 'add', 'fork', 'https://github.com/someone/api.git');
      expect(GitHelper.getRemoteUrl(repo)).toEqual({ url: null, reason: expect.stringContaining('fork, upstream') });
    });

    it('explains when there are no remotes', () => {
      expect(GitHelper.getRemoteUrl(repo)).toEqual({ url: null, reason: 'the Git repository has no remotes' });
    });
  });

  describe('getBranchName', () => {
    it('reads the checked-out branch', () => {
      git(repo, 'checkout', '-q', '-b', 'feature/thing');
      expect(GitHelper.getBranchName(repo)).toBe('feature/thing');
    });

    it('reads a branch with no commits', () => {
      const empty = makeRepo({ commit: false });
      try {
        expect(GitHelper.getBranchName(empty)).toBe('main');
      } finally {
        remove(empty);
      }
    });

    it('returns null, not "HEAD", when HEAD is detached', () => {
      git(repo, 'checkout', '-q', '--detach');
      expect(GitHelper.getBranchName(repo)).toBeNull();
    });
  });

  it('works in a shallow clone', () => {
    commit(repo, 'two');
    const parent = tempDir();
    try {
      git(parent, 'clone', '-q', '--depth', '1', `file://${repo}`, 'api');
      const clone = path.join(parent, 'api');
      expect(git(clone, 'rev-parse', '--is-shallow-repository')).toBe('true');
      expect(GitHelper.getRemoteUrl(clone)).toEqual({ url: `file://${repo}` });
      expect(GitHelper.getBranchName(clone)).toBe('main');
    } finally {
      remove(parent);
    }
  });
});
