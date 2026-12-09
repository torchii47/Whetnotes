"""The native window, on any system: which kind to open, plus helpers both kinds use."""
import urllib.parse
from pathlib import Path
from . import config, mac, win
from .config import FROZEN, IS_MAC, IS_WIN, STATE_DIR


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


def pick_file(shell, kinds=("BibTeX (*.bib;*.bibtex)", "All files (*.*)")):
    try:
        got = shell.window.create_file_dialog(shell.webview.OPEN_DIALOG, file_types=tuple(kinds))
    except Exception:
        return None
    return str(got[0]) if got else None


def run_native(url, hidden):
    if IS_MAC:
        mac.mac_name_app()                    # before the window library starts
    import webview
    if not IS_WIN:                        # Mac (and Linux, if pywebview is there): one ordinary window
        config.SHELL = mac.MacShell(webview, url, hidden=hidden and IS_MAC)
        storage = STATE_DIR / "WebView"
        storage.mkdir(parents=True, exist_ok=True)
        if IS_MAC:
            config.SHELL.keep_running = mac.mac_patch_app()
            if not FROZEN:                # the packaged app has its own icon; run from the code, Python's would show
                try:
                    import AppKit
                    AppKit.NSApplication.sharedApplication().setApplicationIconImage_(mac.mac_icon(512))
                except Exception:
                    pass
            webview.start(mac.mac_status_item, config.SHELL, private_mode=False, storage_path=str(storage))
        else:
            webview.start(private_mode=False, storage_path=str(storage))
        return
    config.SHELL = win.Shell(webview, url, hidden)
    storage = STATE_DIR / "WebView"
    storage.mkdir(parents=True, exist_ok=True)
    webview.start(config.SHELL.start_tray, gui="edgechromium", private_mode=False, storage_path=str(storage))


def native_available():
    try:
        import webview  # noqa: F401
        if IS_WIN:
            import pystray  # noqa: F401
        return True
    except Exception:
        return False
