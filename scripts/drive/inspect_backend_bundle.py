# SPDX-License-Identifier: Apache-2.0
"""Read-only inspection of an existing private development package.

The expected archive digest must come from independently trusted evidence.
No files are extracted or executed. This does not establish release provenance.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import sys
import tarfile

from measure_backend import measure
from package_backend import bounded_file, MAX_BINARY, MAX_LICENSE, NAMES, PROFILE

MAX_MANIFEST = 16384
SHA = re.compile(r"[0-9a-f]{64}")


def inspect(bundle, expected_sha, expected_revision=None):
    if not SHA.fullmatch(expected_sha):
        raise ValueError("expected independently obtained archive SHA-256")
    if expected_revision is not None and not re.fullmatch(r"[0-9a-f]{40}", expected_revision):
        raise ValueError("expected full checkout revision SHA")
    bounded_file(bundle, MAX_BINARY + MAX_LICENSE + 65536)
    actual = measure(bundle)
    if actual["sha256"] != expected_sha:
        raise ValueError("archive digest mismatch")
    with tarfile.open(bundle, mode="r:") as archive:
        entries = archive.getmembers()
        if tuple(m.name for m in entries) != NAMES:
            raise ValueError("unexpected archive inventory")
        for m, mode, maximum in zip(entries, (0o755, 0o644, 0o644),
                                     (MAX_BINARY, MAX_LICENSE, MAX_MANIFEST)):
            if (not m.isfile() or m.mode != mode or not 0 < m.size <= maximum or
                    any((m.uid, m.gid, m.mtime, m.uname, m.gname))):
                raise ValueError("unexpected member metadata")
        with archive.extractfile(entries[2]) as stream:
            meta = json.loads(stream.read())
        if not isinstance(meta, dict):
            raise ValueError("invalid build manifest")
        if (meta.get("schema") != 1 or meta.get("classification") != "private-development-only"
                or meta.get("profile") != PROFILE or meta.get("platform") != "linux/amd64"
                or meta.get("cgo") is not True
                or not re.fullmatch(r"[0-9a-f]{40}", meta.get("source_revision", ""))
                or not re.fullmatch(r"go version go[0-9.]+ linux/amd64", meta.get("toolchain", ""))):
            raise ValueError("unexpected build manifest")
        if expected_revision is not None and meta["source_revision"] != expected_revision:
            raise ValueError("source revision mismatch")
        for key, entry in zip(("binary", "license"), entries):
            with archive.extractfile(entry) as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            if meta.get(key) != {"bytes": entry.size, "sha256": digest}:
                raise ValueError("member digest mismatch")
    return {"classification": "private-development-integrity-only",
            "archive": actual, "source_revision": meta["source_revision"],
            "toolchain": meta["toolchain"], "profile": PROFILE,
            "verified": True}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--expected-sha256", required=True)
    parser.add_argument("--expected-revision", help="independently reviewed full checkout commit SHA")
    args = parser.parse_args()
    try:
        print(json.dumps(inspect(args.bundle, args.expected_sha256, args.expected_revision), sort_keys=True))
    except (OSError, ValueError, TypeError, tarfile.TarError) as error:
        print(f"bundle inspection refused: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
