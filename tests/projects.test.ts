import childProcess from 'child_process';
import fs from 'fs';
import path from 'path';
import { findProjects } from '@/libs/projects';
import { UsageError } from '@/utils/failure';
import { commit, git, makeRepo, remove } from './gitRepo';
import { tempProject } from './tempProject';

const NPM_LOCK = JSON.stringify({ lockfileVersion: 3, packages: { '': {} } });

function write(dir: string, files: string[], content = NPM_LOCK) {
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
}

const pathsOf = (found: ReturnType<typeof findProjects>) => found.projects.map((project) => project.path);

describe('findProjects', () => {
  let repo: string;
  beforeEach(() => {
    repo = makeRepo();
  });
  afterEach(() => remove(repo));

  it('finds a project in the root and in folders below it', () => {
    write(repo, ['package-lock.json', 'apps/web/pnpm-lock.yaml', 'api/yarn.lock', 'docs/index.md']);
    const found = findProjects({ cwd: repo });
    expect(pathsOf(found)).toEqual(['.', 'api', 'apps/web']);
    expect(found.projects[2].dir).toBe(path.join(repo, 'apps', 'web'));
    expect(found.partial).toBe(false);
  });

  it('counts a folder with several lockfiles once', () => {
    write(repo, ['web/package-lock.json', 'web/yarn.lock']);
    expect(pathsOf(findProjects({ cwd: repo }))).toEqual(['web']);
  });

  it('leaves out ignored files, but not new ones', () => {
    write(repo, ['.gitignore'], 'dist\n');
    write(repo, ['dist/package-lock.json', 'new/package-lock.json']);
    expect(pathsOf(findProjects({ cwd: repo }))).toEqual(['new']);
  });

  it('leaves out a tracked lockfile that has been deleted', () => {
    write(repo, ['old/package-lock.json']);
    git(repo, 'add', '.');
    fs.rmSync(path.join(repo, 'old'), { recursive: true });
    expect(pathsOf(findProjects({ cwd: repo }))).toEqual([]);
  });

  it('handles names Git would otherwise quote', () => {
    write(repo, ['caf\u00e9 one/package-lock.json']);
    expect(pathsOf(findProjects({ cwd: repo }))).toEqual(['caf\u00e9 one']);
  });

  it.each(['tests/fixtures/app', 'examples/basic', 'vendor/lib', 'src/__fixtures__/a'])(
    'skips %s by name',
    (folder) => {
      write(repo, ['package-lock.json', `${folder}/package-lock.json`]);
      const found = findProjects({ cwd: repo });
      expect(pathsOf(found)).toEqual(['.']);
      expect(found.skipped).toEqual([folder]);
    },
  );

  it('keeps folders whose name only contains a skipped one', () => {
    write(repo, ['latest/package-lock.json', 'contest/package-lock.json']);
    expect(pathsOf(findProjects({ cwd: repo }))).toEqual(['contest', 'latest']);
  });

  it('scans a skipped folder from inside it, with paths from the root of the repository', () => {
    write(repo, ['package-lock.json', 'examples/shop/package-lock.json', 'examples/shop/api/package-lock.json']);
    const found = findProjects({ cwd: path.join(repo, 'examples', 'shop') });
    expect(pathsOf(found)).toEqual(['examples/shop', 'examples/shop/api']);
    expect(found.partial).toBe(true);
  });

  it('leaves out excluded folders without naming them', () => {
    write(repo, [
      'package-lock.json',
      'docs/package-lock.json',
      'docs/site/package-lock.json',
      'docs2/package-lock.json',
    ]);
    const found = findProjects({ cwd: repo, exclude: ['./docs/'] });
    expect(pathsOf(found)).toEqual(['.', 'docs2']);
    expect(found).toMatchObject({ partial: true, skipped: [] });
  });

  it.each(['', '.', '..', '../other', '/'])('refuses --exclude %p', (value) => {
    expect(() => findProjects({ cwd: repo, exclude: [value] })).toThrow(UsageError);
  });

  it('names languages it cannot read', () => {
    write(repo, ['services/a/go.mod', 'services/b/go.mod', 'examples/x/Cargo.toml', 'package-lock.json']);
    expect(findProjects({ cwd: repo }).unsupported).toEqual([{ language: 'Go', paths: ['services/a', 'services/b'] }]);
  });

  it('finds a folder with several languages once, and requirements folders in their parent', () => {
    write(repo, ['package-lock.json', 'uv.lock', 'api/requirements/base.txt', 'api/requirements/dev.txt']);
    const found = findProjects({ cwd: repo });
    expect(found.projects.map(({ path: at, languages }) => [at, languages.map(({ ecosystem }) => ecosystem)])).toEqual([
      ['.', ['npm', 'PyPI']],
      ['api', ['PyPI']],
    ]);
  });

  it('does not mention a tool it cannot read beside a file it can', () => {
    write(repo, ['a/Pipfile', 'a/requirements.txt', 'b/Pipfile']);
    expect(findProjects({ cwd: repo }).unsupported).toEqual([{ language: 'Python (Pipenv)', paths: ['b'] }]);
  });

  describe('folders without a lockfile', () => {
    const manifest = (fields: object = {}) => JSON.stringify({ dependencies: { react: '^19.0.0' }, ...fields });
    const PYPROJECT = '[project]\nname = "x"\nversion = "1"\ndependencies = ["flask"]\n';
    const unlockedIn = (files: Record<string, string>) => {
      for (const [file, content] of Object.entries(files)) write(repo, [file], content);
      return findProjects({ cwd: repo }).unlocked;
    };

    it.each([
      ['npm', 'package-lock.json', { 'package.json': manifest({ workspaces: ['packages/*'] }) }],
      ['Yarn', 'yarn.lock', { 'package.json': manifest({ workspaces: { packages: ['packages/*'] } }) }],
      ['pnpm', 'pnpm-lock.yaml', { 'package.json': manifest(), 'pnpm-workspace.yaml': "packages: ['packages/*']" }],
      ['Bun', 'bun.lock', { 'package.json': manifest({ workspaces: ['packages/*'] }) }],
    ])('are named, but not the members of a workspace in %s', (_, lockFile, files) => {
      expect(
        unlockedIn({
          [lockFile]: '',
          ...(files as Record<string, string>),
          'packages/a/package.json': manifest({ devDependencies: { local: 'file:../../local' } }),
          'local/package.json': manifest(),
          'tool/package.json': manifest(),
          'examples/x/package.json': manifest(),
        }),
      ).toEqual(['tool']);
    });

    it('are named for Python, but not what a lockfile above installs from the repository', () => {
      const uvLock = 'version = 1\n[[package]]\nname = "core"\nsource = { editable = "libs/core" }\n';
      const files = { 'libs/core/pyproject.toml': PYPROJECT, 'tools/pyproject.toml': PYPROJECT };
      expect(unlockedIn({ 'uv.lock': uvLock, ...files })).toEqual(['tools']);
      fs.rmSync(path.join(repo, 'uv.lock'));
      expect(unlockedIn({ 'requirements.txt': '-e ./libs/core\nflask==3.0.0\n' })).toEqual(['tools']);
    });

    it('are not named when they ask for nothing', () => {
      expect(
        unlockedIn({
          'dist-cjs/package.json': '{ "type": "commonjs" }',
          'broken/package.json': '{',
          'lint/pyproject.toml': '[tool.ruff]\nline-length = 120\n',
        }),
      ).toEqual([]);
    });

    it('are not named when the lockfile above cannot be read', () => {
      expect(unlockedIn({ 'uv.lock': 'not toml', 'libs/x/pyproject.toml': PYPROJECT })).toEqual([]);
    });
  });

  describe('lockfiles that Git has but the disk does not', () => {
    beforeEach(() => {
      write(repo, ['api/package-lock.json', 'web/package-lock.json']);
      git(repo, 'add', '.');
      commit(repo, 'projects');
    });

    it('are not taken for deleted in a sparse checkout', () => {
      git(repo, 'sparse-checkout', 'set', 'api');
      expect(fs.existsSync(path.join(repo, 'web'))).toBe(false);
      const found = findProjects({ cwd: repo });
      expect(pathsOf(found)).toEqual(['api']);
      expect(found).toMatchObject({ partial: true, notCheckedOut: ['web'] });
    });

    it('are not taken for deleted when they are a link to somewhere that is missing', () => {
      fs.rmSync(path.join(repo, 'web/package-lock.json'));
      fs.symlinkSync('../nowhere/package-lock.json', path.join(repo, 'web/package-lock.json'));
      expect(findProjects({ cwd: repo })).toMatchObject({ partial: true, notCheckedOut: ['web'] });
    });

    it('count as deleted when they are', () => {
      fs.rmSync(path.join(repo, 'web'), { recursive: true });
      expect(findProjects({ cwd: repo })).toMatchObject({ partial: false, notCheckedOut: [] });
    });
  });

  it('does not list the projects of a submodule, checked out or not', () => {
    const library = makeRepo();
    write(library, ['package-lock.json']);
    git(library, 'add', '.');
    commit(library, 'project');
    git(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'libs/shared');
    write(repo, ['package-lock.json']);
    expect(fs.existsSync(path.join(repo, 'libs/shared/package-lock.json'))).toBe(true);
    const checkedOut = findProjects({ cwd: repo });
    git(repo, 'submodule', 'deinit', '-q', '-f', 'libs/shared');
    expect(pathsOf(checkedOut)).toEqual(['.']);
    expect(findProjects({ cwd: repo })).toEqual(checkedOut);
    remove(library);
  });

  describe('lockfiles that Git ignores', () => {
    beforeEach(() => {
      write(repo, ['.gitignore'], 'package-lock.json\nout/\n');
      write(repo, [
        'package-lock.json',
        'api/package-lock.json',
        'out/package-lock.json',
        'examples/x/package-lock.json',
      ]);
      write(repo, ['api/package.json'], '{"dependencies":{"a":"1"}}');
    });

    it('are read in the folder being scanned, and named below it', () => {
      const found = findProjects({ cwd: repo });
      expect(pathsOf(found)).toEqual(['.']);
      expect(found).toMatchObject({ ignored: ['api'], unlocked: [], partial: false });
    });

    it.each(['api', 'out'])('are read when the scan runs in %s', (folder) => {
      expect(pathsOf(findProjects({ cwd: path.join(repo, folder) }))).toEqual([folder]);
    });
  });

  describe('when Git cannot list the files', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      write(repo, ['package-lock.json', 'api/package-lock.json']);
      write(repo, ['venv/lib/x/requirements.txt', '.venv/x/requirements.txt', 'env/x/requirements.txt'], 'a==1');
      write(repo, ['env/pyvenv.cfg', 'dist/requirements.txt'], '');
    });
    afterEach(() => jest.restoreAllMocks());

    it('warns, looks through the folders and does not take anything for deleted', () => {
      jest.spyOn(childProcess, 'execFileSync').mockImplementation(() => {
        throw Object.assign(new Error('spawnSync git ENOENT'), { code: 'ENOENT' });
      });
      const found = findProjects({ cwd: repo });
      expect(pathsOf(found)).toEqual(['.', 'api']);
      expect(found.partial).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('(git is not installed)'));
    });

    it('passes on what Git said', () => {
      fs.writeFileSync(path.join(repo, '.git/config'), '[core');
      expect(findProjects({ cwd: repo }).partial).toBe(true);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/Could not list the files in Git \(.*config/));
    });
  });

  it('looks through folders outside a Git repository', () => {
    const dir = tempProject({
      'package-lock.json': NPM_LOCK,
      'api/package-lock.json': NPM_LOCK,
      'node_modules/x/package-lock.json': NPM_LOCK,
      '.cache/package-lock.json': NPM_LOCK,
    });
    const found = findProjects({ cwd: dir });
    expect(pathsOf(found)).toEqual(['.', 'api']);
    expect(found.partial).toBe(false);
  });

  it('marks the scan as partial when a folder outside a Git repository cannot be opened', () => {
    const dir = tempProject({ 'package-lock.json': NPM_LOCK, 'locked/package-lock.json': NPM_LOCK });
    const readdir = fs.readdirSync;
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(fs, 'readdirSync').mockImplementation(((folder: string, options: object) => {
      if (folder.endsWith('locked')) throw new Error('EACCES: permission denied');
      return readdir(folder, options as never);
    }) as never);
    const found = findProjects({ cwd: dir });
    jest.restoreAllMocks();
    expect(pathsOf(found)).toEqual(['.']);
    expect(found.partial).toBe(true);
  });
});
