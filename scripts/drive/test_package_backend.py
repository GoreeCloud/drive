# SPDX-License-Identifier: Apache-2.0
import io
from pathlib import Path
import tarfile
import tempfile
import unittest

from package_backend import create_bundle, verify_bundle, NAMES

REV = "a" * 40
GO = "go version go1.26.0 linux/amd64"


class BundleTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.binary = self.root / "fixture"
        self.binary.write_bytes(b"synthetic binary fixture")
        self.license = self.root / "license"
        self.license.write_bytes(b"synthetic license")
        self.bundle = self.root / "candidate.tar"

    def create(self, path=None):
        create_bundle(path or self.bundle, self.binary, self.license, REV, GO)

    def verify(self):
        verify_bundle(self.bundle, self.binary, self.license, REV, GO)

    def test_deterministic_bundle_and_exact_members(self):
        self.create()
        other = self.root / "second.tar"
        self.create(other)
        self.assertEqual(self.bundle.read_bytes(), other.read_bytes())
        self.verify()
        with tarfile.open(self.bundle) as archive:
            self.assertEqual(tuple(m.name for m in archive.getmembers()), NAMES)
            self.assertEqual(archive.extractfile(NAMES[0]).read(), self.binary.read_bytes())
            self.assertEqual(archive.getmember(NAMES[0]).mode, 0o755)

    def test_refuse_existing_output(self):
        self.create()
        original = self.bundle.read_bytes()
        with self.assertRaises(FileExistsError):
            self.create()
        self.assertEqual(self.bundle.read_bytes(), original)

    def test_modified_binary_refused(self):
        self.create()
        self.binary.write_bytes(b"different fixture")
        with self.assertRaises(ValueError):
            self.verify()

    def test_changed_license_refused(self):
        self.create()
        self.license.write_bytes(b"modified license!")
        with self.assertRaises(ValueError):
            self.verify()

    def test_extra_member_refused_without_extraction(self):
        self.create()
        with tarfile.open(self.bundle, "a") as archive:
            member = tarfile.TarInfo("unexpected.txt")
            member.size = 1
            archive.addfile(member, io.BytesIO(b"x"))
        with self.assertRaises(ValueError):
            self.verify()

    def test_reject_empty_and_linked_inputs(self):
        self.binary.write_bytes(b"")
        with self.assertRaises(ValueError):
            self.create()
        linked = self.root / "linked"
        linked.symlink_to(self.license)
        with self.assertRaises(ValueError):
            create_bundle(self.bundle, linked, self.license, REV, GO)

    def test_wrong_revision_refused(self):
        self.create()
        with self.assertRaises(ValueError):
            verify_bundle(self.bundle, self.binary, self.license, "b"*40, GO)


if __name__ == "__main__":
    unittest.main()
