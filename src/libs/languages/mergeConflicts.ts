/** Throws a clear error for a lockfile left with unresolved git merge conflicts. */
export function assertNoMergeConflicts(content: string, lockFileName: string): void {
  if (/^(<{7}|>{7}) /m.test(content)) {
    throw new Error(`${lockFileName} contains unresolved git merge conflicts. Resolve them and reinstall.`);
  }
}
