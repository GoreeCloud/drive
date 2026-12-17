# SPDX-License-Identifier: Apache-2.0
"""Offline development executable comparison; not a release attestation."""

import argparse
import hashlib
import json
import re
import stat
import sys
from pathlib import Path

CHUNK = 1024 * 1024
PROFILES = {
    "standard": "disable_crypt",
    "no-legacy-ui": "disable_crypt,drive_no_office,drive_no_web",
}


def measure(path):
    """Measure a nonempty regular file from the isolated build directory."""
    if path.is_symlink() or not stat.S_ISREG(path.stat().st_mode):
        raise ValueError("expected a regular executable file")
    digest = hashlib.sha256()
    size = 0
    with path.open("rb") as stream:
        while chunk := stream.read(CHUNK):
            digest.update(chunk)
            size += len(chunk)
    if not size:
        raise ValueError("empty executable file")
    return {"bytes": size, "sha256": digest.hexdigest()}


def compare(standard, reduced, revision, toolchain):
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("expected a full Git commit SHA")
    if not toolchain.strip():
        raise ValueError("missing toolchain identifier")
    if standard.samefile(reduced):
        raise ValueError("comparison requires two distinct files")
    full = measure(standard)
    compact = measure(reduced)
    return {
        "schema": 1,
        "classification": "development-compile-only",
        "source_revision": revision,
        "toolchain": toolchain,
        "build": {"mod": "vendor", "trimpath": True},
        "profiles": {
            "standard": {"tags": PROFILES["standard"], **full},
            "no-legacy-ui": {"tags": PROFILES["no-legacy-ui"], **compact},
        },
        "reduction_bytes": full["bytes"] - compact["bytes"],
        "reduction_percent": round(
            100 * (full["bytes"] - compact["bytes"]) / full["bytes"], 4
        ),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--standard", type=Path, required=True)
    parser.add_argument("--reduced", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--toolchain", required=True)
    args = parser.parse_args()
    try:
        result = compare(args.standard, args.reduced, args.revision, args.toolchain)
    except (OSError, ValueError) as error:
        print(f"measurement failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
