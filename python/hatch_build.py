"""Adds the compiled CLI to the wheel for Linux x64, so that it runs without Node.js.

DEPRADAR_PROGRAM_DIR names the folder that `npm run build:binary` writes. Without it, the wheel is the launcher alone.
"""

import os

from hatchling.builders.hooks.plugin.interface import BuildHookInterface


class ProgramBuildHook(BuildHookInterface):
    def initialize(self, version, build_data):
        folder = os.environ.get("DEPRADAR_PROGRAM_DIR")
        if not folder:
            return
        if not os.path.isfile(os.path.join(folder, "depradar")):
            raise FileNotFoundError(f"DEPRADAR_PROGRAM_DIR has no program in it: {folder}")
        build_data["pure_python"] = False
        # Any Python 3, on any Linux with glibc 2.17 or later. Alpine Linux gets the launcher.
        build_data["tag"] = "py3-none-manylinux_2_17_x86_64"
        build_data["force_include"][os.path.abspath(folder)] = "depradar_cli/program"
