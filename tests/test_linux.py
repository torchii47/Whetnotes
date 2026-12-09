"""Linux: choosing a window (our own GTK one, a Chrome-family app window, or the browser), the window being started,
brought forward and closed, and open at login. The real GTK window needs a desktop, so a stand-in is used here."""
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from tests import units  # noqa: F401  (sets up the folders first)
from tests.support import ROOT, AppTest
from whet import linux

FAKE_WINDOW = """import json, sys, time, urllib.request
port = sys.argv[1]
out = open(sys.argv[2], "a")        # the "icon" argument is the log file here
out.write(json.dumps({"started": sys.argv[1:]}) + "\\n"); out.flush()
time.sleep(30)
"""


class Choosing(unittest.TestCase):
    def setUp(self):
        linux._AVAILABLE = None
        self.addCleanup(setattr, linux, "_AVAILABLE", None)

    def test_no_desktop_means_no_window(self):
        with mock.patch.dict(os.environ, {"DISPLAY": "", "WAYLAND_DISPLAY": ""}):
            self.assertFalse(linux.available())

    def test_without_gtk_it_says_no(self):
        with mock.patch.dict(os.environ, {"DISPLAY": ":0"}), mock.patch.object(linux, "system_python", lambda: sys.executable), \
                mock.patch.object(linux, "PROBE", "raise SystemExit(1)"):
            self.assertFalse(linux.available())

    def test_with_gtk_it_says_yes(self):
        with mock.patch.dict(os.environ, {"DISPLAY": ":0"}), mock.patch.object(linux, "system_python", lambda: sys.executable), \
                mock.patch.object(linux, "PROBE", "pass"):
            self.assertTrue(linux.available())

    def test_window_script_is_shipped_and_old_python_friendly(self):
        src = (ROOT / "whet" / "linux_window.py").read_text(encoding="utf-8")
        compile(src, "linux_window.py", "exec")
        self.assertNotIn("from whet", src)            # it runs on its own, with the system's Python
        self.assertIn('"whet" / "linux_window.py"', (ROOT / "packaging" / "whetnotes.spec").read_text(encoding="utf-8"))

    def test_chrome_app_window_when_there_is_one(self):
        started = []
        with mock.patch.object(linux.shutil, "which", lambda n: "/usr/bin/chromium" if n == "chromium" else None), \
                mock.patch.object(linux.subprocess, "Popen", lambda args, **kw: started.append(args)):
            self.assertTrue(linux.app_window("http://127.0.0.1:1/"))
        self.assertEqual(started[0][:2], ["/usr/bin/chromium", "--app=http://127.0.0.1:1/"])
        with mock.patch.object(linux.shutil, "which", lambda n: None):
            self.assertFalse(linux.app_window("http://127.0.0.1:1/"))


class OpenAtLogin(unittest.TestCase):
    def test_on_and_off(self):
        entry = Path(tempfile.mkdtemp()) / "autostart" / "whetnotes.desktop"
        with mock.patch.object(linux, "AUTOSTART", entry), mock.patch.dict(os.environ, {"APPIMAGE": "/home/me/Apps/Whetnotes.AppImage"}):
            self.assertTrue(linux.set_open_at_login(True))
            text = entry.read_text()
            self.assertIn("Exec=/home/me/Apps/Whetnotes.AppImage --tray", text)
            self.assertIn("Type=Application", text)
            self.assertTrue(linux.set_open_at_login(False))
            self.assertFalse(entry.exists())


class Shell(unittest.TestCase):
    def test_start_bring_forward_and_close(self):
        tmp = Path(tempfile.mkdtemp())
        script, log = tmp / "fake_window.py", tmp / "log.txt"
        script.write_text(FAKE_WINDOW)
        with mock.patch.object(linux, "window_script", lambda: script), mock.patch.object(linux, "system_python", lambda: sys.executable), \
                mock.patch.object(linux, "icon_path", lambda: str(log)):
            shell = linux.LinuxShell("http://127.0.0.1:1/", hidden=True)
            self.addCleanup(shell.close)
            for _ in range(50):
                if log.exists() and log.read_text():
                    break
                time.sleep(0.1)
            started = json.loads(log.read_text().splitlines()[0])["started"]
            self.assertIn("--hidden", started)
            self.assertTrue(shell.alive())
            shell.show("today")                   # asks the running window to come forward
            self.assertEqual((shell.raise_count, shell.raise_view), (1, "today"))
            shell.close()
            shell.proc.wait(10)
            self.assertFalse(shell.alive())


class Server(AppTest):
    def test_ping_tells_the_window_who_is_running(self):
        r = self.app.get("/api/ping")
        self.assertEqual(r["app"], "whetnotes")
        self.assertEqual(r["pid"], self.app.proc.pid)
        self.assertEqual(r["raise"], 0)


if __name__ == "__main__":
    unittest.main()
