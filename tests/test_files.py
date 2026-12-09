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



class RunOutput(unittest.TestCase):
    def test_windows_line_endings_become_plain_ones_even_split_across_reads(self):
        import io
        from whet import runner

        class Pipe(io.RawIOBase):
            def __init__(self, chunks):
                self.chunks = list(chunks)

            def read1(self, n=-1):
                return self.chunks.pop(0) if self.chunks else b""

        job = runner.Job("python", "x", 5)
        job.pump(Pipe([b"one\r", b"\ntwo\r\n", "café\r\n".encode()[:4], "café\r\n".encode()[4:], b"end\r"]), "out")
        self.assertEqual("".join(t for _, t in job.output), "one\ntwo\ncafé\nend\r")


if __name__ == "__main__":
    unittest.main()
