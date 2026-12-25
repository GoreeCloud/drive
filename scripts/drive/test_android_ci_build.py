# SPDX-License-Identifier: Apache-2.0
import unittest
from unittest.mock import Mock
from android_ci_build import PLUGIN, MARKER, run

FAILURE = ("FAILURE: Build failed with an exception.\n"
           "Build file '/workspace/apps/android/build.gradle.kts' line: 1\n"
           + PLUGIN + "\n" + MARKER + "\n")


class AndroidCIBuildTests(unittest.TestCase):
    def check(self, results, expected, attempts):
        build = Mock(side_effect=results)
        wait = Mock()
        self.assertEqual(run(build, wait), expected)
        self.assertEqual(build.call_count, attempts)
        if attempts == 2:
            wait.assert_called_once_with(15)
        else:
            wait.assert_not_called()

    def test_success_not_retried(self):
        self.check([(0, "")], 0, 1)

    def test_specific_resolution_failure_retried_once(self):
        self.check([(1, FAILURE), (0, "")], 0, 2)

    def test_repeated_failure_remains_failure(self):
        self.check([(1, FAILURE), (1, FAILURE)], 1, 2)

    def test_test_failure_not_retried(self):
        self.check([(1, "> Task :app:testDebugUnitTest FAILED\n" + FAILURE)], 1, 1)

    def test_other_plugin_or_signal_not_retried(self):
        self.check([(1, FAILURE.replace("2.2.10", "other"))], 1, 1)
        self.check([(2, FAILURE)], 2, 1)


if __name__ == "__main__":
    unittest.main()
