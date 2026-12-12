#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Collect a bounded content manifest from an isolated, frozen POSIX tree."""
import argparse
import hashlib
import json
import os
import stat
import sys

from migration_compare import MAX_BYTES, MAX_FILES, MAX_ENTRIES, MAX_DEPTH, valid_path
CHUNK = 1024 * 1024
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC


def fingerprint(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_nlink,
            info.st_size, info.st_mtime_ns, info.st_ctime_ns, info.st_uid, info.st_gid)


def unchanged(before, after):
    if fingerprint(before) != fingerprint(after):
        raise ValueError("tree changed during collection")


def open_root(path):
    # Resolve each supplied path component without following symbolic links.
    if ".." in os.fspath(path).split("/"):
        raise ValueError("parent traversal is not an inventory target")
    fd = os.open("/", DIR_FLAGS)
    try:
        for component in os.path.abspath(path).split("/")[1:]:
            if component:
                child = os.open(component, DIR_FLAGS, dir_fd=fd)
                os.close(fd)
                fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise


def collect(root, max_bytes, *, metadata=False):
    if type(max_bytes) is not int or not 0 <= max_bytes <= (1 << 63) - 1:
        raise ValueError("invalid byte budget")
    records = []
    entries = total = encoded = files = 0

    def record_metadata(path, kind, info):
        if not (0 <= info.st_uid < (1 << 32) - 1 and 0 <= info.st_gid < (1 << 32) - 1
                and -(1 << 63) <= info.st_mtime_ns < (1 << 63)):
            raise ValueError("unsupported POSIX metadata")
        return {"path": path, "kind": kind, "mode": stat.S_IMODE(info.st_mode),
                "uid": info.st_uid, "gid": info.st_gid, "mtime_ns": info.st_mtime_ns}

    def append_record(record):
        nonlocal encoded
        encoded += len(json.dumps(record, ensure_ascii=True, separators=(",", ":"))) + 1
        if encoded + 64 > MAX_BYTES:
            raise ValueError("manifest size limit exceeded")
        records.append(record)

    def walk(fd, prefix, depth, device):
        nonlocal entries, total, files
        before = os.fstat(fd)
        if depth > MAX_DEPTH or before.st_dev != device:
            raise ValueError("directory boundary exceeded")
        if metadata:
            append_record(record_metadata(prefix.rstrip("/"), "directory", before))
        with os.scandir(fd) as children:
            for entry in children:
                entries += 1
                if entries > MAX_ENTRIES:
                    raise ValueError("entry limit exceeded")
                path = prefix + entry.name
                if not valid_path(path):
                    raise ValueError("invalid relative path")
                initial = os.stat(entry.name, dir_fd=fd, follow_symlinks=False)
                if initial.st_dev != device:
                    raise ValueError("filesystem boundary crossed")
                if stat.S_ISDIR(initial.st_mode):
                    child = os.open(entry.name, DIR_FLAGS, dir_fd=fd)
                    try:
                        unchanged(initial, os.fstat(child))
                        walk(child, path + "/", depth + 1, device)
                        unchanged(initial, os.fstat(child))
                    finally:
                        os.close(child)
                elif stat.S_ISREG(initial.st_mode) and initial.st_nlink == 1:
                    if files >= MAX_FILES or initial.st_size > max_bytes - total:
                        raise ValueError("file or byte budget exceeded")
                    child = os.open(entry.name, FILE_FLAGS, dir_fd=fd)
                    try:
                        unchanged(initial, os.fstat(child))
                        digest = hashlib.sha256()
                        count = 0
                        while True:
                            chunk = os.read(child, min(CHUNK, initial.st_size - count + 1))
                            if not chunk:
                                break
                            count += len(chunk)
                            if count > initial.st_size:
                                raise ValueError("file grew during collection")
                            digest.update(chunk)
                        if count != initial.st_size:
                            raise ValueError("file shortened during collection")
                        unchanged(initial, os.fstat(child))
                    finally:
                        os.close(child)
                    total += count
                    record = {"path": path, "size": count, "sha256": digest.hexdigest()}
                    if metadata:
                        record.update(record_metadata(path, "file", initial))
                    append_record(record)
                    files += 1
                else:
                    raise ValueError("unsupported file type or hard link")
                unchanged(initial, os.stat(entry.name, dir_fd=fd, follow_symlinks=False))
        unchanged(before, os.fstat(fd))

    root_fd = open_root(root)
    try:
        initial = os.fstat(root_fd)
        if not os.path.abspath(root).strip("/"):
            raise ValueError("filesystem root is not an inventory target")
        walk(root_fd, "", 0, initial.st_dev)
        # Re-open the original path to reject replacement of the root.
        check_fd = open_root(root)
        try:
            unchanged(initial, os.fstat(check_fd))
        finally:
            os.close(check_fd)
    finally:
        os.close(root_fd)
    records.sort(key=lambda item: item["path"])
    manifest = {"schema": 2, "entries": records} if metadata else {"schema": 1, "files": records}
    result = json.dumps(manifest, ensure_ascii=True,
                        separators=(",", ":")).encode("ascii") + b"\n"
    if len(result) > MAX_BYTES:
        raise ValueError("manifest size limit exceeded")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root")
    parser.add_argument("--max-bytes", type=int, required=True,
                        help="maximum total file bytes to read")
    parser.add_argument("--metadata", action="store_true", help="emit schema 2 POSIX metadata")
    args = parser.parse_args()
    try:
        result = collect(args.root, args.max_bytes, metadata=args.metadata)
    except (OSError, ValueError, UnicodeError, RecursionError):
        print("Inventory refused: invalid, changing, unsupported or over-budget tree.",
              file=sys.stderr)
        return 2
    sys.stdout.buffer.write(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
