# SPDX-License-Identifier: Apache-2.0
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from migration_compare import expected_totals_check, inventory_totals

SCRIPT = Path(__file__).with_name("migration_compare.py")


class ExpectedTotalsTests(unittest.TestCase):
    def test_matching_partial_inventories_fail_independent_totals(self):
        partial = {"one": (3, "fixture")}
        self.assertFalse(expected_totals_check(partial, partial, 2, 7)["matches_expected"])

    def test_exact_and_zero_byte_files(self):
        records = {"a": (0, "fixture"), "b": (7, "fixture")}
        self.assertTrue(expected_totals_check(records, records, 2, 7)["matches_expected"])
        self.assertFalse(expected_totals_check(records, {}, 2, 7)["matches_expected"])

    def test_empty_inventory_explicitly_expected(self):
        self.assertTrue(expected_totals_check({}, {}, 0, 0)["matches_expected"])
        self.assertFalse(expected_totals_check({}, {}, 1, 0)["matches_expected"])

    def test_metadata_counts_files_only(self):
        records = {"": {"kind": "directory"}, "a": {"kind": "file", "size": (1 << 63)-1},
                   "b": {"kind": "file", "size": (1 << 63)-1}}
        self.assertEqual(inventory_totals(records, metadata=True), {"files": 2, "bytes": (1 << 64)-2})

    def test_cli_status_and_legacy_output(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "source.json"
            target = Path(tmp) / "target.json"
            data = json.dumps({"schema": 1, "files": []})
            source.write_text(data)
            target.write_text(data)
            base = [sys.executable, str(SCRIPT), str(source), str(target)]
            for flags, status in [([], 0), (["--expected-files", "1", "--expected-bytes", "0"], 1),
                                  (["--expected-files", "0", "--expected-bytes", "0"], 0),
                                  (["--expected-files", "0"], 2),
                                  (["--expected-files", "-1", "--expected-bytes", "0"], 2)]:
                with self.subTest(flags=flags):
                    result = subprocess.run(base + flags, capture_output=True, text=True)
                    self.assertEqual(result.returncode, status)
                    if status != 2:
                        report = json.loads(result.stdout)
                        self.assertTrue(report["content_parity"])
                        self.assertEqual("expected_totals" in report, bool(flags))


if __name__ == "__main__":
    unittest.main()
