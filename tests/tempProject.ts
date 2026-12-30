import fs from 'fs';
import os from 'os';
import path from 'path';
import { FIXTURES_DIR } from './lockFile/fixtures';

const created: string[] = [];

/** Writes files below `dir`. Anything but text is written as JSON. */
export function writeFiles(dir: string, files: Record<string, unknown>): void {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), typeof content === 'string' ? content : JSON.stringify(content));
  }
}

/** A temporary folder with these files, outside any Git repository. Removed when the tests finish. */
export function tempProject(files: Record<string, unknown> = {}): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-test-')));
  created.push(dir);
  writeFiles(dir, files);
  return dir;
}

/** Copies a lockfile fixture, such as `basic/npm@10.9.4`, into `dir`. */
export function addFixture(dir: string, label: string, folder = '.'): void {
  fs.cpSync(path.join(FIXTURES_DIR, label), path.join(dir, folder), { recursive: true });
}

afterAll(() => {
  for (const dir of created.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
