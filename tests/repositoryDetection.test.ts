import { detectBranch, detectRepository } from '../src/libs/repositoryDetection';
import { git, makeRepo, remove, tempDir } from './gitRepo';

const github = (overrides: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  GITHUB_ACTIONS: 'true',
  GITHUB_REPOSITORY: 'acme/api',
  GITHUB_REF_TYPE: 'branch',
  GITHUB_REF_NAME: 'main',
  ...overrides,
});

describe('repository detection', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeRepo();
  });

  afterEach(() => {
    remove(repo);
  });

  describe('detectRepository', () => {
    it('uses DEPRADAR_REPOSITORY over everything else', () => {
      git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/api');
      expect(detectRepository({ cwd: repo, env: github({ DEPRADAR_REPOSITORY: ' acme/override ' }) })).toEqual({
        value: 'acme/override',
        source: 'DEPRADAR_REPOSITORY',
      });
    });

    it('reads the remote', () => {
      git(repo, 'remote', 'add', 'origin', 'git@github.com:acme/api.git');
      expect(detectRepository({ cwd: repo, env: {} })).toEqual({ value: 'acme/api', source: 'the Git remote' });
    });

    it('prefers the CI value when it names the same repository, without a URL prefix', () => {
      git(repo, 'remote', 'add', 'origin', 'https://gitlab.example.com/gitlab/group/api.git');
      const env = { GITLAB_CI: 'true', CI_PROJECT_PATH: 'Group/API' };
      expect(detectRepository({ cwd: repo, env })).toEqual({ value: 'Group/API', source: 'GitLab CI' });
    });

    it('prefers the remote when CI describes a different repository', () => {
      git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/other');
      expect(detectRepository({ cwd: repo, env: github() })).toEqual({ value: 'acme/other', source: 'the Git remote' });
    });

    it('does not match a repository whose name only ends the same way', () => {
      git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/my-api');
      const env = { GITLAB_CI: 'true', CI_PROJECT_PATH: 'api' };
      expect(detectRepository({ cwd: repo, env })).toEqual({ value: 'acme/my-api', source: 'the Git remote' });
    });

    it('falls back to CI without a remote', () => {
      expect(detectRepository({ cwd: repo, env: github() })).toEqual({ value: 'acme/api', source: 'GitHub Actions' });
    });

    it('falls back to CI outside a Git repository', () => {
      const dir = tempDir();
      try {
        expect(detectRepository({ cwd: dir, env: github() })).toEqual({ value: 'acme/api', source: 'GitHub Actions' });
      } finally {
        remove(dir);
      }
    });

    it('does not include credentials from the remote URL in the reason', () => {
      git(repo, 'remote', 'add', 'origin', 'https://x-access-token:secret@github.com/');
      const result = detectRepository({ cwd: repo, env: {} });
      expect(result).toEqual({ value: null, reason: expect.stringContaining('https://github.com/') });
      expect(JSON.stringify(result)).not.toContain('secret');
    });

    it('explains a failure', () => {
      expect(detectRepository({ cwd: repo, env: {} })).toEqual({
        value: null,
        reason: 'the Git repository has no remotes, and no supported CI provider was detected',
      });
    });
  });

  describe('detectBranch', () => {
    it('uses DEPRADAR_BRANCH over everything else', () => {
      expect(detectBranch({ cwd: repo, env: github({ DEPRADAR_BRANCH: 'release' }) })).toEqual({
        value: 'release',
        source: 'DEPRADAR_BRANCH',
      });
    });

    it('prefers the checked-out branch over CI', () => {
      git(repo, 'checkout', '-q', '-b', 'feature/x');
      expect(detectBranch({ cwd: repo, env: github() })).toEqual({ value: 'feature/x', source: 'Git' });
    });

    describe('with a detached HEAD', () => {
      beforeEach(() => {
        git(repo, 'checkout', '-q', '--detach');
        git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/api.git');
      });

      it('uses the CI branch', () => {
        expect(detectBranch({ cwd: repo, env: github() })).toEqual({ value: 'main', source: 'GitHub Actions' });
      });

      it('uses the CI branch when the remote has a URL prefix', () => {
        git(repo, 'remote', 'set-url', 'origin', 'http://127.0.0.1:8080/git/acme/api');
        expect(detectBranch({ cwd: repo, env: github() })).toEqual({ value: 'main', source: 'GitHub Actions' });
      });

      it('fails outside CI', () => {
        expect(detectBranch({ cwd: repo, env: {} })).toEqual({
          value: null,
          reason: 'HEAD is detached, and no supported CI provider was detected',
        });
      });

      it('fails on a tag build', () => {
        const env = github({ GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v1.0.0' });
        expect(detectBranch({ cwd: repo, env })).toEqual({
          value: null,
          reason: 'this is a GitHub Actions build of the tag v1.0.0, which has no branch',
        });
      });

      it('fails when CI describes a different repository from the checkout', () => {
        git(repo, 'remote', 'set-url', 'origin', 'https://github.com/acme/other.git');
        expect(detectBranch({ cwd: repo, env: github() })).toEqual({
          value: null,
          reason: 'HEAD is detached, and the GitHub Actions variables describe acme/api but the checkout is acme/other',
        });
      });

      it('fails when CI gives no branch', () => {
        const env = { GITLAB_CI: 'true', CI_PROJECT_PATH: 'acme/api' };
        expect(detectBranch({ cwd: repo, env })).toEqual({
          value: null,
          reason: 'HEAD is detached, and GitLab CI did not provide a branch name',
        });
      });
    });

    it('uses CI outside a Git repository', () => {
      const dir = tempDir();
      try {
        expect(detectBranch({ cwd: dir, env: github() })).toEqual({ value: 'main', source: 'GitHub Actions' });
        expect(detectBranch({ cwd: dir, env: {} })).toEqual({
          value: null,
          reason: 'this is not a Git repository, and no supported CI provider was detected',
        });
      } finally {
        remove(dir);
      }
    });
  });
});
