/**
 * Checks for a part of a lockfile that is always there, even for a project with no packages. A file without it is empty
 * or cut short, and must not be taken for a project that has none.
 */
export function requireHeader(value: unknown, part: string, lockFileName: string): void {
  if (value === undefined || value === null) {
    throw new Error(`${lockFileName} is empty or incomplete: it has no ${part}`);
  }
}
