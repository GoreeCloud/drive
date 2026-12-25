# SPDX-License-Identifier: Apache-2.0
"""Run the unchanged Android CI build, with one narrowly scoped resolution retry."""
import subprocess
import sys
import tempfile
import time

COMMAND = ["gradle", "-p", "apps/android", ":app:testDebugUnitTest",
           ":app:assembleDebug", "--no-daemon", "--max-workers=2"]
PLUGIN = "Plugin [id: 'org.jetbrains.kotlin.plugin.compose', version: '2.2.10', apply: false] was not found"
MARKER = "could not resolve plugin artifact 'org.jetbrains.kotlin.plugin.compose:org.jetbrains.kotlin.plugin.compose.gradle.plugin:2.2.10'"


def eligible(output):
    return (PLUGIN in output and MARKER in output and
            "FAILURE: Build failed with an exception." in output and
            "Build file " in output and "apps/android/build.gradle.kts" in output and
            "> Task " not in output)


def attempt():
    # Keep the full diagnostic in the existing CI log; do not publish a scan.
    with tempfile.TemporaryFile(mode="w+b") as log:
        result = subprocess.run(COMMAND, stdout=log, stderr=subprocess.STDOUT, check=False)
        log.seek(0)
        output = log.read().decode("utf-8", errors="replace")
    print(output, end="", flush=True)
    return result.returncode, output


def run(build=attempt, wait=time.sleep):
    code, output = build()
    if code != 1 or not eligible(output):
        return code
    print("Pinned Compose plugin resolution failed before tasks; retrying once.", flush=True)
    wait(15)
    code, _ = build()
    return code


if __name__ == "__main__":
    sys.exit(run())
