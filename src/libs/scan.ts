import { LogLevel, Print } from '@/utils/print';
import LockFile from '@/libs/lockFile';
import ApiHelper, { ScanBody } from '@/libs/apiClient';
import { Detection, detectBranch, detectRepository } from '@/libs/repositoryDetection';
import { Ecosystem } from '@depradar/schema';
import { buildTreeFromGraph } from '@/utils/treeBuilder';

export interface ScanOptions {
  apiKey?: string;
  repository?: string;
  branch?: string;
  project?: string;
  dryRun?: boolean;
}

const OVERRIDES = {
  repository: '--repository or set DEPRADAR_REPOSITORY',
  branch: '--branch or set DEPRADAR_BRANCH',
};

/** The value passed on the command line, or the detected one. Logs why when neither is available. */
function resolve(kind: keyof typeof OVERRIDES, given: string | undefined, detect: () => Detection): string | null {
  if (given?.trim()) {
    return given.trim();
  }

  const detected = detect();
  if (detected.value !== null) {
    Print.log(`Using ${kind} ${detected.value} from ${detected.source}`, LogLevel.verbose);
    return detected.value;
  }

  Print.log(`Could not detect the ${kind} name: ${detected.reason}. Pass it with ${OVERRIDES[kind]}.`, LogLevel.error);
  return null;
}

/**
 * The project within a monorepo, from --project or DEPRADAR_PROJECT, or undefined when neither is set. Nested names
 * such as `apps/web` are allowed. An empty DEPRADAR_PROJECT counts as unset, like the other DEPRADAR_ variables, but an
 * empty --project throws, as do names that would give an odd repository path.
 */
function resolveProject(given: string | undefined): string | undefined {
  const [value, source] =
    given !== undefined
      ? [given, '--project']
      : [process.env.DEPRADAR_PROJECT?.trim() || undefined, 'DEPRADAR_PROJECT'];
  if (value === undefined) {
    return undefined;
  }

  const project = value.trim();
  const segments = project.split('/');
  if (segments.some((segment) => !/^[^\s\\:]+$/.test(segment) || segment === '.' || segment === '..')) {
    throw new Error(
      `Invalid project name "${project}" from ${source}. Use a name such as frontend or apps/web, without leading, ` +
        'trailing or repeated slashes, . or .. segments, whitespace, backslashes or colons.',
    );
  }
  Print.log(`Using project ${project} from ${source}`, LogLevel.verbose);
  return project;
}

/**
 * Scans the project in the working directory and uploads the results.
 * @returns false if the scan or upload failed. A rate-limited upload counts as success.
 */
export async function scan(options: ScanOptions): Promise<boolean> {
  try {
    const project = resolveProject(options.project);
    const lockFile = new LockFile();

    if (!lockFile.dependencyGraph) {
      throw new Error('No dependency graph could be constructed from the lock file');
    }

    Print.log('Found dependencies:', LogLevel.info);
    Print.log(buildTreeFromGraph(lockFile.dependencyGraph), LogLevel.info);

    const baseRepository = resolve('repository', options.repository, detectRepository);
    const branch = resolve('branch', options.branch, detectBranch);
    if (!baseRepository || !branch) {
      return false;
    }
    // A colon can't appear in a Git host path, so the result can't match a real repository such as a GitLab subgroup.
    const repository = project ? `${baseRepository}:${project}` : baseRepository;

    const result: ScanBody = {
      repository,
      branch,
      ecosystem: Ecosystem.NPM,
      graph: lockFile.dependencyGraph,
    };

    if (options.dryRun) {
      Print.log(`Dry run: results for ${repository} (${branch}) will not be uploaded`, LogLevel.info);
      return true;
    }

    // Read here rather than as a commander default, which --help would print.
    const apiKey = options.apiKey ?? process.env.DEPRADAR_API_KEY ?? '';
    return await new ApiHelper(apiKey).uploadScanResults(result);
  } catch (error) {
    Print.log(`Scan failed: ${error instanceof Error ? error.message : error}`, LogLevel.error);
    return false;
  }
}
