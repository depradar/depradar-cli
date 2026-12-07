<div align="center">
  <a href="https://www.depradar.com">
    <picture>
      <img alt="DepRadar logo" src="https://www.depradar.com/assets/depradar-logo.svg" height="128">
    </picture>
  </a>
  <h1>DepRadar</h1>

<img alt="Static Badge" src="https://img.shields.io/badge/STATUS-IN DEVELOPMENT-red?style=for-the-badge&labelColor=%23000000">
<a href="https://github.com/depradar/depradar-cli/blob/main/LICENSE">
<img alt="Static Badge" src="https://img.shields.io/badge/LICENSE-Apache%202.0-green?style=for-the-badge&labelColor=%23000000"></a>

</div>

## Overview

DepRadar is a powerful CLI tool for secure, simplified dependency management. It scans your project's dependencies and provides insights by uploading results to the DepRadar platform, helping development teams monitor and manage their dependencies effectively.

## Features

- 📊 **Dependency Scanning**: Reads your full dependency tree from your lockfile: npm (`package-lock.json`, `npm-shrinkwrap.json`), pnpm (`pnpm-lock.yaml`), Yarn classic and Yarn 2+ (`yarn.lock`), and Bun (`bun.lock`), including workspaces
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

- Node.js 22.12.0 or later (any current LTS release: 22, 24 or 26)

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

## Usage

DepRadar is designed to be run directly with npx without installation:

```bash
npx depradar scan [options]
```

### Options

- `-k, --api-key <value>`: Your API key (using environment variable is recommended for security)
- `-r, --repository <value>`: Repository path, such as `acme/api` (optional, detected when omitted)
- `-b, --branch <value>`: Branch name (optional, detected when omitted)
- `-p, --project <name>`: Project within a monorepo, such as `frontend`, appended to the repository path after a colon (optional)
- `-d, --dry-run`: Run scan without uploading results
- `-v, --version`: Show version information
- `--verbose`: Enable verbose logging

### Environment Variables

- `DEPRADAR_API_KEY`: Your DepRadar API key (recommended method for security)
- `DEPRADAR_API_URL`: Where to upload results. Defaults to `https://api.depradar.com`
- `DEPRADAR_REPOSITORY`: Repository path, used instead of detecting it. `--repository` takes precedence
- `DEPRADAR_BRANCH`: Branch name, used instead of detecting it. `--branch` takes precedence
- `DEPRADAR_PROJECT`: Project within a monorepo. Ignored when empty. `--project` takes precedence

### Repository and Branch Detection

The repository is identified by its path on the Git host, such as `acme/api` or `group/subgroup/project`, so
repositories with the same name under different owners stay separate. Keep it the same on every scan: case is
ignored, but a different path shows up as a different repository.

The repository path comes from the `origin` remote, or the only remote if there is no `origin`. The branch is the
checked-out branch. CI checkouts usually have a detached HEAD, so there the branch comes from the CI provider's
variables. Supported providers are GitHub Actions, GitLab CI, Bitbucket Pipelines, Azure Pipelines, CircleCI,
Jenkins, Buildkite, Travis CI and AWS CodeBuild. For pull and merge requests, the source branch is used.

The scan fails, rather than guessing, when:

- the CI variables describe a different repository from the one checked out (for example, a workflow that checks
  out another repository and scans it), as the branch variables would be wrong
- it is a tag build, which has no branch

Pass `--repository` and `--branch`, or set `DEPRADAR_REPOSITORY` and `DEPRADAR_BRANCH`, in those cases or on a CI
system not listed above. `--dry-run` prints what was detected without uploading.

#### Monorepos

When a repository has several lock files, scan each from its own directory and name the project with `--project` or
`DEPRADAR_PROJECT`. The project is appended to the repository path after a colon, whether that was passed in or
detected, so each project shows up as its own repository and counts as one towards your plan's repository limit:

```bash
# In a clone of acme/shop
(cd packages/frontend && npx depradar scan --project frontend)  # reported as acme/shop:frontend
(cd packages/api && npx depradar scan --project api)            # reported as acme/shop:api
```

Nested names such as `apps/web` are allowed. An empty `--project` fails the scan, as does a name with leading, trailing
or repeated slashes, `.` or `..` segments, whitespace, backslashes or colons. An empty `DEPRADAR_PROJECT` is ignored,
like the other `DEPRADAR_` variables, so the scan uploads under the bare repository.

#### Runtime Detection

The scan also reports the major Node.js version the project targets, shown under Runtimes & engines in the dashboard.
It comes from the first of these in the scanned directory that names a version:

1. `.nvmrc`
2. `.node-version`
3. `engines.node` in `package.json`

A project below the root of its Git repository, as in a monorepo, falls back to the same files at the repository root.
Versions such as `18.17.0`, `v18`, `lts/hydrogen` and `18.x` are reported as `18`, and a range such as `^18.12 || >=20`
as the lowest major it allows. Values that name no version, such as `node`, `lts/*` or `system`, are skipped. If no
version is found, none is reported. `--verbose` shows where the version came from.

### CI/CD Integration

For CI/CD environments, simply set the API key as a secure environment variable:

```bash
# API key should be set as a secret in your CI system
npx depradar scan
```

The scan exits with a non-zero code if it can't read the lock file, can't detect the repository or branch, or the
upload fails, so the CI step fails rather than passing with nothing uploaded. If DepRadar is rate limiting uploads,
the scan prints a warning and exits 0.

For detailed CI/CD setup guides, see our [CI/CD Integration Documentation](https://www.depradar.com/docs/ci-cd).

## Dashboard

After scanning, visit [app.depradar.com](https://app.depradar.com) to view your dependency insights, including:

- Dependency versions across repositories
- Security vulnerabilities
- Outdated packages
- Dependency usage patterns

## Support

- Documentation: [www.depradar.com/docs](https://www.depradar.com/docs)
- Issues: [GitHub Issues](https://github.com/depradar/depradar-cli/issues)
- Email: [hello@depradar.com](mailto:hello@depradar.com)

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for how to set up the project and open a pull request. Every commit needs a [DCO](CONTRIBUTING.md#developer-certificate-of-origin) sign-off (`git commit -s`).

## License

This project is licensed under the [Apache License 2.0](LICENSE). The `@depradar/schema` package in
[`packages/schema`](packages/schema) is licensed under the [MIT License](packages/schema/LICENSE).

## Trademarks

DepRadar and the DepRadar logo are trademarks of Engarto Ltd. The licenses above do not grant permission to use them,
except as needed to describe where the software comes from.

---

<div align="center">
  <p>© 2025–2026 Engarto Ltd</p>
  <p>Made with ❤️ for the open source community</p>
</div>
