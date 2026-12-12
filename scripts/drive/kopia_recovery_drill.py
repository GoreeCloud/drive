#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Disposable Linux Kopia recovery qualification; never accepts live data paths."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import secrets
import struct
import subprocess
import sys
import time

from migration_compare import (load_manifest, load_metadata_manifest, compare, compare_metadata,
                               unique_object)
from migration_inventory import collect

KOPIA_SHA256 = "e306c3d48b47756912928738241baffe68d1a8a16ab804ab3fbabd725a61df7f"
ENCRYPTION = "AES256-GCM-HMAC-SHA256"
BUDGET = 2 * 1024 * 1024
SNAPSHOT_ID = re.compile(r"[0-9a-f]{32}")
ROOT_ID = re.compile(r"k[0-9a-f]{32}")


def snapshot_root(data, expected_files, expected_bytes, expected_dirs):
    value = json.loads(data, object_pairs_hook=unique_object)
    if not isinstance(value, dict) or value.get("incompleteReason"):
        raise ValueError("incomplete snapshot")
    root = value.get("rootEntry")
    if not isinstance(root, dict) or not isinstance(root.get("summ"), dict):
        raise ValueError("invalid snapshot root")
    summary = root["summ"]
    if (not isinstance(value.get("id"), str) or not SNAPSHOT_ID.fullmatch(value["id"]) or root.get("type") != "d"
            or not isinstance(root.get("obj"), str) or not ROOT_ID.fullmatch(root["obj"])
            or any(type(summary.get(k)) is not int or summary[k] != v for k, v in
                   {"files": expected_files, "size": expected_bytes, "dirs": expected_dirs,
                    "symlinks": 0, "numFailed": 0}.items())):
        raise ValueError("snapshot inventory mismatch")
    return root["obj"]


def manifest(root):
    return (load_manifest(io.BytesIO(collect(root, BUDGET))),
            load_metadata_manifest(io.BytesIO(collect(root, BUDGET, metadata=True))),
            load_metadata_manifest(io.BytesIO(collect(root, BUDGET, xattrs=True)), xattrs=True))


def parity(expected, actual):
    return {"content": compare(expected[0], actual[0]),
            "posix": compare_metadata(expected[1], actual[1]),
            "visible": compare_metadata(expected[2], actual[2], xattrs=True)}


def metadata_differences(expected, actual):
    common = set(expected) & set(actual)
    fields = ("mode", "uid", "gid", "mtime_ns")
    return {field: sum(expected[path][field] != actual[path][field] for path in common
                       if expected[path]["kind"] == actual[path]["kind"]) for field in fields}


def sandbox():
    # Fixed empty tmpfs; no external repository, source, credentials or destination.
    if os.getcwd() != "/work" or list(Path("/work").iterdir()):
        raise ValueError("sandbox work directory is not empty")
    os.umask(0o077)
    for name in ("home", "tmp", "repository", "source", "logs"):
        Path(name).mkdir(mode=0o700)
    password = secrets.token_urlsafe(32)

    def kopia(*args, config="writer", secret=password, expected_success=True):
        env = dict(os.environ, KOPIA_PASSWORD=secret,
                   XDG_CONFIG_HOME="/work/home/" + config,
                   XDG_CACHE_HOME="/work/home/" + config + "-cache",
                   KOPIA_CACHE_DIRECTORY="/work/home/" + config + "-content")
        result = subprocess.run(
            ["/kopia", "--config-file=/work/" + config + ".json", "--log-dir=/work/logs",
             "--no-use-keyring", *args], env=env, capture_output=True, timeout=90)
        if (result.returncode == 0) != expected_success:
            raise ValueError("Kopia operation failed expected outcome: " + " ".join(args[:2]))
        if not expected_success and b"invalid repository password" not in result.stderr.lower():
            # Do not treat an arbitrary I/O or configuration failure as a password denial.
            raise ValueError("password denial reason not verified")
        return result.stdout

    kopia("repository", "create", "filesystem", "--path=/work/repository",
          "--no-persist-credentials", "--encryption=" + ENCRYPTION)
    status = kopia("repository", "status")
    if ENCRYPTION.encode() not in status:
        raise ValueError("encryption status not verified")

    source = Path("source")
    (source / "empty").mkdir(mode=0o750)
    (source / "nested").mkdir(mode=0o750)
    item = source / "nested" / "file"
    item.write_bytes(b"first revision")
    item.chmod(0o640)
    (source / "large").write_bytes(bytes(range(256)) * 4096)
    (source / "zero").touch()
    os.setxattr(item, "user.fixture", b"first metadata")
    # Real native Linux ACL on a disposable file, preserving mode bits.
    acl = struct.pack("<I", 2) + b"".join(struct.pack("<HHI", t, p, i)
        for t, p, i in [(1, 6, 0xffffffff), (2, 4, os.getuid()),
                        (4, 4, 0xffffffff), (16, 4, 0xffffffff), (32, 0, 0xffffffff)])
    os.setxattr(item, "system.posix_acl_access", acl)
    expected = []
    roots = []
    for revision in (1, 2):
        if revision == 2:
            item.write_bytes(b"second revision")
            os.setxattr(item, "user.fixture", b"second metadata")
        manifests = manifest(source)
        expected.append(manifests)
        t = time.monotonic()
        data = kopia("snapshot", "create", "/work/source", "--json", "--fail-fast", "--parallel=2")
        roots.append(snapshot_root(data, len(manifests[0]), sum(x[0] for x in manifests[0].values()), 3))
        if not parity(manifests, manifest(source))["visible"]["visible_metadata_parity"]:
            raise ValueError("source changed during snapshot")
        print(json.dumps({"revision": revision, "snapshot_seconds": round(time.monotonic()-t, 3),
                          "files": len(manifests[0]), "bytes": sum(x[0] for x in manifests[0].values())}))
    if roots[0] == roots[1]:
        raise ValueError("historical roots not distinct")

    repository_before = load_manifest(io.BytesIO(collect(Path("/work/repository"), 16 * 1024 * 1024)))
    kopia("repository", "connect", "filesystem", "--path=/work/repository", "--readonly",
          "--no-persist-credentials", config="wrong", secret=secrets.token_urlsafe(32), expected_success=False)
    kopia("repository", "connect", "filesystem", "--path=/work/repository", "--readonly",
          "--no-persist-credentials", config="reader")
    if ENCRYPTION.encode() not in kopia("repository", "status", config="reader"):
        raise ValueError("reader encryption status not verified")
    outcomes = []
    for i, root in enumerate(roots):
        target = Path("/work/restored-" + str(i+1))
        if target.exists():
            raise ValueError("restore destination exists")
        t = time.monotonic()
        kopia("snapshot", "restore", root, str(target), "--no-overwrite-files",
              "--no-overwrite-directories", "--no-overwrite-symlinks", "--parallel=2", config="reader")
        actual = manifest(target)
        result = parity(expected[i], actual)
        outcomes.append(result)
        print(json.dumps({"revision": i+1, "restore_seconds": round(time.monotonic()-t, 3), "metadata_fields_changed": metadata_differences(expected[i][1], actual[1]), **result}, sort_keys=True))
    historical = not compare(manifest(Path("/work/restored-1"))[0],
                             manifest(Path("/work/restored-2"))[0])["content_parity"]
    # Deliberately corrupt one restored file; verifier must deny parity.
    (Path("/work/restored-2") / "nested" / "file").write_bytes(b"corrupted")
    corruption_detected = not compare(expected[1][0], manifest(Path("/work/restored-2"))[0])["content_parity"]
    content_ok = all(x["content"]["content_parity"] for x in outcomes)
    posix_ok = all(x["posix"]["posix_parity"] for x in outcomes)
    visible_ok = all(x["visible"]["visible_metadata_parity"] for x in outcomes)
    repository_unchanged = compare(repository_before, load_manifest(io.BytesIO(collect(Path("/work/repository"), 16 * 1024 * 1024))))["content_parity"]
    passed = content_ok and posix_ok and visible_ok and historical and corruption_detected and repository_unchanged
    print(json.dumps({"encrypted_repository": True, "wrong_password_denied": True,
                      "distinct_historical_revisions": historical, "corruption_detected": corruption_detected,
                      "repository_content_unchanged": repository_unchanged, "content_parity": content_ok, "posix_parity": posix_ok,
                      "visible_metadata_parity": visible_ok, "qualification_passed": passed}, sort_keys=True))
    return 0 if passed else 1


def sandbox_entry():
    try:
        return sandbox()
    except (OSError, ValueError, TypeError, AttributeError, subprocess.SubprocessError):
        print("Recovery drill sandbox operation refused or failed.", file=sys.stderr)
        return 2


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--kopia-binary", type=Path)
    args = parser.parse_args()
    if args.kopia_binary is None:
        parser.error("--kopia-binary is required")
    binary = args.kopia_binary.resolve(strict=True)
    with binary.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != KOPIA_SHA256:
            raise ValueError("unqualified Kopia binary")
    code = Path(__file__).resolve().parent
    # Only the pinned binary, reviewed code, system libraries and ephemeral
    # tmpfs are visible; no host home or live provider volume is mounted.
    return subprocess.run(
        ["/usr/bin/bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--clearenv",
         "--ro-bind", "/usr", "/usr", "--ro-bind", "/lib", "/lib", "--ro-bind", "/lib64", "/lib64",
         "--ro-bind", str(binary), "/kopia", "--ro-bind", str(code), "/code",
         "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/work", "--chdir", "/work",
         "--setenv", "HOME", "/work/home", "--setenv", "PATH", "/usr/bin",
         "--setenv", "TMPDIR", "/work/tmp",
         "/usr/bin/python3", "-B", "-c", "import sys; sys.path.insert(0, '/code'); from kopia_recovery_drill import sandbox_entry; sys.exit(sandbox_entry())"],
        timeout=360).returncode


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.SubprocessError):
        print("Recovery drill refused or failed.", file=sys.stderr)
        sys.exit(2)
