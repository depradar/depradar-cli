import { stripUrlCredentials } from '@/utils/url';
import { normalizeName } from './names';

/** What a URL or path says about the package behind it. */
export interface PackageSource {
  name?: string;
  /** Only known from the file name of a built package, such as `requests-2.32.3-py3-none-any.whl`. */
  version?: string;
  /** Where it comes from, without credentials. Left out for anything on this machine, because its path is private. */
  address?: string;
  /** Set for a folder on this machine, as written. */
  folder?: string;
}

const WHEEL = /^([^-]+)-([^-]+)(?:-\d[^-]*)?-[^-]+-[^-]+-[^-]+\.whl$/i;
const ARCHIVE = /^(.+)-(\d[^-]*)\.(?:tar\.(?:gz|bz2|xz)|tgz|zip)$/i;
const ARCHIVE_ENDING = /\.(?:whl|tar\.(?:gz|bz2|xz)|tgz|zip)$/i;
const REMOTE = /^(?!file:)[a-z][a-z0-9+.-]*:\/\//i;
/** SSH's short form, as in `git@github.com:acme/lib.git`. */
const SSH = /^(?:git\+)?[\w.-]+@[\w.-]+:/;

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Reads what pip accepts in place of a name: a URL, a repository, or a file or folder on this machine. */
export function readSource(value: string): PackageSource {
  const text = value.split(/\s+;/)[0].trim();
  const [location, fragment = ''] = text.split('#');
  const egg = /(?:^|&)egg=([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(fragment)?.[1];
  const path = location.split('?')[0];
  const file = decode(path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1));
  const [, fileName, version] = WHEEL.exec(file) ?? ARCHIVE.exec(file) ?? [];
  const name = egg ?? fileName;
  const isRemote = REMOTE.test(text) || SSH.test(text);
  return {
    ...(name && { name: normalizeName(name) }),
    ...(version && { version }),
    ...(isRemote && { address: stripUrlCredentials(location) }),
    ...(!isRemote &&
      !ARCHIVE_ENDING.test(file) &&
      /^(?:[./~\\]|file:|[A-Za-z]:[\\/])|[\\/]/.test(text) && {
        folder: decode(path.replace(/^file:(?:\/\/)?/i, '').replace(/\[[^\]]*\]$/, '')),
      }),
  };
}
