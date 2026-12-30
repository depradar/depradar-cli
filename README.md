<div align="center">
  <a href="https://www.depradar.com">
    <picture>
      <img alt="DepRadar logo" src="https://www.depradar.com/assets/depradar-logo.svg" height="128">
    </picture>
  </a>
  <h1>DepRadar</h1>

<img alt="Static Badge" src="https://img.shields.io/badge/STATUS-IN EARLY ACCESS-red?style=for-the-badge&labelColor=%23000000">
<a href="https://github.com/depradar/depradar-cli/blob/main/LICENSE">
<img alt="Static Badge" src="https://img.shields.io/badge/LICENSE-FSL--1.1-green?style=for-the-badge&labelColor=%23000000"></a>

</div>

## Overview

DepRadar is a powerful CLI tool for secure, simplified dependency management. It scans your project's dependencies and provides insights by uploading results to the DepRadar platform, helping development teams monitor and manage their dependencies effectively.

## Features

- 📊 **Dependency Scanning**: Reads your full dependency tree from your lockfiles, in every project of a repository:
  - JavaScript and TypeScript: npm (`package-lock.json`, `npm-shrinkwrap.json`), pnpm (`pnpm-lock.yaml`), Yarn classic
    and Yarn 2+ (`yarn.lock`), and Bun (`bun.lock`), including workspaces
  - Python: uv (`uv.lock`), Poetry (`poetry.lock`), `pylock.toml` and requirements files
- 🔄 **Repository Integration**: Tracks dependencies across different repositories and branches
- 🔒 **Security Monitoring**: View potential security issues in your dashboard
- 📈 **Team Visibility**: Share dependency insights with your entire team

## Benefits for Teams

- **Visibility**: Get a complete picture of your dependency usage across projects
- **Security**: Stay informed about vulnerabilities affecting your dependencies
- **Consistency**: Ensure consistent dependency usage across repositories
- **Optimization**: Identify opportunities to consolidate and update packages

## Getting Started

### Requirements

Node.js 22.12.0 or later (any current LTS release: 22, 24 or 26), or one of these:

- **Python tooling:** `uvx depradar-cli scan` runs the same CLI. It needs no Node.js on Linux x64, and does on other
  systems. The name includes `-cli` because the `depradar` package on PyPI is a different project, which isn't connected
  to DepRadar.
- **Linux x64 without either:** each [release](https://github.com/depradar/depradar-cli/releases) has the CLI as one
  program, `depradar-linux-x64.tar.gz`, with a checksum. It needs glibc, so not Alpine Linux. To check where it was
  built, run `gh attestation verify depradar-linux-x64.tar.gz --repo depradar/depradar-cli`.

### Quick Setup

1. Sign up for an account at [www.depradar.com](https://www.depradar.com) to generate your API key
2. Set your API key as an environment variable:
   ```bash
   export DEPRADAR_API_KEY="your-api-key"
   ```
3. Run the scan in your project:
   ```bash
   npx depradar scan
   ```
4. Open the link the CLI prints, or go to [app.depradar.com](https://app.depradar.com)

Run it from the root of the repository. It finds every project below, so a monorepo needs one command too.

## Usage

DepRadar is designed to be run directly with npx without installation:

```bash
npx depradar scan [options]
```

### Options

- `-k, --api-key <value>`: Your API key (using environment variable is recommended for security)
- `-r, --repository <value>`: Repository path, such as `acme/api` (optional, detected when omitted)
- `-b, --branch <value>`: Branch name (optional, detected when omitted)
- `-e, --exclude <folder...>`: Folders to leave out of this scan, such as `docs` (optional, see
  [Finding Projects](#finding-projects))
- `-d, --dry-run`: Run the scan and print what would be uploaded, without uploading it. Needs no API key
- `--fail-on-error`: Exit with code 1 when the scan or upload fails, instead of warning and exiting 0 (see
  [CI/CD Integration](#cicd-integration))
- `--fail-on <severity>`: Exit with code 1 when the change adds an issue of this severity or above: `low`, `medium`,
  `high` or `critical` (see [Failing a Build on Vulnerabilities](#failing-a-build-on-vulnerabilities))
- `--fail-on-existing`: With `--fail-on`, also count issues that were already there
- `-v, --version`: Show version information
- `--verbose`: Enable verbose logging

`npx depradar tree` prints the dependency tree of the project in the current folder, without uploading anything.

### Environment Variables

- `DEPRADAR_API_KEY`: Your DepRadar API key (recommended method for security)
- `DEPRADAR_API_URL`: Where to upload results. Defaults to `https://api.depradar.com`
- `DEPRADAR_REPOSITORY`: Repository path, used instead of detecting it. `--repository` takes precedence
- `DEPRADAR_BRANCH`: Branch name, used instead of detecting it. `--branch` takes precedence
- `DEPRADAR_FAIL_ON_ERROR`: Set to `true` or `1` to exit with code 1 when the scan or upload fails, like
  `--fail-on-error`
- `DEPRADAR_FAIL_ON`: A severity to fail the build on, like `--fail-on`, which takes precedence. Ignored when empty
- `DEPRADAR_FAIL_ON_EXISTING`: Set to `true` or `1` to also count issues that were already there, like
  `--fail-on-existing`. Does nothing without a severity
- `DEPRADAR_ERROR_REPORTS`: Set to `true` or `1` to send [error reports](#error-reports) without asking, including from
  CI, or to `false` to never be asked

### Repository and Branch Detection

The repository is identified by its path on the Git host, such as `acme/api` or `group/subgroup/project`, so
repositories with the same name under different owners stay separate. Keep it the same on every scan: case is
ignored, but a different path shows up as a different repository. Repository and branch names can't contain a colon.

The repository path comes from the `origin` remote, or the only remote if there is no `origin`. The branch is the
checked-out branch. CI checkouts usually have a detached HEAD, so there the branch comes from the CI provider's
variables. Supported providers are GitHub Actions, GitLab CI, Bitbucket Pipelines, Azure Pipelines, CircleCI,
Jenkins, Buildkite, Travis CI and AWS CodeBuild. For pull and merge requests, the source branch is used.

The scan stops, rather than guessing, when:

- the CI variables describe a different repository from the one checked out (for example, a workflow that checks
  out another repository and scans it), as the branch variables would be wrong
- it is a tag build, which has no branch

Pass `--repository` and `--branch`, or set `DEPRADAR_REPOSITORY` and `DEPRADAR_BRANCH`, in those cases or on a CI
system not listed above. `--dry-run` prints what was detected, and the request body, without uploading.

### Finding Projects

A project is a folder with its own lockfile, whatever languages it uses. The scan finds every one from the current folder down, uploads the ones that
have changed, and shows them together under the repository:

```
Uploading results for acme/shop (main)
  api       npm     310 packages  unchanged
  apps/web  pnpm  1,598 packages  updated
Not scanned
  e2e-tests       ignored in DepRadar
  examples/basic  test, example or vendored code
See the results at https://app.depradar.com/acme/acme:shop/main
```

- A workspace that shares one lockfile is one project. So is a folder with both a `package-lock.json` and a `uv.lock`.
- Folders whose `package.json` or `pyproject.toml` asks for packages, but that have no lockfile and aren't in a workspace,
  are named, because they can't be scanned.
- It looks at the files Git tracks, and new ones it doesn't ignore. A lockfile that Git ignores is only read in the folder
  the scan runs in, and named elsewhere. Without Git, it looks through every folder except virtual environments and build
  output.
- In a sparse checkout, projects that aren't checked out are named and keep their last results. Projects in Git submodules
  belong to their own repository, so scan them there.
- Folders named `test`, `tests`, `__tests__`, `fixtures`, `__fixtures__`, `testdata`, `example`, `examples`, `vendor`,
  `third_party` and `node_modules` are skipped, with everything below them. To scan one, run the scan from inside it.
- `--exclude docs` leaves a folder out of one scan. To leave a project out of every scan, ignore it in DepRadar.
- Paths are relative to the root of the Git repository, so a scan from inside `api` updates the same project as one from
  the root.

If a lockfile can't be read, the scan says so and carries on with the rest. DepRadar keeps the last results for that
project.

### Python Projects

A folder is read from the first of these it has: `uv.lock`, `poetry.lock`, `pylock.toml`, then its requirements files
(`requirements.txt`, `requirements-dev.txt`, `requirements/*.txt` and similar, with any they include).

What a requirements file can tell DepRadar depends on how it was made:

| Kind | Example | Result |
| --- | --- | --- |
| Compiled with `pip-compile` or `uv pip compile` | `amqp==5.4.2` with `# via kombu` | Every package, and what brought it in |
| Exact versions, as from `pip freeze` | `requests==2.32.3` | Every listed package, but not what brought it in |
| Ranges, no version, or a Git or other URL | `requests>=2.0` | Listed as having no exact version, and not checked |

DepRadar doesn't guess a version it can't see. To have every package checked, lock them with `uv pip compile` or
`pip-compile`. Files with `dev`, `test`, `lint` or `docs` in their name are read as development dependencies.
Constraints files only supply versions. If a line can't be read, the scan says which.

### Runtime Detection

The scan also reports the major Node.js version and the Python version each project targets, shown under Runtimes & engines in the dashboard.
The Node.js version comes from the first of these in the project's folder that names one:

1. `.nvmrc`
2. `.node-version`
3. `engines.node` in `package.json`

A project below the root of its Git repository, as in a monorepo, falls back to the same files at the repository root.
Versions such as `18.17.0`, `v18`, `lts/hydrogen` and `18.x` are reported as `18`, and a range such as `^18.12 || >=20`
as the lowest major it allows. Values that name no version, such as `node`, `lts/*` or `system`, are skipped. If no
version is found, none is reported. `--verbose` shows where the version came from.

The Python version comes from `.python-version`, or else the lowest one `requires-python` allows, such as `3.12`.

### CI/CD Integration

For CI/CD environments, simply set the API key as a secure environment variable:

```bash
# API key should be set as a secret in your CI system
npx depradar scan
```

By default the scan never fails your build. If something goes wrong with it, it prints a one-line warning naming the cause
and exits 0, so a DepRadar problem doesn't block a deploy. This covers the API being unreachable or not answering,
server errors, an API key that isn't recognised (`API key not recognised: check the DEPRADAR_API_KEY secret`), plan
limits on repositories and branches, a missing API key, and local problems such as a missing lock file or a repository
or branch that can't be detected. If DepRadar is rate limiting uploads, the scan also prints a warning and exits 0.

Each request times out after 30 seconds. After a network error, a timeout or a server error (5xx) the upload is
retried once, 2 seconds later. Other errors, such as an invalid API key, are not retried.

On GitHub Actions the warning is also written as a `::warning` annotation, so it shows on the workflow run summary and
not only in the step log. Check it after setting up a new workflow: a mistyped `DEPRADAR_API_KEY` secret gives a green
build with nothing uploaded.

Failing open is safe because DepRadar flags a repository that stops reporting, so a scan that keeps failing doesn't go
unnoticed. If you would rather have failures stop the build, pass `--fail-on-error` or set
`DEPRADAR_FAIL_ON_ERROR=true`: every failure above then exits 1, and on GitHub Actions is annotated as an `::error`.

To check what would be sent without uploading, run `npx depradar scan --dry-run`. It prints everything as JSON, checked
against the upload schema, and needs no API key. A scan sends:

- the repository and branch, the branch a pull request will be merged into, and the CLI version
- the path of each project folder, and of the folders skipped by name
- each project's package manager, Node.js and Python versions, and packages with their versions and how they depend on
  each other

It never sends your source code, environment variables, secrets or paths outside the repository. Usernames, passwords and
query strings are removed from URLs.

### Failing a Build on Vulnerabilities

This is off unless you ask for it, and works on every plan:

| Command | Fails when |
| --- | --- |
| `npx depradar scan` | Never on vulnerabilities |
| `npx depradar scan --fail-on high` | The scan brings in an issue rated high or above |
| `npx depradar scan --fail-on high --fail-on-existing` | The branch has any open issue rated high or above |

`--fail-on` alone suits pull requests, because existing issues don't block unrelated work. Adding `--fail-on-existing`
suits a release branch that is about to be deployed.

After the upload, the CLI waits for DepRadar to check the packages. If any issue counts, it prints how many there are by
severity and the package, advisory and fixed version of each, and exits 1:

```
Updates 2 packages. Introduces 1 issue and fixes 4 issues.
Found 1 new issue rated high or above
New issues by severity: 1 critical, 1 medium
  critical: minimist@1.2.0 in apps/web, GHSA-xvch-5gv4-984h, fixed in 1.2.6
```

- On a pull request or any other branch, **new** means in a package the branch adds or changes, and not already open
  anywhere in the repository on the default branch. An issue the default branch has fixed since doesn't count, because
  merging won't bring it back. The CLI says how many of those there are.
- On the default branch and other monitored branches, new means not there in the branch's previous scan.
- With no default branch results to compare with, the scan prints a warning and passes. Scan the default branch first.
- Projects that couldn't be read, or that your plan has no room for, are named. With `--fail-on-error` they exit 1.
- Each severity includes everything above it. Malicious packages rank above critical, so every severity includes them.
- Unscored advisories only count with `--fail-on low`. The severity counts always show them.
- Advisories your team has accepted for the project don't count.
- If a project can't be uploaded, the others are still checked, and the CLI names the one that wasn't.
- If the check isn't finished within 2 minutes, DepRadar can't be reached or the upload is rate limited, the scan prints
  a warning and passes. With `--fail-on-error` it exits 1 instead.
- If only some packages couldn't be checked, the CLI says how many, and the result covers the rest.
- A severity that isn't one of the four exits 1 without uploading, so that a typo doesn't look like a pass.

### Error Reports

When a scan fails before it starts, for example because there is no supported lock file, DepRadar doesn't hear about
it. In a terminal, the CLI shows a short error report and asks whether to send it. Nothing is sent
unless you answer `y`, and it asks each time.

In CI there is nobody to ask, so no report is sent unless you set `DEPRADAR_ERROR_REPORTS=true`.

A report contains only:

- an error code, such as `no_lock_file` or `branch_not_detected`
- the package manager the project seems to use instead, from a fixed list
- the CI provider, from a fixed list
- the CLI version

It never contains the error message, file paths, file contents, or repository, branch or package names. It is sent with
your API key, so it is linked to your team. No report is offered without an API key, in a dry run, or when
`DEPRADAR_API_URL` points to another server. `errorReportCreateRequestSchema` in
[`packages/schema`](packages/schema/src/errorReport.ts) defines the format.

For detailed CI/CD setup guides, see our [CI/CD Integration Documentation](https://www.depradar.com/docs/ci-cd).

## Dashboard

After scanning, visit [app.depradar.com](https://app.depradar.com) to view your dependency insights, including:

- Dependency versions across repositories
- Security vulnerabilities, and the versions that fix them
- Dependency usage patterns

## Support

- Documentation: [www.depradar.com/docs](https://www.depradar.com/docs)
- Issues: [GitHub Issues](https://github.com/depradar/depradar-cli/issues)
- Email: [hello@depradar.com](mailto:hello@depradar.com)

## Contributing

Bug reports and feature requests are welcome as [issues](https://github.com/depradar/depradar-cli/issues). We don't
accept pull requests from outside the team. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

The CLI and the `@depradar/schema` package in [`packages/schema`](packages/schema) are source available under the
[Functional Source License 1.1](LICENSE) (FSL-1.1-ALv2). You can read, run, change and share the code for any purpose
except offering it to others in a competing commercial product or service. Each version is also available under the
Apache License 2.0 two years after its release.

Versions up to 0.3.0 of the CLI were released under the Apache License 2.0, and versions up to 0.6.0 of
`@depradar/schema` under the MIT License.

The published CLI bundles a few open source packages (such as commander, smol-toml, yaml and zod). The build writes their
licenses to `dist/THIRD_PARTY_LICENSES.txt`, which ships in the npm package.

## Trademarks

DepRadar and the DepRadar logo are trademarks of Engarto Ltd. The license above does not grant permission to use them,
except as needed to describe where the software comes from.

---

<div align="center">
  <p>© 2025–2026 Engarto Ltd</p>
</div>
