# SPDX-License-Identifier: Apache-2.0
import copy
import json
import hashlib
from pathlib import Path
import tempfile
from unittest.mock import patch
import unittest

from kopia_recovery_drill import (snapshot_root, metadata_differences, archive_digest,
                                  extract_verified_archive, archive_command,
                                  fixture_totals, fixture_totals_match, manifest, require_sandbox_version)


def snapshot():
    return {"id": "a"*32, "rootEntry": {"type": "d", "obj": "k"+"b"*32,
            "summ": {"files": 3, "size": 10, "dirs": 3, "symlinks": 0, "numFailed": 0}}}


class RecoveryDrillTest(unittest.TestCase):
    def test_sandbox_minimum_version(self):
        from subprocess import CompletedProcess
        for version in (b"bubblewrap 0.12.0\n", b"bubblewrap 0.13.1\n", b"bubblewrap 1.0.0\n"):
            with patch("kopia_recovery_drill.subprocess.run",
                       return_value=CompletedProcess([], 0, version, b"")) as run:
                require_sandbox_version()
                run.assert_called_once_with(["/usr/bin/bwrap", "--version"],
                                            capture_output=True, timeout=5, check=False)

    def test_sandbox_version_refusals(self):
        from subprocess import CompletedProcess
        for status, output, stderr in (
            (0, b"bubblewrap 0.10.0\n", b""),
            (0, b"bubblewrap 0.11.99\n", b""),
            (0, b"bubblewrap 0.12.0-rc1\n", b""),
            (0, b"unknown\n", b""),
            (1, b"bubblewrap 0.12.0\n", b""),
            (0, b"bubblewrap 0.12.0\n", b"warning")):
            with self.subTest(output=output, status=status, stderr=stderr):
                with patch("kopia_recovery_drill.subprocess.run",
                           return_value=CompletedProcess([], status, output, stderr)):
                    with self.assertRaises(ValueError):
                        require_sandbox_version()

    def test_main_denies_before_workload(self):
        import sys
        from subprocess import CompletedProcess
        from kopia_recovery_drill import main
        with patch.object(sys, "argv", ["drill", "--kopia-binary", "/unused-fixture"]):
            with patch("kopia_recovery_drill.subprocess.run",
                       return_value=CompletedProcess([], 0, b"bubblewrap 0.10.0\n", b"")) as run:
                with self.assertRaisesRegex(ValueError, "qualification minimum"):
                    main()
                run.assert_called_once_with(["/usr/bin/bwrap", "--version"],
                                            capture_output=True, timeout=5, check=False)

    def test_independent_fixture_totals(self):
        self.assertEqual(fixture_totals(1), {"files": 3, "bytes": 1048590})
        self.assertEqual(fixture_totals(2), {"files": 3, "bytes": 1048591})
        for revision in (0, 3, True):
            with self.assertRaises(ValueError):
                fixture_totals(revision)

    def test_actual_fixture_all_three_schemas(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "nested").mkdir()
            (root / "empty").mkdir()
            item = root / "nested" / "file"
            item.write_bytes(b"first revision")
            (root / "large").write_bytes(bytes(range(256)) * 4096)
            (root / "zero").touch()
            first = manifest(root)
            self.assertTrue(fixture_totals_match(first, 1))
            self.assertFalse(fixture_totals_match(first, 2))
            item.write_bytes(b"second revision")
            second = manifest(root)
            self.assertTrue(fixture_totals_match(second, 2))
            # Even matching partial inventories cannot satisfy the independent gate.
            (root / "zero").unlink()
            self.assertFalse(fixture_totals_match(manifest(root), 2))

    def test_each_schema_must_match(self):
        records = {"a": (1048576, "fixture"), "b": (14, "fixture"), "c": (0, "fixture")}
        meta = {key: {"kind": "file", "size": value[0]} for key, value in records.items()}
        full = (records, meta, meta)
        self.assertTrue(fixture_totals_match(full, 1))
        for index in range(3):
            changed = list(full)
            changed[index] = {key: value for key, value in changed[index].items() if key != "c"}
            self.assertFalse(fixture_totals_match(changed, 1))
        self.assertFalse(fixture_totals_match(full[:2], 1))

    def test_exact_snapshot_inventory(self):
        self.assertEqual(snapshot_root(json.dumps(snapshot()), 3, 10, 3), "k"+"b"*32)

    def test_bad_inventory(self):
        for key, value in (("files", 2), ("size", 9), ("dirs", 2),
                           ("symlinks", 1), ("numFailed", 1), ("numFailed", False)):
            data = snapshot()
            data["rootEntry"]["summ"][key] = value
            with self.subTest(key=key, value=value), self.assertRaises(ValueError):
                snapshot_root(json.dumps(data), 3, 10, 3)

    def test_incomplete_and_malformed(self):
        for data in ({}, [], dict(snapshot(), incompleteReason="cancelled"),
                     dict(snapshot(), rootEntry=None), dict(snapshot(), id=1)):
            with self.subTest(data=data), self.assertRaises(ValueError):
                snapshot_root(json.dumps(data), 3, 10, 3)
        for root in ("../escape", "k"+"g"*32, None):
            data = snapshot()
            data["rootEntry"]["obj"] = root
            with self.assertRaises(ValueError):
                snapshot_root(json.dumps(data), 3, 10, 3)

    def test_duplicate_key_refusal(self):
        with self.assertRaises(ValueError):
            snapshot_root('{"id":"a","id":"b"}', 3, 10, 3)

    def test_archive_digest_bounds(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            archive = root / "payload"
            archive.write_bytes(b"fixture")
            self.assertEqual(archive_digest(archive), hashlib.sha256(b"fixture").hexdigest())
            alias = root / "alias"
            alias.symlink_to(archive)
            for path in (root, alias, root / "missing"):
                with self.assertRaises(ValueError):
                    archive_digest(path)
            archive.write_bytes(b"x" * (4 * 1024 * 1024 + 1))
            with self.assertRaises(ValueError):
                archive_digest(archive)

    def test_archive_tamper_and_existing_target_denied(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            archive = root / "payload"
            archive.write_bytes(b"fixture")
            target = root / "restored"
            with patch("kopia_recovery_drill.archive_command") as command:
                with self.assertRaises(ValueError):
                    extract_verified_archive(archive, "0"*64, target)
                self.assertFalse(target.exists())
                target.mkdir()
                with self.assertRaises(ValueError):
                    extract_verified_archive(archive, archive_digest(archive), target)
                command.assert_not_called()

    def test_archive_warning_refused(self):
        from subprocess import CompletedProcess
        for status, stderr in ((0, b"warning"), (1, b"")):
            with patch("kopia_recovery_drill.subprocess.run", return_value=CompletedProcess([], status, b"", stderr)):
                with self.assertRaises(ValueError):
                    archive_command("--version")

    def test_metadata_field_counts(self):
        original = {"fixture": {"kind": "file", "mode": 0o640,
                                 "uid": 1000, "gid": 1000, "mtime_ns": 0}}
        changed = copy.deepcopy(original)
        changed["fixture"]["mtime_ns"] = 1
        self.assertEqual(metadata_differences(original, changed),
                         {"mode": 0, "uid": 0, "gid": 0, "mtime_ns": 1})


if __name__ == "__main__":
    unittest.main()
