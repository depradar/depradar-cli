import { PackageManager, ScanErrorCode, UnsupportedPackageManager } from '@depradar/schema';
import { LogLevel, Print } from './print';
import { isGitHubActions } from '../libs/ciProviders';

/** What an error report says about a failure. Fixed codes only, never text from the project. */
export interface ReportableFailure {
  error: ScanErrorCode;
  packageManager?: PackageManager;
  unsupportedPackageManager?: UnsupportedPackageManager;
}

/** A failure whose message stands on its own and names the cause, so it is reported without a prefix. */
export class ScanError extends Error {
  constructor(
    message: string,
    /** Printed after the message, but left out of the GitHub annotation. */
    readonly details?: string,
    /** Set when the failure is one to offer an error report for. The server already knows about refused uploads. */
    readonly failure?: ReportableFailure,
  ) {
    super(message);
    this.name = 'ScanError';
  }
}

/** A lock file that is missing or can't be read. */
export class LockFileError extends Error {
  constructor(
    message: string,
    readonly failure: ReportableFailure,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'LockFileError';
  }
}

/** A mistake in how the command was called, which there is nothing to report about. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

/** What to report about an error, or undefined when there is nothing DepRadar could learn from it. */
export function reportableFailure(error: unknown): ReportableFailure | undefined {
  if (error instanceof ScanError || error instanceof LockFileError) return error.failure;
  if (error instanceof UsageError) return undefined;
  return { error: ScanErrorCode.Unexpected };
}

/** Escapes the message part of a GitHub workflow command, which ends at the first newline. */
export function escapeWorkflowCommandData(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

export function workflowCommand(command: 'warning' | 'error', message: string): string {
  return `::${command} title=DepRadar::${escapeWorkflowCommandData(message)}`;
}

/**
 * Reports a failure as a warning, or as an error when the build should fail on it. On GitHub Actions it is also
 * written as a workflow command, so it shows on the run summary rather than only in the step log.
 */
export function reportFailure(message: string, failOnError: boolean, details?: string): void {
  const level = failOnError ? LogLevel.error : LogLevel.warn;
  Print.log(message, level);
  if (details) {
    Print.log(details, level);
  }

  if (isGitHubActions(process.env)) {
    // Workflow commands are read from stdout whatever the log level.
    process.stdout.write(`${workflowCommand(failOnError ? 'error' : 'warning', message)}\n`);
  }
}
