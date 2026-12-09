"""Whetnotes: a small local server plus a window to show it in.

Serves index.html on http://127.0.0.1:8767. Every checklist is a Markdown file in
the "checklists" folder next to this script, and every note is a Markdown file in the
"notes" folder, so they can be edited in any text editor too. Deleted files go to
_bin, and one copy of each file is kept per day in _backups, inside each folder.
Only this computer can reach the server.

A background thread sends reminders: a morning summary of what is due, a reminder
before items with a time (@2026-12-29 14:00) and a weekly review. In the native window
they appear as Windows notifications from the tray icon, or as a small pop-up note
with snooze buttons; otherwise the page shows them. Ctrl+Alt+Space (changeable)
opens a quick-add box from anywhere in Windows.

Other folders next to this script: templates (lists to start new ones from),
calendars (term dates as Markdown, or .ics files, shown on the calendar) and
checklists/_archive (finished lists). /calendar.ics is a read-only feed of due items.

If pywebview and pystray are installed (pip install --user pywebview pystray) it opens
in its own frameless window with a tray icon. Without them it falls back to an Edge
app window. Preferences are kept in settings.json next to this script.
"""

# The code is in the whet package beside this file (whet/config.py, whet/webserver.py, ...). This file starts it,
# so "python whetnotes.py", the launchers and the packaged app all start the same way.
from whet.main import main

if __name__ == "__main__":
    main()
