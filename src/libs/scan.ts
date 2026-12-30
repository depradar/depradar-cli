import {
  Ecosystem,
  LanguageGraph,
  MAX_PROJECTS,
  ProjectAction,
  ScanCreateRequest,
  ScanErrorCode,
} from '@depradar/schema';
import ApiClient, { buildProjectRequest, buildScanRequest } from '@/libs/apiClient';
import { detectCiProvider, isCi } from '@/libs/ciProviders';
import { offerErrorReport } from '@/libs/errorReport';
import { hashGraph } from '@/libs/graphHash';
import { LANGUAGES } from '@/libs/languages';
import { missingProjectError } from '@/libs/missingProject';
import { findProjects, FoundProject, FoundProjects } from '@/libs/projects';
import { Detection, detectBranch, detectRepository } from '@/libs/repositoryDetection';
import {
  checkVulnerabilities,
  GateResult,
  reportUnavailable,
  resolveGate,
  VulnerabilityGate,
} from '@/libs/vulnerabilityGate';
import { ReportableFailure, reportableFailure, reportFailure, ScanError } from '@/utils/failure';
import { LogLevel, Print } from '@/utils/print';
import { errorMessage } from '@/utils/errorMessage';
import { displayPath, listFirst } from '@/utils/format';
import { runInPool } from '@/utils/pool';

export interface ScanOptions {
  apiKey?: string;
  repository?: string;
  branch?: string;
  exclude?: string[];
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

/** A project and what was read from it. Has a graph or a failure for each of its languages. */
interface ReadProject {
  path: string;
  /** Such as `npm, Poetry`. */
  label: string;
  graphs: LanguageGraph[];
  failures: { ecosystem: Ecosystem; error: ScanErrorCode }[];
  /** Why each of those couldn't be read, for people. */
  messages: string[];
}

const countOf = (count: number, noun: string) => `${count.toLocaleString('en-GB')} ${noun}${count === 1 ? '' : 's'}`;
const packageCount = (project: ReadProject) => project.graphs.reduce((sum, graph) => sum + graph.packages.length, 0);

/** Reads every language of a project. One that can't be read doesn't stop the others. */
function readProject({ path, dir, languages }: FoundProject): ReadProject {
  const labels: string[] = [];
  const graphs: ReadProject['graphs'] = [];
  const failures: ReadProject['failures'] = [];
  const messages: string[] = [];
  for (const language of languages) {
    try {
      const { graph, label } = language.read(dir);
      graphs.push(graph);
      labels.push(label);
    } catch (error) {
      messages.push(`Could not read ${displayPath(path)}: ${errorMessage(error)}`);
      failures.push({ ecosystem: language.ecosystem, error: ScanErrorCode.LockFileUnreadable });
    }
  }
  return { path, label: labels.join(', '), graphs, failures, messages };
}

/** `rows` as lines with their columns lined up. */
function table(rows: string[][]): string {
  const widths = rows[0]?.map((_, column) => Math.max(...rows.map((row) => row[column].length))) ?? [];
  return rows
    .map((row) => `  ${row.map((cell, column) => cell.padEnd(widths[column])).join('  ')}`.trimEnd())
    .join('\n');
}

const listPaths = (paths: string[]) => listFirst(paths.map(displayPath), 10);

/** Says which projects have packages that can't be checked, because nothing says which version they use. */
function warnAboutUnresolved(projects: ReadProject[]): void {
  for (const project of projects) {
    const names = new Set(project.graphs.flatMap(({ unresolved }) => unresolved.map(({ name }) => name)));
    if (names.size === 0) continue;
    const total = names.size + packageCount(project);
    const advice = LANGUAGES.flatMap(({ ecosystem, versionAdvice }) =>
      versionAdvice && project.graphs.some((graph) => graph.ecosystem === ecosystem && graph.unresolved.length > 0)
        ? [` ${versionAdvice}`]
        : [],
    );
    const [have, them] = names.size === 1 ? ['has', 'it'] : ['have', 'them'];
    Print.log(
      `${displayPath(project.path)}: ${names.size} of ${countOf(total, 'package')} ${have} no exact version, ` +
        `so DepRadar can't check ${them}.${advice.join('')}`,
      LogLevel.warn,
    );
  }
}

interface Result {
  project: ReadProject;
  status: string;
}

/** Folders that weren't scanned, and why. */
type NotScanned = [folders: string, reason: string][];

function printResults(results: Result[], notScanned: NotScanned) {
  if (results.length > 0) {
    Print.log(
      table(
        results.map(({ project, status }) => [
          displayPath(project.path),
          project.label || 'not read',
          countOf(packageCount(project), 'package'),
          status,
        ]),
      ),
      LogLevel.info,
    );
  }
  warnAboutUnresolved(results.map(({ project }) => project));
  if (notScanned.length > 0) {
    Print.log(`Not scanned\n${table(notScanned)}`, LogLevel.info);
  }
}

/** Folders the scan left out on its own, so that nobody takes the results for more than they cover. */
function describeLeftOut(found: FoundProjects): NotScanned {
  const reasons: [string[], string][] = [
    [found.skipped, 'test, example or vendored code'],
    [found.unlocked, 'no lockfile'],
    [found.ignored, 'lockfile ignored by Git'],
    [found.notCheckedOut, 'not checked out, so its last results are kept'],
  ];
  return [
    ...reasons.flatMap(([paths, reason]): NotScanned => (paths.length > 0 ? [[listPaths(paths), reason]] : [])),
    ...found.unsupported.map(({ language, paths }): NotScanned[number] => [
      listPaths(paths),
      `${language}, which DepRadar can't read yet`,
    ]),
  ];
}

/**
 * Scans every project at or below the working directory and uploads the results. Failures are reported as warnings, or
 * as errors with --fail-on-error. After one that kept the scan from starting, offers to send an error report.
 * With --fail-on, then waits for DepRadar to check the packages and fails on the issues it covers.
 * @returns whether everything was read and uploaded (a rate-limited upload counts as success), and the process exit
 * code. It is 1 when --fail-on finds issues or its value is wrong, or when part of the scan or that check couldn't be
 * done and --fail-on-error or DEPRADAR_FAIL_ON_ERROR is set.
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
    reportFailure(errorMessage(error), true);
    return { ok: false, exitCode: 1 };
  }

  const { ok, started, failure, gateResult } = await run(options, apiKey, failOnError, gate);
  if (!ok && !failOnError) {
    const what = started ? 'Part of the scan was not uploaded' : 'Scan results were not uploaded';
    Print.log(
      isCi(process.env)
        ? `${what}; the build continues. Pass --fail-on-error or set DEPRADAR_FAIL_ON_ERROR=true to fail it instead.`
        : `${what}.`,
      LogLevel.warn,
    );
    if (gate && !started) {
      Print.log('Vulnerabilities were not checked, so --fail-on had no effect.', LogLevel.warn);
    }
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
  /** Whether DepRadar accepted the scan, so it knows about anything that went wrong with a project. */
  started: boolean;
  failure?: ReportableFailure;
  gateResult?: GateResult;
};

function buildScan(projects: ReadProject[], found: FoundProjects, repository: string, branch: string) {
  const targetBranch = detectCiProvider(process.env)?.targetBranch?.(process.env);
  const body: Omit<ScanCreateRequest, 'cliVersion'> = {
    repository,
    branch,
    ...(targetBranch && targetBranch !== branch && { targetBranch }),
    ecosystems: LANGUAGES.map(({ ecosystem }) => ecosystem),
    // Folders that don't fit in the list mustn't be taken for deleted ones
    partial: found.partial || found.skipped.length > MAX_PROJECTS,
    projects: projects.map((project) => ({
      path: project.path,
      packageCount: packageCount(project),
      graphs: [
        ...project.graphs.map((graph) => ({ ecosystem: graph.ecosystem, hash: hashGraph(graph) })),
        ...project.failures,
      ],
    })),
    skippedPaths: found.skipped.slice(0, MAX_PROJECTS),
  };
  return buildScanRequest(body);
}

/** Whether DepRadar could be told not to wait for the projects that couldn't be uploaded. */
async function finishScan(client: ApiClient, id: string): Promise<boolean> {
  try {
    await client.finishScan(id);
    return true;
  } catch (error) {
    Print.log(`Could not finish the scan: ${errorMessage(error)}`, LogLevel.verbose);
    return false;
  }
}

/** Why there is nothing to scan, when that is only because of where the lockfiles are. */
function describeNothingToScan({ skipped, ignored, notCheckedOut }: FoundProjects): string | undefined {
  const reasons = [
    ...(skipped.length > 0 ? [`are in folders that are skipped by name: ${listPaths(skipped)}`] : []),
    ...(ignored.length > 0 ? [`have a lockfile that Git ignores: ${listPaths(ignored)}`] : []),
  ];
  if (reasons.length > 0) {
    return `The only projects here ${reasons.join('. Others ')}. To scan one, run the scan from inside it.`;
  }
  if (notCheckedOut.length > 0) return `The only projects here are not checked out: ${listPaths(notCheckedOut)}.`;
}

function printDryRun(projects: ReadProject[], request: ScanCreateRequest, leftOut: NotScanned): void {
  Print.log(`Dry run: results for ${request.repository} (${request.branch}) will not be uploaded`, LogLevel.info);
  printResults(
    projects.map((project) => ({ project, status: project.graphs.length > 0 ? 'found' : 'could not be read' })),
    leftOut,
  );
  Print.log('First, DepRadar would be sent what was found:', LogLevel.info);
  Print.log(request, LogLevel.info);
  for (const { path, graphs } of projects) {
    if (graphs.length === 0) continue;
    Print.log(`Then the packages in ${displayPath(path)}, unless it already has them:`, LogLevel.info);
    Print.log(buildProjectRequest({ path, graphs }), LogLevel.info);
  }
}

/** Enough to hide the time each request takes, without one scan crowding out others. */
const UPLOADS_AT_ONCE = 4;

/** Uploads the projects DepRadar asked for, and says what became of every project. Failures are reported in order. */
async function uploadProjects(
  client: ApiClient,
  scanId: string,
  projects: ReadProject[],
  actions: Map<string, ProjectAction>,
  failOnError: boolean,
): Promise<{ results: Result[]; notScanned: NotScanned; allUploaded: boolean }> {
  const settled: ProjectAction[] = [ProjectAction.Ignored, ProjectAction.OverLimit, ProjectAction.Unchanged];
  const toUpload = projects.filter(({ path, graphs }) => graphs.length > 0 && !settled.includes(actions.get(path)!));
  const started = runInPool(toUpload, UPLOADS_AT_ONCE, async ({ path, graphs }) =>
    client.uploadProject(scanId, buildProjectRequest({ path, graphs })),
  );
  const uploads = new Map(toUpload.map((project, index) => [project, started[index]]));

  const results: Result[] = [];
  const notScanned: NotScanned = [];
  let allUploaded = true;
  for (const project of projects) {
    const { path, failures } = project;
    const action = actions.get(path);
    const upload = uploads.get(project);
    const done = (status: string) => results.push({ project, status: failures.length > 0 ? 'partly read' : status });
    if (action === ProjectAction.Ignored) notScanned.push([displayPath(path), 'ignored in DepRadar']);
    else if (action === ProjectAction.OverLimit) {
      notScanned.push([displayPath(path), "over your plan's project limit"]);
    } else if (action === ProjectAction.Unchanged) done('unchanged');
    else if (!upload) results.push({ project, status: 'could not be read' });
    else {
      try {
        const { rateLimited } = await upload;
        if (rateLimited) {
          Print.log(rateLimited, LogLevel.warn);
          results.push({ project, status: 'rate limited' });
        } else done('updated');
      } catch (error) {
        allUploaded = false;
        reportFailure(`${displayPath(path)}: ${errorMessage(error)}`, failOnError);
        results.push({ project, status: 'not uploaded' });
      }
    }
  }
  return { results, notScanned, allUploaded };
}

async function run(
  options: ScanOptions,
  apiKey: string,
  failOnError: boolean,
  gate: VulnerabilityGate | undefined,
): Promise<Outcome> {
  let started = false;
  try {
    const found = findProjects({ exclude: options.exclude });
    if (found.projects.length === 0) {
      const reason = describeNothingToScan(found);
      throw reason ? new ScanError(reason) : missingProjectError(process.cwd());
    }
    const projects = found.projects.map(readProject);
    const reportUnread = (unread: ReadProject[]) => {
      for (const message of unread.flatMap(({ messages }) => messages)) reportFailure(message, failOnError);
    };

    // Both are resolved before failing, so a run that detects neither reports both.
    const repository = resolve('repository', options.repository, detectRepository);
    const branch = resolve('branch', options.branch, detectBranch);
    if (typeof repository !== 'string' || typeof branch !== 'string') {
      reportUnread(projects);
      for (const value of [repository, branch]) {
        if (value instanceof ScanError) reportFailure(value.message, failOnError);
      }
      const error =
        typeof repository === 'string' ? ScanErrorCode.BranchNotDetected : ScanErrorCode.RepositoryNotDetected;
      return { ok: false, started, failure: { error } };
    }

    const scanRequest = buildScan(projects, found, repository, branch);
    const leftOut = describeLeftOut(found);

    if (options.dryRun) {
      reportUnread(projects);
      printDryRun(projects, scanRequest, leftOut);
      if (gate) Print.log('Dry run: vulnerabilities are not checked, so --fail-on has no effect', LogLevel.info);
      return { ok: projects.every(({ failures }) => failures.length === 0), started };
    }

    const client = new ApiClient(apiKey, options.apiKey === undefined ? 'environment' : 'option');
    Print.log(`Uploading results for ${repository} (${branch})`, LogLevel.info);
    const {
      id,
      url,
      projects: answers,
    } = await client.startScan(scanRequest).catch((error) => {
      reportUnread(projects);
      throw error;
    });
    started = true;

    const actions = new Map(answers.map(({ path, action }) => [path, action]));
    // Only known now, because nobody needs to hear about a project the team has ignored
    const wanted = projects.filter(({ path }) => actions.get(path) !== ProjectAction.Ignored);
    reportUnread(wanted);
    const { results, notScanned, allUploaded } = await uploadProjects(client, id, projects, actions, failOnError);
    printResults(results, [...notScanned, ...leftOut]);
    Print.log(`See the results at ${url}`, LogLevel.info);

    // DepRadar would wait for the rest for longer than the check below does
    const isFinished = allUploaded || (await finishScan(client, id));
    return {
      ok: allUploaded && wanted.every(({ failures }) => failures.length === 0),
      started,
      gateResult:
        gate &&
        (isFinished
          ? await checkVulnerabilities(client, id, gate, failOnError)
          : reportUnavailable('not every project could be uploaded', failOnError)),
    };
  } catch (error) {
    if (error instanceof ScanError) {
      reportFailure(error.message, failOnError, error.details);
    } else {
      reportFailure(`Scan failed: ${errorMessage(error)}`, failOnError);
    }
    return { ok: false, started, failure: started ? undefined : reportableFailure(error) };
  }
}
