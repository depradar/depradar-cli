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
        'poetry.lock': names.map((name) => `[[package]]\nname = "${name}"\nversion = "1"\n`).join('\n'),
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

  it('follows files that include each other, once', () => {
    const dir = tempProject({
      'requirements.txt': '-r shared/base.txt\na==1\n',
      'shared/base.txt': '-r ../requirements.txt\nb==2\n',
    });
    expect(python.read(dir).graph.packages.map(({ id }) => id)).toEqual(['a@1', 'b@2']);
  });

  it('does not read files outside the repository', () => {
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

describe('pylock.toml', () => {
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
