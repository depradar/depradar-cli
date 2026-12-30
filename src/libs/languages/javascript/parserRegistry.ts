import { LockFileType } from './enums';
import { LockFileParser } from './types';
import PackageLockParser from './parsers/packageLockParser';
import PnpmLockParser from './parsers/pnpmLockParser';
import YarnLockParser from './parsers/yarnLockParser';
import BunLockParser from './parsers/bunLockParser';

export const parserByLockFileName: Record<LockFileType, LockFileParser> = {
  [LockFileType.NpmShrinkwrap]: new PackageLockParser(LockFileType.NpmShrinkwrap),
  [LockFileType.PackageLock]: new PackageLockParser(LockFileType.PackageLock),
  [LockFileType.PnpmLock]: new PnpmLockParser(),
  [LockFileType.YarnLock]: new YarnLockParser(),
  [LockFileType.BunLock]: new BunLockParser(),
} as const;
