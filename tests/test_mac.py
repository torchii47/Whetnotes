"""The Mac's Whetnotes.app (for running from the code) and Open at login. These only write files, so they run on
any system; macOS-only parts (the icon) are skipped elsewhere."""
import os
import plistlib
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from tests import units  # noqa: F401  (sets up the folders first)
from whet import mac


class MacApp(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp(prefix="whetnotes-machome-"))
        patches = [mock.patch.object(mac, "IS_MAC", True), mock.patch.object(mac, "FROZEN", False),
                   mock.patch.object(Path, "home", classmethod(lambda cls: self.home)),
                   mock.patch.object(mac, "LOGIN_ITEM", self.home / "Library/LaunchAgents/app.whetnotes.login.plist")]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)

    def test_app_is_made_in_users_applications_and_found_again(self):
        with mock.patch.object(mac, "app_folders", lambda: (self.home / "locked", self.home / "Applications")), \
                mock.patch.object(mac.os, "access", lambda p, m: False):   # Applications for everyone isn't writable
            path = Path(mac.mac_make_app())
        self.assertEqual(path, self.home / "Applications" / "Whetnotes.app")
        info = plistlib.loads((path / "Contents/Info.plist").read_bytes())
        self.assertEqual(info["CFBundleName"], "Whetnotes")
        self.assertEqual(info["CFBundleExecutable"], "Whetnotes")
        exe = path / "Contents/MacOS/Whetnotes"
        self.assertTrue(os.access(exe, os.X_OK))
        bash = shutil.which("bash")
        if bash and not (os.name == "nt" and "system32" in bash.lower()):    # not Windows' Linux (WSL) stand-in
            self.assertEqual(subprocess.run([bash, "-n", str(exe)]).returncode, 0)
        self.assertIn(str(mac.APP_DIR), exe.read_text())
        with mock.patch.object(mac, "app_folders", lambda: (self.home / "nowhere", self.home / "Applications")):
            self.assertEqual(mac.mac_app_bundle(), path)

    def test_open_at_login_on_and_off(self):
        with mock.patch.object(mac, "mac_app_bundle", lambda: Path("/Applications/Whetnotes.app")):
            self.assertTrue(mac.mac_set_open_at_login(True))
        item = plistlib.loads(mac.LOGIN_ITEM.read_bytes())
        self.assertTrue(item["RunAtLoad"])
        self.assertEqual(item["ProgramArguments"][:3], ["/usr/bin/open", "-g", "-a"])
        self.assertIn("--tray", item["ProgramArguments"])
        self.assertTrue(mac.mac_set_open_at_login(False))
        self.assertFalse(mac.LOGIN_ITEM.exists())

    def test_packaged_app_needs_no_extra_app(self):
        with mock.patch.object(mac, "FROZEN", True):
            self.assertEqual(mac.mac_make_app(), "")


if __name__ == "__main__":
    unittest.main()
