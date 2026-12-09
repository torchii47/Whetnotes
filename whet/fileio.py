"""Small file helpers used everywhere: safe names, paths inside folders, writing without half-written files, backups."""
import json
import os
import re
import shutil
import subprocess
import time
from datetime import date
from pathlib import Path
from . import config
from .config import ATTACH_TYPES, BAD_CHARS, IS_MAC, IS_WIN, KEEP_BACKUPS


# ---------------------------------------------------------------- files

def safe_name(name, folder=None):
    """Return the path of a file in the folder, or None if the name is not a plain .md file name."""
    if not isinstance(name, str) or not name.lower().endswith(".md"):
        return None
    if name != Path(name).name or name.startswith(".") or BAD_CHARS.search(name):
        return None
    return (folder or config.LIST_DIR) / name


def name_for(title, current=None, folder=None, fallback="Checklist", ext=".md"):
    """A free file name made from a title. 'current' is the file being renamed, if any."""
    folder = folder or config.LIST_DIR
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
    return config.ATTACH_DIR / name


def free_attachment_name(name):
    ext = Path(str(name)).suffix.lower()
    stem = BAD_CHARS.sub("", Path(str(name)).stem).replace("[", "").replace("]", "").replace("#", "").replace("|", "").strip(" .")[:60] or "Attachment"
    candidate, n = f"{stem}{ext}", 2
    while (config.ATTACH_DIR / candidate).exists():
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
    target = config.LIST_DIR.joinpath(*parts)
    try:
        target.resolve().relative_to(config.LIST_DIR.resolve())
    except (ValueError, OSError):
        return None
    return target


def list_rel(path):
    return path.relative_to(config.LIST_DIR).as_posix()


def list_folders():
    config.LIST_DIR.mkdir(parents=True, exist_ok=True)
    out = []
    for dirpath, dirnames, _ in os.walk(config.LIST_DIR):
        dirnames[:] = sorted((d for d in dirnames if not d.startswith((".", "_"))), key=str.lower)
        if Path(dirpath) != config.LIST_DIR:
            out.append(list_rel(Path(dirpath)))
    return out


def mtime(path):
    return str(path.stat().st_mtime_ns)


def write_text(path, text):
    """Write to a temp file, then swap it in, so a crash can't leave half a file."""
    try:
        before = path.stat().st_mtime_ns
    except OSError:
        before = None
    tmp = path.with_name(path.name + ".tmp")
    with open(tmp, "w", encoding="utf-8", newline="\n") as f:   # (Path.write_text has no newline= before Python 3.10)
        f.write(text)
    for attempt in range(10):  # OneDrive can hold the file briefly while syncing
        try:
            os.replace(tmp, path)
            break
        except PermissionError:
            if attempt == 9:
                raise
            time.sleep(0.3)
    if before is not None:
        newer_than(path, before)


def newer_than(path, before):
    """The page spots a file changed elsewhere by its modified time (see mtime), but file systems only update it every
    few milliseconds (every second on some), so two quick saves could look the same. Make sure each save moves it on."""
    for step in (1_000, 1_000_000_000, 2_000_000_000):     # a microsecond; then a second or two for coarse file systems
        try:
            st = path.stat()
            if st.st_mtime_ns > before:
                return
            os.utime(path, ns=(st.st_atime_ns, before + step))
        except OSError:
            return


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


def read_json(path):
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}
