import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


class BackendBoundaryTests(unittest.TestCase):
    def test_removed_upstream_ui(self):
        for rel in (
            "services/idp/src", "services/idp/public", "services/idp/i18n",
            "services/idp/scripts", "services/idp/ui_config",
            "services/idp/package.json", "services/idp/pnpm-lock.yaml",
            "services/idp/pnpm-workspace.yaml", "services/idp/tsconfig.json",
            "services/web/assets/themes/opencloud",
        ):
            with self.subTest(path=rel):
                self.assertFalse((ROOT / rel).exists())

    def test_removed_demo_deployments(self):
        for rel in (
            "deployments/examples",
            "devtools/deployments/opencloud_full",
            "devtools/deployments/multi-tenancy",
            "devtools/deployments/shared/config/ldap/docker-compose.yml",
        ):
            with self.subTest(path=rel):
                self.assertFalse((ROOT / rel).exists())
        for rel in (
            "devtools/deployments/service_policies/policies/proxy.rego",
            "devtools/deployments/shared/config/ldap/schemas/10_opencloud_schema.ldif",
            "tests/acceptance",
        ):
            with self.subTest(path=rel):
                self.assertTrue((ROOT / rel).exists())

    def test_no_upstream_ui_generation(self):
        for rel in ("services/idp/Makefile", "services/web/Makefile", "Dockerfile",
                    ".oss-scanner/Dockerfile"):
            with self.subTest(path=rel):
                text = (ROOT / rel).read_text()
                for forbidden in ("pnpm install", "pnpm build", "opencloud-eu/web.git",
                                  "opencloud-eu/web/releases", "nodejs-ci", "node:24-trixie"):
                    self.assertNotIn(forbidden, text)
        scanner = (ROOT / ".oss-scanner/Dockerfile").read_text()
        self.assertIn("test -s /src/services/idp/assets/identifier/index.html", scanner)

    def test_retained_backend_and_clients(self):
        for rel in ("LICENSE", "go.mod", "vendor/modules.txt",
                    "services/idp/idp.go", "services/idp/assets/.keep",
                    "services/web/web.go", "services/web/assets/core/.keep",
                    "services/web/assets/apps/.keep", "services/web/assets/themes/.keep",
                    "services/frontend/pkg", "services/graph/pkg", "services/webdav/pkg",
                    "services/gateway/pkg", "services/storage-users/pkg",
                    "apps/web/build.mjs", "apps/android/app"):
            with self.subTest(path=rel):
                self.assertTrue((ROOT / rel).exists())


if __name__ == "__main__":
    unittest.main()
