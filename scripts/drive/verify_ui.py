#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""Verify the full consumed GC UI source set against its pinned Git revision."""
import hashlib
import json
import pathlib
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
UI = ROOT / "third_party/gc-ui"
SCOPES = ["LICENSE", "package.json", "src", "tokens/gc.tokens.json", "android/material3-expressive"]

def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args])

def main():
    if len(sys.argv) != 2:
        raise SystemExit("Usage: verify_ui.py <verified GC UI checkout>")
    repo = pathlib.Path(sys.argv[1])
    source = json.loads((UI / "SOURCE.json").read_text())
    assert source["repository"] == "https://github.com/GoreeCloud/gc-ui"
    revision = source["revision"]
    assert len(revision) == 40 and all(c in "0123456789abcdef" for c in revision)
    assert git(repo, "rev-parse", "HEAD").decode().strip() == revision
    paths = set(git(repo, "ls-tree", "-r", "--name-only", "-z", revision, "--", *SCOPES).decode().strip("\0").split("\0"))
    assert paths == set(source["files"]), "UI source inventory differs"
    tracked = set(git(ROOT, "ls-files", "-z", "--", "third_party/gc-ui").decode().strip("\0").split("\0"))
    assert tracked == {"third_party/gc-ui/" + p for p in paths | {"SOURCE.json"}}, "Tracked UI inventory differs"
    for name in sorted(paths):
        local = UI / name
        assert local.is_file() and not local.is_symlink()
        expected = git(repo, "show", revision + ":" + name)
        assert local.read_bytes() == expected, "UI source bytes differ: " + name
        assert hashlib.sha256(expected).hexdigest() == source["files"][name], "UI digest differs: " + name
    print(f"Verified {len(paths)} GC UI files at {revision}")

if __name__ == "__main__":
    main()
