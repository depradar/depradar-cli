import { gunzipSync } from 'zlib';
import { Ecosystem, ScanCreateRequest } from '@depradar/schema';
import ApiClient, {
  buildProjectRequest,
  buildScanRequest,
  DEFAULT_API_URL,
  REQUEST_TIMEOUT_MS,
  RETRY_DELAY_MS,
} from '../src/libs/apiClient';
import { ScanError } from '../src/utils/failure';
import { mockCi } from './mocks/ci';

const scan: ScanCreateRequest = {
  repository: 'example',
  branch: 'main',
  cliVersion: '0.0.0-test',
  ecosystems: [Ecosystem.NPM],
  partial: false,
  projects: [{ path: '.', packageCount: 1, graphs: [{ ecosystem: Ecosystem.NPM, hash: 'a'.repeat(64) }] }],
  skippedPaths: [],
};
const answer = { id: 'scan/1', url: 'https://app.depradar.com/acme/example/main', projects: [] };
const project = {
  path: '.',
  graphs: [
    {
      ecosystem: Ecosystem.NPM,
      runtimes: [],
      knows: { direct: true, links: true, devDependencies: true, complete: true },
      packages: [{ id: 'a@1', name: 'a', version: '1' }],
      relationships: [],
      unresolved: [],
    },
  ],
};

function mockFetch(body: unknown, init: ResponseInit = { status: 200 }) {
  const fetchMock = jest.fn().mockImplementation(async () => new Response(JSON.stringify(body), init));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

/** Mocks fetch with one outcome per call: a response to resolve with, or an error to reject with. */
function mockFetchSequence(...outcomes: (Response | Error)[]) {
  const fetchMock = jest.fn();
  for (const outcome of outcomes) {
    if (outcome instanceof Response) fetchMock.mockResolvedValueOnce(outcome);
    else fetchMock.mockRejectedValueOnce(outcome);
  }
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

const json = (body: unknown, init: ResponseInit = { status: 200 }) => new Response(JSON.stringify(body), init);
const networkError = () =>
  new TypeError('fetch failed', { cause: new Error('getaddrinfo ENOTFOUND api.depradar.com') });
const timeoutError = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError');

/** Starts an upload and moves the clock past the retry delay, giving what it resolved or rejected with. */
async function uploadWithRetry(client = new ApiClient('key')): Promise<unknown> {
  const result = client.startScan(scan).catch((error: unknown) => error);
  await jest.advanceTimersByTimeAsync(RETRY_DELAY_MS);
  return result;
}

describe('ApiClient', () => {
  const originalApiUrl = process.env.DEPRADAR_API_URL;

  beforeEach(() => {
    delete process.env.DEPRADAR_API_URL;
    jest.spyOn(console, 'info').mockImplementation(() => {});
  });

  afterEach(() => {
    if (originalApiUrl === undefined) delete process.env.DEPRADAR_API_URL;
    else process.env.DEPRADAR_API_URL = originalApiUrl;
    jest.restoreAllMocks();
  });

  it('uploads to the DepRadar API by default', async () => {
    const fetchMock = mockFetch(answer);
    await new ApiClient('key').startScan(scan);
    expect(fetchMock).toHaveBeenCalledWith(`${DEFAULT_API_URL}/v1/scans`, expect.anything());
  });

  it('uploads to DEPRADAR_API_URL when set', async () => {
    process.env.DEPRADAR_API_URL = 'https://depradar.internal.example/';
    const fetchMock = mockFetch(answer);
    await new ApiClient('key').startScan(scan);
    expect(fetchMock).toHaveBeenCalledWith('https://depradar.internal.example/v1/scans', expect.anything());
  });

  it('returns what the server says to do', async () => {
    mockFetch(answer);
    expect(await new ApiClient('key').startScan(scan)).toEqual(answer);
  });

  it('fails when the answer makes no sense', async () => {
    mockFetch({ message: 'ok' });
    await expect(new ApiClient('key').startScan(scan)).rejects.toThrow(/does not understand/);
  });

  it('uploads a project compressed, to the scan it belongs to', async () => {
    const fetchMock = mockFetch({ message: 'ok' });
    expect(await new ApiClient('key').uploadProject('scan/1', project)).toEqual({ rateLimited: false });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${DEFAULT_API_URL}/v1/scans/scan%2F1/projects`);
    expect(init.headers['Content-Encoding']).toBe('gzip');
    expect(JSON.parse(gunzipSync(init.body).toString())).toEqual(project);
  });

  it('passes on the message when an upload was rate limited', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockFetch({ message: 'Rate limited', rateLimited: true });
    expect(await new ApiClient('key').uploadProject('1', project)).toEqual({ rateLimited: true });
    expect(warn).toHaveBeenCalledWith('Rate limited');
  });

  it('shows the message from an API error', async () => {
    const fetchMock = mockFetch(
      { error: { code: 'repository_limit_reached', message: 'Your plan allows 3 repositories.' } },
      { status: 403, statusText: 'Forbidden' },
    );
    await expect(new ApiClient('key').startScan(scan)).rejects.toThrow(
      new ScanError('Upload rejected by DepRadar: Your plan allows 3 repositories.'),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to the status for a response that is not an API error', async () => {
    mockFetch({ unexpected: true }, { status: 404, statusText: 'Not Found' });
    await expect(new ApiClient('key').startScan(scan)).rejects.toThrow(
      new ScanError('Upload rejected by DepRadar: the API returned 404 Not Found'),
    );
  });

  it.each([
    ['environment', undefined, 'the DEPRADAR_API_KEY environment variable'],
    ['environment', 'true', 'the DEPRADAR_API_KEY secret'],
    ['option', undefined, 'the key passed with --api-key'],
    ['option', 'true', 'the key passed with --api-key'],
  ] as const)('says where to look for a refused key (%s, CI=%s)', async (source, ci, place) => {
    mockCi(ci);
    const fetchMock = mockFetch({ error: { code: 'unauthorized', message: 'Invalid API key' } }, { status: 401 });
    await expect(new ApiClient('key', source).startScan(scan)).rejects.toThrow(
      new ScanError(`API key not recognised: check ${place}`),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws when there is no API key', () => {
    expect(() => new ApiClient('')).toThrow(ScanError);
    expect(() => new ApiClient('')).toThrow(/^No API key provided: set the DEPRADAR_API_KEY environment variable/);
  });

  it('sets a timeout on the request', async () => {
    const timeout = jest.spyOn(AbortSignal, 'timeout');
    const fetchMock = mockFetch(answer);
    await new ApiClient('key').startScan(scan);
    expect(timeout).toHaveBeenCalledWith(REQUEST_TIMEOUT_MS);
    expect(REQUEST_TIMEOUT_MS).toBe(30_000);
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  describe('retries', () => {
    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    it('retries a 5xx once, after the retry delay', async () => {
      const fetchMock = mockFetchSequence(
        json({ unexpected: true }, { status: 503, statusText: 'Service Unavailable' }),
        json(answer),
      );

      const result = new ApiClient('key').startScan(scan);
      await jest.advanceTimersByTimeAsync(RETRY_DELAY_MS - 1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);

      expect(await result).toEqual(answer);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('fails when the retry also gets a 5xx', async () => {
      const fetchMock = mockFetch({ unexpected: true }, { status: 502, statusText: 'Bad Gateway' });

      expect(await uploadWithRetry()).toEqual(
        new ScanError('Upload failed: the DepRadar API returned 502 Bad Gateway'),
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('includes the server message for a 5xx API error', async () => {
      mockFetch({ error: { code: 'internal', message: 'Something went wrong' } }, { status: 500, statusText: '' });

      expect(await uploadWithRetry()).toEqual(
        new ScanError('Upload failed: the DepRadar API returned 500: Something went wrong'),
      );
    });

    it('retries a network error', async () => {
      const fetchMock = mockFetchSequence(networkError(), json(answer));

      expect(await uploadWithRetry()).not.toBeInstanceOf(Error);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('fails when the API cannot be reached', async () => {
      const fetchMock = mockFetchSequence(networkError(), networkError());

      expect(await uploadWithRetry()).toEqual(
        new ScanError(
          `Upload failed: could not reach the DepRadar API at ${DEFAULT_API_URL} (getaddrinfo ENOTFOUND api.depradar.com)`,
        ),
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('retries a timeout', async () => {
      const fetchMock = mockFetchSequence(timeoutError(), json(answer));

      expect(await uploadWithRetry()).not.toBeInstanceOf(Error);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('fails when the API does not answer in time', async () => {
      const fetchMock = mockFetchSequence(timeoutError(), timeoutError());

      expect(await uploadWithRetry()).toEqual(
        new ScanError('Upload failed: the DepRadar API did not answer within 30 seconds'),
      );
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it.each([400, 401, 403, 404, 413, 429])('does not retry a %i', async (status) => {
      const fetchMock = mockFetch({ error: { code: 'x', message: 'Rejected' } }, { status });

      expect(await uploadWithRetry()).toBeInstanceOf(ScanError);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});

describe('request bodies', () => {
  it('get the CLI version', () => {
    expect(buildScanRequest({ ...scan }).cliVersion).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('throw a ScanError with the validation details', () => {
    const error = (() => {
      try {
        return buildScanRequest({ ...scan, branch: '' });
      } catch (caught) {
        return caught;
      }
    })();
    expect(error).toBeInstanceOf(ScanError);
    expect((error as ScanError).message).toBe('Scan results failed validation and were not uploaded');
    expect((error as ScanError).details).toContain('branch');
    expect(() => buildProjectRequest({ path: '/abs', graphs: project.graphs })).toThrow(ScanError);
  });
});
