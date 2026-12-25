# SPDX-License-Identifier: Apache-2.0
"""Compare offline Go package inventories; not a runtime service inventory."""

import argparse
from collections import Counter
import json
from pathlib import Path
import re
import sys

SERVICE_PREFIX = "github.com/opencloud-eu/opencloud/services/"


def read_packages(path):
    """Read one package per line, refusing empty or ambiguous inventories."""
    lines = path.read_text(encoding="utf-8").splitlines()
    if not lines or any(not re.fullmatch(r"[A-Za-z0-9._~+/-]+", line) for line in lines):
        raise ValueError("invalid package inventory")
    if len(set(lines)) != len(lines):
        raise ValueError("duplicate package in inventory")
    return set(lines)


def service_counts(packages):
    return Counter(
        package[len(SERVICE_PREFIX):].split("/", 1)[0]
        for package in packages
        if package.startswith(SERVICE_PREFIX) and len(package) > len(SERVICE_PREFIX)
    )


def compare(standard, reduced):
    full_counts = service_counts(standard)
    reduced_counts = service_counts(reduced)
    return {
        "schema": 1,
        "classification": "compile-dependency-inventory",
        "standard_count": len(standard),
        "reduced_count": len(reduced),
        "removed": sorted(standard - reduced),
        "added": sorted(reduced - standard),
        "services": {
            name: {"standard": full_counts[name], "reduced": reduced_counts[name]}
            for name in sorted(full_counts.keys() | reduced_counts.keys())
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--standard", type=Path, required=True)
    parser.add_argument("--reduced", type=Path, required=True)
    args = parser.parse_args()
    try:
        result = compare(read_packages(args.standard), read_packages(args.reduced))
    except (OSError, ValueError) as error:
        print(f"inventory comparison failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
