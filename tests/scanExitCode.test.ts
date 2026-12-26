import path from 'path';
import { snapshotCreateRequestSchema } from '@depradar/schema';
import { RETRY_DELAY_MS } from '../src/libs/apiClient';
import { scan, ScanOptions } from '../src/libs/scan';
import * as detection from '../src/libs/repositoryDetection';

const fixture = path.join(__dirname, 'fixtures', 'lockfiles', 'basic', 'npm@10.9.4');

const json = (body: unknown, init: ResponseInit = { status: 200 }) => new Response(JSON.stringify(body), init);

function mockFetch(outcome: () => Response | Error) {
  const fetchMock = jest.fn().mockImplementation(async () => {
    const result = outcome();
    if (!(result instanceof Response)) throw result;
    return result;
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

/** Runs a scan, moving the clock past any retry delay, and returns its exit code. */
async function run(options: ScanOptions): Promise<number> {
  const result = scan(options);
  await jest.advanceTimersByTimeAsync(RETRY_DELAY_MS);
  return (await result).exitCode;
}

const target: ScanOptions = { apiKey: 'key', repository: 'acme/api', branch: 'main' };

interface Failure {
  setup: () => void;
  options: ScanOptions;
  message: string | RegExp;
}

const failures: Record<string, Failure> = {
  'a network error': {
    setup: () => {
      mockFetch(() => new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED 127.0.0.1:443') }));
    },
    options: target,
    message:
      'Upload failed: could not reach the DepRadar API at https://api.depradar.com (connect ECONNREFUSED 127.0.0.1:443)',
  },
  'a timeout': {
    setup: () => {
      mockFetch(() => new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    },
    options: target,
    message: 'Upload failed: the DepRadar API did not answer within 30 seconds',
  },
  'a 5xx': {
    setup: () => {
      mockFetch(() => json({}, { status: 503, statusText: 'Service Unavailable' }));
    },
    options: target,
    message: 'Upload failed: the DepRadar API returned 503 Service Unavailable',
  },
  'a 401': {
    setup: () => {
      mockFetch(() => json({ error: { code: 'unauthorized', message: 'Invalid API key' } }, { status: 401 }));
    },
    options: target,
    message: 'API key not recognised: check the key passed with --api-key',
  },
  'a 403': {
    setup: () => {
      mockFetch(() =>
        json(
          { error: { code: 'branch_limit_reached', message: 'Your plan allows 5 branches per repository.' } },
          { status: 403 },
        ),
      );
    },
    options: target,
    message: 'Upload rejected by DepRadar: Your plan allows 5 branches per repository.',
  },
  'another non-2xx': {
    setup: () => {
      mockFetch(() => json({}, { status: 404, statusText: 'Not Found' }));
    },
    options: target,
    message: 'Upload rejected by DepRadar: the API returned 404 Not Found',
  },
  'a missing API key': {
    setup: () => {
      mockFetch(() => json({ message: 'ok' }));
    },
    options: { repository: 'acme/api', branch: 'main' },
    message: /^No API key provided/,
  },
  'no lock file': {
    setup: () => {
      process.chdir(__dirname);
    },
    options: target,
    message: /^Scan failed: No lock file found/,
  },
  'an undetected repository': {
    setup: () => {
      jest.spyOn(detection, 'detectRepository').mockReturnValue({ value: null, reason: 'no remotes' });
    },
    options: { apiKey: 'key', branch: 'main' },
    message: /^Could not detect the repository name: no remotes/,
  },
  'an undetected branch': {
    setup: () => {
      jest.spyOn(detection, 'detectBranch').mockReturnValue({ value: null, reason: 'HEAD is detached' });
    },
    options: { apiKey: 'key', repository: 'acme/api' },
    message: /^Could not detect the branch name: HEAD is detached/,
  },
  'an invalid --project': {
    setup: () => {},
    options: { ...target, project: 'apps//web' },
    message: /^Scan failed: Invalid project name "apps\/\/web" from --project/,
  },
  'a request body that fails validation': {
    setup: () => {
      const safeParse = snapshotCreateRequestSchema.safeParse.bind(snapshotCreateRequestSchema);
      jest
        .spyOn(snapshotCreateRequestSchema, 'safeParse')
        .mockImplementation((body) => safeParse({ ...(body as object), unexpected: true }));
    },
    options: target,
    message: 'Scan results failed validation and were not uploaded',
  },
};

describe('scan exit code', () => {
  const originalCwd = process.cwd();
  const originalEnv = { ...process.env };
  let stdout: jest.SpyInstance;
  let warn: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    for (const name of ['DEPRADAR_API_KEY', 'DEPRADAR_PROJECT', 'DEPRADAR_FAIL_ON_ERROR', 'DEPRADAR_FAIL_ON', 'GITHUB_ACTIONS']) {
      delete process.env[name];
    }
    process.chdir(fixture);
    jest.spyOn(console, 'info').mockImplementation(() => {});
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    error = jest.spyOn(console, 'error').mockImplementation(() => {});
    stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  describe.each(Object.entries(failures))('on %s', (_, { setup, options, message }) => {
    const matcher = typeof message === 'string' ? message : expect.stringMatching(message);

    it('warns and exits 0 by default', async () => {
      setup();

      expect(await run(options)).toBe(0);
      expect(warn).toHaveBeenCalledWith(matcher);
      expect(error).not.toHaveBeenCalled();
    });

    it('exits 1 with failOnError', async () => {
      setup();

      expect(await run({ ...options, failOnError: true })).toBe(1);
      expect(error).toHaveBeenCalledWith(matcher);
    });

    it.each(['true', '1'])('exits 1 when DEPRADAR_FAIL_ON_ERROR is %s', async (value) => {
      process.env.DEPRADAR_FAIL_ON_ERROR = value;
      setup();

      expect(await run(options)).toBe(1);
      expect(error).toHaveBeenCalledWith(matcher);
    });

    it('writes a warning annotation on GitHub Actions', async () => {
      process.env.GITHUB_ACTIONS = 'true';
      setup();

      expect(await run(options)).toBe(0);
      expect(stdout).toHaveBeenCalledWith(expect.stringMatching(/^::warning title=DepRadar::.+\n$/));
    });

    it('writes an error annotation on GitHub Actions with failOnError', async () => {
      process.env.GITHUB_ACTIONS = 'true';
      setup();

      expect(await run({ ...options, failOnError: true })).toBe(1);
      expect(stdout).toHaveBeenCalledWith(expect.stringMatching(/^::error title=DepRadar::.+\n$/));
    });
  });

  it('retries a 5xx once before giving up', async () => {
    const fetchMock = mockFetch(() => json({}, { status: 502, statusText: 'Bad Gateway' }));

    expect(await run(target)).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('escapes multi-line messages in the annotation', async () => {
    process.env.GITHUB_ACTIONS = 'true';
    process.chdir(__dirname);

    expect(await run(target)).toBe(0);

    const annotation = stdout.mock.calls.map(([line]) => String(line)).find((line) => line.startsWith('::warning'));
    expect(annotation).toMatch(/^::warning title=DepRadar::Scan failed: No lock file found\..*%0A.*\n$/);
    expect(annotation!.slice(0, -1)).not.toContain('\n');
  });

  it('exits 0 after an upload with failOnError', async () => {
    mockFetch(() => json({ message: 'ok' }));

    expect(await run({ ...target, failOnError: true })).toBe(0);
  });

  it('exits 0 when the upload is rate limited, with failOnError', async () => {
    mockFetch(() => json({ message: 'Rate limited', rateLimited: true }));

    expect(await run({ ...target, failOnError: true })).toBe(0);
    expect(warn).toHaveBeenCalledWith('Rate limited');
  });

  it('prints the request body in a dry run without an API key or network call', async () => {
    const fetchMock = mockFetch(() => json({ message: 'ok' }));
    const info = jest.spyOn(console, 'info').mockImplementation(() => {});

    expect(await run({ repository: 'acme/api', branch: 'main', dryRun: true, failOnError: true })).toBe(0);

    expect(fetchMock).not.toHaveBeenCalled();
    const body = info.mock.calls.map(([line]) => String(line)).find((line) => line.startsWith('{'));
    expect(snapshotCreateRequestSchema.parse(JSON.parse(body!))).toMatchObject({ repository: 'acme/api' });
  });
});
