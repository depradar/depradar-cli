"""Runs the DepRadar CLI, which is published to npm as `depradar`."""

import os
import shutil
import subprocess
import sys

# Also the version of the npm package to run, so pinning depradar-cli pins the code that runs.
__version__ = "0.2.0"

# With a version, npx always uses the npm package. A bare `depradar` could match another program of that
# name in npm's global bin directory, which Python and Node.js often share (such as /usr/local/bin).
NPM_PACKAGE = f"depradar@{__version__}"


def main() -> int:
    npx = shutil.which("npx")
    if npx is None:
        print(
            "depradar-cli needs Node.js 22.12 or later, and npx was not found on your PATH. "
            "Install it from https://nodejs.org",
            file=sys.stderr,
        )
        return 127

    command = [npx, "--yes", NPM_PACKAGE, *sys.argv[1:]]
    if os.name == "posix":
        # Replace this process, so signals and the exit code go straight through.
        os.execv(npx, command)
    return subprocess.call(command)
