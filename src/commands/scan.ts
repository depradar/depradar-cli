import { Command } from 'commander';
import { ScanOptions, scanExitCode } from '@/libs/scan';

export function scanCommand(): Command {
  return new Command('scan')
    .description('Performs a scan of the repository and uploads the results')
    .option('-k, --api-key <value>', 'Your team API key (defaults to DEPRADAR_API_KEY)')
    .option('-r, --repository <value>', 'The repository path, such as acme/api (detected when omitted)')
    .option('-b, --branch <value>', 'The branch name (detected when omitted)')
    .option(
      '-p, --project <name>',
      'A project within a monorepo, such as frontend, appended to the repository path after a colon (defaults to DEPRADAR_PROJECT)',
    )
    .option('-d, --dry-run', 'Run the scan and print the request body without uploading it')
    .option(
      '--fail-on-error',
      'Exit with code 1 when the scan or upload fails, instead of warning and exiting 0 (defaults to DEPRADAR_FAIL_ON_ERROR)',
    )
    .action(async (options: ScanOptions) => {
      const exitCode = await scanExitCode(options);
      if (exitCode !== 0) {
        process.exitCode = exitCode;
      }
    });
}
