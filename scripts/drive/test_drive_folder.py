# SPDX-License-Identifier: Apache-2.0
"""The key of drive-folder, its signatures, and what it refuses."""
import base64
from contextlib import redirect_stdout
import importlib.machinery
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parents[2] / "apps/folder/drive-folder"
MADE_UP = "0a1b2c3d-1111-4111-8111-0123456789ab$0a1b2c3d-2222-4222-8222-0123456789ab"


def number(raw):
    raw = raw.lstrip(b"\0") or b"\0"
    raw = b"\0" + raw if raw[0] & 128 else raw
    return b"\x02" + bytes([len(raw)]) + raw


class DriveFolder(unittest.TestCase):
    def setUp(self):
        self.box = tempfile.TemporaryDirectory()
        self.addCleanup(self.box.cleanup)
        sys.dont_write_bytecode = True  # Nothing is left beside the program.
        loader = importlib.machinery.SourceFileLoader("drive_folder", str(SOURCE))
        self.program = importlib.util.module_from_spec(importlib.util.spec_from_loader("drive_folder", loader))
        loader.exec_module(self.program)
        self.program.HOME = Path(self.box.name) / "config/goreecloud/drive-folder"

    def run_it(self, *args):
        said = io.StringIO()
        with redirect_stdout(said):
            self.program.main(list(args))
        return said.getvalue()

    def refused(self, *args):
        with self.assertRaises(SystemExit) as stopped:
            self.run_it(*args)
        return str(stopped.exception)

    def make(self):
        return json.loads(self.run_it("key", "drive-home-server", "--drive", "https://drive.example.org/", "--identity", "https://identity.example.org/realms/personal"))

    def test_the_private_half_stays_and_only_the_owner_reads_it(self):
        public = self.make()["keys"][0]
        self.assertEqual(sorted(public), ["alg", "crv", "kid", "kty", "use", "x", "y"])
        self.assertEqual(self.program.HOME.stat().st_mode & 0o777, 0o700)
        self.assertEqual({f.name: f.stat().st_mode & 0o777 for f in self.program.HOME.iterdir()}, {"key.pem": 0o600, "settings.json": 0o600})
        before = (self.program.HOME / "key.pem").read_bytes()
        self.assertIn("a key already", self.refused("key", "drive-home-server", "--drive", "https://drive.example.org", "--identity", "https://identity.example.org"))
        self.assertEqual((self.program.HOME / "key.pem").read_bytes(), before)

    def test_openssl_accepts_every_signature(self):
        self.make()
        pem, place = (self.program.HOME / "key.pem").read_bytes(), Path(self.box.name)
        (place / "public").write_bytes(self.program.openssl("pkey", "-pubout", data=pem))
        for turn in range(60):  # Short numbers are rare, so once is not enough.
            body, _, end = self.program.signed(pem, {"turn": turn}).rpartition(".")
            raw = base64.urlsafe_b64decode(end + "==")
            self.assertEqual(len(raw), 64)
            both = number(raw[:32]) + number(raw[32:])
            (place / "signature").write_bytes(b"\x30" + bytes([len(both)]) + both)
            done = subprocess.run(["openssl", "dgst", "-sha256", "-verify", place / "public", "-signature", place / "signature"], input=body.encode(), capture_output=True, check=False)
            self.assertEqual(done.returncode, 0, done.stderr)

    def test_it_refuses_what_is_not_safe(self):
        for where in ("http://drive.example.org", "https://name@drive.example.org", "https://drive.example.org/?x=1", "drive.example.org"):
            with self.subTest(where):
                self.assertIn("https://", self.refused("key", "drive-home-server", "--drive", where, "--identity", "https://identity.example.org"))
        self.assertIn("no key here", self.refused("check"))
        self.make()
        self.assertIn("a name like", self.refused("use", "../x"))
        self.assertIn("no Drive is chosen", self.refused("open", self.box.name))
        for name in ("key.pem", "settings.json"):
            os.chmod(self.program.HOME / name, 0o640)
            self.assertIn("nobody else may read it", self.refused("check"))
            os.chmod(self.program.HOME / name, 0o600)

    def test_rclone_gets_a_command_and_no_token(self):
        self.make()
        self.program.remember({**self.program.settings(), "space": MADE_UP})
        os.environ["RCLONE_DUMP"] = "headers"  # Would write tokens into the log.
        self.addCleanup(os.environ.pop, "RCLONE_DUMP", None)
        env, rest = self.program.mounting(self.program.settings(), Path("/somewhere"), "program token")
        self.assertNotIn("RCLONE_DUMP", env)
        self.assertEqual((env["RCLONE_CONFIG"], env["RCLONE_CONFIG_DRIVE_URL"], env["RCLONE_CONFIG_DRIVE_BEARER_TOKEN_COMMAND"]), (os.devnull, "https://drive.example.org/dav/spaces/" + MADE_UP, "program token"))
        self.assertEqual(rest[:3], ["mount", "drive:", "/somewhere"])
        self.assertIn("077", rest)

    def test_the_log_holds_no_code(self):
        code = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.c2lnbmF0dXJl_-9"
        for line in (f'Patch "https://drive.example.org/data/tus/0a1b/{code}": context canceled\n', f"GET https://drive.example.org/data/simple/x?t={code}\n", f"Bearer {code}\n", code):
            with self.subTest(line):
                said = self.program.clean(line)
                self.assertNotIn("eyJ", said)
                self.assertNotIn("c2lnbmF0dXJl", said)
        self.assertEqual(self.program.clean("Papers/data/letter.txt: Failed to copy\n"), "Papers/data/letter.txt: Failed to copy\n")
        self.assertEqual(self.program.clean("letter.txt: 403 Forbidden\n"), "letter.txt: 403 Forbidden\n")

    def test_rclone_speaks_through_the_filter(self):
        code = "import importlib.machinery as m, importlib.util as u, os, sys\nl = m.SourceFileLoader('d', sys.argv[1]); p = u.module_from_spec(u.spec_from_loader('d', l)); l.exec_module(p)\np.filtered()\nos.execv('/bin/sh', ['sh', '-c', 'echo one eyJa.b.c; echo two https://drive.example.org/data/tus/x/y >&2; exit 7'])\n"
        done = subprocess.run([sys.executable, "-I", "-B", "-c", code, str(SOURCE)], capture_output=True, text=True, timeout=20, check=False)
        self.assertEqual((done.returncode, done.stdout, done.stderr), (7, "", "one [not shown]\ntwo https://drive.example.org/data/[not shown]\n"))

    def test_the_folder_must_be_empty(self):
        self.make()
        self.program.remember({**self.program.settings(), "space": MADE_UP})
        full = Path(self.box.name) / "full"
        full.mkdir()
        (full / "mine.txt").write_text("x")
        self.assertIn("must be an empty folder", self.refused("open", str(full)))
        (Path(self.box.name) / "link").symlink_to(full)
        self.assertIn("must be an empty folder", self.refused("open", str(Path(self.box.name) / "link")))


if __name__ == "__main__":
    unittest.main()
