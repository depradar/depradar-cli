import { LogLevel, Print } from '@/utils/print';
import LockFile from '@/libs/lockFile';
import ApiHelper, { buildRequestBody, ScanBody } from '@/libs/apiClient';
import { Detection, detectBranch, detectRepository } from '@/libs/repositoryDetection';
import { isCi } from '@/libs/ciProviders';
import { offerErrorReport } from '@/libs/errorReport';
import { ComponentType, DependencyGraph, Ecosystem, ROOT_COMPONENT_ID, ScanErrorCode } from '@depradar/schema';
import { checkVulnerabilities, resolveGate, VulnerabilityGate } from '@/libs/vulnerabilityGate';
import { ReportableFailure, reportableFailure, reportFailure, ScanError, UsageError } from '@/utils/failure';

export interface ScanOptions {
  apiKey?: string;
  repository?: string;
  branch?: string;
  project?: string;
  dryRun?: boolean;
  failOnError?: boolean;
  failOn?: string;
  failOnExisting?: boolean;
}

/** Whether a failed scan should fail the build, from --fail-on-error or DEPRADAR_FAIL_ON_ERROR (`true` or `1`). */
export function shouldFailOnError(options: Pick<ScanOptions, 'failOnError'>): boolean {
  if (options.failOnError) {
    return true;
  }
  const value = process.env.DEPRADAR_FAIL_ON_ERROR?.trim().toLowerCase();
  return value === 'true' || value === '1';
}

const OVERRIDES = {
  repository: '--repository or set DEPRADAR_REPOSITORY',
  branch: '--branch or set DEPRADAR_BRANCH',
};

/** The value passed on the command line, or the detected one. A ScanError says why when neither is available. */
function resolve(kind: keyof typeof OVERRIDES, given: string | undefined, detect: () => Detection): string | ScanError {
  if (given?.trim()) {
    return given.trim();
  }

  const detected = detect();
  if (detected.value !== null) {
    Print.log(`Using ${kind} ${detected.value} from ${detected.source}`, LogLevel.verbose);
    return detected.value;
  }

  return new ScanError(`Could not detect the ${kind} name: ${detected.reason}. Pass it with ${OVERRIDES[kind]}.`);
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
    throw new UsageError(
      `Invalid project name "${project}" from ${source}. Use a name such as frontend or apps/web, without leading, ` +
        'trailing or repeated slashes, . or .. segments, whitespace, backslashes or colons.',
    );
  }
  Print.log(`Using project ${project} from ${source}`, LogLevel.verbose);
  return project;
}

/** How many packages the lock file holds, leaving out the Node.js version the graph also carries. */
function describePackages({ components, relationships }: DependencyGraph): string {
  const packages = new Set(components.filter(({ type }) => type === ComponentType.Package).map(({ id }) => id));
  const direct = new Set(
    relationships.filter(({ from, to }) => from === ROOT_COMPONENT_ID && packages.has(to)).map(({ to }) => to),
  );
  return `${packages.size} ${packages.size === 1 ? 'package' : 'packages'} (${direct.size} direct)`;
}

/**
 * Scans the project in the working directory and uploads the results. Failures are reported as warnings, or as
 * errors with --fail-on-error. After one that kept the scan from being uploaded, offers to send an error report.
 * With --fail-on, then waits for DepRadar to check the packages and fails on the issues it covers.
 * @returns whether the scan and upload succeeded (a rate-limited upload counts as success), and the process exit
 * code. It is 1 when --fail-on finds issues or its value is wrong, or when the scan or that check couldn't be done and
 * --fail-on-error or DEPRADAR_FAIL_ON_ERROR is set.
 */
export async function scan(options: ScanOptions): Promise<{ ok: boolean; exitCode: number }> {
  const failOnError = shouldFailOnError(options);
  // Read here rather than as a commander default, which --help would print.
  const apiKey = options.apiKey ?? process.env.DEPRADAR_API_KEY ?? '';
  let gate: VulnerabilityGate | undefined;
  try {
    gate = resolveGate(options);
  } catch (error) {
    // Never a warning: a mistyped --fail-on would otherwise look like a build that passed it.
    reportFailure(error instanceof Error ? error.message : String(error), true);
    return { ok: false, exitCode: 1 };
  }

  const { ok, failure, gateResult } = await run(options, apiKey, failOnError, gate);
  if (!ok && !failOnError) {
    Print.log(
      isCi(process.env)
        ? 'Scan results were not uploaded; the build continues. Pass --fail-on-error or set DEPRADAR_FAIL_ON_ERROR=true to fail it instead.'
        : 'Scan results were not uploaded.',
      LogLevel.warn,
    );
    if (gate) Print.log('Vulnerabilities were not checked, so --fail-on had no effect.', LogLevel.warn);
  }
  if (failure && !options.dryRun) {
    await offerErrorReport(failure, apiKey);
  }
  const failed = gateResult === 'failed' || (failOnError && (!ok || gateResult === 'unavailable'));
  return { ok, exitCode: failed ? 1 : 0 };
}

/** `failure` is set when the scan failed in a way that is worth an error report. */
type Outcome = {
  ok: boolean;
  failure?: ReportableFailure;
  gateResult?: Awaited<ReturnType<typeof checkVulnerabilities>>;
};

async function run(
  options: ScanOptions,
  apiKey: string,
  failOnError: boolean,
  gate: VulnerabilityGate | undefined,
): Promise<Outcome> {
  try {
    const project = resolveProject(options.project);
    const lockFile = new LockFile();

    if (!lockFile.dependencyGraph) {
      throw new Error('No dependency graph could be constructed from the lock file');
    }

    Print.log(`Found ${describePackages(lockFile.dependencyGraph)} in ${lockFile.lockFileType}`, LogLevel.info);

    // Both are resolved before failing, so a run that detects neither reports both.
    const baseRepository = resolve('repository', options.repository, detectRepository);
    const branch = resolve('branch', options.branch, detectBranch);
    if (typeof baseRepository !== 'string' || typeof branch !== 'string') {
      for (const value of [baseRepository, branch]) {
        if (value instanceof ScanError) reportFailure(value.message, failOnError);
      }
      const error =
        typeof baseRepository === 'string' ? ScanErrorCode.BranchNotDetected : ScanErrorCode.RepositoryNotDetected;
      return { ok: false, failure: { error, packageManager: lockFile.packageManager } };
    }
    // A colon can't appear in a Git host path, so the result can't match a real repository such as a GitLab subgroup.
    const repository = project ? `${baseRepository}:${project}` : baseRepository;

    const result: ScanBody = {
      repository,
      branch,
      ecosystem: Ecosystem.NPM,
      packageManager: lockFile.packageManager,
      graph: lockFile.dependencyGraph,
    };

    if (options.dryRun) {
      const body = buildRequestBody(result);
      Print.log(`Dry run: results for ${repository} (${branch}) will not be uploaded`, LogLevel.info);
      Print.log(body, LogLevel.info);
      if (gate) Print.log('Dry run: vulnerabilities are not checked, so --fail-on has no effect', LogLevel.info);
      return { ok: true };
    }

    const client = new ApiHelper(apiKey, options.apiKey === undefined ? 'environment' : 'option');
    Print.log(`Uploading results for ${repository} (${branch})`, LogLevel.info);
    const upload = await client.uploadScanResults(result);
    return { ok: true, gateResult: gate && (await checkVulnerabilities(client, upload, gate, failOnError)) };
  } catch (error) {
    if (error instanceof ScanError) {
      reportFailure(error.message, failOnError, error.details);
    } else {
      reportFailure(`Scan failed: ${error instanceof Error ? error.message : error}`, failOnError);
    }
    return { ok: false, failure: reportableFailure(error) };
  }
}
