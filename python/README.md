# depradar-cli

Runs the [DepRadar](https://www.depradar.com) CLI from Python tooling such as `uvx` and `pipx`. DepRadar scans your
project's dependencies and reports them to your DepRadar dashboard.

On Linux x64 with glibc, this package has everything it needs. On other systems, including macOS, Windows, Alpine Linux
and Linux on Arm, it uses `npx` to download and run the same version of the
[`depradar`](https://www.npmjs.com/package/depradar) npm package, so it needs **Node.js 22.12 or later** there.

DepRadar scans Python projects that use uv, Poetry, `pylock.toml` or requirements files, and JavaScript and TypeScript
projects that use npm, pnpm, Yarn or Bun. One scan covers every project in a repository.

## Usage

```bash
export DEPRADAR_API_KEY="your-api-key"
uvx depradar-cli scan
```

Or install it with `pipx install depradar-cli` and run `depradar-cli scan`. All arguments are passed to the CLI. See
the [CLI documentation](https://github.com/depradar/depradar-cli#usage) for the options.

To run the same version every time, such as in CI, pin it: `uvx depradar-cli@1.0.0 scan`. Its version is always the same as
the npm package's.

The `depradar` package on PyPI is a different project and isn't connected to DepRadar.

## License

[Functional Source License 1.1](https://github.com/depradar/depradar-cli/blob/main/LICENSE) (FSL-1.1-ALv2). DepRadar and the DepRadar logo are
trademarks of Engarto Ltd. The program for Linux x64 includes open source software. Its licenses are beside it, in
`depradar_cli/program`.
