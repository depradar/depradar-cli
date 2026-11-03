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

export default class ApiClient {
  private readonly baseUrl = process.env.DEPRADAR_API_URL || 'https://depradar.dev';

  constructor(private apiKey: string) {
    if (!this.apiKey) {
      throw Error(
        `No API key provided. Please use the DEPRADAR_API_KEY environment variable or --api-key flag to provide your API key.

Don't have an API key yet? You can get one by signing up at https://depradar.dev`,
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

      const url = `${this.baseUrl}/api/snapshot/create`;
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

      const result = snapshotCreateResponseSchema.safeParse(await response.json().catch(() => undefined));
      if (result.success && result.data.rateLimited) {
        Print.log(result.data.message, LogLevel.warn);
        return true;
      }

      Print.log(`Scan results uploaded successfully, view them now at ${this.baseUrl}/dashboard`, LogLevel.info);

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
}
