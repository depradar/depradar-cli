# Releasing

This repository publishes two npm packages:

| Package | Source | Release tag | Contents |
| --- | --- | --- | --- |
| [`depradar`](https://www.npmjs.com/package/depradar) | repository root | `v<version>` | The CLI |
| [`@depradar/schema`](https://www.npmjs.com/package/@depradar/schema) | `packages/schema` | `schema-v<version>` | The public API contract (`api.depradar.com/v1`), shared with the DepRadar server |

Both are published by [`.github/workflows/release.yml`](.github/workflows/release.yml) when a GitHub release is
published. That workflow first runs the same checks as pull requests
([`ci.yml`](.github/workflows/ci.yml)), then publishes with
[npm trusted publishing](https://docs.npmjs.com/trusted-publishers), so no npm token is stored in the repository.

Only the `publish` job may request an npm token (`id-token: write`), and it only downloads and publishes the package the
`pack` job built. Don't add a checkout, an install or a build to it. Actions are pinned to commit SHAs: when updating
one, change the SHA and the version comment together.

## Releasing the CLI

1. **Bump the version** on a branch and merge it into `main` through a pull request:

   ```bash
   npm version 0.1.0-alpha.1 --no-git-tag-version   # updates package.json and package-lock.json
   ```

   Use a prerelease version (`-alpha.N`, `-beta.N`) for anything that isn't ready for everyone.

2. **Create the GitHub release.** Go to **Releases → Draft a new release** and fill it in:

   - **Tag:** `v` followed by the exact version in `package.json`, e.g. `v0.1.0-alpha.1`. Choose *Create new tag on
     publish*.
   - **Target:** `main`.
   - **Release notes:** *Generate release notes* is a good starting point.
   - **Set as a pre-release:** tick it for prerelease versions. This publishes to the `alpha` npm tag, so
     `npx depradar` keeps installing the latest stable version and testers use `npx depradar@alpha`. Leave it
     unticked for stable versions, which publish to `latest`.

   Then click **Publish release**.

3. **Watch the run.** Under **Actions → Release**, the `test` job runs lint, typecheck, the tests on every supported
   Node version and the build, `pack` builds the package, and `publish` pushes that build to npm. The run fails
   before publishing if the tag doesn't match the `package.json` version.

4. **Check it's live:**

   ```bash
   npm view depradar dist-tags
   npx depradar@alpha --version    # or npx depradar --version for a stable release
   ```

## Releasing `@depradar/schema`

The schema is the wire contract between released CLIs and the server. Released CLI versions keep running in CI
pipelines indefinitely, so **changes must be backwards compatible**: add optional fields, never remove or tighten
existing ones.

1. Bump `version` in `packages/schema/package.json` (e.g. `npm version 0.1.1 -w @depradar/schema
   --no-git-tag-version`) and merge it into `main`.
2. Create a GitHub release tagged `schema-v<version>`, e.g. `schema-v0.1.1`, targeting `main`, with *Set as a
   pre-release* **unticked**. Schema releases always publish to `latest`.
3. Update the DepRadar server to the new version.

The CLI bundles the schema at build time, so a CLI release picks up schema changes from the repository and doesn't
wait for the schema package to be published.

## Releasing the PyPI launcher

[`python/`](python) holds [`depradar-cli`](https://pypi.org/project/depradar-cli/), a small PyPI package that runs the
`depradar` npm package of the same version. `uvx` and `pipx` users only get a new CLI once the launcher is released too,
so do this after every stable CLI release. It is published by hand:

1. Set `__version__` in `python/src/depradar_cli/__init__.py` to the CLI version, which must already be on npm, and merge
   it into `main`.
2. Build and upload it with [uv](https://docs.astral.sh/uv/), using a PyPI API token when asked:

   ```bash
   cd python
   rm -rf dist && uv build
   uvx twine upload dist/*
   ```

## One-time setup

Trusted publishing must be configured on npmjs.com for each package, under **Settings → Trusted publishing → GitHub
Actions**:

- **Organization or user:** `depradar`
- **Repository:** `depradar-cli`
- **Workflow filename:** `release.yml`
- **Environment:** leave blank

npm only allows this on a package that already exists, so a brand-new package has to be published once by hand
(`npm publish -w <package> --access public`) before it can be released from GitHub.

## When something goes wrong

- **Tag doesn't match the version:** delete the release and its tag on GitHub, then create them again with the right
  tag.
- **Publish fails with 404, 403 or "unable to authenticate":** the trusted publisher settings above don't match this
  repository and workflow.
- **A broken version was published:** npm never allows a version number to be reused, even after unpublishing. Fix
  the problem, bump to the next version and release that.
