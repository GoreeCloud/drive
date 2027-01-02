# SPDX-License-Identifier: Apache-2.0
"""Contract of the portable backend container definition."""
import json
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
DEPLOY = ROOT / "deploy" / "backend"


class BackendContainerTest(unittest.TestCase):
    def setUp(self):
        self.dockerfile = (DEPLOY / "Dockerfile").read_text()
        self.compose = (DEPLOY / "compose.yaml").read_text()
        self.rehearsal = (DEPLOY / "compose.rehearsal.yaml").read_text()

    def test_every_external_base_is_pinned_by_digest(self):
        stages, external = set(), 0
        for image, stage in re.findall(r"^FROM (\S+)(?: AS (\S+))?$", self.dockerfile, re.M):
            if image not in stages | {"scratch"}:
                external += 1
                self.assertRegex(image, r"^[a-z]+:[0-9a-z.-]+@sha256:[0-9a-f]{64}$")
            stages.add(stage)
        self.assertEqual(external, 5)

    def test_go_compilation_has_no_network(self):
        runs = re.findall(r"^RUN (?:.*\\\n)*.*go build(?:.*\\\n)*.*$", self.dockerfile, re.M)
        self.assertEqual(len(runs), 2)
        for run in runs:
            self.assertIn("--network=none", run)

    def test_the_goreemark_engine_is_the_pinned_one(self):
        source = json.loads((ROOT / "third_party/goreemark/SOURCE.json").read_text())
        self.assertRegex(source["revision"], r"^[0-9a-f]{40}$")
        self.assertIn(f'ADD {source["repository"]}.git#{source["revision"]} /goreemark', self.dockerfile)
        self.assertIn("RUN --network=none sh web/build.sh", self.dockerfile)
        self.assertRegex(source["files"]["goreemark_web.wasm"], r"^[0-9a-f]{64}$")

    def test_runtime_is_confined(self):
        for line in ("read_only: true", "cap_drop: [ALL]", "no-new-privileges:true", 'user: "10001:10001"',
                     "config:/etc/opencloud:ro", "pids_limit:", "mem_limit:"):
            self.assertIn(line, self.compose)
        for text in (self.compose, self.rehearsal):
            for refused in ("ports:", "privileged:", "network_mode: host", "docker.sock", "cap_add:"):
                self.assertNotIn(refused, text)

    def test_operator_values_are_required_and_not_provided(self):
        for name in ("DRIVE_URL", "DRIVE_OIDC_ISSUER", "DRIVE_OIDC_AUDIENCE"):
            self.assertRegex(self.compose, r"\$\{" + name + r":\?")
        for path in DEPLOY.iterdir():
            self.assertNotRegex(path.read_text().lower(), r"goreecloud\.com", path.name)

    def test_rehearsal_has_no_outside_connection(self):
        self.assertRegex(self.rehearsal, r"networks:\n  edge:\n    internal: true")

    def test_web_client_policy_and_routes(self):
        caddyfile = (DEPLOY / "Caddyfile").read_text()
        self.assertIn("connect-src 'self' {$DRIVE_OIDC_ORIGIN};", caddyfile)
        # GoreeMark's engine needs WebAssembly from this origin. Nothing else is loosened.
        self.assertEqual(caddyfile.count("script-src 'self' 'wasm-unsafe-eval';"), 1)
        self.assertNotIn("unsafe-", caddyfile.replace("'wasm-unsafe-eval'", "", 1))
        page = (ROOT / "apps/web/src/explorer.html").read_text()
        self.assertEqual(page.count("script-src 'self' 'wasm-unsafe-eval';"), 1)
        self.assertNotIn("unsafe-", page.replace("'wasm-unsafe-eval'", "", 1))
        self.assertIn("admin off", caddyfile)
        # Paths of services outside the selection stay closed.
        forwarded = re.search(r"@protocol path (.*)", caddyfile).group(1).split()
        self.assertEqual(len(forwarded), len(set(forwarded)))
        for path in ("/konnect/*", "/signin/*", "/ocm/*", "/wopi*", "/auth-app/*", "/*"):
            self.assertNotIn(path, forwarded)

    def test_entrypoint_checks_before_it_serves(self):
        entrypoint = (DEPLOY / "entrypoint.sh").read_text()
        self.assertLess(entrypoint.index("opencloud deployment check"), entrypoint.index("exec opencloud server"))
        self.assertIn("set -eu", entrypoint)


if __name__ == "__main__":
    unittest.main()
