"""Draw the whetstone icon (the same one the tray uses) as packaging/build/icon.png, for PyInstaller."""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
scratch = tempfile.mkdtemp()
os.environ.setdefault("WHETNOTES_HOME", scratch)      # importing the app must not touch anyone's real data
os.environ.setdefault("WHETNOTES_STATE", scratch)
sys.path.insert(0, str(ROOT))
import whetnotes  # noqa: E402

out = ROOT / "packaging" / "build"
out.mkdir(parents=True, exist_ok=True)
whetnotes.whetstone_image(512).save(out / "icon.png")
print("icon:", out / "icon.png")
