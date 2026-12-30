// Writes dist/THIRD_PARTY_LICENSES.txt: the license text of every package bundled into dist/cli.js.
//
// The CLI bundles its dependencies (see noExternal in tsup.config.ts), and their licenses require their copyright
// and license notices to ship with copies of the code. tsup writes an esbuild metafile next to the bundle; this script
// reads which files went into the bundle, works out which packages they belong to, copies each package's license, and
// then deletes the metafile so it isn't published. Run by `npm run build` after tsup.

import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const metafilePath = join(dist, 'metafile-cjs.json');
const outputPath = join(dist, 'THIRD_PARTY_LICENSES.txt');

const rootPackage = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const metafile = JSON.parse(readFileSync(metafilePath, 'utf8'));

/** Finds the package.json that owns a bundled file, walking up from the file's folder. */
function findPackageDir(file) {
  let dir = dirname(resolve(root, file));
  while (dir.startsWith(root) && dir !== root) {
    if (existsSync(join(dir, 'package.json'))) {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
      // Some packages ship nested package.json files (e.g. {"type": "module"}) without a name.
      if (pkg.name) return dir;
    }
    dir = dirname(dir);
  }
  return undefined;
}

/** Returns the license file of a package, matching LICENSE, LICENCE, LICENSE.md, LICENSE-MIT and so on. */
function findLicenseFile(dir) {
  const candidates = readdirSync(dir).filter((name) => /^(licen[cs]e|copying)/i.test(name));
  candidates.sort();
  return candidates.length > 0 ? join(dir, candidates[0]) : undefined;
}

const packageDirs = new Set();
for (const file of Object.keys(metafile.outputs['dist/cli.js'].inputs)) {
  const dir = findPackageDir(file);
  if (dir) packageDirs.add(dir);
}

const packages = [...packageDirs]
  .map((dir) => {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
    return { dir, name: pkg.name, version: pkg.version, license: pkg.license, homepage: pkg.homepage };
  })
  // Our own code, including the schema package, is covered by LICENSE and NOTICE at the package root.
  .filter((pkg) => pkg.name !== rootPackage.name && !pkg.name.startsWith('@depradar/'))
  .sort((a, b) => a.name.localeCompare(b.name));

const missing = [];
const sections = packages.map((pkg) => {
  const licenseFile = findLicenseFile(pkg.dir);
  if (!licenseFile) missing.push(pkg.name);
  const header = [
    `${pkg.name}@${pkg.version}`,
    `License: ${pkg.license ?? 'see below'}`,
    ...(pkg.homepage ? [`Homepage: ${pkg.homepage}`] : []),
  ].join('\n');
  const text = licenseFile ? readFileSync(licenseFile, 'utf8').trim() : '';
  return `${header}\n\n${text}`;
});

if (missing.length > 0) {
  console.error(`No license file found for bundled package(s): ${missing.join(', ')}`);
  process.exit(1);
}

const divider = `\n\n${'-'.repeat(80)}\n\n`;
const intro = [
  'THIRD-PARTY SOFTWARE NOTICES AND LICENSES',
  '',
  `${rootPackage.name} ${rootPackage.version} bundles the following open source packages into dist/cli.js.`,
  'Each is distributed under its own license, reproduced below.',
].join('\n');

writeFileSync(outputPath, `${intro}${divider}${sections.join(divider)}\n`);
rmSync(metafilePath);

console.log(`Wrote ${packages.length} third-party licenses to dist/THIRD_PARTY_LICENSES.txt`);
