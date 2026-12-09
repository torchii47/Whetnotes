"""Starting Whetnotes: one copy only, the server, background jobs and the window."""
import json
import os
import subprocess
import sys
import threading
import urllib.request
import webbrowser
from http.server import ThreadingHTTPServer
from pathlib import Path
from . import config, gitsync, linux, native, reminders, updater, vaults, webserver, win
from .config import IS_MAC, IS_WIN, PORT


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
        if IS_MAC or not linux.app_window(url):      # Linux: a Chrome or Chromium app window if there is one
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
    if "--make-mac-app" in sys.argv:          # Open Whetnotes.command runs this: Whetnotes.app in Applications
        from . import mac
        print(mac.mac_make_app() or "Not needed here.")
        return
    tray_only = "--tray" in sys.argv
    server_only = "--no-browser" in sys.argv
    vaults.start_vault()
    running = already_running()
    if running == "checklists":
        show_error("The old Checklists app is still running.\n\nQuit it from its tray icon (bottom right, by the clock), then open Whetnotes again.")
        return
    if running:
        if not tray_only and not server_only and not ask_running_copy_to_show():
            open_edge(url)
        return
    try:
        server = ThreadingHTTPServer(("127.0.0.1", PORT), webserver.Handler)
    except OSError as err:
        show_error(f"Could not start on port {PORT}. Something else is using it.\n\n{err}")
        return
    threading.Thread(target=reminders.REMINDERS.run, daemon=True).start()
    threading.Thread(target=win.move_old_shortcut, daemon=True).start()
    threading.Thread(target=gitsync.git_loop, daemon=True).start()
    threading.Thread(target=updater.update_loop, daemon=True).start()
    if not IS_WIN and not IS_MAC and not server_only and not native.native_available() and linux.available():
        config.SHELL = linux.LinuxShell(url, hidden=tray_only)    # Linux: our own window, with the system's web engine
        server.serve_forever()
        return
    if server_only or not native.native_available():
        if not server_only:
            threading.Timer(0.3, open_edge, [url]).start()
        server.serve_forever()
        return
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        native.run_native(url, hidden=tray_only)
    except Exception as err:            # e.g. WebView2 missing: fall back to Edge
        if config.SHELL is None or not config.SHELL.window:
            open_edge(url)
            server.serve_forever()
            return
        show_error(f"Whetnotes window failed:\n\n{err}")
    server.shutdown()
