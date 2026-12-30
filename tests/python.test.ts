import fs from 'fs';
import path from 'path';
import { LanguageGraph, RelationshipType, ROOT_PACKAGE_ID } from '@depradar/schema';
import { python } from '@/libs/languages/python/language';
import { normalizeName } from '@/libs/languages/python/names';
import { exactVersion, parseRequirement } from '@/libs/languages/python/requirement';
import { lowestVersion } from '@/libs/languages/python/runtime';
import { tempProject } from './tempProject';

const fixture = (name: string) => python.read(path.join(__dirname, 'fixtures', 'python', name));

/** Names of the packages the project asks for itself, by how. */
function direct(graph: LanguageGraph, type: RelationshipType): string[] {
  const names = new Map(graph.packages.map(({ id, name }) => [id, name]));
  return graph.relationships
    .filter((edge) => edge.from === ROOT_PACKAGE_ID && edge.type === type)
    .map((edge) => names.get(edge.to)!)
    .sort();
}

/** Names of what a package depends on. */
function childrenOf(graph: LanguageGraph, name: string): string[] {
  const byId = new Map(graph.packages.map((node) => [node.id, node.name]));
  return graph.relationships.filter((edge) => byId.get(edge.from) === name).map((edge) => byId.get(edge.to)!);
}

/** Every package that can be reached from the project. */
function reachable(graph: LanguageGraph): Set<string> {
  const seen = new Set<string>();
  const queue = [ROOT_PACKAGE_ID];
  for (let from = queue.pop(); from !== undefined; from = queue.pop()) {
    for (const edge of graph.relationships) {
      if (edge.from === from && !seen.has(edge.to)) {
        seen.add(edge.to);
        queue.push(edge.to);
      }
    }
  }
  return seen;
}

const POETRY_METADATA = '\n[metadata]\nlock-version = "2.1"\n';
const COMPLETE = { direct: true, links: true, devDependencies: true, complete: true };

describe('uv.lock', () => {
  const { graph, label } = fixture('uv');

  it('reads what the project and its workspace members ask for', () => {
    expect(label).toBe('uv');
    expect(graph).toMatchObject({ ecosystem: 'PyPI', packageManager: 'uv', knows: COMPLETE, unresolved: [] });
    expect(direct(graph, RelationshipType.Dependency)).toEqual(['celery', 'django', 'httpx', 'requests']);
    expect(direct(graph, RelationshipType.OptionalDependency)).toEqual(['psycopg2-binary']);
    expect(direct(graph, RelationshipType.DevDependency)).toEqual(['pytest', 'ruff']);
  });

  it('leaves out the project itself and its members', () => {
    const names = graph.packages.map(({ name }) => name);
    expect(names).not.toContain('shop');
    expect(names).not.toContain('core');
  });

  it('links every package back to the project', () => {
    expect(reachable(graph).size).toBe(graph.packages.length);
  });

  it('follows an optional feature through the packages it is passed to', () => {
    // celery[redis] asks for kombu[redis], which is what needs redis
    expect(childrenOf(graph, 'kombu')).toContain('redis');
  });

  it('reads the lowest Python version it supports', () => {
    expect(graph.runtimes).toEqual([{ name: 'python', version: '3.11' }]);
  });
});

describe('poetry.lock', () => {
  const { graph, label } = fixture('poetry');

  it('reads what the project asks for from its pyproject.toml', () => {
    expect(label).toBe('Poetry');
    expect(graph).toMatchObject({ packageManager: 'poetry', knows: COMPLETE });
    // Poetry ignores its own dependencies table when the standard one is there, so Django was never locked
    expect(direct(graph, RelationshipType.Dependency)).toEqual(['celery', 'requests']);
    expect(direct(graph, RelationshipType.OptionalDependency)).toEqual(['psycopg2-binary']);
    expect(direct(graph, RelationshipType.DevDependency)).toEqual(['pytest', 'ruff']);
  });

  it("reads Poetry's own tables", () => {
    const names = ['django', 'boto3', 'pytest', 'black', 'click'];
    const { graph: read } = python.read(
      tempProject({
        'poetry.lock':
          names.map((name) => `[[package]]\nname = "${name}"\nversion = "1"\n`).join('\n') + POETRY_METADATA,
        'pyproject.toml': [
          '[tool.poetry.dependencies]',
          'python = "^3.12"',
          'Django = [{ version = "^4", python = "<3.12" }, { version = "^5", python = ">=3.12" }]',
          'boto3 = { version = "*", optional = true }',
          '[tool.poetry.dev-dependencies]',
          'black = "*"',
          '[tool.poetry.group.test.dependencies]',
          'pytest = "^8"',
          '[tool.poetry.group.main.dependencies]',
          'click = "*"',
        ].join('\n'),
      }),
    );
    expect(direct(read, RelationshipType.Dependency)).toEqual(['click', 'django']);
    expect(direct(read, RelationshipType.OptionalDependency)).toEqual(['boto3']);
    expect(direct(read, RelationshipType.DevDependency)).toEqual(['black', 'pytest']);
    expect(read.runtimes).toEqual([{ name: 'python', version: '3.12' }]);
  });

  it('links every package back to the project, through optional features', () => {
    expect(reachable(graph).size).toBe(graph.packages.length);
    expect(childrenOf(graph, 'kombu')).toContain('redis');
  });

  it('says it does not know what is direct without a pyproject.toml', () => {
    const lock = '[[package]]\nname = "Foo_Bar"\nversion = "1.0"\n\n[metadata]\nlock-version = "2.1"\n';
    const read = python.read(tempProject({ 'poetry.lock': lock }));
    expect(read.graph.packages).toEqual([{ id: 'foo-bar@1.0', name: 'foo-bar', version: '1.0' }]);
    expect(read.graph.knows).toMatchObject({ direct: false, devDependencies: false });
  });
});

describe('requirements files', () => {
  it('reads links and direct packages from compiled files, in either comment style', () => {
    const { graph, label } = fixture('compiled');
    expect(label).toBe('pip');
    expect(graph).toMatchObject({ packageManager: 'pip', knows: COMPLETE, unresolved: [] });
    expect(direct(graph, RelationshipType.Dependency)).toEqual(['celery', 'django', 'requests']);
    expect(direct(graph, RelationshipType.DevDependency)).toEqual(['pytest']);
    expect(childrenOf(graph, 'pytest').sort()).toEqual(['iniconfig', 'packaging', 'pluggy', 'pygments']);
    expect(reachable(graph).size).toBe(graph.packages.length);
  });

  it('reads exact versions, and lists the rest without guessing', () => {
    const { graph } = fixture('pinned');
    expect(graph.packages.map(({ id }) => id)).toEqual([
      'internal-lib@1.4.0',
      'pytest@8.3.4',
      'requests@2.32.3',
      'typing-extensions@4.12.2',
    ]);
    expect(graph.unresolved).toEqual([
      { name: 'flask', range: '>=3.0,<4', type: 'dependency' },
      { name: 'numpy', type: 'dependency' },
    ]);
    expect(graph.knows).toEqual({ direct: false, links: false, devDependencies: true, complete: false });
    expect(direct(graph, RelationshipType.DevDependency)).toEqual(['pytest']);
  });

  it('never sends credentials', () => {
    expect(JSON.stringify(fixture('pinned'))).not.toContain('secret');
    const url = tempProject({ 'requirements.txt': 'lib @ git+https://user:secret@example.com/lib.git@v1\n' });
    expect(JSON.stringify(python.read(url))).not.toContain('secret');
  });

  it('takes versions from constraints files without adding what is in them', () => {
    const dir = tempProject({
      'requirements.txt': '-c constraints/all.txt\nrequests\n',
      'constraints/all.txt': 'requests==2.32.3\nunused==1.0\n',
    });
    expect(python.read(dir).graph.packages.map(({ id }) => id)).toEqual(['requests@2.32.3']);
  });

  it('leaves out constraints files in a requirements folder', () => {
    const dir = tempProject({
      'requirements.txt': 'flask==3.0.0\n    # via -r requirements.in\n',
      'requirements/constraints.txt': 'urllib3==1.26.0\n',
    });
    const { graph } = python.read(dir);
    expect(graph.packages.map(({ id }) => id)).toEqual(['flask@3.0.0']);
    expect(graph.knows).toEqual(COMPLETE);
  });

  it('counts a package that a name outside the files asks for as the project, as uv export writes it', () => {
    const dir = tempProject({
      'requirements.txt': '-e .\nflask==3.0.0\n    # via shop\nclick==8.1.0\n    # via\n    #   flask\n    #   shop\n',
    });
    const { graph } = python.read(dir);
    expect(direct(graph, RelationshipType.Dependency)).toEqual(['click', 'flask']);
    expect(childrenOf(graph, 'flask')).toEqual(['click']);
    expect(graph.knows).toEqual(COMPLETE);
  });

  describe('files written by other tools', () => {
    const text = 'flask==3.0.0\r\nrequests==2.31.0\r\n';
    const utf16 = Buffer.from(`\uFEFF${text}`, 'utf16le');
    it.each([
      ['UTF-16, as PowerShell writes', utf16],
      ['big-endian UTF-16', Buffer.from(utf16).swap16()],
      ['UTF-8 with a byte order mark', Buffer.from(`\uFEFF${text}`)],
    ])('reads %s', (_, content) => {
      const dir = tempProject();
      fs.writeFileSync(path.join(dir, 'requirements.txt'), content);
      expect(python.read(dir).graph.packages.map(({ id }) => id)).toEqual(['flask@3.0.0', 'requests@2.31.0']);
    });

    it('refuses what is not text', () => {
      const dir = tempProject({ 'requirements.txt': 'f\0l\0a\0s\0k\0' });
      expect(() => python.read(dir)).toThrow('requirements.txt is not a text file');
    });
  });

  describe('packages installed from somewhere else', () => {
    let warn: jest.SpyInstance;
    beforeEach(() => {
      warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => jest.restoreAllMocks());
    const warnings = () => warn.mock.calls.map(([line]) => line);
    const readText = (text: string) =>
      python.read(tempProject({ 'requirements.txt': `flask==3.0.0\n    # via -r requirements.in\n${text}\n` })).graph;

    it.each([
      ['-e git+https://github.com/acme/lib.git@v1#egg=acme-lib', 'git+https://github.com/acme/lib.git@v1'],
      ['acme-lib @ git+ssh://git@github.com/acme/lib.git', 'git+ssh://git@github.com/acme/lib.git'],
      ['https://user:secret@example.com/lib.zip?token=secret#egg=acme_lib', 'https://example.com/lib.zip'],
    ])('lists %s without a version', (text, range) => {
      const graph = readText(`${text}\n    # via -r requirements.in`);
      expect(graph.unresolved).toEqual([{ name: 'acme-lib', range, type: 'dependency' }]);
      expect(graph.packages.map(({ id }) => id)).toEqual(['flask@3.0.0']);
      expect(graph.knows).toEqual(COMPLETE);
      expect(warnings()).toEqual([]);
    });

    it.each([
      './wheels/acme_lib-1.2.0-py3-none-any.whl',
      'https://example.com/acme_lib-1.2.0.tar.gz',
      'acme-lib @ file:///home/me/acme_lib-1.2.0-cp312-cp312-manylinux_2_17_x86_64.whl --hash=sha256:00',
    ])('takes the version of %s from its name', (text) => {
      expect(readText(text).packages.map(({ id }) => id)).toEqual(['acme-lib@1.2.0', 'flask@3.0.0']);
    });

    it('never sends a path on this machine', () => {
      const graph = readText('acme-lib @ file:///home/me/private/lib\n    # via -r requirements.in');
      expect(graph.unresolved).toEqual([{ name: 'acme-lib', type: 'dependency' }]);
      expect(JSON.stringify(graph)).not.toMatch(/home|private/);
    });

    it.each(['-e .', '-e .[dev]', './core', '-e file:../core', '--editable=./core'])(
      'takes %s for part of the project',
      (text) => {
        const graph = readText(text);
        expect(graph.knows).toEqual(COMPLETE);
        expect(graph.unresolved).toEqual([]);
        expect(warnings()).toEqual([]);
      },
    );

    it('does not claim to know what the project needs when a file only installs the project', () => {
      const { graph } = python.read(tempProject({ 'requirements.txt': '-e .\n' }));
      expect(graph.knows).toMatchObject({ direct: false, complete: false });
    });

    it.each([
      ['https://github.com/acme/lib/archive/main.zip', 'requirements.txt: could not read line 3'],
      ['a==1 \\\n  --hash=x\n%%%\n???', 'requirements.txt: could not read lines 5, 6'],
      ['-r missing.txt', 'missing.txt could not be read'],
      ['-r https://user:secret@example.com/base.txt', 'A file requirements.txt includes could not be read'],
    ])('warns about %j, and does not claim to be complete', (text, warning) => {
      expect(readText(text).knows.complete).toBe(false);
      expect(warnings()).toEqual([`${warning}, so packages may be missing`]);
    });

    it('ignores options', () => {
      const graph = readText('--index-url https://user:secret@example.com/simple\n--pre\n--find-links ./wheels');
      expect(graph.knows).toEqual(COMPLETE);
      expect(warnings()).toEqual([]);
    });
  });

  it('follows a link to a file in the repository, but not out of it', () => {
    const dir = tempProject({ 'repo/.git/HEAD': '', 'repo/shared/base.in': 'a==1\n', 'outside.in': 'b==2\n' });
    fs.mkdirSync(path.join(dir, 'repo/api'));
    fs.symlinkSync('../shared/base.in', path.join(dir, 'repo/api/requirements.txt'));
    expect(python.read(path.join(dir, 'repo/api')).graph.packages.map(({ id }) => id)).toEqual(['a@1']);

    fs.rmSync(path.join(dir, 'repo/api/requirements.txt'));
    fs.symlinkSync('../../outside.in', path.join(dir, 'repo/api/requirements.txt'));
    expect(() => python.read(path.join(dir, 'repo/api'))).toThrow('Could not read requirements.txt');
  });

  it.each([
    ['an invalid pyproject.toml', { 'pyproject.toml': '[[[' }],
    ['a file called requirements', { requirements: 'notes' }],
    ['a folder called .python-version', { '.python-version/x': '' }],
  ])('are read beside %s', (_, files) => {
    const { graph } = python.read(tempProject({ 'requirements.txt': 'a==1\n', ...files } as Record<string, string>));
    expect(graph.packages.map(({ id }) => id)).toEqual(['a@1']);
  });

  it('follows files that include each other, once', () => {
    const dir = tempProject({
      'requirements.txt': '-r shared/base.txt\na==1\n',
      'shared/base.txt': '-r ../requirements.txt\nb==2\n',
    });
    expect(python.read(dir).graph.packages.map(({ id }) => id)).toEqual(['a@1', 'b@2']);
  });

  it('does not read files outside the repository', () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    const dir = tempProject({ 'repo/requirements.txt': '-r ../outside.txt\na==1\n', 'outside.txt': 'b==2\n' });
    expect(python.read(path.join(dir, 'repo')).graph.packages.map(({ id }) => id)).toEqual(['a@1']);
  });

  it('counts a package needed in production and development as production', () => {
    const dir = tempProject({ 'requirements.txt': 'a==1\n', 'requirements-dev.txt': 'a==1\n' });
    expect(direct(python.read(dir).graph, RelationshipType.Dependency)).toEqual(['a']);
  });

  it('reports merge conflicts', () => {
    const dir = tempProject({ 'requirements.txt': '<<<<<<< HEAD\na==1\n=======\na==2\n>>>>>>> other\n' });
    expect(() => python.read(dir)).toThrow(/requirements\.txt contains unresolved git merge conflicts/);
  });
});

describe('poetry.lock with code from the repository', () => {
  const entry = (name: string, body = '') => `[[package]]\nname = "${name}"\nversion = "1"\n${body}\n`;
  const lock = [
    entry(
      'core',
      '[package.dependencies]\nflask = "*"\nutils = "*"\n[package.source]\ntype = "directory"\nurl = "../core"',
    ),
    entry('utils', '[package.dependencies]\nclick = "*"\n[package.source]\ntype = "directory"\nurl = "../utils"'),
    entry('checks', '[package.dependencies]\npytest = "*"\n[package.source]\ntype = "directory"\nurl = "../checks"'),
    entry('forked', '[package.source]\ntype = "git"\nurl = "https://github.com/acme/forked.git"'),
    ...['flask', 'click', 'pytest'].map((name) => entry(name)),
    POETRY_METADATA,
  ].join('\n');

  it('leaves it out, and counts what it asks for as asked for by the project', () => {
    const { graph } = python.read(
      tempProject({
        'poetry.lock': lock,
        'pyproject.toml':
          '[tool.poetry.dependencies]\ncore = { path = "../core" }\nforked = "*"\n' +
          '[tool.poetry.group.dev.dependencies]\nchecks = { path = "../checks" }\n',
      }),
    );
    expect(graph.packages.map(({ name }) => name)).toEqual(['click', 'flask', 'forked', 'pytest']);
    expect(direct(graph, RelationshipType.Dependency)).toEqual(['click', 'flask', 'forked']);
    expect(direct(graph, RelationshipType.DevDependency)).toEqual(['pytest']);
  });

  it('leaves it out without a pyproject.toml too', () => {
    const { graph } = python.read(tempProject({ 'poetry.lock': lock }));
    expect(graph.packages.map(({ name }) => name)).toEqual(['click', 'flask', 'forked', 'pytest']);
  });
});

it.each(['uv.lock', 'poetry.lock', 'pylock.toml'])('refuses an empty %s', (name) => {
  expect(() => python.read(tempProject({ [name]: '' }))).toThrow(`${name} is empty or incomplete`);
});

describe('pylock.toml', () => {
  it('lists what has no version, but not code from the repository', () => {
    const lock = [
      'lock-version = "1.0"',
      '[[packages]]\nname = "shop"\n[packages.directory]\npath = "."',
      '[[packages]]\nname = "Acme_Lib"\n[packages.vcs]\ntype = "git"\nurl = "https://github.com/acme/lib.git"',
    ].join('\n');
    const { graph } = python.read(tempProject({ 'pylock.toml': lock }));
    expect(graph.packages).toEqual([]);
    expect(graph.unresolved).toEqual([{ name: 'acme-lib', type: 'dependency' }]);
  });

  it('lists every package, without saying how it got in', () => {
    const { graph } = fixture('pylock');
    expect(graph.packages.map(({ name }) => name)).toEqual([
      'certifi',
      'charset-normalizer',
      'idna',
      'requests',
      'urllib3',
    ]);
    expect(graph.knows).toEqual({ direct: false, links: false, devDependencies: false, complete: true });
  });
});

it('prefers a lockfile over requirements files exported from it', () => {
  const lock =
    'version = 1\n[[package]]\nname = "a"\nversion = "2"\nsource = { registry = "https://pypi.org/simple" }\n';
  const { graph, label } = python.read(tempProject({ 'uv.lock': lock, 'requirements.txt': 'a==1\n' }));
  expect(label).toBe('uv');
  expect(graph.packages.map(({ id }) => id)).toEqual(['a@2']);
});

it('reads the Python version from uv.lock when there is no pyproject.toml', () => {
  const { graph } = python.read(tempProject({ 'uv.lock': 'version = 1\nrequires-python = ">=3.13"\n' }));
  expect(graph.runtimes).toEqual([{ name: 'python', version: '3.13' }]);
});

it('names the file it cannot parse', () => {
  expect(() => python.read(tempProject({ 'uv.lock': 'not toml' }))).toThrow(/^Could not parse uv\.lock/);
});

describe('project folders', () => {
  it.each([
    ['api', 'uv.lock', 'api'],
    ['', 'poetry.lock', ''],
    ['api', 'pylock.dev.toml', 'api'],
    ['api', 'requirements.txt', 'api'],
    ['api', 'requirements-dev.txt', 'api'],
    ['api', 'requirements_test.txt', 'api'],
    ['api', 'dev-requirements.txt', 'api'],
    ['api/requirements', 'base.txt', 'api'],
    ['requirements', 'prod.txt', ''],
    ['api', 'pyproject.toml', undefined],
    ['api', 'requirements.in', undefined],
    ['docs', 'myrequirements.txt', undefined],
    ['requirements', 'constraints.txt', undefined],
    ['', 'requirements-constraints.txt', undefined],
    ['api', 'notes.txt', undefined],
  ])('%s/%s belongs to %p', (folder, name, expected) => {
    expect(python.projectFolder(folder, name)).toBe(expected);
  });
});

describe('parsing', () => {
  it.each(['Foo_Bar', 'foo.bar', 'FOO--bar', 'foo-bar'])('normalizes %s', (name) => {
    expect(normalizeName(name)).toBe('foo-bar');
  });

  it.each([
    ['requests', { name: 'requests', extras: [], range: '' }],
    ['celery[redis, SQS]~=5.4 ; python_version > "3"', { name: 'celery', extras: ['redis', 'sqs'], range: '~=5.4' }],
    ['urllib3 (>=1.26,<3)', { name: 'urllib3', extras: [], range: '>=1.26,<3' }],
    ['a @ https://x/a.zip ; os_name == "nt"', { name: 'a', extras: [], range: '', url: 'https://x/a.zip' }],
  ])('reads %s', (text, expected) => {
    expect(parseRequirement(text)).toEqual(expected);
  });

  it.each(['./local', 'https://example.com/a.whl', '-e .', 'not a requirement'])('refuses %s', (text) => {
    expect(parseRequirement(text)).toBeUndefined();
  });

  it.each([
    ['==1.4', '1.4'],
    ['=== 1.0.post1', '1.0.post1'],
    ['==1.*', undefined],
    ['>=1.0', undefined],
    ['==1.0,!=1.0.1', undefined],
  ])('takes %s to pin %p', (range, expected) => {
    expect(exactVersion(range)).toBe(expected);
  });

  it.each([
    ['>=3.11', '3.11'],
    ['<4.0,>=3.9', '3.9'],
    ['^3.12', '3.12'],
    ['==3.10.*', '3.10'],
    [undefined, undefined],
  ])('takes %s to support Python %p', (range, expected) => {
    expect(lowestVersion(range)).toBe(expected);
  });
});

it.each([
  ['3.12.1\n', '3.12'],
  ['# comment\ncpython-3.13\n3.9\n', '3.13'],
  ['pypy3.10-7.3.12', '3.10'],
])('reads a .python-version of %j', (content, version) => {
  const { graph } = python.read(tempProject({ 'requirements.txt': 'a==1\n', '.python-version': content }));
  expect(graph.runtimes).toEqual([{ name: 'python', version }]);
});
