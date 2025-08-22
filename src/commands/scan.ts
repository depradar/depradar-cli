import { Command } from 'commander';
import { LogLevel, Print } from '@/utils/print';
import DependencyScanner from '@/utils/dependencyScanner';
import ApiHelper, { ScanBody } from '@/utils/apiHelper';
import GitHelper from '@/utils/gitHelper';

export function scanCommand(): Command {
  return new Command('scan')
    .description('Performs a scan of the repository and uploads the results')
    .option('-k, --api-key <value>', 'Your Teams API key', process.env.DEPRADAR_API_KEY)
    .option('-r, --repository <value>', 'The repository name')
    .option('-b, --branch <value>', 'The branch name')
    .option('-d, --dry-run', 'Run the scan without uploading results')
    .action(async (options) => {
      try {
        // Get the dependencies
        const dependencyScanner = new DependencyScanner();
        const components = dependencyScanner.getDependencies();

        Print.log('Found dependencies:', LogLevel.verbose);
        Print.log(components, LogLevel.verbose);

        // Attempt to automatically get the repository and branch name
        if (!options.repository) {
          options.repository = GitHelper.getRepositoryName();
        }
        if (!options.branch) {
          options.branch = GitHelper.getBranchName();
        }

        if (!options.repository) {
          Print.log('Repository name is required', LogLevel.error);
          return;
        }
        if (!options.branch) {
          Print.log('Branch name is required', LogLevel.error);
          return;
        }

        const result: ScanBody = {
          repository: options.repository,
          branch: options.branch,
          components,
        };

        if (options.dryRun) {
          Print.log(result, LogLevel.info);
          Print.log('Running in dry-run mode, results will not be uploaded', LogLevel.info);
          return;
        }

        // Upload the results
        const apiHelper = new ApiHelper(options.apiKey);
        await apiHelper.uploadScanResults(result);
      } catch (error: any) {
        Print.log(`Scan failed: ${error.message}`, LogLevel.error);
      }
    });
}
