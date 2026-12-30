// Builds the CLI as one Linux x64 program that needs no Node.js, from dist/cli.js. Run by `npm run build:binary`.
//
// Writes two things to release/:
//   depradar-linux-x64/         the program and the licenses that have to ship with it, which the PyPI wheel includes
//   depradar-linux-x64.tar.gz   the same, for GitHub releases

import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Change these together. `npm view <package>@<version> dist.integrity` prints the second.
const BUN_VERSION = '1.4.5';
const BUN_INTEGRITY =
  'sha512-s8yMwYcFnnrA178gji0gZbkE2WVDej/Ti1x770oPfihxyRxSMNhGhiAQNXV53aDeraZxksdvKV/RAdQBCd0qPA==';
// Baseline runs on processors without AVX2, which some CI hosts and virtual machines have
const BUN_PACKAGE = `@oven/bun-linux-x64-baseline@${BUN_VERSION}`;

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const name = 'depradar-linux-x64';
const release = join(root, 'release');
const folder = join(release, name);

if (!existsSync(join(root, 'dist/THIRD_PARTY_LICENSES.txt'))) {
  console.error('dist/ is missing or incomplete. Run `npm run build` first.');
  process.exit(1);
}

const temp = mkdtempSync(join(tmpdir(), 'depradar-bun-'));
try {
  const [bun] = JSON.parse(
    execFileSync('npm', ['pack', BUN_PACKAGE, '--json', '--ignore-scripts', '--pack-destination', temp], {
      cwd: temp,
      encoding: 'utf8',
    }),
  );
  if (bun.integrity !== BUN_INTEGRITY) throw new Error(`${BUN_PACKAGE} is not the expected file: ${bun.integrity}`);
  execFileSync('tar', ['-xzf', join(temp, bun.filename), '-C', temp]);

  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  // By default the program would read .env and bunfig.toml from the folder it runs in. bunfig.toml can name code to
  // run, so a scanned repository could take over the scan.
  execFileSync(
    join(temp, 'package/bin/bun'),
    [
      'build',
      '--compile',
      '--no-compile-autoload-dotenv',
      '--no-compile-autoload-bunfig',
      join(root, 'dist/cli.js'),
      '--outfile',
      join(folder, 'depradar'),
    ],
    { cwd: temp, stdio: 'inherit' },
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}

const license = await fetch(`https://raw.githubusercontent.com/oven-sh/bun/bun-v${BUN_VERSION}/LICENSE.md`);
if (!license.ok) throw new Error(`Bun's license could not be downloaded (${license.status})`);
writeFileSync(join(folder, 'BUN_LICENSE.md'), await license.text());
copyFileSync(join(root, 'LICENSE'), join(folder, 'LICENSE'));
copyFileSync(join(root, 'NOTICE'), join(folder, 'NOTICE'));
copyFileSync(join(root, 'dist/THIRD_PARTY_LICENSES.txt'), join(folder, 'THIRD_PARTY_LICENSES.txt'));

execFileSync('tar', ['-czf', join(release, `${name}.tar.gz`), '--owner=0', '--group=0', '-C', release, name]);
console.log(`Wrote release/${name}.tar.gz`);
