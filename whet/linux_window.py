"""Whetnotes' window on Linux: GTK with the system's own web engine (WebKitGTK).

This file is run by the computer's own Python (which has GTK through python3-gi), not by Whetnotes' Python, so
nothing large has to be bundled. Started by whet/linux.py as:  python3 linux_window.py <port> <icon.png> [--hidden]
It only talks to Whetnotes at http://127.0.0.1:<port>. Keep it to Python 3.6 and the standard library + gi."""
import json
import os
import sys
import urllib.request

import gi

gi.require_version("Gtk", "3.0")
try:
    gi.require_version("WebKit2", "4.1")
except ValueError:
    gi.require_version("WebKit2", "4.0")
from gi.repository import Gdk, Gio, GLib, Gtk, WebKit2  # noqa: E402

AppIndicator = None                       # a tray icon, where the desktop has one (most do, through an extension)
for name, version in (("AyatanaAppIndicator3", "0.1"), ("AppIndicator3", "0.1")):
    try:
        gi.require_version(name, version)
        AppIndicator = getattr(__import__("gi.repository", fromlist=[name]), name)
        break
    except (ValueError, ImportError, AttributeError):
        continue

PORT = sys.argv[1]
ICON = sys.argv[2] if len(sys.argv) > 2 else ""
HIDDEN = "--hidden" in sys.argv
BASE = "http://127.0.0.1:%s" % PORT


def call(method, path, body=None, timeout=5):
    data = None if body is None else json.dumps(body).encode("utf-8")
    req = urllib.request.Request(BASE + path, data=data, method=method,
                                 headers={"Content-Type": "application/json"} if data else {})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        text = resp.read().decode("utf-8")
        return json.loads(text) if text else {}


class Window:
    def __init__(self):
        GLib.set_prgname("whetnotes")             # matches the menu entry (StartupWMClass), so the dock shows our icon
        GLib.set_application_name("Whetnotes")
        Gdk.set_program_class("whetnotes")
        try:
            self.settings = call("GET", "/api/settings")
        except (OSError, ValueError):
            self.settings = {}
        geom = self.settings.get("window") or {}
        self.win = Gtk.Window(title="Whetnotes")
        self.win.set_default_size(int(geom.get("w", 1300)), int(geom.get("h", 860)))
        if ICON and os.path.isfile(ICON):
            self.win.set_icon_from_file(ICON)
        self.view = WebKit2.WebView()
        s = self.view.get_settings()
        s.set_property("enable-developer-extras", False)
        s.set_property("javascript-can-access-clipboard", True)
        self.view.connect("decide-policy", self.on_policy)
        self.view.connect("create", self.on_new_window)
        self.view.get_context().connect("download-started", self.on_download)
        self.win.add(self.view)
        self.win.connect("delete-event", self.on_close)
        self.view.load_uri(BASE + "/")
        self.tray = self.make_tray()
        self.pid, self.raised, self.missing = None, None, 0
        GLib.timeout_add(1000, self.poll)
        if not (HIDDEN and self.tray):
            self.win.show_all()

    # links and files
    def outside(self, uri):
        return not uri.startswith(BASE + "/") and not uri.startswith("about:") and not uri.startswith("blob:")

    def open_outside(self, uri):
        try:
            Gio.AppInfo.launch_default_for_uri(uri, None)
        except GLib.Error:
            pass

    def on_policy(self, view, decision, kind):
        if kind in (WebKit2.PolicyDecisionType.NAVIGATION_ACTION, WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION):
            uri = decision.get_navigation_action().get_request().get_uri()
            if self.outside(uri):
                decision.ignore()
                self.open_outside(uri)
                return True
        return False

    def on_new_window(self, view, action):
        uri = action.get_request().get_uri()
        if self.outside(uri):
            self.open_outside(uri)
        else:
            self.view.load_uri(uri)
        return None

    def on_download(self, context, download):
        def destination(dl, suggested):
            folder = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DOWNLOAD) or os.path.expanduser("~")
            base, ext = os.path.splitext(suggested or "download")
            path, n = os.path.join(folder, base + ext), 2
            while os.path.exists(path):
                path, n = os.path.join(folder, "%s (%d)%s" % (base, n, ext)), n + 1
            dl.set_destination(GLib.filename_to_uri(path, None))
            return True
        download.connect("decide-destination", destination)

    # the tray icon and its menu
    def make_tray(self):
        if AppIndicator is None:
            return None
        try:
            ind = AppIndicator.Indicator.new("whetnotes", ICON or "accessories-text-editor",
                                             AppIndicator.IndicatorCategory.APPLICATION_STATUS)
            ind.set_title("Whetnotes")
            menu = Gtk.Menu()
            for label, act in (("Open Whetnotes", lambda *a: self.show()), ("Today", lambda *a: self.show("today")),
                               ("Calendar", lambda *a: self.show("calendar")), ("Weekly review", lambda *a: self.show("review")),
                               (None, None), ("Quit Whetnotes", lambda *a: self.quit())):
                item = Gtk.SeparatorMenuItem() if label is None else Gtk.MenuItem(label=label)
                if act:
                    item.connect("activate", act)
                menu.append(item)
            menu.show_all()
            ind.set_menu(menu)
            ind.set_status(AppIndicator.IndicatorStatus.ACTIVE)
            return ind
        except Exception:
            return None

    def show(self, view=None):
        self.win.show_all()
        self.win.present_with_time(Gdk.CURRENT_TIME if hasattr(Gdk, "CURRENT_TIME") else 0)
        if view:
            self.run_js("window.openView && openView(%s)" % json.dumps(view))

    def run_js(self, script):
        try:
            if hasattr(self.view, "evaluate_javascript"):
                self.view.evaluate_javascript(script, -1, None, None, None, None, None)
            else:
                self.view.run_javascript(script, None, None, None)
        except Exception:
            pass

    # closing and quitting
    def remember(self):
        w, h = self.win.get_size()
        try:
            call("PUT", "/api/settings", {"window": {"w": w, "h": h}})
        except (OSError, ValueError):
            pass

    def on_close(self, *args):
        self.remember()
        try:
            keep = call("GET", "/api/settings").get("closeToTray", True)
        except (OSError, ValueError):
            keep = True
        if self.tray and keep:
            self.win.hide()                    # keeps running in the tray, so reminders and syncing carry on
            return True
        self.quit()
        return True

    def quit(self):
        self.remember()
        try:
            call("POST", "/api/quit", {}, timeout=3)
        except (OSError, ValueError):
            pass
        Gtk.main_quit()

    def poll(self):
        """Once a second: is Whetnotes still there, and has it asked this window to come forward?"""
        try:
            r = call("GET", "/api/ping", timeout=2)
        except (OSError, ValueError):
            self.missing += 1
            if self.missing > 30:              # gone for good (an update restarts it within a few seconds)
                Gtk.main_quit()
                return False
            return True
        self.missing = 0
        if self.pid is None:
            self.pid = r.get("pid")
        elif r.get("pid") != self.pid:         # a new copy of Whetnotes (after an update) opens its own window
            Gtk.main_quit()
            return False
        if self.raised is None:
            self.raised = r.get("raise", 0)
        elif r.get("raise", 0) != self.raised:
            self.raised = r.get("raise", 0)
            self.show(r.get("view") or None)
        return True


if __name__ == "__main__":
    Window()
    Gtk.main()
