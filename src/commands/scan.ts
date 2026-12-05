import { Command } from 'commander';
import { scan } from '@/libs/scan';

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
    .option('-d, --dry-run', 'Run the scan without uploading results')
    .action(async (options) => {
      if (!(await scan(options))) {
        process.exitCode = 1;
      }
    });
}
