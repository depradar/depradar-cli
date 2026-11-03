import { LockFileType } from './enums';

export const LOCK_FILE_PRIORITY = [
  LockFileType.PackageLock,
  LockFileType.YarnLock,
  LockFileType.PnpmLock,
  LockFileType.BunLock,
] as const;
