/** PyPI treats `Foo_Bar`, `foo.bar` and `foo-bar` as one package. This is the form it uses itself (PEP 503). */
export function normalizeName(name: string): string {
  return name
    .trim()
    .replace(/[-_.]+/g, '-')
    .toLowerCase();
}
