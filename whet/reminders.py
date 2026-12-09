"""Reminders: due items, the morning summary, the weekly review and notifications."""
import json
import re
import shutil
import subprocess
import threading
import time
from datetime import date, datetime
from pathlib import Path
from . import config, fileio, library, prefs
from .config import IS_MAC, IS_WIN, STATE_DIR


# ---------------------------------------------------------------- reminders

ITEM_OPEN = re.compile(r"^\s*[-*+]\s+\[ \]\s+(.*)$")


DUE_AT = re.compile(r"(?:^|\s)@(\d{4}-\d{2}-\d{2})(?:[ T](\d{1,2}):(\d{2}))?(?![\w-])")


WD = r"(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)"


REPEAT_AT = re.compile(r"(?:^|\s)@(?:every\s+(?:other\s+)?(?:day|weekday|week|fortnight|month|year|\d{1,3}\s+(?:days|weeks|months)|"
                       + WD + r"(?:\s*(?:,|and)\s*" + WD + r")*|\d{1,2}(?:st|nd|rd|th))|daily|weekly|monthly|yearly|weekdays|fortnightly)(?![\w-])", re.I)


TAG_WORD = re.compile(r"(^|[\s(])#([A-Za-z][\w-]*)")


def list_title(f):
    for line in f["text"].splitlines():
        if line.startswith("# "):
            return re.sub(r"\s*<!--.*?-->\s*$", "", line[2:]).strip() or Path(f["file"]).stem
    return Path(f["file"]).stem


ITEM_DONE = re.compile(r"^\s*[-*+]\s+\[([xX ])\]\s+(.*)$")


def done_between(start, end, folder=None):
    """Items ticked (or repeating items last done) between two dates, inclusive."""
    n = 0
    for f in library.all_lists(folder):
        for line in f["text"].splitlines():
            m = ITEM_DONE.match(line)
            c = re.search(r"<!--(.*?)-->\s*$", m.group(2)) if m else None
            if not c:
                continue
            for part in c.group(1).split(";"):
                part = part.strip()
                if (part.startswith("done ") and m.group(1) in "xX") or part.startswith("last "):
                    try:
                        if start <= date.fromisoformat(part.split()[1]) <= end:
                            n += 1
                    except (ValueError, IndexError):
                        pass
    return n


def note_task_files():
    """Notes that have tasks in them, as list-like entries with file 'note:<path>'."""
    out = []
    try:
        notes, _, _ = library.all_notes()
    except OSError:
        return out
    for n in notes:
        if "- [ ]" in n["text"] or "* [ ]" in n["text"]:
            out.append({"file": "note:" + n["file"], "text": n["text"], "title": Path(n["file"]).stem})
    return out


def due_items(folder=None):
    """Open items with a due date, from the checklists and (unless a folder is given) tasks in notes."""
    out = []
    files = library.all_lists(folder) + ([] if folder else note_task_files())
    for f in files:
        title = f.get("title") or Path(f["file"]).stem
        for line in f["text"].splitlines():
            if line.startswith("# ") and not f.get("title"):
                title = re.sub(r"\s*<!--.*?-->\s*$", "", line[2:]).strip() or title
                break
        in_code = False
        for line in f["text"].splitlines():
            if line.lstrip().startswith(("```", "~~~")):
                in_code = not in_code
            if in_code:
                continue
            m = ITEM_OPEN.match(line)
            if not m:
                continue
            body = re.sub(r"\s*<!--.*?-->\s*$", "", m.group(1)).strip()
            d = DUE_AT.search(body)
            if not d:
                continue
            try:
                day = date.fromisoformat(d.group(1))
                at = None
                if d.group(2) is not None:
                    h, mi = int(d.group(2)), int(d.group(3))
                    if h < 24 and mi < 60:
                        at = datetime(day.year, day.month, day.day, h, mi)
            except ValueError:
                continue
            text = REPEAT_AT.sub(" ", DUE_AT.sub(" ", body))
            text = re.sub(r"\*\*(.+?)\*\*|`([^`]+)`", lambda x: x.group(1) or x.group(2), text)
            text = re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
            text = re.sub(r"\s+", " ", text).strip() or "(no text)"
            out.append({"list": title, "file": f["file"], "raw": body, "text": text, "date": day, "at": at})
    return out


def clock_time(s, default=(8, 0)):
    try:
        h, m = (int(x) for x in str(s).split(":"))
        return (h, m) if 0 <= h < 24 and 0 <= m < 60 else default
    except ValueError:
        return default


class Reminders:
    """Checks the lists every 30 seconds and sends the morning summary and timed reminders.
    What has been sent is remembered outside OneDrive, so a reminder is never sent twice."""

    def __init__(self):
        self.queue = []
        self.qlock = threading.Lock()
        self.sent_file = STATE_DIR / "notified.json"
        self.sent = self.load()
        self.popups = {}          # reminder pop-ups open now, by id

    def load(self):
        try:
            data = json.loads(self.sent_file.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}

    def remember(self, key, now):
        self.sent[key] = now.isoformat(timespec="minutes")
        cutoff = (now.date().toordinal() - 7)
        self.sent = {k: v for k, v in self.sent.items() if date.fromisoformat(v[:10]).toordinal() >= cutoff}
        try:
            STATE_DIR.mkdir(parents=True, exist_ok=True)
            fileio.write_text(self.sent_file, json.dumps(self.sent, indent=1, ensure_ascii=False))
        except OSError:
            pass

    def native(self):
        return IS_MAC or (not IS_WIN and bool(shutil.which("notify-send"))) or bool(config.SHELL and getattr(config.SHELL, "tray", None) and getattr(config.SHELL.tray, "HAS_NOTIFICATION", True))

    def send(self, title, message):
        if IS_MAC:                     # Notification Centre, through AppleScript
            try:
                q = lambda v: '"' + str(v).replace("\\", "\\\\").replace('"', '\\"') + '"'
                subprocess.run(["osascript", "-e", f"display notification {q(message[:250])} with title {q(title[:60])}"],
                               capture_output=True, timeout=10)
                return
            except (OSError, subprocess.SubprocessError):
                pass
        if not IS_WIN and not IS_MAC and shutil.which("notify-send"):   # Linux desktops
            try:
                subprocess.run(["notify-send", "-a", "Whetnotes", title[:60], message[:250]], capture_output=True, timeout=10)
                return
            except (OSError, subprocess.SubprocessError):
                pass
        if self.native():
            try:
                config.SHELL.tray.notify(message[:250], title[:60])
                return
            except Exception:
                pass
        with self.qlock:
            self.queue.append({"title": title, "message": message})
            del self.queue[:-20]

    def take(self):
        with self.qlock:
            out, self.queue = self.queue, []
        return out

    def check(self, now=None):
        """One pass. Returns what was sent, for testing."""
        now = now or datetime.now().replace(second=0, microsecond=0)
        settings = prefs.read_settings()
        if not settings.get("notify", True):
            return []
        sent = []
        try:
            items = due_items()
        except OSError:
            return []
        today = now.date()
        h, m = clock_time(settings.get("summaryTime"))
        key = "summary " + today.isoformat()
        if settings.get("notifySummary", True) and (now.hour, now.minute) >= (h, m) and key not in self.sent:
            over = [i for i in items if i["date"] < today]
            due = [i for i in items if i["date"] == today]
            if over or due:
                head = ", ".join(x for x in (f"{len(due)} due today" if due else "", f"{len(over)} overdue" if over else "") if x)
                lines = [(i["at"].strftime("%H:%M ") if i["at"] else "") + i["text"] for i in sorted(due, key=lambda i: i["at"] or now)]
                lines += ["Overdue: " + i["text"] for i in over]
                msg = "\n".join(lines[:4]) + (f"\n…and {len(lines) - 4} more" if len(lines) > 4 else "")
                self.send(f"Whetnotes: {head}", msg)
                sent.append(("summary", head))
            self.remember(key, now)
        try:
            lead = max(0, int(settings.get("notifyLead", 15)))
        except (TypeError, ValueError):
            lead = 15
        for i in items:
            at = i["at"]
            if not at:
                continue
            mins = (at - now).total_seconds() / 60
            if -60 <= mins <= lead:
                key = f"at {at.isoformat(timespec='minutes')} {i['list']} {i['text']}"
                if key in self.sent:
                    continue
                when = "now" if mins <= 0 else f"in {round(mins)} minute{'s' if round(mins) != 1 else ''}"
                if not (settings.get("reminderPopup", True) and self.popup(i, when)):
                    self.send(f"Due {when}: {i['text']}"[:60], f"{i['text']}\n{at.strftime('%H:%M')} · {i['list']}")
                sent.append(("at", i["text"]))
                self.remember(key, now)
        # weekly review, e.g. Friday 15:00
        try:
            rday = int(settings.get("reviewDay", 5))
        except (TypeError, ValueError):
            rday = 5
        rh, rm = clock_time(settings.get("reviewTime"), (15, 0))
        key = "review " + today.isoformat()
        if settings.get("weeklyReview", True) and today.isoweekday() == rday and (now.hour, now.minute) >= (rh, rm) and key not in self.sent:
            monday = date.fromordinal(today.toordinal() - today.weekday())
            ticked = done_between(monday, today)
            over = sum(1 for i in items if i["date"] < today)
            nxt = date.fromordinal(monday.toordinal() + 7)
            coming = sum(1 for i in items if nxt <= i["date"] <= date.fromordinal(nxt.toordinal() + 6))
            msg = f"{ticked} ticked this week · {over} overdue · {coming} due next week"
            self.send("Whetnotes: weekly review", msg + "\nOpen Weekly review from the tray icon to see them.")
            sent.append(("review", msg))
            self.remember(key, now)
        return sent

    def popup(self, item, when):
        """A small note with Done and Snooze buttons. Returns False if it can't be shown."""
        if not (config.SHELL and getattr(config.SHELL, "open_popup", None)):
            return False
        rid = f"r{int(time.time() * 1000) % 10**9}{len(self.popups)}"
        self.popups[rid] = {"id": rid, "title": f"Due {when}", "text": item["text"], "list": item["list"],
                            "file": item["file"], "raw": item["raw"],
                            "at": item["at"].strftime("%H:%M") if item["at"] else "", "date": item["date"].isoformat()}
        try:
            config.SHELL.open_popup(rid)
            return True
        except Exception:
            self.popups.pop(rid, None)
            return False

    def run(self):
        time.sleep(5)          # let the window and tray start first
        while True:
            try:
                self.check()
            except Exception:
                pass
            time.sleep(30)


REMINDERS = Reminders()
