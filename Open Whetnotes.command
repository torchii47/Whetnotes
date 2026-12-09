#!/bin/bash
# Double-click in Finder to open Whetnotes on a Mac.
# First time only, in Terminal:  chmod +x "Open Whetnotes.command"
# Whetnotes gets its own small Python set-up in ~/Library/Application Support/Whetnotes/python, so installing its
# window library (pywebview) never touches the Mac's own Python, and works with Homebrew's Python too.
cd "$(dirname "$0")" || exit 1
SUPPORT="$HOME/Library/Application Support/Whetnotes"
VENV="$SUPPORT/python"
LOG="$SUPPORT/launch.log"
mkdir -p "$SUPPORT"
fail() { echo; echo "$1"; read -r -p "Press Enter to close." _; exit 1; }

if ! "$VENV/bin/python3" -c "import webview" >/dev/null 2>&1; then
  PY=""
  for p in /opt/homebrew/bin/python3 /usr/local/bin/python3 python3; do
    if command -v "$p" >/dev/null 2>&1 && "$p" -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>/dev/null; then PY="$p"; break; fi
  done
  [ -n "$PY" ] || fail "Whetnotes needs Python 3. Run:  xcode-select --install   (or install Python from python.org), then try again."
  echo "Setting up Whetnotes' own window (only the first time, about a minute)..."
  rm -rf "$VENV"
  "$PY" -m venv "$VENV" || fail "Couldn't make Whetnotes' Python set-up with $PY."
  # The Mac's own Python is 3.9 with an old pip: update pip first, and on 3.9 keep to pyobjc 11, the last release
  # with ready-made builds for it (otherwise pip tries to compile pyobjc, which newer Xcode tools refuse).
  "$VENV/bin/python3" -m pip install --quiet --disable-pip-version-check --upgrade pip >/dev/null 2>&1
  PIN=""
  "$VENV/bin/python3" -c 'import sys; sys.exit(sys.version_info >= (3, 10))' && PIN="pyobjc-core<12"
  "$VENV/bin/python3" -m pip install --quiet --disable-pip-version-check --prefer-binary pywebview $PIN \
    || fail "Couldn't install pywebview (the reason is above). Whetnotes still works in the browser: python3 whetnotes.py"
fi
# Whetnotes.app in Applications (or ~/Applications), so it opens from Launchpad, Spotlight and the Dock after this
"$VENV/bin/python3" whetnotes.py --make-mac-app >/dev/null 2>&1 || true
nohup "$VENV/bin/python3" whetnotes.py >"$LOG" 2>&1 &
sleep 1
osascript -e 'tell application "Terminal" to close (every window whose name contains "Open Whetnotes")' >/dev/null 2>&1 &
exit 0
