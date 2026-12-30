import fs from 'fs';
import path from 'path';
import { PackageManager, ProjectAction, scanCreateRequestSchema, scanProjectRequestSchema } from '@depradar/schema';
import * as detection from '../src/libs/repositoryDetection';
import { scan as runScan, ScanOptions, shouldFailOnError } from '../src/libs/scan';
import { git } from './gitRepo';
import { loadFixtures } from './lockFile/fixtures';
import { apiError, json, mockApi, RESULTS_URL } from './mocks/api';
import { mockCi } from './mocks/ci';
import { addFixture, tempProject } from './tempProject';

const NPM = 'basic/npm@10.9.4';
const target: ScanOptions = { apiKey: 'key', repository: 'acme/api', branch: 'main' };

const scan = async (options: ScanOptions = {}) => (await runScan({ ...target, ...options })).ok;

describe('scan', () => {
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  let output: Record<'info' | 'warn' | 'error', jest.SpyInstance>;
  const printed = (level: 'info' | 'warn' | 'error') =>
    output[level].mock.calls.map(([line]) => String(line)).join('\n');

  const single = tempProject();
  addFixture(single, NPM);
  const monorepo = tempProject();
  addFixture(monorepo, NPM);
  addFixture(monorepo, 'basic/pnpm@9.15.9', 'apps/web');
  addFixture(monorepo, 'basic/yarn@4.18.1', 'examples/demo');

  beforeEach(() => {
    for (const name of Object.keys(process.env)) {
      if (name.startsWith('DEPRADAR_') || name.startsWith('GITHUB_')) delete process.env[name];
    }
    mockCi('true');
    process.chdir(single);
    output = {
      info: jest.spyOn(console, 'info').mockImplementation(() => {}),
      warn: jest.spyOn(console, 'warn').mockImplementation(() => {}),
      error: jest.spyOn(console, 'error').mockImplementation(() => {}),
    };
  });

  afterEach(() => {
    process.chdir(originalCwd);
    jest.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  describe('repository and branch', () => {
    const cannotDetect = {
      repository: () =>
        jest.spyOn(detection, 'detectRepository').mockReturnValue({ value: null, reason: 'there are no remotes' }),
      branch: () => jest.spyOn(detection, 'detectBranch').mockReturnValue({ value: null, reason: 'HEAD is detached' }),
    };

    it.each([
      [
        'repository',
        'Could not detect the repository name: there are no remotes. Pass it with --repository or set DEPRADAR_REPOSITORY.',
      ],
      ['branch', 'Could not detect the branch name: HEAD is detached. Pass it with --branch or set DEPRADAR_BRANCH.'],
    ] as const)('fails when the %s cannot be detected', async (kind, message) => {
      cannotDetect[kind]();
      const api = mockApi();

      expect(await scan({ [kind]: undefined })).toBe(false);
      expect(output.warn).toHaveBeenCalledWith(message);
      expect(await scan({ [kind]: undefined, failOnError: true })).toBe(false);
      expect(output.error).toHaveBeenCalledWith(message);
      expect(api.fetchMock).not.toHaveBeenCalled();
    });

    it('uses detected values', async () => {
      jest.spyOn(detection, 'detectRepository').mockReturnValue({ value: 'acme/shop', source: 'the Git remote' });
      jest.spyOn(detection, 'detectBranch').mockReturnValue({ value: 'dev', source: 'Git' });
      const api = mockApi();

      expect(await scan({ repository: undefined, branch: undefined })).toBe(true);
      expect(api.scan()).toMatchObject({ repository: 'acme/shop', branch: 'dev' });
    });

    it('prefers the values passed in', async () => {
      const detect = jest.spyOn(detection, 'detectRepository');
      const api = mockApi();

      expect(await scan({ repository: ' acme/shop ' })).toBe(true);
      expect(detect).not.toHaveBeenCalled();
      expect(api.scan().repository).toBe('acme/shop');
    });

    it('refuses a name that cannot be shown in a URL', async () => {
      const api = mockApi();
      expect(await scan({ repository: 'acme/api:web' })).toBe(false);
      expect(printed('warn')).toContain("A repository name can't contain a colon");
      expect(api.fetchMock).not.toHaveBeenCalled();
    });
  });

  it('sends the packages of the project, with its package manager', async () => {
    const api = mockApi();

    expect(await scan()).toBe(true);
    expect(api.scan()).toMatchObject({
      ecosystems: ['npm', 'PyPI'],
      partial: false,
      projects: [{ path: '.', packageCount: 25, graphs: [{ ecosystem: 'npm' }] }],
      skippedPaths: [],
    });
    const [upload] = api.uploads();
    expect(upload).toMatchObject({ path: '.', graphs: [{ packageManager: 'npm', unresolved: [] }] });
    expect(upload.graphs[0].packages).toHaveLength(25);
  });

  it.each(loadFixtures('basic').map((f) => [f.label, f] as const))(
    'names the package manager for %s',
    async (label, f) => {
      const dir = tempProject();
      addFixture(dir, label);
      process.chdir(dir);
      const api = mockApi();

      expect(await scan()).toBe(true);
      expect(api.uploads()[0].graphs[0].packageManager).toBe(f.manager);
      process.chdir(originalCwd);
    },
  );

  it('names npm for npm-shrinkwrap.json', async () => {
    const dir = tempProject();
    addFixture(dir, NPM);
    fs.renameSync(path.join(dir, 'package-lock.json'), path.join(dir, 'npm-shrinkwrap.json'));
    process.chdir(dir);
    const api = mockApi();

    expect(await scan()).toBe(true);
    expect(api.uploads()[0].graphs[0].packageManager).toBe(PackageManager.Npm);
  });

  describe('with several projects', () => {
    beforeEach(() => process.chdir(monorepo));

    it('scans them all, and prints what it did', async () => {
      const api = mockApi();

      expect(await scan()).toBe(true);
      expect(api.uploads().map((upload) => upload.path)).toEqual(['.', 'apps/web']);
      expect(api.scan().skippedPaths).toEqual(['examples/demo']);
      expect(printed('info')).toBe(
        [
          'Uploading results for acme/api (main)',
          '  (root)    npm   25 packages  updated',
          '  apps/web  pnpm  25 packages  updated',
          'Not scanned',
          '  examples/demo  test, example or vendored code',
          `See the results at ${RESULTS_URL}`,
        ].join('\n'),
      );
    });

    it('only uploads the ones DepRadar needs', async () => {
      const api = mockApi({ actions: { '.': ProjectAction.Unchanged } });

      expect(await scan()).toBe(true);
      expect(api.uploads().map((upload) => upload.path)).toEqual(['apps/web']);
      expect(printed('info')).toMatch(/\(root\) +npm +25 packages +unchanged/);
    });

    it('uploads several at once, and still reports them in order', async () => {
      const failing = [...Array(6)].map((_, i) => () => apiError(400, 'invalid_request', `Problem ${i}`));
      const dir = tempProject();
      for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) addFixture(dir, NPM, name);
      process.chdir(dir);
      const api = mockApi({ upload: failing });

      expect(await scan()).toBe(false);
      expect(
        api
          .uploads()
          .map(({ path }) => path)
          .sort(),
      ).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
      const lines = output.warn.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('rejected'));
      expect(lines.map((line) => line[0])).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
    });

    it('leaves DepRadar to finish the scan when everything was uploaded', async () => {
      const api = mockApi();
      expect(await scan()).toBe(true);
      expect(api.finished()).toEqual([]);
    });

    it('says which were ignored or over the limit', async () => {
      const api = mockApi({ actions: { '.': ProjectAction.Ignored, 'apps/web': ProjectAction.OverLimit } });

      expect(await scan()).toBe(true);
      expect(api.uploads()).toEqual([]);
      expect(printed('info')).toMatch(/\(root\) +ignored in DepRadar/);
      expect(printed('info')).toMatch(/apps\/web +over your plan's project limit/);
    });

    it('leaves out excluded folders, and marks the scan as partial', async () => {
      const api = mockApi();

      expect(await scan({ exclude: ['apps'] })).toBe(true);
      expect(api.scan()).toMatchObject({ partial: true, projects: [{ path: '.' }] });
      expect(JSON.stringify(api.scan())).not.toContain('apps');
    });

    it('carries on when one cannot be uploaded', async () => {
      const api = mockApi({
        upload: [() => apiError(400, 'invalid_request', 'Too many packages'), () => json({ message: 'ok' })],
      });

      expect(await scan()).toBe(false);
      expect(api.uploads()).toHaveLength(2);
      expect(api.finished()).toEqual([['/v1/scans/scan-1', { finished: true }]]);
      expect(printed('warn')).toContain('(root): Upload rejected by DepRadar: Too many packages');
      expect(printed('warn')).toContain('Part of the scan was not uploaded; the build continues.');
      expect(printed('info')).toMatch(/\(root\) +npm +25 packages +not uploaded/);
    });
  });

  it('reports a lockfile it cannot read, and still sends the rest', async () => {
    const dir = tempProject({ 'broken/package-lock.json': '{' });
    addFixture(dir, NPM);
    process.chdir(dir);
    const api = mockApi();

    expect(await scan()).toBe(false);
    expect(api.scan().projects).toMatchObject([
      { path: '.' },
      { path: 'broken', packageCount: 0, graphs: [{ ecosystem: 'npm', error: 'lock_file_unreadable' }] },
    ]);
    expect(api.uploads().map((upload) => upload.path)).toEqual(['.']);
    expect(printed('warn')).toMatch(/Could not read broken: .*package-lock\.json/);
    expect(printed('info')).toMatch(/broken +not read +0 packages +could not be read/);
  });

  describe('with a lockfile it cannot read', () => {
    const dir = tempProject({ 'broken/package-lock.json': '{' });
    addFixture(dir, NPM);
    beforeEach(() => process.chdir(dir));

    it('says nothing of it in a project the team ignores', async () => {
      mockApi({ actions: { broken: ProjectAction.Ignored } });
      expect(await scan({ failOnError: true })).toBe(true);
      expect(printed('error')).toBe('');
      expect(printed('info')).toMatch(/broken +ignored in DepRadar/);
    });

    it('still says so when the scan cannot start', async () => {
      mockApi({ scan: [() => apiError(403, 'repository_limit', 'Your plan allows 5')] });
      expect(await scan()).toBe(false);
      expect(printed('warn')).toMatch(/Could not read broken: /);
      expect(printed('warn')).toContain('Your plan allows 5');
    });

    it('fails a dry run', async () => {
      expect(await scan({ dryRun: true })).toBe(false);
      expect(printed('warn')).toMatch(/Could not read broken: /);
    });
  });

  it('sends as many skipped folders as fit, without the rest counting as deleted', async () => {
    const dir = tempProject(
      Object.fromEntries(Array.from({ length: 1_001 }, (_, i) => [`examples/${i}/requirements.txt`, 'a==1\n'])),
    );
    addFixture(dir, NPM);
    process.chdir(dir);
    const api = mockApi();

    expect(await scan()).toBe(true);
    expect(api.scan().skippedPaths).toHaveLength(1_000);
    expect(api.scan().partial).toBe(true);
  });

  it('scans a folder with two languages as one project', async () => {
    const dir = tempProject({ 'requirements.txt': 'requests==2.32.3\nflask>=3\n' });
    addFixture(dir, NPM);
    process.chdir(dir);
    const api = mockApi();

    expect(await scan()).toBe(true);
    expect(api.scan().projects).toMatchObject([{ path: '.', packageCount: 26 }]);
    expect(api.uploads()[0].graphs.map(({ ecosystem }) => ecosystem)).toEqual(['npm', 'PyPI']);
    expect(printed('info')).toMatch(/\(root\) +npm, pip +26 packages +updated/);
    expect(printed('warn')).toContain("(root): 1 of 27 packages has no exact version, so DepRadar can't check it.");
  });

  it('sends the branch a pull request will be merged into', async () => {
    jest.restoreAllMocks();
    process.env.GITHUB_ACTIONS = 'true';
    process.env.GITHUB_BASE_REF = 'release-2';
    jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    jest.spyOn(console, 'info').mockImplementation(() => {});
    const api = mockApi();

    expect(await scan({ branch: 'fix' })).toBe(true);
    expect(api.scan().targetBranch).toBe('release-2');
  });

  it('fails when DepRadar refuses the scan', async () => {
    mockApi({ scan: [() => apiError(401, 'unauthorized', 'Invalid API key')] });
    const message = 'API key not recognised: check the key passed with --api-key';

    expect(await scan()).toBe(false);
    expect(output.warn).toHaveBeenCalledWith(message);
    expect(printed('warn')).toContain('Scan results were not uploaded; the build continues.');
    expect(output.error).not.toHaveBeenCalled();

    expect(await scan({ failOnError: true })).toBe(false);
    expect(output.error).toHaveBeenCalledWith(message);
  });

  it('does not mention a build outside CI', async () => {
    mockCi(undefined);
    mockApi({ scan: [() => apiError(401, 'unauthorized', 'Invalid API key')] });

    expect(await scan()).toBe(false);
    expect(output.warn).toHaveBeenCalledWith('Scan results were not uploaded.');
  });

  it('succeeds when an upload is rate limited', async () => {
    mockApi({ upload: [() => json({ message: 'Rate limited', rateLimited: true })] });
    expect(await scan()).toBe(true);
    expect(printed('info')).toMatch(/rate limited/);
    expect(printed('warn')).toContain('Rate limited');
  });

  it('uses DEPRADAR_API_KEY when no key is passed', async () => {
    process.env.DEPRADAR_API_KEY = 'env-key';
    const api = mockApi();

    expect(await scan({ apiKey: undefined })).toBe(true);
    expect(api.fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: 'Bearer env-key' });
  });

  it('fails when there is no API key', async () => {
    const api = mockApi();

    expect(await scan({ apiKey: '' })).toBe(false);
    expect(output.warn).toHaveBeenCalledWith(expect.stringMatching(/^No API key provided: set the DEPRADAR_API_KEY/));
    expect(api.fetchMock).not.toHaveBeenCalled();
  });

  it('prints everything it would send in a dry run, and sends nothing', async () => {
    process.chdir(monorepo);
    const api = mockApi();

    expect(await scan({ apiKey: undefined, dryRun: true })).toBe(true);
    expect(api.fetchMock).not.toHaveBeenCalled();
    expect(printed('info')).toContain('Dry run: results for acme/api (main) will not be uploaded');

    const [first, ...rest] = output.info.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.startsWith('{'))
      .map((line) => JSON.parse(line) as unknown);
    expect(scanCreateRequestSchema.parse(first).projects).toHaveLength(2);
    expect(rest.map((body) => scanProjectRequestSchema.parse(body).path)).toEqual(['.', 'apps/web']);
  });

  describe('with nothing to scan', () => {
    it('says which lockfiles it reads', async () => {
      process.chdir(tempProject());

      expect(await scan()).toBe(false);
      expect(output.warn).toHaveBeenCalledWith(expect.stringMatching(/^Scan failed: No lock file found/));
      expect(await scan({ failOnError: true })).toBe(false);
      expect(output.error).toHaveBeenCalledWith(expect.stringMatching(/^Scan failed: No lock file found/));
    });

    it('says when Git ignores every lockfile', async () => {
      const dir = tempProject({ '.gitignore': 'uv.lock\n', 'api/uv.lock': 'version = 1\n' });
      git(dir, 'init', '-q');
      process.chdir(dir);

      expect(await scan()).toBe(false);
      expect(printed('warn')).toContain(
        'The only projects here have a lockfile that Git ignores: api. To scan one, run the scan from inside it.',
      );
    });

    it('says when every project is in a skipped folder', async () => {
      const dir = tempProject();
      addFixture(dir, NPM, 'examples/demo');
      process.chdir(dir);

      expect(await scan()).toBe(false);
      expect(printed('warn')).toContain(
        'The only projects here are in folders that are skipped by name: examples/demo.',
      );
    });
  });

  describe('annotations', () => {
    let stdout: jest.SpyInstance;
    beforeEach(() => {
      stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
      mockApi({ scan: [() => apiError(401, 'unauthorized', 'Invalid API key')] });
    });

    it.each([
      ['warning', false],
      ['error', true],
    ])('are written as a GitHub %s on GitHub Actions', async (command, failOnError) => {
      process.env.GITHUB_ACTIONS = 'true';
      expect(await scan({ failOnError })).toBe(false);
      expect(stdout).toHaveBeenCalledWith(
        `::${command} title=DepRadar::API key not recognised: check the key passed with --api-key\n`,
      );
    });

    it('are not written elsewhere', async () => {
      await scan();
      expect(stdout).not.toHaveBeenCalledWith(expect.stringContaining('::'));
    });
  });
});

describe('shouldFailOnError', () => {
  const original = process.env.DEPRADAR_FAIL_ON_ERROR;

  afterEach(() => {
    if (original === undefined) delete process.env.DEPRADAR_FAIL_ON_ERROR;
    else process.env.DEPRADAR_FAIL_ON_ERROR = original;
  });

  it('is off by default', () => {
    delete process.env.DEPRADAR_FAIL_ON_ERROR;
    expect(shouldFailOnError({})).toBe(false);
  });

  it('is on with --fail-on-error', () => {
    delete process.env.DEPRADAR_FAIL_ON_ERROR;
    expect(shouldFailOnError({ failOnError: true })).toBe(true);
  });

  it.each(['true', 'TRUE', '1', ' true '])('is on when DEPRADAR_FAIL_ON_ERROR is %p', (value) => {
    process.env.DEPRADAR_FAIL_ON_ERROR = value;
    expect(shouldFailOnError({})).toBe(true);
  });

  it.each(['', 'false', '0', 'yes'])('is off when DEPRADAR_FAIL_ON_ERROR is %p', (value) => {
    process.env.DEPRADAR_FAIL_ON_ERROR = value;
    expect(shouldFailOnError({})).toBe(false);
  });
});
