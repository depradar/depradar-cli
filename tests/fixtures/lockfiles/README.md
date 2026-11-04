# Lockfile fixtures

Real lockfiles, written by the package manager versions the parsers support. Do not edit them by hand.

Each folder is `<scenario>/<package manager>@<version>/` and holds the project's manifests and the lockfile that
version wrote for it. The scenarios, and what each one tests, are defined in
[`scripts/generate-lockfile-fixtures.mjs`](../../../scripts/generate-lockfile-fixtures.mjs); the graphs they must produce
are in [`tests/lockFile/fixtures.test.ts`](../../lockFile/fixtures.test.ts).

To regenerate them (all, or only some tools), with network access to the npm registry:

```bash
npm run fixtures:lockfiles
npm run fixtures:lockfiles -- pnpm yarn@4.18.1
```

To support a new package manager version, add it to `TOOLS` in the script, generate its fixtures, and add it to the
coverage list at the top of `fixtures.test.ts`. Regenerating can pick up newer versions of transitive dependencies, so
update the expected graphs in the test if they change.
