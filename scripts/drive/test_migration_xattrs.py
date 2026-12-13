# SPDX-License-Identifier: Apache-2.0
import copy
import errno
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

import migration_inventory as inventory
from migration_compare import load_metadata_manifest, compare_metadata


class XattrTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name) / "source"
        self.root.mkdir()
        self.file = self.root / "file"
        self.file.write_bytes(b"abc")
        os.setxattr(self.file, "user.fixture", b"synthetic private value")
        os.setxattr(self.root, "user.empty", b"")

    def load(self, root=None):
        return load_metadata_manifest(io.BytesIO(inventory.collect(root or self.root, 3, xattrs=True)), xattrs=True)

    def test_actual_attributes_and_restore(self):
        data = inventory.collect(self.root, 3, xattrs=True)
        self.assertNotIn(b"synthetic private value", data)
        source = self.load()
        self.assertEqual(source["file"]["xattrs"], [{"name": "user.fixture", "size": 23,
            "sha256": hashlib.sha256(b"synthetic private value").hexdigest()}])
        target = self.root.parent / "target"
        shutil.copytree(self.root, target)
        self.assertTrue(compare_metadata(source, self.load(target), xattrs=True)["visible_metadata_parity"])
        os.removexattr(target / "file", "user.fixture")
        result = compare_metadata(source, self.load(target), xattrs=True)
        self.assertEqual(result["xattr_changed"], 1)
        self.assertFalse(result["visible_metadata_parity"])
        self.assertTrue(result["posix_parity"])

    def test_real_linux_acl(self):
        # Linux POSIX ACL xattr ABI: version 2, little-endian entries.
        # Keep owner/group/other mode bits unchanged while adding a named user.
        def acl(named):
            return struct.pack("<I", 2) + b"".join(struct.pack("<HHI", t, p, i)
                for t, p, i in [(1, 6, 0xffffffff), (2, named, os.getuid() ^ 1),
                               (4, 4, 0xffffffff), (16, 4, 0xffffffff),
                               (32, 0, 0xffffffff)])
        self.file.chmod(0o640)
        os.setxattr(self.file, "system.posix_acl_access", acl(4))
        first = self.load()
        self.assertIn("system.posix_acl_access", [a["name"] for a in first["file"]["xattrs"]])
        os.setxattr(self.file, "system.posix_acl_access", acl(0))
        report = compare_metadata(first, self.load(), xattrs=True)
        self.assertEqual(report["acl_changed"], 1)
        self.assertEqual(report["metadata_changed"], 0)
        self.assertFalse(report["visible_metadata_parity"])

    def test_default_acl_directory(self):
        default = struct.pack("<I", 2) + b"".join(struct.pack("<HHI", t, p, 0xffffffff)
                        for t, p in [(1, 7), (4, 5), (32, 0)])
        os.setxattr(self.root, "system.posix_acl_default", default)
        source = self.load()
        os.removexattr(self.root, "system.posix_acl_default")
        self.assertEqual(compare_metadata(source, self.load(), xattrs=True)["acl_changed"], 1)

    def test_fail_closed_unreadable_and_unsupported(self):
        for err in (errno.EACCES, errno.ENOTSUP, errno.ENODATA):
            with patch.object(inventory.os, "getxattr", side_effect=OSError(err, "fixture")), self.assertRaises(OSError):
                self.load()
        with patch.object(inventory.os, "listxattr", side_effect=OSError(errno.ENOTSUP, "fixture")), self.assertRaises(OSError):
            self.load()

    def test_limits(self):
        for name in ("MAX_XATTRS", "MAX_XATTR_BYTES", "MAX_TOTAL_XATTR_BYTES"):
            with patch.object(inventory, name, 0), self.assertRaises(ValueError):
                self.load()

    def test_invalid_manifest(self):
        source = self.load()
        for bad in (None, [{"name": "bad", "size": 0, "sha256": "0"*64}],
                    [{"name": "user.fixture", "size": True, "sha256": "0"*64}],
                    source["file"]["xattrs"] * 2):
            records = copy.deepcopy(list(source.values()))
            next(r for r in records if r["path"] == "file")["xattrs"] = bad
            with self.assertRaises(ValueError):
                load_metadata_manifest(io.BytesIO(json.dumps({"schema": 3, "entries": records}).encode()), xattrs=True)
        with self.assertRaises(ValueError):
            load_metadata_manifest(io.BytesIO(inventory.collect(self.root, 3, xattrs=True)))
        with self.assertRaises(ValueError):
            load_metadata_manifest(io.BytesIO(inventory.collect(self.root, 3, metadata=True)), xattrs=True)

    def test_cli_requires_visible_metadata_parity(self):
        a, b = self.root.parent / "a.json", self.root.parent / "b.json"
        a.write_bytes(inventory.collect(self.root, 3, xattrs=True))
        b.write_bytes(a.read_bytes())
        cmd = [sys.executable, "-B", str(Path(inventory.__file__).with_name("migration_compare.py")), str(a), str(b), "--xattrs"]
        self.assertEqual(subprocess.run(cmd, capture_output=True, timeout=5).returncode, 0)
        os.removexattr(self.file, "user.fixture")
        b.write_bytes(inventory.collect(self.root, 3, xattrs=True))
        result = subprocess.run(cmd, capture_output=True, timeout=5)
        self.assertEqual(result.returncode, 1)
        self.assertFalse(json.loads(result.stdout)["visible_metadata_parity"])
        b.write_bytes(inventory.collect(self.root, 3, metadata=True))
        self.assertEqual(subprocess.run(cmd, capture_output=True, timeout=5).returncode, 2)

    def test_name_inventory_change(self):
        with patch.object(inventory.os, "listxattr", side_effect=[[], ["user.new"]]), self.assertRaises(ValueError):
            self.load()


if __name__ == "__main__":
    unittest.main()
