/**
 * Splits `name@version` (or `name@range`, `@scope/name@npm:1.0.0`, ...) at the `@` that ends the name.
 * The name is everything before the first `@` that is not the leading `@` of a scope.
 */
export function splitNameAndSpecifier(value: string): { name: string; specifier: string } {
  const at = value.indexOf('@', 1);
  if (at === -1) return { name: value, specifier: '' };
  return { name: value.slice(0, at), specifier: value.slice(at + 1) };
}

/**
 * Resolves an npm alias (`npm:real-name@1.0.0`) to the real package name and version.
 * Returns undefined when the specifier is not an alias.
 */
export function parseNpmAlias(specifier: string): { name: string; specifier: string } | undefined {
  if (!specifier.startsWith('npm:')) return undefined;
  const target = splitNameAndSpecifier(specifier.slice('npm:'.length));
  return target.specifier ? target : undefined;
}

/**
 * Some lockfiles record a tarball URL as the version of a package installed from one. When the URL
 * follows the registry layout (`.../<name>/-/<basename>-<version>.tgz`) the version is in it.
 */
export function versionFromTarballUrl(name: string, url: string): string | undefined {
  const basename = name.split('/').pop()!;
  const escaped = basename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`/-/${escaped}-(\\d+\\.\\d+\\.\\d+[^/]*?)\\.tgz(?:[?#].*)?$`).exec(url)?.[1];
}

/**
 * Removes credentials from any URL in `value`: the username and password, and the query string,
 * which private registries and signed download links put tokens in. The conventional `git` user of
 * SSH remotes is kept. So is the fragment, which holds the commit of a git dependency.
 */
export function stripUrlCredentials(value: string): string {
  return value.replace(
    /([a-z][a-z0-9+.-]*:\/\/)([^/?#\s]*@)?([^?#\s]*)(\?[^#\s]*)?/gi,
    (_match, scheme: string, userInfo: string | undefined, rest: string) =>
      `${scheme}${userInfo === 'git@' ? userInfo : ''}${rest}`,
  );
}

/** Throws a clear error for a lockfile left with unresolved git merge conflicts. */
export function assertNoMergeConflicts(content: string, lockFileName: string): void {
  if (/^(<{7}|>{7}) /m.test(content)) {
    throw new Error(`${lockFileName} contains unresolved git merge conflicts. Resolve them and reinstall.`);
  }
}

/** Parses JSON, wrapping the error with the lockfile name. */
export function parseJson<T>(content: string, lockFileName: string): T {
  try {
    return JSON.parse(content) as T;
  } catch (error) {
    throw new Error(`Could not parse ${lockFileName}: ${error instanceof Error ? error.message : error}`, {
      cause: error,
    });
  }
}
