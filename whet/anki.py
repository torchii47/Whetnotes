"""Importing Anki decks as notes of flashcards ("question :: answer" lines, one note per deck).

Reads an .apkg / .colpkg export (a zip holding Anki's SQLite collection) or Anki's "Notes in Plain Text" export.
The newest Anki exports compress the collection with zstd; Python can only read that from 3.14 (or with the
zstandard package), so for those Anki has to export with "Support older Anki versions" ticked, or as plain text.
Cards start new here: Anki's review history isn't brought over."""
import csv
import html
import io
import json
import re
import sqlite3
import tempfile
import zipfile
from datetime import date
from pathlib import Path

from . import config, fileio

CLOZE = re.compile(r"\{\{c(\d+)::(.*?)(?:::(.*?))?\}\}", re.S)
TAG = re.compile(r"<[^>]+>")
BREAKS = re.compile(r"<\s*(br|/div|/p|/li|/h\d)\s*/?\s*>", re.I)


class AnkiError(ValueError):
    """Shown to the person as it is."""


def to_text(field):
    """An Anki field (HTML) as one line of plain text with Markdown kept to what a card line can hold."""
    s = re.sub(r"\[sound:[^\]]*\]", "", field)
    s = re.sub(r"<img[^>]*>", " [image] ", s, flags=re.I)
    s = re.sub(r"<\s*(b|strong)\s*>(.*?)<\s*/\s*(b|strong)\s*>", r"**\2**", s, flags=re.I | re.S)
    s = re.sub(r"<\s*(i|em)\s*>(.*?)<\s*/\s*(i|em)\s*>", r"*\2*", s, flags=re.I | re.S)
    s = BREAKS.sub(" / ", s)
    s = html.unescape(TAG.sub("", s))
    s = re.sub(r"\s+", " ", s).strip(" /")
    return s.replace(" :: ", " : ").replace("::", ":")


def cards_of(fields):
    """(question, answer) pairs from one Anki note: cloze notes give one card per cloze number."""
    if not fields:
        return []
    first = fields[0]
    numbers = sorted({int(n) for n, _, _ in CLOZE.findall(first)})
    if numbers:
        out = []
        for n in numbers:
            answers = []

            def hide(m, n=n, answers=answers):
                if int(m.group(1)) == n:
                    answers.append(m.group(2))
                    return f"[{m.group(3)}]" if m.group(3) else "[…]"
                return m.group(2)
            q = CLOZE.sub(hide, first)
            extra = to_text(fields[1]) if len(fields) > 1 else ""
            out.append((to_text(q), "; ".join(to_text(a) for a in answers) + (f" ({extra})" if extra else "")))
        return out
    return [(to_text(first), to_text(fields[1]) if len(fields) > 1 else "")]


def read_collection(db_path):
    """{deck name: [(question, answer), ...]} from an Anki SQLite collection (old or new layout)."""
    con = sqlite3.connect(str(db_path))
    try:
        decks = {}
        try:
            raw = con.execute("SELECT decks FROM col").fetchone()
            if raw and raw[0]:
                decks = {int(k): v.get("name", "Anki") for k, v in json.loads(raw[0]).items()}
        except (sqlite3.Error, ValueError):
            pass
        if not decks:
            try:
                decks = {int(i): n for i, n in con.execute("SELECT id, name FROM decks")}
            except sqlite3.Error:
                decks = {}
        deck_of = {}
        for nid, did in con.execute("SELECT nid, did FROM cards ORDER BY ord"):
            deck_of.setdefault(nid, did)
        out = {}
        for nid, flds in con.execute("SELECT id, flds FROM notes ORDER BY id"):
            name = str(decks.get(deck_of.get(nid), "Anki")).replace("\x1f", "::")
            out.setdefault(name, []).extend(cards_of(flds.split("\x1f")))
        return out
    finally:
        con.close()


def read_package(data):
    try:
        z = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise AnkiError("That isn't an Anki package (.apkg). In Anki: File > Export, Anki Deck Package.")
    names = set(z.namelist())
    blob = None
    for legacy in ("collection.anki21", "collection.anki2"):
        if legacy in names:
            blob = z.read(legacy)
            if legacy == "collection.anki2" and "collection.anki21b" in names:
                blob = None              # just a placeholder telling old Anki versions to update
            break
    if blob is None and "collection.anki21b" in names:
        blob = unzstd(z.read("collection.anki21b"))
    if blob is None:
        raise AnkiError("Couldn't find the cards in that file. In Anki, export the deck again as an Anki Deck Package.")
    with tempfile.TemporaryDirectory() as tmp:
        db = Path(tmp) / "collection.sqlite"
        db.write_bytes(blob)
        try:
            return read_collection(db)
        except sqlite3.Error as err:
            raise AnkiError(f"Couldn't read the cards in that file ({err}).")


def unzstd(blob):
    for loader in (lambda: __import__("compression.zstd", fromlist=["decompress"]).decompress,
                   lambda: __import__("zstandard").ZstdDecompressor().decompress):
        try:
            return loader()(blob)
        except Exception:
            continue
    raise AnkiError("This deck was exported by a recent Anki in a compressed format Whetnotes can't read yet. "
                    "In Anki: File > Export, tick \"Support older Anki versions\", and import that file. "
                    "Or export as \"Notes in Plain Text\".")


def read_text_export(text, default_deck):
    """Anki's "Notes in Plain Text" (.txt), or any tab/comma separated question, answer file."""
    settings = {}
    rows = []
    for line in text.splitlines():
        if line.startswith("#") and ":" in line and not rows:
            k, v = line[1:].split(":", 1)
            settings[k.strip().lower()] = v.strip()
        else:
            rows.append(line)
    sep = {"tab": "\t", "comma": ",", "semicolon": ";", "pipe": "|", "space": " ", "colon": ":"}.get(
        settings.get("separator", "").lower(), settings.get("separator") or None)
    if not sep:
        sample = "\n".join(rows[:20])
        sep = "\t" if "\t" in sample else ";" if sample.count(";") > sample.count(",") else ","
    skip = set()
    for key in ("guid column", "notetype column", "deck column", "tags column"):
        if settings.get(key, "").isdigit():
            skip.add(int(settings[key]) - 1)
    deck_col = int(settings["deck column"]) - 1 if settings.get("deck column", "").isdigit() else None
    out = {}
    for fields in csv.reader(rows, delimiter=sep[0]):
        if not fields:
            continue
        deck = fields[deck_col] if deck_col is not None and deck_col < len(fields) else default_deck
        kept = [f for i, f in enumerate(fields) if i not in skip]
        out.setdefault(deck or default_deck, []).extend(cards_of(kept))
    return out


def import_file(name, data):
    """Turn an Anki export into notes. Returns {"notes": [their files], "cards": n, "skipped": n}."""
    ext = Path(name).suffix.lower()
    if ext in (".apkg", ".colpkg"):
        decks = read_package(data)
    elif ext in (".txt", ".tsv", ".csv"):
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("latin-1")
        decks = read_text_export(text, Path(name).stem)
    else:
        raise AnkiError("Choose an Anki .apkg file, or a plain-text export (.txt).")
    folder = config.NOTES_DIR / "Anki"
    folder.mkdir(parents=True, exist_ok=True)
    made, count, skipped = [], 0, 0
    for deck, cards in decks.items():
        good = [(q, a) for q, a in cards if q and a]
        skipped += len(cards) - len(good)
        if not good:
            continue
        title = re.sub(r"\s*::\s*", " - ", deck).strip() or "Anki"
        target = folder / fileio.name_for(title, folder=folder, fallback="Anki")
        body = (f"# {title}\n\nImported from Anki on {date.today().isoformat()}: {len(good)} card"
                f"{'' if len(good) == 1 else 's'}. Each line is a flashcard (question :: answer).\n\n"
                + "\n".join(f"- {q} :: {a}" for q, a in good) + "\n")
        fileio.write_text(target, body)
        made.append(target.relative_to(config.NOTES_DIR).as_posix())
        count += len(good)
    if not made:
        raise AnkiError("No cards with both a question and an answer were found in that file.")
    return {"notes": made, "cards": count, "skipped": skipped}
