"""The Mac: the window, the menu bar icon, the app's menus and its name and icon."""
import json
import os
import shlex
import sys
import threading
import time
from pathlib import Path
from . import config, native, prefs, updater
from .config import APP_DIR, DESK_COLOURS, FROZEN, IS_MAC


class MacApi:
    """What the page can ask of the Mac window (it has no tray, mini note or custom title bar)."""

    def __init__(self, shell):
        self._shell = shell

    def open_note_window(self, file):
        return native.open_note_window(self._shell, file)

    def pick_folder(self):
        return native.pick_folder(self._shell)

    def pick_file(self):
        return native.pick_file(self._shell)

    def menu_state(self, ids):
        """The page says which of its commands can be used right now, so the menus can grey out the rest."""
        self._shell.available = set(ids or [])


class MacShell:
    """On a Mac: one ordinary window (the Mac's own title bar and menus) and an icon in the menu bar; no mini note.
    The close button hides the window (Whetnotes stays in the menu bar) unless that's turned off in Preferences;
    Cmd+Q or Quit in the menu bar icon's menu quits. Reminders arrive through Notification Centre."""
    tray = None
    quitting = False
    keep_running = False        # set once the close button can safely hide instead of quit
    status = None

    available = None            # the page's commands that can be used now (None: not told yet, so allow all)

    def __init__(self, webview, url, hidden=False):
        st = prefs.read_settings()
        geom = st.get("window") or {}
        self.webview = webview
        self.url = url
        self.window = webview.create_window("Whetnotes", url, width=int(geom.get("w", 1300)), height=int(geom.get("h", 860)),
                                            min_size=(420, 420), text_select=True, js_api=MacApi(self),
                                            frameless=IS_MAC, easy_drag=False,   # no grey title bar: see mac_unify_titlebar
                                            hidden=hidden,                       # opened at login: just the menu bar icon
                                            background_color=DESK_COLOURS.get(st.get("theme"), "#ddd5c6"))
        self.hidden = bool(hidden)
        self.window.events.closing += self.on_closing

    hidden = False
    menu_target = None

    def window_visible(self):
        return not self.hidden

    def on_closing(self, *args):
        self.remember()
        if self.quitting or not self.keep_running or not prefs.read_settings().get("closeToTray", True):
            return True
        self.hidden = True
        threading.Thread(target=self.window.hide, daemon=True).start()   # not here: this runs on the window's own thread
        return False                                                     # keep running in the menu bar

    def quit(self):
        self.quitting = True
        self.remember()
        self.window.destroy()

    def settings_saved(self, settings):
        """Called when Preferences are saved: Open at login follows its tick box (the same setting as Start with Windows)."""
        return {"startup": mac_set_open_at_login(bool(settings.get("startWithWindows")))}

    def remember(self, *args):
        try:
            st = prefs.read_settings()
            st["window"] = {"w": int(self.window.width), "h": int(self.window.height)}
            prefs.write_settings(st)
        except Exception:
            pass

    def show(self):
        self.hidden = False
        self.window.show()
        try:
            import AppKit
            AppKit.NSApplication.sharedApplication().activateIgnoringOtherApps_(True)
        except Exception:
            pass

    def show_full(self):
        self.show()

    def show_view(self, view):
        self.show()
        if view:
            try:
                self.window.evaluate_js(f"window.openView && openView({json.dumps(view)})")
            except Exception:
                pass

    def hotkey_state(self):
        return None

    def hide_capture(self):
        pass

    def close_popup(self, rid):
        pass


# ---------------------------------------------------------------- the Mac menu bar
# Run from the code, macOS would call the app "Python" and show Python's rocket in the Dock. These give it its own
# name and icon, and an icon in the menu bar (by the clock) with a small menu, like the tray icon on Windows.
# The icons are drawn here, so nothing extra (Pillow) is needed on a Mac.

MAC_MENU_TARGET = None




def mac_name_app():
    """Call before the window library starts, so the menu bar says Whetnotes, not Python."""
    try:
        from Foundation import NSBundle, NSProcessInfo
        bundle = NSBundle.mainBundle()
        for info in (bundle.localizedInfoDictionary(), bundle.infoDictionary()):
            if info is not None:
                info["CFBundleName"] = "Whetnotes"
        NSProcessInfo.processInfo().setProcessName_("Whetnotes")
    except Exception:
        pass


def mac_icon(size, template=False):
    """The whetstone, as an NSImage: in colour for the Dock, or a black 'template' the menu bar tints itself."""
    import math
    import AppKit
    S = float(size)
    ang = math.radians(-35)
    cx, cy, w, h = S * .46, S * .6, S * .84, S * .38

    def pt(x, y):                                    # same shape as whetstone_image(), turned the right way up
        px, py = cx + x * math.cos(ang) - y * math.sin(ang), cy + x * math.sin(ang) + y * math.cos(ang)
        return AppKit.NSMakePoint(px, S - py)

    def poly(points):
        p = AppKit.NSBezierPath.bezierPath()
        p.moveToPoint_(points[0])
        for q in points[1:]:
            p.lineToPoint_(q)
        p.closePath()
        return p

    def rgb(r, g, b):
        return AppKit.NSColor.colorWithCalibratedRed_green_blue_alpha_(r / 255, g / 255, b / 255, 1.0)

    img = AppKit.NSImage.alloc().initWithSize_((S, S))
    img.lockFocus()
    line = max(1.4, S * .06) if template else max(2.0, S * .045)
    ink = AppKit.NSColor.blackColor() if template else rgb(40, 36, 30)
    coarse = poly([pt(-w / 2, -h / 2), pt(0, -h / 2), pt(0, h / 2), pt(-w / 2, h / 2)])
    fine = poly([pt(0, -h / 2), pt(w / 2, -h / 2), pt(w / 2, h / 2), pt(0, h / 2)])
    (ink if template else rgb(92, 104, 122)).setFill()
    coarse.fill()
    if not template:
        rgb(190, 200, 212).setFill()
        fine.fill()
    ink.setStroke()
    outline = poly([pt(-w / 2, -h / 2), pt(w / 2, -h / 2), pt(w / 2, h / 2), pt(-w / 2, h / 2)])
    outline.setLineWidth_(line)
    outline.stroke()
    sx, sy = cx + (w * .2) * math.cos(ang) - (-h / 2) * math.sin(ang), cy + (w * .2) * math.sin(ang) + (-h / 2) * math.cos(ang)
    (ink if template else rgb(226, 154, 20)).setStroke()
    for deg, ln in ((-125, .11), (-85, .13), (-45, .11)):   # the spark off the fine edge
        dx, dy = math.cos(math.radians(deg)), math.sin(math.radians(deg))
        x0, y0 = sx + dx * S * .085, sy + dy * S * .085
        spark = AppKit.NSBezierPath.bezierPath()
        spark.moveToPoint_(AppKit.NSMakePoint(x0, S - y0))
        spark.lineToPoint_(AppKit.NSMakePoint(x0 + dx * S * ln, S - (y0 + dy * S * ln)))
        spark.setLineWidth_(line * 1.2)
        spark.setLineCapStyle_(AppKit.NSRoundLineCapStyle)
        spark.stroke()
    img.unlockFocus()
    img.setTemplate_(bool(template))
    return img


def mac_patch_app():
    """Let the close button hide the window while Cmd+Q still quits, and bring the window back when the Dock
    icon is clicked. Returns False if the window library has changed and this can't be done (closing then quits)."""
    try:
        import objc
        import Foundation
        from webview.platforms.cocoa import BrowserView
        cls = BrowserView.AppDelegate
        orig = cls.applicationShouldTerminate_

        def applicationShouldTerminate_(self, app):
            if config.SHELL:
                config.SHELL.quitting = True                # Cmd+Q, Quit in the Dock, logging out: really quit
            ok = all(BrowserView.should_close(i.pywebview_window) for i in list(BrowserView.instances.values()))
            if not ok and config.SHELL:
                config.SHELL.quitting = False
            return Foundation.YES if ok else Foundation.NO

        def applicationShouldHandleReopen_hasVisibleWindows_(self, app, visible):
            if config.SHELL:
                config.SHELL.show()
            return Foundation.YES

        objc.classAddMethods(cls, [
            objc.selector(applicationShouldTerminate_, selector=orig.selector, signature=orig.signature),
            objc.selector(applicationShouldHandleReopen_hasVisibleWindows_,
                          selector=b"applicationShouldHandleReopen:hasVisibleWindows:", signature=b"Z@:@Z"),
        ])
        return True
    except Exception:
        return False


def mac_unify_titlebar():
    """No grey title bar: the window is made 'frameless', so Whetnotes' own header reaches the top of the window
    (the header is already the place to drag it by). Frameless also hides the red, yellow and green buttons:
    this brings them back, over the header, like Notes or Safari. Runs on the main thread."""
    try:
        import AppKit
        from webview.platforms.cocoa import BrowserView
        for i in list(BrowserView.instances.values()):
            for b in (AppKit.NSWindowCloseButton, AppKit.NSWindowMiniaturizeButton, AppKit.NSWindowZoomButton):
                button = i.window.standardWindowButton_(b)
                if button is not None:
                    button.setHidden_(False)
    except Exception:
        pass


# What the Mac menu bar's menus hold. Each entry: (title, what it does, key, extra modifiers) or None for a line.
# "what it does" is a Whetnotes command (its id in ACTIONS in index.html, run through the page), or a Cocoa action
# ending in ":" that macOS handles itself (copy, paste, minimise…). Keys are Cmd+key; extras add Shift / Option / Ctrl.
MAC_MENUS = [
    ("File", [
        ("New List", "newList", "", ""), ("New Note", "newNote", "", ""), ("New Canvas", "newCanvas", "", ""),
        ("New Base", "newBase", "", ""), ("New Unique Note", "unique", "", ""), ("Today's Note", "daily", "", ""),
        None,
        ("New Folder for Notes", "newFolder", "", ""), ("New Folder for Lists", "newListFolder", "", ""),
        None,
        ("Clip a Web Page…", "clip", "", ""), ("Attach a File to This Note…", "attach", "", ""),
        None,
        ("Sync Now", "sync", "", ""), ("Set Up Syncing…", "sync-setup", "", ""),
        ("Choose Where Notes Are Kept…", "data-folder", "", ""),
        ("Switch Vault…", "vault", "", ""), ("New Vault…", "vaultNew", "", ""),
        None,
        ("Export All Notes (.zip)", "exportNotes", "", ""), ("Export All Checklists (.zip)", "exportLists", "", ""),
        None,
        ("Print or Save as PDF…", "print", "", ""),
        None,
        ("Close Window", "performClose:", "w", ""),
    ]),
    ("Edit", [
        ("Undo", "undo:", "z", ""), ("Redo", "redo:", "z", "shift"),
        None,
        ("Cut", "cut:", "x", ""), ("Copy", "copy:", "c", ""), ("Paste", "paste:", "v", ""),
        ("Paste and Match Style", "pasteAsPlainText:", "v", "shift+option"), ("Select All", "selectAll:", "a", ""),
        None,
        ("Find in This Note", "find", "f", ""), ("Find and Replace", "replace", "", ""),
        ("Find in All Notes", "findAll", "f", "shift"), ("Search Everything", "search", "", ""),
        None,
        ("Move Selected Text to a New Note", "extract", "", ""),
    ]),
    ("View", [
        ("Switch Reading and Writing", "toggleRead", "e", ""),
        ("Show as Live", "modeLive", "", ""), ("Show as Markdown", "modeEdit", "", ""),
        ("Show Side by Side", "modeSplit", "", ""),
        None,
        ("Fold All Headings", "foldAll", "", ""), ("Unfold All Headings", "unfoldAll", "", ""),
        ("Outline Panel", "outlinePanel", "o", "shift"), ("Jump to a Heading…", "outline", "", ""),
        None,
        ("Theme Designer…", "themeMake", "", ""), ("Import a Theme…", "themeImport", "", ""),
        None,
        ("Enter Full Screen", "toggleFullScreen:", "f", "ctrl"),
    ]),
    ("Go", [
        ("Today", "today", "", ""), ("Calendar", "calendar", "", ""), ("Notes", "notes", "", ""),
        ("Weekly Review", "review", "", ""), ("Archive", "archive", "", ""), ("Graph of Links", "graph", "g", ""),
        ("Random Note", "random", "", ""),
        None,
        ("Jump to a Note or List…", "switcher", "o", ""), ("Command Palette…", "palette", "p", ""),
    ]),
    ("Note", [
        ("Bookmark This Note", "star", "", ""), ("Version History…", "history", "", ""),
        ("Local Graph", "localGraph", "", ""), ("Add a Property", "addProp", "", ""),
        ("Merge Into Another Note…", "merge", "", ""),
        None,
        ("Present as Slides", "present", "", ""), ("Review Flashcards", "flashcards", "", ""),
        ("Record Audio…", "record", "", ""),
    ]),
    ("Window", [
        ("Minimize", "performMiniaturize:", "m", ""), ("Zoom", "performZoom:", "", ""),
        None,
        ("Next Tab", "tabNext", "", ""), ("Previous Tab", "tabPrev", "", ""), ("Close Tab", "tabClose", "", ""),
        ("Open Note in a New Tab", "tabNew", "", ""),
        None,
        ("Show This Note in the Right Pane", "paneOpen", "", ""), ("Close the Right Pane", "paneClose", "", ""),
        ("Open This Note in Its Own Window", "window", "", ""),
        None,
        ("Save Layout…", "layoutSave", "", ""), ("Load Layout…", "layoutLoad", "", ""),
        None,
        ("Bring All to Front", "arrangeInFront:", "", ""),
    ]),
    ("Help", [
        ("Whetnotes User Guide", "guide", "", ""), ("Keyboard Shortcuts", "shortcuts", "/", ""),
    ]),
]


def mac_about():
    """The standard About box, with Whetnotes' name, version and icon. Main thread."""
    try:
        import AppKit
        app = AppKit.NSApplication.sharedApplication()
        app.orderFrontStandardAboutPanelWithOptions_({
            "ApplicationName": "Whetnotes", "ApplicationVersion": updater.VERSION if updater.VERSION != "dev" else "running from the code",
            "Version": "", "ApplicationIcon": mac_icon(256),
            "Copyright": "© 2026 Rowan Ainsbury\nOpen source under the Apache License 2.0"})
        app.activateIgnoringOtherApps_(True)
    except Exception:
        pass


def mac_main_menu(target):
    """Build Whetnotes' own Mac menu bar (Whetnotes, File, Edit, View, Go, Note, Window, Help). Main thread."""
    import AppKit
    mods = {"shift": AppKit.NSEventModifierFlagShift, "option": AppKit.NSEventModifierFlagOption,
            "ctrl": AppKit.NSEventModifierFlagControl}
    app = AppKit.NSApplication.sharedApplication()

    def add(menu, title, what, key="", extra=""):
        native = what.endswith(":")
        mi = AppKit.NSMenuItem.alloc().initWithTitle_action_keyEquivalent_(title, what if native else "runAction:", key)
        if extra:
            mask = AppKit.NSEventModifierFlagCommand
            for m in extra.split("+"):
                mask |= mods[m]
            mi.setKeyEquivalentModifierMask_(mask)
        if not native:
            mi.setTarget_(target)
            mi.setRepresentedObject_(what)
        menu.addItem_(mi)
        return mi

    def submenu(bar, title):
        menu = AppKit.NSMenu.alloc().initWithTitle_(title)
        holder = AppKit.NSMenuItem.alloc().initWithTitle_action_keyEquivalent_(title, None, "")
        holder.setSubmenu_(menu)
        bar.addItem_(holder)
        return menu

    bar = AppKit.NSMenu.alloc().init()
    appmenu = submenu(bar, "Whetnotes")
    add(appmenu, "About Whetnotes", "about")
    add(appmenu, "Check for Updates…", "updates")
    appmenu.addItem_(AppKit.NSMenuItem.separatorItem())
    add(appmenu, "Settings…", "prefs", ",")
    appmenu.addItem_(AppKit.NSMenuItem.separatorItem())
    services = AppKit.NSMenu.alloc().initWithTitle_("Services")
    app.setServicesMenu_(services)
    add(appmenu, "Services", "noop:").setSubmenu_(services)
    appmenu.addItem_(AppKit.NSMenuItem.separatorItem())
    add(appmenu, "Hide Whetnotes", "hide:", "h")
    add(appmenu, "Hide Others", "hideOtherApplications:", "h", "option")
    add(appmenu, "Show All", "unhideAllApplications:")
    appmenu.addItem_(AppKit.NSMenuItem.separatorItem())
    add(appmenu, "Quit Whetnotes", "terminate:", "q")
    for title, entries in MAC_MENUS:
        menu = submenu(bar, title)
        for e in entries:
            if e is None:
                menu.addItem_(AppKit.NSMenuItem.separatorItem())
            else:
                add(menu, *e)
        if title == "Window":
            app.setWindowsMenu_(menu)            # macOS adds the open windows to it
        elif title == "Help":
            app.setHelpMenu_(menu)               # and a search box for the menus
    app.setMainMenu_(bar)


def mac_status_item(shell):
    """Put the Whetnotes icon and its menu in the menu bar. Called on a background thread once the window is up."""
    global MAC_MENU_TARGET
    try:
        import AppKit
        from PyObjCTools import AppHelper
    except Exception:
        return
    if MAC_MENU_TARGET is None:
        def later(fn):                               # menu clicks arrive on the main thread; the window calls wait on it
            threading.Thread(target=fn, daemon=True).start()

        class WhetnotesMenuTarget(AppKit.NSObject):
            def openApp_(self, sender):
                later(config.SHELL.show)

            def openToday_(self, sender):
                later(lambda: config.SHELL.show_view("today"))

            def openCalendar_(self, sender):
                later(lambda: config.SHELL.show_view("calendar"))

            def openReview_(self, sender):
                later(lambda: config.SHELL.show_view("review"))

            def quitApp_(self, sender):
                later(config.SHELL.quit)

            def validateMenuItem_(self, item):     # greys out commands that can't be used now (e.g. need a note open)
                what = item.representedObject()
                avail = getattr(config.SHELL, "available", None)
                if not what or avail is None or str(what) in ("about", "updates"):
                    return True
                return str(what) in avail

            def runAction_(self, sender):           # a menu bar item: run the Whetnotes command it names
                what = str(sender.representedObject() or "")
                if what == "about":
                    mac_about()
                    return

                def go():
                    if not config.SHELL.window_visible():
                        config.SHELL.show()
                        time.sleep(.3)
                    try:
                        config.SHELL.window.evaluate_js(f"window.runAction && runAction({json.dumps(what)})")
                    except Exception:
                        pass
                later(go)

        MAC_MENU_TARGET = WhetnotesMenuTarget

    def make():
        mac_unify_titlebar()
        try:
            shell.menu_target = MAC_MENU_TARGET.alloc().init()
            mac_main_menu(shell.menu_target)
        except Exception:
            pass                                     # keep pywebview's plain menus
        try:
            item = AppKit.NSStatusBar.systemStatusBar().statusItemWithLength_(AppKit.NSVariableStatusItemLength)
            item.button().setImage_(mac_icon(18, template=True))
            item.button().setToolTip_("Whetnotes")
            target = MAC_MENU_TARGET.alloc().init()
            menu = AppKit.NSMenu.alloc().init()
            for entry in (("Open Whetnotes", "openApp:"), ("Today", "openToday:"), ("Calendar", "openCalendar:"),
                          ("Weekly review", "openReview:"), None, ("Quit Whetnotes", "quitApp:")):
                if entry is None:
                    menu.addItem_(AppKit.NSMenuItem.separatorItem())
                    continue
                mi = AppKit.NSMenuItem.alloc().initWithTitle_action_keyEquivalent_(entry[0], entry[1], "")
                mi.setTarget_(target)
                menu.addItem_(mi)
            item.setMenu_(menu)
            shell.status = (item, target, menu)      # keep them, or macOS takes the icon away again
        except Exception:
            pass

    try:
        shell.window.events.shown.wait(20)          # the window has to exist before its title bar can change
    except Exception:
        pass
    AppHelper.callAfter(make)


# ---------------------------------------------------------------- Whetnotes.app (running from the code) and Open at login

APP_ID = "app.whetnotes"
LOGIN_ITEM = Path.home() / "Library" / "LaunchAgents" / f"{APP_ID}.login.plist"
LAUNCHER = """#!/bin/bash
# Opens Whetnotes from its code in CODE, with the Python set-up that "Open Whetnotes.command" made.
# Made by "whetnotes.py --make-mac-app", which that launcher runs; it is remade each time, so moving the code is fine
# as long as you double-click "Open Whetnotes.command" in its new place once.
CODE={code}
SUPPORT="$HOME/Library/Application Support/Whetnotes"
PY="$SUPPORT/python/bin/python3"
if [ -f "$CODE/whetnotes.py" ] && "$PY" -c "import webview" >/dev/null 2>&1; then
  cd "$CODE" || exit 1
  exec "$PY" whetnotes.py "$@" >>"$SUPPORT/launch.log" 2>&1
fi
if [ -f "$CODE/Open Whetnotes.command" ]; then
  open -a Terminal "$CODE/Open Whetnotes.command"     # first time on this Mac: set up, then open
else
  osascript -e "display alert \\"Whetnotes can't find its code\\" message \\"Double-click Open Whetnotes.command in the Whetnotes code folder once. It sets this app up again.\\""
fi
"""


def app_folders():
    """Where Whetnotes.app can go: Applications for everyone, or the user's own if that isn't allowed."""
    return (Path("/Applications"), Path.home() / "Applications")


def mac_app_bundle():
    """The Whetnotes.app that opens this copy: the packaged app itself, or the one made for running from the code."""
    if FROZEN:
        exe = Path(sys.executable).resolve()
        return exe.parents[2] if exe.parents[2].suffix == ".app" else None
    for folder in app_folders():
        app = folder / "Whetnotes.app"
        try:
            if (app / "Contents" / "MacOS" / "Whetnotes").read_text(encoding="utf-8").find(f"CODE={shlex.quote(str(APP_DIR))}\n") >= 0:
                return app
        except OSError:
            pass
    return None


def mac_make_app():
    """Make (or remake) Whetnotes.app in Applications for running from the code, so it opens from Launchpad,
    Spotlight and the Dock like any other app. Returns its path, or "" for the packaged app (it already is one)."""
    if FROZEN or not IS_MAC:
        return ""
    import plistlib
    folder, own = app_folders()
    if not os.access(folder, os.W_OK):
        folder = own
        folder.mkdir(exist_ok=True)
    app = folder / "Whetnotes.app"
    macos = app / "Contents" / "MacOS"
    macos.mkdir(parents=True, exist_ok=True)
    (app / "Contents" / "Resources").mkdir(exist_ok=True)
    with open(app / "Contents" / "Info.plist", "wb") as f:
        plistlib.dump({"CFBundleName": "Whetnotes", "CFBundleDisplayName": "Whetnotes", "CFBundleIdentifier": APP_ID + ".code",
                       "CFBundleExecutable": "Whetnotes", "CFBundlePackageType": "APPL", "CFBundleShortVersionString": updater.VERSION if updater.VERSION != "dev" else "0.0",
                       "LSMinimumSystemVersion": "11.0", "NSHighResolutionCapable": True,
                       "NSHumanReadableCopyright": "© 2026 Rowan Ainsbury. Apache License 2.0.",
                       "NSMicrophoneUsageDescription": "Whetnotes records audio into a note when you ask it to."}, f)
    exe = macos / "Whetnotes"
    exe.write_text(LAUNCHER.format(code=shlex.quote(str(APP_DIR))), encoding="utf-8")
    exe.chmod(0o755)
    try:                                       # the whetstone as its icon (Finder keeps it in the bundle)
        import AppKit
        AppKit.NSWorkspace.sharedWorkspace().setIcon_forFile_options_(mac_icon(512), str(app), 0)
    except Exception:
        pass
    return str(app)


def mac_set_open_at_login(on):
    """Open Whetnotes when you log in, in the menu bar with its window hidden. A login item (LaunchAgent) for this
    user only; macOS lists it under System Settings > General > Login Items. Returns True if it is as asked."""
    import plistlib
    try:
        if not on:
            if LOGIN_ITEM.exists():
                LOGIN_ITEM.unlink()
            return True
        app = mac_app_bundle()
        args = (["/usr/bin/open", "-g", "-a", str(app), "--args", "--tray"] if app
                else [sys.executable, str(APP_DIR / "whetnotes.py"), "--tray"])
        LOGIN_ITEM.parent.mkdir(parents=True, exist_ok=True)
        with open(LOGIN_ITEM, "wb") as f:
            plistlib.dump({"Label": f"{APP_ID}.login", "ProgramArguments": args, "RunAtLoad": True,
                           "ProcessType": "Interactive"}, f)
        return True
    except OSError:
        return False
