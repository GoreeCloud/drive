# SPDX-License-Identifier: Apache-2.0
"""Compare direct ELF version requirements with reviewed library definitions."""

import argparse
import json
from pathlib import Path
import re
import sys

SECTION = re.compile(r"^Version definition section .* contains ([0-9]+) entr")
DEFINITION = re.compile(r"\bRev: [0-9]+\s+Flags: .*?\s+Index: [0-9]+\s+Cnt: [0-9]+\s+Name: ([A-Za-z0-9_.+-]+)\s*$")
LIBRARIES = ("libc.so.6", "libcrypt.so.1")


def definitions(report, library):
    names = set()
    count = None
    active = False
    for line in report.splitlines():
        match = SECTION.match(line)
        if match:
            if count is not None:
                raise ValueError("duplicate version definition section")
            count = int(match.group(1))
            active = True
            continue
        if not active:
            continue
        if line.startswith("Version "):
            active = False
            continue
        match = DEFINITION.search(line)
        if match:
            name = match.group(1)
            if name in names:
                raise ValueError("duplicate version definition")
            names.add(name)
    if not count or count != len(names) or library not in names:
        raise ValueError("incomplete or mismatched library definitions")
    return names


def compare(requirements, providers):
    if (requirements.get("schema") != 1 or
            requirements.get("classification") != "direct-elf-runtime-evidence-only" or
            requirements.get("interpreter") != "/lib64/ld-linux-x86-64.so.2" or
            requirements.get("has_embedded_search_path") is not False or
            sorted(requirements.get("needed", [])) != sorted(LIBRARIES) or
            set(requirements.get("version_needs", {})) != set(LIBRARIES) or
            set(providers) != set(LIBRARIES)):
        raise ValueError("unqualified direct runtime inventory")
    result = {}
    for library in LIBRARIES:
        required = requirements["version_needs"][library]
        if not required or not isinstance(required, list) or any(
                not isinstance(name, str) or not name for name in required):
            raise ValueError("invalid required version list")
        missing = sorted(set(required) - providers[library])
        result[library] = {"required": sorted(set(required)), "missing": missing}
    return {"schema": 1, "classification": "direct-version-name-coverage-only",
            "all_required_names_present": not any(x["missing"] for x in result.values()),
            "libraries": result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--requirements", type=Path, required=True)
    parser.add_argument("--libc-report", type=Path, required=True)
    parser.add_argument("--libcrypt-report", type=Path, required=True)
    args = parser.parse_args()
    try:
        reports = dict(zip(LIBRARIES, (args.libc_report, args.libcrypt_report)))
        providers = {library: definitions(path.read_text(encoding="utf-8"), library)
                     for library, path in reports.items()}
        result = compare(json.loads(args.requirements.read_text(encoding="utf-8")), providers)
    except (OSError, ValueError, TypeError, AttributeError) as error:
        print(f"runtime version coverage refused: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, sort_keys=True, indent=2))
    return 0 if result["all_required_names_present"] else 1


if __name__ == "__main__":
    sys.exit(main())
