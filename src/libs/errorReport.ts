import { CiProviderCode, ErrorReportCreateRequest } from '@depradar/schema';
import { askYesNo } from '@/utils/askYesNo';
import { ReportableFailure } from '@/utils/failure';
import { LogLevel, Print } from '@/utils/print';
import { DEFAULT_API_URL, getApiUrl } from './apiClient';
import { detectCiProvider, isCi } from './ciProviders';
import packageJson from '../../package.json';

const DOCS_URL = 'https://www.depradar.com/docs/cli#error-reports';
const REPORT_TIMEOUT_MS = 5_000;

/**
 * What DEPRADAR_ERROR_REPORTS allows: `true` or `1` sends reports without asking, unset asks each time, and any other
 * value never sends or asks.
 */
export function errorReportSetting(env: NodeJS.ProcessEnv): 'always' | 'ask' | 'never' {
  const value = env.DEPRADAR_ERROR_REPORTS?.trim().toLowerCase();
  if (!value) return 'ask';
  return value === 'true' || value === '1' ? 'always' : 'never';
}

function canAsk(): boolean {
  return Boolean(process.stdin.isTTY && process.stdout.isTTY) && !isCi(process.env);
}

function buildReport(failure: ReportableFailure): ErrorReportCreateRequest {
  return {
    ...failure,
    ciProvider: detectCiProvider(process.env)?.code ?? (isCi(process.env) ? CiProviderCode.Other : undefined),
    cliVersion: packageJson.version,
  };
}

/** Every field of the report, because people agree to send exactly what this shows. */
function describeReport(report: ErrorReportCreateRequest): string {
  const lines: [string, string | undefined][] = [
    ['Error', report.error],
    ['Package manager', report.packageManager],
    ['Unsupported package manager', report.unsupportedPackageManager],
    ['CI provider', report.ciProvider],
    ['CLI version', report.cliVersion],
  ];
  return lines.flatMap(([label, value]) => (value === undefined ? [] : [`  ${label}: ${value}`])).join('\n');
}

async function send(report: ErrorReportCreateRequest, apiKey: string): Promise<boolean> {
  try {
    const response = await fetch(`${getApiUrl()}/v1/error-reports`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify(report),
      signal: AbortSignal.timeout(REPORT_TIMEOUT_MS),
    });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Offers to tell DepRadar about a scan that failed before the upload, which the server otherwise never hears of.
 * Nothing is sent unless the user agrees, at the prompt or with DEPRADAR_ERROR_REPORTS. Never throws, and does nothing
 * without an API key or for a self-hosted server.
 */
export async function offerErrorReport(failure: ReportableFailure, apiKey: string): Promise<void> {
  const setting = errorReportSetting(process.env);
  if (!apiKey || setting === 'never' || getApiUrl() !== DEFAULT_API_URL) return;
  if (setting === 'ask' && !canAsk()) return;

  const report = buildReport(failure);
  if (setting === 'ask') {
    Print.log(
      [
        '',
        'Send this error report to DepRadar? It helps us decide what to fix and support next.',
        describeReport(report),
        `It is linked to your team and contains nothing else. Details: ${DOCS_URL}`,
      ].join('\n'),
      LogLevel.info,
    );
    if (!(await askYesNo('Send? (y/n) '))) return;
  } else {
    Print.log(`Sending an error report to DepRadar (DEPRADAR_ERROR_REPORTS is on):\n${describeReport(report)}`);
  }

  Print.log((await send(report, apiKey)) ? 'Error report sent.' : 'The error report could not be sent.', LogLevel.info);
}
