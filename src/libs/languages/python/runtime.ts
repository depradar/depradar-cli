import fs from 'fs';
import path from 'path';
import { findRepositoryRoot } from '@/libs/repositoryRoot';

const VERSION_FILE = '.python-version';

/** The version in a .python-version file as `3.12`. Its first line can also be `cpython-3.12.1` or `pypy3.10-7.3`. */
function fromVersionFile(dir: string): string | undefined {
  const file = path.join(dir, VERSION_FILE);
  if (!fs.existsSync(file)) return undefined;
  const line = fs
    .readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .map((value) => value.replace(/#.*/, '').trim())
    .find(Boolean);
  return /^(?:c?python-?|pypy-?)?(\d+\.\d+)/.exec(line ?? '')?.[1];
}

/** The lowest version a range such as `>=3.11,<4` or `^3.11` allows, as `3.11`. */
export function lowestVersion(range: string | undefined): string | undefined {
  const lowest = range?.split(',').flatMap((part) => {
    const match = /^\s*(?:>=|~=|===?|\^|~)?\s*(\d+)\.(\d+)/.exec(part);
    return match ? [[Number(match[1]), Number(match[2])]] : [];
  })[0];
  return lowest?.join('.');
}

/**
 * The Python version the project targets, from `.python-version` in its folder or at the root of the repository, or
 * else from the versions it says it supports.
 */
export function detectPythonVersion(dir: string, requiresPython: string | undefined): string | undefined {
  const root = findRepositoryRoot(dir);
  return fromVersionFile(dir) ?? lowestVersion(requiresPython) ?? (root ? fromVersionFile(root) : undefined);
}
