# SPDX-License-Identifier: Apache-2.0
"""Private review bundle of existing root-level third-party notices."""

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile

from module_license_inventory import inventory, MAX_NOTICE
from measure_backend import measure

MAX_TOTAL = 64 * 1024 * 1024
MAX_FILES = 4096


def collect(vendor, rows, revision):
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("expected checkout commit SHA")
    report = inventory(vendor, rows)
    report["source_revision"] = revision
    files = {}
    total = 0
    for module in report["modules"]:
        for notice in module["root_notice_candidates"]:
            name = "notices/" + notice["path"]
            path = vendor / notice["path"]
            if path.is_symlink() or not path.is_file():
                raise ValueError("notice is not a regular file")
            if not 0 < path.stat().st_size <= MAX_NOTICE:
                raise ValueError("notice exceeds size bound")
            data = path.read_bytes()
            if len(data) != notice["bytes"] or hashlib.sha256(data).hexdigest() != notice["sha256"]:
                raise ValueError("notice changed during collection")
            if name in files:
                raise ValueError("duplicate notice")
            files[name] = data
            total += len(data)
            if total > MAX_TOTAL or len(files) > MAX_FILES:
                raise ValueError("notice inventory exceeds bound")
    files["INVENTORY.json"] = (json.dumps(report, sort_keys=True, indent=2) + "\n").encode()
    if total + len(files["INVENTORY.json"]) > MAX_TOTAL:
        raise ValueError("notice evidence exceeds bound")
    return dict(sorted(files.items()))


def info(name):
    entry = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
    entry.create_system = 3
    entry.external_attr = 0o100644 << 16
    entry.compress_type = zipfile.ZIP_STORED
    return entry


def verify(bundle, expected):
    if bundle.is_symlink() or not bundle.is_file() or bundle.stat().st_size > MAX_TOTAL + 4*1024*1024:
        raise ValueError("invalid notice bundle")
    with zipfile.ZipFile(bundle, "r") as archive:
        entries = archive.infolist()
        if [entry.filename for entry in entries] != list(expected):
            raise ValueError("unexpected notice archive inventory")
        for entry in entries:
            target = info(entry.filename)
            if (entry.file_size != len(expected[entry.filename]) or
                    entry.compress_type != target.compress_type or
                    entry.date_time != target.date_time or
                    entry.external_attr != target.external_attr or
                    entry.create_system != target.create_system):
                raise ValueError("unexpected notice archive metadata")
            if archive.read(entry) != expected[entry.filename]:
                raise ValueError("notice archive byte mismatch")


def create(bundle, expected):
    with bundle.open("xb") as stream:
        with zipfile.ZipFile(stream, "w", allowZip64=False) as archive:
            for name, data in expected.items():
                archive.writestr(info(name), data)
    verify(bundle, expected)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("create", "verify"))
    parser.add_argument("--vendor", type=Path, required=True)
    parser.add_argument("--modules", type=Path, required=True)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    args = parser.parse_args()
    try:
        expected = collect(args.vendor, args.modules.read_text(encoding="utf-8").splitlines(), args.revision)
        (create if args.action == "create" else verify)(args.bundle, expected)
        print(json.dumps({"verified": True, "entries": len(expected), **measure(args.bundle)}, sort_keys=True))
    except (OSError, ValueError, zipfile.BadZipFile) as error:
        print(f"notice review bundle refused: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
