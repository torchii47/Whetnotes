"""Windows: the native window, tray icon, mini note, quick-add hotkey and starting with Windows."""
import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from . import main, native, prefs, reminders
from .config import APP_DIR, DESK_COLOURS, FROZEN, IS_WIN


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
        target, args, where = pythonw if pythonw.exists() else Path(sys.executable), f'"{APP_DIR / "whetnotes.py"}" --tray', APP_DIR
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
    if prefs.read_settings().get("startWithWindows"):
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
        return native.open_note_window(self._shell, file)

    def pick_folder(self):
        return native.pick_folder(self._shell)

    def pick_file(self):
        return native.pick_file(self._shell)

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
        self.settings = prefs.read_settings()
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
        self.window.events.shown += lambda *a: threading.Timer(0.2, self.rescue).start()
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
        self.rescue()

    def close_button(self):
        if prefs.read_settings().get("closeToTray", True) and self.tray:
            self.window.hide()
        else:
            self.quit()

    def on_closing(self, *args):
        """Alt+F4 and the taskbar's Close go to the tray too, unless quitting."""
        if self.quitting or not self.tray or not prefs.read_settings().get("closeToTray", True):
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
            s = prefs.read_settings()
            s["window"] = {k: geom[k] for k in ("x", "y", "w", "h")}
            prefs.write_settings(s)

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

    def rescue(self, here=False):
        """Bring the window back if its top strip isn't on any screen (a monitor or projector it was
        last on has gone). here=True always centres it on the screen the mouse is on."""
        h = self._hwnd()
        if not h:
            return False
        try:
            import ctypes
            from ctypes import wintypes
            u = ctypes.windll.user32

            class MONITORINFO(ctypes.Structure):
                _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT),
                            ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]
            u.MonitorFromRect.restype = u.MonitorFromPoint.restype = ctypes.c_void_p
            u.MonitorFromRect.argtypes = [ctypes.POINTER(wintypes.RECT), wintypes.DWORD]
            u.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
            u.GetMonitorInfoW.argtypes = [ctypes.c_void_p, ctypes.POINTER(MONITORINFO)]
            if u.IsIconic(h):
                u.ShowWindow(h, 9)                                       # SW_RESTORE
            r = wintypes.RECT()
            if not u.GetWindowRect(h, ctypes.byref(r)):
                return False
            if here:
                pt = wintypes.POINT()
                u.GetCursorPos(ctypes.byref(pt))
                mon = u.MonitorFromPoint(pt, 2)                          # MONITOR_DEFAULTTONEAREST
            else:
                mon = u.MonitorFromRect(ctypes.byref(r), 2)
            mi = MONITORINFO()
            mi.cbSize = ctypes.sizeof(MONITORINFO)
            if not mon or not u.GetMonitorInfoW(mon, ctypes.byref(mi)):
                return False
            wa = mi.rcWork
            if not here:
                # the top 40px is where the window is dragged from: at least 100px of it must be reachable
                vis_w = min(r.right, wa.right) - max(r.left, wa.left)
                top_ok = wa.top <= r.top <= wa.bottom - 40
                if top_ok and vis_w >= min(100, r.right - r.left):
                    return False
            if self.maximized and not here:
                return False
            ww, wh = wa.right - wa.left, wa.bottom - wa.top
            cw, ch = min(r.right - r.left, ww), min(r.bottom - r.top, wh)
            x, y = wa.left + (ww - cw) // 2, wa.top + (wh - ch) // 2
            u.SetWindowPos(h, 0, x, y, cw, ch, 0x0004)                   # SWP_NOZORDER
            return True
        except Exception:
            return False

    def bring_here(self):
        self.show()
        if self.maximized:
            self.window.restore()
            self.maximized = False
            self.changed()
        self.rescue(here=True)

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
        g = prefs.read_settings().get("miniGeom")
        if g:
            self.set_geom(g)
        else:
            mw, mh = self.MINI_SIZE
            w.resize(mw, mh)
            w.move(self.full_geom["x"] + self.full_geom["w"] - mw - 40, self.full_geom["y"] + 70)
        w.on_top = bool(prefs.read_settings().get("miniOnTop", True))
        self.rescue()
        self.mini = True

    def _leave_mini(self):
        s = prefs.read_settings()
        s["miniGeom"] = self.get_geom()
        prefs.write_settings(s)
        self.window.on_top = False
        self.set_geom(self.full_geom or {"x": 100, "y": 60, "w": 1400, "h": 950})
        self.rescue()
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
        reminders.REMINDERS.popups.pop(rid, None)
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
        return {"key": prefs.read_settings().get("captureKey"), "ok": self.hotkey.ok if self.hotkey else None}

    def show_view(self, view):
        self.show_full()
        if view:
            try:
                self.window.evaluate_js(f"window.openView && openView({json.dumps(view)})")
            except Exception:
                pass

    def settings_changed(self):
        self.settings = prefs.read_settings()
        if self.hotkey:
            self.hotkey.change(self.settings.get("captureKey"))
        if self.mini:
            self.window.on_top = bool(self.settings.get("miniOnTop", True))
        ok = set_start_with_windows(bool(self.settings.get("startWithWindows")))
        return {"startup": ok}

    # tray
    def tray_image(self):
        return main.whetstone_image(64)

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
            pystray.MenuItem("Bring window here", lambda *a: self.bring_here()),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("Quit", lambda *a: self.quit()),
        )
        self.tray = pystray.Icon("Whetnotes", self.tray_image(), "Whetnotes", menu)
        self.tray.run_detached()
        if sys.platform == "win32":
            self.hotkey = Hotkey(self.open_capture)
            self.hotkey.change(prefs.read_settings().get("captureKey"))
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
