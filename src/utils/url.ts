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
