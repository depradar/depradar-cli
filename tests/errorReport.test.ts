import fs from 'fs';
import os from 'os';
import path from 'path';
import { errorReportCreateRequestSchema } from '@depradar/schema';
import { errorReportSetting } from '../src/libs/errorReport';
import { CI_PROVIDERS } from '../src/libs/ciProviders';
import * as detection from '../src/libs/repositoryDetection';
import { scan, ScanOptions } from '../src/libs/scan';
import * as prompt from '../src/utils/askYesNo';
import { mockApi } from './mocks/api';
import { mockCi } from './mocks/ci';

const npmFixture = path.join(__dirname, 'fixtures', 'lockfiles', 'basic', 'npm@10.9.4');
const target: ScanOptions = { apiKey: 'key', repository: 'acme/api', branch: 'main' };

describe('error reports', () => {
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  const originalTty = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY };
  let dir: string;
  let ask: jest.SpyInstance;
  let info: jest.SpyInstance;
  let fetchMock: jest.Mock;

  const setTty = (stdin: boolean, stdout = stdin) => {
    process.stdin.isTTY = stdin;
    process.stdout.isTTY = stdout;
  };
  const printed = () => info.mock.calls.map(([message]) => String(message)).join('\n');
  /** The body of the only request made, checked against the schema the server uses. */
  const sentReport = () => {
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.depradar.com/v1/error-reports');
    expect(init.headers.Authorization).toBe('Bearer key');
    return errorReportCreateRequestSchema.parse(JSON.parse(init.body));
  };

  beforeEach(() => {
    for (const name of ['ERROR_REPORTS', 'API_URL', 'API_KEY', 'FAIL_ON_ERROR']) {
      delete process.env[`DEPRADAR_${name}`];
    }
    delete process.env.GITHUB_ACTIONS;
    mockCi(undefined);
    setTty(true);
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-test-'));
    fs.mkdirSync(path.join(dir, '.git'));
    process.chdir(dir);
    ask = jest.spyOn(prompt, 'askYesNo').mockResolvedValue(true);
    info = jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock = jest.fn(async () => new Response(null, { status: 204 }));
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    process.chdir(originalCwd);
    setTty(originalTty.stdin, originalTty.stdout);
    jest.restoreAllMocks();
    process.env = { ...originalEnv };
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ['true', 'always'],
    [' 1 ', 'always'],
    [undefined, 'ask'],
    ['', 'ask'],
    ['false', 'never'],
    ['0', 'never'],
    ['off', 'never'],
  ])('reads DEPRADAR_ERROR_REPORTS=%p as %s', (value, expected) => {
    expect(errorReportSetting({ DEPRADAR_ERROR_REPORTS: value })).toBe(expected);
  });

  describe('in a terminal', () => {
    it('shows every field it sends before asking', async () => {
      fs.writeFileSync(path.join(dir, 'Cargo.toml'), '');
      ask.mockImplementation(async () => {
        expect(fetchMock).not.toHaveBeenCalled();
        return true;
      });

      expect(await scan(target)).toEqual({ ok: false, exitCode: 0 });

      const report = sentReport();
      expect(report).toMatchObject({ error: 'no_lock_file', unsupportedPackageManager: 'cargo' });
      for (const value of Object.values(report)) expect(printed()).toContain(`: ${value}`);
      expect(printed()).toContain('Error report sent.');
    });

    it('sends nothing when the answer is no', async () => {
      ask.mockResolvedValue(false);

      await scan(target);

      expect(ask).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it.each([
      ['stdin is not a terminal', () => setTty(false, true)],
      ['stdout is not a terminal', () => setTty(true, false)],
      ['it runs in CI', () => mockCi('true')],
      ['there is no API key', () => (target.apiKey = '')],
      ['reports are turned off', () => (process.env.DEPRADAR_ERROR_REPORTS = 'false')],
      ['results go to a self-hosted server', () => (process.env.DEPRADAR_API_URL = 'https://depradar.example.com')],
    ])('neither asks nor sends when %s', async (_label, arrange) => {
      arrange();
      try {
        await scan(target);
      } finally {
        target.apiKey = 'key';
      }

      expect(ask).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does not ask after a dry run or a mistyped option', async () => {
      await scan({ ...target, dryRun: true });
      await scan({ ...target, exclude: ['..'] });

      expect(ask).not.toHaveBeenCalled();
    });

    it('does not ask after a refused upload, which the server already knows about', async () => {
      process.chdir(npmFixture);
      fetchMock.mockImplementation(async () => new Response('{}', { status: 401 }));

      expect((await scan(target)).ok).toBe(false);
      expect(ask).not.toHaveBeenCalled();
    });

    it('does not ask after a successful scan', async () => {
      process.chdir(npmFixture);
      mockApi();

      expect((await scan(target)).ok).toBe(true);
      expect(ask).not.toHaveBeenCalled();
    });

    it.each([
      ['refused', async () => new Response(null, { status: 401 })],
      [
        'lost',
        async () => {
          throw new Error('offline');
        },
      ],
    ])('leaves the exit code alone when the report is %s', async (_label, respond) => {
      fetchMock.mockImplementation(respond);

      expect((await scan(target)).exitCode).toBe(0);
      expect((await scan({ ...target, failOnError: true })).exitCode).toBe(1);
      expect(printed()).toContain('could not be sent');
    });
  });

  describe('with DEPRADAR_ERROR_REPORTS=true', () => {
    beforeEach(() => {
      mockCi('true');
      setTty(false);
      process.env.DEPRADAR_ERROR_REPORTS = 'true';
    });

    it('sends from CI without asking, naming an unlisted provider as other', async () => {
      await scan(target);

      expect(ask).not.toHaveBeenCalled();
      expect(sentReport()).toMatchObject({ error: 'no_lock_file', ciProvider: 'other' });
    });

    it('names the CI provider', async () => {
      const gitLab = CI_PROVIDERS.find(({ name }) => name === 'GitLab CI')!;
      jest.spyOn(gitLab, 'detect').mockReturnValue(true);

      await scan(target);

      expect(sentReport().ciProvider).toBe('gitlab_ci');
    });

    it('sends none for a lock file that cannot be parsed, because the scan says so', async () => {
      fs.writeFileSync(path.join(dir, 'package-lock.json'), '{ "secret": ');
      const api = mockApi();

      await scan(target);

      expect(api.fetchMock).toHaveBeenCalledTimes(1);
      expect(api.scan().projects[0].graphs).toEqual([{ ecosystem: 'npm', error: 'lock_file_unreadable' }]);
      expect(JSON.stringify(api.scan())).not.toContain('secret');
    });

    it.each([
      ['repository_not_detected', { apiKey: 'key', branch: 'main' }],
      ['branch_not_detected', { apiKey: 'key', repository: 'acme/api' }],
    ])('reports %s', async (error, options) => {
      jest.spyOn(detection, 'detectRepository').mockReturnValue({ value: null, reason: 'no remote for acme/secret' });
      jest.spyOn(detection, 'detectBranch').mockReturnValue({ value: null, reason: 'HEAD is detached' });
      process.chdir(npmFixture);

      await scan(options);

      expect(sentReport()).toMatchObject({ error });
      expect(fetchMock.mock.calls[0][1].body).not.toContain('acme');
    });

    it.each([
      ['pyproject.toml', 'python_unknown'],
      ['Cargo.toml', 'cargo'],
      ['build.gradle.kts', 'gradle'],
      ['bun.lockb', 'bun_binary'],
      ['deno.json', 'deno'],
    ])('recognises %s as %s', async (file, unsupportedPackageManager) => {
      fs.writeFileSync(path.join(dir, file), '');

      await scan(target);

      expect(sentReport()).toMatchObject({ unsupportedPackageManager });
    });

    it('names no unsupported package manager for a JavaScript project without a lock file', async () => {
      fs.writeFileSync(path.join(dir, 'package.json'), '{}');
      fs.writeFileSync(path.join(dir, 'requirements.txt'), '');

      await scan(target);

      expect(sentReport().unsupportedPackageManager).toBeUndefined();
    });
  });

  it('rejects free text in every field', () => {
    const report = { error: 'no_lock_file', cliVersion: '1.0.0-beta.1' };
    expect(errorReportCreateRequestSchema.safeParse(report).success).toBe(true);
    for (const extra of [
      { error: 'ENOENT: /home/jane/app' },
      { unsupportedPackageManager: 'my-tool' },
      { ciProvider: 'acme-ci' },
      { cliVersion: 'acme/api' },
      { message: 'anything' },
    ]) {
      expect(errorReportCreateRequestSchema.safeParse({ ...report, ...extra }).success).toBe(false);
    }
  });
});
