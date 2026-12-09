"""Themes made in the app, and the fonts installed on this computer."""
import json
import re
import sys
from pathlib import Path
from . import config, fileio
from .config import BAD_CHARS, STATE_DIR


# ---------- themes made in the app ----------
# A theme is a JSON file. Kept on this computer (STATE_DIR/themes) unless the person chooses to sync it,
# then it goes in the themes folder beside settings.json, which OneDrive or Git carry to the other computers.
def theme_dirs():
    return {False: STATE_DIR / "themes", True: config.SETTINGS_FILE.parent / "themes"}


def theme_file(name, synced):
    if not isinstance(name, str):
        return None
    name = name.strip()
    if not name or len(name) > 60 or name != Path(name).name or name.startswith(".") or BAD_CHARS.search(name):
        return None
    return theme_dirs()[bool(synced)] / f"{name}.json"


def theme_list():
    out = []
    for synced, folder in theme_dirs().items():
        if not folder.is_dir():
            continue
        for f in sorted(folder.glob("*.json")):
            data = fileio.read_json(f)
            if data.get("format") == "whetnotes-theme":
                out.append({"name": f.stem, "synced": synced, "theme": data})
    return out


def theme_save(data):
    theme, synced = data.get("theme"), bool(data.get("synced"))
    name = (theme or {}).get("name") if isinstance(theme, dict) else None
    target = theme_file(name, synced)
    if target is None:
        return 400, {"error": "Give the theme a name without \\ / : * ? \" < > |"}
    text = json.dumps({**theme, "format": "whetnotes-theme", "name": name.strip()}, indent=1, ensure_ascii=False)
    if len(text) > 200_000:
        return 400, {"error": "That theme is too big."}
    target.parent.mkdir(parents=True, exist_ok=True)
    fileio.write_text(target, text)
    other = theme_file(name, not synced)                # a theme lives in one place only
    if other and other.exists():
        other.unlink()
    old = data.get("oldName")
    if isinstance(old, str) and old.strip() and old.strip() != name.strip():
        for flag in (False, True):
            f = theme_file(old, flag)
            if f and f.exists():
                f.unlink()
    return 200, {"name": target.stem, "synced": synced}


def theme_delete(name):
    gone = 0
    for flag in (False, True):
        f = theme_file(name, flag)
        if f and f.exists():
            f.unlink()
            gone += 1
    return (200, {"deleted": gone}) if gone else (404, {"error": "No theme by that name"})


FONT_STYLE_WORDS = {"regular", "bold", "italic", "oblique", "light", "semilight", "semibold", "demibold", "demi", "medium",
                    "black", "heavy", "thin", "extralight", "ultralight", "extrabold", "ultrabold", "condensed", "semicondensed",
                    "narrow", "book", "roman", "variable", "display", "it", "bd", "bi", "lt", "md", "sb", "bk", "hairline"}


_FONTS = None


def font_family(raw, from_file=False):
    """'Segoe UI Semibold Italic (TrueType)' -> 'Segoe UI'. Also used for file names like 'Avenir-HeavyOblique'."""
    raw = re.sub(r"\s*\([^)]*\)\s*$", "", raw).replace("_", " ").strip()
    if from_file and " " not in raw:
        raw = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", raw.split("-")[0])
    words = raw.split()
    while len(words) > 1 and (words[-1].lower() in FONT_STYLE_WORDS or re.fullmatch(r"\d+(pt)?", words[-1].lower())):
        words.pop()
    return " ".join(words).strip()


def installed_fonts():
    """Font families on this computer, for the theme designer. Read once, then kept."""
    global _FONTS
    if _FONTS is not None:
        return _FONTS
    names = set()
    if sys.platform == "win32":
        try:
            import winreg
            for hive in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
                try:
                    key = winreg.OpenKey(hive, r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts")
                except OSError:
                    continue
                with key:
                    i = 0
                    while True:
                        try:
                            value_name = winreg.EnumValue(key, i)[0]
                        except OSError:
                            break
                        i += 1
                        for part in value_name.split(" & "):
                            names.add(font_family(part))
        except ImportError:
            pass
    else:
        folders = [Path("/System/Library/Fonts"), Path("/Library/Fonts"), Path.home() / "Library/Fonts",
                   Path("/usr/share/fonts"), Path.home() / ".fonts", Path.home() / ".local/share/fonts"]
        for folder in folders:
            if folder.is_dir():
                for f in folder.rglob("*"):
                    if f.suffix.lower() in (".ttf", ".otf", ".ttc", ".dfont"):
                        names.add(font_family(f.stem, True))
    _FONTS = sorted({n for n in names if n and not n.startswith(".") and len(n) < 60}, key=str.lower)
    return _FONTS
