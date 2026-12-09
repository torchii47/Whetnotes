"""Notes and lists on disk: finding, listing, note templates, version history and the bibliography."""
import os
import re
from pathlib import Path
from . import config, fileio, gitsync, prefs
from .config import BAD_CHARS, NOTE_EXTS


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
    target = config.NOTES_DIR.joinpath(*parts)
    try:
        target.resolve().relative_to(config.NOTES_DIR.resolve())
    except (ValueError, OSError):
        return None
    return target


def note_rel(path):
    return path.relative_to(config.NOTES_DIR).as_posix()


def clean_folder_name(name):
    name = BAD_CHARS.sub("", str(name or "")).strip().strip(".").lstrip("_")[:60].strip()
    return None if not name or name.lower() == "attachments" else name


def all_notes():
    """Every note in the notes folder and its sub-folders, plus the list of sub-folders."""
    config.NOTES_DIR.mkdir(parents=True, exist_ok=True)
    notes, folders, canvases = [], [], []
    for dirpath, dirnames, filenames in os.walk(config.NOTES_DIR):
        here = Path(dirpath)
        top = here == config.NOTES_DIR
        dirnames[:] = sorted((d for d in dirnames if not d.startswith((".", "_")) and not (top and d.lower() == "attachments")), key=str.lower)
        if not top:
            folders.append(note_rel(here))
        for name in sorted(filenames, key=str.lower):
            if not name.lower().endswith(NOTE_EXTS) or name.startswith("."):
                continue
            path = here / name
            try:
                entry = {"file": note_rel(path), "text": path.read_text(encoding="utf-8-sig"), "mtime": fileio.mtime(path)}
            except (OSError, UnicodeDecodeError):
                continue
            (canvases if name.lower().endswith(".canvas") else notes).append(entry)
    return notes, folders, canvases


def all_lists(folder=None):
    """Files in a folder. The checklists folder includes its sub-folders (file = 'Work/Plan.md')."""
    folder = folder or config.LIST_DIR
    folder.mkdir(parents=True, exist_ok=True)
    if folder == config.LIST_DIR:
        out = []
        for dirpath, dirnames, filenames in os.walk(config.LIST_DIR):
            dirnames[:] = sorted((d for d in dirnames if not d.startswith((".", "_"))), key=str.lower)
            for name in sorted(filenames, key=str.lower):
                if not name.lower().endswith(".md") or name.startswith("."):
                    continue
                path = Path(dirpath) / name
                try:
                    out.append({"file": fileio.list_rel(path), "text": path.read_text(encoding="utf-8-sig"), "mtime": fileio.mtime(path)})
                except (OSError, UnicodeDecodeError):
                    continue
        return out
    out = []
    for path in sorted(folder.glob("*.md"), key=lambda p: p.name.lower()):
        try:
            out.append({"file": path.name, "text": path.read_text(encoding="utf-8-sig"), "mtime": fileio.mtime(path)})
        except (OSError, UnicodeDecodeError):
            continue
    return out


# ---------------------------------------------------------------- notes: templates, history, references, git

DEFAULT_NOTE_TEMPLATES = {
    "Lecture notes.md": "---\ntags: [lecture]\nmodule: \ndate: {{date}}\n---\n# {{title}}\n\n## Key points\n- \n\n## Questions to follow up\n- [ ] \n\n## Flashcards\nQuestion :: Answer\n\n## Reading\n- \n",
    "Meeting.md": "---\ntags: [meeting]\ndate: {{date}}\n---\n# {{title}}\n\n**Who:** \n\n## Notes\n- \n\n## Actions\n- [ ] \n",
    "Assignment plan.md": "---\ntags: [assignment]\nword-goal: 2000\ndue: \n---\n# {{title}}\n\n## Brief\n\n## Plan\n1. \n\n## Draft\n\n## References\n",
}


def note_templates():
    if not config.NOTE_TPL_DIR.exists():
        config.NOTE_TPL_DIR.mkdir(parents=True)
        for name, text in DEFAULT_NOTE_TEMPLATES.items():
            fileio.write_text(config.NOTE_TPL_DIR / name, text)
    out = []
    for p in sorted(config.NOTE_TPL_DIR.glob("*.md"), key=lambda p: p.name.lower()):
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
    if (config.GIT_ROOT / ".git").exists():
        r = gitsync.git("log", "--format=%H|%ci", "-n", "60", "--", target.relative_to(config.GIT_ROOT).as_posix(), timeout=20)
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
        r = gitsync.git("show", f"{vid[2:]}:{target.relative_to(config.GIT_ROOT).as_posix()}", timeout=20)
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


BIB_CACHE = {}       # path -> ((size, mtime), entries): a big Zotero library isn't read again until it changes


def bib_parse(text, name):
    out = {}
    for m in BIB_ENTRY.finditer(text):
        kind, key = m.group(1).lower(), m.group(2)
        if kind in ("comment", "string", "preamble"):
            continue
        fields, i = {"type": kind, "key": key, "file": name}, m.end()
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
    return out


def bib_sources():
    """The .bib files in use: those in the notes folder, then any chosen in Preferences (e.g. Zotero's Better BibTeX
    export, which Zotero keeps up to date). Returns [(path, where)], where is "notes" or "chosen"."""
    out = [(p, "notes") for p in sorted(config.NOTES_DIR.glob("*.bib"), key=lambda p: p.name.lower())] if config.NOTES_DIR.is_dir() else []
    for raw in prefs.read_settings().get("bibFiles") or []:
        if isinstance(raw, str) and raw.strip():
            out.append((Path(raw).expanduser(), "chosen"))
    return out


def bib_entries():
    """Every entry in the .bib files in use. Later files win when two have the same key."""
    out, files = {}, []
    for p, where in bib_sources():
        info = {"name": p.name, "path": str(p), "where": where, "found": False, "count": 0}
        files.append(info)
        try:
            st = p.stat()
            sig = (st.st_size, st.st_mtime_ns)
            hit = BIB_CACHE.get(str(p))
            if hit and hit[0] == sig:
                entries = hit[1]
            else:
                entries = bib_parse(p.read_text(encoding="utf-8-sig"), p.name)
                BIB_CACHE[str(p)] = (sig, entries)
        except (OSError, UnicodeDecodeError):
            continue
        info.update(found=True, count=len(entries))
        out.update(entries)
    return {"entries": list(out.values()), "files": [f["name"] for f in files if f["found"]], "sources": files,
            "folder": str(config.NOTES_DIR)}


def bib_files_action(data):
    """Add or remove a .bib file used on this computer. Returns (status, body)."""
    settings = prefs.read_settings()
    chosen = [x for x in settings.get("bibFiles") or [] if isinstance(x, str)]
    path = str(data.get("path") or "").strip().strip('"')
    if data.get("action") == "add":
        p = Path(path).expanduser()
        if not path or not p.is_absolute():
            return 400, {"error": "Give the file's full path."}
        if p.suffix.lower() not in (".bib", ".bibtex"):
            return 400, {"error": "Choose a .bib file (in Zotero: Export Library, as Better BibTeX or Better BibLaTeX)."}
        if not p.is_file():
            return 400, {"error": "That file can't be found."}
        if str(p) not in chosen:
            chosen.append(str(p))
    elif data.get("action") == "remove":
        chosen = [x for x in chosen if x != path]
    else:
        return 400, {"error": "Unknown action"}
    settings["bibFiles"] = chosen
    prefs.write_settings(settings)
    return 200, bib_entries()
