import { LogLevel, Print } from '@/utils/print';
import LockFile from '@/libs/lockFile';
import ApiHelper, { ScanBody } from '@/libs/apiClient';
import GitHelper from '@/libs/gitHelper';
import { Ecosystem } from '@depradar/schema';
import { buildTreeFromGraph } from '@/utils/treeBuilder';

export interface ScanOptions {
  apiKey?: string;
  repository?: string;
  branch?: string;
  dryRun?: boolean;
}

/**
 * Scans the project in the working directory and uploads the results.
 * @returns false if the scan or upload failed. A rate-limited upload counts as success.
 */
export async function scan(options: ScanOptions): Promise<boolean> {
  try {
    const lockFile = new LockFile();

    if (!lockFile.dependencyGraph) {
      throw new Error('No dependency graph could be constructed from the lock file');
    }

    Print.log('Found dependencies:', LogLevel.info);
    Print.log(buildTreeFromGraph(lockFile.dependencyGraph), LogLevel.info);

    const repository = options.repository || GitHelper.getRepositoryName();
    const branch = options.branch || GitHelper.getBranchName();

    if (!repository) {
      Print.log('Could not detect the repository name. Pass it with --repository.', LogLevel.error);
    }
    if (!branch) {
      Print.log('Could not detect the branch name. Pass it with --branch.', LogLevel.error);
    }
    if (!repository || !branch) {
      return false;
    }

    const result: ScanBody = {
      repository,
      branch,
      ecosystem: Ecosystem.NPM,
      graph: lockFile.dependencyGraph,
    };

    if (options.dryRun) {
      Print.log('Running in dry-run mode, results will not be uploaded', LogLevel.info);
      return true;
    }

    return await new ApiHelper(options.apiKey ?? '').uploadScanResults(result);
  } catch (error) {
    Print.log(`Scan failed: ${error instanceof Error ? error.message : error}`, LogLevel.error);
    return false;
  }
}
