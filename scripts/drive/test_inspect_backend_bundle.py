# SPDX-License-Identifier: Apache-2.0
import io
import tarfile
from pathlib import Path
import tempfile
import unittest
from inspect_backend_bundle import inspect
from measure_backend import measure
from package_backend import create_bundle

REV = "a"*40
GO = "go version go1.26.0 linux/amd64"


class InspectBackendBundleTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        self.binary = root / "binary"
        self.license = root / "license"
        self.archive = root / "development.tar"
        self.binary.write_bytes(b"synthetic executable bytes")
        self.license.write_bytes(b"synthetic license bytes")
        create_bundle(self.archive, self.binary, self.license, REV, GO)
        self.digest = measure(self.archive)["sha256"]

    def test_no_original_sources_needed(self):
        self.binary.unlink()
        self.license.unlink()
        result = inspect(self.archive, self.digest)
        self.assertTrue(result["verified"])
        self.assertEqual(result["source_revision"], REV)

    def test_wrong_digest_refused(self):
        with self.assertRaises(ValueError):
            inspect(self.archive, "b"*64)

    def test_modified_archive_refused(self):
        with self.archive.open("ab") as stream:
            stream.write(b"modified")
        with self.assertRaises(ValueError):
            inspect(self.archive, self.digest)

    def test_extra_member_even_with_new_digest_refused(self):
        with tarfile.open(self.archive, "a") as archive:
            entry = tarfile.TarInfo("extra.txt")
            entry.size = 1
            archive.addfile(entry, io.BytesIO(b"x"))
        with self.assertRaisesRegex(ValueError, "inventory"):
            inspect(self.archive, measure(self.archive)["sha256"])

    def test_member_hash_even_with_matching_outer_digest_checked(self):
        with tarfile.open(self.archive, "r:") as archive:
            offset = archive.getmember("bin/opencloud").offset_data
        with self.archive.open("r+b") as stream:
            stream.seek(offset)
            stream.write(b"X")
        with self.assertRaisesRegex(ValueError, "member digest"):
            inspect(self.archive, measure(self.archive)["sha256"])

    def test_independently_expected_revision(self):
        self.assertTrue(inspect(self.archive, self.digest, REV)["verified"])
        with self.assertRaisesRegex(ValueError, "source revision mismatch"):
            inspect(self.archive, self.digest, "b"*40)

    def test_invalid_expected_revision_refused(self):
        for revision in ("", "a"*39, "A"*40):
            with self.subTest(revision=revision), self.assertRaises(ValueError):
                inspect(self.archive, self.digest, revision)

    def test_invalid_digest_refused(self):
        with self.assertRaises(ValueError):
            inspect(self.archive, "")


if __name__ == "__main__":
    unittest.main()
