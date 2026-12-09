"""Vaults (more than one notes folder) and choosing where the notes are kept."""
import json
import os
import shutil
from pathlib import Path
from . import config, fileio, gitsync, prefs
from .config import BAD_CHARS, FIXED_FOLDERS, FOLDERS, IS_MAC, LOCAL_SETTINGS_FILE, LOCK, STATE_DIR, default_home


# ---------------------------------------------------------------- vaults (more than one notes folder)

def vault_list():
    """The main notes folder first, then any others added on this computer."""
    out = [{"name": "Notes", "path": str(config.MAIN_NOTES_DIR), "main": True}]
    seen = {"notes"}
    for v in prefs.read_settings().get("vaults") or []:
        if isinstance(v, dict) and isinstance(v.get("name"), str) and isinstance(v.get("path"), str) and v["name"].lower() not in seen:
            seen.add(v["name"].lower())
            out.append({"name": v["name"], "path": v["path"], "main": False})
    return out


def current_vault():
    for v in vault_list():
        if Path(v["path"]).resolve() == config.NOTES_DIR.resolve():
            return v["name"]
    return "Notes"


def use_vault(path):
    """Point every notes path at another folder. Lists, templates and calendars stay where they are."""
    config.NOTES_DIR = Path(path)
    config.ATTACH_DIR = config.NOTES_DIR / "attachments"
    config.NOTE_TPL_DIR = config.NOTES_DIR / "_templates"
    config.CARDS_FILE = config.NOTES_DIR / "_flashcards.json"
    config.BOOKMARKS_FILE = config.NOTES_DIR / "_bookmarks.json"
    FOLDERS["notes"] = config.NOTES_DIR


def use_home(path):
    """Point every data path at another folder, while the app is running."""
    config.HERE = Path(path)
    config.LIST_DIR, config.TEMPLATE_DIR, config.CAL_DIR = config.HERE / "checklists", config.HERE / "templates", config.HERE / "calendars"
    config.ARCHIVE_DIR, config.SETTINGS_FILE = config.LIST_DIR / "_archive", config.HERE / "settings.json"
    config.MAIN_NOTES_DIR, config.GIT_ROOT = config.HERE / "notes", config.HERE
    FOLDERS.update(lists=config.LIST_DIR, templates=config.TEMPLATE_DIR, calendars=config.CAL_DIR, archive=config.ARCHIVE_DIR)
    use_vault(config.MAIN_NOTES_DIR)
    gitsync.GIT_STATE.update(last=None, message="", ok=None)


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
    return {**folder_summary(config.HERE), "default": str(default_home()), "chosen": bool(config.CHOSEN_PATH) and not config.CHOSEN_MISSING,
            "missing": config.CHOSEN_MISSING, "fixed": FIXED_FOLDERS}


DATA_ITEMS = ("checklists", "notes", "templates", "calendars", "themes", "vaults", "settings.json", ".git", ".gitignore")


def data_folder_action(data):
    """Check a folder, or start using it (copying the current notes there if asked). Returns (status, body)."""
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
        here = config.HERE.resolve()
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
            local = fileio.read_json(LOCAL_SETTINGS_FILE)
            if action == "default":
                local.pop("dataFolder", None)
            else:
                local["dataFolder"] = str(target)
            local["vault"] = "Notes"
            STATE_DIR.mkdir(parents=True, exist_ok=True)
            fileio.write_text(LOCAL_SETTINGS_FILE, json.dumps(local, indent=1, ensure_ascii=False))
        except (OSError, shutil.Error) as err:
            return 500, {"error": f"Could not use that folder: {err}"}
        config.CHOSEN_PATH, config.CHOSEN_MISSING = ("" if action == "default" else str(target)), ""
        use_home(target)
    return 200, {**data_folder_info(), "copied": copied}


def start_vault():
    want = prefs.read_settings().get("vault")
    for v in vault_list():
        if v["name"] == want and not v["main"] and Path(v["path"]).is_dir():
            use_vault(v["path"])
            return


def vault_action(data):
    """Switch to, make, add or forget a vault. Returns (status, body)."""
    action, name = data.get("action"), str(data.get("name") or "").strip()
    settings = prefs.read_settings()
    extra = [v for v in vault_list() if not v["main"]]
    if action == "switch":
        v = next((v for v in vault_list() if v["name"] == name), None)
        if not v or not Path(v["path"]).is_dir():
            return 404, {"error": "That vault's folder can't be found."}
        use_vault(v["path"])
        settings["vault"] = v["name"]
        prefs.write_settings(settings)
        return 200, {"vault": v["name"]}
    if action in ("create", "add"):
        if not name or BAD_CHARS.search(name) or name.startswith(".") or name.lower() == "notes" or any(v["name"].lower() == name.lower() for v in extra):
            return 400, {"error": "Choose a different name (not Notes, no \\ / : * ? \" < > |)."}
        if action == "create":
            folder = config.MAIN_NOTES_DIR.parent / "vaults" / name
            if folder.exists():
                return 409, {"error": "A folder with that name is already there."}
            folder.mkdir(parents=True)
        else:
            folder = Path(str(data.get("path") or "")).expanduser()
            if not str(data.get("path") or "").strip() or not folder.is_dir():
                return 400, {"error": "That folder doesn't exist."}
        extra.append({"name": name, "path": str(folder.resolve())})
        settings["vaults"] = [{"name": v["name"], "path": v["path"]} for v in extra]
        prefs.write_settings(settings)
        return 200, {"vaults": vault_list()}
    if action == "remove":
        if name == current_vault():
            use_vault(config.MAIN_NOTES_DIR)
            settings["vault"] = "Notes"
        settings["vaults"] = [{"name": v["name"], "path": v["path"]} for v in extra if v["name"] != name]
        prefs.write_settings(settings)
        return 200, {"vaults": vault_list(), "vault": current_vault()}
    return 400, {"error": "Unknown action"}
