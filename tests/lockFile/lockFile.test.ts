import path from 'path';
import LockFile from '@/libs/languages/javascript';
import { LockFileType } from '@/libs/languages/javascript/enums';
import { missingProjectError } from '@/libs/missingProject';
import { LogLevel, Print } from '@/utils/print';
import { FIXTURES_DIR } from './fixtures';
import { tempProject } from '../tempProject';

let log: jest.SpyInstance;
beforeEach(() => {
  log = jest.spyOn(Print, 'log').mockImplementation(() => undefined);
});
afterEach(() => log.mockRestore());

const warnings = () =>
  log.mock.calls.filter(([, level]) => level === LogLevel.warn).map(([message]) => String(message));

const EMPTY_NPM_LOCK = JSON.stringify({ lockfileVersion: 3, packages: { '': {} } });

describe('LockFile', () => {
  it('parses the lockfile in the project directory, reading manifests from there', () => {
    const lockFile = new LockFile(path.join(FIXTURES_DIR, 'workspaces/yarn@1.22.22'));
    expect(lockFile.lockFileType).toBe(LockFileType.YarnLock);
    expect(lockFile.dependencyGraph.packages).toHaveLength(6);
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

  it('names the lockfile when it has merge conflicts', () => {
    const dir = tempProject({ 'pnpm-lock.yaml': "lockfileVersion: '9.0'\n<<<<<<< HEAD\n>>>>>>> main\n" });
    expect(() => new LockFile(dir)).toThrow('pnpm-lock.yaml contains unresolved git merge conflicts');
  });
});

describe('missingProjectError', () => {
  it('explains how to replace a binary bun.lockb', () => {
    const dir = tempProject({ 'bun.lockb': '\u0000binary' });
    expect(missingProjectError(dir).message).toMatch(/bun.lockb is a binary lockfile .* --save-text-lockfile/);
  });

  it('lists the supported lockfiles when there is none', () => {
    expect(missingProjectError(tempProject({})).message).toMatch(
      /No lock file found[\s\S]*pnpm-lock.yaml[\s\S]*bun.lock[\s\S]*uv.lock[\s\S]*root of your repository/,
    );
  });

  describe('when there is no lockfile', () => {
    it('points to the workspace root', () => {
      const root = tempProject({ '.git/HEAD': '', 'pnpm-lock.yaml': '', 'packages/web/package.json': '{}' });
      const above = path.join('..', '..');
      expect(missingProjectError(path.join(root, 'packages', 'web')).message).toContain(
        `Run the scan from ${above}, which has a pnpm-lock.yaml.`,
      );
    });

    it('ignores a lockfile outside the Git repository', () => {
      const parent = tempProject({
        'package-lock.json': EMPTY_NPM_LOCK,
        'api/.git/HEAD': '',
        'api/package.json': '{}',
      });
      expect(missingProjectError(path.join(parent, 'api')).message).toMatch(/Install the dependencies/);
    });

    it('ignores a lockfile above when there is no Git repository', () => {
      const parent = tempProject({ 'package-lock.json': EMPTY_NPM_LOCK, 'api/package.json': '{}' });
      expect(missingProjectError(path.join(parent, 'api')).message).toMatch(/Install the dependencies/);
    });

    it('says when the project is in a language that is not supported', () => {
      expect(missingProjectError(tempProject({ 'go.mod': 'module api' })).message).toContain(
        "This looks like a Go project (go.mod), which DepRadar can't scan yet.",
      );
    });
  });
});
