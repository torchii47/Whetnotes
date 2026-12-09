"""Import the whet package for in-process tests, with its folders pointed at a throwaway place first
(config reads WHETNOTES_HOME and WHETNOTES_STATE once, when it's first imported)."""
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if "whet.config" not in sys.modules:
    TMP = Path(tempfile.mkdtemp(prefix="whetnotes-units-"))
    for k in [k for k in os.environ if k.startswith(("WHETNOTES_", "CHECKLISTS_"))]:
        del os.environ[k]
    os.environ["WHETNOTES_HOME"] = str(TMP / "home")
    os.environ["WHETNOTES_STATE"] = str(TMP / "state")
    (TMP / "home").mkdir()
    if str(ROOT) not in sys.path:
        sys.path.insert(0, str(ROOT))
import whet.config as config  # noqa: E402
