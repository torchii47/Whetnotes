"""Updating the downloaded app, with a pretend release on this computer: the Linux folder (.tar.gz) and AppImage.
The new version must be in place, start again, and a bad download must change nothing. (Mac and Windows swap their
files the same way; Windows does it with a small PowerShell script after Whetnotes closes, which isn't run here.)"""
import hashlib
import os
import sys
import tarfile
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

from tests import units  # noqa: F401  (sets up the folders first)
from whet import updater

NEW_APP = '#!/bin/sh\necho "started $*" > "{log}"\n'


def asset(path, name):
    data = path.read_bytes()
    return {"name": name, "browser_download_url": path.as_uri(), "size": len(data),
            "digest": "sha256:" + hashlib.sha256(data).hexdigest()}


@unittest.skipIf(os.name == "nt", "uses /bin/sh")
class Linux(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="whetnotes-update-"))
        self.log = self.tmp / "started.txt"
        for p in (mock.patch.object(updater, "FROZEN", True), mock.patch.object(updater, "VERSION", "1.2.0"),
                  mock.patch.object(updater, "IS_MAC", False), mock.patch.object(updater, "IS_WIN", False),
                  mock.patch.object(updater, "update_quit", lambda: None)):
            p.start()
            self.addCleanup(p.stop)
        updater.UPDATE_STATE.update(busy=True, error=False, latest="1.2.1", available=True)

    def wait_started(self):
        for _ in range(100):                          # the new version starts once the old one (a pid that has gone) ends
            if self.log.exists():
                return self.log.read_text()
            time.sleep(0.1)
        return ""

    def test_folder_install(self):
        app = self.tmp / "apps" / "Whetnotes"
        (app / "_internal").mkdir(parents=True)
        (app / "Whetnotes").write_text("old")
        (app / "_internal" / "lib").write_text("old")
        (app / "Whetnotes data").mkdir()
        (app / "Whetnotes data" / "note.md").write_text("mine")
        build = self.tmp / "build" / "Whetnotes"
        (build / "_internal").mkdir(parents=True)
        (build / "Whetnotes").write_text(NEW_APP.format(log=self.log))
        (build / "Whetnotes").chmod(0o755)
        (build / "_internal" / "lib").write_text("new")
        tgz = self.tmp / "Whetnotes-v1.2.1-linux.tar.gz"
        with tarfile.open(tgz, "w:gz") as t:
            t.add(build, arcname="Whetnotes")
        updater.UPDATE_STATE["asset"] = asset(tgz, tgz.name)
        with mock.patch.object(updater.sys, "executable", str(app / "Whetnotes")), mock.patch.dict(os.environ, {"APPIMAGE": ""}), \
                mock.patch.object(updater.os, "getpid", lambda: 999999):      # "Whetnotes" has already closed
            updater.update_install()
        self.assertFalse(updater.UPDATE_STATE["error"], updater.UPDATE_STATE["message"])
        self.assertEqual((app / "_internal" / "lib").read_text(), "new")
        self.assertEqual((app / "Whetnotes data" / "note.md").read_text(), "mine")      # data beside the app is kept
        self.assertIn("started", self.wait_started())

    def test_appimage(self):
        image = self.tmp / "Apps" / "Whetnotes.AppImage"
        image.parent.mkdir()
        image.write_text("old")
        image.chmod(0o755)
        new = self.tmp / "Whetnotes-v1.2.1-linux.AppImage"
        new.write_text(NEW_APP.format(log=self.log))
        with mock.patch.dict(os.environ, {"APPIMAGE": str(image)}), mock.patch.object(updater.os, "getpid", lambda: 999999):
            self.assertEqual(updater.update_asset(), "-linux.AppImage")
            self.assertEqual(updater.update_target(), (image, ""))
            updater.UPDATE_STATE["asset"] = dict(asset(new, new.name), digest="sha256:" + "0" * 64)
            updater.update_install()                                    # a download that doesn't match: refused
            self.assertTrue(updater.UPDATE_STATE["error"])
            self.assertEqual(image.read_text(), "old")
            updater.UPDATE_STATE.update(busy=True, error=False, asset=asset(new, new.name))
            updater.update_install()
        self.assertFalse(updater.UPDATE_STATE["error"], updater.UPDATE_STATE["message"])
        self.assertEqual(image.read_text(), NEW_APP.format(log=self.log))
        self.assertTrue(os.access(image, os.X_OK))
        self.assertIn("started", self.wait_started())

    def test_deb_install_offers_the_download(self):
        with mock.patch.object(updater.sys, "executable", "/opt/whetnotes/Whetnotes"), mock.patch.dict(os.environ, {"APPIMAGE": ""}):
            target, reason = updater.update_target()
        self.assertIsNone(target)
        self.assertIn(".deb", reason)


if __name__ == "__main__":
    unittest.main()
