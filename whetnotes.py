"""Whetnotes: a small local server plus a window to show it in.

Serves index.html on http://127.0.0.1:8767. Every checklist is a Markdown file in
the "checklists" folder next to this script, and every note is a Markdown file in the
"notes" folder, so they can be edited in any text editor too. Deleted files go to
_bin, and one copy of each file is kept per day in _backups, inside each folder.
Only this computer can reach the server.

A background thread sends reminders: a morning summary of what is due, a reminder
before items with a time (@2026-12-29 14:00) and a weekly review. In the native window
they appear as Windows notifications from the tray icon, or as a small pop-up note
with snooze buttons; otherwise the page shows them. Ctrl+Alt+Space (changeable)
opens a quick-add box from anywhere in Windows.

Other folders next to this script: templates (lists to start new ones from),
calendars (term dates as Markdown, or .ics files, shown on the calendar) and
checklists/_archive (finished lists). /calendar.ics is a read-only feed of due items.

If pywebview and pystray are installed (pip install --user pywebview pystray) it opens
in its own frameless window with a tray icon. Without them it falls back to an Edge
app window. Preferences are kept in settings.json next to this script.
"""
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

def env(name, default):
    """Settings from the environment: WHETNOTES_<name>, or the old CHECKLISTS_<name>."""
    return os.environ.get("WHETNOTES_" + name, os.environ.get("CHECKLISTS_" + name, default))


IS_MAC = sys.platform == "darwin"
IS_WIN = sys.platform == "win32"
FROZEN = bool(getattr(sys, "frozen", False))        # the packaged app (PyInstaller), not the script
APP_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))   # index.html and vendor/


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
LOCAL_KEYS = ("window", "miniGeom", "startWithWindows", "captureKey", "lastMini", "closeToTray", "miniOnTop",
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
    "gitSync": False, "gitEvery": 30, "gitPush": False, "updateCheck": True,
    "propTypes": {}, "uniqueFolder": "", "clipFolder": "Clippings", "localTheme": "",
}
DESK_COLOURS = {"paper": "#ddd5c6", "legal": "#c9cfd4", "graph": "#d0d6dc", "kraft": "#5e4a37", "night": "#17191d"}
SHELL = None   # the native window, when there is one


# ---------------------------------------------------------------- files

def safe_name(name, folder=None):
    """Return the path of a file in the folder, or None if the name is not a plain .md file name."""
    if not isinstance(name, str) or not name.lower().endswith(".md"):
        return None
    if name != Path(name).name or name.startswith(".") or BAD_CHARS.search(name):
        return None
    return (folder or LIST_DIR) / name


def name_for(title, current=None, folder=None, fallback="Checklist", ext=".md"):
    """A free file name made from a title. 'current' is the file being renamed, if any."""
    folder = folder or LIST_DIR
    stem = BAD_CHARS.sub("", title).strip().strip(".")[:80].strip() or fallback
    candidate, n = f"{stem}{ext}", 2
    while (folder / candidate).exists() and candidate.lower() != (current or "").lower():
        candidate, n = f"{stem} ({n}){ext}", n + 1
    return candidate


def inside(root, rel):
    """The file at rel under root, or None if rel tries to leave root."""
    try:
        target = (root / rel).resolve()
        target.relative_to(root.resolve())
    except (ValueError, OSError):
        return None
    return target


def attachment_path(name):
    """A file in notes/attachments, by plain file name only."""
    if not name or name != Path(name).name or name.startswith(".") or BAD_CHARS.search(name):
        return None
    if Path(name).suffix.lower() not in ATTACH_TYPES:
        return None
    return ATTACH_DIR / name


def free_attachment_name(name):
    ext = Path(str(name)).suffix.lower()
    stem = BAD_CHARS.sub("", Path(str(name)).stem).replace("[", "").replace("]", "").replace("#", "").replace("|", "").strip(" .")[:60] or "Attachment"
    candidate, n = f"{stem}{ext}", 2
    while (ATTACH_DIR / candidate).exists():
        candidate, n = f"{stem} ({n}){ext}", n + 1
    return candidate


def open_path(path, reveal=False):
    """Open a file or folder in its own program, or show it in Explorer / Finder."""
    path = str(path)
    try:
        if IS_WIN:
            if reveal:
                subprocess.Popen(["explorer", "/select,", path])
            else:
                os.startfile(path)
        elif IS_MAC:
            subprocess.Popen(["open", "-R", path] if reveal else ["open", path])
        else:
            subprocess.Popen(["xdg-open", str(Path(path).parent) if reveal else path])
        return True
    except OSError:
        return False


def downloads_dir():
    d = Path.home() / "Downloads"
    d.mkdir(parents=True, exist_ok=True)
    return d


def free_download_name(name):
    name = BAD_CHARS.sub("", str(name or "")).strip(" .")[:120] or "Download"
    stem, ext = Path(name).stem, Path(name).suffix
    target, n = downloads_dir() / name, 2
    while target.exists():
        target, n = downloads_dir() / f"{stem} ({n}){ext}", n + 1
    return target


def list_path(rel, is_file=True):
    """A checklist (or folder of checklists) inside LIST_DIR from a path like 'Work/Plan.md', or None."""
    if not isinstance(rel, str) or not rel.strip():
        return None
    parts = rel.replace("\\", "/").split("/")
    for seg in parts:
        if not seg or seg != seg.strip() or seg.endswith(".") or seg.startswith((".", "_")) or BAD_CHARS.search(seg):
            return None
    if parts[-1].lower().endswith(".md") != is_file:
        return None
    target = LIST_DIR.joinpath(*parts)
    try:
        target.resolve().relative_to(LIST_DIR.resolve())
    except (ValueError, OSError):
        return None
    return target


def list_rel(path):
    return path.relative_to(LIST_DIR).as_posix()


def list_folders():
    LIST_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for dirpath, dirnames, _ in os.walk(LIST_DIR):
        dirnames[:] = sorted((d for d in dirnames if not d.startswith((".", "_"))), key=str.lower)
        if Path(dirpath) != LIST_DIR:
            out.append(list_rel(Path(dirpath)))
    return out


# ---------------------------------------------------------------- vaults (more than one notes folder)

def vault_list():
    """The main notes folder first, then any others added on this computer."""
    out = [{"name": "Notes", "path": str(MAIN_NOTES_DIR), "main": True}]
    seen = {"notes"}
    for v in read_settings().get("vaults") or []:
        if isinstance(v, dict) and isinstance(v.get("name"), str) and isinstance(v.get("path"), str) and v["name"].lower() not in seen:
            seen.add(v["name"].lower())
            out.append({"name": v["name"], "path": v["path"], "main": False})
    return out


def current_vault():
    for v in vault_list():
        if Path(v["path"]).resolve() == NOTES_DIR.resolve():
            return v["name"]
    return "Notes"


def use_vault(path):
    """Point every notes path at another folder. Lists, templates and calendars stay where they are."""
    global NOTES_DIR, ATTACH_DIR, NOTE_TPL_DIR, CARDS_FILE, BOOKMARKS_FILE
    NOTES_DIR = Path(path)
    ATTACH_DIR = NOTES_DIR / "attachments"
    NOTE_TPL_DIR = NOTES_DIR / "_templates"
    CARDS_FILE = NOTES_DIR / "_flashcards.json"
    BOOKMARKS_FILE = NOTES_DIR / "_bookmarks.json"
    FOLDERS["notes"] = NOTES_DIR


def use_home(path):
    """Point every data path at another folder, while the app is running."""
    global HERE, LIST_DIR, TEMPLATE_DIR, CAL_DIR, ARCHIVE_DIR, SETTINGS_FILE, MAIN_NOTES_DIR, GIT_ROOT
    HERE = Path(path)
    LIST_DIR, TEMPLATE_DIR, CAL_DIR = HERE / "checklists", HERE / "templates", HERE / "calendars"
    ARCHIVE_DIR, SETTINGS_FILE = LIST_DIR / "_archive", HERE / "settings.json"
    MAIN_NOTES_DIR, GIT_ROOT = HERE / "notes", HERE
    FOLDERS.update(lists=LIST_DIR, templates=TEMPLATE_DIR, calendars=CAL_DIR, archive=ARCHIVE_DIR)
    use_vault(MAIN_NOTES_DIR)
    GIT_STATE.update(last=None, message="", ok=None)


def cloud_service(path):
    """The name of the cloud service that syncs this folder (OneDrive, iCloud Drive, Dropbox, Google Drive), or ""."""
    try:
        p = Path(path).expanduser().resolve()
    except OSError:
        return ""
    home = Path.home()
    places = []
    for key in ("OneDriveCommercial", "OneDriveConsumer", "OneDrive"):
        if os.environ.get(key):
            places.append(("OneDrive", Path(os.environ[key])))
    places += [("iCloud Drive", home / "Library" / "Mobile Documents"), ("iCloud Drive", home / "iCloudDrive"),
               ("Dropbox", home / "Dropbox"), ("Google Drive", home / "Google Drive")]
    storage = home / "Library" / "CloudStorage"             # where a Mac keeps OneDrive, Dropbox and Google Drive
    if storage.is_dir():
        for d in storage.iterdir():
            n = d.name.lower()
            places.append(("OneDrive" if n.startswith("onedrive") else "Dropbox" if n.startswith("dropbox")
                           else "Google Drive" if n.startswith("googledrive") else d.name, d))
    if IS_MAC and (home / "Library" / "Mobile Documents" / "com~apple~CloudDocs" / "Documents").is_dir():
        places += [("iCloud Drive", home / "Documents"), ("iCloud Drive", home / "Desktop")]   # Desktop & Documents in iCloud
    for name, root in places:
        try:
            if p == root.resolve() or root.resolve() in p.parents:
                return name
        except OSError:
            continue
    return ""


def folder_summary(path):
    """What is in a folder someone might keep their notes in."""
    p = Path(path)
    lists = len([x for x in (p / "checklists").rglob("*.md") if not any(part.startswith("_") for part in x.relative_to(p / "checklists").parts)]) if (p / "checklists").is_dir() else 0
    notes = len([x for x in (p / "notes").rglob("*.md") if not any(part.startswith("_") or part == "attachments" for part in x.relative_to(p / "notes").parts)]) if (p / "notes").is_dir() else 0
    other = [x.name for x in p.iterdir()] if p.is_dir() else []
    return {"path": str(p), "exists": p.is_dir(), "lists": lists, "notes": notes,
            "hasData": bool(lists or notes or (p / "settings.json").exists()),
            "empty": p.is_dir() and not other, "git": (p / ".git").exists(), "cloud": cloud_service(p),
            "sourceCode": (p / ".gitignore").exists() and "whetnotes-source-code" in (p / ".gitignore").read_text(encoding="utf-8", errors="replace")}


def data_folder_info():
    return {**folder_summary(HERE), "default": str(default_home()), "chosen": bool(CHOSEN_PATH) and not CHOSEN_MISSING,
            "missing": CHOSEN_MISSING, "fixed": FIXED_FOLDERS}


DATA_ITEMS = ("checklists", "notes", "templates", "calendars", "themes", "vaults", "settings.json", ".git", ".gitignore")


def data_folder_action(data):
    """Check a folder, or start using it (copying the current notes there if asked). Returns (status, body)."""
    global CHOSEN_PATH, CHOSEN_MISSING
    if FIXED_FOLDERS:
        return 409, {"error": "The folders are fixed by how Whetnotes was started, so they can't be changed here."}
    action = data.get("action")
    if action == "default":
        target = default_home()
    else:
        raw = str(data.get("path") or "").strip().strip('"')
        if not raw:
            return 400, {"error": "Choose a folder first."}
        target = Path(raw).expanduser()
        if not target.is_absolute():
            return 400, {"error": "Give the folder's full path, for example C:\\Users\\me\\OneDrive\\Whetnotes."}
    try:
        target = target.resolve()
        here = HERE.resolve()
    except OSError:
        return 400, {"error": "That folder can't be reached."}
    if not target.exists() and not target.parent.is_dir():
        return 400, {"error": "That folder doesn't exist, and neither does the folder it would go in."}
    if target != here and here in target.parents:
        return 400, {"error": "Choose a folder outside the one your notes are in now."}
    info = folder_summary(target)
    if info["sourceCode"]:
        return 400, {"error": "That folder is a copy of the Whetnotes source code. Keep your notes in a folder of their own."}
    if action == "check":
        return 200, {**info, "same": target == here}
    if action not in ("use", "default"):
        return 400, {"error": "Unknown action"}
    if target == here:
        return 200, {**data_folder_info(), "copied": 0}
    copied = 0
    with LOCK:
        try:
            target.mkdir(parents=True, exist_ok=True)
            if data.get("copy") and not info["hasData"]:
                for name in DATA_ITEMS:
                    src = here / name
                    if (target / name).exists():
                        continue
                    if src.is_dir():
                        shutil.copytree(src, target / name)
                        copied += 1
                    elif src.is_file():
                        shutil.copy2(src, target / name)
                        copied += 1
            local = read_json(LOCAL_SETTINGS_FILE)
            if action == "default":
                local.pop("dataFolder", None)
            else:
                local["dataFolder"] = str(target)
            local["vault"] = "Notes"
            STATE_DIR.mkdir(parents=True, exist_ok=True)
            write_text(LOCAL_SETTINGS_FILE, json.dumps(local, indent=1, ensure_ascii=False))
        except (OSError, shutil.Error) as err:
            return 500, {"error": f"Could not use that folder: {err}"}
        CHOSEN_PATH, CHOSEN_MISSING = ("" if action == "default" else str(target)), ""
        use_home(target)
    return 200, {**data_folder_info(), "copied": copied}


def start_vault():
    want = read_settings().get("vault")
    for v in vault_list():
        if v["name"] == want and not v["main"] and Path(v["path"]).is_dir():
            use_vault(v["path"])
            return


def vault_action(data):
    """Switch to, make, add or forget a vault. Returns (status, body)."""
    action, name = data.get("action"), str(data.get("name") or "").strip()
    settings = read_settings()
    extra = [v for v in vault_list() if not v["main"]]
    if action == "switch":
        v = next((v for v in vault_list() if v["name"] == name), None)
        if not v or not Path(v["path"]).is_dir():
            return 404, {"error": "That vault's folder can't be found."}
        use_vault(v["path"])
        settings["vault"] = v["name"]
        write_settings(settings)
        return 200, {"vault": v["name"]}
    if action in ("create", "add"):
        if not name or BAD_CHARS.search(name) or name.startswith(".") or name.lower() == "notes" or any(v["name"].lower() == name.lower() for v in extra):
            return 400, {"error": "Choose a different name (not Notes, no \\ / : * ? \" < > |)."}
        if action == "create":
            folder = MAIN_NOTES_DIR.parent / "vaults" / name
            if folder.exists():
                return 409, {"error": "A folder with that name is already there."}
            folder.mkdir(parents=True)
        else:
            folder = Path(str(data.get("path") or "")).expanduser()
            if not str(data.get("path") or "").strip() or not folder.is_dir():
                return 400, {"error": "That folder doesn't exist."}
        extra.append({"name": name, "path": str(folder.resolve())})
        settings["vaults"] = [{"name": v["name"], "path": v["path"]} for v in extra]
        write_settings(settings)
        return 200, {"vaults": vault_list()}
    if action == "remove":
        if name == current_vault():
            use_vault(MAIN_NOTES_DIR)
            settings["vault"] = "Notes"
        settings["vaults"] = [{"name": v["name"], "path": v["path"]} for v in extra if v["name"] != name]
        write_settings(settings)
        return 200, {"vaults": vault_list(), "vault": current_vault()}
    return 400, {"error": "Unknown action"}


# ---------------------------------------------------------------- web clipper

class Clipper:
    """Turns a web page into Markdown: headings, paragraphs, lists, links, pictures (left on the web), quotes, code and tables."""
    SKIP = {"script", "style", "noscript", "nav", "footer", "header", "aside", "form", "svg", "iframe", "button", "select", "template", "dialog"}
    BLOCK = {"p", "div", "section", "article", "main", "figure", "figcaption", "ul", "ol", "li", "blockquote", "pre", "table", "tr",
             "h1", "h2", "h3", "h4", "h5", "h6", "hr", "br", "dl", "dt", "dd"}

    def __init__(self, base):
        from html.parser import HTMLParser
        self.base = base
        self.title = ""
        self.out = []          # finished lines
        self.cur = ""          # text of the block being built
        self.skip = 0
        self.lists = []        # "ul" / "ol" counters
        self.quote = 0
        self.pre = False
        self.href = []
        self.in_title = False
        self.table = None
        self.cell = None
        outer = self

        class P(HTMLParser):
            def handle_starttag(self, tag, attrs):
                outer.start(tag, dict(attrs))

            def handle_endtag(self, tag):
                outer.end(tag)

            def handle_startendtag(self, tag, attrs):
                outer.start(tag, dict(attrs))
                if tag not in ("br", "hr", "img"):
                    outer.end(tag)

            def handle_data(self, data):
                outer.data(data)
        self.parser = P(convert_charrefs=True)

    def flush(self):
        text = self.cur.strip() if not self.pre else self.cur.rstrip("\n")
        self.cur = ""
        if not text:
            return
        if self.pre:
            self.out += ["```", text, "```", ""]
            return
        prefix = "> " * self.quote
        if self.quote:
            self.out += [prefix + line for line in text.split("\n")]
        elif self.lists:                 # text inside a list item: no gap
            self.out.append(text if re.match(r"\s*(?:[-*]|\d+\.) ", text) else "  " * len(self.lists) + text)
        else:
            self.out += [text, ""]

    def start(self, tag, a):
        if tag == "title":
            self.in_title = True
        if self.skip or tag in self.SKIP:
            if tag in self.SKIP:
                self.skip += 1
            return
        if self.table is not None:
            if tag == "tr":
                self.table.append([])
            elif tag in ("td", "th"):
                self.cell = ""
            elif tag == "a":
                self.href.append(urllib.parse.urljoin(self.base, a.get("href") or ""))
                self.cell = (self.cell or "") + "["
            return
        if tag == "table":
            self.flush()
            self.table = []
            return
        if tag in self.BLOCK and tag not in ("br",):
            if tag != "li":
                self.flush()
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self.cur = "#" * int(tag[1]) + " "
        elif tag in ("ul", "ol"):
            if self.cur.strip():
                self.out.append(self.cur.rstrip())
            self.cur = ""
            self.lists.append(0 if tag == "ol" else None)
        elif tag == "li":
            if self.cur.strip():
                self.out.append(self.cur.rstrip())
            self.cur = ""
            depth = max(0, len(self.lists) - 1)
            kind = self.lists[-1] if self.lists else None
            if kind is None:
                self.cur = "  " * depth + "- "
            else:
                self.lists[-1] += 1
                self.cur = "  " * depth + f"{self.lists[-1]}. "
        elif tag == "blockquote":
            self.quote += 1
        elif tag == "pre":
            self.pre = True
        elif tag == "br":
            self.cur += "\n" if self.pre else "  \n"
        elif tag == "hr":
            self.out += ["---", ""]
        elif tag in ("strong", "b"):
            self.cur += "**"
        elif tag in ("em", "i"):
            self.cur += "*"
        elif tag == "code" and not self.pre:
            self.cur += "`"
        elif tag == "a":
            self.href.append(urllib.parse.urljoin(self.base, a.get("href") or ""))
            self.cur += "["
        elif tag == "img":
            src = a.get("src") or a.get("data-src") or ""
            if src and not src.startswith("data:"):
                alt = (a.get("alt") or "").replace("]", "").strip()
                self.cur += f"![{alt}]({urllib.parse.urljoin(self.base, src)})"

    def end(self, tag):
        if tag == "title":
            self.in_title = False
        if tag in self.SKIP:
            self.skip = max(0, self.skip - 1)
            return
        if self.skip:
            return
        if self.table is not None:
            if tag in ("td", "th") and self.cell is not None:
                if self.table:
                    self.table[-1].append(" ".join(self.cell.split()).replace("|", "\\|"))
                self.cell = None
            elif tag == "a" and self.href:
                link = self.href.pop()
                if self.cell is not None:
                    self.cell += f"]({link})" if link.startswith("http") else "]"
            elif tag == "table":
                rows = [r for r in self.table if r]
                self.table = None
                if rows:
                    width = max(len(r) for r in rows)
                    rows = [r + [""] * (width - len(r)) for r in rows]
                    self.out += ["| " + " | ".join(rows[0]) + " |", "|" + " --- |" * width] + ["| " + " | ".join(r) + " |" for r in rows[1:]] + [""]
            return
        if tag in ("strong", "b"):
            self.cur += "**"
        elif tag in ("em", "i"):
            self.cur += "*"
        elif tag == "code" and not self.pre:
            self.cur += "`"
        elif tag == "a" and self.href:
            link = self.href.pop()
            self.cur += f"]({link})" if link.startswith(("http://", "https://")) else "]"
        elif tag in ("ul", "ol"):
            self.flush()
            if self.lists:
                self.lists.pop()
            if not self.lists:
                self.out.append("")
        elif tag == "li":
            text = self.cur.rstrip()
            self.cur = ""
            if text.strip(" -0123456789."):
                self.out.append(text)
        elif tag == "pre":
            self.flush()
            self.pre = False
        elif tag == "blockquote":
            self.flush()
            self.quote = max(0, self.quote - 1)
            self.out.append("")
        elif tag in self.BLOCK:
            self.flush()

    def data(self, text):
        if self.in_title:
            self.title += text
        if self.skip:
            return
        if self.table is not None:
            if self.cell is not None:
                self.cell += text
            return
        self.cur += text if self.pre else re.sub(r"\s+", " ", text)

    def run(self, html):
        self.parser.feed(html)
        self.parser.close()
        self.flush()
        out, blank = [], False
        for line in self.out:
            line = line.rstrip()
            if not line.strip("> "):
                if not blank and out:
                    out.append(line.strip())
                blank = True
                continue
            out.append(line)
            blank = False
        return "\n".join(out).strip() + "\n"


def main_part(html):
    """The page's <article> or <main> if it has one, else its <body>."""
    for tag in ("article", "main"):
        m = re.search(rf"<{tag}\b[^>]*>(.*)</{tag}>", html, re.S | re.I)
        if m and len(re.sub(r"<[^>]+>", "", m.group(1)).strip()) > 400:
            return m.group(1)
    m = re.search(r"<body\b[^>]*>(.*)</body>", html, re.S | re.I)
    return m.group(1) if m else html


def clip_page(url):
    if not re.match(r"^https?://", url or "", re.I):
        return 400, {"error": "Give a web address starting with http:// or https://"}
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0) Whetnotes-clipper", "Accept": "text/html,*/*;q=0.5"})
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            ctype = resp.headers.get("Content-Type", "")
            raw = resp.read(6 * 1024 * 1024)
            final = resp.geturl()
    except Exception as err:            # noqa: BLE001 - any network failure is reported the same way
        return 502, {"error": f"Could not fetch the page: {err}"}
    if "html" not in ctype and not raw.lstrip()[:200].lower().startswith((b"<!doctype", b"<html")):
        return 415, {"error": "That address isn't a web page (it might be a file to download)."}
    charset = (re.search(r"charset=([\w-]+)", ctype) or re.search(rb'<meta[^>]+charset=["\']?([\w-]+)', raw[:4000], re.I))
    enc = charset.group(1) if charset else "utf-8"
    enc = enc.decode() if isinstance(enc, bytes) else enc
    try:
        html = raw.decode(enc, errors="replace")
    except LookupError:
        html = raw.decode("utf-8", errors="replace")
    head = Clipper(final)
    m = re.search(r"<title[^>]*>(.*?)</title>", html, re.S | re.I)
    import html as htmllib
    title = " ".join(htmllib.unescape(m.group(1)).split()) if m else ""
    og = re.search(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)', html, re.I)
    if og:
        title = htmllib.unescape(og.group(1)).strip() or title
    body = head.run(main_part(html))
    return 200, {"title": title or urllib.parse.urlparse(final).netloc, "markdown": body, "url": final,
                 "site": urllib.parse.urlparse(final).netloc}


def note_path(rel, is_file=True):
    """A note (or folder of notes) inside NOTES_DIR from a relative path like 'MSc/Week 1.md', or None.
    Folders starting with _ or . (backups, bin, Obsidian's settings) and the attachments folder are off limits."""
    if not isinstance(rel, str) or not rel.strip():
        return None
    parts = rel.replace("\\", "/").split("/")
    for seg in parts:
        if not seg or seg != seg.strip() or seg.endswith(".") or seg.startswith((".", "_")) or BAD_CHARS.search(seg):
            return None
    if parts[0].lower() == "attachments" or parts[-1].lower().endswith(NOTE_EXTS) != is_file:
        return None
    target = NOTES_DIR.joinpath(*parts)
    try:
        target.resolve().relative_to(NOTES_DIR.resolve())
    except (ValueError, OSError):
        return None
    return target


def note_rel(path):
    return path.relative_to(NOTES_DIR).as_posix()


def clean_folder_name(name):
    name = BAD_CHARS.sub("", str(name or "")).strip().strip(".").lstrip("_")[:60].strip()
    return None if not name or name.lower() == "attachments" else name


def all_notes():
    """Every note in the notes folder and its sub-folders, plus the list of sub-folders."""
    NOTES_DIR.mkdir(parents=True, exist_ok=True)
    notes, folders, canvases = [], [], []
    for dirpath, dirnames, filenames in os.walk(NOTES_DIR):
        here = Path(dirpath)
        top = here == NOTES_DIR
        dirnames[:] = sorted((d for d in dirnames if not d.startswith((".", "_")) and not (top and d.lower() == "attachments")), key=str.lower)
        if not top:
            folders.append(note_rel(here))
        for name in sorted(filenames, key=str.lower):
            if not name.lower().endswith(NOTE_EXTS) or name.startswith("."):
                continue
            path = here / name
            try:
                entry = {"file": note_rel(path), "text": path.read_text(encoding="utf-8-sig"), "mtime": mtime(path)}
            except (OSError, UnicodeDecodeError):
                continue
            (canvases if name.lower().endswith(".canvas") else notes).append(entry)
    return notes, folders, canvases


def mtime(path):
    return str(path.stat().st_mtime_ns)


def write_text(path, text):
    """Write to a temp file, then swap it in, so a crash can't leave half a file."""
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:   # (Path.write_text has no newline= before Python 3.10)
        f.write(text)
    for attempt in range(10):  # OneDrive can hold the file briefly while syncing
        try:
            os.replace(tmp, path)
            return
        except PermissionError:
            if attempt == 9:
                raise
            time.sleep(0.3)


def backup_today(path):
    """Keep one copy of each list per day, taken before the first save of that day."""
    if not path.exists():
        return
    backups = path.parent / "_backups"
    backups.mkdir(parents=True, exist_ok=True)
    target = backups / f"{path.stem} {date.today().isoformat()}{path.suffix}"
    if not target.exists():
        shutil.copy2(path, target)
    pattern = re.compile(re.escape(path.stem) + r" \d{4}-\d{2}-\d{2}" + re.escape(path.suffix) + "$")
    mine = sorted(p for p in backups.iterdir() if pattern.match(p.name))
    for old in mine[:-KEEP_BACKUPS]:
        old.unlink()


def all_lists(folder=None):
    """Files in a folder. The checklists folder includes its sub-folders (file = 'Work/Plan.md')."""
    folder = folder or LIST_DIR
    folder.mkdir(parents=True, exist_ok=True)
    if folder == LIST_DIR:
        out = []
        for dirpath, dirnames, filenames in os.walk(LIST_DIR):
            dirnames[:] = sorted((d for d in dirnames if not d.startswith((".", "_"))), key=str.lower)
            for name in sorted(filenames, key=str.lower):
                if not name.lower().endswith(".md") or name.startswith("."):
                    continue
                path = Path(dirpath) / name
                try:
                    out.append({"file": list_rel(path), "text": path.read_text(encoding="utf-8-sig"), "mtime": mtime(path)})
                except (OSError, UnicodeDecodeError):
                    continue
        return out
    out = []
    for path in sorted(folder.glob("*.md"), key=lambda p: p.name.lower()):
        try:
            out.append({"file": path.name, "text": path.read_text(encoding="utf-8-sig"), "mtime": mtime(path)})
        except (OSError, UnicodeDecodeError):
            continue
    return out


DATE_LINE = re.compile(r"^\s*[-*+]?\s*(\d{4}-\d{2}-\d{2})(?:\s*(?:to|-|–|until)\s*(\d{4}-\d{2}-\d{2}))?\s+(.+?)\s*$")


def parse_ics(text):
    """All-day and timed events from an .ics file: start date, end date (inclusive), title. Repeats are not expanded."""
    lines = []
    for raw in text.replace("\r\n", "\n").split("\n"):
        if raw[:1] in (" ", "\t") and lines:
            lines[-1] += raw[1:]
        else:
            lines.append(raw)
    events, ev = [], None

    def day(v):
        v = v.split(":")[-1].strip()
        return date(int(v[:4]), int(v[4:6]), int(v[6:8]))
    for line in lines:
        if line == "BEGIN:VEVENT":
            ev = {}
        elif line == "END:VEVENT" and ev is not None:
            try:
                start = day(ev["DTSTART"])
                end = day(ev["DTEND"]) if "DTEND" in ev else start
                if "VALUE=DATE" in ev.get("DTSTART_P", "") and end > start:
                    end = date.fromordinal(end.toordinal() - 1)     # all-day end is exclusive
                title = ev.get("SUMMARY", "Event").replace("\\,", ",").replace("\\;", ";").replace("\\n", " ").strip()
                events.append({"start": start.isoformat(), "end": max(start, end).isoformat(), "title": title[:80]})
            except (KeyError, ValueError):
                pass
            ev = None
        elif ev is not None and ":" in line:
            name, value = line.split(":", 1)
            key = name.split(";")[0].upper()
            if key in ("DTSTART", "DTEND", "SUMMARY") and key not in ev:
                ev[key] = value if key == "SUMMARY" else name + ":" + value
                if key == "DTSTART":
                    ev["DTSTART_P"] = name
    return events


def calendar_events():
    """Events from the calendars folder: '- 2026-12-21 to 2027-01-01 Christmas holiday' lines in .md files, and .ics files."""
    out = []
    if not CAL_DIR.exists():
        return out
    for path in sorted(CAL_DIR.iterdir(), key=lambda p: p.name.lower()):
        try:
            text = path.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeDecodeError):
            continue
        if path.suffix.lower() == ".ics":
            found = parse_ics(text)
        elif path.suffix.lower() == ".md":
            found = []
            text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
            for line in text.splitlines():
                m = DATE_LINE.match(line)
                if not m:
                    continue
                try:
                    a = date.fromisoformat(m.group(1))
                    b = date.fromisoformat(m.group(2)) if m.group(2) else a
                except ValueError:
                    continue
                found.append({"start": min(a, b).isoformat(), "end": max(a, b).isoformat(), "title": m.group(3)[:80]})
        else:
            continue
        for e in found:
            e["source"] = path.name
        out += found
    return out


def ics_text(value):
    return str(value).replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def ics_fold(line):
    raw = line.encode("utf-8")
    if len(raw) <= 74:
        return line
    parts, cur = [], ""
    for ch in line:
        if len((cur + ch).encode("utf-8")) > 73:
            parts.append(cur)
            cur = ch
        else:
            cur += ch
    parts.append(cur)
    return "\r\n ".join(parts)


def calendar_feed():
    """A read-only iCalendar feed of open items with a due date, for Outlook."""
    import hashlib
    stamp = datetime.now().strftime("%Y%m%dT%H%M%S")
    out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Whetnotes//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
           "X-WR-CALNAME:Whetnotes", "X-PUBLISHED-TTL:PT15M", "REFRESH-INTERVAL;VALUE=DURATION:PT15M"]
    for i in due_items():
        uid = hashlib.sha1(f"{i['file']}|{i['raw']}".encode("utf-8")).hexdigest()[:24] + "@checklists"
        out += ["BEGIN:VEVENT", f"UID:{uid}", f"DTSTAMP:{stamp}"]
        if i["at"]:
            end = datetime.fromtimestamp(i["at"].timestamp() + 30 * 60)
            out += [f"DTSTART:{i['at'].strftime('%Y%m%dT%H%M%S')}", f"DTEND:{end.strftime('%Y%m%dT%H%M%S')}"]
        else:
            nxt = date.fromordinal(i["date"].toordinal() + 1)
            out += [f"DTSTART;VALUE=DATE:{i['date'].strftime('%Y%m%d')}", f"DTEND;VALUE=DATE:{nxt.strftime('%Y%m%d')}", "TRANSP:TRANSPARENT"]
        out += [ics_fold("SUMMARY:" + ics_text(i["text"])), ics_fold("DESCRIPTION:" + ics_text("From the checklist: " + i["list"])), "END:VEVENT"]
    out.append("END:VCALENDAR")
    return "\r\n".join(out) + "\r\n"


def read_json(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


# ---------- themes made in the app ----------
# A theme is a JSON file. Kept on this computer (STATE_DIR/themes) unless the person chooses to sync it,
# then it goes in the themes folder beside settings.json, which OneDrive or Git carry to the other computers.
def theme_dirs():
    return {False: STATE_DIR / "themes", True: SETTINGS_FILE.parent / "themes"}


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
            data = read_json(f)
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
    write_text(target, text)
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


def read_settings():
    """Shared settings (settings.json, synced) with this computer's own on top.
    A computer that has never saved its own settings uses the shared values it finds."""
    settings = dict(DEFAULT_SETTINGS)
    settings.update(read_json(SETTINGS_FILE))
    settings.update(read_json(LOCAL_SETTINGS_FILE))
    return settings


def write_settings(settings):
    shared = read_json(SETTINGS_FILE)
    local = read_json(LOCAL_SETTINGS_FILE)
    for k, v in settings.items():
        (local if k in LOCAL_KEYS else shared)[k] = v
    write_text(SETTINGS_FILE, json.dumps(shared, indent=1, ensure_ascii=False))
    try:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        write_text(LOCAL_SETTINGS_FILE, json.dumps(local, indent=1, ensure_ascii=False))
    except OSError:
        pass


# ---------------------------------------------------------------- notes: templates, history, references, git

DEFAULT_NOTE_TEMPLATES = {
    "Lecture notes.md": "---\ntags: [lecture]\nmodule: \ndate: {{date}}\n---\n# {{title}}\n\n## Key points\n- \n\n## Questions to follow up\n- [ ] \n\n## Flashcards\nQuestion :: Answer\n\n## Reading\n- \n",
    "Meeting.md": "---\ntags: [meeting]\ndate: {{date}}\n---\n# {{title}}\n\n**Who:** \n\n## Notes\n- \n\n## Actions\n- [ ] \n",
    "Assignment plan.md": "---\ntags: [assignment]\nword-goal: 2000\ndue: \n---\n# {{title}}\n\n## Brief\n\n## Plan\n1. \n\n## Draft\n\n## References\n",
}


def note_templates():
    if not NOTE_TPL_DIR.exists():
        NOTE_TPL_DIR.mkdir(parents=True)
        for name, text in DEFAULT_NOTE_TEMPLATES.items():
            write_text(NOTE_TPL_DIR / name, text)
    out = []
    for p in sorted(NOTE_TPL_DIR.glob("*.md"), key=lambda p: p.name.lower()):
        try:
            out.append({"name": p.stem, "text": p.read_text(encoding="utf-8-sig")})
        except (OSError, UnicodeDecodeError):
            pass
    return out


def history_of(target):
    """Earlier versions of a note: the daily copies in _backups, and Git commits if the notes folder uses Git."""
    out = []
    backups = target.parent / "_backups"
    pattern = re.compile(re.escape(target.stem) + r" (\d{4}-\d{2}-\d{2})(?: (\d{6}))?" + re.escape(target.suffix) + "$")
    if backups.is_dir():
        for p in backups.iterdir():
            m = pattern.match(p.name)
            if m:
                when = m.group(1) + (f" {m.group(2)[:2]}:{m.group(2)[2:4]}" if m.group(2) else "")
                out.append({"id": "b:" + p.name, "when": when, "source": "before restore" if m.group(2) else "daily copy",
                            "size": p.stat().st_size})
    if (GIT_ROOT / ".git").exists():
        r = git("log", "--format=%H|%ci", "-n", "60", "--", target.relative_to(GIT_ROOT).as_posix(), timeout=20)
        if r and r.returncode == 0:
            for line in r.stdout.splitlines():
                h, _, when = line.partition("|")
                if h:
                    out.append({"id": "g:" + h, "when": when[:16], "source": "Git"})
    return sorted(out, key=lambda v: v["when"], reverse=True)


def version_text(target, vid):
    if vid.startswith("b:"):
        p = target.parent / "_backups" / vid[2:]
        if vid[2:] == Path(vid[2:]).name and p.is_file() and p.name.startswith(target.stem + " "):
            return p.read_text(encoding="utf-8-sig")
    elif vid.startswith("g:") and re.fullmatch(r"[0-9a-f]{7,40}", vid[2:]):
        r = git("show", f"{vid[2:]}:{target.relative_to(GIT_ROOT).as_posix()}", timeout=20)
        if r and r.returncode == 0:
            return r.stdout
    return None


BIB_ENTRY = re.compile(r"@(\w+)\s*\{\s*([^,\s]+)\s*,", re.S)


def bib_value(text, i):
    """Read one BibTeX value ({...}, "..." or a bare word) starting at i. Returns (value, next index)."""
    while i < len(text) and text[i] in " \t\r\n":
        i += 1
    if i < len(text) and text[i] == "{":
        depth, j = 0, i
        while j < len(text):
            if text[j] == "{":
                depth += 1
            elif text[j] == "}":
                depth -= 1
                if depth == 0:
                    return text[i + 1:j], j + 1
            j += 1
        return text[i + 1:], len(text)
    if i < len(text) and text[i] == '"':
        j = i + 1
        while j < len(text) and not (text[j] == '"' and text[j - 1] != "\\"):
            j += 1
        return text[i + 1:j], j + 1
    m = re.match(r"[^,}\s]+", text[i:])
    return (m.group(0) if m else ""), i + (m.end() if m else 0)


def bib_entries():
    """Every entry in the .bib files saved in the notes folder (e.g. exported from Zotero)."""
    out = {}
    files = sorted(NOTES_DIR.glob("*.bib"), key=lambda p: p.name.lower()) if NOTES_DIR.is_dir() else []
    for p in files:
        try:
            text = p.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeDecodeError):
            continue
        for m in BIB_ENTRY.finditer(text):
            kind, key = m.group(1).lower(), m.group(2)
            if kind in ("comment", "string", "preamble"):
                continue
            fields, i = {"type": kind, "key": key, "file": p.name}, m.end()
            while i < len(text):
                f = re.match(r"\s*([A-Za-z][\w-]*)\s*=", text[i:])
                if not f:
                    break
                value, i = bib_value(text, i + f.end())
                fields[f.group(1).lower()] = re.sub(r"\s+", " ", value.replace("{", "").replace("}", "")).strip()
                c = re.match(r"\s*,?", text[i:])
                i += c.end()
                if i < len(text) and text[i] == "}":
                    break
            out[key] = fields
    return {"entries": list(out.values()), "files": [p.name for p in files], "folder": str(NOTES_DIR)}


CONNECT_JOB = {"running": False, "result": None}   # the connect or sign-in running now, and how the last one ended
GIT_STATE = {"last": None, "message": "", "ok": None, "busy": False, "needAuth": False}


GIT_ENV = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}   # never wait for a password typed in a terminal nobody can see


def git(*args, timeout=60, input=None):
    if args and args[0] in ("fetch", "push", "pull", "ls-remote"):
        github_fresh()
    try:
        return subprocess.run(["git", *args], cwd=GIT_ROOT, capture_output=True, text=True, encoding="utf-8", input=input,
                              errors="replace", timeout=timeout, creationflags=NO_WINDOW, env=GIT_ENV)
    except (OSError, subprocess.SubprocessError):
        return None


def git_available():
    if not GIT_ROOT.is_dir():
        return bool(shutil.which("git"))
    r = git("--version", timeout=10)
    return bool(r and r.returncode == 0)


def git_pull():
    """Fetch and merge the other computer's notes. When both changed the same file, this computer's copy
    stays and the other one is saved beside it as '<name> (from other computer)'. Returns a message."""
    remote = git("remote")
    if not remote or not remote.stdout.strip():
        return ""
    r = git("fetch", "-q", "origin", timeout=120)
    if not r or r.returncode:
        raise RuntimeError("Could not fetch from the remote: " + ((r.stderr or "").strip()[:200] if r else "timed out"))
    branch = (git("rev-parse", "--abbrev-ref", "HEAD") or None)
    branch = branch.stdout.strip() if branch and branch.returncode == 0 else "main"
    have = git("rev-parse", "--verify", "-q", f"origin/{branch}")
    if not have or have.returncode:
        return ""
    with LOCK:
        r = git("merge", "--no-edit", "--allow-unrelated-histories", f"origin/{branch}")
        if r and r.returncode == 0:
            return "" if "Already up to date" in (r.stdout or "") else " Got changes from the other computer."
        clash = git("diff", "--name-only", "--diff-filter=U")
        files = [f for f in (clash.stdout.splitlines() if clash else []) if f.strip()]
        if not files:
            git("merge", "--abort")
            raise RuntimeError("Git could not merge: " + ((r.stderr or r.stdout).strip()[:200] if r else ""))
        for f in files:
            theirs = subprocess.run(["git", "show", f":3:{f}"], cwd=GIT_ROOT, capture_output=True, creationflags=NO_WINDOW, env=GIT_ENV)
            p = GIT_ROOT / f
            if theirs.returncode == 0:
                copy = p.with_name(f"{p.stem} (from other computer){p.suffix}")
                n = 2
                while copy.exists():
                    copy, n = p.with_name(f"{p.stem} (from other computer {n}){p.suffix}"), n + 1
                copy.parent.mkdir(parents=True, exist_ok=True)
                copy.write_bytes(theirs.stdout)
            ours = git("checkout", "--ours", "--", f)
            if not ours or ours.returncode:          # deleted here, changed there: keep theirs
                git("checkout", "--theirs", "--", f)
        git("add", "-A")
        r = git("commit", "-q", "--no-edit", "-m", "Merged notes from the other computer")
        if not r or r.returncode:
            git("merge", "--abort")
            raise RuntimeError("Git could not finish the merge.")
    return f" {len(files)} note{'s' if len(files) != 1 else ''} changed on both computers: the other copy is saved beside yours as '(from other computer)'."


def git_commit(push=False):
    """Commit every change in the notes folder, then (if asked and there is a remote) merge the
    other computer's changes and push."""
    if GIT_STATE["busy"]:
        return GIT_STATE
    GIT_STATE["busy"] = True
    try:
        GIT_ROOT.mkdir(parents=True, exist_ok=True)     # first, or Git can't run in it
        if not git_available():
            raise RuntimeError("Git is not installed on this computer." + (" Run: xcode-select --install" if IS_MAC else ""))
        marker = GIT_ROOT / ".gitignore"
        if marker.exists() and "whetnotes-source-code" in marker.read_text(encoding="utf-8", errors="replace"):
            raise RuntimeError("This folder is a copy of the Whetnotes source code, so Git here belongs to the code, not your notes. "
                               "Copy the app files into a folder of their own and turn on Git there.")
        if not (GIT_ROOT / ".git").exists():
            r = git("init")
            if not r or r.returncode:
                raise RuntimeError("Could not start a Git repository in the Whetnotes folder.")
        ignore = GIT_ROOT / ".gitignore"
        if not ignore.exists():
            write_text(ignore, "__pycache__/\n_backups/\n_bin/\n*.tmp\n.DS_Store\nsettings.json\n*.lnk\n"
                               "\n# The app itself: this repository is for notes and lists only\n"
                               "whetnotes.py\nindex.html\nGuide.html\nDATA-FORMAT.md\nOpen Whetnotes.bat\nOpen Whetnotes.command\nvendor/\npackaging/\n")
        r = git("config", "--local", "user.email")
        if not r or not r.stdout.strip():          # a neutral name for this folder only: GitHub refuses pushes that show a hidden email
            git("config", "user.name", "Whetnotes")
            git("config", "user.email", "whetnotes@localhost")
        with LOCK:
            git("add", "-A")
        r = git("diff", "--cached", "--quiet")
        if r and r.returncode == 1:
            r = git("commit", "-q", "-m", "Saved " + datetime.now().strftime("%Y-%m-%d %H:%M"))
            if not r or r.returncode:
                raise RuntimeError("Git could not commit: " + ((r.stderr or r.stdout).strip()[:200] if r else ""))
            msg = "Saved a new version."
        else:
            msg = "Nothing had changed."
        if push:
            remote = git("remote")
            if remote and remote.stdout.strip():
                msg += git_pull()
                r = git("push", "-q", "-u", "origin", "HEAD", timeout=120)
                if not r or r.returncode:
                    raise RuntimeError("Committed, but the push failed: " + ((r.stderr or "").strip()[:200] if r else "timed out"))
                msg += " Pushed."
            else:
                msg += " Not pushed: the notes folder has no Git remote set up."
        GIT_STATE.update(last=datetime.now().strftime("%Y-%m-%d %H:%M"), message=msg, ok=True, needAuth=False)
    except RuntimeError as err:
        msg, auth = str(err), False
        url = git("remote", "get-url", "origin", timeout=10)
        url = url.stdout.strip() if url and url.returncode == 0 else ""
        if url and any(w in msg.lower() for w in AUTH_WORDS):    # a sign-in problem: say so plainly and offer the sign-in step
            msg, auth = git_problem(msg, url)
            if auth:
                msg = "Couldn't sync: the repository didn't let this computer in. Choose Sign in… to sign in again."
        GIT_STATE.update(last=datetime.now().strftime("%Y-%m-%d %H:%M"), message=msg, ok=False, needAuth=auth)
    finally:
        GIT_STATE["busy"] = False
    return GIT_STATE


def git_loop():
    last = 0.0
    try:                                   # get the other computer's notes as soon as the app opens
        st = read_settings()
        if st.get("gitSync") and st.get("gitPush") and (GIT_ROOT / ".git").exists():
            last = time.time()
            git_commit(True)
    except Exception:
        pass
    while True:
        time.sleep(60)
        try:
            st = read_settings()
            every = max(5, int(st.get("gitEvery") or 30)) * 60
            if st.get("gitSync") and time.time() - last >= every:
                last = time.time()
                git_commit(bool(st.get("gitPush")))
        except Exception:
            pass


def git_info():
    on = (GIT_ROOT / ".git").exists()
    remote = git("remote", "get-url", "origin", timeout=10) if on else None
    return {**{k: v for k, v in GIT_STATE.items() if k != "busy"}, "available": git_available(), "repo": on,
            "remote": remote.stdout.strip() if remote and remote.returncode == 0 else "", "cloud": cloud_service(GIT_ROOT),
            "githubApp": bool(GITHUB_APP_CLIENT_ID)}


# Online repositories: https (signed in through the computer's password store), SSH, or a folder (a USB stick or network drive).
GIT_URL = re.compile(r"^(https://[^\s/@]+(:\d+)?/\S+|ssh://\S+|[\w.-]+@[\w.-]+:[^\s:]\S*|file:///\S+|[A-Za-z]:[\\/].+|/\S.*|\\\\\S+)$")
AUTH_WORDS = ("authentication failed", "could not read username", "could not read password", "terminal prompts disabled",
              "invalid username or password", "repository not found", "permission denied", "access denied", "not authorized",
              "returned error: 401", "returned error: 403", "403", "401")
NET_WORDS = ("could not resolve host", "failed to connect", "timed out", "network is unreachable", "connection refused",
             "unable to access")


def git_problem(err, url):
    """Turn Git's error into (plain message, whether signing in might fix it)."""
    low = (err or "").lower()
    if any(w in low for w in AUTH_WORDS):
        if url.startswith("https://"):
            return ("The repository didn't let this computer in. Either the address is wrong, or this computer needs to "
                    "sign in: use the sign-in step below."), True
        return ("The repository didn't let this computer in. For an SSH address this computer needs an SSH key added to "
                "your account, or use the https:// address instead."), False
    if any(w in low for w in NET_WORDS) and "repository not found" not in low:
        return "Couldn't reach the repository. Check the address and the internet connection.", False
    line = next((l.strip() for l in (err or "").splitlines() if l.strip()), "no answer")
    return "Git couldn't connect: " + line[:200], False


def git_branch():
    r = git("symbolic-ref", "--short", "HEAD")
    return r.stdout.strip() if r and r.returncode == 0 else ""


def git_connect(url):
    """Link this folder to an online repository and sync with it. Works on the first computer (sends the notes up)
    and on the next ones (gets the notes, and combines them with any already here)."""
    url = str(url or "").strip()
    if not url or url.startswith("-") or "::" in url or not GIT_URL.match(url):
        return {"ok": False, "message": "That doesn't look like a repository address. Copy the https:// address from the repository's page."}
    first = git_commit(False)                     # makes the repository if needed and saves what is here now
    if first.get("ok") is False:
        return {"ok": False, "message": first.get("message", "Git could not start.")}
    if GIT_STATE["busy"]:
        return {"ok": False, "message": "Git is busy. Try again in a moment."}
    GIT_STATE["busy"] = True
    try:
        has = git("remote", "get-url", "origin")
        git("remote", "set-url" if has and has.returncode == 0 else "add", "origin", url)
        r = git("ls-remote", "--symref", "origin", timeout=180)
        if not r or r.returncode:
            msg, auth = git_problem(r.stderr if r else "timed out", url)
            return {"ok": False, "needAuth": auth, "message": msg}
        heads = re.findall(r"refs/heads/(\S+)", r.stdout)
        m = re.search(r"ref: refs/heads/(\S+)\s+HEAD", r.stdout)
        branch = m.group(1) if m else ("main" if "main" in heads else "master" if "master" in heads else heads[0] if heads else "")
        born = git("rev-parse", "--verify", "-q", "HEAD")
        born = bool(born and born.returncode == 0)
        before = len((git("ls-files").stdout or "").splitlines()) if born else 0
        merged = ""
        if branch:                                  # the repository already has notes (from another computer)
            if git_branch() != branch:
                git("branch", "-m", branch) if born else git("symbolic-ref", "HEAD", f"refs/heads/{branch}")
            f = git("fetch", "-q", "origin", timeout=300)
            if not f or f.returncode:
                msg, auth = git_problem(f.stderr if f else "timed out", url)
                return {"ok": False, "needAuth": auth, "message": msg}
            if born:                                # combine with the notes already here
                try:
                    merged = git_pull()
                except RuntimeError as err:
                    return {"ok": False, "message": str(err)}
                if "Got changes" in merged:              # already said, with the number of files
                    merged = ""
            else:
                with LOCK:
                    m2 = git("merge", "-q", "--ff-only", f"origin/{branch}")
                if not m2 or m2.returncode:
                    return {"ok": False, "message": "Git could not get the notes: " + ((m2.stderr if m2 else "") or "").strip()[:200]}
        elif not born:
            git("commit", "-q", "--allow-empty", "-m", "Started syncing")
        p = git("push", "-q", "-u", "origin", "HEAD", timeout=300)
        if not p or p.returncode:
            msg, auth = git_problem(p.stderr if p else "timed out", url)
            return {"ok": False, "needAuth": auth, "message": "Connected, but sending this computer's notes failed. " + msg}
        after = len((git("ls-files").stdout or "").splitlines())
        settings = read_settings()
        settings.update(gitSync=True, gitPush=True)
        write_settings(settings)
        got = max(0, after - before)
        msg = ("Connected. " + (f"Got {got} file{'s' if got != 1 else ''} from the repository." if branch and got else
                                "Your notes are in the repository now." if not branch else "Everything was already in step.")
               + merged + " Syncing is on.")
        GIT_STATE.update(last=datetime.now().strftime("%Y-%m-%d %H:%M"), message=msg, ok=True, needAuth=False)
        return {"ok": True, "message": msg, "got": got}
    finally:
        GIT_STATE["busy"] = False


def git_signin(url, username, token):
    """Save a username and token in this computer's password store (Windows Credential Manager, the Mac keychain),
    then try connecting again."""
    url, username, token = str(url or "").strip(), str(username or "").strip(), str(token or "").strip()
    parts = urllib.parse.urlsplit(url)
    if parts.scheme != "https" or not parts.hostname:
        return {"ok": False, "message": "Signing in here only works with an https:// address."}
    if not username or not token or any(c in username + token for c in "\r\n"):
        return {"ok": False, "message": "Fill in both the username and the token."}
    GIT_ROOT.mkdir(parents=True, exist_ok=True)
    if not git_available():
        return {"ok": False, "message": "Git is not installed on this computer."}
    if not (GIT_ROOT / ".git").exists():
        git_commit(False)
    credential_helper()
    host = parts.hostname + (f":{parts.port}" if parts.port else "")
    r = git("credential", "approve", input=f"protocol=https\nhost={host}\nusername={username}\npassword={token}\n\n")
    if not r or r.returncode:
        return {"ok": False, "message": "Could not save the sign-in on this computer."}
    return git_connect(url)


def git_disconnect():
    if (GIT_ROOT / ".git").exists():
        git("remote", "remove", "origin")
    settings = read_settings()
    settings["gitPush"] = False
    write_settings(settings)
    GIT_STATE.update(message="Stopped syncing. Your notes are still here, and versions are still saved on this computer.", ok=True)
    return {"ok": True, "message": GIT_STATE["message"]}


# ---------------------------------------------------------------- updates
# The packaged app checks the repository's latest GitHub release. Installing downloads the build for this
# system, puts it in place of the app's own files (anything else in the folder, such as 'Whetnotes data',
# is left alone) and starts the new version. Run from the code, it only says that a new version exists.

UPDATE_REPO = "torchii47/Whetnotes"        # releases are read from here, so the repository must be public
UPDATE_ASSET = "-windows.zip" if IS_WIN else "-mac.zip" if IS_MAC else "-linux.tar.gz"
UPDATE_WORK = ".whetnotes-update"          # made beside the app while updating, so moves stay on one drive


def read_version():
    try:
        return (APP_DIR / "version.txt").read_text(encoding="utf-8").strip().lstrip("vV") or "dev"
    except OSError:
        return "dev"


VERSION = read_version()
UPDATE_STATE = {"checked": None, "latest": "", "available": False, "building": False, "page": "", "notes": "",
                "asset": None, "message": "", "error": False, "busy": False, "restarting": False}


def version_tuple(v):
    nums = re.findall(r"\d+", re.split(r"[-+]", str(v or "").lstrip("vV"))[0])
    return tuple(int(n) for n in nums[:4]) if nums else None


def update_target():
    """(folder whose contents are replaced, why it can't be updated here or '')."""
    if not FROZEN or VERSION == "dev":
        return None, "Running from the code: update it with git pull, or download the new version."
    exe = Path(sys.executable).resolve()
    target = exe.parents[2] if IS_MAC else exe.parent         # Whetnotes.app, or the folder holding Whetnotes(.exe)
    if IS_MAC and target.suffix != ".app":
        return None, "Whetnotes isn't in an app bundle, so it can't update itself."
    if IS_MAC and "AppTranslocation" in str(target):
        return None, "Move Whetnotes.app into your Applications folder first (macOS runs downloaded apps from a hidden copy)."
    if not os.access(target.parent, os.W_OK) or not os.access(target, os.W_OK):
        return None, f"This account can't change the files in {target.parent}, so download the new version and replace the app."
    return target, ""


def update_info():
    target, reason = update_target()
    return {**{k: v for k, v in UPDATE_STATE.items() if k != "asset"}, "version": VERSION,
            "canInstall": bool(target), "reason": reason}


def update_check():
    if VERSION == "dev":
        UPDATE_STATE.update(message="Running from the code, so there's no version to compare.", error=False)
        return update_info()
    req = urllib.request.Request(f"https://api.github.com/repos/{UPDATE_REPO}/releases/latest",
                                 headers={"User-Agent": f"Whetnotes/{VERSION}", "Accept": "application/vnd.github+json"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            rel = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as err:
        msg = ("Couldn't find any releases. The repository may be private, or nothing is published yet." if err.code == 404
               else "GitHub is limiting checks for now. Try again in an hour." if err.code in (403, 429)
               else f"GitHub answered {err.code}. Try again later.")
        UPDATE_STATE.update(message=msg, error=True)
        return update_info()
    except (OSError, ValueError):
        UPDATE_STATE.update(message="Couldn't reach GitHub. Check the internet connection.", error=True)
        return update_info()
    tag = str(rel.get("tag_name") or "")
    latest, current = version_tuple(tag), version_tuple(VERSION)
    asset = next((a for a in rel.get("assets") or [] if str(a.get("name", "")).endswith(UPDATE_ASSET)), None)
    newer = bool(latest and current and latest > current)
    shown = tag.lstrip("vV")
    UPDATE_STATE.update(checked=datetime.now().strftime("%Y-%m-%d %H:%M"), latest=shown, page=str(rel.get("html_url") or ""),
                        notes=str(rel.get("body") or "")[:3000], asset=asset if newer else None,
                        available=bool(newer and asset), building=bool(newer and not asset), error=False,
                        message=(f"Version {shown} is ready to install." if newer and asset else
                                 f"Version {shown} is still being built. Try again in a few minutes." if newer else
                                 f"Whetnotes is up to date ({VERSION})."))
    return update_info()


def update_loop():
    time.sleep(20)
    try:                                   # tidy up after an update that has finished
        target, _ = update_target()
        if target and (target.parent / UPDATE_WORK).exists():
            shutil.rmtree(target.parent / UPDATE_WORK, ignore_errors=True)
    except Exception:
        pass
    while True:
        try:
            if read_settings().get("updateCheck", True) and VERSION != "dev" and not UPDATE_STATE["busy"]:
                update_check()
        except Exception:
            pass
        time.sleep(6 * 3600)


def child_env():
    """Surroundings for the new copy: without the ones this packaged copy set up for itself."""
    env = dict(os.environ, PYINSTALLER_RESET_ENVIRONMENT="1")
    if not IS_WIN and not IS_MAC:
        if "LD_LIBRARY_PATH_ORIG" in env:
            env["LD_LIBRARY_PATH"] = env.pop("LD_LIBRARY_PATH_ORIG")
        else:
            env.pop("LD_LIBRARY_PATH", None)
    return env


WIN_UPDATER = r"""param([int]$WaitPid, [string]$Target, [string]$New, [string]$Old, [string]$Work, [string]$Extra)
# Waits for Whetnotes to close, swaps in the new files (rolling back if any can't be moved), then starts it.
try { Wait-Process -Id $WaitPid -Timeout 90 -ErrorAction SilentlyContinue } catch {}
Start-Sleep -Milliseconds 800
New-Item -ItemType Directory -Force -Path $Old | Out-Null
$done = @(); $ok = $true
foreach ($item in @(Get-ChildItem -LiteralPath $New -Force)) {
  $dest = Join-Path $Target $item.Name
  $moved = $false
  for ($i = 0; $i -lt 30 -and -not $moved; $i++) {
    try {
      if (Test-Path -LiteralPath $dest) { Move-Item -LiteralPath $dest -Destination (Join-Path $Old $item.Name) -Force -ErrorAction Stop }
      Move-Item -LiteralPath $item.FullName -Destination $dest -ErrorAction Stop
      $moved = $true
    } catch { Start-Sleep -Milliseconds 500 }
  }
  if (-not $moved) { $ok = $false; break }
  $done += $item.Name
}
if (-not $ok) {
  foreach ($name in $done) {
    $dest = Join-Path $Target $name
    Remove-Item -LiteralPath $dest -Recurse -Force -ErrorAction SilentlyContinue
    Move-Item -LiteralPath (Join-Path $Old $name) -Destination $dest -Force -ErrorAction SilentlyContinue
  }
  foreach ($item in @(Get-ChildItem -LiteralPath $Old -Force)) {
    $dest = Join-Path $Target $item.Name
    if (-not (Test-Path -LiteralPath $dest)) { Move-Item -LiteralPath $item.FullName -Destination $dest -Force -ErrorAction SilentlyContinue }
  }
  Set-Content -LiteralPath (Join-Path $Work 'failed.txt') -Value 'The update could not replace the files.'
}
$exe = Join-Path $Target 'Whetnotes.exe'
if ($Extra) { Start-Process -FilePath $exe -ArgumentList $Extra } else { Start-Process -FilePath $exe }
if ($ok) { Start-Sleep -Seconds 5; Remove-Item -LiteralPath $Work -Recurse -Force -ErrorAction SilentlyContinue }
"""


def update_quit():
    """Close this copy so the new one can start: after saving, and not in the middle of a Git commit."""
    def go():
        time.sleep(1.0)
        for _ in range(60):
            if not GIT_STATE.get("busy"):
                break
            time.sleep(0.5)
        with LOCK:                               # no file is half written
            pass
        if SHELL:
            try:
                SHELL.quit()
            except Exception:
                pass
            time.sleep(8)
        os._exit(0)
    threading.Thread(target=go, daemon=True).start()


def update_install():
    """Download, check and put in place the new version, then restart. Runs in its own thread."""
    import hashlib
    import tarfile
    import zipfile
    asset = UPDATE_STATE.get("asset")
    target, reason = update_target()
    if not asset or not target:
        UPDATE_STATE.update(busy=False, error=True, message=reason or "There's no update to install. Check again first.")
        return
    work = target.parent / UPDATE_WORK
    try:
        UPDATE_STATE.update(message="Downloading the new version…", error=False)
        shutil.rmtree(work, ignore_errors=True)
        work.mkdir()
        archive = work / asset["name"]
        req = urllib.request.Request(asset["browser_download_url"], headers={"User-Agent": f"Whetnotes/{VERSION}"})
        digest, total, size = hashlib.sha256(), int(asset.get("size") or 0), 0
        with urllib.request.urlopen(req, timeout=60) as resp, open(archive, "wb") as out:
            while True:
                chunk = resp.read(1 << 16)
                if not chunk:
                    break
                out.write(chunk)
                digest.update(chunk)
                size += len(chunk)
                if total:
                    UPDATE_STATE["message"] = f"Downloading the new version… {size * 100 // total}%"
        want = str(asset.get("digest") or "")
        if (total and size != total) or (want.startswith("sha256:") and want[7:].lower() != digest.hexdigest()):
            raise RuntimeError("The download didn't match what GitHub listed, so it wasn't installed. Try again.")
        UPDATE_STATE["message"] = "Unpacking…"
        new = work / "new"
        new.mkdir()
        if IS_MAC:                       # ditto keeps the links and permissions inside the .app
            r = subprocess.run(["ditto", "-x", "-k", str(archive), str(new)], capture_output=True, text=True, timeout=300)
            if r.returncode:
                raise RuntimeError("Couldn't unpack the download: " + (r.stderr or "").strip()[:200])
        elif IS_WIN:
            with zipfile.ZipFile(archive) as z:
                z.extractall(new)
        else:
            with tarfile.open(archive) as t:
                t.extractall(new, **({"filter": "data"} if hasattr(tarfile, "data_filter") else {}))
        root = new / ("Whetnotes.app" if IS_MAC else "Whetnotes")
        exe = root / ("Contents/MacOS/Whetnotes" if IS_MAC else "Whetnotes.exe" if IS_WIN else "Whetnotes")
        if not exe.is_file():
            raise RuntimeError("The download doesn't look like Whetnotes, so it wasn't installed.")
        archive.unlink()
        extra = [] if SHELL else ["--no-browser"]      # browser mode: the open page reloads itself
        UPDATE_STATE["message"] = "Restarting…"
        if IS_WIN:
            script = work / "update.ps1"
            script.write_text(WIN_UPDATER, encoding="utf-8-sig")
            flags = getattr(subprocess, "DETACHED_PROCESS", 0) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0) | NO_WINDOW
            subprocess.Popen(["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-WindowStyle", "Hidden",
                              "-File", str(script), "-WaitPid", str(os.getpid()), "-Target", str(target), "-New", str(root),
                              "-Old", str(work / "old"), "-Work", str(work), "-Extra", " ".join(extra)],
                             env=child_env(), creationflags=flags, close_fds=True)
        else:                            # Mac and Linux let running files be moved, so swap now and roll back on a problem
            old = work / "old"
            old.mkdir()
            done = []
            try:
                for item in sorted(root.iterdir()):
                    dest = target / item.name
                    if dest.exists() or dest.is_symlink():
                        dest.rename(old / item.name)
                    done.append(item.name)
                    item.rename(dest)
            except OSError as err:
                for name in done:
                    dest = target / name
                    if (old / name).exists():
                        if dest.is_dir() and not dest.is_symlink():
                            shutil.rmtree(dest, ignore_errors=True)
                        elif dest.exists() or dest.is_symlink():
                            dest.unlink()
                        (old / name).rename(dest)
                raise RuntimeError(f"Couldn't replace the app's files ({err}). Nothing was changed.")
            start = (["open", "-n", str(target)] + (["--args", *extra] if extra else [])) if IS_MAC else [str(target / "Whetnotes"), *extra]
            wait = f'while kill -0 {os.getpid()} 2>/dev/null; do sleep 0.3; done; sleep 0.5; '
            subprocess.Popen(["/bin/sh", "-c", wait + '"$@" >/dev/null 2>&1 & sleep 5; rm -rf "$0"', str(work), *start],
                             env=child_env(), start_new_session=True, close_fds=True,
                             stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        UPDATE_STATE.update(message=f"Installing {UPDATE_STATE['latest']}. Whetnotes will open again in a moment.", restarting=True)
        update_quit()
    except Exception as err:             # anything at all: say so, and leave the app as it was
        shutil.rmtree(work, ignore_errors=True)
        UPDATE_STATE.update(busy=False, error=True, message=str(err) if isinstance(err, RuntimeError) else f"The update failed: {err}")


# ---------------------------------------------------------------- signing in with GitHub (the Whetnotes GitHub App)
# Device sign-in: Whetnotes shows a code, the person enters it on github.com and approves, and Whetnotes gets a token
# that only reaches the repositories they installed the app on. The token goes in the computer's password store like a
# pasted one; it lasts 8 hours and is renewed quietly before Git goes online (no client secret is needed for that).

GITHUB_APP_CLIENT_ID = "Iv23liQOPkZq6EkDVFmE"       # the app's Client ID (GitHub › Settings › Developer settings › GitHub Apps). Not a secret.
GITHUB_APP_SLUG = "whetnotes"            # the app's name as it appears in its address: github.com/apps/<this>
GH_FILE = STATE_DIR / "github-sign-in.json"     # renewal details, kept on this computer only
GH_STATE = {"step": "", "code": "", "uri": "", "message": "", "login": "", "url": "", "installUrl": "", "got": 0}
GH_LOCK = threading.Lock()
GH_REPO = re.compile(r"^https://github\.com/([\w.-]+)/([\w.-]+?)(?:\.git)?/?$", re.I)


def github_post(url, fields):
    req = urllib.request.Request(url, data=urllib.parse.urlencode(fields).encode(),
                                 headers={"Accept": "application/json", "User-Agent": f"Whetnotes/{VERSION}"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def github_get(path, token):
    req = urllib.request.Request("https://api.github.com" + path, headers={
        "Accept": "application/vnd.github+json", "Authorization": f"Bearer {token}", "User-Agent": f"Whetnotes/{VERSION}"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def credential_helper():
    """Make sure Git has somewhere to keep a sign-in. Some Linux set-ups have none: then a file on this computer only."""
    helper = git("config", "--get", "credential.helper")
    if not helper or not helper.stdout.strip():
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        store = (STATE_DIR / "git-credentials").as_posix()
        git("config", "--local", "credential.helper", f'store --file="{store}"')


def github_save(tok, login):
    r = git("credential", "approve", input=f"protocol=https\nhost=github.com\nusername={login}\npassword={tok['access_token']}\n\n")
    if not r or r.returncode:
        raise RuntimeError("Could not save the sign-in on this computer.")
    now = time.time()
    info = {"login": login, "refresh": tok.get("refresh_token", ""),
            "expires": now + int(tok["expires_in"]) if tok.get("expires_in") else 0,
            "refreshExpires": now + int(tok["refresh_token_expires_in"]) if tok.get("refresh_token_expires_in") else 0}
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    GH_FILE.write_text(json.dumps(info), encoding="utf-8")
    try:
        os.chmod(GH_FILE, 0o600)
    except OSError:
        pass


def github_fresh():
    """Before Git goes online: renew the GitHub sign-in if it runs out within 10 minutes. If it can't be renewed,
    Git's own error leads to the sign-in step again."""
    if not GITHUB_APP_CLIENT_ID or not GH_FILE.exists():
        return
    with GH_LOCK:
        try:
            info = json.loads(GH_FILE.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return
        if not info.get("expires") or info["expires"] - time.time() > 600 or not info.get("refresh"):
            return
        try:
            tok = github_post("https://github.com/login/oauth/access_token",
                              {"client_id": GITHUB_APP_CLIENT_ID, "grant_type": "refresh_token", "refresh_token": info["refresh"]})
        except (OSError, ValueError):
            return                         # offline: Git will say so
        if tok.get("access_token"):
            try:
                github_save(tok, info.get("login") or "x-access-token")
            except RuntimeError:
                pass
        else:                              # revoked, or unused for 6 months: forget it, so the person signs in again
            try:
                GH_FILE.write_text("{}", encoding="utf-8")
            except OSError:
                pass


def github_info():
    return {k: v for k, v in GH_STATE.items() if not k.startswith("_")}


def github_signin_start(url):
    url = str(url or "").strip()
    if not GITHUB_APP_CLIENT_ID:
        return {**github_info(), "step": "error", "message": "Signing in with GitHub isn't set up in this copy of Whetnotes. Use a token instead."}
    if not GH_REPO.match(url):
        return {**github_info(), "step": "error", "message": "Signing in with GitHub needs a https://github.com/… address."}
    try:
        d = github_post("https://github.com/login/device/code", {"client_id": GITHUB_APP_CLIENT_ID})
    except (OSError, ValueError):
        return {**github_info(), "step": "error", "message": "Couldn't reach GitHub. Check the internet connection."}
    if not d.get("device_code"):
        return {**github_info(), "step": "error", "message": "GitHub said: " + str(d.get("error_description") or d.get("error") or "no code")}
    attempt = object()
    GH_STATE.update(step="code", code=d["user_code"], uri=d.get("verification_uri") or "https://github.com/login/device",
                    url=url, message="", login="", installUrl="", got=0, _attempt=attempt, _token="")
    threading.Thread(target=github_poll, args=(d, attempt), daemon=True).start()
    webbrowser.open(GH_STATE["uri"])
    return github_info()


def github_poll(d, attempt):
    interval, end = int(d.get("interval") or 5), time.time() + int(d.get("expires_in") or 900)
    while time.time() < end and GH_STATE.get("_attempt") is attempt:
        time.sleep(interval)
        try:
            tok = github_post("https://github.com/login/oauth/access_token", {
                "client_id": GITHUB_APP_CLIENT_ID, "device_code": d["device_code"],
                "grant_type": "urn:ietf:params:oauth:grant-type:device_code"})
        except (OSError, ValueError):
            continue
        err = tok.get("error")
        if err == "authorization_pending":
            continue
        if err == "slow_down":
            interval = int(tok.get("interval") or interval + 5)
            continue
        if GH_STATE.get("_attempt") is not attempt:
            return
        if err or not tok.get("access_token"):
            GH_STATE.update(step="error", message={"expired_token": "The code ran out. Start again.",
                                                   "access_denied": "Sign-in was cancelled on GitHub."}.get(err, "GitHub said: " + str(tok.get("error_description") or err)))
            return
        try:
            login = github_get("/user", tok["access_token"]).get("login") or "x-access-token"
        except (OSError, ValueError):
            login = "x-access-token"
        try:
            GIT_ROOT.mkdir(parents=True, exist_ok=True)
            if not (GIT_ROOT / ".git").exists():
                git_commit(False)
            credential_helper()
            github_save(tok, login)
        except RuntimeError as e:
            GH_STATE.update(step="error", message=str(e))
            return
        GH_STATE.update(login=login, _token=tok["access_token"])
        github_after_signin()
        return
    if GH_STATE.get("_attempt") is attempt and GH_STATE["step"] == "code":
        GH_STATE.update(step="error", message="The code ran out. Start again.")


def github_after_signin():
    """Signed in: if the app can reach the repository, connect; if not, it needs installing on that repository."""
    try:
        github_after_signin_steps()
    except Exception as err:            # never leave the dialog waiting on "Connecting…"
        GH_STATE.update(step="error", message=f"Git couldn't connect: {err}")


def github_after_signin_steps():
    m = GH_REPO.match(GH_STATE["url"])
    first = GH_STATE["step"] != "install"            # later checks happen quietly while the install page is open
    if first:
        GH_STATE.update(step="checking", message="")
    try:
        github_get(f"/repos/{m.group(1)}/{m.group(2)}", GH_STATE["_token"])
    except urllib.error.HTTPError as err:
        if err.code == 404:
            GH_STATE.update(step="install", installUrl=f"https://github.com/apps/{GITHUB_APP_SLUG}/installations/new" if GITHUB_APP_SLUG else "")
            if first and GH_STATE["installUrl"]:
                webbrowser.open(GH_STATE["installUrl"])
            return
        GH_STATE.update(step="error", message=f"GitHub answered {err.code}. Try again in a moment.")
        return
    except (OSError, ValueError):
        GH_STATE.update(step="error", message="Couldn't reach GitHub. Check the internet connection.")
        return
    GH_STATE.update(step="connecting")
    r = git_connect(GH_STATE["url"])
    GH_STATE.update(step="done" if r.get("ok") else "error", message=r.get("message", ""), got=r.get("got", 0))


def github_signin_action(data):
    action = data.get("action")
    if action == "start":
        return github_signin_start(data.get("url"))
    if action == "recheck" and GH_STATE["step"] == "install" and GH_STATE.get("_token") and not GH_STATE.get("_checking"):
        def check():
            try:
                github_after_signin()
            finally:
                GH_STATE["_checking"] = False
        GH_STATE["_checking"] = True
        threading.Thread(target=check, daemon=True).start()
    elif action == "install" and GH_STATE.get("installUrl"):
        webbrowser.open(GH_STATE["installUrl"])
    elif action == "code" and GH_STATE.get("uri"):
        webbrowser.open(GH_STATE["uri"])
    elif action == "cancel":
        GH_STATE.update(step="", code="", _attempt=None, _token="")
    return github_info()


# ---------------------------------------------------------------- server

class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # pythonw has no console to write to

    def send(self, status, body, content_type="application/json; charset=utf-8", cache="no-store"):
        if not isinstance(body, bytes):
            body = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(body)

    def send_file(self, target):
        kind = ATTACH_TYPES.get(target.suffix.lower(), "application/octet-stream")
        size = target.stat().st_size
        start, end = 0, size - 1
        rng = self.headers.get("Range", "")
        m = re.match(r"bytes=(\d*)-(\d*)$", rng.strip())
        partial = bool(m and (m.group(1) or m.group(2)))
        if partial:
            if m.group(1):
                start = int(m.group(1))
                end = min(int(m.group(2)), size - 1) if m.group(2) else size - 1
            else:
                start = max(0, size - int(m.group(2)))
            if start > end or start >= size:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
        self.send_response(206 if partial else 200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        if partial:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        if kind == "application/octet-stream":
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + urllib.parse.quote(target.name))
            self.send_header("Content-Security-Policy", "default-src 'none'")
        self.end_headers()
        with open(target, "rb") as fh:
            fh.seek(start)
            left = end - start + 1
            while left > 0:
                chunk = fh.read(min(1 << 20, left))
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    return
                left -= len(chunk)

    def host_ok(self):
        if self.headers.get("Host") in ALLOWED_HOSTS:
            return True
        self.send(403, {"error": "Forbidden"})
        return False

    def body(self):
        if self.headers.get("Content-Type", "").split(";")[0] != "application/json":
            raise ValueError("JSON only")
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= MAX_BODY:
            raise ValueError("Bad size")
        data = json.loads(self.rfile.read(length).decode("utf-8"))
        if not isinstance(data, dict):
            raise ValueError("Expected an object")
        return data

    def upload(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        name = q.get("name", [""])[0]
        ext = Path(name).suffix.lower()
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if ext not in ATTACH_TYPES:
            self.send(400, {"error": "That kind of file can't be attached."})
            return
        if not 0 < length <= MAX_UPLOAD:
            self.send(400, {"error": "The file is empty or too big (400 MB at most)."})
            return
        with LOCK:
            ATTACH_DIR.mkdir(parents=True, exist_ok=True)
            target = ATTACH_DIR / free_attachment_name(name)
            tmp = target.with_name(target.name + ".tmp")
            tmp.write_bytes(b"")
        try:
            with open(tmp, "wb") as fh:
                left = length
                while left > 0:
                    chunk = self.rfile.read(min(1 << 20, left))
                    if not chunk:
                        raise OSError("Upload cut short")
                    fh.write(chunk)
                    left -= len(chunk)
            os.replace(tmp, target)
        except OSError:
            tmp.unlink(missing_ok=True)
            self.send(400, {"error": "The upload did not finish."})
            return
        self.send(200, {"file": target.name, "size": length})

    def route(self):
        return urllib.parse.unquote(self.path.split("?")[0])

    def do_GET(self):
        if not self.host_ok():
            return
        path = self.route()
        if path == "/":
            self.send(200, (APP_DIR / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif path == "/guide":
            self.send(200, (APP_DIR / "Guide.html").read_bytes(), "text/html; charset=utf-8")
        elif path == "/api/ping":
            self.send(200, {"app": "whetnotes"})
        elif path.startswith("/vendor/"):
            target = inside(VENDOR_DIR, path[8:])
            kind = STATIC_TYPES.get(target.suffix.lower()) if target else None
            if kind and target.is_file():
                self.send(200, target.read_bytes(), kind, "max-age=86400")
            else:
                self.send(404, {"error": "Not found"})
        elif path.startswith("/attachments/"):
            target = attachment_path(path[13:])
            if target and target.is_file():
                self.send_file(target)
            else:
                self.send(404, {"error": "Not found"})
        elif path == "/api/attachments":
            names = sorted((p.name for p in ATTACH_DIR.glob("*") if p.suffix.lower() in ATTACH_TYPES), key=str.lower) if ATTACH_DIR.is_dir() else []
            self.send(200, {"files": names})
        elif path == "/api/lists":
            with LOCK:
                self.send(200, {"lists": all_lists(), "folders": list_folders(), "folder": str(LIST_DIR)})
        elif path == "/api/notes":
            with LOCK:
                notes, folders, canvases = all_notes()
                self.send(200, {"notes": notes, "folders": folders, "canvases": canvases, "folder": str(NOTES_DIR)})
        elif path == "/api/note-templates":
            with LOCK:
                self.send(200, {"templates": note_templates(), "folder": str(NOTE_TPL_DIR)})
        elif path in ("/api/note-history", "/api/note-version"):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            target = note_path(q.get("file", [""])[0])
            if target is None or not target.exists():
                self.send(404, {"error": "Not found"})
            elif path == "/api/note-history":
                self.send(200, {"versions": history_of(target)})
            else:
                text = version_text(target, q.get("v", [""])[0])
                self.send(200 if text is not None else 404, {"text": text} if text is not None else {"error": "Not found"})
        elif path == "/api/bookmarks":
            with LOCK:
                try:
                    data = json.loads(BOOKMARKS_FILE.read_text(encoding="utf-8"))
                    self.send(200, {"items": data.get("items", []) if isinstance(data, dict) else []})
                except FileNotFoundError:
                    self.send(200, {"items": [], "missing": True})
                except (OSError, ValueError):
                    self.send(200, {"items": []})
        elif path == "/api/vaults":
            self.send(200, {"vaults": vault_list(), "vault": current_vault()})
        elif path == "/api/flashcards":
            with LOCK:
                try:
                    data = json.loads(CARDS_FILE.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    data = {}
                self.send(200, {"cards": data.get("cards", {}) if isinstance(data, dict) else {}})
        elif path == "/api/bib":
            self.send(200, bib_entries())
        elif path == "/api/git":
            self.send(200, git_info())
        elif path == "/api/update":
            self.send(200, update_info())
        elif path == "/api/github-signin":
            self.send(200, github_info())
        elif path == "/api/data-folder":
            self.send(200, data_folder_info())
        elif path == "/api/settings":
            with LOCK:
                self.send(200, read_settings())
        elif path == "/api/themes":
            with LOCK:
                self.send(200, {"themes": theme_list(), "syncFolder": str(theme_dirs()[True])})
        elif path == "/api/fonts":
            self.send(200, {"fonts": installed_fonts()})
        elif path == "/api/notifications":            # reminders waiting for the page to show
            self.send(200, {"notifications": REMINDERS.take()})
        elif path.startswith("/api/files/") and path[11:] in FOLDERS:
            with LOCK:
                folder = FOLDERS[path[11:]]
                self.send(200, {"files": all_lists(folder), "folder": str(folder)})
        elif path == "/api/events":
            with LOCK:
                self.send(200, {"events": calendar_events(), "folder": str(CAL_DIR)})
        elif path in ("/calendar.ics", "/api/calendar.ics"):
            with LOCK:
                body = calendar_feed().encode("utf-8")
            self.send(200, body, "text/calendar; charset=utf-8")
        elif path == "/api/reminder":
            key = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("id", [""])[0]
            rec = REMINDERS.popups.get(key)
            self.send(200 if rec else 404, rec or {"error": "Not found"})
        elif path == "/api/shell":
            self.send(200, {"native": bool(SHELL), "hotkey": SHELL.hotkey_state() if SHELL else None,
                            "feed": f"http://127.0.0.1:{PORT}/calendar.ics", "platform": sys.platform,
                            "notesFolder": str(NOTES_DIR), "listsFolder": str(LIST_DIR), "stateFolder": str(STATE_DIR)})
        else:
            self.send(404, {"error": "Not found"})

    def do_PUT(self):
        if not self.host_ok():
            return
        path = self.route()
        if path == "/api/settings":
            try:
                data = self.body()
            except ValueError as err:
                self.send(400, {"error": str(err)})
                return
            with LOCK:
                settings = read_settings()
                settings.update({k: v for k, v in data.items() if k in DEFAULT_SETTINGS or k in ("miniGeom", "window")})
                write_settings(settings)
            self.send(200, settings)
            return
        if path == "/api/bookmarks":                    # bookmarks (Obsidian's bookmarks.json layout), kept in the notes folder
            data = self.body()
            items = data.get("items") if isinstance(data, dict) else None
            if not isinstance(items, list):
                self.send(400, {"error": "items must be a list"})
                return
            with LOCK:
                NOTES_DIR.mkdir(parents=True, exist_ok=True)
                write_text(BOOKMARKS_FILE, json.dumps({"items": items}, indent=1, ensure_ascii=False))
            self.send(200, {"ok": True})
            return
        if path == "/api/flashcards":                   # review progress for flashcards
            try:
                data = self.body()
                cards = data["cards"]
                if not isinstance(cards, dict):
                    raise ValueError("cards must be an object")
            except (ValueError, KeyError) as err:
                self.send(400, {"error": str(err)})
                return
            with LOCK:
                NOTES_DIR.mkdir(parents=True, exist_ok=True)
                write_text(CARDS_FILE, json.dumps({"cards": cards}, indent=0, ensure_ascii=False))
            self.send(200, {"ok": True})
            return
        # Save a list or note. Refused with 409 if the file changed since the app last read it.
        parts = path.split("/", 3)
        kind = parts[2] if len(parts) == 4 and parts[1] == "api" else None
        if kind == "notes":
            target = note_path(parts[3])
        elif kind == "lists":
            target = list_path(parts[3])
        else:
            target = safe_name(parts[3], FOLDERS[kind]) if kind in FOLDERS and "/" not in parts[3] else None
        if target is None:
            self.send(404, {"error": "Not found"})
            return
        try:
            data = self.body()
            text, base = data["text"], data.get("mtime")
            if not isinstance(text, str):
                raise ValueError("text must be a string")
        except (ValueError, KeyError) as err:
            self.send(400, {"error": str(err)})
            return
        with LOCK:
            if not target.exists():
                self.send(404, {"error": "That file is no longer in the folder."})
                return
            if base != mtime(target):
                self.send(409, {"error": "Changed outside the app"})
                return
            backup_today(target)
            write_text(target, text)
            self.send(200, {"file": note_rel(target) if kind == "notes" else list_rel(target) if kind == "lists" else target.name, "mtime": mtime(target)})

    def do_POST(self):
        if not self.host_ok():
            return
        path = self.route()
        if path == "/api/upload":                       # any attachment, sent as raw bytes (PDFs can be large)
            self.upload()
            return
        try:
            data = self.body()
        except ValueError as err:
            self.send(400, {"error": str(err)})
            return
        if path == "/api/themes":                       # save a theme made in the app
            with LOCK:
                status, out = theme_save(data)
            self.send(status, out)
            return
        if path == "/api/themes-delete":
            with LOCK:
                status, out = theme_delete(data.get("name"))
            self.send(status, out)
            return
        if path == "/api/clip":                         # web clipper: fetch a page and turn it into Markdown
            status, out = clip_page(str(data.get("url") or "").strip())
            self.send(status, out)
            return
        if path == "/api/vaults":
            with LOCK:
                status, out = vault_action(data)
            self.send(status, out)
            return
        if path == "/api/quit":                         # browser mode (Linux, or no pywebview): there is no tray to quit from
            if SHELL:
                self.send(409, {"error": "Quit from the tray or the window"})
                return
            self.send(200, {"ok": True})
            threading.Timer(0.4, os._exit, [0]).start()
            return
        if path == "/api/show":                         # a second launch brings this window back
            if SHELL:
                SHELL.show()
            self.send(200, {"ok": bool(SHELL)})
            return
        if path == "/api/capture":                     # from the quick-add box: the main page adds the item
            if not SHELL:
                self.send(409, {"error": "No window"})
                return
            try:
                result = SHELL.window.evaluate_js(f"window.captureItem ? captureItem({json.dumps(data)}) : null")
            except Exception as err:
                result = {"ok": False, "message": str(err)}
            if (result or {}).get("ok"):
                SHELL.hide_capture()
            self.send(200, result or {"ok": False, "message": "The main window is not ready yet."})
            return
        if path == "/api/capture-hide":
            if SHELL:
                SHELL.hide_capture()
            self.send(200, {"ok": True})
            return
        if path == "/api/remind-action":                # buttons on a reminder pop-up
            rec = REMINDERS.popups.get(str(data.get("id")))
            action = data.get("action")
            if not rec or action not in ("done", "1h", "tomorrow", "nextweek", "open", "close"):
                self.send(404, {"error": "Not found"})
                return
            result = None
            if SHELL and action not in ("close",):
                try:
                    payload = {"file": rec["file"], "text": rec["raw"], "action": action}
                    result = SHELL.window.evaluate_js(f"window.remoteAction ? remoteAction({json.dumps(payload)}) : null")
                    if action == "open":
                        SHELL.show_full()
                except Exception:
                    pass
            if SHELL:
                SHELL.close_popup(rec["id"])
            self.send(200, result or {"ok": True})
            return
        if path == "/api/archive" or path == "/api/unarchive":
            src_dir, dst_dir = (LIST_DIR, ARCHIVE_DIR) if path == "/api/archive" else (ARCHIVE_DIR, LIST_DIR)
            with LOCK:
                source = list_path(data.get("file")) if src_dir == LIST_DIR else safe_name(data.get("file"), src_dir)
                if source is None or not source.exists():
                    self.send(404, {"error": "Not found"})
                    return
                dst_dir.mkdir(parents=True, exist_ok=True)
                new = name_for(source.stem, folder=dst_dir)
                os.replace(source, dst_dir / new)
                self.send(200, {"file": new, "mtime": mtime(dst_dir / new)})
            return
        if path == "/api/show-view":
            if SHELL:
                SHELL.show_view(str(data.get("view") or ""))
            self.send(200, {"ok": bool(SHELL)})
            return
        if path == "/api/list-move":                   # move a checklist into another folder ("" = the top)
            with LOCK:
                source = list_path(data.get("file"))
                if data.get("folder"):
                    name = data.get("folder")
                    dest = list_path(name, is_file=False)
                    if dest is not None and data.get("create"):
                        dest.mkdir(parents=True, exist_ok=True)
                else:
                    dest = LIST_DIR
                if source is None or dest is None or not source.exists() or not dest.is_dir():
                    self.send(404, {"error": "Not found"})
                    return
                if dest != source.parent:
                    new = dest / name_for(source.stem, folder=dest)
                    os.replace(source, new)
                    source = new
                self.send(200, {"file": list_rel(source), "mtime": mtime(source)})
            return
        if path == "/api/list-folder":                 # make, rename or delete (if empty) a folder of checklists
            action = data.get("action")
            with LOCK:
                if action == "create":
                    name = clean_folder_name(data.get("name"))
                    parent = LIST_DIR if not data.get("folder") else list_path(data.get("folder"), is_file=False)
                    if parent is None or not name:
                        self.send(400, {"error": "That name can't be used for a folder."})
                        return
                    (parent / name).mkdir(parents=True, exist_ok=True)
                    self.send(200, {"folder": list_rel(parent / name)})
                    return
                folder = list_path(data.get("folder"), is_file=False)
                if folder is None or not folder.is_dir():
                    self.send(404, {"error": "Not found"})
                    return
                if action == "rename":
                    name = clean_folder_name(data.get("name"))
                    target = folder.parent / name if name else None
                    if target is None or (target.exists() and target.resolve() != folder.resolve()):
                        self.send(409, {"error": "That name can't be used, or is taken."})
                        return
                    os.replace(folder, target)
                    self.send(200, {"folder": list_rel(target)})
                elif action == "delete":
                    if any(p.suffix.lower() == ".md" and "_backups" not in p.parts and "_bin" not in p.parts for p in folder.rglob("*")):
                        self.send(409, {"error": "The folder still has checklists in it. Move them out first."})
                        return
                    shutil.rmtree(folder)
                    self.send(200, {"ok": True})
                else:
                    self.send(400, {"error": "Unknown action"})
            return
        if path == "/api/open-browser":                 # the Mac app prints through the default browser
            target = str(data.get("path") or "/")
            if not target.startswith("/") or target.startswith("//"):
                self.send(400, {"error": "Bad path"})
                return
            webbrowser.open(f"http://127.0.0.1:{PORT}{target}")
            self.send(200, {"ok": True})
            return
        if path in ("/api/open-attachment", "/api/reveal-attachment"):
            target = attachment_path(str(data.get("name") or ""))
            if target is None or not target.is_file():
                self.send(404, {"error": "Not found"})
                return
            self.send(200, {"ok": open_path(target, reveal=path == "/api/reveal-attachment")})
            return
        if path == "/api/download":                     # save a file the page made (Anki deck, export) to Downloads
            name = str(data.get("name") or "")
            try:
                blob = base64.b64decode(data["data"], validate=True) if "data" in data else str(data.get("text", "")).encode("utf-8")
            except (ValueError, TypeError):
                self.send(400, {"error": "Bad data"})
                return
            target = free_download_name(name)
            target.write_bytes(blob)
            if data.get("reveal", True):
                open_path(target, reveal=True)
            self.send(200, {"path": str(target), "name": target.name})
            return
        if path == "/api/export":                       # zip notes (all or one folder) or checklists into Downloads
            import zipfile
            what, sub = data.get("what"), data.get("folder") or ""
            if what == "lists":
                root = LIST_DIR if not sub else list_path(sub, is_file=False)
                label = "Checklists" + (" - " + sub.replace("/", " - ") if sub else "")
            else:
                root = NOTES_DIR if not sub else note_path(sub, is_file=False)
                label = "Notes" + (" - " + sub.replace("/", " - ") if sub else "")
            if root is None or not root.is_dir():
                self.send(404, {"error": "Not found"})
                return
            target = free_download_name(f"{label} {date.today().isoformat()}.zip")
            linked = set()
            with LOCK, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
                count = 0
                for dirpath, dirnames, filenames in os.walk(root):
                    here = Path(dirpath)
                    dirnames[:] = [d for d in dirnames if not d.startswith((".", "_")) and not (here == NOTES_DIR and d.lower() == "attachments")]
                    for fname in filenames:
                        p = here / fname
                        if fname.startswith(".") or p.suffix.lower() not in (".md", ".canvas", ".bib"):
                            continue
                        z.write(p, p.relative_to(root).as_posix())
                        count += 1
                        if what != "lists":
                            try:
                                text = p.read_text(encoding="utf-8-sig")
                            except (OSError, UnicodeDecodeError):
                                continue
                            for m in re.finditer(r"\[\[([^\]|#]+)|\]\(attachments/([^)]+)\)|\"file\":\s*\"([^\"]+)\"", text):
                                linked.add(Path(urllib.parse.unquote(m.group(1) or m.group(2) or m.group(3))).name.strip())
                for name in sorted(linked):
                    a = attachment_path(name)
                    if a and a.is_file():
                        z.write(a, "attachments/" + a.name)
            if data.get("reveal", True):
                open_path(target, reveal=True)
            self.send(200, {"path": str(target), "name": target.name, "count": count})
            return
        if path == "/api/attachment":                  # an image pasted or dropped into a note
            name, raw = data.get("name"), data.get("data")
            ext = Path(str(name or "")).suffix.lower()
            if ext not in IMAGE_TYPES or not isinstance(raw, str):
                self.send(400, {"error": "Images only (png, jpg, gif, webp, bmp)"})
                return
            try:
                blob = base64.b64decode(raw, validate=True)
            except ValueError:
                self.send(400, {"error": "Bad image data"})
                return
            with LOCK:
                ATTACH_DIR.mkdir(parents=True, exist_ok=True)
                candidate = free_attachment_name(name if Path(str(name)).stem.strip() else "Pasted image" + ext)
                (ATTACH_DIR / candidate).write_bytes(blob)
            self.send(200, {"file": candidate})
            return
        if path == "/api/note-move":                   # move a note into another folder ("" = the top)
            with LOCK:
                source = note_path(data.get("file"))
                dest = NOTES_DIR if not data.get("folder") else note_path(data.get("folder"), is_file=False)
                if source is None or dest is None or not source.exists() or not dest.is_dir():
                    self.send(404, {"error": "Not found"})
                    return
                if dest == source.parent:
                    self.send(200, {"file": note_rel(source), "mtime": mtime(source)})
                    return
                new = dest / name_for(source.stem, folder=dest, fallback="Note", ext=source.suffix)
                os.replace(source, new)
                self.send(200, {"file": note_rel(new), "mtime": mtime(new)})
            return
        if path == "/api/note-folder":                 # make, rename or delete a folder of notes
            action = data.get("action")
            with LOCK:
                if action == "create":
                    parent = NOTES_DIR if not data.get("folder") else note_path(data.get("folder"), is_file=False)
                    name = clean_folder_name(data.get("name"))
                    if parent is None or not name:
                        self.send(400, {"error": "That name can't be used for a folder."})
                        return
                    target = parent / name
                    if target.exists():
                        self.send(409, {"error": "There is already a folder with that name."})
                        return
                    target.mkdir(parents=True)
                    self.send(200, {"folder": note_rel(target)})
                    return
                folder = note_path(data.get("folder"), is_file=False)
                if folder is None or not folder.is_dir():
                    self.send(404, {"error": "Not found"})
                    return
                if action == "rename":
                    name = clean_folder_name(data.get("name"))
                    if not name:
                        self.send(400, {"error": "That name can't be used for a folder."})
                        return
                    target = folder.parent / name
                    if target.exists() and target.resolve() != folder.resolve():
                        self.send(409, {"error": "There is already a folder with that name."})
                        return
                    os.replace(folder, target)
                    self.send(200, {"folder": note_rel(target)})
                elif action == "delete":
                    if any(p.suffix.lower() in NOTE_EXTS and "_backups" not in p.parts and "_bin" not in p.parts for p in folder.rglob("*")):
                        self.send(409, {"error": "The folder still has notes in it. Move or delete them first."})
                        return
                    keep = NOTES_DIR / "_backups"
                    for old in folder.rglob("_backups"):
                        keep.mkdir(exist_ok=True)
                        for f in old.iterdir():
                            if f.is_file() and not (keep / f.name).exists():
                                os.replace(f, keep / f.name)
                    shutil.rmtree(folder)
                    self.send(200, {"ok": True})
                else:
                    self.send(400, {"error": "Unknown action"})
            return
        if path == "/api/note-restore":                # put an earlier version back (the current one is kept first)
            with LOCK:
                target = note_path(data.get("file"))
                if target is None or not target.exists():
                    self.send(404, {"error": "Not found"})
                    return
                text = version_text(target, str(data.get("version") or ""))
                if text is None:
                    self.send(404, {"error": "That version has gone."})
                    return
                backups = target.parent / "_backups"
                backups.mkdir(exist_ok=True)
                shutil.copy2(target, backups / f"{target.stem} {datetime.now().strftime('%Y-%m-%d %H%M%S')}{target.suffix}")
                write_text(target, text)
                self.send(200, {"text": text, "mtime": mtime(target)})
            return
        if path == "/api/github-signin":
            self.send(200, github_signin_action(data))
            return
        if path == "/api/update":
            action = data.get("action")
            if action == "check":
                self.send(200, update_check())
            elif action == "install":
                if UPDATE_STATE["busy"]:
                    self.send(409, {"error": "An update is already being installed."})
                    return
                UPDATE_STATE.update(busy=True, error=False, message="Starting the update…")
                threading.Thread(target=update_install, daemon=True).start()
                self.send(200, update_info())
            elif action == "page" and UPDATE_STATE.get("page", "").startswith("https://github.com/"):
                webbrowser.open(UPDATE_STATE["page"])
                self.send(200, {"ok": True})
            else:
                self.send(400, {"error": "Unknown action"})
            return
        if path == "/api/git-commit":
            self.send(200, {**git_commit(bool(data.get("push"))), **git_info()})
            return
        if path == "/api/git-connect" and data.get("action") == "disconnect":
            self.send(200, {**git_disconnect(), "info": git_info()})
            return
        if path in ("/api/git-connect", "/api/git-signin"):
            # Connecting can take minutes (a big repository, a slow line), longer than the window waits for an answer,
            # so it runs on its own and the page asks how it's going.
            if data.get("action") == "status":
                self.send(200, {**CONNECT_JOB, "info": git_info()})
                return
            if CONNECT_JOB["running"]:
                self.send(200, {"pending": True})
                return
            if path == "/api/git-signin":
                job = lambda: git_signin(data.get("url"), data.get("username"), data.get("token"))
            else:
                job = lambda: git_connect(data.get("url"))
            def run():
                try:
                    result = job()
                except Exception as err:
                    result = {"ok": False, "message": f"Git couldn't connect: {err}"}
                CONNECT_JOB.update(running=False, result=result)
            CONNECT_JOB.update(running=True, result=None)
            threading.Thread(target=run, daemon=True).start()
            self.send(200, {"pending": True})
            return
        if path == "/api/data-folder":
            if data.get("action") == "show":
                HERE.mkdir(parents=True, exist_ok=True)
                open_path(HERE)
                self.send(200, {"ok": True})
                return
            status, body = data_folder_action(data)
            self.send(status, body)
            return
        if path == "/api/open-folder" and data.get("kind") == "note-templates":
            note_templates()
            open_path(NOTE_TPL_DIR)
            self.send(200, {"ok": True})
            return
        if path == "/api/notify-test":
            REMINDERS.send("Whetnotes", "Notifications are working. Reminders will look like this.")
            self.send(200, {"ok": True, "native": REMINDERS.native()})
            return
        kind = data.get("kind", "lists")
        if kind not in FOLDERS:
            self.send(400, {"error": "Unknown kind"})
            return
        folder = FOLDERS[kind]
        fallback = FALLBACK_NAMES[kind]
        create_kind = path[5:] if path in ("/api/lists", "/api/notes") else path[11:] if path.startswith("/api/files/") else None
        with LOCK:
            if create_kind in FOLDERS:                      # create
                folder, fallback = FOLDERS[create_kind], FALLBACK_NAMES[create_kind]
                title, text = str(data.get("title") or fallback), data.get("text")
                if not isinstance(text, str):
                    self.send(400, {"error": "text must be a string"})
                    return
                if create_kind == "notes" and data.get("folder"):
                    folder = note_path(data.get("folder"), is_file=False)
                    if folder is None:
                        self.send(400, {"error": "Bad folder"})
                        return
                if create_kind == "lists" and data.get("folder"):
                    folder = list_path(data.get("folder"), is_file=False)
                    if folder is None:
                        self.send(400, {"error": "Bad folder"})
                        return
                folder.mkdir(parents=True, exist_ok=True)
                ext = ".canvas" if create_kind == "notes" and data.get("ext") == "canvas" else ".md"
                target = folder / name_for(title, folder=folder, fallback=fallback, ext=ext)
                write_text(target, text)
                self.send(200, {"file": note_rel(target) if create_kind == "notes" else list_rel(target) if create_kind == "lists" else target.name, "mtime": mtime(target)})
            elif path == "/api/rename" and kind == "notes":
                source = note_path(data.get("file"))
                if source is None or not source.exists():
                    self.send(404, {"error": "Not found"})
                    return
                new = source.parent / name_for(str(data.get("title") or ""), current=source.name, folder=source.parent, fallback=fallback, ext=source.suffix)
                if new.name != source.name:
                    os.replace(source, new)
                self.send(200, {"file": note_rel(new), "mtime": mtime(new)})
            elif path == "/api/delete" and kind == "notes":
                source = note_path(data.get("file"))
                if source is None or not source.exists():
                    self.send(404, {"error": "Not found"})
                    return
                bin_dir = NOTES_DIR / "_bin"
                bin_dir.mkdir(parents=True, exist_ok=True)
                stamp = datetime.now().strftime("%Y-%m-%d %H%M%S")
                where = f" from {source.parent.relative_to(NOTES_DIR).as_posix().replace('/', ' - ')}" if source.parent != NOTES_DIR else ""
                os.replace(source, bin_dir / f"{source.stem}{where} (deleted {stamp}){source.suffix}")
                self.send(200, {"ok": True})
            elif path == "/api/rename":
                source = list_path(data.get("file")) if kind == "lists" else safe_name(data.get("file"), folder)
                if source is None or not source.exists():
                    self.send(404, {"error": "Not found"})
                    return
                where = source.parent
                new = name_for(str(data.get("title") or ""), current=source.name, folder=where, fallback=fallback)
                if new != source.name:
                    os.replace(source, where / new)
                self.send(200, {"file": list_rel(where / new) if kind == "lists" else new, "mtime": mtime(where / new)})
            elif path == "/api/delete":                   # to the bin, not gone
                source = list_path(data.get("file")) if kind == "lists" else safe_name(data.get("file"), folder)
                if source is None or not source.exists():
                    self.send(404, {"error": "Not found"})
                    return
                bin_dir = folder / "_bin"
                bin_dir.mkdir(parents=True, exist_ok=True)
                stamp = datetime.now().strftime("%Y-%m-%d %H%M%S")
                os.replace(source, bin_dir / f"{source.stem} (deleted {stamp}).md")
                self.send(200, {"ok": True})
            elif path == "/api/open-folder":
                folder.mkdir(parents=True, exist_ok=True)
                open_path(folder)
                self.send(200, {"ok": True})
            else:
                self.send(404, {"error": "Not found"})


# ---------------------------------------------------------------- reminders

ITEM_OPEN = re.compile(r"^\s*[-*+]\s+\[ \]\s+(.*)$")
DUE_AT = re.compile(r"(?:^|\s)@(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2}))?(?![\w-])")
WD = r"(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)"
REPEAT_AT = re.compile(r"(?:^|\s)@(?:every\s+(?:other\s+)?(?:day|weekday|week|fortnight|month|year|\d{1,3}\s+(?:days|weeks|months)|"
                       + WD + r"(?:\s*(?:,|and)\s*" + WD + r")*|\d{1,2}(?:st|nd|rd|th))|daily|weekly|monthly|yearly|weekdays|fortnightly)(?![\w-])", re.I)
TAG_WORD = re.compile(r"(^|[\s(])#([A-Za-z][\w-]*)")


def list_title(f):
    for line in f["text"].splitlines():
        if line.startswith("# "):
            return re.sub(r"\s*<!--.*?-->\s*$", "", line[2:]).strip() or Path(f["file"]).stem
    return Path(f["file"]).stem


ITEM_DONE = re.compile(r"^\s*[-*+]\s+\[([xX ])\]\s+(.*)$")


def done_between(start, end, folder=None):
    """Items ticked (or repeating items last done) between two dates, inclusive."""
    n = 0
    for f in all_lists(folder):
        for line in f["text"].splitlines():
            m = ITEM_DONE.match(line)
            c = re.search(r"<!--(.*?)-->\s*$", m.group(2)) if m else None
            if not c:
                continue
            for part in c.group(1).split(";"):
                part = part.strip()
                if (part.startswith("done ") and m.group(1) in "xX") or part.startswith("last "):
                    try:
                        if start <= date.fromisoformat(part.split()[1]) <= end:
                            n += 1
                    except (ValueError, IndexError):
                        pass
    return n


def note_task_files():
    """Notes that have tasks in them, as list-like entries with file 'note:<path>'."""
    out = []
    try:
        notes, _, _ = all_notes()
    except OSError:
        return out
    for n in notes:
        if "- [ ]" in n["text"] or "* [ ]" in n["text"]:
            out.append({"file": "note:" + n["file"], "text": n["text"], "title": Path(n["file"]).stem})
    return out


def due_items(folder=None):
    """Open items with a due date, from the checklists and (unless a folder is given) tasks in notes."""
    out = []
    files = all_lists(folder) + ([] if folder else note_task_files())
    for f in files:
        title = f.get("title") or Path(f["file"]).stem
        for line in f["text"].splitlines():
            if line.startswith("# ") and not f.get("title"):
                title = re.sub(r"\s*<!--.*?-->\s*$", "", line[2:]).strip() or title
                break
        in_code = False
        for line in f["text"].splitlines():
            if line.lstrip().startswith(("```", "~~~")):
                in_code = not in_code
            if in_code:
                continue
            m = ITEM_OPEN.match(line)
            if not m:
                continue
            body = re.sub(r"\s*<!--.*?-->\s*$", "", m.group(1)).strip()
            d = DUE_AT.search(body)
            if not d:
                continue
            try:
                day = date.fromisoformat(d.group(1))
                at = None
                if d.group(2) is not None:
                    h, mi = int(d.group(2)), int(d.group(3))
                    if h < 24 and mi < 60:
                        at = datetime(day.year, day.month, day.day, h, mi)
            except ValueError:
                continue
            text = REPEAT_AT.sub(" ", DUE_AT.sub(" ", body))
            text = re.sub(r"\*\*(.+?)\*\*|`([^`]+)`", lambda x: x.group(1) or x.group(2), text)
            text = re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
            text = re.sub(r"\s+", " ", text).strip() or "(no text)"
            out.append({"list": title, "file": f["file"], "raw": body, "text": text, "date": day, "at": at})
    return out


def clock_time(s, default=(8, 0)):
    try:
        h, m = (int(x) for x in str(s).split(":"))
        return (h, m) if 0 <= h < 24 and 0 <= m < 60 else default
    except ValueError:
        return default


class Reminders:
    """Checks the lists every 30 seconds and sends the morning summary and timed reminders.
    What has been sent is remembered outside OneDrive, so a reminder is never sent twice."""

    def __init__(self):
        self.queue = []
        self.qlock = threading.Lock()
        self.sent_file = STATE_DIR / "notified.json"
        self.sent = self.load()
        self.popups = {}          # reminder pop-ups open now, by id

    def load(self):
        try:
            data = json.loads(self.sent_file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def remember(self, key, now):
        self.sent[key] = now.isoformat(timespec="minutes")
        cutoff = (now.date().toordinal() - 7)
        self.sent = {k: v for k, v in self.sent.items() if date.fromisoformat(v[:10]).toordinal() >= cutoff}
        try:
            STATE_DIR.mkdir(parents=True, exist_ok=True)
            write_text(self.sent_file, json.dumps(self.sent, indent=1, ensure_ascii=False))
        except OSError:
            pass

    def native(self):
        return IS_MAC or (not IS_WIN and bool(shutil.which("notify-send"))) or bool(SHELL and getattr(SHELL, "tray", None) and getattr(SHELL.tray, "HAS_NOTIFICATION", True))

    def send(self, title, message):
        if IS_MAC:                     # Notification Centre, through AppleScript
            try:
                q = lambda v: '"' + str(v).replace("\\", "\\\\").replace('"', '\\"') + '"'
                subprocess.run(["osascript", "-e", f"display notification {q(message[:250])} with title {q(title[:60])}"],
                               capture_output=True, timeout=10)
                return
            except (OSError, subprocess.SubprocessError):
                pass
        if not IS_WIN and not IS_MAC and shutil.which("notify-send"):   # Linux desktops
            try:
                subprocess.run(["notify-send", "-a", "Whetnotes", title[:60], message[:250]], capture_output=True, timeout=10)
                return
            except (OSError, subprocess.SubprocessError):
                pass
        if self.native():
            try:
                SHELL.tray.notify(message[:250], title[:60])
                return
            except Exception:
                pass
        with self.qlock:
            self.queue.append({"title": title, "message": message})
            del self.queue[:-20]

    def take(self):
        with self.qlock:
            out, self.queue = self.queue, []
        return out

    def check(self, now=None):
        """One pass. Returns what was sent, for testing."""
        now = now or datetime.now().replace(second=0, microsecond=0)
        settings = read_settings()
        if not settings.get("notify", True):
            return []
        sent = []
        try:
            items = due_items()
        except OSError:
            return []
        today = now.date()
        h, m = clock_time(settings.get("summaryTime"))
        key = "summary " + today.isoformat()
        if settings.get("notifySummary", True) and (now.hour, now.minute) >= (h, m) and key not in self.sent:
            over = [i for i in items if i["date"] < today]
            due = [i for i in items if i["date"] == today]
            if over or due:
                head = ", ".join(x for x in (f"{len(due)} due today" if due else "", f"{len(over)} overdue" if over else "") if x)
                lines = [(i["at"].strftime("%H:%M ") if i["at"] else "") + i["text"] for i in sorted(due, key=lambda i: i["at"] or now)]
                lines += ["Overdue: " + i["text"] for i in over]
                msg = "\n".join(lines[:4]) + (f"\n…and {len(lines) - 4} more" if len(lines) > 4 else "")
                self.send(f"Whetnotes: {head}", msg)
                sent.append(("summary", head))
            self.remember(key, now)
        try:
            lead = max(0, int(settings.get("notifyLead", 15)))
        except (TypeError, ValueError):
            lead = 15
        for i in items:
            at = i["at"]
            if not at:
                continue
            mins = (at - now).total_seconds() / 60
            if -60 <= mins <= lead:
                key = f"at {at.isoformat(timespec='minutes')} {i['list']} {i['text']}"
                if key in self.sent:
                    continue
                when = "now" if mins <= 0 else f"in {round(mins)} minute{'s' if round(mins) != 1 else ''}"
                if not (settings.get("reminderPopup", True) and self.popup(i, when)):
                    self.send(f"Due {when}: {i['text']}"[:60], f"{i['text']}\n{at.strftime('%H:%M')} · {i['list']}")
                sent.append(("at", i["text"]))
                self.remember(key, now)
        # weekly review, e.g. Friday 15:00
        try:
            rday = int(settings.get("reviewDay", 5))
        except (TypeError, ValueError):
            rday = 5
        rh, rm = clock_time(settings.get("reviewTime"), (15, 0))
        key = "review " + today.isoformat()
        if settings.get("weeklyReview", True) and today.isoweekday() == rday and (now.hour, now.minute) >= (rh, rm) and key not in self.sent:
            monday = date.fromordinal(today.toordinal() - today.weekday())
            ticked = done_between(monday, today)
            over = sum(1 for i in items if i["date"] < today)
            nxt = date.fromordinal(monday.toordinal() + 7)
            coming = sum(1 for i in items if nxt <= i["date"] <= date.fromordinal(nxt.toordinal() + 6))
            msg = f"{ticked} ticked this week · {over} overdue · {coming} due next week"
            self.send("Whetnotes: weekly review", msg + "\nOpen Weekly review from the tray icon to see them.")
            sent.append(("review", msg))
            self.remember(key, now)
        return sent

    def popup(self, item, when):
        """A small note with Done and Snooze buttons. Returns False if it can't be shown."""
        if not (SHELL and getattr(SHELL, "open_popup", None)):
            return False
        rid = f"r{int(time.time() * 1000) % 10**9}{len(self.popups)}"
        self.popups[rid] = {"id": rid, "title": f"Due {when}", "text": item["text"], "list": item["list"],
                            "file": item["file"], "raw": item["raw"],
                            "at": item["at"].strftime("%H:%M") if item["at"] else "", "date": item["date"].isoformat()}
        try:
            SHELL.open_popup(rid)
            return True
        except Exception:
            self.popups.pop(rid, None)
            return False

    def run(self):
        time.sleep(5)          # let the window and tray start first
        while True:
            try:
                self.check()
            except Exception:
                pass
            time.sleep(30)


REMINDERS = Reminders()


# ---------------------------------------------------------------- start with Windows

def startup_shortcut():
    return Path(os.environ.get("APPDATA", "")) / "Microsoft" / "Windows" / "Start Menu" / "Programs" / "Startup" / "Whetnotes.lnk"


def set_start_with_windows(on):
    """Add or remove a shortcut in the Startup folder that opens Whetnotes in the tray."""
    link = startup_shortcut()
    if not on:
        for attempt in range(10):          # antivirus can hold a new shortcut briefly
            try:
                link.unlink(missing_ok=True)
                return True
            except OSError:
                time.sleep(0.3)
        return False
    if link.exists():
        return True
    link.parent.mkdir(parents=True, exist_ok=True)
    if FROZEN:                                     # the packaged app: start Whetnotes.exe itself
        target, args, where = Path(sys.executable), "--tray", Path(sys.executable).parent
    else:
        pythonw = Path(sys.executable).with_name("pythonw.exe")
        target, args, where = pythonw if pythonw.exists() else Path(sys.executable), f'"{Path(__file__).resolve()}" --tray', APP_DIR
    env = dict(os.environ, CL_LNK=str(link), CL_TARGET=str(target), CL_ARGS=args, CL_DIR=str(where))
    script = ("$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:CL_LNK);"
              "$s.TargetPath=$env:CL_TARGET;$s.Arguments=$env:CL_ARGS;$s.WorkingDirectory=$env:CL_DIR;$s.Save()")
    try:
        subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", script], env=env,
                       capture_output=True, timeout=20, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.SubprocessError):
        return False
    return link.exists()


def move_old_shortcut():
    """Swap the old Checklists.lnk (which points at checklists.py) for a Whetnotes one."""
    old = startup_shortcut().with_name("Checklists.lnk")
    if not IS_WIN or not old.exists():
        return
    try:
        old.unlink()
    except OSError:
        return
    if read_settings().get("startWithWindows"):
        set_start_with_windows(True)


# ---------------------------------------------------------------- native window

class Api:
    """Called from the page as window.pywebview.api.<name>()."""

    def __init__(self, shell):
        self._shell = shell

    def state(self):
        return self._shell.state()

    def minimize(self):
        self._shell.window.minimize()

    def toggle_maximize(self):
        self._shell.toggle_maximize()
        return self._shell.state()

    def open_note_window(self, file):
        return open_note_window(self._shell, file)

    def pick_folder(self):
        return pick_folder(self._shell)

    def toggle_fullscreen(self):
        self._shell.fullscreen = not self._shell.fullscreen
        self._shell.window.toggle_fullscreen()
        return self._shell.state()

    def close(self):
        self._shell.close_button()

    def quit(self):
        self._shell.quit()

    def set_mini(self, on):
        self._shell.set_mini(bool(on))
        return self._shell.state()

    def resize(self, width, height):
        self._shell.window.resize(max(300, int(width)), max(320, int(height)))

    def settings_changed(self):
        return self._shell.settings_changed()


class Shell:
    MINI_SIZE = (340, 470)

    def __init__(self, webview, url, hidden):
        self.webview = webview
        self.settings = read_settings()
        self.quitting = False
        self.mini = False
        self.maximized = False
        self.fullscreen = False
        self.full_geom = None
        self.url = url
        self.popups = {}
        self.capture = None
        self.hotkey = None
        self.want_mini = False
        self.mini_lock = threading.Lock()
        geom = self.settings.get("window") or {}
        self.window = webview.create_window(
            "Whetnotes", url, js_api=Api(self), frameless=True, easy_drag=False, text_select=True,
            width=int(geom.get("w", 1400)), height=int(geom.get("h", 950)), x=geom.get("x"), y=geom.get("y"),
            min_size=(300, 320), hidden=hidden,
            background_color=DESK_COLOURS.get(self.settings.get("theme"), "#ddd5c6"))
        self.window.events.closing += self.on_closing
        self.window.events.maximized += lambda *a: self.changed(maximized=True)
        self.window.events.restored += lambda *a: self.changed(maximized=False)
        self.tray = None

    # state shared with the page
    def state(self):
        return {"native": True, "maximized": self.maximized, "fullscreen": self.fullscreen, "mini": self.mini}

    def changed(self, **kw):
        for k, v in kw.items():
            setattr(self, k, v)
        threading.Thread(target=self.push, daemon=True).start()

    def push(self):
        try:
            self.window.evaluate_js(f"window.shellState && shellState({json.dumps(self.state())})")
        except Exception:      # the page may be reloading
            pass

    # window buttons
    def toggle_maximize(self):
        if self.maximized:
            self.window.restore()
            self.maximized = False
        else:
            self.window.maximize()
            self.maximized = True

    def show(self):
        self.window.show()
        self.window.restore() if not self.maximized else None

    def close_button(self):
        if read_settings().get("closeToTray", True) and self.tray:
            self.window.hide()
        else:
            self.quit()

    def on_closing(self, *args):
        """Alt+F4 and the taskbar's Close go to the tray too, unless quitting."""
        if self.quitting or not self.tray or not read_settings().get("closeToTray", True):
            self.remember_window()
            return True
        threading.Timer(0.05, self.window.hide).start()
        return False

    def remember_window(self):
        if self.mini or self.maximized or self.fullscreen:
            geom = self.full_geom
        else:
            try:
                geom = self.get_geom()
            except Exception:
                geom = None
        if geom:
            s = read_settings()
            s["window"] = {k: geom[k] for k in ("x", "y", "w", "h")}
            write_settings(s)

    # exact window rectangles (Win32), so leaving mini returns to the same size and place
    def _hwnd(self):
        if sys.platform != "win32":
            return None
        try:
            return int(self.window.native.Handle.ToInt64())
        except Exception:
            return None

    def get_geom(self):
        w = self.window
        geom = {"x": w.x, "y": w.y, "w": w.width, "h": w.height}
        h = self._hwnd()
        if h:
            import ctypes
            from ctypes import wintypes
            r = wintypes.RECT()
            if ctypes.windll.user32.GetWindowRect(h, ctypes.byref(r)):
                geom["phys"] = [r.left, r.top, r.right - r.left, r.bottom - r.top]
        return geom

    def set_geom(self, geom):
        h = self._hwnd()
        if h and geom.get("phys"):
            import ctypes
            x, y, cw, ch = geom["phys"]
            SWP_NOZORDER, SWP_NOACTIVATE = 0x0004, 0x0010
            if ctypes.windll.user32.SetWindowPos(h, 0, int(x), int(y), int(cw), int(ch), SWP_NOZORDER | SWP_NOACTIVATE):
                return
        self.window.resize(int(geom["w"]), int(geom["h"]))
        self.window.move(int(geom["x"]), int(geom["y"]))

    def set_mini(self, on):
        """Mini on/off. Quick repeated clicks are queued: the window always ends in the last state asked for."""
        self.want_mini = bool(on)
        with self.mini_lock:
            while self.mini != self.want_mini:
                self._enter_mini() if self.want_mini else self._leave_mini()

    def _enter_mini(self):
        w = self.window
        if self.fullscreen:
            w.toggle_fullscreen(); self.fullscreen = False
        if self.maximized:
            w.restore(); self.maximized = False
        self.full_geom = self.get_geom()
        g = read_settings().get("miniGeom")
        if g:
            self.set_geom(g)
        else:
            mw, mh = self.MINI_SIZE
            w.resize(mw, mh)
            w.move(self.full_geom["x"] + self.full_geom["w"] - mw - 40, self.full_geom["y"] + 70)
        w.on_top = bool(read_settings().get("miniOnTop", True))
        self.mini = True

    def _leave_mini(self):
        s = read_settings()
        s["miniGeom"] = self.get_geom()
        write_settings(s)
        self.window.on_top = False
        self.set_geom(self.full_geom or {"x": 100, "y": 60, "w": 1400, "h": 950})
        self.mini = False

    # ---- pop-up windows: reminders and the quick-add box
    def work_area(self):
        """Usable screen area in the window's logical pixels."""
        import ctypes
        from ctypes import wintypes
        r = wintypes.RECT()
        ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(r), 0)   # SPI_GETWORKAREA
        try:
            scale = ctypes.windll.user32.GetDpiForSystem() / 96
        except Exception:
            scale = 1
        aware = True
        try:
            aware = bool(ctypes.windll.user32.IsProcessDPIAware())
        except Exception:
            pass
        k = scale if aware else 1
        return int(r.left / k), int(r.top / k), int(r.right / k), int(r.bottom / k)

    def open_popup(self, rid):
        w, h = 400, 250          # pywebview takes the hidden frame (about 16 x 39) off frameless windows
        left, top, right, bottom = self.work_area()
        n = len(self.popups)
        win = self.webview.create_window(
            "Whetnotes reminder", f"{self.url}?mode=remind&id={rid}", frameless=True, easy_drag=False, on_top=True,
            width=w, height=h, x=right - w - 16, y=bottom - (h + 12) * (n + 1), resizable=False, focus=False,
            background_color="#fff27a")
        self.popups[rid] = win

    def close_popup(self, rid):
        win = self.popups.pop(rid, None)
        REMINDERS.popups.pop(rid, None)
        if win:
            try:
                win.destroy()
            except Exception:
                pass

    def open_capture(self):
        """Show the quick-add box (made once, then hidden and shown again)."""
        left, top, right, bottom = self.work_area()
        w, h = 640, 240
        x, y = left + (right - left - w) // 2, top + (bottom - top) // 4
        if self.capture is None:
            self.capture = self.webview.create_window(
                "Whetnotes quick add", f"{self.url}?mode=capture", frameless=True, easy_drag=False, on_top=True,
                width=w, height=h, x=x, y=y, resizable=False, background_color="#fffdf6")
            self.capture.events.closing += lambda *a: (self.quitting or (threading.Timer(0.05, self.hide_capture).start(), False)[1])
        else:
            try:
                self.capture.evaluate_js("window.popupReset && popupReset()")
            except Exception:
                pass
            self.capture.move(x, y)
            self.capture.show()
        self.focus_window(self.capture)

    def focus_window(self, win):
        """Hotkeys allow the app to take focus; make sure the box gets it."""
        def go():
            for _ in range(20):
                try:
                    h = int(win.native.Handle.ToInt64())
                    import ctypes
                    ctypes.windll.user32.SetForegroundWindow(h)
                    win.evaluate_js("window.popupFocus && popupFocus()")
                    return
                except Exception:
                    time.sleep(0.15)
        threading.Thread(target=go, daemon=True).start()

    def hide_capture(self):
        if self.capture:
            try:
                self.capture.hide()
            except Exception:
                pass

    def hotkey_state(self):
        return {"key": read_settings().get("captureKey"), "ok": self.hotkey.ok if self.hotkey else None}

    def show_view(self, view):
        self.show_full()
        if view:
            try:
                self.window.evaluate_js(f"window.openView && openView({json.dumps(view)})")
            except Exception:
                pass

    def settings_changed(self):
        self.settings = read_settings()
        if self.hotkey:
            self.hotkey.change(self.settings.get("captureKey"))
        if self.mini:
            self.window.on_top = bool(self.settings.get("miniOnTop", True))
        ok = set_start_with_windows(bool(self.settings.get("startWithWindows")))
        return {"startup": ok}

    # tray
    def tray_image(self):
        return whetstone_image(64)

    def start_tray(self):
        try:
            import pystray
        except ImportError:
            return
        menu = pystray.Menu(
            pystray.MenuItem("Open Whetnotes", lambda *a: self.show_full(), default=True),
            pystray.MenuItem("Mini note", lambda *a: self.show_mini()),
            pystray.MenuItem("Quick add…", lambda *a: self.open_capture()),
            pystray.MenuItem("Weekly review", lambda *a: self.show_view("review")),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Quit", lambda *a: self.quit()),
        )
        self.tray = pystray.Icon("Whetnotes", self.tray_image(), "Whetnotes", menu)
        self.tray.run_detached()
        if sys.platform == "win32":
            self.hotkey = Hotkey(self.open_capture)
            self.hotkey.change(read_settings().get("captureKey"))
            self.hotkey.start()

    def show_full(self):
        self.show()
        if self.mini:
            self.window.evaluate_js("window.toggleMini && toggleMini(false)")

    def show_mini(self):
        self.show()
        if not self.mini:
            self.window.evaluate_js("window.toggleMini && toggleMini(true)")

    def quit(self):
        self.quitting = True
        if self.hotkey:
            self.hotkey.stop()
        for rid in list(self.popups):
            self.close_popup(rid)
        if self.capture:
            try:
                self.capture.destroy()
            except Exception:
                pass
        if self.tray:
            try:
                self.tray.stop()
            except Exception:
                pass
        self.remember_window()
        self.window.destroy()


HOTKEYS = {                      # setting value: (modifiers, virtual key)
    "ctrl+alt+space": (0x0002 | 0x0001, 0x20),
    "ctrl+shift+space": (0x0002 | 0x0004, 0x20),
    "ctrl+alt+n": (0x0002 | 0x0001, 0x4E),
    "ctrl+alt+c": (0x0002 | 0x0001, 0x43),
}


class Hotkey(threading.Thread):
    """A Windows-wide shortcut, registered on its own thread with a message loop."""
    WM_HOTKEY, WM_APP = 0x0312, 0x8000

    def __init__(self, callback):
        super().__init__(daemon=True)
        self.callback = callback
        self.key = None
        self.ok = None
        self.tid = None
        self.ready = threading.Event()

    def change(self, key):
        self.key = key if key in HOTKEYS else None
        if self.tid:
            import ctypes
            ctypes.windll.user32.PostThreadMessageW(self.tid, self.WM_APP + 1, 0, 0)

    def stop(self):
        if self.tid:
            import ctypes
            ctypes.windll.user32.PostThreadMessageW(self.tid, 0x0012, 0, 0)    # WM_QUIT

    def register(self):
        import ctypes
        user32 = ctypes.windll.user32
        user32.UnregisterHotKey(None, 1)
        if not self.key:
            self.ok = None
            return
        mods, vk = HOTKEYS[self.key]
        self.ok = bool(user32.RegisterHotKey(None, 1, mods | 0x4000, vk))       # MOD_NOREPEAT

    def run(self):
        import ctypes
        from ctypes import wintypes
        user32 = ctypes.windll.user32
        self.tid = ctypes.windll.kernel32.GetCurrentThreadId()
        msg = wintypes.MSG()
        user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, 0)    # make the message queue
        self.register()
        self.ready.set()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            if msg.message == self.WM_HOTKEY:
                try:
                    self.callback()
                except Exception:
                    pass
            elif msg.message == self.WM_APP + 1:
                self.register()
        user32.UnregisterHotKey(None, 1)


def open_note_window(shell, file):
    """A note in an ordinary window of its own (the page hides everything but the note)."""
    try:
        shell.webview.create_window(f"{Path(str(file)).stem} – Whetnotes", f"{shell.url}?solo={urllib.parse.quote(str(file))}",
                                    width=900, height=900, min_size=(380, 400), text_select=True)
        return True
    except Exception:
        return False


def pick_folder(shell):
    try:
        got = shell.window.create_file_dialog(shell.webview.FOLDER_DIALOG)
    except Exception:
        return None
    return str(got[0]) if got else None


class MacApi:
    """What the page can ask of the Mac window (it has no tray, mini note or custom title bar)."""

    def __init__(self, shell):
        self._shell = shell

    def open_note_window(self, file):
        return open_note_window(self._shell, file)

    def pick_folder(self):
        return pick_folder(self._shell)


class MacShell:
    """On a Mac: one ordinary window (the Mac's own title bar and menus), no tray or mini note.
    Closing the window quits; reminders arrive through Notification Centre."""
    tray = None

    def __init__(self, webview, url):
        st = read_settings()
        geom = st.get("window") or {}
        self.webview = webview
        self.url = url
        self.window = webview.create_window("Whetnotes", url, width=int(geom.get("w", 1300)), height=int(geom.get("h", 860)),
                                            min_size=(420, 420), text_select=True, js_api=MacApi(self),
                                            background_color=DESK_COLOURS.get(st.get("theme"), "#ddd5c6"))
        self.window.events.closing += self.remember

    def remember(self, *args):
        try:
            st = read_settings()
            st["window"] = {"w": int(self.window.width), "h": int(self.window.height)}
            write_settings(st)
        except Exception:
            pass

    def show(self):
        self.window.show()

    def show_full(self):
        self.window.show()

    def show_view(self, view):
        self.window.show()
        if view:
            try:
                self.window.evaluate_js(f"window.openView && openView({json.dumps(view)})")
            except Exception:
                pass

    def hotkey_state(self):
        return None

    def hide_capture(self):
        pass

    def close_popup(self, rid):
        pass


def run_native(url, hidden):
    import webview
    global SHELL
    if not IS_WIN:                        # Mac (and Linux, if pywebview is there): one ordinary window
        SHELL = MacShell(webview, url)
        storage = STATE_DIR / "WebView"
        storage.mkdir(parents=True, exist_ok=True)
        webview.start(private_mode=False, storage_path=str(storage))
        return
    SHELL = Shell(webview, url, hidden)
    storage = STATE_DIR / "WebView"
    storage.mkdir(parents=True, exist_ok=True)
    webview.start(SHELL.start_tray, gui="edgechromium", private_mode=False, storage_path=str(storage))


def native_available():
    try:
        import webview  # noqa: F401
        if IS_WIN:
            import pystray  # noqa: F401
        return True
    except Exception:
        return False


# ---------------------------------------------------------------- start up

def whetstone_image(size=64):
    """The app's icon: a slanted whetstone, coarse half and fine half, with a spark off the edge."""
    import math
    from PIL import Image, ImageDraw
    k = 4                                    # draw large, then shrink, for smooth edges
    S = size * k
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    ang = math.radians(-35)
    cx, cy, w, h = S * .46, S * .6, S * .84, S * .38

    def pt(x, y):
        return (cx + x * math.cos(ang) - y * math.sin(ang), cy + x * math.sin(ang) + y * math.cos(ang))

    ink, line = (40, 36, 30, 255), max(2, int(S * .045))
    d.polygon([pt(-w / 2, -h / 2), pt(0, -h / 2), pt(0, h / 2), pt(-w / 2, h / 2)], fill=(92, 104, 122, 255))   # coarse
    d.polygon([pt(0, -h / 2), pt(w / 2, -h / 2), pt(w / 2, h / 2), pt(0, h / 2)], fill=(190, 200, 212, 255))   # fine
    for i in range(1, 6 if size >= 48 else 1):   # grit dots on the coarse side (too small to see in a 16px icon)
        x = -w / 2 + i * w / 12
        for y in (-h / 4, h / 4):
            px, py = pt(x + (w / 24 if y > 0 else 0), y)
            r = S * .018
            d.ellipse([px - r, py - r, px + r, py + r], fill=(160, 170, 184, 255))
    d.polygon([pt(-w / 2, -h / 2), pt(w / 2, -h / 2), pt(w / 2, h / 2), pt(-w / 2, h / 2)], outline=ink, width=line)
    d.line([pt(0, -h / 2), pt(0, h / 2)], fill=ink, width=line)
    sx, sy = pt(w * .2, -h / 2)              # spark off the fine edge
    for deg, ln in ((-125, .11), (-85, .13), (-45, .11)):
        dx, dy = math.cos(math.radians(deg)), math.sin(math.radians(deg))
        x0, y0 = sx + dx * S * .085, sy + dy * S * .085
        d.line([(x0, y0), (x0 + dx * S * ln, y0 + dy * S * ln)], fill=(226, 154, 20, 255), width=int(line * 1.2))
    return img.resize((size, size), Image.LANCZOS)


def already_running():
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/api/ping", timeout=1) as resp:
            return json.load(resp).get("app")
    except (OSError, ValueError, AttributeError):
        return None


def ask_running_copy_to_show():
    req = urllib.request.Request(f"http://127.0.0.1:{PORT}/api/show", data=b"{}", method="POST",
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=2) as resp:
            return json.load(resp).get("ok")
    except (OSError, ValueError):
        return False


def show_error(message):
    if sys.platform == "win32":
        import ctypes
        ctypes.windll.user32.MessageBoxW(0, message, "Whetnotes", 0x10)
    else:
        print(message, file=sys.stderr)


def open_edge(url):
    """Fallback without pywebview: an Edge window with no tabs or address bar (the default browser on a Mac)."""
    if not IS_WIN:
        webbrowser.open(url)
        return
    for root in (os.environ.get("ProgramFiles(x86)"), os.environ.get("ProgramFiles")):
        edge = Path(root or "") / "Microsoft" / "Edge" / "Application" / "msedge.exe"
        if root and edge.exists():
            try:
                subprocess.Popen([str(edge), f"--app={url}", "--window-size=1400,950"])
                return
            except OSError:
                break
    webbrowser.open(url)


def main():
    url = f"http://127.0.0.1:{PORT}/"
    tray_only = "--tray" in sys.argv
    server_only = "--no-browser" in sys.argv
    start_vault()
    running = already_running()
    if running == "checklists":
        show_error("The old Checklists app is still running.\n\nQuit it from its tray icon (bottom right, by the clock), then open Whetnotes again.")
        return
    if running:
        if not tray_only and not server_only and not ask_running_copy_to_show():
            open_edge(url)
        return
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError as err:
        show_error(f"Could not start on port {PORT}. Something else is using it.\n\n{err}")
        return
    threading.Thread(target=REMINDERS.run, daemon=True).start()
    threading.Thread(target=move_old_shortcut, daemon=True).start()
    threading.Thread(target=git_loop, daemon=True).start()
    threading.Thread(target=update_loop, daemon=True).start()
    if server_only or not native_available():
        if not server_only:
            threading.Timer(0.3, open_edge, [url]).start()
        server.serve_forever()
        return
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        run_native(url, hidden=tray_only)
    except Exception as err:            # e.g. WebView2 missing: fall back to Edge
        if SHELL is None or not SHELL.window:
            open_edge(url)
            server.serve_forever()
            return
        show_error(f"Whetnotes window failed:\n\n{err}")
    server.shutdown()


if __name__ == "__main__":
    main()
