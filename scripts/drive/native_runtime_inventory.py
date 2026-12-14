# SPDX-License-Identifier: Apache-2.0
"""Report direct ELF runtime requirements from trusted GNU readelf output."""

import argparse
import json
from pathlib import Path
import re
import sys

SONAME = r"[A-Za-z0-9_.+-]+"
INTERPRETER = re.compile(r"\[Requesting program interpreter: (/[^\]\s]+)\]")
NEEDED = re.compile(r"\(NEEDED\)\s+Shared library: \[(" + SONAME + r")\]")
VERSION_FILE = re.compile(r"\bFile: (" + SONAME + r")\s+Cnt: ([0-9]+)\b")
VERSION_NAME = re.compile(r"\bName: (" + SONAME + r")\s+Flags:")
VERSION_SECTION = re.compile(r"^Version needs section .* contains ([0-9]+) entr")
MAX_REPORT_BYTES = 16 * 1024 * 1024


def inventory(report):
    interpreters = INTERPRETER.findall(report)
    libraries = NEEDED.findall(report)
    if len(interpreters) != 1 or not libraries or len(libraries) != len(set(libraries)):
        raise ValueError("expected dynamic ELF interpreter and unique dependencies")
    if sum("(NEEDED)" in line for line in report.splitlines()) != len(libraries):
        raise ValueError("unrecognized NEEDED entry")
    groups = {}
    current = None
    count = None
    expected_groups = None
    in_needs = False
    for line in report.splitlines():
        match = VERSION_SECTION.match(line)
        if match:
            if expected_groups is not None:
                raise ValueError("duplicate version needs section")
            expected_groups = int(match.group(1))
            in_needs = True
            continue
        if not in_needs:
            continue
        if line.startswith("Version "):
            in_needs = False
            continue
        match = VERSION_FILE.search(line)
        if match:
            if current is not None and len(groups[current]) != count:
                raise ValueError("incomplete version group")
            current, size = match.groups()
            count = int(size)
            if current not in libraries or current in groups or count < 1:
                raise ValueError("invalid version dependency")
            groups[current] = set()
            continue
        match = VERSION_NAME.search(line)
        if match:
            if current is None or match.group(1) in groups[current]:
                raise ValueError("invalid version name")
            groups[current].add(match.group(1))
    if expected_groups is None or len(groups) != expected_groups or (
        current is not None and len(groups[current]) != count
    ):
        raise ValueError("missing or incomplete ELF version needs")
    return {
        "schema": 1,
        "classification": "direct-elf-runtime-evidence-only",
        "interpreter": interpreters[0],
        "needed": sorted(libraries),
        "version_needs": {key: sorted(groups[key]) for key in sorted(groups)},
        "has_embedded_search_path": any(
            "(RPATH)" in line or "(RUNPATH)" in line for line in report.splitlines()
        ),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", type=Path, required=True)
    args = parser.parse_args()
    try:
        if not 0 < args.report.stat().st_size <= MAX_REPORT_BYTES:
            raise ValueError("report size outside bound")
        result = inventory(args.report.read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        print(f"runtime evidence inventory failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
