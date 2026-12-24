import fs from 'fs';
import os from 'os';
import path from 'path';
import { ComponentType } from '@depradar/schema';
import LockFile from '@/libs/lockFile';
import { LockFileType } from '@/libs/lockFile/enums';
import { LogLevel, Print } from '@/utils/print';
import { FIXTURES_DIR } from './fixtures';

let log: jest.SpyInstance;
beforeEach(() => {
  log = jest.spyOn(Print, 'log').mockImplementation(() => undefined);
});
afterEach(() => log.mockRestore());

const warnings = () =>
  log.mock.calls.filter(([, level]) => level === LogLevel.warn).map(([message]) => String(message));

function tempProject(files: Record<string, string>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'depradar-test-'));
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), content);
  }
  return dir;
}

const EMPTY_NPM_LOCK = JSON.stringify({ lockfileVersion: 3, packages: { '': {} } });

describe('LockFile', () => {
  it('parses the lockfile in the project directory, reading manifests from there', () => {
    const lockFile = new LockFile(path.join(FIXTURES_DIR, 'workspaces/yarn@1.22.22'));
    expect(lockFile.lockFileType).toBe(LockFileType.YarnLock);
    expect(lockFile.dependencyGraph.components.filter((c) => c.type === ComponentType.Package)).toHaveLength(6);
  });

  it('prefers npm-shrinkwrap.json over package-lock.json, as npm does, without a warning', () => {
    const dir = tempProject({ 'npm-shrinkwrap.json': EMPTY_NPM_LOCK, 'package-lock.json': EMPTY_NPM_LOCK });
    expect(new LockFile(dir).lockFileType).toBe(LockFileType.NpmShrinkwrap);
    expect(warnings()).toEqual([]);
  });

  it('warns when lockfiles of different package managers are present', () => {
    const dir = tempProject({ 'package-lock.json': EMPTY_NPM_LOCK, 'yarn.lock': '# yarn lockfile v1\n' });
    expect(new LockFile(dir).lockFileType).toBe(LockFileType.PackageLock);
    expect(warnings()).toEqual(['Found more than one lock file; using package-lock.json and ignoring yarn.lock']);
  });

  it('explains how to replace a binary bun.lockb', () => {
    const dir = tempProject({ 'bun.lockb': '\u0000binary' });
    expect(() => new LockFile(dir)).toThrow(/bun.lockb is a binary lockfile .* --save-text-lockfile/);
  });

  it('lists the supported lockfiles when there is none', () => {
    expect(() => new LockFile(tempProject({}))).toThrow(
      /No lock file found[\s\S]*pnpm-lock.yaml[\s\S]*bun.lock[\s\S]*in a subdirectory/,
    );
  });

  describe('when there is no lockfile', () => {
    it('points to the workspace root', () => {
      const root = tempProject({ '.git/HEAD': '', 'pnpm-lock.yaml': '', 'packages/web/package.json': '{}' });
      const above = path.join('..', '..');
      expect(() => new LockFile(path.join(root, 'packages', 'web'))).toThrow(
        `Run the scan from ${above}, which has a pnpm-lock.yaml.`,
      );
    });

    it('ignores a lockfile outside the Git repository', () => {
      const parent = tempProject({ 'package-lock.json': EMPTY_NPM_LOCK, 'api/.git/HEAD': '', 'api/package.json': '{}' });
      expect(() => new LockFile(path.join(parent, 'api'))).toThrow(/Install the dependencies/);
    });

    it('ignores a lockfile above when there is no Git repository', () => {
      const parent = tempProject({ 'package-lock.json': EMPTY_NPM_LOCK, 'api/package.json': '{}' });
      expect(() => new LockFile(path.join(parent, 'api'))).toThrow(/Install the dependencies/);
    });

    it('says when the project is in a language that is not supported', () => {
      expect(() => new LockFile(tempProject({ 'go.mod': 'module api' }))).toThrow(
        "This looks like a Go project (go.mod), which DepRadar can't scan yet.",
      );
    });
  });
});
