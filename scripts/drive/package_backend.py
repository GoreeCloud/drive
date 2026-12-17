# SPDX-License-Identifier: Apache-2.0
"""Create and check a private, unsigned native development bundle."""

import argparse
import hashlib
import io
import json
from pathlib import Path
import re
import stat
import sys
import tarfile

from measure_backend import measure

MAX_BINARY = 256 * 1024 * 1024
MAX_LICENSE = 64 * 1024
NAMES = ("bin/opencloud", "LICENSE", "BUILD.json")
PROFILE = "drive_no_office,drive_no_web"


def bounded_file(path, limit):
    st = path.lstat()
    if not stat.S_ISREG(st.st_mode) or not 0 < st.st_size <= limit:
        raise ValueError("invalid bundle input")
    return st.st_size


def inputs(binary, license_path, revision, toolchain):
    if not re.fullmatch(r"[0-9a-f]{40}", revision):
        raise ValueError("expected full checkout commit SHA")
    if not re.fullmatch(r"go version go[0-9.]+ linux/amd64", toolchain):
        raise ValueError("expected Linux amd64 Go toolchain")
    bounded_file(binary, MAX_BINARY)
    bounded_file(license_path, MAX_LICENSE)
    license_bytes = license_path.read_bytes()
    metadata = {
        "schema": 1,
        "classification": "private-development-only",
        "source_revision": revision,
        "toolchain": toolchain,
        "profile": PROFILE,
        "platform": "linux/amd64",
        "cgo": True,
        "runtime": "compatible Linux C runtime and libcrypt; not included",
        "binary": measure(binary),
        "license": {
            "bytes": len(license_bytes),
            "sha256": hashlib.sha256(license_bytes).hexdigest(),
        },
    }
    return license_bytes, (json.dumps(metadata, sort_keys=True, indent=2) + "\n").encode()


def header(name, size, mode):
    member = tarfile.TarInfo(name)
    member.size = size
    member.mode = mode
    member.uid = member.gid = member.mtime = 0
    return member


def create_bundle(output, binary, license_path, revision, toolchain):
    license_bytes, manifest = inputs(binary, license_path, revision, toolchain)
    expected = json.loads(manifest)
    # Exclusive creation: never overwrite existing evidence. Trusted inputs
    # must remain quiescent until the independent readback check completes.
    with output.open("xb") as stream, tarfile.open(
        fileobj=stream, mode="w|", format=tarfile.USTAR_FORMAT
    ) as archive:
        with binary.open("rb") as source:
            archive.addfile(header(NAMES[0], expected["binary"]["bytes"], 0o755), source)
        archive.addfile(header(NAMES[1], len(license_bytes), 0o644), io.BytesIO(license_bytes))
        archive.addfile(header(NAMES[2], len(manifest), 0o644), io.BytesIO(manifest))
    verify_bundle(output, binary, license_path, revision, toolchain)


def verify_bundle(bundle, binary, license_path, revision, toolchain):
    license_bytes, manifest = inputs(binary, license_path, revision, toolchain)
    expected = json.loads(manifest)
    bounded_file(bundle, MAX_BINARY + MAX_LICENSE + 65536)
    with tarfile.open(bundle, mode="r:") as archive:
        members = archive.getmembers()
        if tuple(m.name for m in members) != NAMES:
            raise ValueError("unexpected archive inventory")
        sizes = (expected["binary"]["bytes"], len(license_bytes), len(manifest))
        for member, size, mode in zip(members, sizes, (0o755, 0o644, 0o644)):
            if not member.isfile() or member.size != size or member.mode != mode:
                raise ValueError("unexpected archive member")
            if any((member.uid, member.gid, member.mtime, member.uname, member.gname)):
                raise ValueError("unexpected archive metadata")
        # No extraction or archive-derived filesystem path.
        with archive.extractfile(members[0]) as source:
            actual = hashlib.file_digest(source, "sha256").hexdigest()
        if actual != expected["binary"]["sha256"]:
            raise ValueError("binary readback mismatch")
        if archive.extractfile(members[1]).read() != license_bytes:
            raise ValueError("license readback mismatch")
        if archive.extractfile(members[2]).read() != manifest:
            raise ValueError("manifest readback mismatch")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("create", "verify"))
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--binary", type=Path, required=True)
    parser.add_argument("--license", type=Path, required=True)
    parser.add_argument("--revision", required=True)
    parser.add_argument("--toolchain", required=True)
    args = parser.parse_args()
    action = create_bundle if args.action == "create" else verify_bundle
    try:
        action(args.bundle, args.binary, args.license, args.revision, args.toolchain)
        print(json.dumps({"verified": True, **measure(args.bundle)}, sort_keys=True))
    except (OSError, ValueError, tarfile.TarError):
        print("development bundle refused; do not use incomplete output", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
