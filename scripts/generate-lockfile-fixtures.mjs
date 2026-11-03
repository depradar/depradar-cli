#!/usr/bin/env node
/**
 * Regenerates the real lockfiles in tests/fixtures/lockfiles.
 *
 * Every scenario is installed from scratch in a temporary directory with an exact package manager
 * version, then its manifests and lockfile are copied into the fixtures folder. The parsers are
 * tested against these files, so they must come from the real tools, never be written by hand.
 *
 * Usage:
 *   node scripts/generate-lockfile-fixtures.mjs                 # every scenario and tool
 *   node scripts/generate-lockfile-fixtures.mjs pnpm yarn@4.18.1 # only matching tools
 *
 * Needs network access to the npm registry.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../tests/fixtures/lockfiles');

/** The package manager versions we support, one per lockfile format they write (plus the latest). */
const TOOLS = [
  // npm: lockfileVersion 1 (npm 5-6), 2 (npm 7-8), 3 (npm 9+)
  { manager: 'npm', version: '6.14.18' },
  { manager: 'npm', version: '8.19.4' },
  { manager: 'npm', version: '10.9.4' },
  { manager: 'npm', version: '12.2.1' },
  // pnpm: lockfileVersion 5.4 (pnpm 7), 6.0 (pnpm 8), 9.0 (pnpm 9+)
  { manager: 'pnpm', version: '7.33.5' },
  { manager: 'pnpm', version: '8.15.9' },
  { manager: 'pnpm', version: '9.15.9' },
  { manager: 'pnpm', version: '10.34.9' },
  { manager: 'pnpm', version: '12.16.1' },
  // yarn: classic v1 lockfile, then berry lockfiles (__metadata.version 4, 6, 8+)
  { manager: 'yarn', version: '1.22.22' },
  { manager: 'yarn', version: '2.4.3' },
  { manager: 'yarn', version: '3.8.7' },
  { manager: 'yarn', version: '4.18.1' },
  // bun: text bun.lock (opt-in from 1.1.39, default from 1.2)
  { manager: 'bun', version: '1.1.45' },
  { manager: 'bun', version: '1.2.23' },
  { manager: 'bun', version: '1.3.14' },
  { manager: 'bun', version: '1.4.4' },
];

const LOCKFILE_NAME = {
  npm: 'package-lock.json',
  pnpm: 'pnpm-lock.yaml',
  yarn: 'yarn.lock',
  bun: 'bun.lock',
};

/** How one package refers to a sibling workspace: npm and yarn classic do not know `workspace:`. */
function workspaceRange(manager, version) {
  return manager === 'npm' || (manager === 'yarn' && version.startsWith('1.')) ? '1.0.0' : 'workspace:*';
}

/**
 * Scenarios, as functions from the tool to the files to write. Each scenario packs in the cases the
 * parsers must get right; see tests/lockFile/scenarios.ts for what each one is expected to produce.
 */
const SCENARIOS = {
  basic: () => ({
    'package.json': {
      name: 'fixture-basic',
      version: '1.0.0',
      private: true,
      dependencies: {
        // Scoped, with platform-specific optional dependencies
        '@edakzin/mapi': '1.1.3',
        // debug@4 and ms@2.1.3 are hoisted, so finalhandler's debug@2.6.9 is nested two levels deep
        // and must find its ms@2.0.0 one level up, not the hoisted ms@2.1.3.
        debug: '4.4.1',
        finalhandler: '1.2.0',
        ms: '2.1.3',
        // An alias: installed as old-ms, but the package is ms@2.0.0
        'old-ms': 'npm:ms@2.0.0',
        // Only optional peer dependencies, neither installed
        ws: '8.18.3',
        // A required peer dependency (react) the project does not depend on
        'use-sync-external-store': '1.5.0',
        // A remote tarball rather than a registry version. (Git dependencies are refused by default
        // by npm 12 and yarn 4.14+, so they are not part of the fixtures.)
        'is-plain-obj': 'https://registry.npmjs.org/is-plain-obj/-/is-plain-obj-4.1.0.tgz',
      },
      devDependencies: {
        '@types/ms': '2.1.0',
      },
      optionalDependencies: {
        fsevents: '2.3.3',
      },
    },
  }),

  workspaces: (manager, version) => ({
    'package.json': {
      name: 'fixture-workspaces',
      version: '1.0.0',
      private: true,
      workspaces: ['packages/*'],
      devDependencies: {
        '@types/ms': '2.1.0',
      },
    },
    ...(manager === 'pnpm' ? { 'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n" } : {}),
    'packages/app/package.json': {
      name: '@fixture/app',
      version: '1.0.0',
      dependencies: {
        '@fixture/utils': workspaceRange(manager, version),
        ms: '2.1.3',
        react: '19.1.0',
        'use-sync-external-store': '1.5.0',
      },
    },
    'packages/utils/package.json': {
      name: '@fixture/utils',
      version: '1.0.0',
      dependencies: {
        ms: '2.0.0',
      },
      devDependencies: {
        debug: '4.4.1',
      },
    },
  }),
};

/** Scenarios a tool cannot produce. */
function isSupported(scenario, { manager, version }) {
  // npm 6 predates workspaces
  return !(scenario === 'workspaces' && manager === 'npm' && version.startsWith('6.'));
}

function installCommand({ manager, version }) {
  const npx = ['npx', '--yes'];
  switch (manager) {
    case 'npm':
      return [
        ...npx,
        `npm@${version}`,
        'install',
        '--package-lock-only',
        '--ignore-scripts',
        '--no-audit',
        '--no-fund',
        // npm 12 refuses tarball URL dependencies unless allowed
        ...(Number(version.split('.')[0]) >= 12 ? ['--allow-remote=root'] : []),
      ];
    case 'pnpm':
      return [...npx, `pnpm@${version}`, 'install', '--lockfile-only', '--ignore-scripts'];
    case 'yarn':
      if (version.startsWith('1.')) {
        return [...npx, `yarn@${version}`, 'install', '--ignore-scripts', '--non-interactive', '--no-progress'];
      }
      // Yarn 2 was published as the `yarn` package; later versions only as @yarnpkg/cli-dist.
      return version.startsWith('2.')
        ? [...npx, `yarn@${version}`, 'install']
        : [...npx, '--package', `@yarnpkg/cli-dist@${version}`, 'yarn', 'install', '--mode=update-lockfile'];
    case 'bun':
      return [
        ...npx,
        `bun@${version}`,
        'install',
        '--ignore-scripts',
        '--no-progress',
        ...(version.startsWith('1.1.') ? ['--save-text-lockfile'] : []),
      ];
    default:
      throw new Error(`Unknown package manager ${manager}`);
  }
}

function writeFiles(dir, files) {
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(dir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
}

function generate(scenario, tool) {
  const name = `${tool.manager}@${tool.version}`;
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `depradar-${scenario}-${tool.manager}-`));
  const files = SCENARIOS[scenario](tool.manager, tool.version);
  writeFiles(workDir, files);
  if (tool.manager === 'yarn' && !tool.version.startsWith('1.')) {
    // Keep yarn berry from writing its install state, cache and PnP files next to the lockfile.
    fs.writeFileSync(path.join(workDir, '.yarnrc.yml'), 'nodeLinker: node-modules\nenableGlobalCache: true\n');
  }

  const [command, ...args] = installCommand(tool);
  process.stdout.write(`${scenario} / ${name} ... `);
  try {
    execFileSync(command, args, {
      cwd: workDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CI: '1',
        YARN_ENABLE_TELEMETRY: '0',
        YARN_ENABLE_IMMUTABLE_INSTALLS: 'false',
        COREPACK_ENABLE_STRICT: '0',
      },
    });
  } catch (error) {
    console.log('failed');
    console.log(String(error.stdout ?? ''), String(error.stderr ?? ''));
    process.exitCode = 1;
    return;
  }

  const outDir = path.join(FIXTURES_DIR, scenario, name);
  fs.rmSync(outDir, { recursive: true, force: true });
  for (const file of [...Object.keys(files), LOCKFILE_NAME[tool.manager]]) {
    const target = path.join(outDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(workDir, file), target);
  }
  fs.rmSync(workDir, { recursive: true, force: true });
  console.log('ok');
}

const filters = process.argv.slice(2);
const selected = TOOLS.filter(
  (tool) => filters.length === 0 || filters.some((f) => f === tool.manager || f === `${tool.manager}@${tool.version}`),
);

for (const scenario of Object.keys(SCENARIOS)) {
  for (const tool of selected) {
    if (isSupported(scenario, tool)) generate(scenario, tool);
  }
}
