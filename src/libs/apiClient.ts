import { LogLevel, Print } from '../utils/print';
import { ScanError } from '../utils/failure';
import { isCi } from './ciProviders';
import { z } from 'zod';
import {
  apiErrorSchema,
  ScanErrorCode,
  SnapshotCreateRequest,
  snapshotCreateRequestSchema,
  snapshotCreateResponseSchema,
  SnapshotIssuesResponse,
  snapshotIssuesResponseSchema,
} from '@depradar/schema';
import packageJson from '../../package.json';

/** The ingest request minus `cliVersion`, which the client fills in. */
export type ScanBody = Omit<SnapshotCreateRequest, 'cliVersion'>;

export const DEFAULT_API_URL = 'https://api.depradar.com';
export const DEFAULT_APP_URL = 'https://app.depradar.com';

export const REQUEST_TIMEOUT_MS = 30_000;
export const RETRY_DELAY_MS = 2_000;
const MAX_ATTEMPTS = 2;

/**
 * The request body for a scan, checked against the server's schema so a malformed payload is caught here, with a
 * readable message, rather than as a 400 from the server.
 * @throws ScanError if the body fails validation.
 */
export function buildRequestBody(scan: ScanBody): SnapshotCreateRequest {
  const body: SnapshotCreateRequest = {
    ...scan,
    cliVersion: packageJson.version,
  };

  const validation = snapshotCreateRequestSchema.safeParse(body);
  if (!validation.success) {
    throw new ScanError('Scan results failed validation and were not uploaded', z.prettifyError(validation.error), {
      error: ScanErrorCode.InvalidResults,
      packageManager: scan.packageManager,
    });
  }
  return body;
}

/** A request that failed in a way that may not last. */
export class RetryableError extends Error {}

/** `snapshotId` is missing when the upload wasn't processed, or the server is too old to send it. */
export interface Upload {
  snapshotId?: string;
  unchanged?: boolean;
  rateLimited?: boolean;
}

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
   * Uploads the scan results. A rate-limited upload is not an error: the server received it and DepRadar already
   * has a recent snapshot.
   * @returns what is needed to ask for the snapshot's issues.
   * @throws ScanError if the results could not be uploaded.
   */
  async uploadScanResults(scan: ScanBody): Promise<Upload> {
    const body = buildRequestBody(scan);

    const url = `${this.apiUrl}/v1/snapshots`;
    Print.log({ url, body }, LogLevel.verbose);

    const response = await this.post(url, JSON.stringify(body));

    if (!response.ok) {
      throw await this.rejection(response);
    }

    const result = snapshotCreateResponseSchema.safeParse(await response.json().catch(() => undefined));
    if (result.success && result.data.rateLimited) {
      Print.log(result.data.message, LogLevel.warn);
      return { rateLimited: true };
    }

    const resultsUrl = (result.success && result.data.url) || this.appUrl();
    Print.log(`Scan results uploaded successfully, view them now at ${resultsUrl}`, LogLevel.info);
    return result.success ? { snapshotId: result.data.id, unchanged: result.data.unchanged } : {};
  }

  /**
   * Asks once for the issues in an uploaded snapshot.
   * @throws RetryableError when asking again might work, or ScanError when it won't.
   */
  async getSnapshotIssues(
    snapshotId: string,
    query: Record<string, string>,
    timeoutMs: number,
  ): Promise<SnapshotIssuesResponse> {
    const url = `${this.apiUrl}/v1/snapshots/${encodeURIComponent(snapshotId)}/issues?${new URLSearchParams(query)}`;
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
    const result = snapshotIssuesResponseSchema.safeParse(body);
    if (!result.success) {
      throw new ScanError('the DepRadar API gave an answer this version of the CLI does not understand');
    }
    return result.data;
  }

  /** POSTs the body, retrying once after a network error, timeout or 5xx. Returns the last response. */
  private async post(url: string, body: string): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      let problem: string;
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${this.apiKey}`,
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

  /** Where to send people if the server didn't return a results link. Self-hosted installs serve the app and API from one origin. */
  private appUrl(): string {
    return process.env.DEPRADAR_API_URL ? this.apiUrl : DEFAULT_APP_URL;
  }
}
