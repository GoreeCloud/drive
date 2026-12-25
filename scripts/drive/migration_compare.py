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
MAX_XATTRS = 128
MAX_XATTR_BYTES = 65536
MAX_TOTAL_XATTR_BYTES = 64 * 1024 * 1024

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


def valid_xattr_name(name):
    return (isinstance(name, str) and 0 < len(name.encode("utf-8")) <= 255
            and "." in name and all(name.split(".", 1))
            and all(unicodedata.category(c) not in ("Cc", "Cs") for c in name))


def validate_xattrs(attributes):
    if not isinstance(attributes, list) or len(attributes) > MAX_XATTRS:
        raise ValueError("invalid extended attributes")
    previous = None
    total = 0
    for attr in attributes:
        if not isinstance(attr, dict) or set(attr) != {"name", "size", "sha256"}:
            raise ValueError("invalid extended attribute fields")
        name, size, digest = attr["name"], attr["size"], attr["sha256"]
        if (not valid_xattr_name(name) or (previous is not None and name <= previous)
                or type(size) is not int or not 0 <= size <= MAX_XATTR_BYTES
                or not isinstance(digest, str) or not SHA256.fullmatch(digest)):
            raise ValueError("invalid extended attribute")
        previous = name
        total += size
    return total


def load_metadata_manifest(stream, *, xattrs=False):
    data = stream.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise ValueError("manifest exceeds size limit")
    manifest = json.loads(data, object_pairs_hook=unique_object)
    if (not isinstance(manifest, dict) or set(manifest) != {"schema", "entries"}
            or type(manifest["schema"]) is not int or manifest["schema"] != (3 if xattrs else 2)):
        raise ValueError("unsupported metadata manifest schema")
    entries = manifest["entries"]
    if not isinstance(entries, list) or not 1 <= len(entries) <= MAX_ENTRIES + 1:
        raise ValueError("invalid entry inventory")
    records = {}
    files = total_attrs = 0
    common = {"path", "kind", "mode", "uid", "gid", "mtime_ns"}
    if xattrs:
        common.add("xattrs")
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
        if xattrs:
            total_attrs += validate_xattrs(record["xattrs"])
            if total_attrs > MAX_TOTAL_XATTR_BYTES:
                raise ValueError("extended attribute budget exceeded")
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


def compare_metadata(source, target, *, xattrs=False):
    common = set(source) & set(target)
    type_changed = content_changed = metadata_changed = xattr_changed = acl_changed = 0
    for path in common:
        a, b = source[path], target[path]
        if a["kind"] != b["kind"]:
            type_changed += 1
            continue
        if a["kind"] == "file" and (a["size"], a["sha256"]) != (b["size"], b["sha256"]):
            content_changed += 1
        if any(a[field] != b[field] for field in ("mode", "uid", "gid", "mtime_ns")):
            metadata_changed += 1
        if xattrs:
            aa = {v["name"]: v for v in a["xattrs"]}
            bb = {v["name"]: v for v in b["xattrs"]}
            changed = {name for name in aa.keys() | bb.keys() if aa.get(name) != bb.get(name)}
            if changed:
                xattr_changed += 1
            if changed & {"system.posix_acl_access", "system.posix_acl_default"}:
                acl_changed += 1
    missing, extra = len(set(source) - set(target)), len(set(target) - set(source))
    result = {"source_entries": len(source), "target_entries": len(target),
            "missing": missing, "extra": extra, "type_changed": type_changed,
            "content_changed": content_changed, "metadata_changed": metadata_changed,
            "posix_parity": not any((missing, extra, type_changed, content_changed, metadata_changed))}
    if xattrs:
        result.update(xattr_changed=xattr_changed, acl_changed=acl_changed,
                      visible_metadata_parity=result["posix_parity"] and xattr_changed == 0)
    return result


def inventory_totals(records, *, metadata=False):
    sizes = (record["size"] for record in records.values() if record["kind"] == "file") if metadata else (record[0] for record in records.values())
    count = total = 0
    for size in sizes:
        count += 1
        total += size
    return {"files": count, "bytes": total}


def expected_totals_check(source, target, expected_files, expected_bytes, *, metadata=False):
    expected = {"files": expected_files, "bytes": expected_bytes}
    source_totals = inventory_totals(source, metadata=metadata)
    target_totals = inventory_totals(target, metadata=metadata)
    return {"expected": expected, "source": source_totals, "target": target_totals,
            "matches_expected": source_totals == target_totals == expected}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=pathlib.Path)
    parser.add_argument("target", type=pathlib.Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--metadata", action="store_true", help="require schema 2 POSIX manifests")
    mode.add_argument("--xattrs", action="store_true", help="require schema 3 visible Linux attributes")
    parser.add_argument("--expected-files", type=int, help="independently recorded expected file count")
    parser.add_argument("--expected-bytes", type=int, help="independently recorded expected logical file bytes")
    args = parser.parse_args()
    if (args.expected_files is None) != (args.expected_bytes is None):
        parser.error("both independent expected totals are required")
    if args.expected_files is not None and not (
        0 <= args.expected_files <= MAX_FILES and 0 <= args.expected_bytes <= MAX_FILES * ((1 << 63) - 1)
    ):
        parser.error("expected totals outside inventory limits")
    metadata = args.metadata or args.xattrs
    loader = (lambda stream: load_metadata_manifest(stream, xattrs=args.xattrs)) if metadata else load_manifest
    try:
        with args.source.open("rb") as stream:
            source = loader(stream)
        with args.target.open("rb") as stream:
            target = loader(stream)
        result = compare_metadata(source, target, xattrs=args.xattrs) if metadata else compare(source, target)
    except (OSError, ValueError, RecursionError, UnicodeError):
        print("Invalid or unreadable migration manifest.", file=sys.stderr)
        return 2
    if args.expected_files is not None:
        result["expected_totals"] = expected_totals_check(
            source, target, args.expected_files, args.expected_bytes, metadata=metadata)
    print(json.dumps(result, sort_keys=True))
    key = "visible_metadata_parity" if args.xattrs else "posix_parity" if metadata else "content_parity"
    return 0 if result[key] and result.get("expected_totals", {}).get("matches_expected", True) else 1

if __name__ == "__main__":
    sys.exit(main())
