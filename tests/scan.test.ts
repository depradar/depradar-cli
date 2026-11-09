import path from 'path';
import { scan } from '../src/libs/scan';
import * as detection from '../src/libs/repositoryDetection';

const fixture = path.join(__dirname, 'fixtures', 'lockfiles', 'basic', 'npm@10.9.4');

function mockFetch(body: unknown, init: ResponseInit = { status: 200 }) {
  const fetchMock = jest.fn().mockResolvedValue(new Response(JSON.stringify(body), init));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe('scan', () => {
  const originalCwd = process.cwd();
  let error: jest.SpyInstance;

  beforeEach(() => {
    process.chdir(fixture);
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    error = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.chdir(originalCwd);
    jest.restoreAllMocks();
  });

  it('fails when the repository name cannot be detected', async () => {
    jest
      .spyOn(detection, 'detectRepository')
      .mockReturnValue({ value: null, reason: 'the Git repository has no remotes' });
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: 'key', branch: 'main' });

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

  it('fails when there is no lock file', async () => {
    process.chdir(__dirname);

    const ok = await scan({ apiKey: 'key', repository: 'example', branch: 'main' });

    expect(ok).toBe(false);
  });
});
