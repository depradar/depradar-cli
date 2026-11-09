import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.com'];

export function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

export function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-test-'));
}

/** A repository on `main`, with one commit unless `commit` is false. */
export function makeRepo({ commit = true }: { commit?: boolean } = {}): string {
  const dir = tempDir();
  git(dir, 'init', '-q', '-b', 'main');
  if (commit) {
    git(dir, ...identity, 'commit', '-q', '--allow-empty', '-m', 'init');
  }
  return dir;
}

export function commit(dir: string, message: string) {
  git(dir, ...identity, 'commit', '-q', '--allow-empty', '-m', message);
}

export function remove(...dirs: string[]) {
  dirs.forEach((dir) => fs.rmSync(dir, { recursive: true, force: true }));
}
