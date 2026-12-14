# SPDX-License-Identifier: Apache-2.0
from pathlib import Path
import tempfile
import unittest

from compare_dependency_closure import SERVICE_PREFIX, compare, read_packages


class DependencyClosureTests(unittest.TestCase):
    def test_retained_configuration_not_confused_with_engine(self):
        config = SERVICE_PREFIX + "web/pkg/config"
        engine = SERVICE_PREFIX + "web/pkg/command"
        graph = SERVICE_PREFIX + "graph/pkg/command"
        shared = "net/http"
        report = compare({config, engine, graph, shared}, {config, graph, shared})
        self.assertEqual(report["removed"], [engine])
        self.assertEqual(report["added"], [])
        self.assertEqual(report["standard_count"], 4)
        self.assertEqual(report["reduced_count"], 3)
        self.assertEqual(report["services"]["web"], {"standard": 2, "reduced": 1})
        self.assertEqual(report["services"]["graph"], {"standard": 1, "reduced": 1})

    def test_reports_additions_and_complete_removal(self):
        old = SERVICE_PREFIX + "old/pkg/command"
        new = SERVICE_PREFIX + "new/pkg/command"
        report = compare({old, "fmt"}, {new, "fmt"})
        self.assertEqual(report["removed"], [old])
        self.assertEqual(report["added"], [new])
        self.assertEqual(report["services"]["old"], {"standard": 1, "reduced": 0})
        self.assertEqual(report["services"]["new"], {"standard": 0, "reduced": 1})

    def test_inventory_rejects_invalid_duplicate_and_empty(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "packages.txt"
            for content in ("", "fmt\nfmt\n", "fmt\n\n", "invalid package\n"):
                with self.subTest(content=content):
                    path.write_text(content, encoding="utf-8")
                    with self.assertRaises(ValueError):
                        read_packages(path)
            path.write_text("net/http\nfmt\n", encoding="utf-8")
            self.assertEqual(read_packages(path), {"net/http", "fmt"})

    def test_deterministic_order(self):
        first = SERVICE_PREFIX + "a/pkg/config"
        second = SERVICE_PREFIX + "z/pkg/config"
        report = compare({second, first}, {"fmt"})
        self.assertEqual(list(report["services"]), ["a", "z"])
        self.assertEqual(report["removed"], [first, second])


if __name__ == "__main__":
    unittest.main()
