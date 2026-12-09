"""File helpers, called directly."""
import tempfile
import unittest
from pathlib import Path

from tests import units  # noqa: F401  (sets up the folders first)
from whet import fileio


class Saving(unittest.TestCase):
    def test_every_save_moves_the_modified_time_on(self):
        # The page spots edits made elsewhere by modified time, so quick saves must never share one.
        p = Path(tempfile.mkdtemp(prefix="whetnotes-files-")) / "note.md"
        p.write_text("start", encoding="utf-8")
        seen = [fileio.mtime(p)]
        for i in range(200):
            fileio.write_text(p, f"version {i}")
            seen.append(fileio.mtime(p))
        self.assertEqual(len(set(seen)), len(seen))
        self.assertEqual(p.read_text(encoding="utf-8"), "version 199")
        self.assertFalse(p.with_name("note.md.tmp").exists())

    def test_safe_names_stay_inside(self):
        root = Path(tempfile.mkdtemp(prefix="whetnotes-files-"))
        self.assertIsNone(fileio.inside(root, "../x"))
        self.assertIsNone(fileio.safe_name("../x.md", root))
        self.assertEqual(fileio.safe_name("ok.md", root), root / "ok.md")


if __name__ == "__main__":
    unittest.main()
