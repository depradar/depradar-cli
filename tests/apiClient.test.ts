import ApiClient, { DEFAULT_API_URL, DEFAULT_APP_URL } from '../src/libs/apiClient';
import { ComponentType, Ecosystem, RelationshipType, ROOT_COMPONENT_ID } from '@depradar/schema';

const scan = {
  repository: 'example',
  branch: 'main',
  ecosystem: Ecosystem.NPM,
  graph: {
    components: [{ id: 'lodash@4.17.21', name: 'lodash', version: '4.17.21', type: ComponentType.Package }],
    relationships: [{ from: ROOT_COMPONENT_ID, to: 'lodash@4.17.21', type: RelationshipType.Dependency }],
  },
};

function mockFetch(body: unknown, init: ResponseInit = { status: 200 }) {
  const fetchMock = jest.fn().mockResolvedValue(new Response(JSON.stringify(body), init));
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

describe('ApiClient', () => {
  const originalApiUrl = process.env.DEPRADAR_API_URL;
  let info: jest.SpyInstance;

  beforeEach(() => {
    delete process.env.DEPRADAR_API_URL;
    info = jest.spyOn(console, 'info').mockImplementation(() => {});
  });

  afterEach(() => {
    if (originalApiUrl === undefined) delete process.env.DEPRADAR_API_URL;
    else process.env.DEPRADAR_API_URL = originalApiUrl;
    jest.restoreAllMocks();
  });

  it('uploads to the DepRadar API by default', async () => {
    const fetchMock = mockFetch({ message: 'ok' });
    await new ApiClient('key').uploadScanResults(scan);
    expect(fetchMock).toHaveBeenCalledWith(`${DEFAULT_API_URL}/api/snapshot/create`, expect.anything());
  });

  it('uploads to DEPRADAR_API_URL when set', async () => {
    process.env.DEPRADAR_API_URL = 'https://depradar.internal.example/';
    const fetchMock = mockFetch({ message: 'ok' });
    await new ApiClient('key').uploadScanResults(scan);
    expect(fetchMock).toHaveBeenCalledWith('https://depradar.internal.example/api/snapshot/create', expect.anything());
  });

  it('links to the results URL the server returns', async () => {
    mockFetch({ message: 'ok', url: 'https://app.depradar.com/acme/example/main' });
    expect(await new ApiClient('key').uploadScanResults(scan)).toBe(true);
    expect(info).toHaveBeenCalledWith(expect.stringContaining('https://app.depradar.com/acme/example/main'));
  });

  it('falls back to the app when the server returns no link', async () => {
    mockFetch({ message: 'ok' });
    await new ApiClient('key').uploadScanResults(scan);
    expect(info).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`${DEFAULT_APP_URL}$`)));
  });

  it('falls back to DEPRADAR_API_URL for self-hosted installs', async () => {
    process.env.DEPRADAR_API_URL = 'https://depradar.internal.example';
    mockFetch({ message: 'ok' });
    await new ApiClient('key').uploadScanResults(scan);
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/https:\/\/depradar\.internal\.example$/));
  });
});
