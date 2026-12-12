# SPDX-License-Identifier: Apache-2.0
import copy
import json
import unittest

from kopia_recovery_drill import snapshot_root, metadata_differences


def snapshot():
    return {"id": "a"*32, "rootEntry": {"type": "d", "obj": "k"+"b"*32,
            "summ": {"files": 3, "size": 10, "dirs": 3, "symlinks": 0, "numFailed": 0}}}


class RecoveryDrillTest(unittest.TestCase):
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

    def test_metadata_field_counts(self):
        original = {"fixture": {"kind": "file", "mode": 0o640,
                                 "uid": 1000, "gid": 1000, "mtime_ns": 0}}
        changed = copy.deepcopy(original)
        changed["fixture"]["mtime_ns"] = 1
        self.assertEqual(metadata_differences(original, changed),
                         {"mode": 0, "uid": 0, "gid": 0, "mtime_ns": 1})


if __name__ == "__main__":
    unittest.main()
