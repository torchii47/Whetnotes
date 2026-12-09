"""Where everything is: the data folders, per-computer state, port and fixed settings. Other modules read the
folders through config.<NAME>, because switching vaults or data folders changes them while the app runs."""
import json
import os
import re
import ssl
import sys
import threading
import urllib.request
from pathlib import Path


def env(name, default):
    """Settings from the environment: WHETNOTES_<name>, or the old CHECKLISTS_<name>."""
    return os.environ.get("WHETNOTES_" + name, os.environ.get("CHECKLISTS_" + name, default))


IS_MAC = sys.platform == "darwin"


IS_WIN = sys.platform == "win32"


FROZEN = bool(getattr(sys, "frozen", False))        # the packaged app (PyInstaller), not the script


APP_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))   # index.html, js/, css/, vendor/: the folder above this package


CA_FILES = ("/etc/ssl/cert.pem",                       # macOS, and some Linux
            "/etc/ssl/certs/ca-certificates.crt",      # Debian, Ubuntu, Arch
            "/etc/pki/tls/certs/ca-bundle.crt",        # Fedora, RHEL
            "/etc/ssl/ca-bundle.pem")                  # openSUSE


def ssl_context():
    """Certificates for HTTPS. The packaged app's OpenSSL looks for them where they were on the build machine,
    which usually isn't there on the user's computer (always so on a Mac): every check then failed as
    "couldn't reach GitHub". Use the system's own bundle, then certifi's, when the built-in place is missing."""
    ctx = ssl.create_default_context()
    paths = ssl.get_default_verify_paths()
    if any(p and os.path.exists(p) for p in (paths.cafile, paths.capath)) and not FROZEN:
        return ctx
    for ca in CA_FILES:
        if os.path.isfile(ca):
            try:
                ctx.load_verify_locations(cafile=ca)
                return ctx
            except (OSError, ssl.SSLError):
                pass
    try:
        import certifi
        ctx.load_verify_locations(cafile=certifi.where())
    except (ImportError, OSError, ssl.SSLError):
        pass
    return ctx


def https_open(req, timeout):
    """urllib.request.urlopen with the certificates above."""
    return urllib.request.urlopen(req, timeout=timeout, context=ssl_context())


def documents_dir():
    if IS_WIN:
        try:
            import ctypes
            buf = ctypes.create_unicode_buffer(260)
            if ctypes.windll.shell32.SHGetFolderPathW(None, 5, None, 0, buf) == 0 and buf.value:   # My Documents, even if moved
                return Path(buf.value)
        except Exception:
            pass
    docs = Path.home() / "Documents"
    return docs if docs.is_dir() else Path.home()


def default_home():
    """Where checklists, notes and settings.json live unless another folder is chosen in Preferences.
    The script keeps them beside itself.
    The packaged app can't (its folder is replaced on update, and on a Mac it is inside the .app),
    so it uses a 'Whetnotes data' folder beside the program if there is one (portable use),
    otherwise Documents/Whetnotes."""
    if "WHETNOTES_HOME" in os.environ:
        return Path(os.environ["WHETNOTES_HOME"])
    if not FROZEN:
        return APP_DIR
    exe_dir = Path(sys.executable).resolve().parent
    for parent in (exe_dir, *exe_dir.parents[:3]):    # on a Mac the program is deep inside Whetnotes.app
        if (parent / "Whetnotes data").is_dir():
            return parent / "Whetnotes data"
    return documents_dir() / "Whetnotes"


def default_state_dir():
    """Per-computer files (what reminders were sent, window size): never in OneDrive."""
    return state_base() / "Whetnotes"


def state_base():
    if IS_WIN:
        return Path(os.environ.get("LOCALAPPDATA", Path.home()))
    if IS_MAC:
        return Path.home() / "Library" / "Application Support"
    return Path(os.environ.get("XDG_STATE_HOME", Path.home() / ".local" / "state"))


def move_old_state():
    """The app was called Checklists: carry its per-computer files (window, reminders, WebView data) over once."""
    old, new = state_base() / "Checklists", default_state_dir()
    if new.exists() or not old.is_dir():
        return
    try:
        old.rename(new)
    except OSError:
        import shutil
        try:
            shutil.copytree(old, new, dirs_exist_ok=True, ignore_dangling_symlinks=True)
        except (OSError, shutil.Error):
            pass


if "WHETNOTES_STATE" not in os.environ and "CHECKLISTS_STATE" not in os.environ:
    move_old_state()


STATE_DIR = Path(env("STATE", default_state_dir()))


LOCAL_SETTINGS_FILE = STATE_DIR / "settings-local.json"


# Folders set in the environment (tests, special set-ups) are fixed: the data folder can't then be changed in the app.
FIXED_FOLDERS = any(os.environ.get(p + n) for p in ("WHETNOTES_", "CHECKLISTS_")
                    for n in ("DIR", "NOTES_DIR", "SETTINGS", "TEMPLATES_DIR", "CAL_DIR", "GIT_ROOT"))


def chosen_home():
    """The data folder chosen in Preferences on this computer: (folder or None, the chosen path even if it has gone)."""
    if FIXED_FOLDERS:
        return None, ""
    try:
        want = json.loads(LOCAL_SETTINGS_FILE.read_text(encoding="utf-8")).get("dataFolder")
    except (OSError, ValueError, AttributeError):
        return None, ""
    if not isinstance(want, str) or not want.strip():
        return None, ""
    return (Path(want) if Path(want).is_dir() else None), want


CHOSEN_HOME, CHOSEN_PATH = chosen_home()


CHOSEN_MISSING = CHOSEN_PATH if CHOSEN_PATH and CHOSEN_HOME is None else ""   # e.g. a USB stick that isn't plugged in


HERE = CHOSEN_HOME or default_home()


PORT = int(env("PORT", "8767"))


LIST_DIR = Path(env("DIR", HERE / "checklists"))


NOTES_DIR = Path(env("NOTES_DIR", HERE / "notes"))


TEMPLATE_DIR = Path(env("TEMPLATES_DIR", HERE / "templates"))


CAL_DIR = Path(env("CAL_DIR", HERE / "calendars"))


ARCHIVE_DIR = LIST_DIR / "_archive"


SETTINGS_FILE = Path(env("SETTINGS", HERE / "settings.json"))


FOLDERS = {"lists": LIST_DIR, "notes": NOTES_DIR, "templates": TEMPLATE_DIR, "calendars": CAL_DIR, "archive": ARCHIVE_DIR}


FALLBACK_NAMES = {"lists": "Checklist", "notes": "Note", "templates": "Template", "calendars": "Term dates", "archive": "Checklist"}


KEEP_BACKUPS = 20          # per checklist


MAX_BODY = 16 * 1024 * 1024  # room for a pasted screenshot


VENDOR_DIR = APP_DIR / "vendor"   # KaTeX and highlight.js, kept here so maths and code work offline


ATTACH_DIR = NOTES_DIR / "attachments"


NOTE_TPL_DIR = NOTES_DIR / "_templates"


CARDS_FILE = NOTES_DIR / "_flashcards.json"


NOTE_EXTS = (".md", ".canvas")


MAIN_NOTES_DIR = NOTES_DIR


BOOKMARKS_FILE = NOTES_DIR / "_bookmarks.json"


GIT_ROOT = Path(env("GIT_ROOT", LIST_DIR.parent if LIST_DIR.parent == NOTES_DIR.parent else NOTES_DIR))


NO_WINDOW = 0x08000000 if sys.platform == "win32" else 0   # git without a console window flashing up


STATIC_TYPES = {".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".woff2": "font/woff2"}


IMAGE_TYPES = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".bmp": "image/bmp"}


FILE_TYPES = {                    # other attachments: shown in the app (pdf, audio, video) or opened in their own program
    ".pdf": "application/pdf", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".wav": "audio/wav", ".mp4": "video/mp4", ".mov": "video/quicktime",
    ".webm": "audio/webm", ".ogg": "audio/ogg", ".oga": "audio/ogg",
    ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8",
    ".docx": "application/octet-stream", ".doc": "application/octet-stream", ".pptx": "application/octet-stream",
    ".ppt": "application/octet-stream", ".xlsx": "application/octet-stream", ".xls": "application/octet-stream",
    ".odt": "application/octet-stream", ".odp": "application/octet-stream", ".ods": "application/octet-stream",
    ".rtf": "application/octet-stream", ".pages": "application/octet-stream", ".key": "application/octet-stream",
    ".numbers": "application/octet-stream", ".zip": "application/octet-stream", ".py": "text/plain; charset=utf-8",
}


ATTACH_TYPES = {**IMAGE_TYPES, **FILE_TYPES}


MAX_UPLOAD = 400 * 1024 * 1024


# Settings that belong to one computer, kept in STATE_DIR rather than the shared settings.json.
LOCAL_KEYS = ("codeRun", "codeTimeout", "bibFiles", "window", "miniGeom", "startWithWindows", "captureKey", "lastMini", "closeToTray", "miniOnTop",
              "gitSync", "gitEvery", "gitPush", "notify", "notifySummary", "summaryTime", "notifyLead",
              "reminderPopup", "weeklyReview", "reviewDay", "reviewTime", "vaults", "vault", "localTheme", "dataFolder")


ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}


LOCK = threading.Lock()


CSP = ("default-src 'none'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; "
       "img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-src 'self'; media-src 'self'; object-src 'self'; "
       "base-uri 'none'; form-action 'none'")


BAD_CHARS = re.compile(r'[\\/:*?"<>|\x00-\x1f]')


DEFAULT_SETTINGS = {
    "theme": "paper", "textSize": "normal", "handwriting": False,
    "miniColour": "yellow", "miniOnTop": True, "miniSource": "today", "lastMini": False,
    "closeToTray": True, "startWithWindows": False,
    "notify": True, "notifySummary": True, "summaryTime": "08:00", "notifyLead": 15,
    "reminderPopup": True, "weeklyReview": True, "reviewDay": 5, "reviewTime": "15:00",
    "captureKey": "ctrl+alt+space",
    "gitSync": False, "gitEvery": 30, "gitPush": False, "updateCheck": True, "cardRetention": 0.9, "codeRun": False, "codeTimeout": 30, "bibFiles": [],
    "propTypes": {}, "uniqueFolder": "", "clipFolder": "Clippings", "localTheme": "",
}


DESK_COLOURS = {"paper": "#ddd5c6", "legal": "#c9cfd4", "graph": "#d0d6dc", "kraft": "#5e4a37", "night": "#17191d"}


SHELL = None   # the native window, when there is one
