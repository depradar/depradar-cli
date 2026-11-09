import path from 'path';
import { scan } from '../src/libs/scan';
import GitHelper from '../src/libs/gitHelper';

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
    jest.spyOn(GitHelper, 'getRepositoryName').mockReturnValue(null);
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: 'key', branch: 'main' });

    expect(ok).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('--repository'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails when the branch name cannot be detected', async () => {
    jest.spyOn(GitHelper, 'getBranchName').mockReturnValue(null);
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: 'key', repository: 'example' });

    expect(ok).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringContaining('--branch'));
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

  it('fails when there is no API key', async () => {
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ apiKey: '', repository: 'example', branch: 'main' });

    expect(ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not upload in dry-run mode', async () => {
    const fetchMock = mockFetch({ message: 'ok' });

    const ok = await scan({ repository: 'example', branch: 'main', dryRun: true });

    expect(ok).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails when there is no lock file', async () => {
    process.chdir(__dirname);

    const ok = await scan({ apiKey: 'key', repository: 'example', branch: 'main' });

    expect(ok).toBe(false);
  });
});
