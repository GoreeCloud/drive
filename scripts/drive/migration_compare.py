#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Offline comparison of independently collected content and POSIX metadata manifests."""
import argparse
import json
import pathlib
import re
import sys
import unicodedata

MAX_ENTRIES = 200_000
MAX_DEPTH = 64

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


def load_metadata_manifest(stream):
    data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("manifest exceeds size limit")
    manifest = json.loads(data, object_pairs_hook=unique_object)
    if (not isinstance(manifest, dict) or set(manifest) != {"schema", "entries"}
            or type(manifest["schema"]) is not int or manifest["schema"] != 2):
        raise ValueError("unsupported metadata manifest schema")
    entries = manifest["entries"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= MAX_ENTRIES + 1:
        raise ValueError("invalid entry inventory")
    records = {}
    files = 0
    common = {"path", "kind", "mode", "uid", "gid", "mtime_ns"}
    for record in entries:
        if not isinstance(record, dict) or record.get("kind") not in ("file", "directory"):
            raise ValueError("invalid entry type")
        kind = record["kind"]
        fields = common | ({"size", "sha256"} if kind == "file" else set())
        if set(record) != fields:
            raise ValueError("invalid entry fields")
        path = record["path"]
        if not (valid_path(path) or (path == "" and kind == "directory")) or path in records:
            raise ValueError("invalid or duplicate path")
        if path and len(path.split("/")) > MAX_DEPTH + (kind == "file"):
            raise ValueError("entry depth exceeded")
        for name, lower, upper in (("mode", 0, 0o7777), ("uid", 0, (1 << 32) - 2),
                                   ("gid", 0, (1 << 32) - 2),
                                   ("mtime_ns", -(1 << 63), (1 << 63) - 1)):
            value = record[name]
            if type(value) is not int or not lower <= value <= upper:
                raise ValueError("invalid metadata value")
        if kind == "file":
            files += 1
            if (files > MAX_FILES or type(record["size"]) is not int
                    or not 0 <= record["size"] <= (1 << 63) - 1
                    or not isinstance(record["sha256"], str)
                    or not SHA256.fullmatch(record["sha256"])):
                raise ValueError("invalid file metadata")
        records[path] = record
    if "" not in records or records[""]["kind"] != "directory":
        raise ValueError("missing root directory")
    for path in records:
        if not path:
            continue
        parent = path.rpartition("/")[0]
        if parent not in records or records[parent]["kind"] != "directory":
            raise ValueError("missing or invalid parent directory")
    return records


def compare_metadata(source, target):
    common = set(source) & set(target)
    type_changed = content_changed = metadata_changed = 0
    for path in common:
        a, b = source[path], target[path]
        if a["kind"] != b["kind"]:
            type_changed += 1
            continue
        if a["kind"] == "file" and (a["size"], a["sha256"]) != (b["size"], b["sha256"]):
            content_changed += 1
        if any(a[field] != b[field] for field in ("mode", "uid", "gid", "mtime_ns")):
            metadata_changed += 1
    missing, extra = len(set(source) - set(target)), len(set(target) - set(source))
    return {"source_entries": len(source), "target_entries": len(target),
            "missing": missing, "extra": extra, "type_changed": type_changed,
            "content_changed": content_changed, "metadata_changed": metadata_changed,
            "posix_parity": not any((missing, extra, type_changed, content_changed, metadata_changed))}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=pathlib.Path)
    parser.add_argument("target", type=pathlib.Path)
    parser.add_argument("--metadata", action="store_true", help="require schema 2 POSIX manifests")
    args = parser.parse_args()
    loader = load_metadata_manifest if args.metadata else load_manifest
    try:
        with args.source.open("rb") as stream:
            source = loader(stream)
        with args.target.open("rb") as stream:
            target = loader(stream)
        result = compare_metadata(source, target) if args.metadata else compare(source, target)
    except (OSError, ValueError, RecursionError, UnicodeError):
        print("Invalid or unreadable migration manifest.", file=sys.stderr)
        return 2
    print(json.dumps(result, sort_keys=True))
    return 0 if result["posix_parity" if args.metadata else "content_parity"] else 1

if __name__ == "__main__":
    sys.exit(main())
