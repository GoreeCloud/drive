# SPDX-License-Identifier: Apache-2.0
import copy
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import migration_inventory as inventory
from migration_compare import load_metadata_manifest, compare_metadata, load_manifest


def load(data):
    return load_metadata_manifest(io.BytesIO(data))


def encode(entries):
    return json.dumps({"schema": 2, "entries": entries}).encode()


class MetadataTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.source = Path(temp.name) / "source"
        self.target = Path(temp.name) / "target"
        self.source.mkdir(mode=0o700)
        (self.source / "empty").mkdir(mode=0o750)
        (self.source / "nested").mkdir()
        (self.source / "nested" / "file").write_bytes(b"abc")
        (self.source / "nested" / "file").chmod(0o640)
        shutil.copytree(self.source, self.target)

    def collect(self, root):
        return load(inventory.collect(root, 3, metadata=True))

    def compare(self):
        return compare_metadata(self.collect(self.source), self.collect(self.target))

    def test_actual_restoration(self):
        source = self.collect(self.source)
        self.assertEqual(set(source), {"", "empty", "nested", "nested/file"})
        self.assertEqual(source["nested/file"]["mode"], 0o640)
        self.assertEqual(source["nested/file"]["uid"], os.getuid())
        self.assertTrue(self.compare()["posix_parity"])

    def test_mode_and_timestamp_changes(self):
        item = self.target / "nested/file"
        item.chmod(0o644)
        self.assertEqual(self.compare()["metadata_changed"], 1)
        item.chmod(0o640)
        info = item.stat()
        os.utime(item, ns=(info.st_atime_ns, info.st_mtime_ns + 1_000_000_000))
        self.assertFalse(self.compare()["posix_parity"])

    def test_empty_directory_loss(self):
        (self.target / "empty").rmdir()
        self.assertEqual(self.compare()["missing"], 1)
        self.assertFalse(self.compare()["posix_parity"])

    def test_corruption_with_preserved_mtime(self):
        item = self.target / "nested/file"
        info = item.stat()
        item.write_bytes(b"abd")
        os.utime(item, ns=(info.st_atime_ns, info.st_mtime_ns))
        report = self.compare()
        self.assertEqual(report["content_changed"], 1)
        self.assertEqual(report["metadata_changed"], 0)
        self.assertFalse(report["posix_parity"])

    def test_ownership_and_kind_differences(self):
        source = self.collect(self.source)
        changed = copy.deepcopy(source)
        changed["nested/file"]["uid"] ^= 1
        changed["nested/file"]["gid"] ^= 1
        self.assertEqual(compare_metadata(source, changed)["metadata_changed"], 1)
        changed = copy.deepcopy(source)
        changed["empty"].update(kind="file", size=0, sha256="0" * 64)
        self.assertEqual(compare_metadata(source, changed)["type_changed"], 1)

    def test_schema_and_hierarchy_denials(self):
        records = list(self.collect(self.source).values())
        for bad in ([], records[1:], records + [records[0]],
                    [r for r in records if r["path"] != "nested"]):
            with self.subTest(bad=len(bad)), self.assertRaises(ValueError):
                load(encode(bad))
        for field, value in (("mode", True), ("uid", -1), ("gid", 1 << 32),
                             ("mtime_ns", 1 << 63), ("path", "../escape"),
                             ("sha256", "bad"), ("kind", "symlink")):
            bad = copy.deepcopy(records)
            next(r for r in bad if r["path"] == "nested/file")[field] = value
            with self.subTest(field=field), self.assertRaises(ValueError):
                load(encode(bad))
        with self.assertRaises(ValueError):
            load_manifest(io.BytesIO(inventory.collect(self.source, 3, metadata=True)))
        with self.assertRaises(ValueError):
            load(inventory.collect(self.source, 3))

    def test_parent_component_refused(self):
        alias = self.source.parent / "alias"
        alias.symlink_to(self.source, target_is_directory=True)
        with self.assertRaises(ValueError):
            inventory.collect(str(alias) + "/../source", 3, metadata=True)

    def test_limits_and_legacy_compatibility(self):
        with patch.object(inventory, "MAX_BYTES", 100), self.assertRaises(ValueError):
            self.collect(self.source)
        self.assertEqual(len(load_manifest(io.BytesIO(inventory.collect(self.source, 3)))), 1)

    def test_cli_comparison_exit_status(self):
        a, b = self.source.parent / "source.json", self.source.parent / "target.json"
        a.write_bytes(inventory.collect(self.source, 3, metadata=True))
        b.write_bytes(inventory.collect(self.target, 3, metadata=True))
        script = Path(inventory.__file__).with_name("migration_compare.py")
        def run(*args):
            return subprocess.run([sys.executable, "-B", str(script), str(a), str(b), *args],
                                  capture_output=True, timeout=5)
        self.assertEqual(run("--metadata").returncode, 0)
        self.assertEqual(run().returncode, 2)
        (self.target / "nested/file").chmod(0o644)
        b.write_bytes(inventory.collect(self.target, 3, metadata=True))
        denied = run("--metadata")
        self.assertEqual(denied.returncode, 1)
        self.assertNotIn(b"nested/file", denied.stdout)
        b.write_bytes(b"{}")
        self.assertEqual(run("--metadata").returncode, 2)


if __name__ == "__main__":
    unittest.main()
