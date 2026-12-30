import { gunzipSync } from 'zlib';
import { ProjectAction, scanCreateRequestSchema, scanProjectRequestSchema } from '@depradar/schema';

export const json = (body: unknown, init: ResponseInit = { status: 200 }) => new Response(JSON.stringify(body), init);
export const apiError = (status: number, code: string, message: string) =>
  json({ error: { code, message } }, { status });

export const RESULTS_URL = 'https://app.depradar.com/acme/acme:api/main';

export type Answer = () => Response | Error;

interface Answers {
  /** What to do about each project, by path. Everything else is uploaded. */
  actions?: Record<string, ProjectAction>;
  /** Answers to `POST /v1/scans` in turn, the last one repeating, instead of accepting the scan. */
  scan?: Answer[];
  /** Answers to `POST /v1/scans/{id}/projects` in turn, the last one repeating. */
  upload?: Answer[];
  /** Answers to `PATCH /v1/scans/{id}` in turn, the last one repeating. */
  finish?: Answer[];
  /** Answers to `GET /v1/scans/{id}/issues` in turn, the last one repeating. */
  issues?: Answer[];
}

/** Stands in for the DepRadar API, answering by URL, and keeps what it was sent. */
export function mockApi({ actions = {}, scan, upload, finish, issues }: Answers = {}) {
  const calls = { scan: 0, upload: 0, finish: 0, issues: 0 };
  const next = (kind: keyof typeof calls, answers: Answer[] | undefined, fallback: Answer) => {
    const answer = answers?.[Math.min(calls[kind], answers.length - 1)] ?? fallback;
    calls[kind]++;
    return answer();
  };

  const fetchMock = jest.fn(async (input: string, init: RequestInit = {}) => {
    const { pathname } = new URL(input);
    const outcome = pathname.endsWith('/issues')
      ? next('issues', issues, () => json({}, { status: 500 }))
      : pathname.endsWith('/projects')
        ? next('upload', upload, () => json({ message: 'ok' }))
        : init.method === 'PATCH'
          ? next('finish', finish, () => json({ message: 'ok' }))
          : next('scan', scan, () => {
              const { projects } = scanCreateRequestSchema.parse(JSON.parse(init.body as string));
              return json({
                id: 'scan-1',
                url: RESULTS_URL,
                projects: projects.map(({ path }) => ({ path, action: actions[path] ?? ProjectAction.Upload })),
              });
            });
    if (!(outcome instanceof Response)) throw outcome;
    return outcome;
  });
  global.fetch = fetchMock as unknown as typeof fetch;

  const sentTo = (ending: RegExp) => fetchMock.mock.calls.filter(([url]) => ending.test(new URL(url).pathname));
  return {
    fetchMock,
    /** The body of the last `POST /v1/scans`. */
    scan: () => scanCreateRequestSchema.parse(JSON.parse(sentTo(/\/v1\/scans$/).at(-1)![1]!.body as string)),
    uploads: () =>
      sentTo(/\/projects$/).map(([, init]) =>
        scanProjectRequestSchema.parse(JSON.parse(gunzipSync(init!.body as Uint8Array).toString())),
      ),
    /** What each `PATCH` was sent to, and its body. */
    finished: () =>
      fetchMock.mock.calls
        .filter(([, init]) => init?.method === 'PATCH')
        .map(([url, init]) => [new URL(url).pathname, JSON.parse(init!.body as string)]),
    issueUrls: () => sentTo(/\/issues$/).map(([url]) => new URL(url)),
  };
}
