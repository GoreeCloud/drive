# SPDX-License-Identifier: Apache-2.0
"""Inventory root-level license evidence for compiled vendored Go modules."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

NOTICE = re.compile(r"^(?:license|licence|copying|notice)(?:[._-].*)?$", re.I)
MAX_NOTICE = 2 * 1024 * 1024


def valid_module(value):
    return bool(re.fullmatch(r"[A-Za-z0-9._~+/-]+", value)) and all(
        part not in ("", ".", "..") for part in value.split("/")
    )


def inventory(vendor, lines):
    modules = {}
    for line in lines:
        fields = line.split("\t")
        if len(fields) != 4:
            raise ValueError("invalid module inventory row")
        path, version, replacement, replacement_version = fields
        if not valid_module(path) or path in modules or not version.startswith("v"):
            raise ValueError("invalid or duplicate module")
        if replacement == "-":
            if replacement_version != "-":
                raise ValueError("invalid replacement")
        elif not valid_module(replacement) or not replacement_version.startswith("v"):
            raise ValueError("unversioned or local replacement outside scope")
        root = vendor.joinpath(*path.split("/"))
        if not root.is_dir():
            raise ValueError("missing vendored module directory")
        notices = []
        for entry in sorted(root.iterdir()):
            if not NOTICE.fullmatch(entry.name):
                continue
            if entry.is_symlink() or not entry.is_file():
                raise ValueError("unexpected notice entry")
            if not 0 < entry.stat().st_size <= MAX_NOTICE:
                raise ValueError("notice size outside bound")
            data = entry.read_bytes()
            notices.append({
                "path": entry.relative_to(vendor).as_posix(),
                "bytes": len(data),
                "sha256": hashlib.sha256(data).hexdigest(),
            })
        modules[path] = {
            "module": path, "version": version,
            "replacement": None if replacement == "-" else {
                "module": replacement, "version": replacement_version,
            },
            "root_notice_candidates": notices,
        }
    if not modules:
        raise ValueError("empty module inventory")
    records = [modules[path] for path in sorted(modules)]
    missing = [record["module"] for record in records if not record["root_notice_candidates"]]
    return {
        "schema": 1,
        "classification": "root-license-evidence-only",
        "module_count": len(records),
        "replacement_count": sum(record["replacement"] is not None for record in records),
        "modules_with_root_candidates": len(records) - len(missing),
        "modules_without_root_candidates": missing,
        "candidate_file_count": sum(len(record["root_notice_candidates"]) for record in records),
        "modules": records,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--vendor", type=Path, required=True)
    parser.add_argument("--modules", type=Path, required=True)
    args = parser.parse_args()
    try:
        report = inventory(args.vendor, args.modules.read_text(encoding="utf-8").splitlines())
    except (OSError, ValueError) as error:
        print(f"license evidence inventory failed: {error}", file=sys.stderr)
        return 1
    print(json.dumps(report, indent=2, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
