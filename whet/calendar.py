"""Calendars: .ics and Markdown term dates in, a read-only .ics feed of due items out."""
import re
from datetime import date, datetime
from . import config, reminders


DATE_LINE = re.compile(r"^\s*[-*+]?\s*(\d{4}-\d{2}-\d{2})(?:\s*(?:to|-|–|until)\s*(\d{4}-\d{2}-\d{2}))?\s+(.+?)\s*$")


def parse_ics(text):
    """All-day and timed events from an .ics file: start date, end date (inclusive), title. Repeats are not expanded."""
    lines = []
    for raw in text.replace("\r\n", "\n").split("\n"):
        if raw[:1] in (" ", "\t") and lines:
            lines[-1] += raw[1:]
        else:
            lines.append(raw)
    events, ev = [], None

    def day(v):
        v = v.split(":")[-1].strip()
        return date(int(v[:4]), int(v[4:6]), int(v[6:8]))
    for line in lines:
        if line == "BEGIN:VEVENT":
            ev = {}
        elif line == "END:VEVENT" and ev is not None:
            try:
                start = day(ev["DTSTART"])
                end = day(ev["DTEND"]) if "DTEND" in ev else start
                if "VALUE=DATE" in ev.get("DTSTART_P", "") and end > start:
                    end = date.fromordinal(end.toordinal() - 1)     # all-day end is exclusive
                title = ev.get("SUMMARY", "Event").replace("\\,", ",").replace("\\;", ";").replace("\\n", " ").strip()
                events.append({"start": start.isoformat(), "end": max(start, end).isoformat(), "title": title[:80]})
            except (KeyError, ValueError):
                pass
            ev = None
        elif ev is not None and ":" in line:
            name, value = line.split(":", 1)
            key = name.split(";")[0].upper()
            if key in ("DTSTART", "DTEND", "SUMMARY") and key not in ev:
                ev[key] = value if key == "SUMMARY" else name + ":" + value
                if key == "DTSTART":
                    ev["DTSTART_P"] = name
    return events


def calendar_events():
    """Events from the calendars folder: '- 2026-12-21 to 2027-01-01 Christmas holiday' lines in .md files, and .ics files."""
    out = []
    if not config.CAL_DIR.exists():
        return out
    for path in sorted(config.CAL_DIR.iterdir(), key=lambda p: p.name.lower()):
        try:
            text = path.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeDecodeError):
            continue
        if path.suffix.lower() == ".ics":
            found = parse_ics(text)
        elif path.suffix.lower() == ".md":
            found = []
            text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
            for line in text.splitlines():
                m = DATE_LINE.match(line)
                if not m:
                    continue
                try:
                    a = date.fromisoformat(m.group(1))
                    b = date.fromisoformat(m.group(2)) if m.group(2) else a
                except ValueError:
                    continue
                found.append({"start": min(a, b).isoformat(), "end": max(a, b).isoformat(), "title": m.group(3)[:80]})
        else:
            continue
        for e in found:
            e["source"] = path.name
        out += found
    return out


def ics_text(value):
    return str(value).replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def ics_fold(line):
    raw = line.encode("utf-8")
    if len(raw) <= 74:
        return line
    parts, cur = [], ""
    for ch in line:
        if len((cur + ch).encode("utf-8")) > 73:
            parts.append(cur)
            cur = ch
        else:
            cur += ch
    parts.append(cur)
    return "\r\n ".join(parts)


def calendar_feed():
    """A read-only iCalendar feed of open items with a due date, for Outlook."""
    import hashlib
    stamp = datetime.now().strftime("%Y%m%dT%H%M%S")
    out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Whetnotes//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
           "X-WR-CALNAME:Whetnotes", "X-PUBLISHED-TTL:PT15M", "REFRESH-INTERVAL;VALUE=DURATION:PT15M"]
    for i in reminders.due_items():
        uid = hashlib.sha1(f"{i['file']}|{i['raw']}".encode("utf-8")).hexdigest()[:24] + "@checklists"
        out += ["BEGIN:VEVENT", f"UID:{uid}", f"DTSTAMP:{stamp}"]
        if i["at"]:
            end = datetime.fromtimestamp(i["at"].timestamp() + 30 * 60)
            out += [f"DTSTART:{i['at'].strftime('%Y%m%dT%H%M%S')}", f"DTEND:{end.strftime('%Y%m%dT%H%M%S')}"]
        else:
            nxt = date.fromordinal(i["date"].toordinal() + 1)
            out += [f"DTSTART;VALUE=DATE:{i['date'].strftime('%Y%m%d')}", f"DTEND;VALUE=DATE:{nxt.strftime('%Y%m%d')}", "TRANSP:TRANSPARENT"]
        out += [ics_fold("SUMMARY:" + ics_text(i["text"])), ics_fold("DESCRIPTION:" + ics_text("From the checklist: " + i["list"])), "END:VEVENT"]
    out.append("END:VCALENDAR")
    return "\r\n".join(out) + "\r\n"
