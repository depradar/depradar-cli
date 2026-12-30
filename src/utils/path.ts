import path from 'path';

export const toPosix = (value: string): string => value.split(path.sep).join('/');

/** Splits a path with forward slashes. The folder is '' for a file at the top. */
export function splitPath(file: string): { folder: string; name: string } {
  const slash = file.lastIndexOf('/');
  return { folder: slash === -1 ? '' : file.slice(0, slash), name: file.slice(slash + 1) };
}
