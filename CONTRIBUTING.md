# Contributing to DepRadar CLI

The code is public so that anyone can check what the CLI does and what it sends. We welcome bug reports and ideas, but
don't accept pull requests from outside the team.

Everyone taking part in the project is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Reporting bugs and requesting features

Open an issue at [github.com/depradar/depradar-cli/issues](https://github.com/depradar/depradar-cli/issues) and pick
the bug report or feature request form.

**Don't report security vulnerabilities in public issues.** See the [security policy](SECURITY.md) for how to report
them privately.

## Development setup

To work on the CLI you need **Node.js 22.18+, 24.11+ or 26+**, because the build tools require it. This is separate
from the CLI's own requirement: the published CLI runs on Node.js 22.12 or later, as stated in the README and in
`engines` in `package.json`.

```bash
git clone https://github.com/depradar/depradar-cli.git
cd depradar-cli
npm ci
```

| Command | What it does |
| --- | --- |
| `npm run build` | Builds `@depradar/schema` and the CLI into `dist/` |
| `npm run build:binary` | Also builds the program for Linux x64 into `release/`. Needs Linux. `scripts/test-binary.sh` checks it |
| `npm test` | Runs the test suite |
| `npm run lint` | Runs ESLint |
| `npm run typecheck` | Type-checks the CLI and the schema package |
| `node dist/cli.js --help` | Runs your local build |

The repository has two packages: the CLI at the root, and `@depradar/schema` in `packages/schema`, which defines the
data the CLI sends to the DepRadar API. Changes to the schema must stay backwards compatible, because released CLI
versions keep running in CI pipelines indefinitely: add optional fields, never remove or tighten existing ones.

## Pull requests

For the team:

1. Create a branch from `main`.
2. Make your change, with tests where it makes sense. Keep each pull request to one change.
3. Update the README if you change commands, options or output.
4. Run `npm run lint`, `npm run typecheck` and `npm test` before pushing.
5. Sign off every commit with `git commit -s`. The [DCO app](https://github.com/apps/dco) checks this.
6. Open a pull request against `main` and fill in the template.

Write commit messages with a short summary line in the imperative mood, such as "Add support for bun.lock", followed
by a blank line and more detail if the change needs it.

CI runs lint, typecheck, the tests on every supported Node.js version and a build. It doesn't run on draft pull
requests, only once they are marked ready for review.

To add a missing sign-off:

```bash
git commit --amend --no-edit -s           # just the last commit
git rebase --signoff main                 # every commit since your branch left main
git push --force-with-lease
```
