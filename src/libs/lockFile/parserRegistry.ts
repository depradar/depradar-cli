import { LockFileType } from './enums';
import { LockFileParser } from './types';
import PackageLockParser from './parsers/packageLockParser';
import PnpmLockParser from './parsers/pnpmLockParser';
import YarnLockParser from './parsers/yarnLockParser';

export const parserByLockFileName: Record<LockFileType, LockFileParser | undefined> = {
  [LockFileType.PackageLock]: new PackageLockParser(),
  [LockFileType.PnpmLock]: new PnpmLockParser(),
  [LockFileType.YarnLock]: new YarnLockParser(),
  [LockFileType.BunLock]: undefined,
} as const;
