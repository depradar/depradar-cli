import { LockFileType } from './enums';
import { LockFileParser } from './types';
import PackageLockParser from './parsers/packageLockParser';
import PnpmLockParser from './parsers/pnpmLockParser';

export const parserByLockFileName: Record<LockFileType, LockFileParser | undefined> = {
  [LockFileType.PackageLock]: new PackageLockParser(),
  [LockFileType.PnpmLock]: new PnpmLockParser(),
  [LockFileType.YarnLock]: undefined,
  [LockFileType.BunLock]: undefined,
} as const;
