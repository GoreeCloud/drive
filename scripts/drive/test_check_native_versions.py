# SPDX-License-Identifier: Apache-2.0
import unittest

from check_native_versions import compare, definitions

REPORT = """Version definition section '.gnu.version_d' contains 2 entries:
  000000: Rev: 1 Flags: BASE Index: 1 Cnt: 1 Name: libc.so.6
  0x001c: Rev: 1 Flags: none Index: 2 Cnt: 1 Name: GLIBC_2.34
Version needs section '.gnu.version_r' contains 1 entry:
  0x0010: Name: unrelated Flags: none Version: 3
"""


def requirements():
    return {"schema": 1, "classification": "direct-elf-runtime-evidence-only",
            "interpreter": "/lib64/ld-linux-x86-64.so.2",
            "has_embedded_search_path": False,
            "needed": ["libc.so.6", "libcrypt.so.1"],
            "version_needs": {"libc.so.6": ["GLIBC_2.34"], "libcrypt.so.1": ["XCRYPT_2.0"]}}


class VersionCoverageTests(unittest.TestCase):
    def test_definition_section_only(self):
        self.assertEqual(definitions(REPORT, "libc.so.6"), {"libc.so.6", "GLIBC_2.34"})

    def test_incomplete_or_wrong_library(self):
        for text, library in [(REPORT.replace("2 entries", "3 entries"), "libc.so.6"),
                              (REPORT, "libcrypt.so.1")]:
            with self.assertRaises(ValueError):
                definitions(text, library)

    def test_all_names_present(self):
        result = compare(requirements(), {"libc.so.6": {"GLIBC_2.34", "GLIBC_2.39"},
                                          "libcrypt.so.1": {"XCRYPT_2.0"}})
        self.assertTrue(result["all_required_names_present"])

    def test_higher_version_alone_does_not_establish_coverage(self):
        result = compare(requirements(), {"libc.so.6": {"GLIBC_2.39"},
                                          "libcrypt.so.1": {"XCRYPT_2.0"}})
        self.assertFalse(result["all_required_names_present"])
        self.assertEqual(result["libraries"]["libc.so.6"]["missing"], ["GLIBC_2.34"])

    def test_unexpected_dependency_refused(self):
        value = requirements()
        value["needed"].append("extra.so")
        with self.assertRaises(ValueError):
            compare(value, {"libc.so.6": {"GLIBC_2.34"}, "libcrypt.so.1": {"XCRYPT_2.0"}})

    def test_embedded_search_path_refused(self):
        value = requirements()
        value["has_embedded_search_path"] = True
        with self.assertRaises(ValueError):
            compare(value, {"libc.so.6": {"GLIBC_2.34"}, "libcrypt.so.1": {"XCRYPT_2.0"}})


if __name__ == "__main__":
    unittest.main()
