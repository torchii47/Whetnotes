WHETNOTES
=========

What it is
  A paper-style notes and checklist app, named after the whetstone. It used to be called
  Checklists. Every checklist is a Markdown file in the "checklists" folder here, and every note
  is a Markdown file in the "notes" folder, so you can also open and edit them in any text
  editor (VS Code, Notepad, Obsidian).

How to open it
  Windows: double-click "Open Whetnotes.bat". Mac: double-click "Open Whetnotes.command" (see
  "On a Mac" below). Works with no internet connection. Everything saves as you go.

  For its own window (no title bar, tray icon, mini note that floats on top) install two packages once:
      pip install --user pywebview pystray
  Without them it opens in an Edge window instead. Everything else works the same, except quick add
  and reminder pop-ups, which need the tray.

On a Mac
  The same folder works on a Mac. The easiest way: put the Whetnotes folder in OneDrive (or
  another cloud folder), sign in with the same account on the Mac, and let it sync. Then:
    1. Python 3: open Terminal and run  python3 --version . If it isn't there, macOS offers to
       install it (or run  xcode-select --install , which also installs Git).
    2. Once, in Terminal:  cd  then drag the Whetnotes folder onto the Terminal window, press
       Enter, and run
           chmod +x "Open Whetnotes.command"
           python3 -m pip install --user pywebview
    3. Double-click "Open Whetnotes.command". It opens in its own window with the Mac's normal
       title bar. Closing the window quits it (there is no tray icon or mini note on a Mac).
  Keyboard shortcuts use Cmd where Windows uses Ctrl. Reminders appear in Notification Centre
  (allow notifications for Script Editor / Terminal the first time). Printing opens the note in
  your browser to print from there. Exports and Anki files go to Downloads.
  Make sure "Always keep on this device" is set for the Whetnotes folder in OneDrive on the Mac,
  so the files are there when you are offline.

Using it on two computers
  Lists, notes, canvases, attachments and flashcard progress are all plain files, so whatever
  syncs the folder syncs everything:
  - OneDrive (simplest): both computers open the same folder. Changes arrive within a few
    seconds to a minute. If both computers change the same note before syncing, OneDrive keeps
    both and names one with the computer's name. Close the app on one computer before editing
    the same note on the other.
  - Git (if the Mac has no OneDrive): see "Git" below. Use one or the other, not both.
  Settings for the look (theme, text size) are shared in settings.json. Settings that belong to
  one computer (window size, reminders, quick add key, Git sync) are kept on that computer:
  Windows: %LOCALAPPDATA%\Whetnotes, Mac: ~/Library/Application Support/Whetnotes.
  The file formats are written down in DATA-FORMAT.md, for a phone or iPad app later.

The window
  Drag the strip along the top to move it. Double-click the strip to maximise.
  Buttons on the strip: Preferences, Mini note, Full screen (F11), Minimise, Maximise, Close.
  Close hides Whetnotes in the system tray (bottom right, by the clock).
  The tray icon's menu: Open, Mini note, Quick add, Weekly review, Quit.
  Drag the folded corner at the bottom right to resize.

Quick add (Ctrl+Alt+Space, from anywhere in Windows)
  A box opens in the middle of the screen. Type the item and press Enter; Esc closes it.
  It understands dates and a list name, and shows what it will do before you press Enter:
      Chase Year 13 drafts @fri 9am #marking > Admin
  "> Admin" puts it on the list whose name starts with Admin. Otherwise it goes on the list chosen
  in the box. Items with no date are pinned to Today so they don't get lost.
  Change or turn off the shortcut in Preferences.

Mini note
  A small sticky note, kept on top of other windows. Shows Today, or any one list (click its name).
  Tick items, or type in the bottom line to add one. Double-click an item to open it in the full view.
  Right-click an item to snooze it. The arrows button goes back to the full view.
  The window shrinks to the note and goes back to exactly its previous size and place when you
  leave. The note remembers where you last put it.

Right-click
  Right-click almost anything for a menu of what you can do with it, opened where you clicked:
  an item, a section, a list in the side panel, a calendar day, a note or folder in the notes
  list, a link, a tag, a code block, an image, the note itself (switch Live / Markdown / Side by
  side / Read, version history, word goal...), and cards, lines and empty space on a canvas.
  With text selected: Copy, Search everywhere for it, or make a note with that name.
  Anywhere else: new list, folder, note or canvas, commands, jump to (Ctrl+O), find in all notes,
  search, graph, flashcards, export, keyboard shortcuts, preferences. In boxes you type in, right-click gives Windows' own menu (spelling, cut, copy,
  paste). The menu key on the keyboard (or Shift+F10) opens the same menus.

Today
  The Today card on the left gathers overdue items, items due in the next 7 days and pinned items
  from every list. Items ticked today stay there under "Done today".
  Tasks written in notes (- [ ] Email Sam @2026-12-14 10:00) show here too, marked "Note: <name>",
  and on the calendar and in reminders. Ticking, snoozing or dragging one to another day changes
  the line in the note. Tasks in notes with no date are listed under "Tasks in notes (no date)".
  Tasks inside ``` code blocks are ignored.

Calendar
  Month or Week (buttons at the top). Every item with a due date, from every list. Today is marked
  TODAY. Overdue items start with a warning sign, ticked ones with a tick. Repeating items show
  their next few dates faintly, marked with a circular arrow.
  Click a day to see its items underneath, tick them there, or add a new item due that day.
  Drag an item to another day to change its date.
  "Term dates…": holidays and closures, one per line, e.g.
      - 2026-12-21 to 2027-01-01 Christmas holiday
      - 2027-01-04 Training day
  They show on the calendar, and the date picker warns you if a due date falls in one. Any .ics
  calendar file you save in the "calendars" folder shows too (repeating events are not expanded).
  "Show in Outlook…": a calendar feed of your due items (see Outlook below).

Notes
  For anything that isn't a checklist. The panel on the left lists your notes in folders.
  + Note and + Folder add them; ▾ opens and closes a folder; a folder's ... menu makes a note or
  folder inside it, renames it, or deletes it (only when empty). Drag a note onto a folder to move
  it, or use "Move to folder…" on the note's ... menu. Folders are real folders inside "notes".
  Click the title to rename a note. It saves as you type.
  Live / Markdown / Side by side / Read:
    Live          the note shows formatted. Click any paragraph, list, table or code block to
                  change it as Markdown; click away (or Esc) and it shows formatted again.
                  Up / Down at the edge of a part moves to the next one. "Click here to add to
                  the end" starts a new paragraph.
    Markdown      the whole note as plain Markdown
    Side by side  Markdown on the left, formatted on the right
    Read          formatted, no editing (except ticking boxes)
  Ctrl+E swaps between reading and writing. Formatting covers headings, lists, tables, quotes, - [ ] boxes you can
  tick, maths ($x^2$ inline, $$ ... $$ on its own lines), code with colours (```python, ```java,
  ```lisp and most other languages), ==highlight==, ~~strike~~, and callouts:
      > [!note] Title          (also tip, warning, question, example, quote, danger...)
      > [!warning]- Title      (the - folds it shut, + folds it open)
  Properties: a block between --- lines at the very top (tags: [a, b]). See "Notes: more".
  Links: [[Name]] links to a note or list, whichever folder it is in ([[MSc/Week 1]] picks one
  when two folders have a note with the same name). [[Name#Heading]] jumps to a heading, [[Name|text]]
  shows different text. Typing [[ suggests names; [[Name# suggests its headings. Hover over a
  link to preview it. ![[Name]] or ![[Name#Heading]] shows that note (or part of it) inline.
  Images: paste a screenshot or drop an image into a note. It goes in notes\attachments and the
  note gets ![[file.png]] (![[file.png|300]] sets the width).
  Other files: drop (or paste) a PDF, Word, PowerPoint, Excel, text, audio or video file into a
  note, or use "Attach a file" in the command palette. It is copied into notes\attachments (up to
  400 MB) and shows as a card with Open and Show in folder. Audio and video play in the note.
  PDFs: "Read beside the note" opens the PDF on the right, so you can make notes while reading.
  Type a page number and "Link this page in the note" puts [[Paper.pdf#page=12]] in the note;
  clicking that link opens the PDF at page 12. Drag the reader's left edge to make it wider.
  Folding: the ▾ beside a heading (Live and Read) hides what is under it until the next heading
  of the same size; ▸ shows it again. Right-click the note for Fold all / Unfold all.
  Links to headings: a heading that other notes link to ([[Note#Heading]]) shows ← and the
  number; "Links to headings in this note" under the note lists them.
  Checklists in notes: ![[List name]] shows the checklist in the note, and its boxes can be
  ticked there. Drag a list from the left-hand panel onto a note to put it in.
  Under each note: Linked mentions (what links here) and Unlinked mentions (notes that name it
  without linking; "Link it" makes the link). Renaming a note updates links to it everywhere.
  The ≡ button opens the outline. Today opens or makes a note named by date, kept in
  the Daily folder.
  Graph (Ctrl+G): a map of links. ● note, ■ checklist, dashed ◌ linked but not made yet.
  Click to open, drag to move, scroll to zoom. The lists under it do the same from the keyboard.
  Ctrl+O, from anywhere: type part of a name to jump to a note or list. Shift+Enter makes a note.
  While writing: Enter carries on a list (an empty item ends it), Tab / Shift+Tab indent list
  items, Ctrl+B bold, Ctrl+I italic, Ctrl+K wraps [[ ]].
  Notes use the same Markdown as Obsidian, so the notes folder can be opened as an Obsidian vault.
  Maths and code colouring use KaTeX (MIT) and highlight.js (BSD), kept in the vendor folder so
  they work offline.
  Typing / at the start of a word offers things to put in: headings, lists, a table, a callout,
  code and maths blocks, a flashcard, a citation, today's date, or one of your templates.
  Templates: + Note lets you start from one. They are .md files in notes\_templates (three are
  made for you: Lecture notes, Meeting, Assignment plan). {{title}}, {{date}} and {{time}} are
  filled in. A template called "Daily" is used for Today's note.
  ☆ next to the title bookmarks a note: bookmarks stay at the top of the list.
  Tags: the Tags panel under the list shows every #tag (and tags: in the properties). Click one
  to see only those notes.
  Word goal (... menu): shows "1,234 of 2,000 words" and a bar under the title. Saved in the note
  as word-goal: 2000. Words in the properties block and code blocks aren't counted.
  Citations: export a .bib file from Zotero (or Mendeley) into the notes folder. Type [@ to pick a
  source; [@smith2020, p. 4] shows (Smith and Jones, 2020, p. 4) and a Harvard reference list
  appears at the end of the note. A source not in the .bib file is marked ⚠.
  Flashcards: any line written "Question :: Answer" is a card. The Flashcards button (with the
  number due) or "Review this note's flashcards" on the ... menu tests you. Space shows the
  answer; 1 Again, 2 Hard, 3 Good, 4 Easy. Easy cards come back less often. Progress is kept in
  notes\_flashcards.json. "Export for Anki" saves a file for Anki's File > Import.
  Version history (... menu): the daily copies from _backups (and Git versions, see below), with
  the changes marked − and +. Restoring keeps the current text in the history first.
  Print or save as PDF (... menu, or the command palette): choose "Save as PDF" as the printer.
  The ... button also has: rename, move to folder, make a checklist from the note (its bullet
  points become items), export, show in folder, delete (to notes\_bin).

Notes: more
  Properties: in Live mode the properties block is a small form. Each property has a type (Text,
    List, Number, Tick box, Date, Date and time): click the type to change it, and it is used for
    that property name in every note. "+ Add property" adds one; "Edit as text" shows the raw lines.
  Footnotes: text[^1], then [^1]: The note. on its own line anywhere. Or inline: text^[The note.].
    They are numbered in order and listed at the end of the note. Click a number to jump to it.
  Comments: %% like this %% (or %% on a line, lines, then %%) are hidden when reading.
  Block links: [[Note#^ suggests the paragraphs and list items in that note; picking one adds
    ^abc123 to the end of it and links to just that part. ![[Note#^abc123]] shows it inline.
    Right-click a paragraph > "Copy a link to this block".
  Diagrams: a ```mermaid code block draws a flowchart, sequence diagram, Gantt chart and so on
    (Mermaid, MIT, kept in vendor\mermaid).
  Search filters (search box, query blocks, bases and graph groups):
      tag:#msc  path:MSc  file:week  "exact words"  -leave-out  this OR that  /regex/
      line:(both words)  section:(both words)  task-todo:essay  task-done:essay
      [status]  [status:draft]  [score:>3]  [due:<2027-01-01]
    A ```query code block holding a search shows its results in the note, kept up to date.
  Bases: "New base" (command palette or /) makes a table of notes: a ```base block with
    filter, view (table, cards, list), columns (file, folder, tags, modified, words, links,
    backlinks or any property), sort, group and limit. Click a heading to sort, a cell to change
    that property in its note, Filter… and + Column to change the base.
  Bookmarks (replace stars): ☆ by the title bookmarks a note. Right-click a heading to bookmark
    it, a folder's ... menu to bookmark the folder, and "★ Bookmark this search" in search results.
    "New bookmark group" (command palette) makes a group; a bookmark's right-click menu moves it
    into a group, renames or removes it. Saved in notes\_bookmarks.json, so they sync.
  Tabs: Ctrl+click a note or link (or middle-click) opens it in a new tab. Middle-click or × closes
    a tab; Ctrl+Tab and Ctrl+Shift+Tab move between them.
  Right pane: Ctrl+Alt+click a link, or "Show in the right pane" on the ... menu, shows a second
    note beside the first (reading, or as Markdown to edit). "Linked" makes links clicked in the main
    note open in the right pane. Swap swaps them over.
  Own window: "Open in its own window" (... menu or right-click a link) gives the note a window of
    its own, e.g. on a second screen.
  Layouts: "Save this layout" (command palette) keeps the tabs, right pane, PDF reader and how each
    note is shown. Load one from the command palette.
  Outline (≡ button, Ctrl+Shift+O): a panel of the note's headings. Click to jump; drag a heading,
    or use ▲ ▼, to move it with everything under it.
  Several cursors: Ctrl+D picks the next match of the word or selection, Ctrl+Shift+L every match,
    Alt+click or Alt+Shift+Up/Down adds a cursor. Typing changes them all; Esc goes back to one.
  Paste a link over selected text and it becomes [text](link).
  Move selected text to a new note (... menu or right-click): leaves a link, an embed or nothing.
    "Merge into another note" adds this note to the end of another, fixes links and bins this one.
  Slides: "Present as slides" shows the note full screen, a slide per part between --- lines.
    Arrow keys or Space move on; Esc ends.
  Record audio: "Record audio into this note" (command palette or ... menu). Stop and save puts
    ![[Recording ....webm]] in the note. Windows asks once for the microphone.
  Random note and unique note (named by the date and time, e.g. 202612081430) are in the command
    palette; "Folder for unique notes" sets where they go.
  Web clipper: "Clip a web page" saves a page's text as a note in Clippings, with its address,
    site and date as properties. Drag a link from a browser onto the notes list to clip it, or drag
    the "Clip to Whetnotes" button (in the clipper) onto your browser's bookmarks bar.
  Vaults: the Vault button above the notes list switches between notes folders. "New vault" makes
    one (in Whetnotes\vaults); "Open a folder as a vault" uses any folder, such as an Obsidian vault.
    Each vault has its own notes, attachments, templates, flashcards and bookmarks.
  Graph: "Only around" shows the open note and what links to it (1 to 3 steps out). Filter takes a
    search. Colour groups fill notes that match a search with a colour and its number.
  Dropping files: drop .md files on the notes list to add them as notes (on a folder to put them
    there). Drop pictures and other files on a note to put them in; on a folder, they go in a new
    note there. On a checklist, drop a file on an item to attach it.

Canvas
  + Canvas makes a board for laying things out. Saved as a .canvas file in the notes folder, in
  the same format Obsidian uses, so Obsidian can open it too.
  Double-click empty space for a text card (Markdown, [[links]] and / work in it). + Note, or
  drag a note from the list, puts a note on the board, showing its text; double-click it to open
  the note. Drop an image on the board to add it. + Group draws a labelled box; moving the box
  moves the cards inside it.
  Drag a card to move it, its corner to resize. Drag one of the dots on a card's edge to another
  card to join them with an arrow, or to empty space to make a new card joined to it.
  Click a card or line for its bar: colour, edit, label, arrow heads, delete. Delete key removes,
  arrow keys nudge, Ctrl+Z undoes. Scroll to move around, Ctrl+scroll (or − Fit +) to zoom.
  Several cards: Shift+click cards, or Shift+drag a box round them (Ctrl+A picks all). Then move
  them together, colour, group or delete them from the bar. Ctrl+C / Ctrl+X / Ctrl+V copy, cut and
  paste cards (with the lines between them), also onto another canvas; Ctrl+D duplicates.
  "Snap" lines cards up on the grid when you move or resize them.
  Drag a checklist from the left-hand panel onto the board to show it as a card you can tick.
  Drop a PDF or other file on the board to add it as a file card.

Find and replace
  Ctrl+F in a note: type to find; Enter / Shift+Enter (or ↑ ↓) go to the next and previous match.
  The current match is underlined as well as coloured. Match case and Whole words narrow it down.
  Replace changes the current match, Replace all every match (with Undo).
  Ctrl+H opens it ready to replace. Ctrl+Shift+F (or "All notes") searches every note and lists
  the matching lines; click one to open it. Replace all then changes every note (with Undo).
  Outside notes, Ctrl+F goes to the search box.

Commands and keyboard shortcuts
  Ctrl+P opens the command palette: type what you want to do (new note, export, fold all,
  sync now...) and press Enter. Each command shows its shortcut if it has one.
  Keyboard shortcuts (command palette > Keyboard shortcuts, or Ctrl+/) lists them all. Click
  Change and press new keys; Backspace removes one. They are kept on each computer separately.
  Defaults: Ctrl+P commands, Ctrl+O jump to, Ctrl+F find, Ctrl+H replace, Ctrl+Shift+F find in
  all notes, Ctrl+E read/write, Ctrl+G graph, Ctrl+, preferences, Alt+1-4 Today, Calendar, Notes,
  Review, Alt+N new note, Alt+L new list, Alt+D today's note, / search.

Export
  "Export all notes (.zip)" (right-click the notes list, the ... menu or the command palette)
  makes a zip of every note and canvas, with the pictures and files they use, in Downloads.
  A notes folder's ... menu exports just that folder. "Export all checklists (.zip)" is on the
  list's More menu; a folder of lists can be exported from its right-click menu.

Git (Preferences > History and syncing with Git)
  Saves a version of the lists, notes and the app itself every 10 minutes to 4 hours, but only
  when something has changed. The first time, it makes a hidden .git folder in the Whetnotes
  folder (_backups, _bin and settings.json are left out). "Save a version now" does it at once.
  Syncing two computers with Git (only if they don't share the folder through OneDrive):
    1. Make an empty private repository (e.g. on GitHub).
    2. On this PC, in the Whetnotes folder:  git remote add origin <address>
       then tick "Sync with the other computer" and press Sync now.
    3. On the Mac:  git clone <address> Whetnotes , then follow "On a Mac" (steps 1-3), and
       tick the same box in Preferences there.
  Each sync saves a version, gets the other computer's changes, then sends this one's. It also
  syncs when the app opens. If the same note changed on both, this computer's copy stays and
  the other one is saved beside it as "<name> (from other computer)" to compare and tidy up.
  "Sync now" is also in the command palette.
  If a note is changed in another program while you are typing, your version is kept as a copy.

Weekly review
  The Review card: what you ticked this week, what is overdue, what is due the week after, and the
  notes you wrote. Step back through earlier weeks, or export the review as .md.

Archive
  More > "Archive this list" moves a finished list to checklists\_archive. Archived lists don't show
  in Today, the calendar or reminders, but they are searched. Restore one from the Archive card.
  When you tick the last item on a list, the message offers to archive it.

Search everywhere
  Type in the search box to filter what you're looking at. Press Enter (or "Search everywhere")
  to search every list, note and the archive at once. Search filters (tag:, path:, line: and so
  on, see "Notes: more") work here too.

Reminders
  While Whetnotes is running (it can sit in the tray):
  - each day at a time you choose, a notification summarising what is due today and overdue
  - before an item with a time, e.g. @2026-12-29 14:00 (at the time, or 5 minutes to 2 hours
    before): a small pop-up note with Done, Snooze 1 hour, Tomorrow, Next week and Open.
    You can choose a plain Windows notification instead.
  - a weekly review notification (Friday 15:00 unless you change it)
  Snooze is also on every item's ... menu and on the mini note (right-click).
  Set these in Preferences, where there is also a test button. Each reminder is sent only once.

Repeating items
  Add @every ... to an item. Ticking it moves it on to its next date instead of ticking it off,
  and records when you last did it.
      @every day   @every weekday   @every monday   @every mon and thu   @every 2 weeks
      @every month   @every 15th   @every year   @daily   @weekly   @monthly
  Give it a first date too (e.g. @every monday @2026-12-14), otherwise it counts from today.

Typing dates
  When you finish typing an item, these turn into real dates:
      @today  @tomorrow  @fri  @next fri  @next week  @next month  @weekend  @in 3 days
      @25 dec  @12/1 (12 January)  and a time after any of them: @fri 9am, @tomorrow 14:30

Templates
  More > "Save as a template…" saves an unticked copy of the list (without dates, unless you ask).
  "+ New list" > "Start from" offers your templates. They are .md files in the "templates" folder.
  In a template, {{date}} becomes today's date, {{date+7}} the date a week on, {{time}} the time
  and {{title}} the new list's name, e.g.  - [ ] Send minutes @{{date+2}}

Folders of lists
  Right-click the list panel > "+ New folder for lists", then drag lists onto the folder's
  heading (or More > "Move to folder…"). Folders are real folders inside "checklists", so they
  show in File Explorer and Finder. Drag a list onto "Other lists" (or any group heading) to take
  it out of its folder. Right-click a folder's heading to add a list in it, rename it, export it
  or delete it (only when empty). Groups (<!-- group: X -->) still work for lists not in a folder.
  Items: "Move to a note…" on an item's ... menu moves it into a note as a task (it still shows
  on Today and the calendar); "Put on a canvas…" adds it to a canvas as a card.

Using a list
  Click a box to tick it. Click an item's text to edit it.
  While editing: Enter = new item below, Tab / Shift+Tab = indent / outdent,
                 Alt+Up / Alt+Down = move, Esc = cancel, Backspace on an empty item = delete.
  The ... button on an item: due date and time, note, pin to Today, snooze, linked note page,
  not needed, delete.
  The ... button on a section: rename, colour, move, tick all, mark not needed, delete.
  "More": edit as Markdown, rename, move to group, untick everything, print A4 tick sheet,
          export as .md, export as plain .md, save as template, archive, list colour, delete.
  "Due soon" shows only items due in the next 7 days. Ctrl+Z undoes. "/" jumps to search.

Outlook
  Calendar > "Show in Outlook…" gives a feed address (http://127.0.0.1:8767/calendar.ics).
  Classic Outlook on this PC: Calendar > Add calendar > From Internet, and paste it. It updates
  while Whetnotes is running. New Outlook and Outlook on the web can't reach this PC, so use
  "Download .ics snapshot" and import that instead. The feed is read-only.

Themes you make
  Preferences > Theme > "+ Make a theme…" (or "Theme designer" in the command palette) opens the
  theme designer. Start from one of the built-in themes, then change:
    Paper          plain, lines, squares or dots, the pattern's colour and spacing, and the speckle
    Colours        the desk, paper, margin, top bar, text, links, borders, boxes, highlighter and so on
    Fonts          handwriting, writing, buttons and code, from the fonts on this computer
    Markdown       a colour and font for page titles, body text, each heading level, bold, italic,
                   links, tags, inline code, code blocks, quotes, tables, maths, footnotes and more
    Code colours   keywords, text in quotes, numbers, comments, names and attributes
  Click a colour to change it: drag on the colour wheel, use the brightness slider, type a hex code,
  open the system colour picker, or "Pick from screen" to copy a colour from anywhere. Each colour is
  also given in words (for example "dark blue"). The preview updates as you go, and "Can it be read?"
  warns about text that is hard to read against what is behind it.
  A theme is kept on this computer only, unless you tick "Sync this theme to my other computers",
  which saves it in the themes folder here so OneDrive or Git copies it across. Export saves a theme
  as a .json file to share; "Import a theme…" opens one in the designer to check before saving.

Preferences
  Theme (Paper, Legal pad, Graph paper, Kraft, Night desk, or one you made), text size, handwriting for items,
  mini note colour and whether it stays on top, reminders and the weekly review, the quick add
  shortcut, close to tray, start with Windows. The look is saved in settings.json next to this
  file (shared between computers); the rest is saved on each computer (see "Using it on two
  computers").

Markdown it understands
  # Title                         first heading is the list's title
  ## Section                      starts a section
  - [ ] Item                      an item
  - [x] Item                      a ticked item
  - [-] Item                      not needed (doesn't count towards progress)
    - [ ] Sub-item                indent with spaces to nest
  - [ ] Item #tag                 #word is a tag. Click it to filter
  - [ ] Item @2026-12-29          @date is a due date
  - [ ] Item @2026-12-29 14:00    with a time, for a reminder
  - [ ] Item @every monday        repeats
  - [ ] Item [[Note name]]        links to a note or list
    Indented text under an item   is that item's note
  **bold**, *italic*, `code`, links and email addresses work inside items.
  Any other line is kept and shown as a note.

  The app keeps a few things in comments at the end of a line, which other Markdown apps hide:
  # Title <!-- pink; group: Personal -->      list colour and group
  ## Section <!-- blue -->                     tape colour
  - [x] Item <!-- done 2026-12-07; pin -->     when it was ticked, pinned to Today
  - [ ] Item @every monday <!-- last 2026-12-07 -->   when a repeating item was last done
  "Export as plain .md" takes these out for use elsewhere.

Adding lists
  "Import .md" or drag .md files onto the window: each becomes a new list.
  "Add from Markdown": paste (or choose a file) to add items to the open list. Sections with the
  same name are merged and items already on the list are skipped.
  You can also save a .md file into the checklists folder. The app picks it up within a few seconds.

Folders next to this file
  checklists   your lists, and folders of lists (with _backups, _bin and _archive inside)
  notes        your notes and canvases (with _backups, _bin, _templates, attachments (pictures,
               PDFs and other files), _flashcards.json, _bookmarks.json and any .bib files inside)
  vendor       KaTeX, highlight.js and Mermaid, for maths, code and diagrams. Leave it alone
  vaults       extra vaults made with "New vault" (only if you make one)
  themes       themes you chose to sync (only if you have)
  templates    lists to start new ones from
  calendars    term dates (.md) and any .ics calendars to show on the calendar

Safety
  Deleted files go to a _bin folder inside their folder. One copy of each file per day is kept
  in _backups inside each folder (the last 20 days per file).
  If a file is changed in another program while the app is open, the app reloads it rather
  than overwriting it.
