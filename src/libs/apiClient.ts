import { LogLevel, Print } from '../utils/print';
import { z } from 'zod';
import {
  SnapshotCreateRequest,
  snapshotCreateRequestSchema,
  snapshotCreateResponseSchema,
} from '@depradar/schema';
import packageJson from '../../package.json';

/** The ingest request minus `cliVersion`, which the client fills in. */
export type ScanBody = Omit<SnapshotCreateRequest, 'cliVersion'>;

export const DEFAULT_API_URL = 'https://api.depradar.com';
export const DEFAULT_APP_URL = 'https://app.depradar.com';

// The server also returns `url`, a link to the reported branch's results.
// It isn't in the published schema yet, so read it here without requiring it.
const ingestResponseSchema = snapshotCreateResponseSchema.extend({ url: z.url().optional() });

export default class ApiClient {
  private readonly apiUrl = (process.env.DEPRADAR_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');

  constructor(private apiKey: string) {
    if (!this.apiKey) {
      throw Error(
        `No API key provided. Please use the DEPRADAR_API_KEY environment variable or --api-key flag to provide your API key.

Don't have an API key yet? You can get one by signing up at https://depradar.com`,
      );
    }
  }

  async uploadScanResults(scan: ScanBody): Promise<boolean> {
    try {
      const body: SnapshotCreateRequest = {
        ...scan,
        cliVersion: packageJson.version,
      };

      // Catch a malformed payload here, with a readable message, rather than as a 400 from the server.
      const validation = snapshotCreateRequestSchema.safeParse(body);
      if (!validation.success) {
        Print.log('Scan results failed validation and were not uploaded', LogLevel.error);
        Print.log(z.prettifyError(validation.error), LogLevel.error);
        return false;
      }

      const url = `${this.apiUrl}/api/snapshot/create`;
      Print.log('Uploading scan results...', LogLevel.verbose);
      Print.log({ url, body }, LogLevel.verbose);

      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        throw response;
      }

      const result = ingestResponseSchema.safeParse(await response.json().catch(() => undefined));
      if (result.success && result.data.rateLimited) {
        Print.log(result.data.message, LogLevel.warn);
        return true;
      }

      const resultsUrl = (result.success && result.data.url) || this.appUrl();
      Print.log(`Scan results uploaded successfully, view them now at ${resultsUrl}`, LogLevel.info);

      return true;
    } catch (error) {
      Print.log('Failed to upload scan results', LogLevel.error);

      if (error instanceof Response) {
        const result = snapshotCreateResponseSchema.safeParse(await error.json().catch(() => undefined));
        Print.log(
          result.success ? result.data.message : `Unexpected error: ${error.statusText} (${error.status})`,
          LogLevel.error,
        );
      } else {
        Print.log(`Error: ${error}`, LogLevel.error);
      }

      return false;
    }
  }

  /** Where to send people if the server didn't return a results link. Self-hosted installs serve the app and API from one origin. */
  private appUrl(): string {
    return process.env.DEPRADAR_API_URL ? this.apiUrl : DEFAULT_APP_URL;
  }
}
