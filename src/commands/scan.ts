import { Command } from 'commander';
import { LogLevel, Print } from '@/utils/print';
import LockFile from '@/libs/lockFile';
import ApiHelper, { ScanBody } from '@/libs/apiClient';
import GitHelper from '@/libs/gitHelper';
import { Ecosystem } from '@depradar/schema';
import { buildTreeFromGraph } from '@/utils/treeBuilder';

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
        const lockFile = new LockFile();

        if (!lockFile.dependencyGraph) {
          throw new Error('No dependency graph could be constructed from the lock file');
        }

        // Print.log('Constructed dependency graph:', LogLevel.verbose);
        // Print.log(graph, LogLevel.verbose);
        Print.log('Found dependencies:', LogLevel.info);
        Print.log(buildTreeFromGraph(lockFile.dependencyGraph), LogLevel.info);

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
          ecosystem: Ecosystem.NPM,
          graph: lockFile.dependencyGraph,
        };

        if (options.dryRun) {
          // Print.log(result, LogLevel.info);
          Print.log('Running in dry-run mode, results will not be uploaded', LogLevel.info);
          return;
        }

        // Upload the results
        const apiHelper = new ApiHelper(options.apiKey);
        await apiHelper.uploadScanResults(result);
      } catch (error) {
        Print.log(`Scan failed: ${error instanceof Error ? error.message : error}`, LogLevel.error);
      }
    });
}
