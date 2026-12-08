# Whetnotes

A paper-style notes and checklist app that runs on your own computer. Every checklist and note is a plain Markdown file, so you can also open them in VS Code, Notepad or Obsidian. Nothing is sent anywhere: the app is a small Python server on `127.0.0.1` with a single-page front end.

## What it does

- **Checklists:** sections, due dates and times (`@2026-12-29 14:00`), repeats (`@every monday`), tags, reminders, a Today view, a calendar with an `.ics` feed, a weekly review and an archive.
- **Notes:** Obsidian-style Markdown with live preview, `[[links]]`, embeds, backlinks, a graph, canvases (JSON Canvas), maths (KaTeX), code highlighting (highlight.js), Mermaid diagrams, footnotes, block links, search filters, query blocks, bases (tables of notes), typed properties, flashcards, citations from BibTeX, tabs, a right pane, slides, audio recording, a web clipper and several vaults.
- **Themes:** five built-in themes and a theme designer (colour wheel, fonts from your computer, a colour and font for every Markdown element).
- **Syncing:** share the folder through OneDrive or similar, or turn on the built-in Git sync.

## Running it

You need Python 3.10 or later. There is nothing else to install for the basic version.

- **Windows:** double-click `Open Whetnotes.bat`.
- **Mac:** run `chmod +x "Open Whetnotes.command"` once, then double-click it.
- **Anywhere:** `python whetnotes.py`, then open <http://127.0.0.1:8767>.

For a window of its own (with a tray icon and a mini note on Windows):

```
pip install --user pywebview pystray
```

`README.txt` is the full user guide. `DATA-FORMAT.md` describes every file the app reads and writes, for anyone writing another app that works with the same folder.

## Your data

The app makes `checklists/`, `notes/`, `templates/`, `calendars/` and `settings.json` beside `whetnotes.py`, and keeps per-computer settings in `%LOCALAPPDATA%\Whetnotes` (Windows) or `~/Library/Application Support/Whetnotes` (Mac). The `.gitignore` here keeps all of that out of the repository.

**Use a copy for your own notes, not this repository.** The app's Git sync commits your notes and checklists, so it refuses to run inside a clone of this repository. Copy the files into a folder of their own, and turn on Git sync there if you want it.

## Included libraries

These are in `vendor/` so the app works offline. Each folder holds its licence.

- [KaTeX](https://katex.org) (MIT)
- [highlight.js](https://highlightjs.org) (BSD 3-Clause)
- [Mermaid](https://mermaid.js.org) (MIT)
