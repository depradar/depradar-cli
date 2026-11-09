import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import GitHelper, { parseRepositoryName } from '../src/libs/gitHelper';

const noCi = {};

function run(cwd: string, ...args: string[]) {
  execFileSync('git', args, { cwd, stdio: 'ignore' });
}

/** A repository with one commit, on `main`. */
function makeRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-git-'));
  run(dir, 'init', '-q', '-b', 'main');
  run(dir, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'init');
  return dir;
}

describe('parseRepositoryName', () => {
  it.each([
    ['https://github.com/depradar/depradar-cli.git', 'depradar-cli'],
    ['https://github.com/depradar/depradar-cli', 'depradar-cli'],
    ['https://github.com/depradar/depradar-cli/', 'depradar-cli'],
    ['git@github.com:depradar/depradar-cli.git', 'depradar-cli'],
    ['git@github.com:depradar-cli', 'depradar-cli'],
    ['ssh://git@github.com:22/depradar/depradar-cli.git', 'depradar-cli'],
    ['https://gitlab.com/group/subgroup/depradar-cli.git', 'depradar-cli'],
    ['https://dev.azure.com/org/project/_git/depradar-cli', 'depradar-cli'],
    ['http://127.0.0.1:41234/git/depradar/depradar-cli', 'depradar-cli'],
    ['file:///srv/git/depradar-cli.git', 'depradar-cli'],
    ['C:\\repos\\depradar-cli', 'depradar-cli'],
    ['  https://github.com/depradar/depradar-cli.git\n', 'depradar-cli'],
  ])('%s', (url, expected) => {
    expect(parseRepositoryName(url)).toBe(expected);
  });

  it('returns null for an empty URL', () => {
    expect(parseRepositoryName('')).toBeNull();
  });
});

describe('GitHelper', () => {
  let repo: string;

  beforeEach(() => {
    repo = makeRepo();
  });

  afterEach(() => {
    fs.rmSync(repo, { recursive: true, force: true });
  });

  describe('getRepositoryName', () => {
    it('reads an origin URL with no .git suffix', () => {
      run(repo, 'remote', 'add', 'origin', 'https://github.com/depradar/depradar-cli');
      expect(GitHelper.getRepositoryName({ cwd: repo, env: noCi })).toBe('depradar-cli');
    });

    it('reads an ssh origin URL', () => {
      run(repo, 'remote', 'add', 'origin', 'git@github.com:depradar/depradar-cli.git');
      expect(GitHelper.getRepositoryName({ cwd: repo, env: noCi })).toBe('depradar-cli');
    });

    it('works from a subdirectory', () => {
      run(repo, 'remote', 'add', 'origin', 'https://github.com/depradar/depradar-cli.git');
      const sub = path.join(repo, 'packages', 'app');
      fs.mkdirSync(sub, { recursive: true });
      expect(GitHelper.getRepositoryName({ cwd: sub, env: noCi })).toBe('depradar-cli');
    });

    it('works in a shallow clone', () => {
      run(
        repo,
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        'commit',
        '-q',
        '--allow-empty',
        '-m',
        'two',
      );
      const clone = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-shallow-'));
      try {
        run(clone, 'clone', '-q', '--depth', '1', `file://${repo}`, 'depradar-cli');
        const checkout = path.join(clone, 'depradar-cli');
        execFileSync('git', ['remote', 'set-url', 'origin', 'https://github.com/depradar/depradar-cli'], {
          cwd: checkout,
        });
        expect(
          execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: checkout, encoding: 'utf-8' }).trim(),
        ).toBe('true');
        expect(GitHelper.getRepositoryName({ cwd: checkout, env: noCi })).toBe('depradar-cli');
        expect(GitHelper.getBranchName({ cwd: checkout, env: noCi })).toBe('main');
      } finally {
        fs.rmSync(clone, { recursive: true, force: true });
      }
    });

    it('uses the only remote when there is no origin', () => {
      run(repo, 'remote', 'add', 'upstream', 'https://github.com/depradar/depradar-cli.git');
      expect(GitHelper.getRepositoryName({ cwd: repo, env: noCi })).toBe('depradar-cli');
    });

    it('does not guess between several remotes when there is no origin', () => {
      run(repo, 'remote', 'add', 'upstream', 'https://github.com/depradar/depradar-cli.git');
      run(repo, 'remote', 'add', 'fork', 'https://github.com/someone/fork.git');
      expect(GitHelper.getRepositoryName({ cwd: repo, env: noCi })).toBeNull();
    });

    it('prefers the remote over CI variables', () => {
      run(repo, 'remote', 'add', 'origin', 'https://github.com/depradar/depradar-cli.git');
      expect(GitHelper.getRepositoryName({ cwd: repo, env: { GITHUB_REPOSITORY: 'other/name' } })).toBe('depradar-cli');
    });

    it('returns null with no remote and no CI variables', () => {
      expect(GitHelper.getRepositoryName({ cwd: repo, env: noCi })).toBeNull();
    });

    it.each([
      [{ GITHUB_REPOSITORY: 'depradar/depradar-cli' }],
      [{ CI_PROJECT_PATH: 'group/subgroup/depradar-cli' }],
      [{ BITBUCKET_REPO_SLUG: 'depradar-cli' }],
      [{ BUILD_REPOSITORY_NAME: 'depradar-cli' }],
      [{ BUILD_REPOSITORY_NAME: 'depradar/depradar-cli' }],
    ])('falls back to CI variables: %j', (env) => {
      expect(GitHelper.getRepositoryName({ cwd: repo, env })).toBe('depradar-cli');
    });

    it('falls back to CI variables outside a git repository', () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-nogit-'));
      try {
        expect(GitHelper.getRepositoryName({ cwd: dir, env: { GITHUB_REPOSITORY: 'depradar/depradar-cli' } })).toBe(
          'depradar-cli',
        );
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });
  });

  describe('getBranchName', () => {
    it('reads the checked-out branch', () => {
      run(repo, 'checkout', '-q', '-b', 'feature/thing');
      expect(GitHelper.getBranchName({ cwd: repo, env: noCi })).toBe('feature/thing');
    });

    it('reads a branch with no commits yet', () => {
      const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-empty-'));
      try {
        run(empty, 'init', '-q', '-b', 'main');
        expect(GitHelper.getBranchName({ cwd: empty, env: noCi })).toBe('main');
      } finally {
        fs.rmSync(empty, { recursive: true, force: true });
      }
    });

    it('returns null, not "HEAD", when HEAD is detached and there are no CI variables', () => {
      run(repo, 'checkout', '-q', '--detach');
      expect(GitHelper.getBranchName({ cwd: repo, env: noCi })).toBeNull();
    });

    describe('with a detached HEAD in CI', () => {
      beforeEach(() => run(repo, 'checkout', '-q', '--detach'));

      it.each([
        [{ GITHUB_HEAD_REF: 'feature/pr', GITHUB_REF_NAME: '12/merge', GITHUB_REF_TYPE: 'branch' }, 'feature/pr'],
        [{ GITHUB_HEAD_REF: '', GITHUB_REF_NAME: 'main', GITHUB_REF_TYPE: 'branch' }, 'main'],
        [{ CI_MERGE_REQUEST_SOURCE_BRANCH_NAME: 'feature/mr', CI_COMMIT_BRANCH: 'main' }, 'feature/mr'],
        [{ CI_COMMIT_BRANCH: 'main' }, 'main'],
        [{ BITBUCKET_BRANCH: 'main' }, 'main'],
        [
          { SYSTEM_PULLREQUEST_SOURCEBRANCH: 'refs/heads/feature/pr', BUILD_SOURCEBRANCH: 'refs/pull/1/merge' },
          'feature/pr',
        ],
        [{ BUILD_SOURCEBRANCH: 'refs/heads/feature/thing' }, 'feature/thing'],
      ])('%j', (env, expected) => {
        expect(GitHelper.getBranchName({ cwd: repo, env })).toBe(expected);
      });

      it.each([[{ GITHUB_REF_NAME: 'v1.0.0', GITHUB_REF_TYPE: 'tag' }], [{ BUILD_SOURCEBRANCH: 'refs/tags/v1.0.0' }]])(
        'ignores tag builds: %j',
        (env) => {
          expect(GitHelper.getBranchName({ cwd: repo, env })).toBeNull();
        },
      );
    });
  });
});
