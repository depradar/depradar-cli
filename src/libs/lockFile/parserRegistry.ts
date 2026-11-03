import { LockFileType } from './enums';
import { LockFileParser } from './types';
import PackageLockParser from './parsers/packageLockParser';

export const parserByLockFileName: Record<LockFileType, LockFileParser | undefined> = {
  [LockFileType.PackageLock]: new PackageLockParser(),
  [LockFileType.PnpmLock]: undefined,
  [LockFileType.YarnLock]: undefined,
  [LockFileType.BunLock]: undefined,
} as const;
