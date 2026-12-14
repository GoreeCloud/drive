# SPDX-License-Identifier: Apache-2.0
import unittest

from native_runtime_inventory import inventory

FIXTURE = """      [Requesting program interpreter: /lib64/ld-linux-x86-64.so.2]
 0x0001 (NEEDED) Shared library: [libc.so.6]
 0x0001 (NEEDED) Shared library: [libcrypt.so.1]
Version needs section '.gnu.version_r' contains 2 entries:
  000000: Version: 1  File: libc.so.6  Cnt: 2
  0x0010: Name: GLIBC_2.34 Flags: none Version: 3
  0x0020: Name: GLIBC_2.2.5 Flags: none Version: 2
  0x0030: Version: 1 File: libcrypt.so.1 Cnt: 1
  0x0040: Name: XCRYPT_2.0 Flags: none Version: 4
"""


class NativeRuntimeInventoryTests(unittest.TestCase):
    def test_exact_runtime_requirements(self):
        report = inventory(FIXTURE)
        self.assertEqual(report["needed"], ["libc.so.6", "libcrypt.so.1"])
        self.assertEqual(report["version_needs"]["libc.so.6"], ["GLIBC_2.2.5", "GLIBC_2.34"])
        self.assertEqual(report["version_needs"]["libcrypt.so.1"], ["XCRYPT_2.0"])
        self.assertFalse(report["has_embedded_search_path"])

    def test_reports_search_path_presence(self):
        self.assertTrue(inventory(FIXTURE + " (RUNPATH) Library runpath: [example]\n")[
            "has_embedded_search_path"])

    def test_reject_missing_interpreter_or_libraries(self):
        for text in ("", FIXTURE.split("\n", 1)[1],
                     FIXTURE.replace("(NEEDED)", "(OTHER)")):
            with self.subTest(text=text), self.assertRaises(ValueError):
                inventory(text)

    def test_reject_incomplete_version_requirements(self):
        for text in (FIXTURE.replace("Cnt: 2", "Cnt: 3"),
                     FIXTURE.replace("contains 2 entries", "contains 3 entries"),
                     FIXTURE.replace("File: libcrypt.so.1", "File: unexpected.so"),
                     FIXTURE.split("  0x0040:")[0]):
            with self.subTest(text=text), self.assertRaises(ValueError):
                inventory(text)

    def test_duplicate_dependency_rejected(self):
        with self.assertRaises(ValueError):
            inventory(FIXTURE + " (NEEDED) Shared library: [libc.so.6]\n")

    def test_duplicate_version_rejected(self):
        with self.assertRaises(ValueError):
            inventory(FIXTURE.replace("GLIBC_2.34", "GLIBC_2.2.5"))


if __name__ == "__main__":
    unittest.main()
