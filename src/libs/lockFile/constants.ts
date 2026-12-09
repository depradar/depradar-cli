import { PackageManager } from '@depradar/schema';
import { LockFileType } from './enums';

/**
 * The order lockfiles are looked for in. npm-shrinkwrap.json comes first because npm itself uses it
 * instead of package-lock.json when both exist.
 */
export const LOCK_FILE_PRIORITY = [
  LockFileType.NpmShrinkwrap,
  LockFileType.PackageLock,
  LockFileType.YarnLock,
  LockFileType.PnpmLock,
  LockFileType.BunLock,
] as const;

/** bun's binary lockfile, which cannot be parsed. bun 1.2+ writes the text bun.lock instead. */
export const BUN_BINARY_LOCK_FILE = 'bun.lockb';

export const PACKAGE_MANAGER_BY_LOCK_FILE: Record<LockFileType, PackageManager> = {
  [LockFileType.NpmShrinkwrap]: PackageManager.Npm,
  [LockFileType.PackageLock]: PackageManager.Npm,
  [LockFileType.YarnLock]: PackageManager.Yarn,
  [LockFileType.PnpmLock]: PackageManager.Pnpm,
  [LockFileType.BunLock]: PackageManager.Bun,
};
