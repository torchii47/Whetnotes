"""The page: every script must parse, and the page must load in a browser without a single script error."""
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from tests.support import ROOT, AppTest

NODE = shutil.which("node")
JS_DIR = Path(__file__).resolve().parent / "js"


def page_scripts():
    """(name, source) of every script the page uses: inline ones and the .js files it links."""
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    out = [(f"inline script {i + 1}", s) for i, s in enumerate(re.findall(r"<script(?![^>]*\ssrc=)[^>]*>(.*?)</script>", html, re.S))]
    for src in re.findall(r'<script[^>]+src="/([^"]+)"', html):
        out.append((src, (ROOT / src).read_text(encoding="utf-8")))
    return out


@unittest.skipUnless(NODE, "Node.js isn't installed")
class Scripts(unittest.TestCase):
    def test_every_script_parses(self):
        for name, src in page_scripts():
            with tempfile.NamedTemporaryFile("w", suffix=".js", delete=False, encoding="utf-8") as f:
                f.write(src)
            r = subprocess.run([NODE, "--check", f.name], capture_output=True, text=True)
            Path(f.name).unlink()
            self.assertEqual(r.returncode, 0, f"{name}: {r.stderr[:800]}")


def have_jsdom():
    if not NODE:
        return False
    return subprocess.run([NODE, "-e", "require.resolve('jsdom')"], cwd=str(JS_DIR), capture_output=True).returncode == 0


@unittest.skipUnless(have_jsdom(), "jsdom isn't installed (npm install --prefix tests/js)")
class PageLoads(AppTest):
    def test_page_loads_without_script_errors(self):
        r = subprocess.run([NODE, str(JS_DIR / "smoke.js"), self.app.url("/")], capture_output=True, text=True, timeout=120)
        self.assertEqual(r.returncode, 0, r.stdout[-3000:] + r.stderr[-2000:])
        self.assertIn('"ACTIONS"', r.stdout)


if __name__ == "__main__":
    unittest.main()
