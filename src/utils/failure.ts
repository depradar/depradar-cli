import { LogLevel, Print } from './print';
import { isGitHubActions } from '../libs/ciProviders';

/** A failure whose message stands on its own and names the cause, so it is reported without a prefix. */
export class ScanError extends Error {
  constructor(
    message: string,
    /** Printed after the message, but left out of the GitHub annotation. */
    readonly details?: string,
  ) {
    super(message);
    this.name = 'ScanError';
  }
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
