import fs from 'fs';
import path from 'path';
import { findProjects } from '@/libs/projects';
import { UsageError } from '@/utils/failure';
import { git, makeRepo, remove } from './gitRepo';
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

  it('names folders that have no lockfile, but not workspace members or skipped ones', () => {
    write(repo, ['package.json', 'pnpm-lock.yaml', 'packages/a/package.json', 'requirements.txt'], '');
    write(repo, ['tools/pyproject.toml', 'libs/x/pyproject.toml', 'examples/y/pyproject.toml'], '');
    expect(findProjects({ cwd: repo }).unlocked).toEqual([]);
    fs.rmSync(path.join(repo, 'requirements.txt'));
    expect(findProjects({ cwd: repo }).unlocked).toEqual(['libs/x', 'tools']);
  });

  it('looks through folders outside a Git repository', () => {
    const dir = tempProject({
      'package-lock.json': NPM_LOCK,
      'api/package-lock.json': NPM_LOCK,
      'node_modules/x/package-lock.json': NPM_LOCK,
      '.cache/package-lock.json': NPM_LOCK,
    });
    expect(pathsOf(findProjects({ cwd: dir }))).toEqual(['.', 'api']);
  });
});
