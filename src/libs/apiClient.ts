import { LogLevel, Print } from '../utils/print';
import { ScanError } from '../utils/failure';
import { isCi } from './ciProviders';
import { gzipSync } from 'zlib';
import { z } from 'zod';
import {
  apiErrorSchema,
  ScanCreateRequest,
  scanCreateRequestSchema,
  ScanCreateResponse,
  scanCreateResponseSchema,
  ScanErrorCode,
  ScanIssuesResponse,
  scanIssuesResponseSchema,
  ScanProjectRequest,
  scanProjectRequestSchema,
  scanProjectResponseSchema,
  ScanUpdateRequest,
} from '@depradar/schema';
import packageJson from '../../package.json';

export const DEFAULT_API_URL = 'https://api.depradar.com';

export const REQUEST_TIMEOUT_MS = 30_000;
export const RETRY_DELAY_MS = 2_000;
const MAX_ATTEMPTS = 2;

/**
 * Checks a request against the server's schema, so a malformed one is caught here, with a readable message, rather than
 * as a 400 from the server.
 * @throws ScanError if it fails validation.
 */
function checked<T>(schema: z.ZodType<T>, body: T): T {
  const validation = schema.safeParse(body);
  if (!validation.success) {
    throw new ScanError('Scan results failed validation and were not uploaded', z.prettifyError(validation.error), {
      error: ScanErrorCode.InvalidResults,
    });
  }
  return body;
}

export function buildScanRequest(scan: Omit<ScanCreateRequest, 'cliVersion'>): ScanCreateRequest {
  return checked(scanCreateRequestSchema, { ...scan, cliVersion: packageJson.version });
}

export function buildProjectRequest(project: ScanProjectRequest): ScanProjectRequest {
  return checked(scanProjectRequestSchema, project);
}

/** A request that failed in a way that may not last. */
export class RetryableError extends Error {}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isTimeout(error: unknown): boolean {
  return (error as { name?: unknown } | null)?.name === 'TimeoutError';
}

/** What went wrong with a request that threw, for messages. fetch hides the network error in `cause`. */
function describeRequestError(error: unknown, apiUrl: string): string {
  if (isTimeout(error)) {
    return `the DepRadar API did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds`;
  }
  const cause = (error as { cause?: unknown } | null)?.cause;
  const detail = cause instanceof Error ? cause.message : error instanceof Error ? error.message : String(error);
  return `could not reach the DepRadar API at ${apiUrl} (${detail})`;
}

function describeStatus(response: Response): string {
  return `${response.status} ${response.statusText}`.trim();
}

/** The API to send to, without a trailing slash. */
export function getApiUrl(): string {
  return (process.env.DEPRADAR_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');
}

export default class ApiClient {
  private readonly apiUrl = getApiUrl();

  constructor(
    private apiKey: string,
    /** Where the key came from, so that a refused key is reported against the right place. */
    private keySource: 'environment' | 'option' = 'environment',
  ) {
    if (!this.apiKey) {
      throw new ScanError(
        'No API key provided: set the DEPRADAR_API_KEY environment variable or pass --api-key. ' +
          "Don't have an API key yet? Sign up at https://www.depradar.com",
      );
    }
  }

  /**
   * Tells DepRadar which projects were found.
   * @returns the scan's id, the link to its results, and what to do about each project.
   * @throws ScanError if DepRadar couldn't be reached or refused the scan.
   */
  async startScan(body: ScanCreateRequest): Promise<ScanCreateResponse> {
    const url = `${this.apiUrl}/v1/scans`;
    Print.log({ url, body }, LogLevel.verbose);

    const response = await this.send('POST', url, JSON.stringify(body));
    if (!response.ok) throw await this.rejection(response);

    const result = scanCreateResponseSchema.safeParse(await response.json().catch(() => undefined));
    if (!result.success) {
      throw new ScanError('Upload failed: the DepRadar API gave an answer this version of the CLI does not understand');
    }
    return result.data;
  }

  /**
   * Uploads the packages of one project of a scan. A rate-limited upload is not an error: the server received it and
   * DepRadar already has recent results.
   * @throws ScanError if it could not be uploaded.
   */
  async uploadProject(scanId: string, body: ScanProjectRequest): Promise<{ rateLimited: boolean }> {
    const url = `${this.apiUrl}/v1/scans/${encodeURIComponent(scanId)}/projects`;
    Print.log({ url, body }, LogLevel.verbose);

    const response = await this.send('POST', url, gzipSync(JSON.stringify(body)), { 'Content-Encoding': 'gzip' });
    if (!response.ok) throw await this.rejection(response);

    const result = scanProjectResponseSchema.safeParse(await response.json().catch(() => undefined));
    if (result.success && result.data.rateLimited) {
      Print.log(result.data.message, LogLevel.warn);
      return { rateLimited: true };
    }
    return { rateLimited: false };
  }

  /**
   * Tells DepRadar that nothing more will arrive for a scan, so it doesn't wait for a project that couldn't be uploaded.
   * @throws ScanError if it could not be told.
   */
  async finishScan(scanId: string): Promise<void> {
    const url = `${this.apiUrl}/v1/scans/${encodeURIComponent(scanId)}`;
    const body: ScanUpdateRequest = { finished: true };
    Print.log({ url, body }, LogLevel.verbose);

    const response = await this.send('PATCH', url, JSON.stringify(body));
    if (!response.ok) throw await this.rejection(response);
  }

  /**
   * Asks once for the issues in a scan.
   * @throws RetryableError when asking again might work, or ScanError when it won't.
   */
  async getScanIssues(scanId: string, query: Record<string, string>, timeoutMs: number): Promise<ScanIssuesResponse> {
    const url = `${this.apiUrl}/v1/scans/${encodeURIComponent(scanId)}/issues?${new URLSearchParams(query)}`;
    Print.log({ url }, LogLevel.verbose);

    let response: Response;
    let body: unknown;
    try {
      response = await fetch(url, {
        headers: { Authorization: `Bearer ${this.apiKey}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      body = parseJson(text);
    } catch (error) {
      throw new RetryableError(
        isTimeout(error) ? 'the DepRadar API did not answer in time' : describeRequestError(error, this.apiUrl),
      );
    }

    if (response.status >= 500) throw new RetryableError(`the DepRadar API returned ${describeStatus(response)}`);
    if (!response.ok) {
      const error = apiErrorSchema.safeParse(body);
      throw new ScanError(
        error.success ? error.data.error.message : `the DepRadar API returned ${describeStatus(response)}`,
      );
    }
    const result = scanIssuesResponseSchema.safeParse(body);
    if (!result.success) {
      throw new ScanError('the DepRadar API gave an answer this version of the CLI does not understand');
    }
    return result.data;
  }

  /** Sends the body, retrying once after a network error, timeout or 5xx. Returns the last response. */
  private async send(
    method: 'POST' | 'PATCH',
    url: string,
    body: string | Uint8Array<ArrayBuffer>,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let problem: string;
      try {
        const response = await fetch(url, {
          method,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
            ...headers,
          },
          body,
          // Also bounds reading the response body, which uses the same signal.
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (response.status < 500 || attempt === MAX_ATTEMPTS) {
          return response;
        }
        problem = `the DepRadar API returned ${describeStatus(response)}`;
        await response.body?.cancel().catch(() => {});
      } catch (error) {
        if (attempt === MAX_ATTEMPTS) {
          throw new ScanError(`Upload failed: ${describeRequestError(error, this.apiUrl)}`);
        }
        problem = describeRequestError(error, this.apiUrl);
      }

      Print.log(`Upload failed: ${problem}. Retrying in ${RETRY_DELAY_MS / 1000} seconds...`, LogLevel.info);
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }

  private async rejection(response: Response): Promise<ScanError> {
    if (response.status === 401) {
      return new ScanError(`API key not recognised: check ${this.describeKeySource()}`);
    }

    const error = apiErrorSchema.safeParse(await response.json().catch(() => undefined));
    const serverMessage = error.success ? error.data.error.message : undefined;

    if (response.status >= 500) {
      return new ScanError(
        `Upload failed: the DepRadar API returned ${describeStatus(response)}${serverMessage ? `: ${serverMessage}` : ''}`,
      );
    }
    return new ScanError(
      `Upload rejected by DepRadar: ${serverMessage ?? `the API returned ${describeStatus(response)}`}`,
    );
  }

  private describeKeySource(): string {
    if (this.keySource === 'option') {
      return 'the key passed with --api-key';
    }
    return `the DEPRADAR_API_KEY ${isCi(process.env) ? 'secret' : 'environment variable'}`;
  }
}
