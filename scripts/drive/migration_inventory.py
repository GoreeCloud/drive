#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Collect a bounded content manifest from an isolated, frozen POSIX tree."""
import argparse
import hashlib
import json
import os
import stat
import sys

from migration_compare import MAX_BYTES, MAX_FILES, valid_path

MAX_ENTRIES = 200_000
MAX_DEPTH = 64
CHUNK = 1024 * 1024
DIR_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC


def fingerprint(info):
    return (info.st_dev, info.st_ino, info.st_mode, info.st_nlink,
            info.st_size, info.st_mtime_ns, info.st_ctime_ns)


def unchanged(before, after):
    if fingerprint(before) != fingerprint(after):
        raise ValueError("tree changed during collection")


def open_root(path):
    # Resolve each supplied path component without following symbolic links.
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


def collect(root, max_bytes):
    if type(max_bytes) is not int or not 0 <= max_bytes <= (1 << 63) - 1:
        raise ValueError("invalid byte budget")
    records = []
    entries = total = encoded = 0

    def walk(fd, prefix, depth, device):
        nonlocal entries, total, encoded
        before = os.fstat(fd)
        if depth > MAX_DEPTH or before.st_dev != device:
            raise ValueError("directory boundary exceeded")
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
                    if len(records) >= MAX_FILES or initial.st_size > max_bytes - total:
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
                    # Bound accumulated output before adding any record.
                    encoded += len(json.dumps(record, ensure_ascii=True, separators=(",", ":"))) + 1
                    if encoded + 64 > MAX_BYTES:
                        raise ValueError("manifest size limit exceeded")
                    records.append(record)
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
    result = json.dumps({"schema": 1, "files": records}, ensure_ascii=True,
                        separators=(",", ":")).encode("ascii") + b"\n"
    if len(result) > MAX_BYTES:
        raise ValueError("manifest size limit exceeded")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root")
    parser.add_argument("--max-bytes", type=int, required=True,
                        help="maximum total file bytes to read")
    args = parser.parse_args()
    try:
        result = collect(args.root, args.max_bytes)
    except (OSError, ValueError, UnicodeError, RecursionError):
        print("Inventory refused: invalid, changing, unsupported or over-budget tree.",
              file=sys.stderr)
        return 2
    sys.stdout.buffer.write(result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
