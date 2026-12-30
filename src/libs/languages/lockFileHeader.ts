import { LogLevel, Print } from '@/utils/print';

/**
 * Checks for a part of a lockfile that is always there, even for a project with no packages. A file without it is empty
 * or cut short, and must not be taken for a project that has none.
 */
export function requireHeader(value: unknown, part: string, lockFileName: string): void {
  if (value === undefined || value === null) {
    throw new Error(`${lockFileName} is empty or incomplete: it has no ${part}`);
  }
}

export function warnNewerFormat(lockFileName: string, version: unknown): void {
  Print.log(
    `${lockFileName} lockfileVersion ${version} is newer than this version of depradar knows; the results may be incomplete`,
    LogLevel.warn,
  );
}
