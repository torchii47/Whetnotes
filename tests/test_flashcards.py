"""Flashcards: FSRS scheduling (js/fsrs.js, checked in Node) and importing Anki decks."""
import io
import json
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path

from tests.support import ROOT, AppTest

NODE = shutil.which("node")


def fsrs(script):
    """Run some JavaScript with FSRS loaded; it prints JSON."""
    code = f"const F = require({json.dumps(str(ROOT / 'js' / 'fsrs.js'))});\n{script}"
    r = subprocess.run([NODE, "-e", code], capture_output=True, text=True, timeout=60)
    if r.returncode:
        raise AssertionError(r.stderr)
    return json.loads(r.stdout)


@unittest.skipUnless(NODE, "Node.js isn't installed")
class Scheduling(unittest.TestCase):
    def test_new_cards(self):
        ivls = fsrs('console.log(JSON.stringify([0,1,2,3].map(g => F.review(null, g, "2027-01-12").ivl)))')
        self.assertEqual(ivls, [0, 1, 3, 16])           # Again today, Hard 1 day, Good 3 days, Easy 16 days

    def test_knowing_it_spaces_it_out(self):
        ivls = fsrs('''let c = null, t = "2027-01-12", out = [];
            for (let i = 0; i < 6; i++){ c = F.review(c, 2, t); out.push(c.ivl); t = c.due; }
            console.log(JSON.stringify(out))''')
        self.assertEqual(ivls, sorted(ivls))
        self.assertGreater(ivls[-1], 180)

    def test_forgetting_brings_it_back_today_and_counts_a_lapse(self):
        c = fsrs('''let c = F.review(null, 2, "2027-01-12"); c = F.review(c, 0, c.due); console.log(JSON.stringify(c))''')
        self.assertEqual(c["ivl"], 0)
        self.assertEqual(c["lapses"], 1)
        self.assertEqual(c["due"], c["last"])

    def test_aiming_higher_means_sooner(self):
        hi, lo = fsrs('''const a = F.review(null, 2, "2027-01-12", .95), b = F.review(null, 2, "2027-01-12", .8);
            console.log(JSON.stringify([a.ivl, b.ivl]))''')
        self.assertLess(hi, lo)

    def test_cards_from_older_whetnotes_carry_on(self):
        c = fsrs('''console.log(JSON.stringify(F.review({ease: 2.5, ivl: 10, reps: 4, lapses: 0, due: "2027-01-12", last: "2027-01-02"}, 2, "2027-01-12")))''')
        self.assertGreater(c["ivl"], 10)
        self.assertEqual(c["reps"], 5)


def apkg(notes, deck="Biology::Cells", member="collection.anki21", extra=None):
    """A minimal Anki package in the older layout. notes: list of field lists."""
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "c.db"
        con = sqlite3.connect(str(db))
        con.execute("CREATE TABLE col (decks TEXT)")
        con.execute("CREATE TABLE notes (id INTEGER, flds TEXT)")
        con.execute("CREATE TABLE cards (nid INTEGER, did INTEGER, ord INTEGER)")
        con.execute("INSERT INTO col VALUES (?)", (json.dumps({"1": {"name": "Default"}, "1700": {"name": deck}}),))
        for i, fields in enumerate(notes, 1):
            con.execute("INSERT INTO notes VALUES (?, ?)", (i, "\x1f".join(fields)))
            con.execute("INSERT INTO cards VALUES (?, 1700, 0)", (i,))
        con.commit()
        con.close()
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr(member, db.read_bytes())
            z.writestr("media", "{}")
            for k, v in (extra or {}).items():
                z.writestr(k, v)
        return buf.getvalue()


class AnkiImport(AppTest):
    def send(self, name, data):
        return self.app.request("POST", "/api/anki-import?name=" + name, data,
                                headers={"Content-Type": "application/octet-stream"})

    def test_package_becomes_a_note_of_cards(self):
        r = self.send("cells.apkg", apkg([
            ["What is the <b>powerhouse</b> of the cell?", "The mitochondrion"],
            ["Ribosomes make&nbsp;what?<br>(one word)", "Proteins"],
            ["The {{c1::nucleus}} holds the {{c2::DNA::genetic material}}.", ""],
            ["No answer here", ""],
        ]))
        self.assertEqual(r["_status"], 200, r)
        self.assertEqual(r["notes"], ["Anki/Biology - Cells.md"])
        self.assertEqual(r["cards"], 4)
        self.assertEqual(r["skipped"], 1)
        text = (self.app.home / "notes" / "Anki" / "Biology - Cells.md").read_text(encoding="utf-8")
        self.assertIn("- What is the **powerhouse** of the cell? :: The mitochondrion", text)
        self.assertIn("- Ribosomes make what? / (one word) :: Proteins", text)
        self.assertIn("- The […] holds the DNA. :: nucleus", text)
        self.assertIn("- The nucleus holds the [genetic material]. :: DNA", text)
        notes = self.app.get("/api/notes")["notes"]
        self.assertTrue(any(n["file"] == "Anki/Biology - Cells.md" for n in notes))

    def test_plain_text_export(self):
        txt = "#separator:tab\n#html:true\n#deck column:3\nWhat is O(1)?\tConstant time\tAlgorithms\nBig-O of binary search?\tO(log n)\tAlgorithms\n"
        r = self.send("export.txt", txt.encode())
        self.assertEqual(r["_status"], 200, r)
        self.assertEqual(r["cards"], 2)
        text = (self.app.home / "notes" / "Anki" / "Algorithms.md").read_text(encoding="utf-8")
        self.assertIn("- Big-O of binary search? :: O(log n)", text)

    def test_newest_compressed_format_explains_what_to_do(self):
        for mod in ("zstandard", "compression.zstd"):
            try:
                __import__(mod)
                self.skipTest("this Python can read the compressed format")
            except ImportError:
                pass
        r = self.send("new.apkg", apkg([["placeholder", "x"]], member="collection.anki2", extra={"collection.anki21b": b"\x28\xb5\x2f\xfd"}))
        self.assertEqual(r["_status"], 400)
        self.assertIn("Support older Anki versions", r["error"])

    def test_not_an_anki_file(self):
        self.assertEqual(self.send("x.apkg", b"not a zip")["_status"], 400)
        self.assertEqual(self.send("x.exe", b"MZ")["_status"], 400)

    def test_web_pages_cant_send_files(self):
        for path in ("/api/anki-import?name=a.txt", "/api/upload?name=a.png"):
            status, _ = self.app.request("POST", path, b"Q\tA\n", raw=True, headers={"Content-Type": "text/plain"})
            self.assertEqual(status, 400, path)


if __name__ == "__main__":
    unittest.main()
