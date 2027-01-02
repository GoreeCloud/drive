# SPDX-License-Identifier: Apache-2.0
import io
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import migration_inventory as inventory
from migration_compare import compare, load_manifest


class InventoryTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "tree"
        self.root.mkdir()

    def load(self, budget=1024):
        return load_manifest(io.BytesIO(inventory.collect(self.root, budget)))

    def test_nested_deterministic_and_parity(self):
        (self.root / "z").mkdir()
        (self.root / "z" / "a").write_bytes(b"abc")
        (self.root / "empty").touch()
        (self.root / "Ä").write_bytes(b"xy")
        first = inventory.collect(self.root, 5)
        self.assertEqual(first, inventory.collect(self.root, 5))
        restored = Path(self.temp.name) / "restored"
        restored.mkdir()
        (restored / "z").mkdir()
        (restored / "z" / "a").write_bytes(b"abc")
        (restored / "Ä").write_bytes(b"xy")
        (restored / "empty").touch()
        source = load_manifest(io.BytesIO(first))
        self.assertEqual(source["z/a"], (3, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"))
        target = load_manifest(io.BytesIO(inventory.collect(restored, 5)))
        self.assertTrue(compare(source, target)["content_parity"])
        (restored / "z" / "a").write_bytes(b"abd")
        self.assertEqual(compare(source, load_manifest(io.BytesIO(
            inventory.collect(restored, 5))))["changed"], 1)

    def test_exact_budget_and_empty(self):
        self.assertEqual(self.load(0), {})
        (self.root / "a").write_bytes(b"abc")
        self.assertEqual(self.load(3)["a"][0], 3)
        with self.assertRaises(ValueError):
            self.load(2)

    def test_symlink_and_fifo(self):
        for kind in ("link", "fifo"):
            with self.subTest(kind=kind):
                item = self.root / kind
                if kind == "link":
                    outside = Path(self.temp.name) / "outside"
                    outside.write_bytes(b"fixture")
                    item.symlink_to(outside)
                else:
                    os.mkfifo(item)
                with self.assertRaises(ValueError):
                    self.load()
                item.unlink()

    def test_root_and_ancestor_symlink(self):
        alias = Path(self.temp.name) / "alias"
        alias.symlink_to(self.root, target_is_directory=True)
        (self.root / "child").mkdir()
        for path in (alias, alias / "child"):
            with self.assertRaises(OSError):
                inventory.collect(path, 0)

    def test_hardlink(self):
        outside = Path(self.temp.name) / "outside"
        outside.write_bytes(b"abc")
        os.link(outside, self.root / "a")
        with self.assertRaises(ValueError):
            self.load()

    def test_invalid_path_and_limits(self):
        (self.root / "a\nb").touch()
        with self.assertRaises(ValueError):
            self.load()
        (self.root / "a\nb").unlink()
        (self.root / "a").touch()
        for name in ("MAX_FILES", "MAX_ENTRIES", "MAX_BYTES"):
            with patch.object(inventory, name, 0), self.assertRaises(ValueError):
                self.load()
        (self.root / "nested").mkdir()
        with patch.object(inventory, "MAX_DEPTH", 0), self.assertRaises(ValueError):
            self.load()

    def test_changed_file(self):
        item = self.root / "a"
        item.write_bytes(b"abc")
        original_read = os.read
        def mutate(fd, length):
            data = original_read(fd, length)
            if data:
                # File times move in kernel ticks. A rewrite of the same size within
                # the same tick looks unchanged, so wait until the clock has moved.
                before = item.stat().st_mtime_ns
                for _ in range(200):
                    item.write_bytes(b"abd")
                    if item.stat().st_mtime_ns != before:
                        break
                    time.sleep(0.005)
                else:
                    self.fail("the clock of the file system did not move")
            return data
        with patch.object(inventory.os, "read", side_effect=mutate):
            with self.assertRaises(ValueError):
                self.load()

    def test_changed_directory(self):
        (self.root / "a").write_bytes(b"abc")
        original_read = os.read
        def mutate(fd, length):
            data = original_read(fd, length)
            if data:
                (self.root / "new").touch()
            return data
        with patch.object(inventory.os, "read", side_effect=mutate):
            with self.assertRaises(ValueError):
                self.load()

    def test_cli_failure_has_no_partial_manifest(self):
        (self.root / "a").write_bytes(b"abc")
        script = Path(inventory.__file__)
        proc = subprocess.run([sys.executable, "-B", str(script),
                               str(self.root), "--max-bytes", "2"],
                              capture_output=True, timeout=5)
        self.assertEqual(proc.returncode, 2)
        self.assertEqual(proc.stdout, b"")
        self.assertNotIn(str(self.root).encode(), proc.stderr)
        proc = subprocess.run([sys.executable, "-B", str(script),
                               str(self.root), "--max-bytes", "3"],
                              capture_output=True, timeout=5)
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(load_manifest(io.BytesIO(proc.stdout))["a"][0], 3)


if __name__ == "__main__":
    unittest.main()
