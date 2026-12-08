# PyInstaller recipe for the packaged Whetnotes. Build from the repository's top folder:
#     python packaging/make_icon.py
#     pyinstaller --noconfirm packaging/whetnotes.spec
# Windows gives dist/Whetnotes/Whetnotes.exe, a Mac dist/Whetnotes.app, Linux dist/Whetnotes/Whetnotes.
import os
import sys
from pathlib import Path

ROOT = Path(SPECPATH).parent
ICON = ROOT / "packaging" / "build" / "icon.png"
VERSION = os.environ.get("WHETNOTES_VERSION", "0.0.0").lstrip("v")

a = Analysis(
    [str(ROOT / "whetnotes.py")],
    pathex=[str(ROOT)],
    datas=[(str(ROOT / "index.html"), "."), (str(ROOT / "Guide.html"), "."), (str(ROOT / "vendor"), "vendor")],
    excludes=["tkinter", "test"],
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, [],
    exclude_binaries=True,
    name="Whetnotes",
    console=False,
    icon=str(ICON) if ICON.exists() else None,
    upx=False,
)
coll = COLLECT(exe, a.binaries, a.datas, name="Whetnotes", upx=False)

if sys.platform == "darwin":
    app = BUNDLE(
        coll,
        name="Whetnotes.app",
        icon=str(ICON) if ICON.exists() else None,
        bundle_identifier="app.whetnotes",
        version=VERSION,
        info_plist={
            "CFBundleName": "Whetnotes",
            "CFBundleDisplayName": "Whetnotes",
            "CFBundleShortVersionString": VERSION,
            "NSHighResolutionCapable": True,
            "NSMicrophoneUsageDescription": "Whetnotes records audio into a note when you ask it to.",
            "LSMinimumSystemVersion": "11.0",
        },
    )
