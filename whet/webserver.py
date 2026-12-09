"""The local web server the page talks to (127.0.0.1 only)."""
import base64
import json
import os
import re
import shutil
import sys
import threading
import urllib.parse
import webbrowser
from datetime import date, datetime
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from . import anki, calendar, clipper, config, fileio, github, gitsync, library, prefs, reminders, runner, themes, updater, vaults, zotero
from .config import (ALLOWED_HOSTS, APP_DIR, ATTACH_TYPES, CSP, DEFAULT_SETTINGS, FALLBACK_NAMES, FOLDERS, IMAGE_TYPES, LOCK, MAX_BODY, MAX_UPLOAD, NOTE_EXTS, PORT, STATE_DIR, STATIC_TYPES, VENDOR_DIR)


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

    def anki_import(self):
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        name = q.get("name", [""])[0]
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if not 0 < length <= MAX_UPLOAD:
            self.send(400, {"error": "The file is empty or too big (400 MB at most)."})
            return
        data = self.rfile.read(length)
        try:
            with LOCK:
                result = anki.import_file(name, data)
        except anki.AnkiError as err:
            self.send(400, {"error": str(err)})
            return
        self.send(200, result)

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
            config.ATTACH_DIR.mkdir(parents=True, exist_ok=True)
            target = config.ATTACH_DIR / fileio.free_attachment_name(name)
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
            shell = config.SHELL                        # the Linux window asks here whether to come forward
            self.send(200, {"app": "whetnotes", "pid": os.getpid(), "raise": getattr(shell, "raise_count", 0),
                            "view": getattr(shell, "raise_view", "")})
        elif path.startswith(("/js/", "/css/")):          # the page's own scripts and styles
            target = fileio.inside(APP_DIR / path.split("/")[1], path.split("/", 2)[2])
            kind = STATIC_TYPES.get(target.suffix.lower()) if target else None
            if kind and target.is_file():
                self.send(200, target.read_bytes(), kind, "no-cache")   # always the version that came with this copy
            else:
                self.send(404, {"error": "Not found"})
        elif path.startswith("/vendor/"):
            target = fileio.inside(VENDOR_DIR, path[8:])
            kind = STATIC_TYPES.get(target.suffix.lower()) if target else None
            if kind and target.is_file():
                self.send(200, target.read_bytes(), kind, "max-age=86400")
            else:
                self.send(404, {"error": "Not found"})
        elif path.startswith("/attachments/"):
            target = fileio.attachment_path(path[13:])
            if target and target.is_file():
                self.send_file(target)
            else:
                self.send(404, {"error": "Not found"})
        elif path == "/api/attachments":
            names = sorted((p.name for p in config.ATTACH_DIR.glob("*") if p.suffix.lower() in ATTACH_TYPES), key=str.lower) if config.ATTACH_DIR.is_dir() else []
            self.send(200, {"files": names})
        elif path == "/api/lists":
            with LOCK:
                self.send(200, {"lists": library.all_lists(), "folders": fileio.list_folders(), "folder": str(config.LIST_DIR)})
        elif path == "/api/notes":
            with LOCK:
                notes, folders, canvases = library.all_notes()
                self.send(200, {"notes": notes, "folders": folders, "canvases": canvases, "folder": str(config.NOTES_DIR)})
        elif path == "/api/note-templates":
            with LOCK:
                self.send(200, {"templates": library.note_templates(), "folder": str(config.NOTE_TPL_DIR)})
        elif path in ("/api/note-history", "/api/note-version"):
            q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            target = library.note_path(q.get("file", [""])[0])
            if target is None or not target.exists():
                self.send(404, {"error": "Not found"})
            elif path == "/api/note-history":
                self.send(200, {"versions": library.history_of(target)})
            else:
                text = library.version_text(target, q.get("v", [""])[0])
                self.send(200 if text is not None else 404, {"text": text} if text is not None else {"error": "Not found"})
        elif path == "/api/bookmarks":
            with LOCK:
                try:
                    data = json.loads(config.BOOKMARKS_FILE.read_text(encoding="utf-8"))
                    self.send(200, {"items": data.get("items", []) if isinstance(data, dict) else []})
                except FileNotFoundError:
                    self.send(200, {"items": [], "missing": True})
                except (OSError, ValueError):
                    self.send(200, {"items": []})
        elif path == "/api/vaults":
            self.send(200, {"vaults": vaults.vault_list(), "vault": vaults.current_vault()})
        elif path == "/api/flashcards":
            with LOCK:
                try:
                    data = json.loads(config.CARDS_FILE.read_text(encoding="utf-8"))
                except (OSError, ValueError):
                    data = {}
                self.send(200, {"cards": data.get("cards", {}) if isinstance(data, dict) else {}})
        elif path == "/api/bib":
            self.send(200, library.bib_entries())
        elif path == "/api/git":
            self.send(200, gitsync.git_info())
        elif path == "/api/update":
            self.send(200, updater.update_info())
        elif path == "/api/run-langs":                   # which languages code blocks can run here
            self.send(200, {"enabled": runner.enabled(), "languages": runner.languages()})
        elif path == "/api/github-signin":
            self.send(200, github.github_info())
        elif path == "/api/data-folder":
            self.send(200, vaults.data_folder_info())
        elif path == "/api/settings":
            with LOCK:
                self.send(200, prefs.read_settings())
        elif path == "/api/themes":
            with LOCK:
                self.send(200, {"themes": themes.theme_list(), "syncFolder": str(themes.theme_dirs()[True])})
        elif path == "/api/fonts":
            self.send(200, {"fonts": themes.installed_fonts()})
        elif path == "/api/notifications":            # reminders waiting for the page to show
            self.send(200, {"notifications": reminders.REMINDERS.take()})
        elif path.startswith("/api/files/") and path[11:] in FOLDERS:
            with LOCK:
                folder = FOLDERS[path[11:]]
                self.send(200, {"files": library.all_lists(folder), "folder": str(folder)})
        elif path == "/api/events":
            with LOCK:
                self.send(200, {"events": calendar.calendar_events(), "folder": str(config.CAL_DIR)})
        elif path in ("/calendar.ics", "/api/calendar.ics"):
            with LOCK:
                body = calendar.calendar_feed().encode("utf-8")
            self.send(200, body, "text/calendar; charset=utf-8")
        elif path == "/api/reminder":
            key = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query).get("id", [""])[0]
            rec = reminders.REMINDERS.popups.get(key)
            self.send(200 if rec else 404, rec or {"error": "Not found"})
        elif path == "/api/shell":
            self.send(200, {"native": bool(config.SHELL), "hotkey": config.SHELL.hotkey_state() if config.SHELL else None,
                            "feed": f"http://127.0.0.1:{PORT}/calendar.ics", "platform": sys.platform,
                            "notesFolder": str(config.NOTES_DIR), "listsFolder": str(config.LIST_DIR), "stateFolder": str(STATE_DIR)})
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
                settings = prefs.read_settings()
                settings.update({k: v for k, v in data.items() if k in DEFAULT_SETTINGS or k in ("miniGeom", "window")})
                prefs.write_settings(settings)
            hook = getattr(config.SHELL, "settings_saved", None)    # the Mac window: Open at login
            if hook:
                try:
                    settings = {**settings, **(hook(settings) or {})}
                except Exception:
                    pass
            self.send(200, settings)
            return
        if path == "/api/bookmarks":                    # bookmarks (Obsidian's bookmarks.json layout), kept in the notes folder
            data = self.body()
            items = data.get("items") if isinstance(data, dict) else None
            if not isinstance(items, list):
                self.send(400, {"error": "items must be a list"})
                return
            with LOCK:
                config.NOTES_DIR.mkdir(parents=True, exist_ok=True)
                fileio.write_text(config.BOOKMARKS_FILE, json.dumps({"items": items}, indent=1, ensure_ascii=False))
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
                config.NOTES_DIR.mkdir(parents=True, exist_ok=True)
                fileio.write_text(config.CARDS_FILE, json.dumps({"cards": cards}, indent=0, ensure_ascii=False))
            self.send(200, {"ok": True})
            return
        # Save a list or note. Refused with 409 if the file changed since the app last read it.
        parts = path.split("/", 3)
        kind = parts[2] if len(parts) == 4 and parts[1] == "api" else None
        if kind == "notes":
            target = library.note_path(parts[3])
        elif kind == "lists":
            target = fileio.list_path(parts[3])
        else:
            target = fileio.safe_name(parts[3], FOLDERS[kind]) if kind in FOLDERS and "/" not in parts[3] else None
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
            if base != fileio.mtime(target):
                self.send(409, {"error": "Changed outside the app"})
                return
            fileio.backup_today(target)
            fileio.write_text(target, text)
            self.send(200, {"file": library.note_rel(target) if kind == "notes" else fileio.list_rel(target) if kind == "lists" else target.name, "mtime": fileio.mtime(target)})

    def do_POST(self):
        if not self.host_ok():
            return
        path = self.route()
        if path in ("/api/upload", "/api/anki-import"):
            # Raw bytes, so the type must be application/octet-stream: a web page can't send that to this computer
            # without asking first, so another site can't put files here.
            if self.headers.get("Content-Type", "").split(";")[0].strip() != "application/octet-stream":
                self.send(400, {"error": "Send the file as application/octet-stream"})
                return
        if path == "/api/upload":                       # any attachment, sent as raw bytes (PDFs can be large)
            self.upload()
            return
        if path == "/api/anki-import":                  # an Anki deck: becomes notes of flashcards
            self.anki_import()
            return
        try:
            data = self.body()
        except ValueError as err:
            self.send(400, {"error": str(err)})
            return
        if path == "/api/themes":                       # save a theme made in the app
            with LOCK:
                status, out = themes.theme_save(data)
            self.send(status, out)
            return
        if path == "/api/themes-delete":
            with LOCK:
                status, out = themes.theme_delete(data.get("name"))
            self.send(status, out)
            return
        if path == "/api/clip":                         # web clipper: fetch a page and turn it into Markdown
            status, out = clipper.clip_page(str(data.get("url") or "").strip())
            self.send(status, out)
            return
        if path == "/api/vaults":
            with LOCK:
                status, out = vaults.vault_action(data)
            self.send(status, out)
            return
        if path == "/api/quit":                         # browser mode (Linux, or no pywebview): there is no tray to quit from
            if config.SHELL and not getattr(config.SHELL, "page_quit", False):
                self.send(409, {"error": "Quit from the tray or the window"})
                return
            if hasattr(config.SHELL, "close"):         # the Linux window closes with it
                config.SHELL.close()
            self.send(200, {"ok": True})
            threading.Timer(0.4, os._exit, [0]).start()
            return
        if path == "/api/show":                         # a second launch brings this window back
            if config.SHELL:
                config.SHELL.show()
            self.send(200, {"ok": bool(config.SHELL)})
            return
        if path == "/api/capture":                     # from the quick-add box: the main page adds the item
            if not config.SHELL:
                self.send(409, {"error": "No window"})
                return
            try:
                result = config.SHELL.window.evaluate_js(f"window.captureItem ? captureItem({json.dumps(data)}) : null")
            except Exception as err:
                result = {"ok": False, "message": str(err)}
            if (result or {}).get("ok"):
                config.SHELL.hide_capture()
            self.send(200, result or {"ok": False, "message": "The main window is not ready yet."})
            return
        if path == "/api/capture-hide":
            if config.SHELL:
                config.SHELL.hide_capture()
            self.send(200, {"ok": True})
            return
        if path == "/api/remind-action":                # buttons on a reminder pop-up
            rec = reminders.REMINDERS.popups.get(str(data.get("id")))
            action = data.get("action")
            if not rec or action not in ("done", "1h", "tomorrow", "nextweek", "open", "close"):
                self.send(404, {"error": "Not found"})
                return
            result = None
            if config.SHELL and action not in ("close",):
                try:
                    payload = {"file": rec["file"], "text": rec["raw"], "action": action}
                    result = config.SHELL.window.evaluate_js(f"window.remoteAction ? remoteAction({json.dumps(payload)}) : null")
                    if action == "open":
                        config.SHELL.show_full()
                except Exception:
                    pass
            if config.SHELL:
                config.SHELL.close_popup(rec["id"])
            self.send(200, result or {"ok": True})
            return
        if path == "/api/archive" or path == "/api/unarchive":
            src_dir, dst_dir = (config.LIST_DIR, config.ARCHIVE_DIR) if path == "/api/archive" else (config.ARCHIVE_DIR, config.LIST_DIR)
            with LOCK:
                source = fileio.list_path(data.get("file")) if src_dir == config.LIST_DIR else fileio.safe_name(data.get("file"), src_dir)
                if source is None or not source.exists():
                    self.send(404, {"error": "Not found"})
                    return
                dst_dir.mkdir(parents=True, exist_ok=True)
                new = fileio.name_for(source.stem, folder=dst_dir)
                os.replace(source, dst_dir / new)
                self.send(200, {"file": new, "mtime": fileio.mtime(dst_dir / new)})
            return
        if path == "/api/show-view":
            if config.SHELL:
                config.SHELL.show_view(str(data.get("view") or ""))
            self.send(200, {"ok": bool(config.SHELL)})
            return
        if path == "/api/list-move":                   # move a checklist into another folder ("" = the top)
            with LOCK:
                source = fileio.list_path(data.get("file"))
                if data.get("folder"):
                    name = data.get("folder")
                    dest = fileio.list_path(name, is_file=False)
                    if dest is not None and data.get("create"):
                        dest.mkdir(parents=True, exist_ok=True)
                else:
                    dest = config.LIST_DIR
                if source is None or dest is None or not source.exists() or not dest.is_dir():
                    self.send(404, {"error": "Not found"})
                    return
                if dest != source.parent:
                    new = dest / fileio.name_for(source.stem, folder=dest)
                    os.replace(source, new)
                    source = new
                self.send(200, {"file": fileio.list_rel(source), "mtime": fileio.mtime(source)})
            return
        if path == "/api/list-folder":                 # make, rename or delete (if empty) a folder of checklists
            action = data.get("action")
            with LOCK:
                if action == "create":
                    name = library.clean_folder_name(data.get("name"))
                    parent = config.LIST_DIR if not data.get("folder") else fileio.list_path(data.get("folder"), is_file=False)
                    if parent is None or not name:
                        self.send(400, {"error": "That name can't be used for a folder."})
                        return
                    (parent / name).mkdir(parents=True, exist_ok=True)
                    self.send(200, {"folder": fileio.list_rel(parent / name)})
                    return
                folder = fileio.list_path(data.get("folder"), is_file=False)
                if folder is None or not folder.is_dir():
                    self.send(404, {"error": "Not found"})
                    return
                if action == "rename":
                    name = library.clean_folder_name(data.get("name"))
                    target = folder.parent / name if name else None
                    if target is None or (target.exists() and target.resolve() != folder.resolve()):
                        self.send(409, {"error": "That name can't be used, or is taken."})
                        return
                    os.replace(folder, target)
                    self.send(200, {"folder": fileio.list_rel(target)})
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
            target = fileio.attachment_path(str(data.get("name") or ""))
            if target is None or not target.is_file():
                self.send(404, {"error": "Not found"})
                return
            self.send(200, {"ok": fileio.open_path(target, reveal=path == "/api/reveal-attachment")})
            return
        if path == "/api/download":                     # save a file the page made (Anki deck, export) to Downloads
            name = str(data.get("name") or "")
            try:
                blob = base64.b64decode(data["data"], validate=True) if "data" in data else str(data.get("text", "")).encode("utf-8")
            except (ValueError, TypeError):
                self.send(400, {"error": "Bad data"})
                return
            target = fileio.free_download_name(name)
            target.write_bytes(blob)
            if data.get("reveal", True):
                fileio.open_path(target, reveal=True)
            self.send(200, {"path": str(target), "name": target.name})
            return
        if path == "/api/export":                       # zip notes (all or one folder) or checklists into Downloads
            import zipfile
            what, sub = data.get("what"), data.get("folder") or ""
            if what == "lists":
                root = config.LIST_DIR if not sub else fileio.list_path(sub, is_file=False)
                label = "Checklists" + (" - " + sub.replace("/", " - ") if sub else "")
            else:
                root = config.NOTES_DIR if not sub else library.note_path(sub, is_file=False)
                label = "Notes" + (" - " + sub.replace("/", " - ") if sub else "")
            if root is None or not root.is_dir():
                self.send(404, {"error": "Not found"})
                return
            target = fileio.free_download_name(f"{label} {date.today().isoformat()}.zip")
            linked = set()
            with LOCK, zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as z:
                count = 0
                for dirpath, dirnames, filenames in os.walk(root):
                    here = Path(dirpath)
                    dirnames[:] = [d for d in dirnames if not d.startswith((".", "_")) and not (here == config.NOTES_DIR and d.lower() == "attachments")]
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
                    a = fileio.attachment_path(name)
                    if a and a.is_file():
                        z.write(a, "attachments/" + a.name)
            if data.get("reveal", True):
                fileio.open_path(target, reveal=True)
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
                config.ATTACH_DIR.mkdir(parents=True, exist_ok=True)
                candidate = fileio.free_attachment_name(name if Path(str(name)).stem.strip() else "Pasted image" + ext)
                (config.ATTACH_DIR / candidate).write_bytes(blob)
            self.send(200, {"file": candidate})
            return
        if path == "/api/note-move":                   # move a note into another folder ("" = the top)
            with LOCK:
                source = library.note_path(data.get("file"))
                dest = config.NOTES_DIR if not data.get("folder") else library.note_path(data.get("folder"), is_file=False)
                if source is None or dest is None or not source.exists() or not dest.is_dir():
                    self.send(404, {"error": "Not found"})
                    return
                if dest == source.parent:
                    self.send(200, {"file": library.note_rel(source), "mtime": fileio.mtime(source)})
                    return
                new = dest / fileio.name_for(source.stem, folder=dest, fallback="Note", ext=source.suffix)
                os.replace(source, new)
                self.send(200, {"file": library.note_rel(new), "mtime": fileio.mtime(new)})
            return
        if path == "/api/note-folder":                 # make, rename or delete a folder of notes
            action = data.get("action")
            with LOCK:
                if action == "create":
                    parent = config.NOTES_DIR if not data.get("folder") else library.note_path(data.get("folder"), is_file=False)
                    name = library.clean_folder_name(data.get("name"))
                    if parent is None or not name:
                        self.send(400, {"error": "That name can't be used for a folder."})
                        return
                    target = parent / name
                    if target.exists():
                        self.send(409, {"error": "There is already a folder with that name."})
                        return
                    target.mkdir(parents=True)
                    self.send(200, {"folder": library.note_rel(target)})
                    return
                folder = library.note_path(data.get("folder"), is_file=False)
                if folder is None or not folder.is_dir():
                    self.send(404, {"error": "Not found"})
                    return
                if action == "rename":
                    name = library.clean_folder_name(data.get("name"))
                    if not name:
                        self.send(400, {"error": "That name can't be used for a folder."})
                        return
                    target = folder.parent / name
                    if target.exists() and target.resolve() != folder.resolve():
                        self.send(409, {"error": "There is already a folder with that name."})
                        return
                    os.replace(folder, target)
                    self.send(200, {"folder": library.note_rel(target)})
                elif action == "delete":
                    if any(p.suffix.lower() in NOTE_EXTS and "_backups" not in p.parts and "_bin" not in p.parts for p in folder.rglob("*")):
                        self.send(409, {"error": "The folder still has notes in it. Move or delete them first."})
                        return
                    keep = config.NOTES_DIR / "_backups"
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
                target = library.note_path(data.get("file"))
                if target is None or not target.exists():
                    self.send(404, {"error": "Not found"})
                    return
                text = library.version_text(target, str(data.get("version") or ""))
                if text is None:
                    self.send(404, {"error": "That version has gone."})
                    return
                backups = target.parent / "_backups"
                backups.mkdir(exist_ok=True)
                shutil.copy2(target, backups / f"{target.stem} {datetime.now().strftime('%Y-%m-%d %H%M%S')}{target.suffix}")
                fileio.write_text(target, text)
                self.send(200, {"text": text, "mtime": fileio.mtime(target)})
            return
        if path == "/api/github-signin":
            self.send(200, github.github_signin_action(data))
            return
        if path == "/api/bib-files":                    # .bib files used on this computer (e.g. Zotero's)
            status, out = library.bib_files_action(data)
            self.send(status, out)
            return
        if path == "/api/zotero":                       # Zotero's citation picker (Better BibTeX)
            if data.get("action") == "pick":
                zotero.pick()
            elif data.get("action") == "probe":
                self.send(200, {"ready": zotero.ready()})
                return
            self.send(200, dict(zotero.JOB))
            return
        if path == "/api/run":                          # run a code block (only when turned on, on this computer)
            action = data.get("action")
            if action == "start":
                if not runner.enabled():
                    self.send(403, {"error": "Running code is turned off. Turn it on in Preferences > Running code."})
                    return
                try:
                    job = runner.start(data.get("lang"), data.get("code"), prefs.read_settings().get("codeTimeout", 30))
                except ValueError as err:
                    self.send(400, {"error": str(err)})
                    return
                self.send(200, job.info())
                return
            job = runner.JOBS.get(str(data.get("id") or ""))
            if not job:
                self.send(404, {"error": "That run has finished and gone."})
                return
            if action == "stop":
                job.stop()
            self.send(200, job.info(int(data.get("since") or 0)))
            return
        if path == "/api/update":
            action = data.get("action")
            if action == "check":
                self.send(200, updater.update_check())
            elif action == "install":
                if updater.UPDATE_STATE["busy"]:
                    self.send(409, {"error": "An update is already being installed."})
                    return
                updater.UPDATE_STATE.update(busy=True, error=False, message="Starting the update…")
                threading.Thread(target=updater.update_install, daemon=True).start()
                self.send(200, updater.update_info())
            elif action == "page" and updater.UPDATE_STATE.get("page", "").startswith("https://github.com/"):
                webbrowser.open(updater.UPDATE_STATE["page"])
                self.send(200, {"ok": True})
            else:
                self.send(400, {"error": "Unknown action"})
            return
        if path == "/api/git-commit":
            self.send(200, {**gitsync.git_commit(bool(data.get("push"))), **gitsync.git_info()})
            return
        if path == "/api/git-connect" and data.get("action") == "disconnect":
            self.send(200, {**gitsync.git_disconnect(), "info": gitsync.git_info()})
            return
        if path in ("/api/git-connect", "/api/git-signin"):
            # Connecting can take minutes (a big repository, a slow line), longer than the window waits for an answer,
            # so it runs on its own and the page asks how it's going.
            if data.get("action") == "status":
                self.send(200, {**gitsync.CONNECT_JOB, "info": gitsync.git_info()})
                return
            if gitsync.CONNECT_JOB["running"]:
                self.send(200, {"pending": True})
                return
            if path == "/api/git-signin":
                job = lambda: gitsync.git_signin(data.get("url"), data.get("username"), data.get("token"))
            else:
                job = lambda: gitsync.git_connect(data.get("url"))
            def run():
                try:
                    result = job()
                except Exception as err:
                    result = {"ok": False, "message": f"Git couldn't connect: {err}"}
                gitsync.CONNECT_JOB.update(running=False, result=result)
            gitsync.CONNECT_JOB.update(running=True, result=None)
            threading.Thread(target=run, daemon=True).start()
            self.send(200, {"pending": True})
            return
        if path == "/api/data-folder":
            if data.get("action") == "show":
                config.HERE.mkdir(parents=True, exist_ok=True)
                fileio.open_path(config.HERE)
                self.send(200, {"ok": True})
                return
            status, body = vaults.data_folder_action(data)
            self.send(status, body)
            return
        if path == "/api/open-folder" and data.get("kind") == "note-templates":
            library.note_templates()
            fileio.open_path(config.NOTE_TPL_DIR)
            self.send(200, {"ok": True})
            return
        if path == "/api/notify-test":
            reminders.REMINDERS.send("Whetnotes", "Notifications are working. Reminders will look like this.")
            self.send(200, {"ok": True, "native": reminders.REMINDERS.native()})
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
                    folder = library.note_path(data.get("folder"), is_file=False)
                    if folder is None:
                        self.send(400, {"error": "Bad folder"})
                        return
                if create_kind == "lists" and data.get("folder"):
                    folder = fileio.list_path(data.get("folder"), is_file=False)
                    if folder is None:
                        self.send(400, {"error": "Bad folder"})
                        return
                folder.mkdir(parents=True, exist_ok=True)
                ext = ".canvas" if create_kind == "notes" and data.get("ext") == "canvas" else ".md"
                target = folder / fileio.name_for(title, folder=folder, fallback=fallback, ext=ext)
                fileio.write_text(target, text)
                self.send(200, {"file": library.note_rel(target) if create_kind == "notes" else fileio.list_rel(target) if create_kind == "lists" else target.name, "mtime": fileio.mtime(target)})
            elif path == "/api/rename" and kind == "notes":
                source = library.note_path(data.get("file"))
                if source is None or not source.exists():
                    self.send(404, {"error": "Not found"})
                    return
                new = source.parent / fileio.name_for(str(data.get("title") or ""), current=source.name, folder=source.parent, fallback=fallback, ext=source.suffix)
                if new.name != source.name:
                    os.replace(source, new)
                self.send(200, {"file": library.note_rel(new), "mtime": fileio.mtime(new)})
            elif path == "/api/delete" and kind == "notes":
                source = library.note_path(data.get("file"))
                if source is None or not source.exists():
                    self.send(404, {"error": "Not found"})
                    return
                bin_dir = config.NOTES_DIR / "_bin"
                bin_dir.mkdir(parents=True, exist_ok=True)
                stamp = datetime.now().strftime("%Y-%m-%d %H%M%S")
                where = f" from {source.parent.relative_to(config.NOTES_DIR).as_posix().replace('/', ' - ')}" if source.parent != config.NOTES_DIR else ""
                os.replace(source, bin_dir / f"{source.stem}{where} (deleted {stamp}){source.suffix}")
                self.send(200, {"ok": True})
            elif path == "/api/rename":
                source = fileio.list_path(data.get("file")) if kind == "lists" else fileio.safe_name(data.get("file"), folder)
                if source is None or not source.exists():
                    self.send(404, {"error": "Not found"})
                    return
                where = source.parent
                new = fileio.name_for(str(data.get("title") or ""), current=source.name, folder=where, fallback=fallback)
                if new != source.name:
                    os.replace(source, where / new)
                self.send(200, {"file": fileio.list_rel(where / new) if kind == "lists" else new, "mtime": fileio.mtime(where / new)})
            elif path == "/api/delete":                   # to the bin, not gone
                source = fileio.list_path(data.get("file")) if kind == "lists" else fileio.safe_name(data.get("file"), folder)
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
                fileio.open_path(folder)
                self.send(200, {"ok": True})
            else:
                self.send(404, {"error": "Not found"})
