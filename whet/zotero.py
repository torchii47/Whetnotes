"""Zotero, through the Better BibTeX add-on: open Zotero's own citation picker and get back what was chosen.
Zotero has to be running, with Better BibTeX installed (retorque.re/zotero-better-bibtex). Only this computer's
Zotero is asked, at 127.0.0.1."""
import threading
import urllib.error
import urllib.request

CAYW = "http://127.0.0.1:23119/better-bibtex/cayw"
JOB = {"running": False, "result": None}


def ask(query, timeout):
    req = urllib.request.Request(f"{CAYW}?{query}", headers={"User-Agent": "Whetnotes"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", "replace").strip()


def ready():
    """Is Zotero open with Better BibTeX?"""
    try:
        return ask("probe=true", 2) == "ready"
    except (OSError, ValueError):
        return False


def pick():
    """Start Zotero's picker. The result ("[@key1; @key2]", or "" if cancelled) arrives in JOB."""
    if JOB["running"]:
        return
    if not ready():
        JOB.update(running=False, result={"ok": False, "message": "Zotero isn't open, or Better BibTeX isn't installed in it. "
                                                                    "Open Zotero (with Better BibTeX) and try again."})
        return

    def run():
        try:
            text = ask("format=pandoc&brackets=1", 600)
            JOB["result"] = {"ok": True, "text": text}
        except (OSError, ValueError) as err:
            JOB["result"] = {"ok": False, "message": f"Zotero didn't answer: {err}"}
        finally:
            JOB["running"] = False
    JOB.update(running=True, result=None)
    threading.Thread(target=run, daemon=True).start()
