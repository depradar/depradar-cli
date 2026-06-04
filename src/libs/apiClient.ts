import { LogLevel, Print } from '../utils/print';
import { DependencyGraph, Ecosystem } from './types';
import packageJson from '../../package.json';

export type ScanBody = {
  repository: string;
  branch: string;
  ecosystem: Ecosystem;
  graph: DependencyGraph;
  cliVersion?: string;
};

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

  async uploadScanResults(body: ScanBody): Promise<boolean> {
    try {
      body = {
        ...body,
        cliVersion: packageJson.version,
      };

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

      Print.log(`Scan results uploaded successfully, view them now at ${this.baseUrl}/dashboard`, LogLevel.info);

      return true;
    } catch (error) {
      Print.log('Failed to upload scan results', LogLevel.error);

      if (error instanceof Response) {
        const body = await error.json();
        Print.log(body.message || `Unexpected error: ${error.statusText} (${error.status})`, LogLevel.error);
      } else {
        Print.log(`Error: ${error}`, LogLevel.error);
      }

      return false;
    }
  }
}
