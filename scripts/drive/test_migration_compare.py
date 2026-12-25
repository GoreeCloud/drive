# SPDX-License-Identifier: Apache-2.0
import io
import json
import unittest
from migration_compare import load_manifest, compare

ABC = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
EMPTY = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
def record(path="docs/a", size=3, digest=ABC):
    return {"path":path,"size":size,"sha256":digest}
def load(*records):
    return load_manifest(io.BytesIO(json.dumps({"schema":1,"files":records}).encode()))

class MigrationTest(unittest.TestCase):
    def test_equal(self):
        self.assertTrue(compare(load(record(),record("empty",0,EMPTY)),load(record("empty",0,EMPTY),record()))["content_parity"])
    def test_missing_extra_changed(self):
        report = compare(load(record(),record("missing")),load(record(digest=EMPTY),record("extra")))
        self.assertEqual((report["changed"],report["missing"],report["extra"],report["content_parity"]),(1,1,1,False))
    def test_size_difference(self):
        self.assertEqual(compare(load(record()),load(record(size=4)))["changed"],1)
    def test_case_sensitive(self):
        self.assertFalse(compare(load(record("A")),load(record("a")))["content_parity"])
    def test_duplicates(self):
        with self.assertRaises(ValueError): load(record(),record())
    def test_invalid_paths(self):
        for path in ("/a","a/../b","a//b","a/","a\\b","a/./b","a\nb",""):
            with self.subTest(path=path), self.assertRaises(ValueError): load(record(path))
    def test_invalid_metadata(self):
        for item in (record(size=True),record(size=-1),record(digest="bad"),dict(record(),extra="x")):
            with self.assertRaises(ValueError): load(item)
    def test_duplicate_json_field(self):
        with self.assertRaises(ValueError):
            load_manifest(io.BytesIO(b'{"schema":1,"schema":1,"files":[]}'))
    def test_empty(self):
        self.assertTrue(compare(load(),load())["content_parity"])

if __name__ == "__main__":
    unittest.main()
