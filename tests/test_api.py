"""The app's engine, tested through the same requests the page makes."""
import json
import unittest
import urllib.request

from tests.support import AppTest


class PageAndFiles(AppTest):
    def test_page_guide_and_libraries_are_served(self):
        status, html = self.app.get("/", raw=True)
        self.assertEqual(status, 200)
        self.assertIn(b"Whetnotes", html)
        status, guide = self.app.get("/guide", raw=True)
        self.assertEqual(status, 200)
        status, js = self.app.get("/vendor/katex/katex.min.js", raw=True)
        self.assertEqual(status, 200)
        self.assertGreater(len(js), 1000)

    def test_page_scripts_and_styles_it_links_are_served(self):
        import re
        status, html = self.app.get("/", raw=True)
        for src in re.findall(rb'<(?:script|link)[^>]+(?:src|href)="(/[^"]+)"', html):
            status, body = self.app.get(src.decode(), raw=True)
            self.assertEqual(status, 200, src)
            self.assertTrue(body)

    def test_no_reading_outside_the_folders(self):
        for path in ("/vendor/../whetnotes.py", "/vendor/%2e%2e/whetnotes.py", "/attachments/../settings.json",
                     "/js/../whetnotes.py", "/css/%2e%2e/whet/config.py", "/js/../../etc/passwd"):
            status, _ = self.app.get(path, raw=True)
            self.assertNotEqual(status, 200, path)


class Notes(AppTest):
    def make(self, title="First note", text="hello", folder=""):
        r = self.app.post("/api/notes", {"title": title, "text": text, "folder": folder})
        self.assertEqual(r["_status"], 200, r)
        return r

    def test_create_list_and_read(self):
        r = self.make()
        self.assertEqual(r["file"], "First note.md")
        self.assertEqual((self.app.home / "notes" / "First note.md").read_text(encoding="utf-8"), "hello")
        notes = self.app.get("/api/notes")["notes"]
        self.assertTrue(any(n["file"] == "First note.md" and n["text"] == "hello" for n in notes))

    def test_same_title_gets_a_free_name(self):
        self.make()
        self.assertEqual(self.make()["file"], "First note (2).md")

    def test_save_and_refuse_a_stale_save(self):
        r = self.make()
        ok = self.app.put("/api/notes/" + r["file"], {"text": "changed", "mtime": r["mtime"]})
        self.assertEqual(ok["_status"], 200, ok)
        stale = self.app.put("/api/notes/" + r["file"], {"text": "lost", "mtime": r["mtime"]})
        self.assertEqual(stale["_status"], 409)
        self.assertEqual((self.app.home / "notes" / "First note.md").read_text(encoding="utf-8"), "changed")

    def test_rename_move_and_delete(self):
        r = self.make()
        rn = self.app.post("/api/rename", {"kind": "notes", "file": r["file"], "title": "Renamed"})
        self.assertEqual(rn["_status"], 200, rn)
        self.assertTrue((self.app.home / "notes" / "Renamed.md").exists())
        self.assertEqual(self.app.post("/api/note-folder", {"action": "create", "name": "Uni"})["_status"], 200)
        mv = self.app.post("/api/note-move", {"file": "Renamed.md", "folder": "Uni"})
        self.assertEqual(mv["_status"], 200, mv)
        self.assertTrue((self.app.home / "notes" / "Uni" / "Renamed.md").exists())
        d = self.app.post("/api/delete", {"kind": "notes", "file": "Uni/Renamed.md"})
        self.assertEqual(d["_status"], 200, d)
        self.assertFalse((self.app.home / "notes" / "Uni" / "Renamed.md").exists())

    def test_bad_names_are_refused(self):
        for title in ("../escape", "a/b"):
            r = self.app.post("/api/notes", {"title": title, "text": "x", "folder": ""})
            if r["_status"] == 200:                 # cleaned into a safe name inside the folder
                self.assertNotIn("..", r["file"])
                self.assertTrue((self.app.home / "notes" / r["file"]).resolve().is_relative_to(self.app.home / "notes")
                                if hasattr(type(self.app.home), "is_relative_to") else True)
        self.assertEqual(self.app.put("/api/notes/../settings.json", {"text": "x", "mtime": "1"})["_status"], 404)


class Lists(AppTest):
    def test_lists_archive_and_unarchive(self):
        r = self.app.post("/api/lists", {"title": "Shopping", "text": "# Shopping\n\n- [ ] Milk @2030-01-02\n"})
        self.assertEqual(r["_status"], 200, r)
        lists = self.app.get("/api/lists")["lists"]
        self.assertTrue(any(l["file"] == "Shopping.md" for l in lists))
        a = self.app.post("/api/archive", {"file": "Shopping.md"})
        self.assertEqual(a["_status"], 200, a)
        self.assertTrue((self.app.home / "checklists" / "_archive" / "Shopping.md").exists())
        u = self.app.post("/api/unarchive", {"file": "Shopping.md"})
        self.assertEqual(u["_status"], 200, u)
        self.assertTrue((self.app.home / "checklists" / "Shopping.md").exists())

    def test_calendar_feed_has_due_items(self):
        self.app.post("/api/lists", {"title": "Plan", "text": "# Plan\n\n- [ ] Essay due @2030-03-04\n"})
        status, ics = self.app.get("/calendar.ics", raw=True)
        self.assertEqual(status, 200)
        self.assertIn(b"BEGIN:VCALENDAR", ics)
        self.assertIn(b"Essay due", ics)


class SettingsAndSafety(AppTest):
    def test_settings_round_trip_and_unknown_keys_ignored(self):
        r = self.app.put("/api/settings", {"theme": "night", "nonsense": 1})
        self.assertEqual(r["theme"], "night")
        self.assertNotIn("nonsense", self.app.get("/api/settings"))

    def test_other_hosts_are_refused(self):
        req = urllib.request.Request(self.app.url("/api/notes"), headers={"Host": "evil.example:80"})
        with self.assertRaises(urllib.error.HTTPError) as cm:
            urllib.request.urlopen(req, timeout=10)
        self.assertEqual(cm.exception.code, 403)

    def test_only_json_is_accepted(self):
        status, _ = self.app.request("POST", "/api/notes", b'{"title":"x","text":"y"}', raw=True,
                                     headers={"Content-Type": "text/plain"})
        self.assertEqual(status, 400)

    def test_flashcard_progress_and_bookmarks_are_kept(self):
        self.assertEqual(self.app.put("/api/flashcards", {"cards": {"abc": {"due": "2030-01-01"}}})["_status"], 200)
        self.assertEqual(self.app.get("/api/flashcards")["cards"]["abc"]["due"], "2030-01-01")
        self.assertEqual(self.app.put("/api/bookmarks", {"items": [{"type": "file", "path": "a.md"}]})["_status"], 200)
        self.assertEqual(self.app.get("/api/bookmarks")["items"][0]["path"], "a.md")


class AppInfo(AppTest):
    def test_update_info_from_the_code(self):
        u = self.app.get("/api/update")
        self.assertEqual(u["version"], "dev")
        self.assertFalse(u["canInstall"])

    def test_github_sign_in_state_has_no_token(self):
        g = self.app.get("/api/github-signin")
        self.assertFalse(any(k.startswith("_") and k != "_status" for k in g))

    def test_data_folder_info_and_switch(self):
        info = self.app.get("/api/data-folder")
        self.assertEqual(info["path"], str(self.app.home))
        other = self.app.tmp / "elsewhere"
        self.app.post("/api/notes", {"title": "Keep me", "text": "x", "folder": ""})
        c = self.app.post("/api/data-folder", {"action": "check", "path": str(other)})
        self.assertEqual(c["_status"], 200, c)
        u = self.app.post("/api/data-folder", {"action": "use", "path": str(other), "copy": True})
        self.assertEqual(u["_status"], 200, u)
        self.assertTrue((other / "notes" / "Keep me.md").exists())
        self.assertTrue((self.app.home / "notes" / "Keep me.md").exists())      # copied, not moved
        notes = self.app.get("/api/notes")["notes"]
        self.assertTrue(any(n["file"] == "Keep me.md" for n in notes))


if __name__ == "__main__":
    unittest.main()
