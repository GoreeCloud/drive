#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Offline comparison of independently collected content-only migration manifests."""
import argparse
import json
import pathlib
import re
import sys
import unicodedata

MAX_BYTES = 32 * 1024 * 1024
MAX_FILES = 100_000
SHA256 = re.compile(r"[0-9a-f]{64}")

def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON field")
        result[key] = value
    return result

def valid_path(value):
    return (isinstance(value, str) and 0 < len(value.encode("utf-8")) <= 4096
            and "\\" not in value
            and all(unicodedata.category(c) not in ("Cc", "Cs") for c in value)
            and all(part not in ("", ".", "..") for part in value.split("/")))

def load_manifest(stream):
    data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("manifest exceeds size limit")
    manifest = json.loads(data, object_pairs_hook=unique_object)
    if not isinstance(manifest, dict) or set(manifest) != {"schema", "files"} or type(manifest["schema"]) is not int or manifest["schema"] != 1:
        raise ValueError("unsupported manifest schema")
    files = manifest["files"]
    if not isinstance(files, list) or len(files) > MAX_FILES:
        raise ValueError("invalid file inventory")
    records = {}
    for record in files:
        if not isinstance(record, dict) or set(record) != {"path", "size", "sha256"}:
            raise ValueError("invalid file record")
        path, size, digest = record["path"], record["size"], record["sha256"]
        if not valid_path(path) or path in records:
            raise ValueError("invalid or duplicate relative path")
        if type(size) is not int or not 0 <= size <= (1 << 63) - 1:
            raise ValueError("invalid file size")
        if not isinstance(digest, str) or not SHA256.fullmatch(digest):
            raise ValueError("invalid SHA-256")
        records[path] = (size, digest)
    return records

def compare(source, target):
    source_paths, target_paths = set(source), set(target)
    common = source_paths & target_paths
    changed = sum(source[p] != target[p] for p in common)
    missing = len(source_paths - target_paths)
    extra = len(target_paths - source_paths)
    return {"source_files": len(source), "target_files": len(target),
            "matching": len(common) - changed, "changed": changed,
            "missing": missing, "extra": extra,
            "content_parity": changed == missing == extra == 0}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=pathlib.Path)
    parser.add_argument("target", type=pathlib.Path)
    args = parser.parse_args()
    try:
        with args.source.open("rb") as stream:
            source = load_manifest(stream)
        with args.target.open("rb") as stream:
            target = load_manifest(stream)
        result = compare(source, target)
    except (OSError, ValueError, RecursionError, UnicodeError):
        print("Invalid or unreadable migration manifest.", file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True))
    return 0 if result["content_parity"] else 1

if __name__ == "__main__":
    sys.exit(main())
