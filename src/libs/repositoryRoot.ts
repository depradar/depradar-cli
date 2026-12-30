import fs from 'fs';
import path from 'path';

/** The nearest directory at or above `dir` that holds `.git` (a directory, or a file in worktrees and submodules). */
export function findRepositoryRoot(dir: string): string | undefined {
  let current = path.resolve(dir);
  for (;;) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}
