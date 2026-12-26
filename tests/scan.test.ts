import fs from 'fs';
import os from 'os';
import path from 'path';
import { scan as runScan, ScanOptions, shouldFailOnError } from '../src/libs/scan';
import * as detection from '../src/libs/repositoryDetection';
import { PackageManager, snapshotCreateRequestSchema } from '@depradar/schema';
import { loadFixtures } from './lockFile/fixtures';
import { mockCi } from './mocks/ci';

const fixture = path.join(__dirname, 'fixtures', 'lockfiles', 'basic', 'npm@10.9.4');

const scan = async (options: ScanOptions) => (await runScan(options)).ok;

function mockFetch(body: unknown, init: ResponseInit = { status: 200 }) {
  const fetchMock = jest.fn().mockImplementation(async () => new Response(JSON.stringify(body), init));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe('scan', () => {
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  let info: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    delete process.env.DEPRADAR_PROJECT;
    delete process.env.DEPRADAR_FAIL_ON_ERROR;
    delete process.env.DEPRADAR_FAIL_ON;
    delete process.env.GITHUB_ACTIONS;
    mockCi('true');
    process.chdir(fixture);
    info = jest.spyOn(console, 'info').mockImplementation(() => {});
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    error = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.chdir(originalCwd);
    jest.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  it('fails when the repository name cannot be detected', async () => {
    jest
      .spyOn(detection, 'detectRepository')
      .mockReturnValue({ value: null, reason: 'the Git repository has no remotes' });
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: 'key', branch: 'main' });

    expect(ok).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      'Could not detect the repository name: the Git repository has no remotes. Pass it with --repository or set DEPRADAR_REPOSITORY.',
    );
    expect(error).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports an undetected repository as an error with failOnError', async () => {
    jest
      .spyOn(detection, 'detectRepository')
      .mockReturnValue({ value: null, reason: 'the Git repository has no remotes' });
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: 'key', branch: 'main', failOnError: true });

    expect(ok).toBe(false);
    expect(error).toHaveBeenCalledWith(
      'Could not detect the repository name: the Git repository has no remotes. Pass it with --repository or set DEPRADAR_REPOSITORY.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails when the branch name cannot be detected', async () => {
    jest.spyOn(detection, 'detectBranch').mockReturnValue({ value: null, reason: 'HEAD is detached' });
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: 'key', repository: 'example' });

    expect(ok).toBe(false);
    expect(warn).toHaveBeenCalledWith(
      'Could not detect the branch name: HEAD is detached. Pass it with --branch or set DEPRADAR_BRANCH.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reports an undetected branch as an error with failOnError', async () => {
    jest.spyOn(detection, 'detectBranch').mockReturnValue({ value: null, reason: 'HEAD is detached' });
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: 'key', repository: 'example', failOnError: true });

    expect(ok).toBe(false);
    expect(error).toHaveBeenCalledWith(
      'Could not detect the branch name: HEAD is detached. Pass it with --branch or set DEPRADAR_BRANCH.',
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('succeeds when the upload succeeds', async () => {
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: 'key', repository: 'example', branch: 'main' });

    expect(fetchMock).toHaveBeenCalled();
    expect(ok).toBe(true);
  });

  it('succeeds when the upload is rate limited', async () => {
    mockFetch({ message: 'Rate limited', rateLimited: true });

    const ok = await scan({ apiKey: 'key', repository: 'example', branch: 'main' });

    expect(ok).toBe(true);
  });

  it('fails when the upload is rejected', async () => {
    mockFetch({ error: { code: 'unauthorized', message: 'Invalid API key' } }, { status: 401 });

    const ok = await scan({ apiKey: 'key', repository: 'example', branch: 'main' });

    expect(ok).toBe(false);
    expect(warn).toHaveBeenCalledWith('API key not recognised: check the key passed with --api-key');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('the build continues'));
    expect(error).not.toHaveBeenCalled();
  });

  it('does not mention a build outside CI', async () => {
    mockCi(undefined);
    mockFetch({ error: { code: 'unauthorized', message: 'Invalid API key' } }, { status: 401 });

    expect(await scan({ apiKey: 'key', repository: 'example', branch: 'main' })).toBe(false);
    expect(warn).toHaveBeenCalledWith('Scan results were not uploaded.');
  });

  it('prints what it found and where it goes, not the whole tree', async () => {
    mockFetch({ message: 'ok', url: 'https://app.depradar.com/acme/api/main' });

    expect(await scan({ apiKey: 'key', repository: 'acme/api', branch: 'main' })).toBe(true);
    expect(info.mock.calls.map(([message]) => message)).toEqual([
      'Found 25 packages (10 direct) in package-lock.json',
      'Uploading results for acme/api (main)',
      'Scan results uploaded successfully, view them now at https://app.depradar.com/acme/api/main',
    ]);
  });

  it('reports a rejected upload as an error with failOnError', async () => {
    mockFetch({ error: { code: 'unauthorized', message: 'Invalid API key' } }, { status: 401 });

    const ok = await scan({ apiKey: 'key', repository: 'example', branch: 'main', failOnError: true });

    expect(ok).toBe(false);
    expect(error).toHaveBeenCalledWith('API key not recognised: check the key passed with --api-key');
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('the build continues'));
  });

  it('uses DEPRADAR_API_KEY when no key is passed', async () => {
    process.env.DEPRADAR_API_KEY = 'env-key';
    try {
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ repository: 'example', branch: 'main' })).toBe(true);
      expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer env-key');
    } finally {
      delete process.env.DEPRADAR_API_KEY;
    }
  });

  it('fails when there is no API key', async () => {
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: '', repository: 'example', branch: 'main' });

    expect(ok).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^No API key provided: set the DEPRADAR_API_KEY/));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('uses detected values', async () => {
    jest.spyOn(detection, 'detectRepository').mockReturnValue({ value: 'acme/api', source: 'the Git remote' });
    jest.spyOn(detection, 'detectBranch').mockReturnValue({ value: 'main', source: 'Git' });
    const fetchMock = mockFetch({ message: 'ok' });

    expect(await scan({ apiKey: 'key' })).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ repository: 'acme/api', branch: 'main' });
  });

  it('prefers the values passed in', async () => {
    const detect = jest.spyOn(detection, 'detectRepository');
    const fetchMock = mockFetch({ message: 'ok' });

    expect(await scan({ apiKey: 'key', repository: ' acme/api ', branch: 'main' })).toBe(true);
    expect(detect).not.toHaveBeenCalled();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ repository: 'acme/api' });
  });

  it('does not upload in dry-run mode', async () => {
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ repository: 'example', branch: 'main', dryRun: true });

    expect(ok).toBe(true);
    expect(console.info).toHaveBeenCalledWith('Dry run: results for example (main) will not be uploaded');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('prints the request body in dry-run mode', async () => {
    mockFetch({ message: 'ok' });

    expect(await scan({ repository: 'example', branch: 'main', dryRun: true })).toBe(true);

    const printed = info.mock.calls.map(([message]) => message as string).find((message) => message.startsWith('{'));
    expect(printed).toBeDefined();
    expect(printed).toContain('\n  "repository": "example"');
    const body = snapshotCreateRequestSchema.parse(JSON.parse(printed!));
    expect(body).toMatchObject({ repository: 'example', branch: 'main', ecosystem: 'npm' });
    expect(body.graph.components.length).toBeGreaterThan(0);
  });

  /** The request body a dry run prints, parsed. */
  function printedBody() {
    const printed = info.mock.calls.map(([message]) => message as string).find((message) => message.startsWith('{'));
    return snapshotCreateRequestSchema.parse(JSON.parse(printed!));
  }

  describe('packageManager', () => {
    it.each(loadFixtures('basic').map((f) => [f.label, f] as const))(
      'names the package manager for %s',
      async (_label, lockFileFixture) => {
        process.chdir(lockFileFixture.dir);
        mockFetch({ message: 'ok' });

        expect(await scan({ repository: 'example', branch: 'main', dryRun: true })).toBe(true);
        expect(printedBody().packageManager).toBe(lockFileFixture.manager);
      },
    );

    it('names npm for npm-shrinkwrap.json', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-test-'));
      fs.copyFileSync(path.join(fixture, 'package.json'), path.join(dir, 'package.json'));
      fs.copyFileSync(path.join(fixture, 'package-lock.json'), path.join(dir, 'npm-shrinkwrap.json'));
      process.chdir(dir);
      mockFetch({ message: 'ok' });

      try {
        expect(await scan({ repository: 'example', branch: 'main', dryRun: true })).toBe(true);
        expect(printedBody().packageManager).toBe(PackageManager.Npm);
      } finally {
        process.chdir(originalCwd);
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it('is sent in the upload', async () => {
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ apiKey: 'key', repository: 'example', branch: 'main' })).toBe(true);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ packageManager: 'npm' });
    });
  });

  it('reports a dry-run body that fails validation', async () => {
    const safeParse = snapshotCreateRequestSchema.safeParse.bind(snapshotCreateRequestSchema);
    jest
      .spyOn(snapshotCreateRequestSchema, 'safeParse')
      .mockImplementation((body) => safeParse({ ...(body as object), unexpected: true }));
    const fetchMock = mockFetch({ message: 'ok' });

    expect(await scan({ repository: 'example', branch: 'main', dryRun: true })).toBe(false);

    expect(warn).toHaveBeenCalledWith('Scan results failed validation and were not uploaded');
    expect(info).not.toHaveBeenCalledWith(expect.stringContaining('Dry run'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  describe('project', () => {
    it('appends the project to the repository passed in', async () => {
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ apiKey: 'key', repository: 'acme/api', branch: 'main', project: ' frontend ' })).toBe(true);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ repository: 'acme/api:frontend' });
    });

    it('appends the project to the detected repository', async () => {
      jest.spyOn(detection, 'detectRepository').mockReturnValue({ value: 'acme/api', source: 'the Git remote' });
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ apiKey: 'key', branch: 'main', project: 'frontend' })).toBe(true);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ repository: 'acme/api:frontend' });
    });

    it('allows nested project names', async () => {
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ apiKey: 'key', repository: 'acme/api', branch: 'main', project: 'apps/web' })).toBe(true);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ repository: 'acme/api:apps/web' });
    });

    it('uses DEPRADAR_PROJECT when no project is passed', async () => {
      process.env.DEPRADAR_PROJECT = 'api';
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ apiKey: 'key', repository: 'acme/mono', branch: 'main' })).toBe(true);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ repository: 'acme/mono:api' });
    });

    it('prefers --project over DEPRADAR_PROJECT', async () => {
      process.env.DEPRADAR_PROJECT = 'api';
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ apiKey: 'key', repository: 'acme/mono', branch: 'main', project: 'frontend' })).toBe(true);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ repository: 'acme/mono:frontend' });
    });

    it('does not change the branch', async () => {
      jest.spyOn(detection, 'detectBranch').mockReturnValue({ value: 'feature/x', source: 'Git' });
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ apiKey: 'key', repository: 'acme/api', project: 'frontend' })).toBe(true);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ branch: 'feature/x' });
    });

    it('shows the full repository name in a dry run', async () => {
      mockFetch({ message: 'ok' });

      expect(await scan({ repository: 'acme/api', branch: 'main', project: 'frontend', dryRun: true })).toBe(true);
      expect(console.info).toHaveBeenCalledWith('Dry run: results for acme/api:frontend (main) will not be uploaded');
    });

    it.each([
      ['an empty name', ''],
      ['a blank name', '   '],
      ['a leading slash', '/frontend'],
      ['a trailing slash', 'frontend/'],
      ['an empty segment', 'apps//web'],
      ['a dot segment', 'apps/../web'],
      ['whitespace in a segment', 'apps/ web'],
      ['a backslash', 'apps\\web'],
      ['a colon', 'apps:web'],
    ])('rejects %s', async (_, project) => {
      const fetchMock = mockFetch({ message: 'ok' });

      const ok = await scan({ apiKey: 'key', repository: 'acme/api', branch: 'main', project });

      expect(ok).toBe(false);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining(`Invalid project name "${project.trim()}" from --project`),
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('ignores an empty DEPRADAR_PROJECT', async () => {
      process.env.DEPRADAR_PROJECT = ' ';
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ apiKey: 'key', repository: 'acme/api', branch: 'main' })).toBe(true);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ repository: 'acme/api' });
    });

    it('rejects an invalid DEPRADAR_PROJECT', async () => {
      process.env.DEPRADAR_PROJECT = 'apps//web';
      const fetchMock = mockFetch({ message: 'ok' });

      expect(await scan({ apiKey: 'key', repository: 'acme/api', branch: 'main' })).toBe(false);
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('Invalid project name "apps//web" from DEPRADAR_PROJECT'),
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('reports an invalid project as an error with failOnError', async () => {
      const fetchMock = mockFetch({ message: 'ok' });

      const ok = await scan({
        apiKey: 'key',
        repository: 'acme/api',
        branch: 'main',
        project: 'apps//web',
        failOnError: true,
      });

      expect(ok).toBe(false);
      expect(error).toHaveBeenCalledWith(expect.stringContaining('Invalid project name "apps//web" from --project'));
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('fails when there is no lock file', async () => {
    process.chdir(__dirname);

    const ok = await scan({ apiKey: 'key', repository: 'example', branch: 'main' });

    expect(ok).toBe(false);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^Scan failed: No lock file found/));
  });

  it('reports a missing lock file as an error with failOnError', async () => {
    process.chdir(__dirname);

    const ok = await scan({ apiKey: 'key', repository: 'example', branch: 'main', failOnError: true });

    expect(ok).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/^Scan failed: No lock file found/));
  });

  it('writes a GitHub warning annotation on GitHub Actions', async () => {
    process.env.GITHUB_ACTIONS = 'true';
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mockFetch({ error: { code: 'unauthorized', message: 'Invalid API key' } }, { status: 401 });

    expect(await scan({ apiKey: 'key', repository: 'example', branch: 'main' })).toBe(false);

    expect(stdout).toHaveBeenCalledWith(
      '::warning title=DepRadar::API key not recognised: check the key passed with --api-key\n',
    );
  });

  it('writes a GitHub error annotation on GitHub Actions with failOnError', async () => {
    process.env.GITHUB_ACTIONS = 'true';
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mockFetch({ error: { code: 'unauthorized', message: 'Invalid API key' } }, { status: 401 });

    expect(await scan({ apiKey: 'key', repository: 'example', branch: 'main', failOnError: true })).toBe(false);

    expect(stdout).toHaveBeenCalledWith(
      '::error title=DepRadar::API key not recognised: check the key passed with --api-key\n',
    );
  });

  it('writes no annotation outside GitHub Actions', async () => {
    const stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
    mockFetch({ error: { code: 'unauthorized', message: 'Invalid API key' } }, { status: 401 });

    await scan({ apiKey: 'key', repository: 'example', branch: 'main' });

    expect(stdout).not.toHaveBeenCalledWith(expect.stringContaining('::'));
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
