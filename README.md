# Whetnotes

**Notes and checklists that live on your own computer, as plain files.**

Whetnotes is a notes and to-do app with a paper-notebook look. Everything you write is saved as an ordinary Markdown file in a folder you choose, so your notes are never locked in: you can open them in any text editor, back them up however you like, and keep them in OneDrive, iCloud Drive or Dropbox. Nothing is sent anywhere. Whetnotes runs entirely on your computer.

It runs on **Windows**, **Mac** and **Linux**, and it's free.

## What you can do with it

- **Checklists:** due dates and times, repeating items, reminders, a Today view, a calendar, and a weekly review.
- **Notes:** link notes together, embed one in another, see how they connect on a graph, and lay ideas out on a canvas. Notes can hold maths, code, diagrams, tables, pictures and PDFs.
- **Study tools:**
  - flashcards scheduled the way Anki does it (and you can bring your Anki decks with you)
  - citations and a reference list from Zotero
  - slides from a note
  - audio recording
  - running code blocks in Python, Java, Lisp, JavaScript, C, C++ and more (off until you turn it on)
- **Your look:** five themes, or design your own.
- **More than one computer:** keep them in step through a cloud folder, or through a private GitHub repository with the built-in syncing.

If you've used Obsidian, much of it will feel familiar, and Whetnotes can work on the same folder.

## Download

Download the latest version from the **[Releases page](../../releases/latest)**. There's nothing else to install.

### Windows

1. Download **`Whetnotes-…-windows-setup.exe`** and open it.
2. Follow the installer. It installs just for you (no administrator password needed) and adds Whetnotes to the Start menu.

The first time, Windows may say it *protected your PC*. Click **More info**, then **Run anyway**. Windows shows this for apps that haven't paid for a code-signing certificate. To remove Whetnotes, use **Settings › Apps**; your notes are left where they are.

Prefer not to install? Download `Whetnotes-…-windows.zip` instead, unzip it anywhere, and run `Whetnotes.exe` inside.

### Mac (Apple silicon: M1 or later)

1. Download **`Whetnotes-…-mac.dmg`** and open it.
2. In the window that opens, drag **Whetnotes** onto **Applications**.
3. Open Whetnotes from Applications or Launchpad. The first time, macOS says it can't check the app for malicious software. Open **System Settings › Privacy & Security**, scroll down, and click **Open Anyway**.

On a Mac, Whetnotes also puts an icon in the menu bar. Closing the window keeps it running there, so reminders and syncing carry on. Quit with **Cmd+Q**.

### Linux

- **Ubuntu, Debian, Mint and similar:** download **`Whetnotes-…-linux-amd64.deb`** and open it (or run `sudo apt install ./Whetnotes-…-linux-amd64.deb`). Whetnotes appears in your apps.
- **Any other distribution:** download **`Whetnotes-…-linux.AppImage`**, make it runnable (right-click › Properties › *Allow executing as a program*, or `chmod +x`), and open it. The AppImage updates itself.

Whetnotes opens in a window of its own, using your desktop's web engine (WebKitGTK, which most desktops already have; the .deb asks for it), with an icon in the tray if your desktop shows one. Without WebKitGTK it opens in a Chrome or Chromium app window, or your browser. Reminders appear as desktop notifications.

## Getting started

Press **F1** in Whetnotes for the full user guide. It covers everything from your first list to syncing.

Some things worth knowing on day one:

- **Ctrl+P** (**Cmd+P** on a Mac) opens the command palette, where you can find any feature by typing.
- In a note, type **`[[`** to link to another note, or **`/`** for things to insert.
- In a checklist, type a date such as **`@friday`** or **`@2027-01-12 14:00`** after an item to make it due.

## Where your notes are kept

Your notes and checklists are kept in a **`Whetnotes` folder in your Documents folder**.

To keep them somewhere else, choose a different folder in **Preferences › Where your notes are kept**, for example inside OneDrive, iCloud Drive or Dropbox, or on a USB stick. You can copy your existing notes across when you switch.

Inside the folder, checklists are in `checklists/` and notes in `notes/`, each one a `.md` file. Deleted files go to a `_bin` folder rather than disappearing, and Whetnotes keeps a daily backup of each file you change.

## Using it on more than one computer

Pick one of these:

- **A cloud folder.** Choose the same OneDrive, iCloud Drive or Dropbox folder in Preferences on each computer. The cloud service keeps them in step.
- **GitHub.** Make an empty, **private** repository on GitHub. Then, on each computer, go to **Preferences › Set up syncing…**, paste the repository's address, and choose **Sign in with GitHub**. Whetnotes then syncs every 30 minutes (you can change how often), whenever it opens, and when you choose **Sync now**. It also keeps a history of every version of your notes.

Use one or the other for the same folder, not both.

## Updates

Whetnotes checks for new versions a few times a day. When one is ready it offers to update: it downloads the new version, swaps it in and restarts, leaving your notes untouched. You can turn checking off, or check now, in **Preferences › Updates**. (Installed from the .deb, install the new .deb instead; Whetnotes opens the download page for you.) You can also update by hand at any time by installing the new version over the old one.

## Privacy and safety

- Whetnotes only talks to your own computer. The only things it ever fetches from the internet are:
  - new versions, from this repository
  - web pages you ask it to clip
  - your own GitHub repository, if you turn on syncing
- Your notes stay in the folder you chose, as plain text you can read without Whetnotes.
- Running code from notes is off until you turn it on, separately on each computer, and code only runs when you click **Run**.

## Questions and problems

If something isn't working, or you have an idea, please open an issue on the **[Issues page](../../issues)**.

---

**Working on Whetnotes itself?** See **[DEVELOPING.md](DEVELOPING.md)** for running it from the code, how the code is laid out, the tests and making a release. **[DATA-FORMAT.md](DATA-FORMAT.md)** describes every file Whetnotes reads and writes, for anyone building an app that works with the same folder.

## Licence

Whetnotes is made by **Rowan Ainsbury** and is open source under the **[Apache License 2.0](LICENSE)**. You're welcome to use it, change it and share it, including in your own projects. If you share it or something built from it, keep the **[NOTICE](NOTICE)** file and credit Rowan Ainsbury, as the licence requires.

Whetnotes includes [KaTeX](https://katex.org) (MIT), [highlight.js](https://highlightjs.org) (BSD 3-Clause) and [Mermaid](https://mermaid.js.org) (MIT), in `vendor/`, so maths, code and diagrams work offline. Each one's licence is in its folder.
