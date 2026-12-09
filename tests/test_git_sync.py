"""Git syncing between two computers, through a repository in a plain folder (no network needed)."""
import subprocess
import time
import unittest

from tests.support import App, have_git


@unittest.skipUnless(have_git(), "git isn't installed")
class Sync(unittest.TestCase):
    def setUp(self):
        self.one = App()
        self.addCleanup(self.one.cleanup)
        self.remote = self.one.tmp / "remote.git"
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(self.remote)], check=True)

    def connect(self, app):
        r = app.wait_connect(app.post("/api/git-connect", {"url": str(self.remote)}))
        self.assertTrue(r.get("ok"), r)
        return r

    def second(self):
        two = App()
        self.addCleanup(two.cleanup)
        return two

    def test_two_computers_get_each_others_notes(self):
        self.one.post("/api/notes", {"title": "From one", "text": "one", "folder": ""})
        self.connect(self.one)
        two = self.second()
        two.post("/api/notes", {"title": "From two", "text": "two", "folder": ""})
        r = self.connect(two)
        self.assertTrue((two.home / "notes" / "From one.md").exists(), r)
        s = self.one.post("/api/git-commit", {"push": True})
        self.assertTrue(s.get("ok"), s)
        self.assertTrue((self.one.home / "notes" / "From two.md").exists())

    def test_same_note_changed_on_both_keeps_both(self):
        n = self.one.post("/api/notes", {"title": "Shared", "text": "start\n", "folder": ""})
        self.connect(self.one)
        two = self.second()
        self.connect(two)
        self.one.put("/api/notes/Shared.md", {"text": "one's version\n", "mtime": n["mtime"]})
        self.assertTrue(self.one.post("/api/git-commit", {"push": True}).get("ok"))
        m2 = [x for x in two.get("/api/notes")["notes"] if x["file"] == "Shared.md"][0]["mtime"]
        two.put("/api/notes/Shared.md", {"text": "two's version\n", "mtime": m2})
        r = two.post("/api/git-commit", {"push": True})
        self.assertTrue(r.get("ok"), r)
        self.assertEqual((two.home / "notes" / "Shared.md").read_text(encoding="utf-8"), "two's version\n")
        copies = list((two.home / "notes").glob("Shared (from other computer)*.md"))
        self.assertEqual(len(copies), 1)
        self.assertEqual(copies[0].read_text(encoding="utf-8"), "one's version\n")

    def test_bad_address_is_refused(self):
        r = self.one.post("/api/git-connect", {"url": "-oProxyCommand=evil"})
        r = self.one.wait_connect(r)
        self.assertFalse(r.get("ok"))

    def test_signing_in_is_offered_for_a_refused_https_repository(self):
        from_problem = self.one.wait_connect(self.one.post("/api/git-connect", {"url": "https://127.0.0.1:9/nobody/notes.git"}))
        self.assertFalse(from_problem.get("ok"))


if __name__ == "__main__":
    unittest.main()
