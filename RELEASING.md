# Releasing

This repository publishes two npm packages and a PyPI package:

| Package | Source | Release tag | Contents |
| --- | --- | --- | --- |
| [`depradar`](https://www.npmjs.com/package/depradar) | repository root | `v<version>` | The CLI |
| [`@depradar/schema`](https://www.npmjs.com/package/@depradar/schema) | `packages/schema` | `schema-v<version>` | The public API contract (`api.depradar.com/v1`), shared with the DepRadar server |
| [`depradar-cli`](https://pypi.org/project/depradar-cli/) (PyPI) | `python` | `v<version>`, or `pypi-v<version>` on its own | A launcher that runs the CLI from `uvx` and `pipx` |

All are published by [`.github/workflows/release.yml`](.github/workflows/release.yml) when a GitHub release is
published. That workflow first runs the same checks as pull requests
([`ci.yml`](.github/workflows/ci.yml)), then publishes with
trusted publishing ([npm](https://docs.npmjs.com/trusted-publishers), [PyPI](https://docs.pypi.org/trusted-publishers/)),
so no registry token is stored in the repository.

Only the `publish` and `publish-launcher` jobs may request a registry token (`id-token: write`), and they only download
and publish the packages the `pack` and `pack-launcher` jobs built. Don't add a checkout, an install or a build to them.
Actions are pinned to commit SHAs: when updating one, change the SHA and the version comment together.

## Releasing the CLI

1. **Bump the version** on a branch and merge it into `main` through a pull request:

   ```bash
   npm version 0.1.0-alpha.1 --no-git-tag-version   # updates package.json and package-lock.json
   ```

   For a stable version, also set `__version__` in `python/src/depradar_cli/__init__.py`, and the version in
   `python/README.md`, to the same version. The release fails before publishing anything if `__version__` doesn't match.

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
   Node version and the build, `pack` and `pack-launcher` build the packages, `publish` pushes the CLI to
   npm and `publish-launcher` pushes the launcher to PyPI. The run fails before publishing if the tag doesn't match the
   `package.json` version.

4. **Check it's live:**

   ```bash
   npm view depradar dist-tags
   npx depradar@alpha --version    # or npx depradar --version for a stable release
   uvx depradar-cli@latest --version    # stable releases only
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
`depradar` npm package of the same version. Every stable CLI release publishes it to PyPI after the CLI is on npm.
Pre-releases don't.

To publish only the launcher, when the CLI version is already on npm, create a GitHub release tagged `pypi-v<version>`,
e.g. `pypi-v0.2.0`, targeting `main`.

## One-time setup

Trusted publishing must be configured on npmjs.com for each package, under **Settings → Trusted publishing → GitHub
Actions**:

- **Organization or user:** `depradar`
- **Repository:** `depradar-cli`
- **Workflow filename:** `release.yml`
- **Environment:** leave blank

npm only allows this on a package that already exists, so a brand-new package has to be published once by hand
(`npm publish -w <package> --access public`) before it can be released from GitHub.

On pypi.org, `depradar-cli` needs the same under **Manage project → Publishing → GitHub**: owner `depradar`, repository
`depradar-cli`, workflow `release.yml`, and no environment.

## When something goes wrong

- **Tag doesn't match the version:** delete the release and its tag on GitHub, then create them again with the right
  tag.
- **npm publish works but PyPI fails:** fix the cause and re-run the failed jobs. The CLI is already on npm, so don't
  re-run the whole workflow.
- **Publish fails with 404, 403 or "unable to authenticate":** the trusted publisher settings above don't match this
  repository and workflow.
- **A broken version was published:** npm and PyPI never allow a version number to be reused, even after
  unpublishing. Fix the problem, bump to the next version and release that.
