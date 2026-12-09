"""Citations: .bib files from the notes folder and from anywhere (Zotero's Better BibTeX export), kept up to date."""
import os
import time
import unittest

from tests.support import AppTest

BIB = """@article{knuth1974,
  author = {Knuth, Donald E.},
  title = {Computer Programming as an Art},
  journal = {Communications of the ACM},
  year = 1974,
}
@book{sicp,
  author = {Abelson, Harold and Sussman, Gerald Jay},
  title = {{Structure and Interpretation of Computer Programs}},
  publisher = {MIT Press},
  year = {1996}
}
"""


class Bibliography(AppTest):
    def test_notes_folder_and_a_file_elsewhere(self):
        (self.app.home / "notes").mkdir(exist_ok=True)
        (self.app.home / "notes" / "refs.bib").write_text(BIB, encoding="utf-8")
        zotero = self.app.tmp / "Zotero" / "My Library.bib"
        zotero.parent.mkdir()
        zotero.write_text("@misc{turing1950, author = {Turing, A. M.}, title = {Computing Machinery and Intelligence}, year = {1950}}\n", encoding="utf-8")
        r = self.app.post("/api/bib-files", {"action": "add", "path": str(zotero)})
        self.assertEqual(r["_status"], 200, r)
        keys = {e["key"] for e in r["entries"]}
        self.assertEqual(keys, {"knuth1974", "sicp", "turing1950"})
        sicp = [e for e in r["entries"] if e["key"] == "sicp"][0]
        self.assertEqual(sicp["title"], "Structure and Interpretation of Computer Programs")
        self.assertEqual([s["where"] for s in r["sources"]], ["notes", "chosen"])
        # Zotero updates the file: the change shows without restarting
        time.sleep(0.05)
        zotero.write_text(zotero.read_text() + "@misc{hopper1952, author = {Hopper, Grace}, title = {The Education of a Computer}, year = {1952}}\n", encoding="utf-8")
        os.utime(zotero, (time.time() + 5, time.time() + 5))
        self.assertIn("hopper1952", {e["key"] for e in self.app.get("/api/bib")["entries"]})
        # this computer only, and removable
        self.assertIn(str(zotero), self.app.get("/api/settings")["bibFiles"])
        self.assertNotIn("bibFiles", (self.app.home / "settings.json").read_text())
        r = self.app.post("/api/bib-files", {"action": "remove", "path": str(zotero)})
        self.assertEqual({e["key"] for e in r["entries"]}, {"knuth1974", "sicp"})

    def test_only_existing_bib_files(self):
        self.assertEqual(self.app.post("/api/bib-files", {"action": "add", "path": "relative.bib"})["_status"], 400)
        self.assertEqual(self.app.post("/api/bib-files", {"action": "add", "path": str(self.app.tmp / "none.bib")})["_status"], 400)
        other = self.app.tmp / "secrets.txt"
        other.write_text("x")
        self.assertEqual(self.app.post("/api/bib-files", {"action": "add", "path": str(other)})["_status"], 400)

    def test_zotero_not_running(self):
        r = self.app.post("/api/zotero", {"action": "probe"})
        self.assertEqual(r["_status"], 200)
        self.assertIn("ready", r)
        if not r["ready"]:
            p = self.app.post("/api/zotero", {"action": "pick"})
            self.assertFalse(p["running"])
            self.assertFalse(p["result"]["ok"])
            self.assertIn("Better BibTeX", p["result"]["message"])


if __name__ == "__main__":
    unittest.main()
