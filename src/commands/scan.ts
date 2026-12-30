import { Command } from 'commander';
import { ScanOptions, scan } from '@/libs/scan';
import { SEVERITY_THRESHOLDS } from '@/libs/vulnerabilityGate';

export function scanCommand(): Command {
  return new Command('scan')
    .description('Scans every project in the repository and uploads the results')
    .option('-k, --api-key <value>', 'Your team API key (defaults to DEPRADAR_API_KEY)')
    .option('-r, --repository <value>', 'The repository path, such as acme/api (detected when omitted)')
    .option('-b, --branch <value>', 'The branch name (detected when omitted)')
    .option('-e, --exclude <folder...>', 'Folders to leave out of this scan, such as docs')
    .option('-d, --dry-run', 'Run the scan and print what would be uploaded')
    .option(
      '--fail-on-error',
      'Exit with code 1 when the scan or upload fails, instead of warning and exiting 0 (defaults to DEPRADAR_FAIL_ON_ERROR)',
    )
    .option(
      '--fail-on <severity>',
      `Exit with code 1 when the change adds an issue of this severity or above: ${SEVERITY_THRESHOLDS.join(', ')} (defaults to DEPRADAR_FAIL_ON)`,
    )
    .option(
      '--fail-on-existing',
      'With --fail-on, also count issues that were already there (defaults to DEPRADAR_FAIL_ON_EXISTING)',
    )
    .action(async (options: ScanOptions) => {
      const { exitCode } = await scan(options);
      if (exitCode !== 0) {
        process.exitCode = exitCode;
      }
    });
}
