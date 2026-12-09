"""Linux: a window of Whetnotes' own, using the computer's web engine (WebKitGTK), plus open at login.

The window is whet/linux_window.py, run by the computer's own Python (it has GTK through python3-gi, which most
Linux desktops include), so the download stays small. Without WebKitGTK, Whetnotes opens in a Chrome or Chromium
app window if there is one, and otherwise in the browser."""
import os
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

from . import updater
from .config import APP_DIR, FROZEN, PORT

PROBE = ("import gi; gi.require_version('Gtk', '3.0')\n"
         "try:\n gi.require_version('WebKit2', '4.1')\n"
         "except ValueError:\n gi.require_version('WebKit2', '4.0')\n"
         "from gi.repository import Gtk, WebKit2")
CHROMES = ("google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser",
           "microsoft-edge", "microsoft-edge-stable", "vivaldi")
AUTOSTART = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config") / "autostart" / "whetnotes.desktop"
_AVAILABLE = None


def system_python():
    """The computer's own Python 3 (not the one inside the packaged app)."""
    for p in ("/usr/bin/python3", "/usr/local/bin/python3", shutil.which("python3", path="/usr/bin:/bin:/usr/local/bin")):
        if p and os.path.isfile(p) and os.access(p, os.X_OK) and Path(p).resolve() != Path(sys.executable).resolve():
            return p
    return None if FROZEN else sys.executable


def has_display():
    return bool(os.environ.get("DISPLAY") or os.environ.get("WAYLAND_DISPLAY"))


def available():
    """Can this computer show Whetnotes' own window (a desktop, and GTK with WebKitGTK for its Python)?"""
    global _AVAILABLE
    if _AVAILABLE is None:
        py = system_python()
        _AVAILABLE = False
        if py and has_display() and window_script().is_file():
            try:
                _AVAILABLE = subprocess.run([py, "-c", PROBE], env=updater.child_env(), capture_output=True,
                                            timeout=20).returncode == 0
            except (OSError, subprocess.SubprocessError):
                pass
    return _AVAILABLE


def window_script():
    return APP_DIR / "whet" / "linux_window.py"


def icon_path():
    for p in (APP_DIR / "icons" / "icon.png", APP_DIR / "packaging" / "build" / "icon.png"):
        if p.is_file():
            return str(p)
    return ""


def app_window(url):
    """Without WebKitGTK: a Chrome-family browser's app window (no tabs or address bar), if one is installed."""
    for name in CHROMES:
        exe = shutil.which(name)
        if exe:
            try:
                subprocess.Popen([exe, f"--app={url}", "--class=whetnotes", "--window-size=1300,860"],
                                 env=updater.child_env(), start_new_session=True,
                                 stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                return True
            except OSError:
                continue
    return False


def launch_command():
    """How to start this copy of Whetnotes again (for open at login)."""
    if os.environ.get("APPIMAGE"):
        return [os.environ["APPIMAGE"]]
    if FROZEN:
        return [sys.executable]
    return [sys.executable, str(APP_DIR / "whetnotes.py")]


def set_open_at_login(on):
    """Start Whetnotes (in the tray, with its window hidden) when you log in: a desktop autostart entry."""
    try:
        if not on:
            if AUTOSTART.exists():
                AUTOSTART.unlink()
            return True
        AUTOSTART.parent.mkdir(parents=True, exist_ok=True)
        exe = " ".join('"%s"' % a.replace('"', '\\"') if " " in a else a for a in launch_command() + ["--tray"])
        AUTOSTART.write_text("[Desktop Entry]\nType=Application\nName=Whetnotes\nComment=Notes and checklists\n"
                             f"Exec={exe}\nIcon=whetnotes\nTerminal=false\nX-GNOME-Autostart-enabled=true\n",
                             encoding="utf-8")
        return True
    except OSError:
        return False


class LinuxShell:
    """Whetnotes' window on Linux, run as its own small program (whet/linux_window.py)."""
    page_quit = True            # the window quits Whetnotes through /api/quit
    window = None

    def __init__(self, url, hidden=False):
        self.url = url
        self.raise_count, self.raise_view = 0, ""
        self.proc = None
        self.quitting = False
        self.start(hidden)

    def start(self, hidden=False):
        args = [system_python(), str(window_script()), str(PORT), icon_path()] + (["--hidden"] if hidden else [])
        self.proc = subprocess.Popen(args, env=updater.child_env(), start_new_session=True, stdin=subprocess.DEVNULL)
        threading.Thread(target=self.watch, args=(self.proc,), daemon=True).start()

    def watch(self, proc):
        """If the window closes on its own, Whetnotes quits with it; if it fails, fall back to a browser window."""
        code = proc.wait()
        if self.quitting or proc is not self.proc:
            return
        if code == 0:
            time.sleep(1)                   # its own Quit has usually stopped Whetnotes already
            os._exit(0)
        from . import config
        config.SHELL = None
        if not app_window(self.url):
            import webbrowser
            webbrowser.open(self.url)

    def alive(self):
        return self.proc is not None and self.proc.poll() is None

    def show(self, view=""):
        if self.alive():
            self.raise_view = view or ""
            self.raise_count += 1           # the window asks once a second, and comes forward
        else:
            self.start()

    def show_full(self):
        self.show()

    def show_view(self, view):
        self.show(view)

    def close(self):
        self.quitting = True
        if self.alive():
            self.proc.terminate()

    def quit(self):
        self.close()

    def settings_saved(self, settings):
        return {"startup": set_open_at_login(bool(settings.get("startWithWindows")))}
