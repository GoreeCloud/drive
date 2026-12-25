# SPDX-License-Identifier: Apache-2.0
import hashlib
from pathlib import Path
import tempfile
import unittest
from module_license_inventory import inventory


class ModuleLicenseInventoryTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.vendor = Path(temp.name)
        self.module = self.vendor / "example.org/a"
        self.module.mkdir(parents=True)
        self.row = "example.org/a\tv1.0.0\t-\t-"

    def test_hashes_and_missing_candidates(self):
        data = b"synthetic notice"
        (self.module / "LICENSE.txt").write_bytes(data)
        (self.module / "README.md").write_bytes(b"not a candidate")
        (self.vendor / "example.org/b").mkdir()
        report = inventory(self.vendor, [self.row, "example.org/b\tv2.0.0\t-\t-"])
        self.assertEqual(report["module_count"], 2)
        self.assertEqual(report["modules_without_root_candidates"], ["example.org/b"])
        self.assertEqual(report["candidate_file_count"], 1)
        self.assertEqual(report["modules"][0]["root_notice_candidates"][0]["sha256"],
                         hashlib.sha256(data).hexdigest())

    def test_replacement_identity_preserved(self):
        row = "example.org/a\tv1.0.0\texample.org/fork\tv1.1.0"
        report = inventory(self.vendor, [row])
        self.assertEqual(report["replacement_count"], 1)
        self.assertEqual(report["modules"][0]["replacement"]["module"], "example.org/fork")

    def test_empty_duplicate_missing_and_invalid_rows(self):
        for lines in ([], [self.row, self.row], ["bad"], ["../a\tv1\t-\t-"],
                      ["example.org/missing\tv1\t-\t-"],
                      ["example.org/a\tv1\t../local\t-"]):
            with self.subTest(lines=lines), self.assertRaises(ValueError):
                inventory(self.vendor, lines)

    def test_multiple_notice_candidates_and_deterministic_order(self):
        (self.module / "NOTICE").write_text("notice")
        (self.module / "COPYING").write_text("copying")
        report = inventory(self.vendor, [self.row])
        paths = [x["path"] for x in report["modules"][0]["root_notice_candidates"]]
        self.assertEqual(paths, ["example.org/a/COPYING", "example.org/a/NOTICE"])

    def test_nested_notices_are_not_root_evidence(self):
        child = self.module / "sub"
        child.mkdir()
        (child / "LICENSE").write_text("nested")
        self.assertEqual(inventory(self.vendor, [self.row])["modules_with_root_candidates"], 0)


if __name__ == "__main__":
    unittest.main()
