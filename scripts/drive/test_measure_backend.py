# SPDX-License-Identifier: Apache-2.0
import hashlib
import tempfile
import unittest
from pathlib import Path

from measure_backend import CHUNK, compare, measure


class BackendMeasurementTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        root = Path(self.directory.name)
        self.full = root / "full"
        self.reduced = root / "reduced"
        self.full.write_bytes(b"abcd")
        self.reduced.write_bytes(b"ab")
        self.revision = "a" * 40

    def test_measurement(self):
        report = compare(self.full, self.reduced, self.revision, "fixture toolchain")
        self.assertEqual(report["classification"], "development-compile-only")
        self.assertEqual(report["source_revision"], self.revision)
        self.assertEqual(report["profiles"]["standard"]["bytes"], 4)
        self.assertEqual(report["profiles"]["no-legacy-ui"]["bytes"], 2)
        self.assertEqual(report["profiles"]["standard"]["sha256"], hashlib.sha256(b"abcd").hexdigest())
        self.assertEqual(report["reduction_bytes"], 2)
        self.assertEqual(report["reduction_percent"], 50)

    def test_growth_reported_not_hidden(self):
        report = compare(self.reduced, self.full, self.revision, "fixture")
        self.assertEqual(report["reduction_bytes"], -2)
        self.assertEqual(report["reduction_percent"], -100)

    def test_streaming_hash(self):
        data = b"x" * (CHUNK + 3)
        self.full.write_bytes(data)
        self.assertEqual(measure(self.full), {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()})

    def test_invalid_revision_and_toolchain(self):
        for revision, toolchain in (("abc", "fixture"), (self.revision, " ")):
            with self.subTest(revision=revision, toolchain=toolchain):
                with self.assertRaises(ValueError):
                    compare(self.full, self.reduced, revision, toolchain)

    def test_same_file_rejected(self):
        with self.assertRaises(ValueError):
            compare(self.full, self.full, self.revision, "fixture")

    def test_empty_file_rejected(self):
        self.full.write_bytes(b"")
        with self.assertRaises(ValueError):
            measure(self.full)

    def test_directory_and_symlink_rejected(self):
        link = self.full.parent / "link"
        link.symlink_to(self.full)
        for path in (link, self.full.parent):
            with self.subTest(path=path):
                with self.assertRaises(ValueError):
                    measure(path)

    def test_missing_file_rejected(self):
        with self.assertRaises(FileNotFoundError):
            measure(self.full.parent / "absent")


if __name__ == "__main__":
    unittest.main()
