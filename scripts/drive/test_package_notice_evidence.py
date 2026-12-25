# SPDX-License-Identifier: Apache-2.0
import json
from pathlib import Path
import tempfile
import unittest
import zipfile

from package_notice_evidence import collect, create, verify, info

REV = "a" * 40


class NoticeBundleTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.vendor = self.root / "vendor"
        self.module = self.vendor / "example.org/a"
        self.module.mkdir(parents=True)
        self.license = self.module / "LICENSE"
        self.license.write_bytes(b"Original synthetic notice\r\n")
        self.rows = ["example.org/a\tv1.0.0\t-\t-"]
        self.bundle = self.root / "notices.zip"

    def files(self):
        return collect(self.vendor, self.rows, REV)

    def test_deterministic_original_bytes_and_metadata(self):
        expected = self.files()
        create(self.bundle, expected)
        other = self.root / "other.zip"
        create(other, self.files())
        self.assertEqual(self.bundle.read_bytes(), other.read_bytes())
        verify(self.bundle, self.files())
        with zipfile.ZipFile(self.bundle) as archive:
            self.assertEqual(archive.read("notices/example.org/a/LICENSE"), self.license.read_bytes())
            self.assertEqual(json.loads(archive.read("INVENTORY.json"))["source_revision"], REV)

    def test_no_overwrite(self):
        create(self.bundle, self.files())
        original = self.bundle.read_bytes()
        with self.assertRaises(FileExistsError):
            create(self.bundle, self.files())
        self.assertEqual(original, self.bundle.read_bytes())

    def test_changed_source_refused(self):
        create(self.bundle, self.files())
        self.license.write_bytes(b"Different synthetic notice")
        with self.assertRaises(ValueError):
            verify(self.bundle, self.files())

    def test_extra_member_refused(self):
        create(self.bundle, self.files())
        with zipfile.ZipFile(self.bundle, "a") as archive:
            archive.writestr(info("unexpected.txt"), b"x")
        with self.assertRaises(ValueError):
            verify(self.bundle, self.files())

    def test_missing_candidate_remains_visible(self):
        self.license.unlink()
        files = self.files()
        self.assertEqual(list(files), ["INVENTORY.json"])
        self.assertEqual(json.loads(files["INVENTORY.json"])["modules_without_root_candidates"],
                         ["example.org/a"])

    def test_invalid_revision_refused(self):
        with self.assertRaises(ValueError):
            collect(self.vendor, self.rows, "short")


if __name__ == "__main__":
    unittest.main()
