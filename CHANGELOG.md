# Changelog

## Next release

### New
- **Spaced repetition with FSRS.** Flashcards are now scheduled with FSRS, the method Anki uses: each card comes back just before you'd be likely to forget it. Choose how sure to be ("Aim to remember 80–95%") in the flashcards window. Cards you've already reviewed carry on from where they were.
- **Import from Anki.** Anki decks (`.apkg`) and Anki's plain-text export become notes of flashcards, one per deck, in an `Anki` folder. Cloze cards are included.
- **Run code in notes.** Python, Java, Common Lisp, JavaScript, C, C++ and shell code blocks can get a **▶ Run** button, with the output underneath. Off until you turn it on in Preferences › Running code, on each computer; it only ever runs when you click Run, with a time limit and a Stop button.
- **Zotero.** Add a `.bib` file from anywhere (such as Better BibTeX's export, which Zotero keeps up to date) in Preferences › Bibliography. The `[@` picker now matches authors, titles and years, and **Pick in Zotero…** opens Zotero's own citation picker.
- **Sign in with GitHub** for syncing: type a short code on GitHub instead of making a token. Whetnotes can reach only the repositories you choose.
- **Updates.** The downloaded app checks for new versions and can update itself and restart (Preferences › Updates). This needs the releases to be public.
- **Mac:** Whetnotes has its own name, icon and menus (File, Edit, View, Go, Note, Window, Help, with unavailable commands greyed out), an icon in the menu bar, and no grey title bar. Closing the window keeps it running in the menu bar (Cmd+Q quits). **Open at login** in Preferences. Running from the code, the launcher adds Whetnotes to Applications.
- **Installers.** Windows gets a proper installer (Start menu, uninstall, no administrator needed), the Mac a .dmg with the drag-to-Applications window, and Linux an AppImage (which updates itself) and a .deb.
- **Linux gets its own window**, using the desktop's web engine (WebKitGTK), with a tray icon where the desktop shows one and Open at login. Without WebKitGTK it uses a Chrome or Chromium app window, then the browser.
- **Open source** under the Apache License 2.0, made by Rowan Ainsbury (see LICENSE and NOTICE).

### Fixed
- Syncing on a Mac crashed with Python 3.9 (the Mac's own Python), which also left "Sign in" stuck on "Connecting…".
- A failed sync now explains that the computer needs to sign in, and offers the sign-in step, instead of showing Git's error.
- Connecting a repository no longer gives up after 60 seconds on a Mac ("Load failed").
- Two saves of the same file within a few milliseconds could hide a change made elsewhere; every save now moves the file's modified time on.
- The Mac launcher installs its window library reliably (its own Python set-up, avoiding Homebrew's "externally managed" block and pyobjc builds that newer Xcode tools refuse).

### Safety
- Raw uploads (attachments, Anki decks) must be sent as `application/octet-stream`, so another website can't put files on your computer through Whetnotes.
- Whether code may run is read only from this computer's own settings, never from synced ones.

### Under the hood
- The code is split up: `whetnotes.py` starts the `whet` package (one module per area), and the page is `index.html` with `css/` and `js/`.
- Tests (`python -m unittest discover -s tests -t .`) run on Mac, Windows and Linux with Python 3.9 and 3.13 on every push.
- Whetnotes now runs on Python 3.9 and later (was 3.10).
