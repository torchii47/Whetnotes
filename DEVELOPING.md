# Developing Whetnotes

## Running it from the code

You need Python 3.9 or later (a Mac's own Python is fine). There is nothing else to install for the basic version.

- **Windows:** double-click `Open Whetnotes.bat`.
- **Mac:** run `chmod +x "Open Whetnotes.command"` once, then double-click it. The first time, it makes Whetnotes its own small Python set-up in `~/Library/Application Support/Whetnotes/python`, so its window library never touches the Mac's Python. It also adds **Whetnotes** to Applications; after that, open it like any other app.
- **Anywhere:** `python whetnotes.py`, then open <http://127.0.0.1:8767>.

For a window of its own (with a tray icon and a mini note on Windows):

```
pip install --user pywebview pystray
```

Run from the code, the app keeps `checklists/`, `notes/`, `templates/`, `calendars/` and `settings.json` beside `whetnotes.py`, unless you choose another folder in Preferences. Per-computer settings go in `%LOCALAPPDATA%\Whetnotes` (Windows), `~/Library/Application Support/Whetnotes` (Mac) or `~/.local/state/Whetnotes` (Linux). The `.gitignore` keeps all of that out of the repository.

**Keep your own notes in a separate folder, not in this repository.** Git sync commits your notes, so it refuses to run inside a clone of the code. Choose a folder of their own in Preferences, and turn on syncing there if you want it.

## How the code is laid out

- **`whetnotes.py`** starts the app. The app itself is the **`whet`** package:
  - `config`: folders and fixed settings
  - `fileio`, `prefs`, `vaults`
  - `library`: notes and lists on disk, version history, citations
  - `calendar`, `reminders`, `themes`, `clipper`
  - `gitsync`, `github` (Sign in with GitHub), `updater`
  - `anki`, `runner` (running code blocks), `zotero`
  - `webserver`: the local server the page talks to
  - the windows: `native`, `win` (Windows: tray, mini note, hotkey), `mac` (menu bar, menus, Whetnotes.app, open at login) and `main`
- **The page** is `index.html` with `css/whetnotes.css` and the scripts in `js/`. They load in order and share one set of names: `core`, `render`, `notes`, `graph`, `fsrs`, `notes-more`, `commands`, `canvas`, `app`, `prefs`, `shell`, then `extras`, which starts everything.
- **Shared folders.** The folders the app reads can change while it runs (switching vaults or data folders). So other modules always use them as `config.NOTES_DIR` and so on, never a copy.
- **The user guide** is `Guide.html` (F1 in the app). **`DATA-FORMAT.md`** describes every file the app reads and writes.

## Tests

```
python -m unittest discover -s tests -t .
```

They start real copies of the app with throwaway folders, and test it through the same requests the page makes:
- notes and lists, and edit conflicts
- Git syncing between two "computers" (a local repository, no network)
- the data folder
- flashcard scheduling and Anki import
- running code (each language that's installed)
- citations
- the Mac app and login item
- that the page loads without a script error

The page tests need Node.js. For the full page load, also run `npm install` in `tests/js` (it installs jsdom). GitHub runs the tests on Mac, Windows and Linux, with Python 3.9 and 3.13, on every push (`.github/workflows/tests.yml`).

## Making a release

1. On GitHub, go to **Releases › Draft a new release**.
2. Give it a tag such as `v1.2.0`, then **Publish**.
3. The workflow in `.github/workflows/release.yml` builds the Windows, Mac and Linux versions on GitHub's own machines, checks each one starts, makes the installers, and attaches everything to the release. It takes about ten to fifteen minutes.

What each release gets:

| File | For | Made by |
|---|---|---|
| `Whetnotes-vX-windows-setup.exe` | Installing on Windows (per user, Start menu, uninstall) | Inno Setup, `packaging/windows/whetnotes.iss` |
| `Whetnotes-vX-windows.zip` | Self-updates on Windows, and anyone who'd rather not install | the workflow |
| `Whetnotes-vX-mac.dmg` | Installing on a Mac (drag to Applications) | create-dmg, with the background from `packaging/make_icon.py` |
| `Whetnotes-vX-mac.zip` | Self-updates on a Mac | the workflow |
| `Whetnotes-vX-linux.AppImage` | Any Linux; updates itself | `packaging/linux/make-packages.sh` (appimagetool) |
| `Whetnotes-vX-linux-amd64.deb` | Ubuntu, Debian and the like | `packaging/linux/make-packages.sh` (dpkg-deb) |
| `Whetnotes-vX-linux.tar.gz` | Self-updates of a Linux folder install | the workflow |

The app finds its update by the end of the file's name (`-windows.zip`, `-mac.zip`, `-linux.tar.gz` or `-linux.AppImage`), so keep those names.

`CHANGELOG.md` has the notes for the next release.

To build one yourself:

```
pip install pyinstaller pillow pywebview pystray
python packaging/make_icon.py
pyinstaller packaging/whetnotes.spec
packaging/linux/make-packages.sh v1.2.0      # on Linux: the AppImage and .deb
```

On Linux, the window is `whet/linux_window.py`, run by the system's own Python with GTK and WebKitGTK (`python3-gi`, `gir1.2-webkit2-4.1`), so the app itself bundles no web engine.

The installed app updates itself from this repository's releases. For that to work, the repository (or at least its releases) has to be public.
