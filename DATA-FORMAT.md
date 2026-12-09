# Whetnotes: data format

Whetnotes was called Checklists until December 2026; the lists folder keeps the name `checklists/`.

This document describes the files a phone or iPad app needs to read and write so that it works alongside the desktop app on Windows and Mac. Everything is a plain file. There is no database.

All text files are UTF-8 with `\n` line endings. A byte-order mark is accepted when reading but never written.

## 1. Folder layout

```
Whetnotes/
  checklists/                 lists (.md), at the top or in sub-folders
    Work/Plan.md              a list inside a folder ("Work")
    _archive/                 archived lists (flat, no sub-folders)
    _backups/  _bin/          the app's daily copies and deleted files: don't show these
  notes/                      notes (.md) and canvases (.canvas), at the top or in sub-folders
    attachments/              pictures, PDFs and other files used by notes (flat)
    _templates/               note templates (.md)
    _flashcards.json          flashcard review progress
    _bookmarks.json           bookmarks (section 6b)
    Clippings/                web pages saved by the clipper (an ordinary folder)
    *.bib                     BibTeX files used for citations
    _backups/  _bin/          as above
  templates/                  list templates (.md)
  calendars/                  term dates (.md) and .ics files shown on the calendar
  settings.json               shared look-and-feel settings
  vaults/                     extra vaults made in the app: each is a folder laid out like notes/
  themes/                     themes the person chose to sync (section 8b)
```

**Vaults.** A vault is a separate notes folder with its own attachments, templates, flashcards and bookmarks. `notes/` is the main vault. Vaults made in the app go in `vaults/<name>/`; a vault can also be any folder elsewhere on the device. Which vaults exist and which one is open are per-device settings, so a mobile app only needs to handle `notes/` unless it wants to offer the same.

Rules for any app:

- Skip every file or folder whose name starts with `.` or `_`, except the named files above (`_flashcards.json`, `_bookmarks.json`, `_templates`, `_archive`).
- In `notes/`, the top-level `attachments` folder holds files, not notes.
- A file's path relative to `checklists/` or `notes/` is its identity, for example `Work/Plan.md` or `MSc/Week 1.md`. Folder separators are always `/`.
- File names may not contain `\ / : * ? " < > |` or control characters. They may not start with `.` or end with `.`.

## 2. Saving safely

Two or more apps may edit the same folder, synced by OneDrive or Git. To avoid losing changes:

1. **Write atomically.** Write to `<name>.tmp` beside the file, then rename it over the original.
2. **Check before saving.** Remember the file's modification time when you read it. Before you save, check whether it has changed. If it has, reload the file and apply your change again; don't save over it. File systems only update modification times every few milliseconds (every second on some), so after saving, make sure the time has moved on from what it was before; if not, set it a little later. Whetnotes does this, so another app can trust that a save by Whetnotes always changes it.
3. **Keep what you don't understand.** Keep unknown lines, and unknown parts inside `<!-- -->` comments, exactly as they are.
4. **Delete by moving.** Move a deleted file to `_bin/` in the same top folder, named `<name> (deleted YYYY-MM-DD HHMMSS).md`. Never delete it outright.
5. **Conflict copies.** Files named `<name> (from other computer).md` come from Git sync. Files with a computer name added come from OneDrive. Show these copies as normal notes, so the user can compare them and tidy up.

## 3. Checklists (`checklists/**/*.md`)

```markdown
# Weekly admin <!-- pink; group: Work -->

Optional intro lines (shown under the title).

## This week <!-- blue -->
- [ ] Mark Year 13 drafts @2026-12-14 09:00 #marking
- [x] Book room <!-- done 2026-12-07; pin -->
- [-] Order paper
  - [ ] Sub-item (indent with 2 spaces per level)
  An indented line that isn't an item is the item's note.
- [ ] Team meeting @every monday @2026-12-14 <!-- last 2026-12-07 -->

## Later
- [ ] Read [[Assessment policy]]
```

| Part | Meaning |
|---|---|
| `# Title` | The first `# ` line is the list's title. If there isn't one, the file name is the title. |
| `## Section` | Starts a section. Items before the first `##` belong to an untitled section. |
| `- [ ]` / `- [x]` / `- [-]` | Open, ticked, not needed. `*` or `+` can be used instead of `-`, and `X` instead of `x`. "Not needed" items don't count towards progress. |
| Indentation | 2 spaces per level for sub-items. Ticking a parent ticks its children. |
| Other lines | Kept as notes. An indented non-item line directly under an item is that item's note. |
| `#word` | A tag: a letter followed by letters, digits, `_` or `-`. Not a tag when it comes straight after a letter or digit. |
| `[[Name]]`, `[[Name#Heading\|text]]` | A link to a note or list (see section 4). |

### End-of-line comments

The app stores extra details in a comment at the very end of a line. Parts are separated by `;`.

- **Title line:** `pink` (a colour: `yellow peach pink lilac blue mint sage stone`), `group: Name` (a sidebar group, used only for lists that aren't in a folder).
- **Section line:** a colour.
- **Item line:**
  - `done YYYY-MM-DD`: the date it was ticked. Write this whenever you tick an item; remove it when you untick.
  - `pin`: show it on Today even with no date.
  - `last YYYY-MM-DD`: when a repeating item was last done.
  - Anything else: keep it unchanged.

### Due dates and repeats (in the item text)

- `@YYYY-MM-DD` is the due date. `@YYYY-MM-DD HH:MM` (24-hour) adds a time, which is used for reminders.
- Repeats are written as `@every day`, `@every weekday`, `@every week`, `@every fortnight`, `@every month` or `@every year`. Other forms:
  - a number of days, weeks or months: `@every 3 days`, `@every 2 weeks`, `@every 6 months`
  - days of the week: `@every monday`, `@every mon and thu`, `@every tue, fri`
  - a day of the month: `@every 15th`
  - short forms: `@daily`, `@weekly`, `@monthly`, `@yearly`, `@weekdays`, `@fortnightly`

  Day names may be shortened (`mon`, `tues`, `thurs`...). `@every other monday` means every second Monday.
- Ticking a repeating item doesn't tick it. Instead:
  1. Move its `@date` on to the next date in the repeat, keeping any time.
  2. Set `last <today>` in the comment.
  3. Untick its sub-items.
- The desktop app converts natural dates (`@fri 9am`, `@tomorrow`) into `@YYYY-MM-DD HH:MM` when an item is saved. Files therefore only ever hold the exact form, and a mobile app may do the same.

## 4. Notes (`notes/**/*.md`)

Notes use the same Markdown as Obsidian, so an Obsidian-compatible renderer covers most of it.

- **Properties:** a YAML-style block between `---` lines at the very top, for example:
  - `tags: [msc, maths]`
  - `word-goal: 2000`
  - `date: 2026-12-08`
- **Links:**
  - `[[Name]]` links to the note whose file name (without `.md`) is `Name`, in any folder. If two folders have one, the shallower one wins. `[[Folder/Name]]` picks one exactly.
  - If no note has that name, a list whose title or file name matches is used.
  - `[[Name#Heading]]` links to a heading. `[[Name|shown text]]` shows different text. `[[#Heading]]` is a heading in the same note.
  - `[[Name#^id]]` links to a block. A block is marked by ` ^id` at the end of its last line (letters, digits and `-`). The block is that paragraph, or that list item with anything indented under it. `^id` on a line of its own marks the paragraph above.
- **Embeds:**
  - `![[Name]]` or `![[Name#Heading]]` shows another note, or part of it.
  - `![[Name#^id]]` shows one block (see block ids below).
  - `![[List title]]` shows a checklist. Its boxes can be ticked; ticking one changes the list file, not the note.
- **Attachments:**
  - `![[file.png]]` or `![[file.png|300]]` (sets the width) shows a picture.
  - `![[file.pdf]]`, `![[file.docx]]`, `![[talk.mp3]]` and similar show a file card or a player.
  - `[[file.pdf#page=12]]` links to page 12 of a PDF.
  - The files themselves are in `notes/attachments/`, and links use the bare file name.
  - Allowed types: png jpg jpeg gif webp bmp pdf doc docx ppt pptx xls xlsx odt odp ods rtf pages key numbers zip txt csv py mp3 m4a wav webm ogg oga mp4 mov. Audio recorded in the app is saved as `Recording YYYY-MM-DD HHMMSS.webm`.
- **Tasks:**
  - `- [ ] text` and `- [x] text`, using the date and repeat rules from section 3.
  - Tasks inside ``` code blocks or the properties block are ignored.
  - Tasks with a date show on Today, the calendar and in reminders. When a task is ticked from Today, only `[ ]` becomes `[x]`; notes get no `<!-- done -->` comment.
- **Flashcards:** a line written `Question :: Answer`. A leading `- ` is allowed. The ` :: ` needs a space on each side.
- **Citations:**
  - `[@key]` or `[@key, p. 4]` refer to entries in any `notes/*.bib` file.
  - The reference list is written in Harvard style.
- **Other syntax:**
  - `$...$` and `$$...$$` (maths, rendered with KaTeX)
  - fenced code with a language
  - tables
  - `==highlight==` and `~~strike~~`
  - callouts: `> [!note] Title`, and `> [!tip]- Title` for a folded one
  - footnotes: `text[^1]` with `[^1]: The note.` on its own line anywhere in the note, and inline footnotes `text^[The note.]`. Footnotes are numbered in the order they are first used.
  - comments: `%% hidden %%` within a line, or a `%%` line, then any lines, then a closing `%%` line. Comments are not shown when reading.
  - diagrams: a ```` ```mermaid ```` code block (Mermaid 11)
- **Live blocks** (shown as results; the text stays as written):
  - ```` ```query ```` holds one search, written with the search filters below. It shows the matching notes.
  - ```` ```base ```` is a table of notes. Its lines are `key: value`:
    - `filter:` a search, as below (empty means every note)
    - `view:` `table`, `cards` or `list`
    - `columns:` comma-separated. `file`, `folder`, `tags`, `modified`, `words`, `links` and `backlinks` are built in; any other name is a property
    - `sort:` a column, then `asc` or `desc`
    - `group:` a column
    - `limit:` a number (default 200)
    - `name:` a title
- **Search filters** (the search box, query blocks, bases and graph groups all use them):
  - words match anywhere; `"exact phrase"`; `-word` excludes; `OR` between alternatives; `( )` groups; `/regex/`
  - `tag:#msc`, `path:MSc`, `file:week`, `content:word`
  - `line:(a b)` and `section:(a b)`: all of the words on one line, or under one heading
  - `task:word`, `task-todo:word`, `task-done:word`
  - `[status]` has the property; `[status:draft]` contains; `[status:=draft]` equals exactly; `[score:>3]` and `[due:<2027-01-01]` compare numbers or dates
- **Tags:**
  - `#word` in the text, plus `tags:` in the properties.
  - Nested tags (`#msc/maths`) are allowed in notes.

### Templates (`notes/_templates/*.md`, `templates/*.md`)

These placeholders are replaced when a note or list is made:

- `{{title}}`: the name of the new note or list
- `{{date}}`: today, as `YYYY-MM-DD`
- `{{time}}`: the time, as `HH:MM`
- `{{date+N}}` and `{{date-N}}`: N days after or before today (list templates only)

A note template called `Daily` is used for the daily note, `Daily/YYYY-MM-DD.md`.

## 5. Canvases (`notes/**/*.canvas`)

Canvases use [JSON Canvas 1.0](https://jsoncanvas.org), the format Obsidian uses. Every card is an object in `nodes`, and every line between cards is an object in `edges`.

```json
{
  "nodes": [
    {"id": "a1b2c3d4e5f60718", "type": "text", "text": "Markdown here", "x": 0, "y": 0, "width": 260, "height": 120, "color": "4"},
    {"id": "…", "type": "file", "file": "MSc/Week 1.md", "subpath": "#Heading", "x": 400, "y": 0, "width": 400, "height": 400},
    {"id": "…", "type": "file", "file": "attachments/diagram.png", "x": 0, "y": 300, "width": 320, "height": 240},
    {"id": "…", "type": "link", "url": "https://example.com", "x": 0, "y": 600, "width": 300, "height": 100},
    {"id": "…", "type": "group", "label": "Week 1", "x": -40, "y": -60, "width": 900, "height": 800}
  ],
  "edges": [
    {"id": "…", "fromNode": "a1b2…", "fromSide": "right", "toNode": "…", "toSide": "left", "toEnd": "arrow", "label": "see"}
  ]
}
```

- **`file`:** a path relative to `notes/`.
- **`color`:** `"1"` to `"6"` (red, orange, yellow, green, cyan, purple), or a `#rrggbb` hex colour.
- **Arrow ends:** `fromEnd` and `toEnd` are `"none"` or `"arrow"`. If they are missing, `toEnd` is `"arrow"` and `fromEnd` is `"none"`.
- **Groups:** a group is drawn behind the other cards. Moving a group moves the cards that sit entirely inside it.
- **Lists on a canvas:** a text card whose text is `![[List title]]`.
- **Unknown fields:** keep them unchanged.

## 6. Flashcard progress (`notes/_flashcards.json`)

```json
{"cards": {"<id>": {"s": 11.32, "d": 5.28, "reps": 2, "lapses": 0, "ivl": 11, "due": "2026-12-19", "last": "2026-12-08"}}}
```

- `s`: stability, in days (how long until the chance of remembering the card falls to 90%).
- `d`: difficulty, 1 (easy) to 10 (hard).
- `due`, `last`: when it's next due, and when it was last reviewed (`YYYY-MM-DD`).
- `ivl`: the days from `last` to `due`. `reps`, `lapses`: how many reviews, and how many of those were "Again".

Cards saved by older versions of Whetnotes have `ease` and `ivl` instead of `s` and `d`. Keep them as they are; the
next review turns them into the new form (`s` = `ivl`, `d` from `ease`, see `fromOld` in `js/fsrs.js`).

`<id>` is a 32-bit FNV-1a hash of the question, written in base 36. To make it:

1. Trim the question and convert it to lower case.
2. Start with `h = 0x811c9dc5`.
3. For each Unicode code point `c`: `h = (h XOR c) × 0x01000193`, keeping the result to 32 bits (unsigned).

Cards whose `due` date is today or earlier (or that have no entry yet) are due.

Grades are 0 Again, 1 Hard, 2 Good and 3 Easy. Scheduling is **FSRS-5** with its published default parameters, the
method Anki uses; `js/fsrs.js` is the reference (about 80 lines, no dependencies) and `tests/test_flashcards.py`
checks it. In short, with `G` = grade + 1 and `R(t, S) = (1 + 19/81 · t/S)^-0.5` for a card last seen `t` days ago:

- **New card:** `S = w[G-1]`, `D = w4 − e^(w5·(G−1)) + 1`.
- **Seen again the same day:** `S = S · e^(w17·(G − 3 + w18))`.
- **Remembered (G = 2, 3, 4):** `S = S · (1 + e^w8 · (11 − D) · S^−w9 · (e^(w10·(1−R)) − 1) · (w15 if Hard) · (w16 if Easy))`.
- **Forgotten (G = 1):** `S = min(S, w11 · D^−w12 · ((S+1)^w13 − 1) · e^(w14·(1−R)))`, and it's due again today.
- **Difficulty:** `D = w7 · D₀(4) + (1 − w7) · (D − w6·(G−3) · (10−D)/9)`, kept between 1 and 10.
- **Next due:** `round(S / (19/81) · (retention^−2 − 1))` days, at least 1 (that's `S` days at 90%). `retention` is the
  shared setting `cardRetention` (0.8 to 0.95, default 0.9).

Notes made by "Import from Anki" are ordinary notes in `notes/Anki/`, one per deck, with `- question :: answer` lines.

## 6b. Bookmarks (`notes/_bookmarks.json`)

```json
{"items": [
  {"type": "file", "path": "MSc/Week 1.md"},
  {"type": "file", "path": "MSc/Week 1.md", "subpath": "#Reading"},
  {"type": "folder", "path": "MSc"},
  {"type": "search", "query": "tag:#exam -path:Archive"},
  {"type": "group", "title": "Term 1", "items": [ ... the same kinds, nested ... ]}
]}
```

- `path` is relative to the vault, like every other note path. `subpath` is `#Heading` or `#^blockid`.
- Any item may have a `title`, shown instead of the file name or search.
- If the file is missing, an older version of the app kept starred notes per device; the app copies those in once.

## 7. Calendars (`calendars/`)

- **`.md` files:** each line `- YYYY-MM-DD Title` or `- YYYY-MM-DD to YYYY-MM-DD Title` is an event. Text inside `<!-- -->` is ignored.
- **`.ics` files:** each `VEVENT`'s `DTSTART` and `DTEND` dates are read. Repeat rules are not expanded.

## 8. Settings

- **`settings.json` (shared):** `theme` (`paper legal graph kraft night`), `textSize` (`small normal large xl`), `handwriting` (true/false), `miniColour` and `miniSource`. Also:
  - `propTypes`: `{"score": "number", ...}`, the type chosen for each property name (`text list number checkbox date datetime`). A property without one is typed from its value.
  - `uniqueFolder`: where unique notes (named `YYYYMMDDHHmm`) go.
  - `clipFolder`: where the web clipper saves pages (default `Clippings`).
  - `theme` may also be `custom:<name>`, a theme from `themes/` (section 8b).
  - `cardRetention`: how likely you should be to remember a flashcard when it comes back (section 6).

  Add your own keys if you need them, but keep the ones that are already there.
- **Per-device settings:** window position, reminders, the quick-add key, Git sync, the list of vaults, `dataFolder` (where this device keeps the `Whetnotes` folder, if not the usual place), `bibFiles` (extra .bib files, such as a Zotero export, by full path) and `codeRun` / `codeTimeout` (whether code blocks may run, and for how long) are kept on each device, outside the synced folder. `codeRun` must never be taken from a synced file: a note shared by someone else shouldn't be able to turn running code on. Open tabs, the right pane, saved layouts, graph filters and colour groups are kept in the app's own browser storage on each device. A mobile app should keep its own settings on the device too.

## 8b. Themes (`themes/<name>.json`)

Themes made in the app's theme designer. A theme is kept on the device that made it (outside the synced folder) unless the person ticks "Sync", which puts it in `themes/`. The theme in use is `theme` in settings.json when it is a built-in or synced theme, or the per-device `localTheme` when it is a theme kept on that device only.

```json
{
 "format": "whetnotes-theme", "version": 1, "name": "Sea", "base": "paper",
 "colours": {"desk": "#2f5d6b", "paper": "#eef6f7", "ink": "#24221f", "...": "..."},
 "pattern": {"kind": "lines", "colour": "#b9d6dd", "size": 30, "texture": true},
 "fonts": {"hand": "Ink Free", "serif": "", "ui": "", "mono": ""},
 "elements": {"h1": {"colour": "#0b4f6c", "font": "Georgia"}},
 "code": {"keyword": "#1f3d8a", "string": "#8a4300", "number": "#7b2d86", "comment": "#615a4f", "title": "#24221f", "attr": "#615a4f"}
}
```

- **`colours`:** `#rrggbb` values for `desk paper margin bind bind-ink desk-ink desk-soft ink ink-soft ink-faint pen warn stamp line rule surface tint code hover on hi over track`. `paper` is the paper, `desk` around it, `bind` the top bar, `pen` links and ticks, `hi` the highlighter.
- **`pattern.kind`:** `plain lines grid dots`; `size` is the spacing in pixels (8 to 80); `texture` adds the paper speckle.
- **`fonts`:** font family names; empty means the app's own. A font the device doesn't have falls back to the app's own.
- **`elements`:** optional colour and font for `title body h1 … h6 strong em del mark link tag code pre quote marker task th td callout math fn comment props editor item`. Missing means default.
- Anything else in the file is ignored. Colours that aren't `#rrggbb` are ignored, and quotes and brackets are taken out of font names.

## 9. Syncing a mobile app

- **iPad and iPhone:** the OneDrive app's Files provider (or OneDrive's own SDK) can read and write the same `Whetnotes` folder. Follow the rules in section 2.
- **Git:** works too (the folder is a normal repository when Git sync is on, holding only the data: the app's own files are in `.gitignore`). The desktop app's merge rule is that when both sides changed a file, the local copy stays and the other side's copy is saved as `<name> (from other computer).<ext>`.
- **Reminders:** a mobile app can schedule its own local notifications from the `@date time` items it reads.
