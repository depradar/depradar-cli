import { execSync } from 'child_process';
import { Print, LogLevel } from '@/utils/print';

class GitHelper {
  /**
   * Get the repository name from the Git configuration.
   * @returns The repository name or null if not found.
   */
  static getRepositoryName(): string | null {
    try {
      const repoUrl = execSync('git config --get remote.origin.url', { encoding: 'utf-8' }).trim();
      // Extract the repository name from the URL (e.g., https://github.com/user/repo.git -> repo)
      const repoNameMatch = repoUrl.match(/([^/]+)\.git$/);
      return repoNameMatch ? repoNameMatch[1] : null;
    } catch (error) {
      Print.log('Failed to detect repository name. Ensure you are in a Git repository.', LogLevel.warn);
      Print.log(String(error), LogLevel.verbose);
      return null;
    }
  }

  /**
   * Get the current branch name from Git.
   * @returns The branch name or null if not found.
   */
  static getBranchName(): string | null {
    try {
      return execSync('git rev-parse --abbrev-ref HEAD', { encoding: 'utf-8' }).trim();
    } catch (error) {
      Print.log('Failed to detect branch name. Ensure you are in a Git repository.', LogLevel.warn);
      Print.log(String(error), LogLevel.verbose);
      return null;
    }
  }
}

export default GitHelper;
