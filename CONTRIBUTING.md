# Contributing to DepRadar CLI

Thanks for helping to improve DepRadar. This guide covers how to set up the project, what a pull request needs, and
the Developer Certificate of Origin (DCO) sign-off that every commit must carry.

Everyone taking part in the project is expected to follow the [code of conduct](CODE_OF_CONDUCT.md).

## Reporting bugs and requesting features

Open an issue at [github.com/depradar/depradar-cli/issues](https://github.com/depradar/depradar-cli/issues) and pick
the bug report or feature request form.

**Don't report security vulnerabilities in public issues.** See the [security policy](SECURITY.md) for how to report
them privately.

For anything larger than a small fix, open an issue first so we can agree on the approach before you spend time on
it.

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
| `npm test` | Runs the test suite |
| `npm run lint` | Runs ESLint |
| `npm run typecheck` | Type-checks the CLI and the schema package |
| `node dist/cli.js --help` | Runs your local build |

The repository has two packages: the CLI at the root, and `@depradar/schema` in `packages/schema`, which defines the
data the CLI sends to the DepRadar API. Changes to the schema must stay backwards compatible, because released CLI
versions keep running in CI pipelines indefinitely: add optional fields, never remove or tighten existing ones.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Make your change, with tests where it makes sense. Keep each pull request to one change: unrelated fixes are easier
   to review separately.
3. Update the README if you change commands, options or output.
4. Run `npm run lint`, `npm run typecheck` and `npm test` before pushing.
5. Sign off every commit (see below).
6. Open a pull request against `main` and fill in the template.

Write commit messages with a short summary line in the imperative mood, such as "Add support for bun.lock", followed
by a blank line and more detail if the change needs it.

CI runs lint, typecheck, the tests on every supported Node.js version and a build, and the
[DCO app](https://github.com/apps/dco) checks that every commit is signed off. A pull request can be merged once these
pass and a maintainer has approved it. CI doesn't run on draft pull requests, only once they are marked ready for
review.

## Developer Certificate of Origin

This project uses the [Developer Certificate of Origin](https://developercertificate.org/) (DCO) instead of a
contributor license agreement. By signing off a commit, you certify that you wrote the change, or otherwise have the
right to submit it, under the project's open source license: [Apache-2.0](LICENSE) for the CLI and
[MIT](packages/schema/LICENSE) for `packages/schema`.

The full text of the DCO:

```
Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

### Signing off your commits

Add a `Signed-off-by` line to every commit message with your real name and the email address you commit with. Git
does this for you with `-s`:

```bash
git commit -s -m "Add support for bun.lock"
```

This adds a line like:

```
Signed-off-by: Jane Smith <jane@example.com>
```

The name and email come from your Git configuration (`git config user.name` and `git config user.email`), and the
email must match the commit's author email.

### Fixing a missing sign-off

If the DCO check fails, its details page lists the commits without a sign-off. Add the sign-off to the commits in
your pull request and force-push:

```bash
git commit --amend --no-edit -s           # just the last commit
git rebase --signoff main                 # every commit since your branch left main
git push --force-with-lease
```

## License

By contributing, you agree that your contributions are licensed under the [Apache License 2.0](LICENSE), or the
[MIT License](packages/schema/LICENSE) for changes to `packages/schema`. You keep the copyright to your contributions.
