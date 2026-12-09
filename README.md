# Whetnotes

A paper-style notes and checklist app that runs on your own computer. Every checklist and note is a plain Markdown file, so you can also open them in VS Code, Notepad or Obsidian. Nothing is sent anywhere: the app is a small Python server on `127.0.0.1` with a single-page front end.

## What it does

- **Checklists:** sections, due dates and times (`@2026-12-29 14:00`), repeats (`@every monday`), tags, reminders, a Today view, a calendar with an `.ics` feed, a weekly review and an archive.
- **Notes:** Obsidian-style Markdown with live preview, `[[links]]`, embeds, backlinks, a graph, canvases (JSON Canvas), maths (KaTeX), code highlighting (highlight.js), Mermaid diagrams, footnotes, block links, search filters, query blocks, bases (tables of notes), typed properties, flashcards, citations from BibTeX, tabs, a right pane, slides, audio recording, a web clipper and several vaults.
- **Themes:** five built-in themes and a theme designer (colour wheel, fonts from your computer, a colour and font for every Markdown element).
- **Syncing:** share the folder through OneDrive or similar, or turn on the built-in Git sync.

## Download

Get the latest version from the **Releases** page (on the right of the repository's main page). Nothing else needs installing.

- **Windows:** download `Whetnotes-…-windows.zip`, unzip it anywhere (for example into `Documents`), and run `Whetnotes.exe` inside the `Whetnotes` folder. The first time, Windows SmartScreen may say it protected your PC: click **More info**, then **Run anyway**. The app's window uses Microsoft Edge WebView2, which Windows 10 and 11 already have.
- **Mac (Apple silicon):** download `Whetnotes-…-mac.zip`, open it, and drag `Whetnotes.app` into Applications. The first time, macOS says it can't check the app for malicious software: open **System Settings > Privacy & Security**, scroll down and click **Open Anyway**.
- **Linux:** download `Whetnotes-…-linux.tar.gz`, unpack it, and run `Whetnotes/Whetnotes`. It opens in your web browser. Use **Quit Whetnotes** in the command palette (Ctrl+P) to stop it. Reminders use `notify-send` if your desktop has it.

The downloaded app keeps your checklists and notes in a `Whetnotes` folder in your Documents folder. To keep them somewhere else, such as OneDrive, iCloud Drive or a USB stick, choose the folder in Preferences › Where your notes are kept. The app checks this repository's latest release a few times a day and offers to update itself (Preferences › Updates): it downloads the build for your system, swaps it in and restarts. Your data stays where it is. You can also update by hand by replacing the app.

To sync your computers, either choose the same cloud folder on each, or use Preferences › Set up syncing… with a private Git repository (for example on GitHub): paste its address on each computer and Whetnotes does the rest.

The builds aren't signed with a paid developer certificate, which is why Windows and macOS warn the first time.

## Running it from the code

You need Python 3.9 or later (a Mac's own Python is fine). There is nothing else to install for the basic version.

- **Windows:** double-click `Open Whetnotes.bat`.
- **Mac:** run `chmod +x "Open Whetnotes.command"` once, then double-click it. The first time, it sets up its own small Python set-up in `~/Library/Application Support/Whetnotes/python` (so its window library never touches the Mac's Python) and adds **Whetnotes** to Applications; after that, open it like any other app.
- **Anywhere:** `python whetnotes.py`, then open <http://127.0.0.1:8767>.

For a window of its own (with a tray icon and a mini note on Windows):

```
pip install --user pywebview pystray
```

`Guide.html` is the full user guide: open it in a browser, or press F1 in the app. `DATA-FORMAT.md` describes every file the app reads and writes, for anyone writing another app that works with the same folder.

## How the code is laid out

- `whetnotes.py` starts the app. The app itself is the `whet` package: `config` (folders and fixed settings), `fileio`, `prefs`, `vaults`, `library` (notes and lists on disk, history, citations), `calendar`, `reminders`, `themes`, `clipper`, `gitsync`, `github` (Sign in with GitHub), `updater`, `anki`, `runner` (running code blocks), `zotero`, `webserver` (the local server the page talks to), and the windows: `native`, `win` (Windows: tray, mini note, hotkey), `mac` (menu bar, menus, Whetnotes.app, open at login) and `main`.
- The page is `index.html` with `css/whetnotes.css` and the scripts in `js/`, loaded in order and sharing one set of names: `core`, `render`, `notes`, `graph`, `fsrs`, `notes-more`, `commands`, `canvas`, `app`, `prefs`, `shell`, `extras` (which starts everything).
- Folders the app reads change while it runs (switching vaults or data folders), so other modules use them as `config.NOTES_DIR` and so on, never a copy.

## Tests

```
python -m unittest discover -s tests -t .
```

They start real copies of the app with throwaway folders and test it through the same requests the page makes: notes and lists, conflicts, Git syncing between two "computers" (a local repository, no network), the data folder, flashcard scheduling and Anki import, running code (each language that's installed), citations, the Mac app and login item, and that the page loads without a script error. The page tests need Node.js; for the full page load also run `npm install --prefix tests/js` (jsdom). GitHub runs them on Mac, Windows and Linux with Python 3.9 and 3.13 on every push (`.github/workflows/tests.yml`).

## Your data

Run from the code, the app makes `checklists/`, `notes/`, `templates/`, `calendars/` and `settings.json` beside `whetnotes.py` (the downloaded app uses Documents/Whetnotes instead), and keeps per-computer settings in `%LOCALAPPDATA%\Whetnotes` (Windows) or `~/Library/Application Support/Whetnotes` (Mac). The `.gitignore` here keeps all of that out of the repository.

**Use a copy for your own notes, not this repository.** The app's Git sync commits your notes and checklists, so it refuses to run inside a clone of this repository. Copy the files into a folder of their own, and turn on Git sync there if you want it.

## Included libraries

These are in `vendor/` so the app works offline. Each folder holds its licence.

- [KaTeX](https://katex.org) (MIT)
- [highlight.js](https://highlightjs.org) (BSD 3-Clause)
- [Mermaid](https://mermaid.js.org) (MIT)

## Making a release

Publish a release on GitHub (Releases > Draft a new release, give it a tag such as `v1.0.0`, then Publish). The workflow in `.github/workflows/release.yml` then builds the Windows, Mac and Linux versions on GitHub's own machines, checks each one starts, and attaches them to the release, which takes about ten minutes. To build one yourself: `pip install pyinstaller pillow pywebview pystray`, then `python packaging/make_icon.py` and `pyinstaller packaging/whetnotes.spec`.
