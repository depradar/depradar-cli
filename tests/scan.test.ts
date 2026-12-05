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
  const originalProject = process.env.DEPRADAR_PROJECT;
  let error: jest.SpyInstance;

  beforeEach(() => {
    delete process.env.DEPRADAR_PROJECT;
    process.chdir(fixture);
    jest.spyOn(console, 'info').mockImplementation(() => {});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    error = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    process.chdir(originalCwd);
    jest.restoreAllMocks();
    if (originalProject === undefined) {
      delete process.env.DEPRADAR_PROJECT;
    } else {
      process.env.DEPRADAR_PROJECT = originalProject;
    }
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
      expect(error).toHaveBeenCalledWith(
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
      expect(error).toHaveBeenCalledWith(expect.stringContaining('Invalid project name "apps//web" from DEPRADAR_PROJECT'));
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  it('fails when there is no lock file', async () => {
    process.chdir(__dirname);

    const ok = await scan({ apiKey: 'key', repository: 'example', branch: 'main' });

    expect(ok).toBe(false);
  });
});
